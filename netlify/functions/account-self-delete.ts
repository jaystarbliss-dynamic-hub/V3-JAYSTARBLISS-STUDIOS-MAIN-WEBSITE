import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  getAdminDbPair,
  getAllAdminDbs,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin";
import { replicateAlreadyCommittedPrimaryItems } from "../../api/_lib/database-replication";
import { buildStudentCodeHashes } from "../../api/_lib/student-login-compat.mjs";
import { getUserRecord, isPrivilegedRole, normaliseRole } from "../../api/_lib/billing";

const json = (statusCode: number, body: Record<string, any>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const tokenFromEvent = (event: any): string => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
};

const norm = (v: unknown) => String(v ?? "").trim();
const normLower = (v: unknown) => norm(v).toLowerCase();

function hasSchoolAssociation(record: Record<string, any> | null | undefined): boolean {
  if (!record) return false;
  const schoolId = normLower(record.schoolId || record.schoolDocId || record.school_id);
  return Boolean(schoolId && schoolId !== "private" && schoolId !== "none");
}

function hasParentAssociation(record: Record<string, any> | null | undefined): boolean {
  if (!record) return false;
  const parentId = norm(record.parentId || record.parentUid || record.parentUserId || record.guardianId);
  const parentEmail = normLower(record.parentEmail || record.guardianEmail);
  return Boolean(parentId || parentEmail);
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb() || !adminAuth || !adminDb) {
    return json(500, { error: "Server authentication or database service is unavailable." });
  }

  try {
    const token = tokenFromEvent(event);
    if (!token) {
      return json(401, { error: "Missing authorization token." });
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const uid = decoded.uid;
    const userEmail = normLower(decoded.email);

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON request body." });
    }

    if (norm(body.confirmText).toUpperCase() !== "DELETE") {
      return json(400, { error: 'Please type "DELETE" to confirm permanent account deletion.' });
    }

    const userRecord = (await getUserRecord(uid)) as Record<string, any> | null;
    const role = normaliseRole(userRecord?.role || (decoded as any)?.role);

    if (isPrivilegedRole(role)) {
      return json(403, {
        error: "Administrator accounts cannot be self-deleted. Contact another super administrator.",
      });
    }

    if (role === "school") {
      return json(403, {
        error: "Partner school institutional accounts cannot be self-deleted. Please contact Jaystarbliss Studios support.",
      });
    }

    const isStaff = role === "staff" || role === "tutor";
    const isParent = role === "parent";
    const isStudent = role === "student";

    if (!isStaff && !isParent && !isStudent) {
      return json(403, { error: "Your account type is not eligible for self-service deletion." });
    }

    const nowIso = new Date().toISOString();
    const allDbs = getAllAdminDbs();
    const summary = {
      deletedProfileDocs: 0,
      unlinkedChildDocs: 0,
      cancelledSubscriptions: 0,
      cancelledEnrollments: 0,
      deletedNotifications: 0,
      retainedFinancialRecords: 0,
    };

    // For students, strictly verify they are individually enrolled (NOT school-funded and NOT parent-managed)
    const studentDocIds = new Set<string>();
    const studentUsernames = new Set<string>();
    if (isStudent) {
      if (hasSchoolAssociation(userRecord)) {
        return json(403, {
          error: "School-managed student accounts cannot be self-deleted. Please contact your school administrator.",
        });
      }
      if (hasParentAssociation(userRecord)) {
        return json(403, {
          error: "Parent-managed child accounts cannot be self-deleted. Your parent or guardian can manage your account from the Parent Portal.",
        });
      }

      const candidateStudentId = norm(userRecord?.studentDocId || userRecord?.linkedStudentId);
      if (candidateStudentId) studentDocIds.add(candidateStudentId);
      studentDocIds.add(uid);
      if (userRecord?.username) studentUsernames.add(normLower(userRecord.username));

      for (const db of allDbs) {
        for (const col of ["individualStudents", "students"] as const) {
          // Check direct doc IDs + firebaseUid + email
          const checks = [
            ...Array.from(studentDocIds).map((id) => db.collection(col).doc(id).get().catch(() => null)),
          ];
          const directSnaps = await Promise.all(checks);
          const querySnaps = await Promise.all([
            db.collection(col).where("firebaseUid", "==", uid).get().catch(() => null),
            userEmail
              ? db.collection(col).where("email", "==", userEmail).get().catch(() => null)
              : Promise.resolve(null),
          ]);

          const foundDocs: Array<{ id: string; data: Record<string, any> }> = [];
          for (const snap of directSnaps) {
            if (snap?.exists) foundDocs.push({ id: snap.id, data: snap.data() || {} });
          }
          for (const qs of querySnaps) {
            qs?.docs?.forEach((d) => foundDocs.push({ id: d.id, data: d.data() || {} }));
          }

          for (const found of foundDocs) {
            if (hasSchoolAssociation(found.data)) {
              return json(403, {
                error: "School-managed student accounts cannot be self-deleted. Please contact your school administrator.",
              });
            }
            if (hasParentAssociation(found.data)) {
              return json(403, {
                error: "Parent-managed child accounts cannot be self-deleted. Your parent or guardian can manage your account from the Parent Portal.",
              });
            }
            studentDocIds.add(found.id);
            if (found.data.username) studentUsernames.add(normLower(found.data.username));
          }
        }
      }
    }

    // Perform cleanup across all Firestore databases
    for (const db of allDbs) {
      // 1. Delete core user profile doc
      const userRef = db.collection("users").doc(uid);
      const userSnap = await userRef.get().catch(() => null);
      if (userSnap?.exists) {
        await userRef.delete().catch(() => undefined);
        summary.deletedProfileDocs += 1;
      }

      // 2. Delete user-scoped personal notifications
      const notifSnap = await db
        .collection("notifications")
        .where("recipientId", "==", uid)
        .limit(200)
        .get()
        .catch(() => null);
      if (notifSnap && !notifSnap.empty) {
        const batch = db.batch();
        notifSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit().catch(() => undefined);
        summary.deletedNotifications += notifSnap.size;
      }

      if (isStaff) {
        // Delete tutor directory profile & access links without deleting student academic records
        for (const col of ["tutors", "staffSchoolAccess", "wallets"] as const) {
          const ref = db.collection(col).doc(uid);
          const snap = await ref.get().catch(() => null);
          if (snap?.exists) {
            if (col === "wallets") {
              await ref
                .set(
                  {
                    status: "CLOSED_ACCOUNT_DELETED",
                    accountDeleted: true,
                    deletedAt: nowIso,
                    updatedAt: nowIso,
                  },
                  { merge: true }
                )
                .catch(() => undefined);
              summary.retainedFinancialRecords += 1;
            } else {
              await ref.delete().catch(() => undefined);
              summary.deletedProfileDocs += 1;
            }
          }
        }

        // Remove tutorSubjects entries
        const subjSnap = await db
          .collection("tutorSubjects")
          .where("tutorId", "==", uid)
          .limit(200)
          .get()
          .catch(() => null);
        if (subjSnap && !subjSnap.empty) {
          const batch = db.batch();
          subjSnap.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit().catch(() => undefined);
        }

        // Retain withdrawal/payout financial records anonymized for compliance
        const withdrawSnap = await db
          .collection("walletWithdrawals")
          .where("tutorId", "==", uid)
          .limit(200)
          .get()
          .catch(() => null);
        if (withdrawSnap && !withdrawSnap.empty) {
          const batch = db.batch();
          withdrawSnap.docs.forEach((d) => {
            batch.set(
              d.ref,
              { accountDeleted: true, accountDeletedAt: nowIso },
              { merge: true }
            );
          });
          await batch.commit().catch(() => undefined);
          summary.retainedFinancialRecords += withdrawSnap.size;
        }
      }

      if (isParent) {
        // Delete parents/{uid}
        const parentRef = db.collection("parents").doc(uid);
        const parentSnap = await parentRef.get().catch(() => null);
        if (parentSnap?.exists) {
          await parentRef.delete().catch(() => undefined);
          summary.deletedProfileDocs += 1;
        }

        // Safely unlink children instead of deleting or corrupting their records
        for (const col of ["individualStudents", "students"] as const) {
          const queries = [
            db.collection(col).where("parentId", "==", uid).get().catch(() => null),
            db.collection(col).where("parentUid", "==", uid).get().catch(() => null),
          ];
          if (userEmail) {
            queries.push(
              db.collection(col).where("parentEmail", "==", userEmail).get().catch(() => null)
            );
          }
          const snaps = await Promise.all(queries);
          const seen = new Set<string>();
          for (const s of snaps) {
            if (!s) continue;
            for (const d of s.docs) {
              if (seen.has(d.id)) continue;
              seen.add(d.id);
              await d.ref
                .set(
                  {
                    parentId: FieldValue.delete(),
                    parentUid: FieldValue.delete(),
                    parentUserId: FieldValue.delete(),
                    guardianId: FieldValue.delete(),
                    parentEmail: FieldValue.delete(),
                    guardianEmail: FieldValue.delete(),
                    parentName: FieldValue.delete(),
                    unlinkedFromParent: true,
                    unlinkedParentAt: nowIso,
                    updatedAt: nowIso,
                  },
                  { merge: true }
                )
                .catch(() => undefined);
              summary.unlinkedChildDocs += 1;
            }
          }
        }

        // Mark pending enrollment requests from this parent
        const erQueries = [
          db.collection("enrollment_requests").where("parentId", "==", uid).get().catch(() => null),
        ];
        if (userEmail) {
          erQueries.push(
            db.collection("enrollment_requests").where("parentEmail", "==", userEmail).get().catch(() => null)
          );
        }
        const erSnaps = await Promise.all(erQueries);
        for (const s of erSnaps) {
          if (!s) continue;
          for (const d of s.docs) {
            await d.ref
              .set(
                {
                  status: "parent_account_deleted",
                  updatedAt: nowIso,
                },
                { merge: true }
              )
              .catch(() => undefined);
          }
        }

        // Cancel active billing subscriptions while preserving financial payment receipts
        const subSnap = await db
          .collection("billingSubscriptions")
          .where("accountId", "==", uid)
          .limit(100)
          .get()
          .catch(() => null);
        if (subSnap && !subSnap.empty) {
          const batch = db.batch();
          subSnap.docs.forEach((d) => {
            batch.set(
              d.ref,
              {
                status: "CANCELLED",
                accountDeleted: true,
                deletedAt: nowIso,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          });
          await batch.commit().catch(() => undefined);
          summary.cancelledSubscriptions += subSnap.size;
        }
      }

      if (isStudent) {
        // Delete individual student profile docs & revoke real SHA-256 studentAccessIndex entries
        const revokedCodeHashes = new Set<string>();
        const deletedItems: Array<{ collection: string; documentId: string; operation: "delete"; reason: string }> = [];

        for (const id of Array.from(studentDocIds)) {
          for (const col of ["individualStudents", "students"] as const) {
            const ref = db.collection(col).doc(id);
            const snap = await ref.get().catch(() => null);
            if (snap?.exists) {
              const sData = snap.data() || {};
              for (const rawField of [sData.accessCode, sData.passcode, sData.code, sData.studentCode, sData.loginCode, sData.customPassword]) {
                const val = String(rawField || "").trim();
                if (val) {
                  for (const h of buildStudentCodeHashes(val)) revokedCodeHashes.add(h);
                }
              }
              for (const hField of [sData.accessCodeHash, sData.passcodeHash, sData.codeHash]) {
                const cleaned = String(hField || "").trim().toLowerCase();
                if (/^[a-f0-9]{64}$/.test(cleaned)) revokedCodeHashes.add(cleaned);
              }
              await ref.delete().catch(() => undefined);
              deletedItems.push({ collection: col, documentId: id, operation: "delete", reason: "account_self_delete" });
              summary.deletedProfileDocs += 1;
            }
          }
        }

        for (const h of revokedCodeHashes) {
          await db.collection("studentAccessIndex").doc(h).delete().catch(() => undefined);
          deletedItems.push({
            collection: "studentAccessIndex",
            documentId: h,
            operation: "delete",
            reason: "account_self_delete_index",
          });
        }

        // Release reserved usernames
        for (const uname of Array.from(studentUsernames)) {
          if (!uname) continue;
          await db.collection("usernames").doc(uname).delete().catch(() => undefined);
          deletedItems.push({
            collection: "usernames",
            documentId: uname,
            operation: "delete",
            reason: "account_self_delete_username",
          });
        }

        const { primaryDb, secondaryDb, primaryDbId, secondaryDbId } = getAdminDbPair();
        if (primaryDb && db === primaryDb && deletedItems.length > 0) {
          await replicateAlreadyCommittedPrimaryItems({
            primaryDb,
            secondaryDb,
            primaryDbId,
            secondaryDbId,
            items: deletedItems,
            actorUid: uid,
          }).catch(() => undefined);
        }

        // Cancel self-funded programme enrollments (preserve historical payment receipts)
        const enrSnap = await db
          .collection("programme_enrollments")
          .where("studentUid", "==", uid)
          .limit(100)
          .get()
          .catch(() => null);
        if (enrSnap && !enrSnap.empty) {
          const batch = db.batch();
          enrSnap.docs.forEach((d) => {
            batch.set(
              d.ref,
              {
                enrollmentStatus: "CANCELLED",
                status: "CANCELLED",
                accountDeleted: true,
                deletedAt: nowIso,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          });
          await batch.commit().catch(() => undefined);
          summary.cancelledEnrollments += enrSnap.size;
        }

        // Cancel student billing subscriptions while retaining payment ledger
        const subQueries = [
          db.collection("billingSubscriptions").where("accountId", "==", uid).get().catch(() => null),
          ...Array.from(studentDocIds).map((id) =>
            db.collection("billingSubscriptions").where("studentId", "==", id).get().catch(() => null)
          ),
        ];
        const subSnaps = await Promise.all(subQueries);
        const seenSubs = new Set<string>();
        for (const s of subSnaps) {
          if (!s) continue;
          for (const d of s.docs) {
            if (seenSubs.has(d.id)) continue;
            seenSubs.add(d.id);
            await d.ref
              .set(
                {
                  status: "CANCELLED",
                  accountDeleted: true,
                  deletedAt: nowIso,
                  updatedAt: nowIso,
                },
                { merge: true }
              )
              .catch(() => undefined);
            summary.cancelledSubscriptions += 1;
          }
        }
      }
    }

    // Write immutable audit trail entry
    await adminDb
      .collection("activityLogs")
      .add({
        action: "USER_SELF_DELETED_ACCOUNT",
        actorUid: uid,
        actorRole: role,
        actorEmailRedacted: userEmail ? `${userEmail.slice(0, 2)}***@${userEmail.split("@")[1] || "redacted"}` : "",
        summary,
        createdAt: nowIso,
      })
      .catch(() => undefined);

    // Revoke refresh tokens & delete Firebase Auth user last so DB cleanup always completes
    await adminAuth.revokeRefreshTokens(uid).catch(() => undefined);
    await adminAuth.deleteUser(uid);

    return json(200, {
      success: true,
      message: "Your account and personal profile data have been permanently deleted.",
      summary,
    });
  } catch (err: any) {
    console.error("[account-self-delete] Error:", err);
    return json(500, {
      error: err?.message || "Failed to delete account. Please try again or contact support.",
    });
  }
};
