import type { Handler } from "@netlify/functions";
import { createHash, createPublicKey, randomInt, verify as cryptoVerify } from "node:crypto";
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
  isValidRealStudentEmail,
  normalizeStudentEmail,
  resolveCanonicalStudentEmailState,
  validateGoogleLinkIdentity,
} from "../../api/_lib/student-google-auth-core";
import {
  DIRECT_GOOGLE_WORKSPACE_TYPES,
  UNIFIED_AUTH_MESSAGES,
  evaluateUnifiedGoogleSignIn,
  resolveAuthorizedWorkspaces,
  userHasAlternativeSignInMethod,
} from "../../api/_lib/unified-auth-core";

const SUPER_ADMIN_EMAILS_SET = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
]);

function maskUid(uid: string): string {
  const clean = String(uid || "").trim();
  if (clean.length <= 8) return clean ? `${clean.slice(0, 2)}***` : "";
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function maskEmail(email: string): string {
  const clean = normalizeStudentEmail(email);
  const at = clean.indexOf("@");
  if (at <= 1) return clean ? `***${clean.slice(at)}` : "";
  return `${clean.slice(0, 2)}***${clean.slice(at)}`;
}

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
    .update(`jbs_unified_email_verify_v1:${uid}:${email}:${code}`)
    .digest("hex");

// ============================================================================
// GOOGLE IDENTITY SERVICES (ONE TAP) ID TOKEN CRYPTOGRAPHIC VERIFICATION
// ============================================================================

interface GoogleJwk {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface GoogleIdTokenPayload {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  exp: number;
  iat: number;
  nonce?: string;
}

let cachedGoogleJwks: { keys: GoogleJwk[]; expiresAt: number } | null = null;

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && cachedGoogleJwks && Date.now() < cachedGoogleJwks.expiresAt) {
    return cachedGoogleJwks.keys;
  }
  const resp = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) {
    throw new Error("Unable to fetch Google public signing keys.");
  }
  const data = (await resp.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  const cacheControl = resp.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Math.max(Number(maxAgeMatch[1]), 60), 3600) : 900;
  cachedGoogleJwks = { keys, expiresAt: Date.now() + ttlSec * 1000 };
  return keys;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const normalized = mod ? padded + "=".repeat(4 - mod) : padded;
  return Buffer.from(normalized, "base64");
}

function getAllowedGoogleClientIds(): string[] {
  const raw = [
    process.env.GOOGLE_OAUTH_CLIENT_ID,
    process.env.GOOGLE_CLIENT_ID,
    process.env.VITE_GOOGLE_CLIENT_ID,
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

function isOriginAllowedForOneTap(headers: Record<string, string | undefined>): boolean {
  const origin = String(headers.origin || headers.Origin || "").trim();
  const referer = String(headers.referer || headers.Referer || "").trim();
  const source = origin || referer;
  if (!source) return true; // Non-browser/server invocation

  try {
    const parsed = new URL(source);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1") return true;
    if (
      host === "jaystarblissstudios.com" ||
      host === "www.jaystarblissstudios.com" ||
      host.endsWith(".jaystarblissstudios.com") ||
      host.endsWith(".netlify.app") ||
      host.endsWith(".run.app")
    ) {
      return true;
    }
    const configuredAppUrl = String(process.env.PUBLIC_APP_URL || "").trim();
    if (configuredAppUrl) {
      try {
        if (new URL(configuredAppUrl).hostname.toLowerCase() === host) return true;
      } catch {
        // ignore invalid env URL
      }
    }
    const extraAllowed = String(process.env.ECOSYSTEM_ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const candidate of extraAllowed) {
      try {
        if (new URL(candidate).hostname.toLowerCase() === host) return true;
      } catch {
        // ignore
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function verifyGoogleOneTapIdToken(
  idToken: string,
  expectedNonce?: string
): Promise<GoogleIdTokenPayload> {
  const allowedClientIds = getAllowedGoogleClientIds();
  if (allowedClientIds.length === 0) {
    throw new Error("GOOGLE_ONE_TAP_NOT_CONFIGURED");
  }

  const parts = String(idToken || "").trim().split(".");
  if (parts.length !== 3) {
    throw new Error("INVALID_GOOGLE_TOKEN_FORMAT");
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString("utf8")) as {
    alg?: string;
    kid?: string;
    typ?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString("utf8")) as GoogleIdTokenPayload;

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("UNSUPPORTED_GOOGLE_TOKEN_ALG");
  }

  // Locate JWK by kid (retry once with forced key refresh for key rotation)
  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error("UNKNOWN_GOOGLE_SIGNING_KEY");
  }

  const publicKey = createPublicKey({ key: jwk as any, format: "jwk" });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = base64UrlDecode(signatureB64);

  const validSig = cryptoVerify("RSA-SHA256", signingInput, publicKey, signature);
  if (!validSig) {
    throw new Error("INVALID_GOOGLE_TOKEN_SIGNATURE");
  }

  // Validate issuer
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
    throw new Error("INVALID_GOOGLE_TOKEN_ISSUER");
  }

  // Validate audience against configured Google OAuth Client ID(s)
  if (!payload.aud || !allowedClientIds.includes(payload.aud)) {
    throw new Error("INVALID_GOOGLE_TOKEN_AUDIENCE");
  }

  // Validate expiration and issued-at
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) {
    throw new Error("EXPIRED_GOOGLE_TOKEN");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("FUTURE_GOOGLE_TOKEN");
  }

  // Validate subject and verified email
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new Error("MISSING_GOOGLE_SUBJECT");
  }
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!emailVerified || !isValidRealStudentEmail(payload.email)) {
    throw new Error("UNVERIFIED_GOOGLE_EMAIL");
  }

  // Validate nonce if client supplied one
  if (expectedNonce && String(payload.nonce || "") !== String(expectedNonce)) {
    throw new Error("GOOGLE_TOKEN_NONCE_MISMATCH");
  }

  return payload;
}

// ============================================================================
// CANONICAL ACCOUNT LOADER (STRICTLY BY UID — NEVER BY EMAIL ALONE)
// ============================================================================

