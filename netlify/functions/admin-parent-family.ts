import type { Handler } from "@netlify/functions";
import { createHash, randomBytes } from "node:crypto";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import { requestBrandedPasswordReset } from "../../api/_lib/password-reset-service";
import {
  buildCarryoverSubscriptionAndBillingPatch,
  isRealPartnerSchoolId,
  isRealPartnerSchoolName,
  isSchoolBilledPayment,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  normalizeBillingSourceToken,
} from "../../api/_lib/billing-responsibility";

const ADMIN_ROLES = new Set([
  "super_admin",
  "cms_admin",
  "academic_admin",
  "finance_admin",
  "content_admin",
  "education_admin",
  "services_admin",
  "admin",
  "director"
]);

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});

const getBearerToken = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const temporaryPassword = () => `Jb!${randomBytes(15).toString("base64url")}9#`;
const parentResetTempPassword = () => `JBS-${randomBytes(6).toString("base64url")}-26!`;
const isBlockedStatus = (value: unknown) =>
  ["SUSPENDED", "BANNED", "DISABLED"].includes(String(value || "ACTIVE").toUpperCase());

const normalize = (value: unknown) => String(value || "").trim().toLowerCase();

const findStudent = async (child: any) => {
  const id = String(child?.id || "").trim();
  const username = normalize(child?.username);
  const fullName = normalize(child?.fullName || child?.studentName);
  const collections = ["individualStudents", "students", "enrollment_requests"];

  if (id) {
    for (const collectionName of collections) {
      const snap = await adminDb.collection(collectionName).doc(id).get();
      if (snap.exists) return { collectionName, id: snap.id, data: snap.data() || {} };
    }
  }

  for (const collectionName of collections) {
    if (username) {
      const snap = await adminDb.collection(collectionName).where("username", "==", username).limit(1).get();
      if (!snap.empty) return { collectionName, id: snap.docs[0].id, data: snap.docs[0].data() || {} };
    }
    if (fullName) {
      const snap = await adminDb.collection(collectionName).where("fullName", "==", child.fullName || child.studentName).limit(1).get();
      if (!snap.empty) return { collectionName, id: snap.docs[0].id, data: snap.docs[0].data() || {} };
      const studentNameSnap = await adminDb.collection(collectionName).where("studentName", "==", child.fullName || child.studentName).limit(1).get();
      if (!studentNameSnap.empty) return { collectionName, id: studentNameSnap.docs[0].id, data: studentNameSnap.docs[0].data() || {} };
    }
  }

  return null;
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });

  let createdAuthUserUid = "";

  try {
    const token = getBearerToken(event);
    if (!token) return json(401, { error: "Authentication required." });

    const decoded = await adminAuth.verifyIdToken(token);
    const callerProfile = (await adminDb.collection("users").doc(decoded.uid).get()).data() || {};
    const callerRole = normalize(callerProfile.role);
    const callerIsAdminDoc = (await adminDb.collection("admins").doc(decoded.uid).get()).exists;

    const callerStatusBlocked = isBlockedStatus(callerProfile.accountStatus || callerProfile.status);
    if (callerStatusBlocked || (!ADMIN_ROLES.has(callerRole) && !callerIsAdminDoc)) {
      return json(403, { error: "Administrator permissions are required." });
    }

    const body = JSON.parse(event.body || "{}");
    const action = normalize(body.action);

    if (action === "issue_temp_password") {
      const requestedParentId = String(body.parentId || body.uid || "").trim();
      let resolvedEmail = normalize(body.parentEmail || body.email);
      let resolvedName = String(body.parentName || body.name || "").trim();
      let targetUserDoc: Record<string, any> | null = null;
      let targetParentDoc: Record<string, any> | null = null;

      if (requestedParentId) {
        const [uSnap, pSnap] = await Promise.all([
          adminDb.collection("users").doc(requestedParentId).get().catch(() => null),
          adminDb.collection("parents").doc(requestedParentId).get().catch(() => null),
        ]);
        if (uSnap?.exists) targetUserDoc = uSnap.data() || {};
        if (pSnap?.exists) targetParentDoc = pSnap.data() || {};
        if (!resolvedEmail) {
          resolvedEmail = normalize(targetUserDoc?.email || targetParentDoc?.email);
        }
        if (!resolvedName) {
          resolvedName = String(
            targetUserDoc?.fullName ||
              targetUserDoc?.name ||
              targetParentDoc?.fullName ||
              targetParentDoc?.name ||
              ""
          ).trim();
        }
      }

      if (!resolvedEmail || !resolvedEmail.includes("@")) {
        return json(400, { error: "A valid parent email address is required to issue temporary access." });
      }

      const targetRole = normalize(targetUserDoc?.role);
      if (targetRole && (ADMIN_ROLES.has(targetRole) || targetRole === "school" || targetRole === "staff" || targetRole === "tutor")) {
        return json(403, { error: "Temporary parent access can only be issued for parent accounts." });
      }

      const tempPassword = parentResetTempPassword();
      const tempPasswordHash = createHash("sha256").update(tempPassword).digest("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 72 * 60 * 60 * 1000);
      const displayName = resolvedName || "Parent / Guardian";

      let authUser;
      try {
        authUser = requestedParentId
          ? await adminAuth.getUser(requestedParentId).catch(() => adminAuth.getUserByEmail(resolvedEmail))
          : await adminAuth.getUserByEmail(resolvedEmail);
        authUser = await adminAuth.updateUser(authUser.uid, {
          password: tempPassword,
          disabled: false,
          displayName: authUser.displayName || displayName,
        });
      } catch (err: any) {
        if (err?.code === "auth/user-not-found") {
          authUser = await adminAuth.createUser({
            email: resolvedEmail,
            password: tempPassword,
            displayName,
            emailVerified: true,
          });
        } else {
          throw err;
        }
      }

      const uid = authUser.uid;
      const credentialMeta = {
        email: resolvedEmail,
        name: displayName,
        fullName: displayName,
        role: "PARENT",
        accountStatus: "ACTIVE",
        status: "ACTIVE",
        forcePasswordReset: true,
        tempPasswordSingleUse: true,
        tempPasswordHash,
        tempPasswordIssuedAt: now.toISOString(),
        tempPasswordExpiresAt: expiresAt.toISOString(),
        tempPasswordIssuedBy: decoded.uid,
        updatedAt: now,
      };

      const batch = adminDb.batch();
      batch.set(adminDb.collection("users").doc(uid), { uid, ...credentialMeta }, { merge: true });
      batch.set(adminDb.collection("parents").doc(uid), { uid, ...credentialMeta }, { merge: true });
      if (requestedParentId && requestedParentId !== uid) {
        batch.set(adminDb.collection("parents").doc(requestedParentId), { uid, ...credentialMeta }, { merge: true });
      }
      batch.set(
        adminDb.collection("invites").doc(resolvedEmail),
        {
          email: resolvedEmail,
          name: displayName,
          role: "PARENT",
          parentUid: uid,
          status: "ACTIVE",
          forcePasswordReset: true,
          tempPasswordSingleUse: true,
          tempPasswordHash,
          tempPasswordIssuedAt: now.toISOString(),
          tempPasswordExpiresAt: expiresAt.toISOString(),
          tempPasswordIssuedBy: decoded.uid,
          updatedAt: now,
        },
        { merge: true }
      );
      batch.set(adminDb.collection("adminAuditLogs").doc(), {
        action: "PARENT_TEMP_PASSWORD_ISSUED",
        actorUid: decoded.uid,
        actorEmail: decoded.email || callerProfile.email || "",
        actorRole: callerRole || "ADMIN",
        targetUid: uid,
        targetEmail: resolvedEmail,
        targetName: displayName,
        expiresAt: expiresAt.toISOString(),
        timestamp: now,
      });
      await batch.commit();

      let emailSent = false;
      if (body.sendResetEmail === true) {
        try {
          const resetRes = await requestBrandedPasswordReset({ email: resolvedEmail, requesterIp: null });
          emailSent = Boolean(resetRes?.ok);
        } catch {
          emailSent = false;
        }
      }

      return json(200, {
        success: true,
        parentId: uid,
        email: resolvedEmail,
        parentName: displayName,
        temporaryPassword: tempPassword,
        tempPasswordExpiresAt: expiresAt.toISOString(),
        authPasswordUpdated: true,
        emailSent,
        message: "Temporary parent access password issued. Share securely; expires in 72 hours and requires a password change on sign-in.",
      });
    }

    const parentName = String(body.parentName || body.name || "").trim();
    const parentEmail = normalize(body.parentEmail || body.email);
    const parentPhone = String(body.parentPhone || body.phone || "").trim();
    const children = Array.isArray(body.children) ? body.children : [];

    if (!parentName || !parentEmail || !parentEmail.includes("@")) {
      return json(400, { error: "A valid parent name and email are required." });
    }

    // Resolve all requested children before creating/updating the parent account.
    const resolvedChildren = [] as Array<{ collectionName: string; id: string; data: Record<string, any>; requested: any }>;
    for (const child of children) {
      const resolved = await findStudent(child);
      if (!resolved) {
        return json(404, {
          error: `Student could not be found: ${child?.fullName || child?.studentName || child?.username || child?.id || "unknown student"}.`,
          student: child
        });
      }
      resolvedChildren.push({ ...resolved, requested: child });
    }

    let authUser;
    let isNewAuthUser = false;
    let generatedPassword: string | null = null;

    try {
      authUser = await adminAuth.getUserByEmail(parentEmail);
    } catch (error: any) {
      if (error?.code !== "auth/user-not-found") throw error;
      generatedPassword = temporaryPassword();
      authUser = await adminAuth.createUser({
        email: parentEmail,
        password: generatedPassword,
        displayName: parentName,
        emailVerified: false,
        disabled: false
      });
      createdAuthUserUid = authUser.uid;
      isNewAuthUser = true;
    }

    const now = new Date();
    const parentProfile = {
      uid: authUser.uid,
      email: parentEmail,
      name: parentName,
      displayName: parentName,
      fullName: parentName,
      phone: parentPhone,
      role: "parent",
      roles: ["parent"],
      isParent: true,
      accountStatus: "ACTIVE",
      status: "ACTIVE",
      forcePasswordReset: isNewAuthUser,
      updatedAt: now
    };

    await adminDb.collection("users").doc(authUser.uid).set({ ...parentProfile, createdAt: now }, { merge: true });
    await adminDb.collection("parents").doc(authUser.uid).set({ ...parentProfile, children: [] }, { merge: true });

    const batch = adminDb.batch();
    const linkedStudentIds: string[] = [];

    for (const child of resolvedChildren) {
      const childData = child.data || {};
      const isSchoolChild = isSchoolStudentRecord(childData);
      const childUid = String(childData.firebaseUid || childData.studentUid || "").trim();
      const childAliases = Array.from(
        new Set([child.id, childUid, childData.studentDocId, childData.linkedStudentId].map((v) => String(v || "").trim()).filter(Boolean))
      );

      let carryoverPatch: Record<string, any> | null = null;
      if (!isSchoolChild) {
        const [indSnap, stdSnap, stuUserSnap, directSubSnaps, ...rest] = await Promise.all([
          adminDb.collection("individualStudents").doc(child.id).get().catch(() => null),
          adminDb.collection("students").doc(child.id).get().catch(() => null),
          childUid && childUid !== authUser.uid
            ? adminDb.collection("users").doc(childUid).get().catch(() => null)
            : Promise.resolve(null),
          Promise.all(
            childAliases.map((sid) => adminDb.collection("billingSubscriptions").doc(`student_${sid}`).get().catch(() => null))
          ),
          adminDb.collection("billingSubscriptions").where("studentId", "in", childAliases.slice(0, 10)).limit(30).get().catch(() => null),
          adminDb.collection("programme_enrollments").where("studentDocId", "in", childAliases.slice(0, 10)).limit(30).get().catch(() => null),
          adminDb.collection("programme_enrollments").where("studentId", "in", childAliases.slice(0, 10)).limit(30).get().catch(() => null),
          ...(childUid
            ? [
                adminDb.collection("programme_enrollments").where("studentUid", "==", childUid).limit(30).get().catch(() => null),
                adminDb.collection("payments").where("userId", "==", childUid).limit(40).get().catch(() => null),
              ]
            : []),
          adminDb.collection("payments").where("studentId", "in", childAliases.slice(0, 10)).limit(40).get().catch(() => null),
        ]);

        const [subByStuSnap, enrByDocSnap, enrByStdSnap, ...tail] = rest;
        const enrByUidSnap = childUid ? tail[0] : null;
        const payByUidSnap = childUid ? tail[1] : null;
        const payByStuSnap = childUid ? tail[2] : tail[0];

        const subMap = new Map<string, Record<string, any>>();
        for (const s of directSubSnaps || []) {
          if (s?.exists) subMap.set(s.id, { id: s.id, ...(s.data() || {}) });
        }
        for (const d of subByStuSnap?.docs || []) {
          if (!subMap.has(d.id)) subMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
        const nonSchoolSubs = Array.from(subMap.values()).filter((sub) => {
          const resp = normalizeBillingSourceToken(sub.billingResponsibility || sub.billingSource);
          return resp !== "SCHOOL_FUNDED" && !isRealPartnerSchoolId(sub.schoolId) && !String(sub.accountType || "").toUpperCase().startsWith("SCHOOL");
        });

        const enrMap = new Map<string, Record<string, any>>();
        for (const s of [enrByDocSnap, enrByStdSnap, enrByUidSnap]) {
          for (const d of s?.docs || []) {
            if (!enrMap.has(d.id)) enrMap.set(d.id, { id: d.id, ...(d.data() || {}) });
          }
        }
        const nonSchoolEnrs = Array.from(enrMap.values()).filter((enr) => {
          const st = String(enr.enrollmentStatus || "").toUpperCase();
          if (st === "CANCELLED" || st === "REJECTED") return false;
          const resp = normalizeBillingSourceToken(enr.billingResponsibility || enr.fundingResponsibility || enr.billingSource);
          return (
            resp !== "SCHOOL_FUNDED" &&
            enr.isSchoolSponsored !== true &&
            !isRealPartnerSchoolId(enr.schoolId) &&
            !isRealPartnerSchoolName(enr.schoolName)
          );
        });
        const paidEnrs = nonSchoolEnrs.filter((enr) => {
          const pst = String(enr.paymentStatus || "").toUpperCase();
          return pst === "PAID" || pst === "COMPLETED" || pst === "SUCCESS" || pst === "SUCCESSFUL" || isSubscriptionRecordCurrentlyCovered(enr, now);
        });

        const userData = stuUserSnap?.exists ? (stuUserSnap.data() || {}) : null;
        const carryover = buildCarryoverSubscriptionAndBillingPatch({
          childId: child.id,
          childFirebaseUid: childUid || undefined,
          childName: String(childData.fullName || childData.studentName || childData.name || "Student"),
          parentUid: authUser.uid,
          parentName,
          parentEmail,
          studentDocs: [
            ...(indSnap?.exists ? [indSnap.data() || {}] : []),
            ...(stdSnap?.exists ? [stdSnap.data() || {}] : []),
            childData,
            ...(userData ? [userData] : []),
          ],
          userBilling: userData?.billing || null,
          existingSubs: nonSchoolSubs,
          paidEnrollments: paidEnrs,
          now,
        });

        if (carryover.hasCarryover && carryover.studentBillingPatch) {
          carryoverPatch = carryover.studentBillingPatch;
          if (carryover.parentChildSubscriptionPatch) {
            batch.set(
              adminDb.collection("billingSubscriptions").doc(carryover.parentChildSubscriptionPatch.id),
              carryover.parentChildSubscriptionPatch,
              { merge: true }
            );
          }
          if (childUid && stuUserSnap?.exists) {
            batch.set(
              adminDb.collection("users").doc(childUid),
              {
                parentId: authUser.uid,
                parentUid: authUser.uid,
                parentEmail,
                parentName,
                paymentStatus: carryover.studentBillingPatch.paymentStatus,
                paidThrough: carryover.studentBillingPatch.paidThrough ?? null,
                nextDueDate: carryover.studentBillingPatch.nextDueDate ?? null,
                amountPaid: carryover.studentBillingPatch.amountPaid,
                remainingBalance: carryover.studentBillingPatch.remainingBalance,
                billing: {
                  ...(typeof userData?.billing === "object" && userData?.billing ? userData.billing : {}),
                  ...carryover.studentBillingPatch,
                  status: carryover.isCurrentlyCovered ? "PAID" : "PARTIALLY_PAID",
                },
                updatedAt: now,
              },
              { merge: true }
            );
          }
        }

        for (const sub of nonSchoolSubs) {
          if (!sub.id || (String(sub.id).startsWith("parent_") && !String(sub.id).startsWith(`parent_${authUser.uid}_`))) {
            continue;
          }
          batch.set(
            adminDb.collection("billingSubscriptions").doc(sub.id),
            {
              parentId: authUser.uid,
              parentUid: authUser.uid,
              parentName,
              parentEmail,
              carriedOverToParentAt: now.toISOString(),
              updatedAt: now.toISOString(),
            },
            { merge: true }
          );
        }

        for (const enr of nonSchoolEnrs) {
          const pst = String(enr.paymentStatus || "").toUpperCase();
          const settled = pst === "PAID" || pst === "COMPLETED" || pst === "SUCCESS" || isSubscriptionRecordCurrentlyCovered(enr, now);
          batch.set(
            adminDb.collection("programme_enrollments").doc(enr.id),
            {
              billingResponsibility: "PARENT_FUNDED",
              parentId: authUser.uid,
              parentUid: authUser.uid,
              parentName,
              parentEmail,
              ...(settled ? { carriedOverFromStudentBilling: true } : {}),
              updatedAt: now,
            },
            { merge: true }
          );
        }

        const payMap = new Map<string, Record<string, any>>();
        for (const s of [payByUidSnap, payByStuSnap]) {
          for (const d of s?.docs || []) {
            if (!payMap.has(d.id)) payMap.set(d.id, { id: d.id, ...(d.data() || {}) });
          }
        }
        for (const p of payMap.values()) {
          if (isSchoolBilledPayment(p)) continue;
          if (p.parentId && p.parentId !== authUser.uid) continue;
          batch.set(
            adminDb.collection("payments").doc(p.id),
            {
              parentId: authUser.uid,
              parentUid: authUser.uid,
              parentName,
              parentEmail,
              carriedOverOnFamilyLink: true,
              updatedAt: now,
            },
            { merge: true }
          );
        }
      }

      const linked: Record<string, any> = {
        parentId: authUser.uid,
        parentUid: authUser.uid,
        parentEmail,
        parentName,
        parentPhone,
        studentType: isSchoolChild ? childData.studentType || "school" : "parent",
        ...(carryoverPatch || {}),
        updatedAt: now
      };

      for (const collectionName of ["individualStudents", "students", "enrollment_requests"]) {
        batch.set(adminDb.collection(collectionName).doc(child.id), linked, { merge: true });
      }

      linkedStudentIds.push(child.id);
    }

    if (linkedStudentIds.length) {
      batch.set(adminDb.collection("parents").doc(authUser.uid), {
        ...parentProfile,
        children: linkedStudentIds,
        childrenCount: linkedStudentIds.length
      }, { merge: true });
    }

    await batch.commit();

    return json(200, {
      success: true,
      parent: {
        uid: authUser.uid,
        email: parentEmail,
        name: parentName,
        children: linkedStudentIds
      },
      created: isNewAuthUser,
      temporaryPassword: generatedPassword,
      forcePasswordReset: isNewAuthUser,
      message: isNewAuthUser
        ? "Parent account created and children linked. Share the temporary password securely and require the parent to change it after sign-in."
        : "Existing parent account updated and children linked."
    });
  } catch (error: any) {
    if (createdAuthUserUid) {
      try { await adminAuth.deleteUser(createdAuthUserUid); } catch (cleanupError) { console.error("Parent account rollback failed:", cleanupError); }
    }
    console.error("Admin parent-family provisioning error:", error);
    return json(500, { error: "Unable to provision the parent family securely." });
  }
};
