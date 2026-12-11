import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../firebase-admin";
import { resolveEntitlementForUser } from "../subscription-service";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_SOURCE_SYSTEM,
  type EcosystemIdentityLinkRecord,
  type EcosystemSyncEventRecord,
  type EcosystemSyncEventType,
  type ShowcaseSubmissionRecord,
  type ShowcaseSubmissionStatus,
  type SsoAuthorizationCodeRecord,
} from "./types.ts";
import {
  logEcosystemEvent,
  sanitizePlainText,
  sha256Hex,
  type NonceStore,
} from "./security.ts";
import type {
  AuthoritativeStudentRecord,
  StudentAuthorityLookupAdapter,
} from "./private-hub.ts";
import type { SsoCodeStore } from "./sso.ts";
import {
  classifySchoolAffiliationStatus,
  enqueueAndDispatchSyncEvent,
  normalizeIsoTimestamp,
  projectSchoolForBuildBuds,
  type RawSchoolDoc,
  type SyncEventStore,
} from "./schools-sync.ts";
import {
  projectShowcaseSubmissionStatus,
  type AtomicCreateSubmissionResult,
  type ShowcaseSubmissionStore,
} from "./showcase.ts";
import type {
  MediaUploadOwnershipRecord,
  MediaUploadOwnershipStore,
} from "./cloudinary-signing.ts";

export class FirestoreNonceStore implements NonceStore {
  async consumeOnce(nonceHash: string, ttlMs: number): Promise<boolean> {
    const ref = adminDb.collection("ecosystemNonces").doc(nonceHash);
    const nowMs = Date.now();
    const expiresAtIso = new Date(nowMs + ttlMs).toISOString();

    return adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const data = snap.data() || {};
        const expMs = Date.parse(String(data.expiresAt || ""));
        if (Number.isFinite(expMs) && expMs > nowMs) {
          return false;
        }
      }
      tx.set(ref, {
        nonceHash,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: expiresAtIso,
      });
      return true;
    });
  }
}

function extractIsoOrNull(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") return value.trim() || null;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === "object") {
    const iso = normalizeIsoTimestamp(value, "");
    return iso || null;
  }
  return String(value).trim() || null;
}