interface CanonicalAccountBundle {
  uid: string;
  userDoc: Record<string, any> | null;
  studentDoc: (Record<string, any> & { id: string }) | null;
  studentCollection: "individualStudents" | "students" | null;
  studentDocId: string | null;
  siblingStudentExists: boolean;
  parentDoc: Record<string, any> | null;
  tutorDoc: Record<string, any> | null;
  staffDoc: Record<string, any> | null;
  schoolDoc: (Record<string, any> & { id: string }) | null;
}

async function loadCanonicalAccountByUid(
  uid: string,
  verifiedAuthEmail?: string | null
): Promise<CanonicalAccountBundle> {
  const [userSnap, parentSnap, tutorSnap, staffSnap] = await Promise.all([
    adminDb.collection("users").doc(uid).get().catch(() => null),
    adminDb.collection("parents").doc(uid).get().catch(() => null),
    adminDb.collection("tutors").doc(uid).get().catch(() => null),
    adminDb.collection("staff").doc(uid).get().catch(() => null),
  ]);

  let userDoc: Record<string, any> | null = userSnap?.exists
    ? { id: userSnap.id, ...(userSnap.data() || {}) }
    : null;
  const parentDoc = parentSnap?.exists ? { id: parentSnap.id, ...(parentSnap.data() || {}) } : null;
  let tutorDoc: Record<string, any> | null = tutorSnap?.exists
    ? { id: tutorSnap.id, ...(tutorSnap.data() || {}) }
    : null;
  let staffDoc: Record<string, any> | null = staffSnap?.exists
    ? { id: staffSnap.id, ...(staffSnap.data() || {}) }
    : null;

  // Support legacy tutor / school tutor / staff documents keyed by auto-ID with firebaseUid/userId == uid
  if (!tutorDoc) {
    for (const uidField of ["firebaseUid", "userId", "uid"] as const) {
      const qSnap = await adminDb
        .collection("tutors")
        .where(uidField, "==", uid)
        .limit(1)
        .get()
        .catch(() => null);
      if (qSnap && !qSnap.empty) {
        tutorDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
        break;
      }
    }
  }
  if (!staffDoc) {
    for (const uidField of ["firebaseUid", "userId", "uid"] as const) {
      const qSnap = await adminDb
        .collection("staff")
        .where(uidField, "==", uid)
        .limit(1)
        .get()
        .catch(() => null);
      if (qSnap && !qSnap.empty) {
        staffDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
        break;
      }
    }
  }

  // Non-destructive read-time resolution for configured Super Admin accounts if users/{uid} lacks role
  const cleanVerifiedEmail = normalizeStudentEmail(verifiedAuthEmail);
  if (cleanVerifiedEmail && SUPER_ADMIN_EMAILS_SET.has(cleanVerifiedEmail)) {
    if (!userDoc) {
      userDoc = {
        id: uid,
        uid,
        email: cleanVerifiedEmail,
        role: "SUPER_ADMIN",
        accountStatus: "ACTIVE",
        status: "ACTIVE",
        _ephemeralSuperAdminBootstrap: true,
      };
    } else if (!String(userDoc.role || "").trim()) {
      userDoc = {
        ...userDoc,
        role: "SUPER_ADMIN",
      };
    }
  }

  // Resolve School Administrator doc strictly by schoolId on users/{uid} OR adminUid/userId == uid
  let schoolDoc: (Record<string, any> & { id: string }) | null = null;
  const declaredSchoolId = String(userDoc?.schoolId || "").trim();
  const userRoleUpper = String(userDoc?.role || "").trim().toUpperCase();
  const isDeclaredSchoolAdmin = ["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN", "PARTNER_SCHOOL", "INSTITUTION"].includes(
    userRoleUpper
  );
  if (declaredSchoolId && isDeclaredSchoolAdmin) {
    const sSnap = await adminDb.collection("schools").doc(declaredSchoolId).get().catch(() => null);
    if (sSnap?.exists) {
      schoolDoc = { id: sSnap.id, ...(sSnap.data() || {}) };
    }
  }
  if (!schoolDoc) {
    for (const uidField of ["adminUid", "userId"] as const) {
      const qSnap = await adminDb
        .collection("schools")
        .where(uidField, "==", uid)
        .limit(1)
        .get()
        .catch(() => null);
      if (qSnap && !qSnap.empty) {
        schoolDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
        break;
      }
    }
  }

  // Resolve Student doc strictly by users/{uid}.studentDocId OR doc(uid) OR firebaseUid/userId == uid
  let studentDoc: (Record<string, any> & { id: string }) | null = null;
  let studentCollection: "individualStudents" | "students" | null = null;
  let studentDocId: string | null = null;

  const candidateIds = Array.from(
    new Set(
      [userDoc?.studentDocId, userDoc?.studentId, userDoc?.individualStudentId, uid]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    )
  );

  for (const candId of candidateIds) {
    const [indSnap, stdSnap] = await Promise.all([
      adminDb.collection("individualStudents").doc(candId).get().catch(() => null),
      adminDb.collection("students").doc(candId).get().catch(() => null),
    ]);
    if (indSnap?.exists) {
      const d = indSnap.data() || {};
      const ownerUid = String(d.firebaseUid || d.userId || "").trim();
      if (!ownerUid || ownerUid === uid || candId === uid || candId === userDoc?.studentDocId) {
        studentDoc = { id: indSnap.id, ...d };
        studentCollection = "individualStudents";
        studentDocId = indSnap.id;
        break;
      }
    }
    if (stdSnap?.exists) {
      const d = stdSnap.data() || {};
      const ownerUid = String(d.firebaseUid || d.userId || "").trim();
      if (!ownerUid || ownerUid === uid || candId === uid || candId === userDoc?.studentDocId) {
        studentDoc = { id: stdSnap.id, ...d };
        studentCollection = "students";
        studentDocId = stdSnap.id;
        break;
      }
    }
  }

  if (!studentDoc) {
    for (const col of ["individualStudents", "students"] as const) {
      for (const uidField of ["firebaseUid", "userId"] as const) {
        const qSnap = await adminDb
          .collection(col)
          .where(uidField, "==", uid)
          .limit(1)
          .get()
          .catch(() => null);
        if (qSnap && !qSnap.empty) {
          studentDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
          studentCollection = col;
          studentDocId = qSnap.docs[0].id;
          break;
        }
      }
      if (studentDoc) break;
    }
  }

  let siblingStudentExists = false;
  if (studentDocId && studentCollection) {
    const siblingCol = studentCollection === "students" ? "individualStudents" : "students";
    const sibSnap = await adminDb.collection(siblingCol).doc(studentDocId).get().catch(() => null);
    siblingStudentExists = Boolean(sibSnap?.exists);
  }

  return {
    uid,
    userDoc,
    studentDoc,
    studentCollection,
    studentDocId,
    siblingStudentExists,
    parentDoc,
    tutorDoc,
    staffDoc,
    schoolDoc,
  };
}

