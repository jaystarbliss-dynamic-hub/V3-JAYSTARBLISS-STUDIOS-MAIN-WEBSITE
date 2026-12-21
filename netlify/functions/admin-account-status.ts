import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getAdminDbPair,
} from "../../api/_lib/firebase-admin";
import {
  commitPrimaryAndReplicate,
  type PrimaryWriteItem,
} from "../../api/_lib/database-replication";
import { buildServerStudentAccessIndexEntry } from "../../api/_lib/student-login-compat.mjs";
import {
  notifyBuildBudsSchoolLifecycle,
  notifyBuildBudsStudentEntitlementChange,
} from "../../api/_lib/ecosystem/firestore-adapters";

const ADMIN_ROLES = new Set(["super_admin", "content_admin", "education_admin", "services_admin"]);
const STATUS_VALUES = new Set(["ACTIVE", "SUSPENDED", "BANNED", "DISABLED"]);

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const getToken = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });

  try {
    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      return json(503, { error: "Authoritative primary database is unavailable." });
    }

    const token = getToken(event);
    if (!token) return json(401, { error: "Authentication required." });

    const decoded = await adminAuth.verifyIdToken(token);
    const callerSnap = await primaryDb.collection("users").doc(decoded.uid).get();
    const caller = callerSnap.exists ? callerSnap.data() || {} : {};
    const callerRole = String(caller.role || "").toLowerCase();

    if (
      !ADMIN_ROLES.has(callerRole) ||
      ["disabled", "suspended", "banned"].includes(String(caller.accountStatus || "ACTIVE").toLowerCase())
    ) {
      return json(403, { error: "Administrator permissions are required." });
    }

    const body = JSON.parse(event.body || "{}");
    const userId = String(body.userId || "").trim();
    const status = String(body.status || "").trim().toUpperCase();

    if (!userId || !STATUS_VALUES.has(status)) {
      return json(400, { error: "A valid userId and account status are required." });
    }

    if (userId === decoded.uid && status !== "ACTIVE") {
      return json(400, { error: "You cannot suspend, ban, or disable your own administrator account." });
    }

    const targetUser = await adminAuth.getUser(userId);
    const targetProfileSnap = await primaryDb.collection("users").doc(userId).get();
    const targetProfile = targetProfileSnap.exists ? targetProfileSnap.data() || {} : {};
    const targetRole = String(targetProfile.role || "").toLowerCase();

    if (targetRole === "super_admin" && callerRole !== "super_admin") {
      return json(403, { error: "Only a Super Admin can change another Super Admin's account state." });
    }

    const previousStatus = String(
      targetProfile.accountStatus || (targetUser.disabled ? "DISABLED" : "ACTIVE")
    ).toUpperCase();
    const disabled = status !== "ACTIVE";
    await adminAuth.updateUser(userId, { disabled });

    const now = new Date();
    const userUpdate: Record<string, unknown> = {
      accountStatus: status,
      status,
      portalAccessEnabled: !disabled,
      updatedAt: now,
    };
    if (disabled) userUpdate.disabledAt = now;

    const profileUpdates: Record<string, unknown> = {
      accountStatus: status,
      status,
      portalAccessEnabled: !disabled,
      updatedAt: now,
    };
    if (disabled) profileUpdates.disabledAt = now;

    const writeItems: PrimaryWriteItem[] = [
      {
        collection: "users",
        documentId: userId,
        operation: "update",
        data: userUpdate,
        merge: true,
        reason: "admin_account_status_user",
      },
    ];

    if (targetRole === "staff" || targetRole === "tutor" || targetRole === "instructor") {
      writeItems.push({
        collection: "tutors",
        documentId: userId,
        operation: "update",
        data: profileUpdates,
        merge: true,
        reason: "admin_account_status_tutor",
      });
    } else if (targetRole === "student" || targetRole === "individual_student") {
      const candidateStudentIds = Array.from(
        new Set(
          [userId, targetProfile.studentDocId, targetProfile.individualStudentId]
            .map((v) => String(v || "").trim())
            .filter(Boolean)
        )
      );
      for (const sid of candidateStudentIds) {
        const [indSnap, stuSnap] = await Promise.all([
          primaryDb.collection("individualStudents").doc(sid).get(),
          primaryDb.collection("students").doc(sid).get(),
        ]);
        const mergedData = {
          ...(stuSnap.exists ? stuSnap.data() || {} : {}),
          ...(indSnap.exists ? indSnap.data() || {} : {}),
          ...targetProfile,
          ...profileUpdates,
        };
        if (indSnap.exists || sid === userId) {
          writeItems.push({
            collection: "individualStudents",
            documentId: sid,
            operation: "update",
            data: profileUpdates,
            merge: true,
            reason: "admin_account_status_student",
          });
        }
        if (stuSnap.exists) {
          writeItems.push({
            collection: "students",
            documentId: sid,
            operation: "update",
            data: profileUpdates,
            merge: true,
            reason: "admin_account_status_student",
          });
        }
        const indexEntry = buildServerStudentAccessIndexEntry(sid, mergedData);
        if (indexEntry) {
          for (const h of indexEntry.codeHashes) {
            writeItems.push({
              collection: "studentAccessIndex",
              documentId: h,
              operation: "update",
              data: { ...indexEntry.payload, active: !disabled },
              merge: true,
              reason: "admin_account_status_index",
            });
          }
        }
      }
    } else if (targetRole === "parent") {
      writeItems.push({
        collection: "parents",
        documentId: userId,
        operation: "update",
        data: profileUpdates,
        merge: true,
        reason: "admin_account_status_parent",
      });
    } else if (targetRole === "school" || targetRole === "school_admin") {
      writeItems.push({
        collection: "schools",
        documentId: String(targetProfile.schoolId || userId).trim(),
        operation: "update",
        data: profileUpdates,
        merge: true,
        reason: "admin_account_status_school",
      });
    } else if (targetRole.includes("admin")) {
      writeItems.push({
        collection: "admins",
        documentId: userId,
        operation: "update",
        data: { status, updatedAt: now, ...(disabled ? { disabledAt: now } : {}) },
        merge: true,
        reason: "admin_account_status_admin",
      });
    }

    const replication = await commitPrimaryAndReplicate({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: writeItems,
      actorUid: decoded.uid,
    });

    await primaryDb.collection("activityLogs").add({
      action: "ACCOUNT_STATUS_CHANGED",
      actorId: decoded.uid,
      actorRole: callerRole,
      targetUserId: userId,
      targetEmail: targetUser.email || null,
      targetRole,
      previousStatus,
      nextStatus: status,
      replicationStatus: replication.replicationStatus,
      createdAt: now,
    });

    if (targetRole === "student" || targetRole === "individual_student") {
      const canonicalStudentId = String(
        targetProfile.studentDocId || targetProfile.individualStudentId || userId
      ).trim();
      await notifyBuildBudsStudentEntitlementChange({
        eventType: disabled
          ? status === "SUSPENDED"
            ? "student.suspended"
            : "student.revoked"
          : "student.entitlement_restored",
        jaystarblissStudentId: canonicalStudentId,
        jaystarblissUid: userId,
        reason: `Account status changed from ${previousStatus} to ${status}`,
      });
    } else if (targetRole === "school" || targetRole === "school_admin") {
      const targetSchoolId = String(targetProfile.schoolId || userId).trim();
      await notifyBuildBudsSchoolLifecycle({
        eventType: disabled ? "school.suspended" : "school.reactivated",
        schoolId: targetSchoolId,
      });
    }

    return json(200, {
      success: true,
      userId,
      status,
      disabled,
      email: targetUser.email || null,
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
    });
  } catch (error: any) {
    console.error("Admin account status error:", error);
    const message =
      error?.code === "auth/user-not-found"
        ? "Firebase Auth user not found."
        : "Unable to update account access securely.";
    return json(error?.code === "auth/user-not-found" ? 404 : 500, { error: message });
  }
};