export class FirestoreStudentAuthorityAdapter implements StudentAuthorityLookupAdapter {
  private async hydrateStudentRecord(params: {
    uid: string | null;
    canonicalStudentId: string;
    userData: Record<string, any> | null;
    studentData: Record<string, any> | null;
  }): Promise<AuthoritativeStudentRecord | null> {
    const userData = params.userData || {};
    const studentData = params.studentData || {};
    const hasEither = Object.keys(userData).length > 0 || Object.keys(studentData).length > 0;
    if (!hasEither) return null;

    const uid = params.uid || String(studentData.firebaseUid || studentData.userId || "").trim() || null;
    const role = String(
      userData.role || (Object.keys(studentData).length > 0 ? "student" : "")
    ).trim();

    const schoolId = String(studentData.schoolId || userData.schoolId || userData.schoolDocId || "").trim() || null;
    let schoolName = String(studentData.schoolName || studentData.school || userData.schoolName || "").trim() || null;
    let schoolAffiliationActive = false;

    if (schoolId) {
      const schoolSnap = await adminDb.collection("schools").doc(schoolId).get().catch(() => null);
      if (schoolSnap?.exists) {
        const schoolRaw = { id: schoolSnap.id, ...(schoolSnap.data() || {}) } as RawSchoolDoc;
        schoolName = schoolName || String(schoolRaw.name || schoolRaw.schoolName || "").trim() || null;
        schoolAffiliationActive = classifySchoolAffiliationStatus(schoolRaw) === "APPROVED_ACTIVE";
      }
    }

    let isLocked = false;
    let hasActiveRestriction = false;
    let basicHistoricalOnlyMode = false;
    let hasActiveProgrammes = false;
    let entitlementLookupFailed = false;
    let entitlementAuthorizesPrivateHub = Boolean(
      studentData.entitlementAuthorizesPrivateHub === true ||
        userData.entitlementAuthorizesPrivateHub === true
    );
    let hasEntitlementRecord = false;

    if (uid) {
      try {
        const entitlement = await resolveEntitlementForUser({
          uid,
          email: String(userData.email || studentData.email || ""),
        });
        isLocked = Boolean(entitlement.isLocked);
        hasActiveRestriction = Boolean(
          entitlement.hasNonPaymentRestriction ||
            (Array.isArray(entitlement.activeRestrictions) && entitlement.activeRestrictions.length > 0)
        );
        basicHistoricalOnlyMode = Boolean(entitlement.basicHistoricalOnlyMode);
        hasActiveProgrammes = Boolean(entitlement.hasActiveProgrammes);
        hasEntitlementRecord = true;

        // Check active non-expired subscriptions that explicitly authorize Private Hub
        if (!entitlementAuthorizesPrivateHub && !isLocked && !hasActiveRestriction && !basicHistoricalOnlyMode) {
          const subsSnap = await adminDb
            .collection("subscriptions")
            .where("userId", "==", uid)
            .limit(20)
            .get()
            .catch(() => null);
          if (subsSnap && !subsSnap.empty) {
            const nowMs = Date.now();
            for (const subDoc of subsSnap.docs) {
              const sub = subDoc.data() || {};
              const subStatus = String(sub.status || "").trim().toUpperCase();
              const explicitlyIncludesHub = Boolean(
                sub.privateHubAccess === true ||
                  sub.includesPrivateHub === true ||
                  sub.hasPrivateHubAccess === true
              );
              if (!explicitlyIncludesHub) continue;
              if (!["ACTIVE", "TRIALING", "GRACE"].includes(subStatus)) continue;
              const expIso = extractIsoOrNull(sub.expiresAt || sub.currentPeriodEnd || sub.endDate);
              if (expIso) {
                const expMs = Date.parse(expIso);
                if (!Number.isFinite(expMs) || expMs <= nowMs) continue;
              }
              entitlementAuthorizesPrivateHub = true;
              break;
            }
          }
        }
      } catch (err) {
        // Fail closed on entitlement resolution errors
        entitlementLookupFailed = true;
        logEcosystemEvent("warn", "entitlement_lookup_failed_closed", {
          studentId: params.canonicalStudentId,
          error: (err as Error)?.message || "unknown",
        });
      }
    }

    const explicitAccess =
      typeof studentData.privateHubAccess === "boolean"
        ? studentData.privateHubAccess
        : typeof userData.privateHubAccess === "boolean"
        ? userData.privateHubAccess
        : null;

    const explicitStatus =
      String(studentData.privateHubStatus || userData.privateHubStatus || "").trim() || null;

    const privateHubExpiresAt =
      extractIsoOrNull(studentData.privateHubExpiresAt) ||
      extractIsoOrNull(userData.privateHubExpiresAt);

    const privateHubOverrideHistorical = Boolean(
      studentData.privateHubOverrideHistorical === true ||
        userData.privateHubOverrideHistorical === true
    );

    // Informational only — NEVER grants Private Hub eligibility by itself
    const hasEnrolledFields = Boolean(
      hasActiveProgrammes ||
        studentData.programId ||
        studentData.assignedProgramId ||
        (Array.isArray(studentData.selectedProgramIds) && studentData.selectedProgramIds.length > 0) ||
        (Array.isArray(studentData.enrolledPrograms) && studentData.enrolledPrograms.length > 0)
    );

    const accountStatus = String(
      userData.accountStatus ||
        studentData.accountStatus ||
        studentData.status ||
        userData.status ||
        "ACTIVE"
    ).trim();

    const portalAccessStatus = String(
      userData.portalAccessStatus || studentData.portalAccessStatus || "active"
    ).trim();

    const onboardingStatus = String(
      userData.onboardingStatus || studentData.onboardingStatus || "APPROVED"
    ).trim();

    const fullName = String(
      studentData.fullName ||
        studentData.studentName ||
        studentData.name ||
        userData.fullName ||
        userData.name ||
        "Jaystarbliss Student"
    ).trim();

    return {
      canonicalStudentId: params.canonicalStudentId,
      firebaseUid: uid,
      role,
      displayName: fullName,
      fullName,
      email: String(userData.email || studentData.email || "").trim() || null,
      schoolId,
      schoolName,
      schoolAffiliationActive,
      accountStatus,
      portalAccessStatus,
      onboardingStatus,
      privateHubAccess: explicitAccess,
      privateHubStatus: explicitStatus,
      privateHubExpiresAt,
      privateHubOverrideHistorical,
      entitlementAuthorizesPrivateHub,
      hasEntitlementRecord: hasEntitlementRecord || typeof explicitAccess === "boolean" || Boolean(explicitStatus),
      entitlementLookupFailed,
      hasActiveEnrolment: hasEnrolledFields,
      isLocked,
      hasActiveRestriction,
      basicHistoricalOnlyMode,
      isVerifiedOfficialStudent: Boolean(
        Object.keys(studentData).length > 0 ||
          ["student", "individual_student", "individualstudent"].includes(role.toLowerCase())
      ),
    };
  }