async function persistAccountAuthMetadata(
  bundle: CanonicalAccountBundle,
  patch: Record<string, unknown>
): Promise<void> {
  const writes: Promise<any>[] = [];
  const stamped = { ...patch, updatedAt: new Date() };

  if (bundle.userDoc) {
    writes.push(adminDb.collection("users").doc(bundle.uid).set(stamped, { merge: true }));
  }
  if (bundle.studentDocId && bundle.studentCollection) {
    writes.push(
      adminDb.collection(bundle.studentCollection).doc(bundle.studentDocId).set(stamped, { merge: true })
    );
    if (bundle.siblingStudentExists) {
      const siblingCol = bundle.studentCollection === "students" ? "individualStudents" : "students";
      writes.push(adminDb.collection(siblingCol).doc(bundle.studentDocId).set(stamped, { merge: true }));
    }
  }
  if (bundle.parentDoc) {
    writes.push(adminDb.collection("parents").doc(bundle.uid).set(stamped, { merge: true }));
  }
  if (bundle.tutorDoc) {
    writes.push(adminDb.collection("tutors").doc(bundle.uid).set(stamped, { merge: true }));
  }
  if (bundle.staffDoc) {
    writes.push(adminDb.collection("staff").doc(bundle.uid).set(stamped, { merge: true }));
  }

  await Promise.all(writes);
}

function collectSelfOwnedIds(bundle: CanonicalAccountBundle): string[] {
  return Array.from(
    new Set(
      [
        bundle.uid,
        bundle.studentDocId,
        bundle.schoolDoc?.id,
        bundle.userDoc?.schoolId,
        bundle.tutorDoc?.id,
        bundle.staffDoc?.id,
        bundle.parentDoc?.id,
      ]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    )
  );
}

async function isEmailClaimedByAnotherAccount(
  cleanEmail: string,
  ownerUid: string,
  additionalSelfIds: Array<string | null | undefined> = []
): Promise<boolean> {
  const allowedOwnerIds = new Set(
    [ownerUid, ...additionalSelfIds].map((v) => String(v || "").trim()).filter(Boolean)
  );

  // 1. Authoritative Firebase Auth UID ownership check
  try {
    const authUser = await adminAuth.getUserByEmail(cleanEmail);
    if (authUser && !allowedOwnerIds.has(authUser.uid)) {
      return true;
    }
  } catch (err: any) {
    if (err?.code !== "auth/user-not-found") {
      console.warn("[unified-google-auth] getUserByEmail warning:", err?.code || "unknown");
    }
  }

  // 2. Email registry ownership check (conflict ONLY if claimed by a different UID)
  const regSnap = await adminDb
    .collection("emailRegistry")
    .doc(emailToDocKey(cleanEmail))
    .get()
    .catch(() => null);
  if (regSnap?.exists) {
    const regData = regSnap.data() || {};
    const regOwnerUid = String(regData.uid || regData.ownerUid || "").trim();
    const regOwnerDocId = String(regData.docId || "").trim();
    if (regOwnerUid && !allowedOwnerIds.has(regOwnerUid)) {
      return true;
    }
    if (!regOwnerUid && regOwnerDocId && !allowedOwnerIds.has(regOwnerDocId)) {
      return true;
    }
  }

  // 3. Canonical users/{uid} documents: doc.id IS the Firebase Auth UID
  const userEmailChecks = await Promise.all([
    adminDb.collection("users").where("email", "==", cleanEmail).limit(3).get().catch(() => null),
    adminDb.collection("users").where("googleEmail", "==", cleanEmail).limit(3).get().catch(() => null),
  ]);
  for (const snap of userEmailChecks) {
    if (!snap || snap.empty) continue;
    for (const d of snap.docs) {
      const data = d.data() || {};
      const linkedUids = [d.id, data.uid, data.firebaseUid, data.userId, data.studentDocId]
        .map((v) => String(v || "").trim())
        .filter(Boolean);
      const belongsToSelf = linkedUids.some((id) => allowedOwnerIds.has(id));
      if (!belongsToSelf) return true;
    }
  }

  // 4. Role profile collections: treat as conflict ONLY when the matching doc
  //    explicitly belongs to a DIFFERENT UID (never falsely block a school admin
  //    whose schools/{schoolId} lacks adminUid, or an admin listed as contactEmail).
  const roleDocChecks = [
    { col: "individualStudents", field: "email" },
    { col: "students", field: "email" },
    { col: "parents", field: "email" },
    { col: "tutors", field: "email" },
    { col: "staff", field: "email" },
    { col: "schools", field: "email" },
    { col: "schools", field: "contactEmail" },
  ];

  const results = await Promise.all(
    roleDocChecks.map((c) =>
      adminDb
        .collection(c.col)
        .where(c.field, "==", cleanEmail)
        .limit(3)
        .get()
        .catch(() => null)
    )
  );

  for (const snap of results) {
    if (!snap || snap.empty) continue;
    for (const d of snap.docs) {
      const data = d.data() || {};
      const explicitOwners = [data.uid, data.firebaseUid, data.userId, data.adminUid]
        .map((v) => String(v || "").trim())
        .filter(Boolean);
      if (allowedOwnerIds.has(d.id) || explicitOwners.some((id) => allowedOwnerIds.has(id))) {
        continue;
      }
      // Only treat as owned by another user if it explicitly declares another UID
      if (explicitOwners.length > 0) {
        return true;
      }
    }
  }

  return false;
}

