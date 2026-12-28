import type { Handler } from "@netlify/functions";
import { createHash, randomInt } from "node:crypto";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin";
import { sendActionableNotificationEmail } from "../../api/_lib/email";
import {
  STUDENT_GOOGLE_ERROR_MESSAGES,
  evaluateGoogleDisconnect,
  evaluateStudentGoogleLogin,
  isAccountBlockedOrDisabled,
  isCanonicalStudentRole,
  isValidRealStudentEmail,
  normalizeStudentEmail,
  resolveCanonicalStudentEmailState,
  studentHasAlternativeSignInMethod,
  validateGoogleLinkIdentity,
} from "../../api/_lib/student-google-auth-core";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

const emailToDocKey = (cleanEmail: string): string =>
  encodeURIComponent(cleanEmail).replace(/\./g, "%2E");

const hashOtpCode = (uid: string, email: string, code: string): string =>
  createHash("sha256")
    .update(`jbs_student_email_verify_v1:${uid}:${email}:${code}`)
    .digest("hex");

interface CanonicalStudentContext {
  uid: string;
  userDoc: Record<string, any> | null;
  studentDoc: Record<string, any> | null;
  studentCollection: "individualStudents" | "students" | null;
  studentDocId: string | null;
  siblingExists: boolean;
}

async function loadCanonicalStudentContext(uid: string): Promise<CanonicalStudentContext> {
  const userSnap = await adminDb.collection("users").doc(uid).get().catch(() => null);
  const userDoc = userSnap?.exists ? { id: userSnap.id, ...(userSnap.data() || {}) } : null;

  const candidateIds = Array.from(
    new Set(
      [userDoc?.studentDocId, userDoc?.studentId, userDoc?.individualStudentId, uid]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    )
  );

  let studentDoc: Record<string, any> | null = null;
  let studentCollection: "individualStudents" | "students" | null = null;
  let studentDocId: string | null = null;

  for (const candId of candidateIds) {
    for (const col of ["individualStudents", "students"] as const) {
      const snap = await adminDb.collection(col).doc(candId).get().catch(() => null);
      if (snap?.exists) {
        const d = snap.data() || {};
        const docUid = String(d.firebaseUid || d.userId || d.authUid || "").trim();
        // Verify ownership if firebaseUid/userId is recorded
        if (docUid && docUid !== uid && candId !== uid && userDoc?.studentDocId !== candId) {
          continue;
        }
        studentDoc = { id: snap.id, ...d };
        studentCollection = col;
        studentDocId = snap.id;
        break;
      }
    }
    if (studentDoc) break;
  }

  // Fallback: look up by authoritative firebaseUid / userId ONLY (NEVER by email!)
  if (!studentDoc) {
    for (const col of ["individualStudents", "students"] as const) {
      for (const field of ["firebaseUid", "userId"] as const) {
        const qSnap = await adminDb
          .collection(col)
          .where(field, "==", uid)
          .limit(1)
          .get()
          .catch(() => null);
        if (qSnap && !qSnap.empty) {
          const d = qSnap.docs[0];
          studentDoc = { id: d.id, ...(d.data() || {}) };
          studentCollection = col;
          studentDocId = d.id;
          break;
        }
      }
      if (studentDoc) break;
    }
  }

  let siblingExists = false;
  if (studentDocId && studentCollection) {
    const siblingCol = studentCollection === "individualStudents" ? "students" : "individualStudents";
    const sibSnap = await adminDb.collection(siblingCol).doc(studentDocId).get().catch(() => null);
    siblingExists = Boolean(sibSnap?.exists);
  }

  return {
    uid,
    userDoc,
    studentDoc,
    studentCollection,
    studentDocId,
    siblingExists,
  };
}