  async findStudentByUid(uid: string): Promise<AuthoritativeStudentRecord | null> {
    const cleanUid = sanitizePlainText(uid, 128);
    if (!cleanUid) return null;

    const userSnap = await adminDb.collection("users").doc(cleanUid).get().catch(() => null);
    const userData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : null;

    const linkedStudentId = String(
      userData?.studentDocId || userData?.individualStudentId || cleanUid
    ).trim();

    const [stdDirect, indDirect] = await Promise.all([
      adminDb.collection("students").doc(linkedStudentId).get().catch(() => null),
      adminDb.collection("individualStudents").doc(linkedStudentId).get().catch(() => null),
    ]);

    let studentData: Record<string, any> | null = null;
    let canonicalStudentId = linkedStudentId;

    if (stdDirect?.exists || indDirect?.exists) {
      studentData = {
        ...(indDirect?.exists ? indDirect.data() : {}),
        ...(stdDirect?.exists ? stdDirect.data() : {}),
      };
      canonicalStudentId = stdDirect?.exists ? stdDirect.id : indDirect!.id;
    } else {
      const [q1, q2, q3, q4] = await Promise.all([
        adminDb.collection("students").where("firebaseUid", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("individualStudents").where("firebaseUid", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("students").where("userId", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("individualStudents").where("userId", "==", cleanUid).limit(1).get().catch(() => null),
      ]);
      const match = [q1, q2, q3, q4].find((s) => s && !s.empty)?.docs[0];
      if (match) {
        studentData = match.data() as Record<string, any>;
        canonicalStudentId = match.id;
      }
    }

    if (!userData && !studentData) return null;
    return this.hydrateStudentRecord({
      uid: cleanUid,
      canonicalStudentId,
      userData,
      studentData,
    });
  }

  async findStudentByCanonicalId(studentId: string): Promise<AuthoritativeStudentRecord | null> {
    const cleanId = sanitizePlainText(studentId, 128);
    if (!cleanId) return null;

    const [stdSnap, indSnap, userDirectSnap] = await Promise.all([
      adminDb.collection("students").doc(cleanId).get().catch(() => null),
      adminDb.collection("individualStudents").doc(cleanId).get().catch(() => null),
      adminDb.collection("users").doc(cleanId).get().catch(() => null),
    ]);

    const studentData =
      stdSnap?.exists || indSnap?.exists
        ? {
            ...(indSnap?.exists ? indSnap.data() : {}),
            ...(stdSnap?.exists ? stdSnap.data() : {}),
          }
        : null;

    const uid: string | null =
      String(studentData?.firebaseUid || studentData?.userId || "").trim() ||
      (userDirectSnap?.exists ? userDirectSnap.id : null);

    let userData: Record<string, any> | null = userDirectSnap?.exists
      ? (userDirectSnap.data() as Record<string, any>)
      : null;

    if (!userData && uid) {
      const uSnap = await adminDb.collection("users").doc(uid).get().catch(() => null);
      if (uSnap?.exists) userData = uSnap.data() as Record<string, any>;
    }

    if (!userData && !studentData) return null;
    return this.hydrateStudentRecord({
      uid,
      canonicalStudentId: cleanId,
      userData,
      studentData,
    });
  }
}

export class FirestoreSsoCodeStore implements SsoCodeStore {
  async saveCode(record: SsoAuthorizationCodeRecord): Promise<void> {
    await adminDb.collection("ecosystemSsoCodes").doc(record.codeHash).set(record);
  }

  async consumeCodeAtomically(params: {
    codeHash: string;
    consumedByService: string;
    nowIso: string;
  }) {
    const ref = adminDb.collection("ecosystemSsoCodes").doc(params.codeHash);
    return adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { status: "NOT_FOUND" as const };
      const existing = snap.data() as SsoAuthorizationCodeRecord;
      if (existing.consumed) return { status: "ALREADY_USED" as const };
      if (Date.parse(existing.expiresAt) <= Date.parse(params.nowIso)) {
        return { status: "EXPIRED" as const };
      }
      const updated: SsoAuthorizationCodeRecord = {
        ...existing,
        consumed: true,
        consumedAt: params.nowIso,
        consumedByService: params.consumedByService,
      };
      tx.set(ref, updated, { merge: true });
      return { status: "CONSUMED" as const, record: updated };
    });
  }

  async upsertIdentityLink(link: EcosystemIdentityLinkRecord): Promise<void> {
    const ref = adminDb.collection("ecosystemIdentityLinks").doc(link.jaystarblissStudentId);
    const snap = await ref.get().catch(() => null);
    const prev = snap?.exists ? (snap.data() as Partial<EcosystemIdentityLinkRecord>) : {};
    await ref.set(
      {
        ...prev,
        ...link,
        linkedAt: prev.linkedAt || link.linkedAt,
      },
      { merge: true }
    );
  }
}

export class FirestoreSyncEventStore implements SyncEventStore {
  async getEventByIdempotencyKey(idempotencyKey: string): Promise<EcosystemSyncEventRecord | null> {
    const snap = await adminDb
      .collection("ecosystemSyncEvents")
      .where("idempotencyKey", "==", idempotencyKey)
      .limit(1)
      .get()
      .catch(() => null);
    if (!snap || snap.empty) return null;
    return snap.docs[0].data() as EcosystemSyncEventRecord;
  }