async function writeSecurityAuditLog(entry: {
  action: string;
  actorUid: string;
  email?: string;
  details: string;
}): Promise<void> {
  await adminDb
    .collection("audit_logs")
    .add({
      action: entry.action,
      category: "ACCOUNT_SECURITY",
      actorUid: entry.actorUid,
      email: entry.email || null,
      details: entry.details,
      createdAt: new Date(),
    })
    .catch(() => undefined);
}

// ============================================================================
// MAIN HANDLER
// ============================================================================

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);

  if (event.httpMethod !== "POST") {
    return json(405, { ok: false, error: "Method Not Allowed" });
  }

  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, {
      ok: false,
      code: "SERVICE_UNAVAILABLE",
      error: "Authentication verification service is temporarily unavailable.",
    });
  }

  let body: Record<string, any> = {};
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { ok: false, error: "Invalid request payload." });
  }

  const action = String(body.action || "").trim();

  // ==========================================================================
  // PUBLIC-FACING ONE TAP ACTION (Verified via Google ID Token Signature)
  // ==========================================================================
  if (action === "verify_one_tap_credential") {
    if (!isOriginAllowedForOneTap(event.headers || {})) {
      return json(403, {
        ok: false,
        code: "ORIGIN_NOT_ALLOWED",
        error: "Sign-in request origin is not authorised.",
      });
    }

    const credential = String(body.credential || "").trim();
    const expectedNonce = body.nonce ? String(body.nonce).trim() : undefined;
    if (!credential) {
      return json(400, { ok: false, code: "MISSING_CREDENTIAL", error: "Missing Google credential." });
    }

    let googlePayload: GoogleIdTokenPayload;
    try {
      googlePayload = await verifyGoogleOneTapIdToken(credential, expectedNonce);
    } catch (err: any) {
      const reason = String(err?.message || "");
      console.warn("[unified-google-auth] One Tap token rejected:", reason);
      if (reason === "GOOGLE_ONE_TAP_NOT_CONFIGURED") {
        return json(503, {
          ok: false,
          code: "ONE_TAP_UNAVAILABLE",
          error: "Google One Tap is not yet configured on the server. Please use another sign-in method.",
        });
      }
      if (reason === "UNVERIFIED_GOOGLE_EMAIL") {
        return json(403, {
          ok: false,
          code: "UNVERIFIED_GOOGLE_EMAIL",
          error: "Your Google account email is not verified. Please use a verified Google account.",
        });
      }
      return json(401, {
        ok: false,
        code: "INVALID_GOOGLE_CREDENTIAL",
        error: UNIFIED_AUTH_MESSAGES.UNABLE_TO_VERIFY,
      });
    }

    // Look up ALREADY-LINKED Firebase account strictly by Google provider UID (`sub`).
    // NEVER creates a Firebase Auth user and NEVER auto-links by email!
    let existingAuthUser: any = null;
    try {
      existingAuthUser = await adminAuth.getUserByProviderUid("google.com", googlePayload.sub);
    } catch (lookupErr: any) {
      if (lookupErr?.code !== "auth/user-not-found") {
        console.warn("[unified-google-auth] getUserByProviderUid warning:", lookupErr?.code || "unknown");
      }
      return json(404, {
        ok: false,
        code: "GOOGLE_NOT_CONNECTED",
        error: UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED,
      });
    }

    const bundle = await loadCanonicalAccountByUid(
      existingAuthUser.uid,
      googlePayload.email || existingAuthUser.email
    );
    const evaluation = evaluateUnifiedGoogleSignIn({
      uid: existingAuthUser.uid,
      tokenEmail: googlePayload.email || existingAuthUser.email,
      tokenEmailVerified: true,
      authDisabled: existingAuthUser.disabled === true,
      authCreationTime: existingAuthUser.metadata?.creationTime || null,
      authLastSignInTime: existingAuthUser.metadata?.lastSignInTime || null,
      providerData: existingAuthUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
      parentDoc: bundle.parentDoc,
      tutorDoc: bundle.tutorDoc,
      staffDoc: bundle.staffDoc,
      schoolDoc: bundle.schoolDoc,
      viaOneTap: true,
    });

    if (!evaluation.allowed) {
      return json(evaluation.code === "ACCOUNT_RESTRICTED" ? 403 : 404, {
        ok: false,
        code: evaluation.code,
        error: evaluation.error,
      });
    }

    // Non-destructively sync Google metadata for legacy already-linked accounts
    if (evaluation.shouldSyncLegacyGoogleLink && !bundle.userDoc?._ephemeralSuperAdminBootstrap) {
      await persistAccountAuthMetadata(bundle, {
        googleAuthLinked: true,
        googleEmail: evaluation.googleEmail,
        googleProviderId: "google.com",
      }).catch(() => undefined);
    }

    const customToken = await adminAuth.createCustomToken(existingAuthUser.uid, {
      authMethod: "google_one_tap",
      primaryRole: evaluation.resolution.primaryRole,
    });

    return json(200, {
      ok: true,
      customToken,
      account: {
        uid: evaluation.resolution.uid,
        displayName: evaluation.resolution.displayName,
        email: evaluation.resolution.email,
        primaryRole: evaluation.resolution.primaryRole,
        workspaces: evaluation.resolution.workspaces,
        forcePasswordReset: evaluation.resolution.forcePasswordReset,
        tempPasswordExpiresAt: evaluation.resolution.tempPasswordExpiresAt,
      },
    });
  }

  // ==========================================================================
  // AUTHENTICATED ACTIONS (Require valid Firebase ID Token)
  // ==========================================================================
  const authHeader = String(event.headers?.authorization || event.headers?.Authorization || "").trim();
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    return json(401, { ok: false, error: "Authentication token required." });
  }

  let decodedToken: any;
  try {
    decodedToken = await adminAuth.verifyIdToken(idToken, true);
  } catch (err: any) {
    const code = String(err?.code || "");
    return json(401, {
      ok: false,
      code: code === "auth/id-token-revoked" ? "SESSION_REVOKED" : "INVALID_SESSION",
      error: "Your sign-in session is invalid or has expired. Please sign in again.",
    });
  }

  const uid = String(decodedToken.uid || "").trim();
  if (!uid) {
    return json(401, { ok: false, error: "Invalid authenticated identity." });
  }

  const authUser = await adminAuth.getUser(uid).catch(() => null);
  if (!authUser) {
    return json(404, { ok: false, error: "Authenticated account not found." });
  }

  const verifiedCallerEmail =
    decodedToken.email_verified === true || authUser.emailVerified === true
      ? decodedToken.email || authUser.email || null
      : null;
  const bundle = await loadCanonicalAccountByUid(uid, verifiedCallerEmail);

  // --------------------------------------------------------------------------
  // ACTION 1: RESOLVE AUTHORIZED WORKSPACES (Used on login, restore, multi-tab)
  // --------------------------------------------------------------------------
  if (action === "resolve_workspaces") {
    const resolution = resolveAuthorizedWorkspaces({
      uid,
      authEmail: authUser.email || decodedToken.email || null,
      authDisplayName: authUser.displayName || null,
      authDisabled: authUser.disabled === true,
      providerData: authUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
      parentDoc: bundle.parentDoc,
      tutorDoc: bundle.tutorDoc,
      staffDoc: bundle.staffDoc,
      schoolDoc: bundle.schoolDoc,
    });

    if (!resolution.ok) {
      return json(resolution.code === "NO_ACCOUNT" ? 404 : 403, {
        ok: false,
        code: resolution.code,
        error: resolution.error || UNIFIED_AUTH_MESSAGES.UNABLE_TO_VERIFY,
      });
    }

    return json(200, {
      ok: true,
      account: {
        uid: resolution.uid,
        displayName: resolution.displayName,
        email: resolution.email,
        primaryRole: resolution.primaryRole,
        workspaces: resolution.workspaces,
        forcePasswordReset: resolution.forcePasswordReset,
        tempPasswordExpiresAt: resolution.tempPasswordExpiresAt,
      },
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 2: VERIFY STANDARD GOOGLE REDIRECT SESSION (ALL ROLES)
  // --------------------------------------------------------------------------
  if (action === "verify_google_session") {
    const evaluation = evaluateUnifiedGoogleSignIn({
      uid,
      tokenEmail: decodedToken.email || authUser.email,
      tokenEmailVerified: decodedToken.email_verified === true || authUser.emailVerified === true,
      authDisabled: authUser.disabled === true,
      authCreationTime: authUser.metadata?.creationTime || null,
      authLastSignInTime: authUser.metadata?.lastSignInTime || null,
      providerData: authUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
      parentDoc: bundle.parentDoc,
      tutorDoc: bundle.tutorDoc,
      staffDoc: bundle.staffDoc,
      schoolDoc: bundle.schoolDoc,
      viaOneTap: false,
    });

    if (!evaluation.allowed) {
      // Only delete a confirmed brand-new Google-only orphan that has ZERO Firestore records.
      // NEVER automatically unlink providers from an existing account during sign-in.
      if (evaluation.shouldDeleteOrphanAuthUser) {
        await adminAuth.deleteUser(uid).catch((delErr) => {
          console.warn("[unified-google-auth] Orphan Auth cleanup skipped:", delErr?.code || "unknown");
        });
      }
      return json(evaluation.code === "ACCOUNT_RESTRICTED" ? 403 : 404, {
        ok: false,
        code: evaluation.code,
        error: evaluation.error,
      });
    }

    // Non-destructively backfill Google linkage metadata on existing verified accounts
    if (evaluation.shouldSyncLegacyGoogleLink && !bundle.userDoc?._ephemeralSuperAdminBootstrap) {
      await persistAccountAuthMetadata(bundle, {
        googleAuthLinked: true,
        googleEmail: evaluation.googleEmail,
        googleProviderId: "google.com",
      }).catch(() => undefined);
    }

    return json(200, {
      ok: true,
      account: {
        uid: evaluation.resolution.uid,
        displayName: evaluation.resolution.displayName,
        email: evaluation.resolution.email,
        primaryRole: evaluation.resolution.primaryRole,
        workspaces: evaluation.resolution.workspaces,
        forcePasswordReset: evaluation.resolution.forcePasswordReset,
        tempPasswordExpiresAt: evaluation.resolution.tempPasswordExpiresAt,
      },
    });
  }

  // ==========================================================================
  // UNIFIED PROFILE GOOGLE ACCOUNT-LINKING ACTIONS (ALL ROLES)
  // ==========================================================================
  const accountResolution = resolveAuthorizedWorkspaces({
    uid,
    authEmail: authUser.email || decodedToken.email || null,
    authDisplayName: authUser.displayName || null,
    authDisabled: authUser.disabled === true,
    providerData: authUser.providerData || [],
    userDoc: bundle.userDoc,
    studentDoc: bundle.studentDoc,
    parentDoc: bundle.parentDoc,
    tutorDoc: bundle.tutorDoc,
    staffDoc: bundle.staffDoc,
    schoolDoc: bundle.schoolDoc,
  });

  if (!accountResolution.ok) {
    return json(403, {
      ok: false,
      code: accountResolution.code || "ACCOUNT_RESTRICTED",
      error: accountResolution.error || UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE,
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 3: GET GOOGLE LINK STATUS
  // --------------------------------------------------------------------------
  if (action === "get_google_link_status") {
    const emailState = resolveCanonicalStudentEmailState({
      authEmail: authUser.email || accountResolution.email,
      authEmailVerified: authUser.emailVerified,
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
    });

    const googleProvider = (authUser.providerData || []).find((p) => p.providerId === "google.com");
    const googleProviderEmail = normalizeStudentEmail(googleProvider?.email);
    const explicitlyLinked =
      bundle.userDoc?.googleAuthLinked === true || bundle.studentDoc?.googleAuthLinked === true;
    const explicitlyDisconnected =
      bundle.userDoc?.googleAuthLinked === false || bundle.studentDoc?.googleAuthLinked === false;
    const hasDirectGoogleRole = accountResolution.workspaces.some((w) =>
      DIRECT_GOOGLE_WORKSPACE_TYPES.has(w.type)
    );

    const isGoogleConnected =
      Boolean(googleProvider) &&
      !explicitlyDisconnected &&
      (explicitlyLinked || hasDirectGoogleRole || (authUser.providerData || []).length === 1);

    const effectiveProfileEmail = emailState.profileEmail || googleProviderEmail || "";
    const effectiveEmailVerified =
      emailState.isVerified ||
      (Boolean(googleProvider) &&
        Boolean(googleProviderEmail) &&
        (!emailState.profileEmail || emailState.profileEmail === googleProviderEmail));

    const needsAttention =
      (explicitlyLinked && !googleProvider) ||
      (Boolean(googleProvider) && !isGoogleConnected && !explicitlyDisconnected) ||
      (Boolean(googleProvider) &&
        effectiveEmailVerified &&
        Boolean(googleProviderEmail) &&
        Boolean(effectiveProfileEmail) &&
        googleProviderEmail !== effectiveProfileEmail);

    const hasAlternativeSignIn = userHasAlternativeSignInMethod({
      providerData: authUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
    });

    return json(200, {
      ok: true,
      status: {
        uid,
        primaryRole: accountResolution.primaryRole,
        workspaces: accountResolution.workspaces.map((w) => ({
          type: w.type,
          label: w.label,
          route: w.route,
        })),
        profileEmail: effectiveProfileEmail,
        emailVerified: effectiveEmailVerified,
        verificationSource: emailState.isVerified
          ? emailState.verificationSource
          : effectiveEmailVerified
          ? "firebase_auth"
          : "none",
        pendingEmail: emailState.pendingEmail,
        googleConnected: isGoogleConnected,
        googleProviderLinkedInAuth: Boolean(googleProvider),
        googleEmail:
          googleProviderEmail ||
          normalizeStudentEmail(bundle.userDoc?.googleEmail || bundle.studentDoc?.googleEmail) ||
          null,
        googleLinkedAt: bundle.userDoc?.googleLinkedAt || bundle.studentDoc?.googleLinkedAt || null,
        needsAttention,
        hasAlternativeSignIn,
        providers: (authUser.providerData || []).map((p) => p.providerId),
      },
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 4: SAVE & SEND EMAIL VERIFICATION CODE
  // --------------------------------------------------------------------------
  if (action === "save_and_send_email_verification") {
    const requestedEmail = normalizeStudentEmail(body.email);
    if (!isValidRealStudentEmail(requestedEmail)) {
      return json(400, {
        ok: false,
        code: "INVALID_EMAIL",
        error: "Please enter a valid personal email address.",
      });
    }

    const claimedByOther = await isEmailClaimedByAnotherAccount(
      requestedEmail,
      uid,
      collectSelfOwnedIds(bundle)
    );
    if (claimedByOther) {
      return json(409, {
        ok: false,
        code: "DUPLICATE_EMAIL",
        error: STUDENT_GOOGLE_ERROR_MESSAGES.DUPLICATE_EMAIL,
      });
    }

    const authEmailNormalized = normalizeStudentEmail(authUser.email);
    if (authUser.emailVerified && authEmailNormalized === requestedEmail) {
      const nowIso = new Date().toISOString();
      await persistAccountAuthMetadata(bundle, {
        email: requestedEmail,
        profileEmailVerified: true,
        verifiedProfileEmail: requestedEmail,
        emailVerifiedAt: nowIso,
        emailVerificationPending: null,
        emailVerificationCodeHash: null,
        emailVerificationExpiresAt: null,
        emailVerificationAttempts: 0,
      });

      await adminDb
        .collection("emailRegistry")
        .doc(emailToDocKey(requestedEmail))
        .set(
          {
            email: requestedEmail,
            uid,
            docId: bundle.studentDocId || uid,
            role: accountResolution.primaryRole,
            updatedAt: new Date(),
          },
          { merge: true }
        )
        .catch(() => undefined);

      return json(200, {
        ok: true,
        alreadyVerified: true,
        email: requestedEmail,
        message: "Your email address is verified and ready to connect with Google.",
      });
    }

    const otpCode = String(randomInt(100000, 1000000));
    const expiresAtIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const otpHash = hashOtpCode(uid, requestedEmail, otpCode);

    await persistAccountAuthMetadata(bundle, {
      emailVerificationPending: requestedEmail,
      emailVerificationCodeHash: otpHash,
      emailVerificationExpiresAt: expiresAtIso,
      emailVerificationAttempts: 0,
    });

    const sendRes = await sendActionableNotificationEmail({
      to: requestedEmail,
      recipientName: accountResolution.displayName,
      recipientRole: accountResolution.primaryRole.toLowerCase(),
      recipientUid: uid,
      subject: "Verify your email address — Jaystarbliss Dynamic Hub",
      heading: "Verify your email address",
      body: `Enter the 6-digit verification code below on your Account & Sign-in Methods page to confirm ownership of ${requestedEmail} before connecting Google sign-in.`,
      highlights: [
        { label: "Verification Code", value: otpCode },
        { label: "Valid For", value: "15 minutes" },
      ],
      category: "account_security",
      templateKey: "account_email_verification_code",
      source: "unified-google-auth",
    });

    if (!sendRes.ok) {
      return json(502, {
        ok: false,
        code: "EMAIL_SEND_FAILED",
        error: "Unable to send the verification code right now. Please try again shortly.",
      });
    }

    return json(200, {
      ok: true,
      alreadyVerified: false,
      pendingEmail: requestedEmail,
      expiresAt: expiresAtIso,
      message: `A 6-digit verification code has been sent to ${requestedEmail}.`,
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 5: VERIFY 6-DIGIT EMAIL CODE
  // --------------------------------------------------------------------------
  if (action === "verify_email_code") {
    const requestedEmail = normalizeStudentEmail(body.email);
    const code = String(body.code || "").replace(/\s+/g, "").trim();

    if (!isValidRealStudentEmail(requestedEmail) || !/^\d{6}$/.test(code)) {
      return json(400, {
        ok: false,
        code: "INVALID_CODE",
        error: "Please enter the valid 6-digit verification code sent to your email.",
      });
    }

    const holder =
      bundle.userDoc?.emailVerificationCodeHash
        ? bundle.userDoc
        : bundle.studentDoc?.emailVerificationCodeHash
        ? bundle.studentDoc
        : null;

    if (!holder || normalizeStudentEmail(holder.emailVerificationPending) !== requestedEmail) {
      return json(400, {
        ok: false,
        code: "NO_PENDING_VERIFICATION",
        error: "No active verification request was found for that email address. Please request a new code.",
      });
    }

    const attempts = Number(holder.emailVerificationAttempts || 0);
    if (attempts >= 5) {
      return json(429, {
        ok: false,
        code: "TOO_MANY_ATTEMPTS",
        error: "Too many incorrect verification attempts. Please request a fresh verification code.",
      });
    }

    const expiresMs = Date.parse(String(holder.emailVerificationExpiresAt || ""));
    if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
      return json(400, {
        ok: false,
        code: "CODE_EXPIRED",
        error: "That verification code has expired. Please request a new code.",
      });
    }

    const expectedHash = hashOtpCode(uid, requestedEmail, code);
    if (String(holder.emailVerificationCodeHash) !== expectedHash) {
      await persistAccountAuthMetadata(bundle, {
        emailVerificationAttempts: attempts + 1,
      });
      return json(400, {
        ok: false,
        code: "CODE_MISMATCH",
        error: "Incorrect verification code. Please check your inbox and try again.",
      });
    }

    const claimedByOther = await isEmailClaimedByAnotherAccount(
      requestedEmail,
      uid,
      collectSelfOwnedIds(bundle)
    );
    if (claimedByOther) {
      return json(409, {
        ok: false,
        code: "DUPLICATE_EMAIL",
        error: STUDENT_GOOGLE_ERROR_MESSAGES.DUPLICATE_EMAIL,
      });
    }

    const nowIso = new Date().toISOString();
    await persistAccountAuthMetadata(bundle, {
      email: requestedEmail,
      profileEmailVerified: true,
      verifiedProfileEmail: requestedEmail,
      emailVerifiedAt: nowIso,
      emailVerificationPending: null,
      emailVerificationCodeHash: null,
      emailVerificationExpiresAt: null,
      emailVerificationAttempts: 0,
    });

    await adminDb
      .collection("emailRegistry")
      .doc(emailToDocKey(requestedEmail))
      .set(
        {
          email: requestedEmail,
          uid,
          docId: bundle.studentDocId || uid,
          role: accountResolution.primaryRole,
          updatedAt: new Date(),
        },
        { merge: true }
      )
      .catch(() => undefined);

    await writeSecurityAuditLog({
      action: "ACCOUNT_EMAIL_VERIFIED",
      actorUid: uid,
      email: requestedEmail,
      details: "User verified their personal profile email address.",
    });

    return json(200, {
      ok: true,
      email: requestedEmail,
      message: "Email address verified. You can now connect your matching Google account.",
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 6: SYNC & VERIFY GOOGLE LINK (PRESERVES ORIGINAL UID)
  // --------------------------------------------------------------------------
  if (action === "sync_google_link") {
    const emailState = resolveCanonicalStudentEmailState({
      authEmail: authUser.email || accountResolution.email,
      authEmailVerified: authUser.emailVerified,
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
    });

    const googleProvider = (authUser.providerData || []).find((p) => p.providerId === "google.com");
    if (!googleProvider) {
      return json(400, {
        ok: false,
        code: "GOOGLE_PROVIDER_MISSING",
        error: STUDENT_GOOGLE_ERROR_MESSAGES.CONNECTION_UNAVAILABLE,
      });
    }

    const googleProviderEmail = normalizeStudentEmail(googleProvider.email);
    const effectiveProfileEmail = emailState.profileEmail || googleProviderEmail;
    const effectiveEmailVerified =
      emailState.isVerified ||
      (Boolean(googleProviderEmail) &&
        (!emailState.profileEmail || emailState.profileEmail === googleProviderEmail));

    const identityCheck = validateGoogleLinkIdentity({
      verifiedProfileEmail: effectiveProfileEmail,
      profileEmailIsVerified: effectiveEmailVerified,
      googleProviderEmail,
      googleEmailVerified: true,
    });

    const isFreshLinkAttempt = body.isNewLinkAttempt === true;
    const hasAlternativeSignIn = userHasAlternativeSignInMethod({
      providerData: authUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
    });

    if (!identityCheck.ok) {
      // Only roll back a brand-new link attempt where the user selected a mismatched Google account
      // AND has another active sign-in method. Never strip pre-existing Google links automatically.
      if (isFreshLinkAttempt && hasAlternativeSignIn) {
        await adminAuth
          .updateUser(uid, { providersToUnlink: ["google.com"] })
          .catch(() => undefined);
      }
      return json(400, {
        ok: false,
        code: identityCheck.code,
        error: identityCheck.error,
      });
    }

    const claimedByOther = await isEmailClaimedByAnotherAccount(
      identityCheck.googleEmail,
      uid,
      collectSelfOwnedIds(bundle)
    );
    if (claimedByOther) {
      if (isFreshLinkAttempt && hasAlternativeSignIn) {
        await adminAuth
          .updateUser(uid, { providersToUnlink: ["google.com"] })
          .catch(() => undefined);
      }
      return json(409, {
        ok: false,
        code: "ALREADY_LINKED_TO_OTHER",
        error: STUDENT_GOOGLE_ERROR_MESSAGES.ALREADY_LINKED_TO_OTHER,
      });
    }

    const linkedAtIso = new Date().toISOString();
    await persistAccountAuthMetadata(bundle, {
      email: identityCheck.googleEmail,
      profileEmailVerified: true,
      verifiedProfileEmail: identityCheck.googleEmail,
      googleAuthLinked: true,
      googleEmail: identityCheck.googleEmail,
      googleProviderId: "google.com",
      googleLinkedAt: linkedAtIso,
      googleDisconnectedAt: null,
    });

    await adminDb
      .collection("emailRegistry")
      .doc(emailToDocKey(identityCheck.googleEmail))
      .set(
        {
          email: identityCheck.googleEmail,
          uid,
          docId: bundle.studentDocId || uid,
          role: accountResolution.primaryRole,
          googleLinked: true,
          updatedAt: new Date(),
        },
        { merge: true }
      )
      .catch(() => undefined);

    await writeSecurityAuditLog({
      action: "ACCOUNT_GOOGLE_LINKED",
      actorUid: uid,
      email: identityCheck.googleEmail,
      details: "User linked Google sign-in to their existing account.",
    });

    return json(200, {
      ok: true,
      googleEmail: identityCheck.googleEmail,
      googleLinkedAt: linkedAtIso,
      message: UNIFIED_AUTH_MESSAGES.GOOGLE_CONNECTED,
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 7: SAFELY DISCONNECT GOOGLE ACCOUNT
  // --------------------------------------------------------------------------
  if (action === "disconnect_google") {
    const disconnectEval = evaluateGoogleDisconnect({
      providerData: authUser.providerData || [],
      userDoc: bundle.userDoc,
      studentDoc: bundle.studentDoc,
      authTimeSeconds: typeof decodedToken.auth_time === "number" ? decodedToken.auth_time : null,
    });

    if (!disconnectEval.allowed) {
      return json(disconnectEval.code === "RECENT_AUTH_REQUIRED" ? 401 : 400, {
        ok: false,
        code: disconnectEval.code,
        error: disconnectEval.error,
      });
    }

    const hasGoogleInAuth = (authUser.providerData || []).some((p) => p.providerId === "google.com");
    if (hasGoogleInAuth) {
      try {
        await adminAuth.updateUser(uid, { providersToUnlink: ["google.com"] });
      } catch (err: any) {
        console.error("[unified-google-auth] Failed to unlink Google provider:", err?.code || "unknown");
        return json(500, {
          ok: false,
          code: "UNLINK_FAILED",
          error: "Unable to disconnect Google right now. Please try again shortly.",
        });
      }
    }

    const disconnectedAtIso = new Date().toISOString();
    await persistAccountAuthMetadata(bundle, {
      googleAuthLinked: false,
      googleEmail: null,
      googleProviderId: null,
      googleLinkedAt: null,
      googleDisconnectedAt: disconnectedAtIso,
    });

    await writeSecurityAuditLog({
      action: "ACCOUNT_GOOGLE_DISCONNECTED",
      actorUid: uid,
      email: accountResolution.email,
      details: "User disconnected Google sign-in while preserving their existing account and records.",
    });

    return json(200, {
      ok: true,
      message: "Google has been disconnected from your account. Your existing sign-in method remains active.",
    });
  }

  // --------------------------------------------------------------------------
  // ACTION 8: READ-ONLY SUPER-ADMIN ACCOUNT DIAGNOSTIC (MASKED IDENTIFIERS)
  // --------------------------------------------------------------------------
  if (action === "diagnose_account_auth") {
    const isCallerSuperAdmin =
      accountResolution.workspaces.some(
        (w) => w.type === "admin" && (w.role === "SUPER_ADMIN" || w.role === "ADMIN")
      ) ||
      (verifiedCallerEmail ? SUPER_ADMIN_EMAILS_SET.has(normalizeStudentEmail(verifiedCallerEmail)) : false);

    if (!isCallerSuperAdmin) {
      return json(403, { ok: false, code: "FORBIDDEN", error: "Super Admin authorization required." });
    }

    const targetEmail = normalizeStudentEmail(body.email);
    if (!isValidRealStudentEmail(targetEmail)) {
      return json(400, { ok: false, code: "INVALID_EMAIL", error: "Provide a valid email to inspect." });
    }

    let targetAuthUser: any = null;
    try {
      targetAuthUser = await adminAuth.getUserByEmail(targetEmail);
    } catch {
      targetAuthUser = null;
    }

    const matchingUserDocsSnap = await adminDb
      .collection("users")
      .where("email", "==", targetEmail)
      .limit(5)
      .get()
      .catch(() => null);
    const matchingGoogleDocsSnap = await adminDb
      .collection("users")
      .where("googleEmail", "==", targetEmail)
      .limit(5)
      .get()
      .catch(() => null);

    const seenDocIds = new Set<string>();
    const firestoreProfiles: Array<Record<string, unknown>> = [];
    for (const snap of [matchingUserDocsSnap, matchingGoogleDocsSnap]) {
      if (!snap || snap.empty) continue;
      for (const d of snap.docs) {
        if (seenDocIds.has(d.id)) continue;
        seenDocIds.add(d.id);
        const data = d.data() || {};
        firestoreProfiles.push({
          maskedUid: maskUid(d.id),
          matchesAuthUid: Boolean(targetAuthUser && d.id === targetAuthUser.uid),
          role: String(data.role || "").toUpperCase() || null,
          status: String(data.accountStatus || data.status || "ACTIVE").toUpperCase(),
          googleAuthLinked: data.googleAuthLinked ?? null,
          hasGoogleEmail: Boolean(data.googleEmail),
          profileEmailVerified: data.profileEmailVerified ?? null,
        });
      }
    }

    return json(200, {
      ok: true,
      diagnostic: {
        maskedEmail: maskEmail(targetEmail),
        authRecordFound: Boolean(targetAuthUser),
        maskedAuthUid: targetAuthUser ? maskUid(targetAuthUser.uid) : null,
        emailVerified: Boolean(targetAuthUser?.emailVerified),
        disabled: Boolean(targetAuthUser?.disabled),
        providers: (targetAuthUser?.providerData || []).map((p: any) => String(p.providerId || "")),
        firestoreUserCount: firestoreProfiles.length,
        firestoreProfiles,
        hasMultipleUserDocs: firestoreProfiles.length > 1,
      },
    });
  }

  return json(400, { ok: false, error: "Unsupported action." });
};