async function syncCanonicalStudentDocs(
  ctx: CanonicalStudentContext,
  patch: Record<string, unknown>
): Promise<void> {
  const writes: Array<Promise<unknown>> = [
    adminDb
      .collection("users")
      .doc(ctx.uid)
      .set({ ...patch, updatedAt: new Date() }, { merge: true }),
  ];

  if (ctx.studentCollection && ctx.studentDocId) {
    writes.push(
      adminDb
        .collection(ctx.studentCollection)
        .doc(ctx.studentDocId)
        .set({ ...patch, updatedAt: new Date() }, { merge: true })
    );
    if (ctx.siblingExists) {
      const siblingCol =
        ctx.studentCollection === "individualStudents" ? "students" : "individualStudents";
      writes.push(
        adminDb
          .collection(siblingCol)
          .doc(ctx.studentDocId)
          .set({ ...patch, updatedAt: new Date() }, { merge: true })
          .catch(() => undefined)
      );
    }
  }

  await Promise.all(writes);
}

/**
 * Checks global email uniqueness across Firebase Auth, emailRegistry, and all canonical
 * account collections while excluding the caller's own UID / studentDocId.
 */
async function isEmailAvailableForStudent(
  cleanEmail: string,
  excludeIds: Set<string>
): Promise<boolean> {
  // 1. Firebase Auth
  try {
    const existingAuth = await adminAuth.getUserByEmail(cleanEmail);
    if (existingAuth && !excludeIds.has(existingAuth.uid)) {
      return false;
    }
  } catch (err: any) {
    if (err?.code !== "auth/user-not-found") {
      throw err;
    }
  }

  // 2. emailRegistry
  const regSnap = await adminDb
    .collection("emailRegistry")
    .doc(emailToDocKey(cleanEmail))
    .get()
    .catch(() => null);
  if (regSnap?.exists) {
    const ownerId = String(regSnap.data()?.ownerId || "").trim();
    if (ownerId && !excludeIds.has(ownerId)) {
      return false;
    }
  }

  // 3. Canonical account collections
  const collectionsToCheck: Array<{ name: string; fields: string[] }> = [
    { name: "users", fields: ["email", "googleEmail"] },
    { name: "parents", fields: ["email"] },
    { name: "schools", fields: ["contactEmail", "email"] },
    { name: "tutors", fields: ["email"] },
    { name: "staff", fields: ["email"] },
    { name: "individualStudents", fields: ["email", "googleEmail"] },
    { name: "students", fields: ["email", "googleEmail"] },
  ];

  for (const col of collectionsToCheck) {
    for (const field of col.fields) {
      const snap = await adminDb
        .collection(col.name)
        .where(field, "==", cleanEmail)
        .limit(5)
        .get()
        .catch(() => null);
      if (!snap || snap.empty) continue;
      for (const docSnap of snap.docs) {
        const d = docSnap.data() || {};
        const st = String(d.accountStatus || d.status || "").toUpperCase();
        if (st === "DELETED" || st === "REJECTED") continue;
        const docOwnerIds = [
          docSnap.id,
          String(d.uid || ""),
          String(d.firebaseUid || ""),
          String(d.userId || ""),
          String(d.studentDocId || ""),
        ].filter(Boolean);
        const belongsToCaller = docOwnerIds.some((id) => excludeIds.has(id));
        if (!belongsToCaller) {
          return false;
        }
      }
    }
  }

  return true;
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);

  if (event.httpMethod === "OPTIONS") {
    return json(200, { ok: true });
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth || !hasAdminDb) {
    return json(503, { error: "Authentication service is temporarily unavailable." });
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return json(401, { error: "Authentication required." });
    }

    let decoded: any;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch {
      return json(401, { error: "Session expired or invalid. Please sign in again." });
    }

    const uid = String(decoded.uid || "").trim();
    if (!uid) {
      return json(401, { error: "Invalid authenticated identity." });
    }

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid request payload." });
    }

    const action = String(body.action || "").trim();
    const authUser = await adminAuth.getUser(uid);
    const providerData = Array.isArray(authUser.providerData) ? authUser.providerData : [];
    const ctx = await loadCanonicalStudentContext(uid);

    // =========================================================================
    // ACTION 1: VERIFY STUDENT GOOGLE LOGIN (from Login page Continue with Google)
    // =========================================================================
    if (action === "verify_student_google_login") {
      const evaluation = evaluateStudentGoogleLogin({
        uid,
        tokenEmail: decoded.email || authUser.email,
        tokenEmailVerified: decoded.email_verified === true || authUser.emailVerified === true,
        authDisabled: authUser.disabled === true,
        authCreationTime: authUser.metadata?.creationTime || null,
        authLastSignInTime: authUser.metadata?.lastSignInTime || null,
        providerData,
        userDoc: ctx.userDoc,
        studentDoc: ctx.studentDoc,
      });

      if (!evaluation.allowed) {
        // Prevent duplicate/orphaned Firebase Auth users on unlinked Google login attempts
        if (evaluation.shouldDeleteOrphanAuthUser) {
          await adminAuth.deleteUser(uid).catch((delErr) => {
            console.warn("Orphan Google Auth user cleanup notice:", delErr?.code || delErr?.message);
          });
        } else if (evaluation.shouldUnlinkSilentGoogleProvider) {
          // Undo Firebase's silent email-match provider attachment so original password account remains untouched
          await adminAuth
            .updateUser(uid, { providersToUnlink: ["google.com"] })
            .catch((unlinkErr) => {
              console.warn("Silent Google provider unlink notice:", unlinkErr?.code || unlinkErr?.message);
            });
        }

        const statusCode =
          evaluation.code === "GOOGLE_NOT_CONNECTED"
            ? 404
            : evaluation.code === "ACCOUNT_RESTRICTED" || evaluation.code === "NOT_A_STUDENT_ACCOUNT"
            ? 403
            : 400;

        return json(statusCode, {
          ok: false,
          code: evaluation.code,
          error: evaluation.error,
          cleanedOrphan: evaluation.shouldDeleteOrphanAuthUser,
        });
      }

      const merged = { ...(ctx.studentDoc || {}), ...(ctx.userDoc || {}) };
      const registrationType =
        merged.isIndependent === true || (!merged.schoolId && !merged.parentId)
          ? "individual"
          : merged.parentId
          ? "parent"
          : "school";

      await syncCanonicalStudentDocs(ctx, {
        lastLoginAt: new Date(),
        lastSignInProvider: "google.com",
      }).catch(() => undefined);

      return json(200, {
        ok: true,
        student: {
          uid,
          studentDocId: evaluation.studentDocId,
          name: String(merged.fullName || merged.name || authUser.displayName || "Student"),
          username: String(merged.username || ""),
          email: evaluation.googleEmail,
          schoolId: String(merged.schoolId || ""),
          schoolName: String(merged.schoolName || merged.school || ""),
          class: String(merged.class || merged.grade || merged.classLevel || ""),
          studentRegistrationType: registrationType,
          portalAccessStatus: String(merged.portalAccessStatus || ""),
          onboardingManaged: merged.onboardingManaged === true,
          role: "STUDENT",
        },
      });
    }

    // =========================================================================
    // All remaining actions require an active, verified canonical Student account
    // =========================================================================
    const resolvedRole = String(ctx.userDoc?.role || (ctx.studentDoc ? "STUDENT" : ""))
      .trim()
      .toUpperCase();
    if (!isCanonicalStudentRole(resolvedRole) || (!ctx.userDoc && !ctx.studentDoc)) {
      return json(403, { error: STUDENT_GOOGLE_ERROR_MESSAGES.NOT_A_STUDENT_ACCOUNT });
    }
    if (isAccountBlockedOrDisabled([ctx.userDoc, ctx.studentDoc], authUser.disabled === true)) {
      return json(403, { error: STUDENT_GOOGLE_ERROR_MESSAGES.ACCOUNT_RESTRICTED });
    }

    const emailState = resolveCanonicalStudentEmailState({
      authEmail: authUser.email,
      authEmailVerified: authUser.emailVerified === true,
      userDoc: ctx.userDoc,
      studentDoc: ctx.studentDoc,
    });
    const googleProviderEntry = providerData.find((p) => p.providerId === "google.com");
    const isGoogleConnected = Boolean(googleProviderEntry);
    const hasAlternativeSignIn = studentHasAlternativeSignInMethod({
      providerData,
      userDoc: ctx.userDoc,
      studentDoc: ctx.studentDoc,
    });

    // =========================================================================
    // ACTION 2: GET ACCOUNT & SIGN-IN STATUS
    // =========================================================================
    if (action === "get_status") {
      // Detect mismatch / attention needed if metadata says linked but Firebase Auth lacks provider (or vice versa)
      const metadataSaysLinked =
        ctx.userDoc?.googleAuthLinked === true || ctx.studentDoc?.googleAuthLinked === true;
      const needsAttention =
        (isGoogleConnected && !metadataSaysLinked) ||
        (!isGoogleConnected && metadataSaysLinked);

      return json(200, {
        ok: true,
        status: {
          uid,
          studentDocId: ctx.studentDocId || uid,
          profileEmail: emailState.profileEmail,
          emailVerified: emailState.isVerified,
          verificationSource: emailState.verificationSource,
          pendingEmail: emailState.pendingEmail,
          googleConnected: isGoogleConnected && metadataSaysLinked,
          googleProviderLinkedInAuth: isGoogleConnected,
          googleEmail: isGoogleConnected
            ? normalizeStudentEmail(googleProviderEntry?.email || ctx.userDoc?.googleEmail || "")
            : null,
          googleLinkedAt: ctx.userDoc?.googleLinkedAt || ctx.studentDoc?.googleLinkedAt || null,
          needsAttention,
          hasAlternativeSignIn,
          providers: providerData.map((p) => p.providerId),
        },
      });
    }

    // =========================================================================
    // ACTION 3: SAVE PROFILE EMAIL & SEND 6-DIGIT VERIFICATION CODE VIA RESEND
    // =========================================================================
    if (action === "save_and_send_email_verification") {
      const cleanEmail = normalizeStudentEmail(body.email);
      if (!isValidRealStudentEmail(cleanEmail)) {
        return json(400, { error: "Please enter a valid personal email address." });
      }

      const excludeIds = new Set<string>(
        [uid, ctx.studentDocId || ""].filter(Boolean)
      );
      const available = await isEmailAvailableForStudent(cleanEmail, excludeIds);
      if (!available) {
        return json(409, {
          code: "DUPLICATE_EMAIL",
          error: STUDENT_GOOGLE_ERROR_MESSAGES.DUPLICATE_EMAIL,
        });
      }

      // If Firebase Auth already has this exact email verified, mark verified immediately
      if (
        authUser.emailVerified === true &&
        normalizeStudentEmail(authUser.email) === cleanEmail
      ) {
        const nowIso = new Date().toISOString();
        await syncCanonicalStudentDocs(ctx, {
          email: cleanEmail,
          verifiedProfileEmail: cleanEmail,
          profileEmailVerified: true,
          emailVerifiedAt: nowIso,
          emailVerificationPending: null,
          emailVerificationCodeHash: null,
          emailVerificationExpiresAt: null,
          emailVerificationAttempts: 0,
        });
        await adminDb
          .collection("emailRegistry")
          .doc(emailToDocKey(cleanEmail))
          .set(
            {
              email: cleanEmail,
              ownerId: uid,
              role: "STUDENT",
              claimedAt: new Date(),
            },
            { merge: true }
          )
          .catch(() => undefined);

        return json(200, {
          ok: true,
          alreadyVerified: true,
          email: cleanEmail,
          message: "Your email address is verified and ready for Google account connection.",
        });
      }

      // Generate secure 6-digit OTP (15 min TTL, hashed in Firestore)
      const otpCode = String(randomInt(100000, 1000000));
      const codeHash = hashOtpCode(uid, cleanEmail, otpCode);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      await adminDb
        .collection("users")
        .doc(uid)
        .set(
          {
            email: emailState.isVerified ? emailState.profileEmail : cleanEmail,
            emailVerificationPending: cleanEmail,
            emailVerificationCodeHash: codeHash,
            emailVerificationExpiresAt: expiresAt,
            emailVerificationAttempts: 0,
            updatedAt: new Date(),
          },
          { merge: true }
        );

      const studentName = String(
        ctx.studentDoc?.fullName ||
          ctx.studentDoc?.name ||
          ctx.userDoc?.fullName ||
          ctx.userDoc?.name ||
          authUser.displayName ||
          "Student"
      );

      const emailResult = await sendActionableNotificationEmail({
        to: cleanEmail,
        recipientName: studentName,
        title: "Verify Your Student Email Address",
        message: `Use the 6-digit verification code below in your Jaystarbliss Studios student settings to confirm ownership of ${cleanEmail}. This code expires in 15 minutes.`,
        category: "account_security",
        priority: "high",
        details: [
          { label: "Verification Code", value: otpCode },
          { label: "Email Address", value: cleanEmail },
          { label: "Expires In", value: "15 minutes" },
        ],
        actionPath: "/portal/student/settings",
        actionText: "Return to Student Settings",
        footerNote:
          "If you did not request this verification code, you can safely ignore this email.",
        idempotencyKeyPrefix: `student-email-verify-${uid}-${Date.now()}`,
      });

      if (!emailResult.success) {
        return json(502, {
          error:
            "We could not deliver the verification email right now. Please double-check your email address and try again.",
        });
      }

      return json(200, {
        ok: true,
        alreadyVerified: false,
        pendingEmail: cleanEmail,
        message: `A 6-digit verification code has been sent to ${cleanEmail}.`,
      });
    }

    // =========================================================================
    // ACTION 4: VERIFY 6-DIGIT EMAIL CODE
    // =========================================================================
    if (action === "verify_email_code") {
      const submittedCode = String(body.code || "").replace(/\s+/g, "").trim();
      if (!/^\d{6}$/.test(submittedCode)) {
        return json(400, { error: "Please enter the 6-digit verification code sent to your email." });
      }

      const freshUserSnap = await adminDb.collection("users").doc(uid).get();
      const freshUser = freshUserSnap.exists ? freshUserSnap.data() || {} : {};
      const pendingEmail = normalizeStudentEmail(freshUser.emailVerificationPending);
      const expectedHash = String(freshUser.emailVerificationCodeHash || "");
      const expiresAtIso = String(freshUser.emailVerificationExpiresAt || "");
      const attempts = Number(freshUser.emailVerificationAttempts || 0);

      if (!pendingEmail || !expectedHash) {
        return json(400, {
          error: "No active email verification request was found. Please request a new code.",
        });
      }
      if (attempts >= 5) {
        return json(429, {
          error: "Too many incorrect verification attempts. Please request a fresh verification code.",
        });
      }
      if (!expiresAtIso || Date.now() > Date.parse(expiresAtIso)) {
        return json(400, {
          error: "This verification code has expired. Please request a new code.",
        });
      }

      const candidateHash = hashOtpCode(uid, pendingEmail, submittedCode);
      if (candidateHash !== expectedHash) {
        await adminDb
          .collection("users")
          .doc(uid)
          .set({ emailVerificationAttempts: attempts + 1, updatedAt: new Date() }, { merge: true });
        return json(400, {
          error: "Incorrect verification code. Please check your inbox and try again.",
        });
      }

      // Re-verify global email uniqueness right before finalizing
      const excludeIds = new Set<string>([uid, ctx.studentDocId || ""].filter(Boolean));
      const available = await isEmailAvailableForStudent(pendingEmail, excludeIds);
      if (!available) {
        return json(409, {
          code: "DUPLICATE_EMAIL",
          error: STUDENT_GOOGLE_ERROR_MESSAGES.DUPLICATE_EMAIL,
        });
      }

      const nowIso = new Date().toISOString();
      await syncCanonicalStudentDocs(ctx, {
        email: pendingEmail,
        verifiedProfileEmail: pendingEmail,
        profileEmailVerified: true,
        emailVerifiedAt: nowIso,
        emailVerificationPending: null,
        emailVerificationCodeHash: null,
        emailVerificationExpiresAt: null,
        emailVerificationAttempts: 0,
      });

      await adminDb
        .collection("emailRegistry")
        .doc(emailToDocKey(pendingEmail))
        .set(
          {
            email: pendingEmail,
            ownerId: uid,
            role: "STUDENT",
            claimedAt: new Date(),
          },
          { merge: true }
        )
        .catch(() => undefined);

      return json(200, {
        ok: true,
        email: pendingEmail,
        emailVerified: true,
        message: "Your email address has been verified. You can now connect your Google account.",
      });
    }

    // =========================================================================
    // ACTION 5: SYNC & VERIFY GOOGLE ACCOUNT LINK (called after linkWithPopup)
    // =========================================================================
    if (action === "sync_google_link") {
      if (!googleProviderEntry) {
        return json(400, {
          code: "PROVIDER_NOT_LINKED",
          error: STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE,
        });
      }

      const googleEmail = normalizeStudentEmail(googleProviderEntry.email);
      // Google accounts returned by Google OAuth always assert verified email; verify against Auth record too
      const googleIdentityValid = validateGoogleLinkIdentity({
        verifiedProfileEmail: emailState.profileEmail,
        profileEmailIsVerified: emailState.isVerified,
        googleProviderEmail: googleEmail,
        googleEmailVerified: Boolean(googleEmail),
      });

      if (!googleIdentityValid.ok) {
        // Immediately roll back the mismatched Google link in Firebase Auth so no mismatched link persists
        await adminAuth
          .updateUser(uid, { providersToUnlink: ["google.com"] })
          .catch(() => undefined);
        return json(400, {
          code: googleIdentityValid.code,
          error: googleIdentityValid.error,
        });
      }

      const nowIso = new Date().toISOString();
      // Store ONLY minimal safe metadata — NEVER passwords, access tokens, or refresh tokens
      await syncCanonicalStudentDocs(ctx, {
        googleAuthLinked: true,
        googleEmail: googleIdentityValid.googleEmail,
        googleProviderId: "google.com",
        googleLinkedAt: nowIso,
        googleDisconnectedAt: null,
      });

      await adminDb
        .collection("emailRegistry")
        .doc(emailToDocKey(googleIdentityValid.googleEmail))
        .set(
          {
            email: googleIdentityValid.googleEmail,
            ownerId: uid,
            role: "STUDENT",
            claimedAt: new Date(),
          },
          { merge: true }
        )
        .catch(() => undefined);

      await adminDb
        .collection("adminAuditLogs")
        .add({
          action: "student_google_account_linked",
          actorUid: uid,
          actorRole: "STUDENT",
          studentDocId: ctx.studentDocId || uid,
          googleEmail: googleIdentityValid.googleEmail,
          timestamp: new Date(),
        })
        .catch(() => undefined);

      return json(200, {
        ok: true,
        googleConnected: true,
        googleEmail: googleIdentityValid.googleEmail,
        googleLinkedAt: nowIso,
        message: "Your Google account has been connected. You can now use Continue with Google to sign in.",
      });
    }

    // =========================================================================
    // ACTION 6: DISCONNECT GOOGLE ACCOUNT (safe unlink preserving UID & records)
    // =========================================================================
    if (action === "disconnect_google") {
      const disconnectEval = evaluateGoogleDisconnect({
        providerData,
        userDoc: ctx.userDoc,
        studentDoc: ctx.studentDoc,
        authTimeSeconds: typeof decoded.auth_time === "number" ? decoded.auth_time : null,
      });

      if (!disconnectEval.allowed) {
        return json(disconnectEval.code === "RECENT_AUTH_REQUIRED" ? 403 : 400, {
          code: disconnectEval.code,
          error: disconnectEval.error,
        });
      }

      // Unlink google.com from Firebase Auth without deleting the user account
      if (googleProviderEntry) {
        await adminAuth.updateUser(uid, { providersToUnlink: ["google.com"] });
      }

      const nowIso = new Date().toISOString();
      await syncCanonicalStudentDocs(ctx, {
        googleAuthLinked: false,
        googleEmail: null,
        googleProviderId: null,
        googleDisconnectedAt: nowIso,
      });

      await adminDb
        .collection("adminAuditLogs")
        .add({
          action: "student_google_account_disconnected",
          actorUid: uid,
          actorRole: "STUDENT",
          studentDocId: ctx.studentDocId || uid,
          timestamp: new Date(),
        })
        .catch(() => undefined);

      return json(200, {
        ok: true,
        googleConnected: false,
        message: "Your Google account has been disconnected. You can continue signing in with your existing credentials.",
      });
    }

    return json(400, { error: "Unsupported action." });
  } catch (err: any) {
    console.error("student-google-auth error:", err?.code || err?.message);
    return json(500, {
      error: STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE,
    });
  }
};