  async saveEvent(record: EcosystemSyncEventRecord): Promise<void> {
    await adminDb.collection("ecosystemSyncEvents").doc(record.eventId).set(record, { merge: true });
  }

  async listRetryableEvents(limit = 25): Promise<EcosystemSyncEventRecord[]> {
    const snap = await adminDb
      .collection("ecosystemSyncEvents")
      .where("status", "in", ["FAILED", "PENDING"])
      .limit(limit)
      .get()
      .catch(() => null);
    if (!snap) return [];
    return snap.docs
      .map((d) => d.data() as EcosystemSyncEventRecord)
      .filter((e) => (e.attempts || 0) < (e.maxAttempts || 5));
  }

  async updateIntegrationSyncState(update: {
    lastSyncAttemptAt: string;
    lastSuccessfulSyncAt?: string;
    lastSuccessfulSchoolSyncAt?: string;
    lastSyncError?: string | null;
    lastEventType?: EcosystemSyncEventType;
  }): Promise<void> {
    await adminDb
      .collection("ecosystemIntegrations")
      .doc(BUILD_BUDS_APP_ID)
      .set(
        {
          integrationId: BUILD_BUDS_APP_ID,
          appName: "Build Buds",
          baseUrl: process.env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com",
          ...update,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
  }
}

export class FirestoreShowcaseSubmissionStore implements ShowcaseSubmissionStore {
  async findBySourceProjectId(sourceProjectId: string): Promise<ShowcaseSubmissionRecord | null> {
    const snap = await adminDb
      .collection("ecosystemShowcaseSubmissions")
      .where("sourceProjectId", "==", sourceProjectId)
      .limit(1)
      .get()
      .catch(() => null);
    if (!snap || snap.empty) return null;
    return snap.docs[0].data() as ShowcaseSubmissionRecord;
  }

  async findByIdempotencyKey(idempotencyKey: string): Promise<ShowcaseSubmissionRecord | null> {
    const snap = await adminDb
      .collection("ecosystemShowcaseSubmissions")
      .where("idempotencyKey", "==", idempotencyKey)
      .limit(1)
      .get()
      .catch(() => null);
    if (!snap || snap.empty) return null;
    return snap.docs[0].data() as ShowcaseSubmissionRecord;
  }

  async getById(submissionId: string): Promise<ShowcaseSubmissionRecord | null> {
    const snap = await adminDb.collection("ecosystemShowcaseSubmissions").doc(submissionId).get();
    if (!snap.exists) return null;
    return snap.data() as ShowcaseSubmissionRecord;
  }

  async createSubmissionAtomically(
    record: ShowcaseSubmissionRecord
  ): Promise<AtomicCreateSubmissionResult> {
    const idemLockRef = adminDb
      .collection("ecosystemShowcaseIdemLocks")
      .doc(sha256Hex(record.idempotencyKey));
    const projectLockRef = adminDb
      .collection("ecosystemShowcaseProjectLocks")
      .doc(sha256Hex(`${record.sourceApp}:${record.sourceProjectId}`));
    const submissionRef = adminDb.collection("ecosystemShowcaseSubmissions").doc(record.id);

    return adminDb.runTransaction(async (tx) => {
      const [idemSnap, projectSnap] = await Promise.all([
        tx.get(idemLockRef),
        tx.get(projectLockRef),
      ]);

      if (idemSnap.exists) {
        const existingId = String(idemSnap.data()?.submissionId || "");
        if (existingId) {
          const existingSnap = await tx.get(
            adminDb.collection("ecosystemShowcaseSubmissions").doc(existingId)
          );
          if (existingSnap.exists) {
            return {
              status: "DUPLICATE_IDEMPOTENCY" as const,
              existing: existingSnap.data() as ShowcaseSubmissionRecord,
            };
          }
        }
      }

      if (projectSnap.exists) {
        const existingId = String(projectSnap.data()?.submissionId || "");
        if (existingId) {
          const existingSnap = await tx.get(
            adminDb.collection("ecosystemShowcaseSubmissions").doc(existingId)
          );
          if (existingSnap.exists) {
            const existingRecord = existingSnap.data() as ShowcaseSubmissionRecord;
            if (existingRecord.status !== "rejected") {
              return {
                status: "DUPLICATE_PROJECT" as const,
                existing: existingRecord,
              };
            }
          }
        }
      }

      tx.set(submissionRef, record);
      tx.set(idemLockRef, {
        idempotencyKey: record.idempotencyKey,
        submissionId: record.id,
        createdAt: record.createdAt,
      });
      tx.set(projectLockRef, {
        sourceProjectId: record.sourceProjectId,
        submissionId: record.id,
        updatedAt: record.updatedAt,
      });
      return { status: "CREATED" as const };
    });
  }

  async saveSubmission(record: ShowcaseSubmissionRecord): Promise<void> {
    await adminDb.collection("ecosystemShowcaseSubmissions").doc(record.id).set(record, { merge: true });
  }

  async listSubmissions(status?: ShowcaseSubmissionStatus | "all"): Promise<ShowcaseSubmissionRecord[]> {
    const snap = await adminDb.collection("ecosystemShowcaseSubmissions").limit(200).get();
    return snap.docs
      .map((d) => d.data() as ShowcaseSubmissionRecord)
      .filter((item) => (!status || status === "all" ? true : item.status === status))
      .sort((a, b) => Date.parse(b.submittedAt || b.createdAt || "0") - Date.parse(a.submittedAt || a.createdAt || "0"));
  }

  async publishToExistingPortfolio(params: {
    submission: ShowcaseSubmissionRecord;
    portfolioDoc: Record<string, unknown>;
    existingPortfolioId?: string | null;
  }): Promise<{ portfolioId: string }> {
    const ref = params.existingPortfolioId
      ? adminDb.collection("portfolio").doc(params.existingPortfolioId)
      : adminDb.collection("portfolio").doc();

    await ref.set(
      {
        ...params.portfolioDoc,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { portfolioId: ref.id };
  }

  async writeAdminAuditLog(entry: Record<string, unknown>): Promise<void> {
    await Promise.all([
      adminDb.collection("adminAuditLogs").add({
        ...entry,
        timestamp: FieldValue.serverTimestamp(),
      }),
      adminDb.collection("activityLogs").add({
        ...entry,
        type: String(entry.action || "ECOSYSTEM_EVENT").toLowerCase(),
        timestamp: FieldValue.serverTimestamp(),
      }),
    ]).catch(() => undefined);
  }
}

export class FirestoreMediaUploadOwnershipStore implements MediaUploadOwnershipStore {
  async recordOwnership(record: MediaUploadOwnershipRecord): Promise<void> {
    await adminDb
      .collection("ecosystemMediaUploads")
      .doc(record.ownershipTrackingId)
      .set(record, { merge: true });
  }

  async findByPublicId(publicId: string): Promise<MediaUploadOwnershipRecord | null> {
    const normalized = sanitizePlainText(publicId || "", 400).replace(/^\/+/, "");
    if (!normalized) return null;
    const snap = await adminDb
      .collection("ecosystemMediaUploads")
      .where("publicId", "==", normalized)
      .limit(1)
      .get()
      .catch(() => null);
    if (!snap || snap.empty) return null;
    return snap.docs[0].data() as MediaUploadOwnershipRecord;
  }
}

/**
 * Helper used by existing school lifecycle functions (`admin-approve-school-partnership`,
 * `admin-school-onboard`, `school-admin`) to safely emit school synchronization webhooks
 * without ever blocking or breaking the primary Jaystarbliss admin operation.
 */
export async function notifyBuildBudsSchoolLifecycle(params: {
  eventType:
    | "school.approved"
    | "school.updated"
    | "school.suspended"
    | "school.deaffiliated"
    | "school.reactivated";
  schoolId: string;
  rawSchool?: RawSchoolDoc | null;
}): Promise<void> {
  try {
    let raw = params.rawSchool || null;
    if (!raw) {
      const snap = await adminDb.collection("schools").doc(params.schoolId).get().catch(() => null);
      if (snap?.exists) {
        raw = { id: snap.id, ...(snap.data() || {}) } as RawSchoolDoc;
      }
    }

    const projected = raw ? projectSchoolForBuildBuds(raw) : null;
    const payload = projected
      ? { school: projected }
      : {
          school: {
            schoolId: params.schoolId,
            affiliationStatus:
              params.eventType === "school.deaffiliated"
                ? "DE_AFFILIATED"
                : params.eventType === "school.suspended"
                ? "SUSPENDED"
                : "APPROVED_ACTIVE",
            updatedAt: new Date().toISOString(),
            sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
          },
        };

    const store = new FirestoreSyncEventStore();
    await enqueueAndDispatchSyncEvent({
      eventType: params.eventType,
      entityType: "school",
      entityId: params.schoolId,
      payload,
      store,
    });
  } catch (err) {
    logEcosystemEvent("warn", "school_lifecycle_sync_non_blocking_error", {
      eventType: params.eventType,
      schoolId: params.schoolId,
      error: (err as Error)?.message || "unknown",
    });
  }
}

/**
 * Helper used when an admin revokes/suspends/updates/restores a student's account or Private Hub entitlement.
 */
export async function notifyBuildBudsStudentEntitlementChange(params: {
  eventType:
    | "student.entitlement_updated"
    | "student.suspended"
    | "student.revoked"
    | "student.entitlement_restored"
    | "student.session.logout";
  jaystarblissStudentId: string;
  jaystarblissUid?: string | null;
  reason: string;
}): Promise<void> {
  try {
    const store = new FirestoreSyncEventStore();
    const nowIso = new Date().toISOString();

    if (params.eventType === "student.revoked" || params.eventType === "student.suspended") {
      await adminDb
        .collection("ecosystemIdentityLinks")
        .doc(params.jaystarblissStudentId)
        .set(
          {
            privateHubEligible: false,
            entitlementStatus: params.eventType === "student.suspended" ? "SUSPENDED" : "REVOKED",
            verificationStatus: "REVOKED",
            revokedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    } else if (params.eventType === "student.entitlement_restored") {
      await adminDb
        .collection("ecosystemIdentityLinks")
        .doc(params.jaystarblissStudentId)
        .set(
          {
            privateHubEligible: true,
            entitlementStatus: "ACTIVE_ELIGIBLE",
            verificationStatus: "VERIFIED",
            revokedAt: null,
            updatedAt: nowIso,
          },
          { merge: true }
        )
        .catch(() => undefined);
    }

    await enqueueAndDispatchSyncEvent({
      eventType: params.eventType,
      entityType: "student",
      entityId: params.jaystarblissStudentId,
      payload: {
        jaystarblissStudentId: params.jaystarblissStudentId,
        jaystarblissUid: params.jaystarblissUid || null,
        reason: sanitizePlainText(params.reason, 240),
        effectiveAt: nowIso,
      },
      store,
    });
  } catch (err) {
    logEcosystemEvent("warn", "student_entitlement_sync_non_blocking_error", {
      eventType: params.eventType,
      studentId: params.jaystarblissStudentId,
      error: (err as Error)?.message || "unknown",
    });
  }
}

/**
 * Emits a signed `showcase.status_updated` webhook to Build Buds whenever a Jaystarbliss admin
 * changes a submission's review status or publishes it to the official Showcase.
 */
export async function notifyBuildBudsShowcaseStatusUpdated(
  submission: ShowcaseSubmissionRecord,
  env: NodeJS.ProcessEnv = process.env
): Promise<void> {
  try {
    const store = new FirestoreSyncEventStore();
    const statusPayload = projectShowcaseSubmissionStatus(submission, env);
    await enqueueAndDispatchSyncEvent({
      eventType: "showcase.status_updated",
      entityType: "showcase",
      entityId: submission.id,
      idempotencyKey: `showcase_status_${sha256Hex(`${submission.id}:${submission.status}:${submission.updatedAt}`).slice(0, 24)}`,
      payload: statusPayload as unknown as Record<string, unknown>,
      store,
      env,
    });
  } catch (err) {
    logEcosystemEvent("warn", "showcase_status_sync_non_blocking_error", {
      submissionId: submission.id,
      status: submission.status,
      error: (err as Error)?.message || "unknown",
    });
  }
}


export {
  fetchBuildBudsCommunityStatistics,
  parseBuildBudsCommunityStatisticsPayload,
  type StatisticsFetchFn,
} from "./community-stats.ts";

