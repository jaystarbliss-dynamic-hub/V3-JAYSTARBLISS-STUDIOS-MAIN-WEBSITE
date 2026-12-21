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
import { getUserRecord, normaliseRole, isPrivilegedRole } from "../../api/_lib/billing";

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

function isSchoolManagedStudent(record: Record<string, any>): boolean {
  const schoolId = normLower(record.schoolId || record.schoolDocId || record.school_id);
  return Boolean(schoolId && schoolId !== "private" && schoolId !== "none");
}

function parentOwnsOrLinksChild(params: {
  parentUid: string;
  parentEmail: string;
  explicitParentChildIds: Set<string>;
  childDocId: string;
  childData: Record<string, any>;
}): boolean {
  const { parentUid, parentEmail, explicitParentChildIds, childDocId, childData } = params;
  const cParentIds = [
    childData.parentId,
    childData.parentUid,
    childData.parentUserId,
    childData.guardianId,
  ]
    .map(norm)
    .filter(Boolean);
  if (cParentIds.includes(parentUid)) return true;

  const cParentEmails = [childData.parentEmail, childData.guardianEmail]
    .map(normLower)
    .filter(Boolean);
  if (parentEmail && cParentEmails.includes(parentEmail)) return true;

  const candidateIds = [
    childDocId,
    childData.studentDocId,
    childData.linkedStudentId,
    childData.firebaseUid,
  ]
    .map(norm)
    .filter(Boolean);
  return candidateIds.some((id) => explicitParentChildIds.has(id));
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === "OPTIONS") {
    return json(200, { ok: true });
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }

  try {
    if (!hasAdminAuth() || !hasAdminDb()) {
      return json(503, { error: "Server authentication service is temporarily unavailable." });
    }

    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });

    const decoded = await adminAuth.verifyIdToken(token);
    const callerUid = decoded.uid;
    const callerRecord = await getUserRecord(callerUid, decoded.email);
    const callerRole = normaliseRole(callerRecord.role);
    const callerEmail = normLower(decoded.email || callerRecord.email);

    if (callerRole !== "parent" && !isPrivilegedRole(callerRole)) {
      return json(403, { error: "Only verified parent accounts or administrators can manage linked children." });
    }

    const body = JSON.parse(event.body || "{}");
    const action = normLower(body.action);
    const childId = norm(body.childId || body.studentId);
    const confirmText = norm(body.confirmText);

    if (!childId) {
      return json(400, { error: "A valid childId is required." });
    }
    if (action !== "unlink_child" && action !== "delete_child") {
      return json(400, { error: "Unsupported action. Use 'unlink_child' or 'delete_child'." });
    }

    // Gather explicit child IDs from parents/{callerUid} and users/{callerUid}
    const [parentUserSnap, parentProfileSnap] = await Promise.all([
      adminDb.collection("users").doc(callerUid).get().catch(() => null),
      adminDb.collection("parents").doc(callerUid).get().catch(() => null),
    ]);

    const explicitChildIds = new Set<string>();
    const collectExplicit = (data: Record<string, any> | undefined) => {
      if (!data) return;
      for (const field of ["children", "linkedStudentIds", "linkedStudentUids", "studentIds"]) {
        const arr = data[field];
        if (!Array.isArray(arr)) continue;
        arr.forEach((item: any) => {
          const cid = norm(item && typeof item === "object" ? item.id || item.studentId : item);
          if (cid) explicitChildIds.add(cid);
        });
      }
    };
    collectExplicit(parentUserSnap?.exists ? parentUserSnap.data() : undefined);
    collectExplicit(parentProfileSnap?.exists ? parentProfileSnap.data() : undefined);

    // Resolve child record across individualStudents, students, and enrollment_requests
    const [indSnap, stdSnap, erSnap] = await Promise.all([
      adminDb.collection("individualStudents").doc(childId).get().catch(() => null),
      adminDb.collection("students").doc(childId).get().catch(() => null),
      adminDb.collection("enrollment_requests").doc(childId).get().catch(() => null),
    ]);

    const childData: Record<string, any> = {
      ...(erSnap?.exists ? erSnap.data() || {} : {}),
      ...(stdSnap?.exists ? stdSnap.data() || {} : {}),
      ...(indSnap?.exists ? indSnap.data() || {} : {}),
    };

    const recordFound = Boolean(indSnap?.exists || stdSnap?.exists || erSnap?.exists);
    if (!recordFound && !explicitChildIds.has(childId)) {
      return json(404, { error: "Child record was not found or has already been removed." });
    }

    if (
      callerRole === "parent" &&
      !parentOwnsOrLinksChild({
        parentUid: callerUid,
        parentEmail: callerEmail,
        explicitParentChildIds: explicitChildIds,
        childDocId: childId,
        childData,
      })
    ) {
      return json(403, { error: "You are not authorized to manage this student account." });
    }

    const childName = norm(childData.fullName || childData.studentName || childData.name || "Student");
    const childUid = norm(childData.firebaseUid || childData.userId || childData.studentUid);
    const childUsername = normLower(childData.username || childData.studentUsername);
    const allChildIdAliases = Array.from(
      new Set([childId, childData.studentDocId, childData.linkedStudentId, childUid].map(norm).filter(Boolean))
    );
    const nowIso = new Date().toISOString();
    const dbs = getAllAdminDbs();

    // Helper: clean parent arrays on users/{callerUid} and parents/{callerUid}
    const removeChildFromParentArrays = async (database: FirebaseFirestore.Firestore) => {
      for (const colName of ["users", "parents"]) {
        const ref = database.collection(colName).doc(callerUid);
        const snap = await ref.get().catch(() => null);
        if (!snap?.exists) continue;
        const data = snap.data() || {};
        const patch: Record<string, any> = { updatedAt: nowIso };
        let mutated = false;
        for (const field of ["children", "linkedStudentIds", "linkedStudentUids", "studentIds"]) {
          if (!Array.isArray(data[field])) continue;
          const filtered = data[field].filter((item: any) => {
            const val = norm(item && typeof item === "object" ? item.id || item.studentId : item);
            return !allChildIdAliases.includes(val);
          });
          if (filtered.length !== data[field].length) {
            patch[field] = filtered;
            mutated = true;
          }
        }
        if (mutated) {
          await ref.set(patch, { merge: true }).catch(() => undefined);
        }
      }
    };

    // Helper: find matching enrollment_requests for this parent + child
    const findMatchingEnrollmentRequests = async (database: FirebaseFirestore.Firestore) => {
      const refs = new Map<string, FirebaseFirestore.DocumentReference>();
      if (erSnap?.exists) {
        refs.set(childId, database.collection("enrollment_requests").doc(childId));
      }
      const queries: Promise<FirebaseFirestore.QuerySnapshot | null>[] = [
        database.collection("enrollment_requests").where("parentId", "==", callerUid).limit(100).get().catch(() => null),
      ];
      if (callerEmail) {
        queries.push(
          database.collection("enrollment_requests").where("parentEmail", "==", callerEmail).limit(100).get().catch(() => null)
        );
      }
      const snaps = await Promise.all(queries);
      for (const snap of snaps) {
        if (!snap) continue;
        for (const d of snap.docs) {
          const er = d.data() || {};
          const erIds = [d.id, er.linkedStudentId, er.studentDocId, er.studentId, er.firebaseUid]
            .map(norm)
            .filter(Boolean);
          const erUsername = normLower(er.username || er.studentUsername);
          if (
            erIds.some((id) => allChildIdAliases.includes(id)) ||
            (childUsername && erUsername && erUsername === childUsername)
          ) {
            refs.set(d.id, d.ref);
          }
        }
      }
      return Array.from(refs.values());
    };

    if (action === "unlink_child") {
      const unlinkFields: Record<string, any> = {
        parentId: FieldValue.delete(),
        parentUid: FieldValue.delete(),
        parentUserId: FieldValue.delete(),
        parentEmail: FieldValue.delete(),
        parentName: FieldValue.delete(),
        parentPhone: FieldValue.delete(),
        guardianId: FieldValue.delete(),
        guardianEmail: FieldValue.delete(),
        guardianName: FieldValue.delete(),
        familyLinkedAt: FieldValue.delete(),
        linkedToParentAt: FieldValue.delete(),
        managedByParent: false,
        parentCanMonitor: false,
        parentCanPayOutsideServices: false,
        unlinkedFromParent: true,
        unlinkedAt: nowIso,
        unlinkedFromParentAt: nowIso,
        unlinkedFromParentId: callerUid,
        updatedAt: nowIso,
      };

      for (const database of dbs) {
        await removeChildFromParentArrays(database);

        for (const cid of allChildIdAliases) {
          for (const colName of ["individualStudents", "students"]) {
            const ref = database.collection(colName).doc(cid);
            const snap = await ref.get().catch(() => null);
            if (snap?.exists) {
              await ref.set(unlinkFields, { merge: true }).catch(() => undefined);
            }
          }
        }

        if (childUid) {
          const uRef = database.collection("users").doc(childUid);
          const uSnap = await uRef.get().catch(() => null);
          if (uSnap?.exists) {
            await uRef.set(unlinkFields, { merge: true }).catch(() => undefined);
          }
        }

        const erRefs = await findMatchingEnrollmentRequests(database);
        for (const erRef of erRefs) {
          await erRef
            .set(
              {
                status: "unlinked",
                unlinkedFromParent: true,
                unlinkedAt: nowIso,
                unlinkedByUid: callerUid,
                updatedAt: nowIso,
              },
              { merge: true }
            )
            .catch(() => undefined);
        }

        await database
          .collection("activityLogs")
          .add({
            action: "PARENT_UNLINKED_CHILD",
            actorId: callerUid,
            actorEmail: callerEmail || null,
            actorRole: callerRole,
            childId,
            childName,
            createdAt: nowIso,
          })
          .catch(() => undefined);
      }

      return json(200, {
        ok: true,
        action: "unlink_child",
        childId,
        childName,
        message: `${childName} has been unlinked from your parent account. Their student record remains intact.`,
      });
    }

    // action === "delete_child"
    if (confirmText.toUpperCase() !== "DELETE") {
      return json(400, { error: 'Please type "DELETE" to permanently delete this child record.' });
    }

    // Safeguard: Parents cannot permanently delete school-managed student records
    if (callerRole === "parent" && isSchoolManagedStudent(childData)) {
      return json(409, {
        error:
          "This learner is managed by a partner school and cannot be permanently deleted from a parent account. You can unlink the child from your parent dashboard instead, or contact the school administrator.",
      });
    }

    for (const database of dbs) {
      await removeChildFromParentArrays(database);

      const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
      for (const cid of allChildIdAliases) {
        refsToDelete.push(database.collection("individualStudents").doc(cid));
        refsToDelete.push(database.collection("students").doc(cid));
      }
      if (childUid && childUid !== callerUid) {
        refsToDelete.push(database.collection("users").doc(childUid));
      }
      if (childUsername) {
        refsToDelete.push(database.collection("usernames").doc(childUsername));
      }

      // Revoke real SHA-256 studentAccessIndex entries keyed by access code hash (not raw username)
      const childCodeHashes = new Set<string>();
      for (const rawField of [
        childData.accessCode,
        childData.passcode,
        childData.code,
        childData.studentCode,
        childData.loginCode,
        childData.customPassword,
      ]) {
        const val = String(rawField || "").trim();
        if (val) {
          for (const h of buildStudentCodeHashes(val)) childCodeHashes.add(h);
        }
      }
      for (const hField of [childData.accessCodeHash, childData.passcodeHash, childData.codeHash]) {
        const cleaned = String(hField || "").trim().toLowerCase();
        if (/^[a-f0-9]{64}$/.test(cleaned)) childCodeHashes.add(cleaned);
      }
      for (const h of childCodeHashes) {
        refsToDelete.push(database.collection("studentAccessIndex").doc(h));
      }

      const erRefs = await findMatchingEnrollmentRequests(database);
      refsToDelete.push(...erRefs);

      const unique = new Map<string, FirebaseFirestore.DocumentReference>();
      refsToDelete.forEach((r) => unique.set(r.path, r));

      const batch = database.batch();
      for (const ref of unique.values()) {
        batch.delete(ref);
      }
      await batch.commit().catch(async () => {
        for (const ref of unique.values()) {
          await ref.delete().catch(() => undefined);
        }
      });

      const { primaryDb, secondaryDb, primaryDbId, secondaryDbId } = getAdminDbPair();
      if (primaryDb && database === primaryDb && unique.size > 0) {
        await replicateAlreadyCommittedPrimaryItems({
          primaryDb,
          secondaryDb,
          primaryDbId,
          secondaryDbId,
          items: Array.from(unique.values()).map((ref) => ({
            collection: ref.parent.id,
            documentId: ref.id,
            operation: "delete" as const,
            reason: "parent_delete_child_tombstone",
          })),
          actorUid: callerUid,
        }).catch(() => undefined);
      }

      // Mark any child subscription doc as cancelled/deleted while preserving financial/payment history
      const subId = `parent_${callerUid}_child_${childId}`;
      const subRef = database.collection("billingSubscriptions").doc(subId);
      const subSnap = await subRef.get().catch(() => null);
      if (subSnap?.exists) {
        await subRef
          .set(
            {
              status: "CANCELLED",
              childRecordDeleted: true,
              deletedAt: nowIso,
              deletedByUid: callerUid,
              updatedAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
      }

      await database
        .collection("activityLogs")
        .add({
          action: "PARENT_DELETED_CHILD_RECORD",
          actorId: callerUid,
          actorEmail: callerEmail || null,
          actorRole: callerRole,
          childId,
          childName,
          createdAt: nowIso,
        })
        .catch(() => undefined);
    }

    // Revoke & remove dedicated child Firebase Auth user (never touch the parent's own UID!)
    if (childUid && childUid !== callerUid) {
      try {
        const authUser = await adminAuth.getUser(childUid).catch(() => null);
        if (authUser) {
          await adminAuth.revokeRefreshTokens(childUid).catch(() => undefined);
          await adminAuth.deleteUser(childUid).catch(() => undefined);
        }
      } catch {
        // Non-blocking if child had access-code-only login
      }
    }

    return json(200, {
      ok: true,
      action: "delete_child",
      childId,
      childName,
      message: `${childName}'s child record has been permanently deleted and removed from your account.`,
    });
  } catch (error: any) {
    console.error("parent-child-management error:", error);
    return json(500, { error: error?.message || "Unable to update child account right now." });
  }
};
