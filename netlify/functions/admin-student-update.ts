import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getAdminDbPair,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin";
import { replicateAlreadyCommittedPrimaryItems } from "../../api/_lib/database-replication";
import { getUserRecord, isPrivilegedRole, normaliseRole } from "../../api/_lib/billing";
import { buildServerStudentAccessIndexEntry } from "../../api/_lib/student-login-compat.mjs";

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

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb() || !adminAuth) {
    return json(500, { error: "Server authentication or database service is unavailable." });
  }

  try {
    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      return json(503, { error: "Authoritative primary database is unavailable." });
    }

    const token = tokenFromEvent(event);
    if (!token) {
      return json(401, { error: "Missing authorization token." });
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const callerRecord = (await getUserRecord(decoded.uid)) as Record<string, any> | null;
    const callerRole = normaliseRole(callerRecord?.role || (decoded as any)?.role);
    if (!isPrivilegedRole(callerRole)) {
      return json(403, { error: "Administrator privileges are required to edit student names." });
    }

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON request body." });
    }

    const studentId = norm(body.studentId);
    const cleanFullName = norm(body.fullName).replace(/\s+/g, " ");
    const studentCollectionHint = norm(body.sourceCollection);
    if (!studentId) {
      return json(400, { error: "studentId is required." });
    }
    if (cleanFullName.length < 2 || cleanFullName.length > 120) {
      return json(400, { error: "Student full name must be between 2 and 120 characters." });
    }

    const nowIso = new Date().toISOString();
    const candidateDocIds = new Set<string>([studentId]);
    const firebaseUids = new Set<string>();
    const usernames = new Set<string>();
    let previousName = "";
    const studentProfilesById = new Map<string, Record<string, any>>();
    const replicatedItems: Array<{ collection: string; documentId: string; operation: "update"; reason: string }> = [];

    // Locate student record(s) on authoritative primary DB
    for (const col of ["students", "individualStudents"] as const) {
      const snap = await primaryDb.collection(col).doc(studentId).get();
      if (snap.exists) {
        const data = snap.data() || {};
        studentProfilesById.set(snap.id, { ...(studentProfilesById.get(snap.id) || {}), ...data });
        if (!previousName) {
          previousName = norm(data.fullName || data.name || data.studentName);
        }
        if (data.studentDocId) candidateDocIds.add(norm(data.studentDocId));
        if (data.linkedStudentId) candidateDocIds.add(norm(data.linkedStudentId));
        if (data.firebaseUid) firebaseUids.add(norm(data.firebaseUid));
        if (data.uid) firebaseUids.add(norm(data.uid));
        if (data.username) usernames.add(norm(data.username).toLowerCase());
      }
    }

    let updatedRecords = 0;

    // 1. Update students & individualStudents on primary DB
    for (const id of Array.from(candidateDocIds)) {
      for (const col of ["students", "individualStudents"] as const) {
        const ref = primaryDb.collection(col).doc(id);
        const snap = await ref.get();
        if (snap.exists) {
          const existingData = snap.data() || {};
          studentProfilesById.set(id, { ...(studentProfilesById.get(id) || {}), ...existingData });
          await ref.set(
            {
              fullName: cleanFullName,
              name: cleanFullName,
              studentName: cleanFullName,
              updatedAt: nowIso,
              nameUpdatedBy: decoded.uid,
            },
            { merge: true }
          );
          replicatedItems.push({ collection: col, documentId: id, operation: "update", reason: "admin_student_update" });
          updatedRecords += 1;
        }
      }

      // 2. Sync zero-PII SHA-256 studentAccessIndex entries keyed by code hash
      const mergedProfile = {
        ...(studentProfilesById.get(id) || {}),
        fullName: cleanFullName,
        name: cleanFullName,
        studentName: cleanFullName,
      };
      const indexEntry = buildServerStudentAccessIndexEntry(id, mergedProfile);
      if (indexEntry) {
        await Promise.all(
          indexEntry.codeHashes.map((h) =>
            primaryDb.collection("studentAccessIndex").doc(h).set(indexEntry.payload, { merge: true })
          )
        );
        for (const h of indexEntry.codeHashes) {
          replicatedItems.push({
            collection: "studentAccessIndex",
            documentId: h,
            operation: "update",
            reason: "admin_student_update_index",
          });
        }
      }
    }

    // 3. Sync users/{uid}
    for (const uid of Array.from(new Set([...Array.from(firebaseUids), ...Array.from(candidateDocIds)]))) {
      const uRef = primaryDb.collection("users").doc(uid);
      const uSnap = await uRef.get();
      if (uSnap.exists) {
        const uData = uSnap.data() || {};
        if (normaliseRole(uData.role) === "student") {
          await uRef.set(
            { name: cleanFullName, fullName: cleanFullName, studentName: cleanFullName, updatedAt: nowIso },
            { merge: true }
          );
          replicatedItems.push({ collection: "users", documentId: uid, operation: "update", reason: "admin_student_update_user" });
          updatedRecords += 1;
        }
      }
    }

    // 4. Sync username registry entries
    for (const uname of Array.from(usernames)) {
      const ref = primaryDb.collection("usernames").doc(uname);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.set({ name: cleanFullName, fullName: cleanFullName, updatedAt: nowIso }, { merge: true });
        replicatedItems.push({ collection: "usernames", documentId: uname, operation: "update", reason: "admin_student_update_username" });
      }
    }

    // 5. Sync related collections on primary & enqueue replication for each modified doc
    const idList = Array.from(new Set([...Array.from(candidateDocIds), ...Array.from(firebaseUids)])).slice(0, 10);
    if (idList.length > 0) {
      const relatedUpdates: Array<{ col: string; field: string; payload: Record<string, any> }> = [
        { col: "programme_enrollments", field: "studentDocId", payload: { studentName: cleanFullName, updatedAt: nowIso } },
        { col: "programme_enrollments", field: "studentUid", payload: { studentName: cleanFullName, updatedAt: nowIso } },
        { col: "enrollment_requests", field: "studentId", payload: { studentName: cleanFullName, fullName: cleanFullName, updatedAt: nowIso } },
        { col: "enrollment_requests", field: "linkedStudentId", payload: { studentName: cleanFullName, fullName: cleanFullName, updatedAt: nowIso } },
        { col: "billingSubscriptions", field: "studentId", payload: { studentName: cleanFullName, accountName: cleanFullName, updatedAt: nowIso } },
        { col: "jdiExamAttempts", field: "studentId", payload: { studentName: cleanFullName, updatedAt: nowIso } },
      ];

      for (const target of relatedUpdates) {
        const snap = await primaryDb
          .collection(target.col)
          .where(target.field, "in", idList)
          .limit(100)
          .get()
          .catch(() => null);
        if (snap && !snap.empty) {
          const batch = primaryDb.batch();
          snap.docs.forEach((d) => {
            batch.set(d.ref, target.payload, { merge: true });
            replicatedItems.push({
              collection: target.col,
              documentId: d.id,
              operation: "update",
              reason: "admin_student_update_related",
            });
          });
          await batch.commit();
          updatedRecords += snap.size;
        }
      }
    }

    // 6. Enqueue incremental replication from primary -> secondary replica
    const replication = await replicateAlreadyCommittedPrimaryItems({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: replicatedItems,
      actorUid: decoded.uid,
    });

    // 7. Sync Firebase Auth displayName if student has a Firebase Auth UID
    for (const uid of Array.from(firebaseUids)) {
      await adminAuth.updateUser(uid, { displayName: cleanFullName }).catch(() => undefined);
    }

    // 8. Immutable audit log
    await primaryDb
      .collection("activityLogs")
      .add({
        action: "ADMIN_UPDATED_STUDENT_NAME",
        actorUid: decoded.uid,
        actorEmail: decoded.email || "",
        studentId,
        sourceCollection: studentCollectionHint || null,
        previousName,
        newName: cleanFullName,
        updatedRecords,
        replicationStatus: replication.replicationStatus,
        createdAt: nowIso,
      })
      .catch(() => undefined);

    return json(200, {
      success: true,
      studentId,
      fullName: cleanFullName,
      previousName,
      updatedRecords,
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
      message: `Student name updated to "${cleanFullName}" across all linked records.`,
    });
  } catch (err: any) {
    console.error("[admin-student-update] Error:", err?.message || String(err));
    return json(500, {
      error: "Failed to update student name. Please try again.",
    });
  }
};
