import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../firebase-admin";
import { resolveEntitlementForUser } from "../subscription-service";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsCommunityOverview,
  type EcosystemIdentityLinkRecord,
  type EcosystemSyncEventRecord,
  type EcosystemSyncEventType,
  type ShowcaseSubmissionRecord,
  type ShowcaseSubmissionStatus,
  type SsoAuthorizationCodeRecord,
} from "./types.ts";
import {
  getBuildBudsApiKeys,
  getBuildBudsWebhookSecrets,
  isSafePublicHttpsUrl,
  logEcosystemEvent,
  sanitizePlainText,
  signServiceRequest,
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
  projectSchoolForBuildBuds,
  type RawSchoolDoc,
  type SyncEventStore,
} from "./schools-sync.ts";
import type { ShowcaseSubmissionStore } from "./showcase.ts";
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
      } catch (err) {
        logEcosystemEvent("warn", "entitlement_lookup_fallback", {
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

    const explicitStatus = String(
      studentData.privateHubStatus || userData.privateHubStatus || ""
    ).trim() || null;

    const hasEnrolledFields = Boolean(
      hasActiveProgrammes ||
        studentData.programId ||
        studentData.assignedProgramId ||
        (Array.isArray(studentData.selectedProgramIds) && studentData.selectedProgramIds.length > 0) ||
        (Array.isArray(studentData.enrolledPrograms) && studentData.enrolledPrograms.length > 0) ||
        (schoolId && schoolAffiliationActive)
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
      // Fallback search by firebaseUid / userId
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

    let uid: string | null =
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
 * Helper used when an admin revokes/suspends/restores a student's account or Private Hub entitlement.
 */
export async function notifyBuildBudsStudentEntitlementChange(params: {
  eventType:
    | "student.entitlement.revoked"
    | "student.entitlement.restored"
    | "student.session.logout";
  jaystarblissStudentId: string;
  jaystarblissUid?: string | null;
  reason: string;
}): Promise<void> {
  try {
    const store = new FirestoreSyncEventStore();
    const nowIso = new Date().toISOString();

    if (params.eventType === "student.entitlement.revoked") {
      await adminDb
        .collection("ecosystemIdentityLinks")
        .doc(params.jaystarblissStudentId)
        .set(
          {
            privateHubEligible: false,
            entitlementStatus: "REVOKED",
            verificationStatus: "REVOKED",
            revokedAt: nowIso,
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
 * Fetches live Build Buds Community Overview metrics for the Jaystarbliss Admin Center.
 * Strictly returns `available: false, metrics: null` when unconfigured or unreachable —
 * NEVER fabricates or returns dummy zero metrics.
 */
export async function fetchBuildBudsCommunityOverview(
  env: NodeJS.ProcessEnv = process.env
): Promise<BuildBudsCommunityOverview> {
  const fetchedAt = new Date().toISOString();
  const overviewUrl = String(env.BUILD_BUDS_COMMUNITY_OVERVIEW_URL || "").trim();
  const { current: apiKey } = getBuildBudsApiKeys(env);
  const { current: webhookSecret } = getBuildBudsWebhookSecrets(env);

  if (!overviewUrl) {
    return {
      available: false,
      status: "UNCONFIGURED",
      fetchedAt,
      sourceUrl: null,
      errorMessage:
        "BUILD_BUDS_COMMUNITY_OVERVIEW_URL is not configured yet. Configure the Build Buds integration endpoint to display live community telemetry.",
      metrics: null,
    };
  }

  if (!isSafePublicHttpsUrl(overviewUrl, { allowHttpLocalhost: env.NODE_ENV === "test" })) {
    return {
      available: false,
      status: "UNAVAILABLE",
      fetchedAt,
      sourceUrl: null,
      errorMessage: "Configured Build Buds Community Overview URL failed HTTPS validation.",
      metrics: null,
    };
  }

  try {
    const parsed = new URL(overviewUrl);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = `ov_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-JBS-Service-Id": ECOSYSTEM_SOURCE_SYSTEM,
      "X-JBS-Timestamp": timestamp,
      "X-JBS-Nonce": nonce,
    };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (webhookSecret || apiKey) {
      headers["X-JBS-Signature"] = signServiceRequest({
        secret: webhookSecret || apiKey,
        method: "GET",
        path: parsed.pathname,
        timestamp,
        nonce,
        rawBody: "",
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(overviewUrl, { method: "GET", headers, signal: controller.signal });
      if (!res.ok) {
        return {
          available: false,
          status: "UNAVAILABLE",
          fetchedAt,
          sourceUrl: parsed.origin,
          errorMessage: `Build Buds Community Overview API returned HTTP ${res.status}.`,
          metrics: null,
        };
      }

      const data = (await res.json().catch(() => null)) as Record<string, any> | null;
      const m = data?.metrics || data;
      if (
        !m ||
        typeof m.activeCommunityUsers !== "number" ||
        typeof m.verifiedJaystarblissStudents !== "number"
      ) {
        return {
          available: false,
          status: "UNAVAILABLE",
          fetchedAt,
          sourceUrl: parsed.origin,
          errorMessage: "Build Buds Community Overview returned an unexpected response schema.",
          metrics: null,
        };
      }

      return {
        available: true,
        status: "LIVE",
        fetchedAt,
        sourceUrl: parsed.origin,
        errorMessage: null,
        metrics: {
          activeCommunityUsers: Number(m.activeCommunityUsers),
          verifiedJaystarblissStudents: Number(m.verifiedJaystarblissStudents),
          publicProjectsCount: Number(m.publicProjectsCount ?? 0),
          privateHubProjectsCount: Number(m.privateHubProjectsCount ?? 0),
          activeDiscussionsCount: Number(m.activeDiscussionsCount ?? 0),
          pendingModerationCount: Number(m.pendingModerationCount ?? 0),
          approvedAffiliatedSchoolsCount: Number(m.approvedAffiliatedSchoolsCount ?? 0),
        },
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: any) {
    return {
      available: false,
      status: "UNAVAILABLE",
      fetchedAt,
      sourceUrl: null,
      errorMessage: sanitizePlainText(
        err?.message || "Unable to reach Build Buds Community Overview API.",
        220
      ),
      metrics: null,
    };
  }
}
