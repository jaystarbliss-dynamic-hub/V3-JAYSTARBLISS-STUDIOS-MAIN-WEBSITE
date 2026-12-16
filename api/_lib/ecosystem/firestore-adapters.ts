import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "../firebase-admin";
import { resolveEntitlementForUser } from "../subscription-service";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsIdentityLinkRequestRecord,
  type EcosystemIdentityAuditLogRecord,
  type EcosystemIdentityLinkRecord,
  type EcosystemSyncEventRecord,
  type EcosystemSyncEventType,
  type IdentityLinkStatus,
  type IdentityLinkSyncStatus,
  type PortalHandoffTokenRecord,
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
import type { PortalHandoffStore, SsoCodeStore } from "./sso.ts";
import type {
  AtomicApproveIdentityLinkResult,
  AtomicRevokeIdentityLinkResult,
  IdentityLinkStore,
  SuperAdminActor,
} from "./identity-links.ts";
import type {
  ProjectShareRecord,
  ProjectShareStore,
  StudentShareableProjectRecord,
} from "./project-sharing.ts";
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
    sourceCollection?: "students" | "individualStudents";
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

    const privateHubUpdatedAt =
      extractIsoOrNull(studentData.privateHubUpdatedAt) ||
      extractIsoOrNull(userData.privateHubUpdatedAt) ||
      extractIsoOrNull(studentData.updatedAt) ||
      extractIsoOrNull(userData.updatedAt);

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
      privateHubUpdatedAt,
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
      sourceCollection: params.sourceCollection || "students",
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
    let sourceCollection: "students" | "individualStudents" = "students";

    if (stdDirect?.exists || indDirect?.exists) {
      studentData = {
        ...(indDirect?.exists ? indDirect.data() : {}),
        ...(stdDirect?.exists ? stdDirect.data() : {}),
      };
      canonicalStudentId = stdDirect?.exists ? stdDirect.id : indDirect!.id;
      sourceCollection = stdDirect?.exists ? "students" : "individualStudents";
    } else {
      const [q1, q2, q3, q4] = await Promise.all([
        adminDb.collection("students").where("firebaseUid", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("individualStudents").where("firebaseUid", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("students").where("userId", "==", cleanUid).limit(1).get().catch(() => null),
        adminDb.collection("individualStudents").where("userId", "==", cleanUid).limit(1).get().catch(() => null),
      ]);
      const matches: Array<{ snap: typeof q1; col: "students" | "individualStudents" }> = [
        { snap: q1, col: "students" },
        { snap: q2, col: "individualStudents" },
        { snap: q3, col: "students" },
        { snap: q4, col: "individualStudents" },
      ];
      const found = matches.find((m) => m.snap && !m.snap.empty);
      if (found && found.snap) {
        const match = found.snap.docs[0];
        studentData = match.data() as Record<string, any>;
        canonicalStudentId = match.id;
        sourceCollection = found.col;
      }
    }

    if (!userData && !studentData) return null;
    return this.hydrateStudentRecord({
      uid: cleanUid,
      canonicalStudentId,
      userData,
      studentData,
      sourceCollection,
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

    const sourceCollection: "students" | "individualStudents" =
      stdSnap?.exists ? "students" : "individualStudents";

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
      sourceCollection,
    });
  }

  async searchStudents(params: {
    query: string;
    searchType?: "student_id" | "email" | "name" | "auto";
    schoolId?: string | null;
    limit?: number;
  }): Promise<AuthoritativeStudentRecord[]> {
    const q = sanitizePlainText(params.query || "", 120);
    const qLower = q.toLowerCase();
    const limit = Math.max(1, Math.min(10, Number(params.limit || 5) || 5));
    const schoolFilter = params.schoolId ? sanitizePlainText(params.schoolId, 128) : null;
    if (!q || q.length < 2) return [];

    const matchedIds = new Map<string, { col: "students" | "individualStudents"; data: Record<string, any> }>();

    // 1. Direct canonical student ID check
    if (params.searchType === "student_id" || params.searchType === "auto" || !params.searchType) {
      const [stdDoc, indDoc] = await Promise.all([
        adminDb.collection("students").doc(q).get().catch(() => null),
        adminDb.collection("individualStudents").doc(q).get().catch(() => null),
      ]);
      if (stdDoc?.exists) matchedIds.set(stdDoc.id, { col: "students", data: stdDoc.data() || {} });
      if (indDoc?.exists && !matchedIds.has(indDoc.id)) {
        matchedIds.set(indDoc.id, { col: "individualStudents", data: indDoc.data() || {} });
      }
    }

    // 2. Exact email lookup
    if (
      matchedIds.size < limit &&
      (params.searchType === "email" || ((params.searchType === "auto" || !params.searchType) && q.includes("@")))
    ) {
      const [sEmail, iEmail, uEmail] = await Promise.all([
        adminDb.collection("students").where("email", "==", qLower).limit(limit).get().catch(() => null),
        adminDb.collection("individualStudents").where("email", "==", qLower).limit(limit).get().catch(() => null),
        adminDb.collection("users").where("email", "==", qLower).limit(limit).get().catch(() => null),
      ]);
      for (const d of sEmail?.docs || []) matchedIds.set(d.id, { col: "students", data: d.data() || {} });
      for (const d of iEmail?.docs || []) {
        if (!matchedIds.has(d.id)) matchedIds.set(d.id, { col: "individualStudents", data: d.data() || {} });
      }
      for (const uDoc of uEmail?.docs || []) {
        const uData = uDoc.data() || {};
        const role = String(uData.role || "").toLowerCase();
        if (!["student", "individual_student", "individualstudent"].includes(role)) continue;
        const resolved = await this.findStudentByUid(uDoc.id);
        if (resolved && (!schoolFilter || resolved.schoolId === schoolFilter)) {
          matchedIds.set(resolved.canonicalStudentId, {
            col: resolved.sourceCollection || "students",
            data: {},
          });
        }
      }
    }

    // 3. Bounded name/code search (strictly capped to protect Firestore read quota)
    if (matchedIds.size < limit && params.searchType !== "student_id" && params.searchType !== "email") {
      const studentQuery = schoolFilter
        ? adminDb.collection("students").where("schoolId", "==", schoolFilter).limit(150).get().catch(() => null)
        : adminDb.collection("students").limit(150).get().catch(() => null);
      const indQuery = schoolFilter
        ? Promise.resolve(null)
        : adminDb.collection("individualStudents").limit(150).get().catch(() => null);

      const [stdSnap, indSnap] = await Promise.all([studentQuery, indQuery]);

      const checkDoc = (id: string, col: "students" | "individualStudents", data: Record<string, any>) => {
        if (matchedIds.size >= limit || matchedIds.has(id)) return;
        if (schoolFilter && String(data.schoolId || "") !== schoolFilter) return;
        const haystack = [
          id,
          data.fullName,
          data.studentName,
          data.name,
          data.studentCode,
          data.admissionNumber,
          data.email,
        ]
          .map((v) => String(v || "").toLowerCase())
          .join(" ");
        if (haystack.includes(qLower)) {
          matchedIds.set(id, { col, data });
        }
      };

      for (const d of stdSnap?.docs || []) checkDoc(d.id, "students", d.data() || {});
      for (const d of indSnap?.docs || []) checkDoc(d.id, "individualStudents", d.data() || {});
    }

    const hydrated: AuthoritativeStudentRecord[] = [];
    for (const [id] of matchedIds) {
      if (hydrated.length >= limit) break;
      const rec = await this.findStudentByCanonicalId(id);
      if (!rec) continue;
      if (schoolFilter && rec.schoolId !== schoolFilter) continue;
      hydrated.push(rec);
    }

    return hydrated;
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

  async getIdentityLinkByStudentId(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null> {
    const snap = await adminDb.collection("ecosystemIdentityLinks").doc(jaystarblissStudentId).get().catch(() => null);
    if (!snap?.exists) return null;
    return snap.data() as EcosystemIdentityLinkRecord;
  }

  async recordSsoLogin(params: {
    jaystarblissStudentId: string;
    privateHubEligible: boolean;
    entitlementStatus: EcosystemIdentityLinkRecord["entitlementStatus"];
    nowIso: string;
  }): Promise<void> {
    const ref = adminDb.collection("ecosystemIdentityLinks").doc(params.jaystarblissStudentId);
    const snap = await ref.get().catch(() => null);
    if (!snap?.exists) return;
    await Promise.all([
      ref.set(
        {
          privateHubEligible: params.privateHubEligible,
          entitlementStatus: params.entitlementStatus,
          lastVerifiedAt: params.nowIso,
          lastSsoAt: params.nowIso,
          updatedAt: params.nowIso,
        },
        { merge: true }
      ),
      adminDb
        .collection("ecosystemIntegrations")
        .doc(BUILD_BUDS_APP_ID)
        .set({ lastSuccessfulSsoAt: params.nowIso, updatedAt: params.nowIso }, { merge: true }),
    ]).catch(() => undefined);
  }
}

export class FirestorePortalHandoffStore implements PortalHandoffStore {
  async saveHandoffToken(record: PortalHandoffTokenRecord): Promise<void> {
    await adminDb.collection("ecosystemPortalHandoffTokens").doc(record.tokenHash).set(record);
  }

  async consumeHandoffTokenAtomically(params: { tokenHash: string; nowIso: string }) {
    const ref = adminDb.collection("ecosystemPortalHandoffTokens").doc(params.tokenHash);
    return adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { status: "NOT_FOUND" as const };
      const existing = snap.data() as PortalHandoffTokenRecord;
      if (existing.consumed) return { status: "ALREADY_USED" as const };
      if (Date.parse(existing.expiresAt) <= Date.parse(params.nowIso)) {
        return { status: "EXPIRED" as const };
      }
      const updated: PortalHandoffTokenRecord = {
        ...existing,
        consumed: true,
        consumedAt: params.nowIso,
      };
      tx.set(ref, updated, { merge: true });
      return { status: "CONSUMED" as const, record: updated };
    });
  }
}

export class FirestoreIdentityLinkStore implements IdentityLinkStore {
  async getRequestById(requestId: string): Promise<BuildBudsIdentityLinkRequestRecord | null> {
    const snap = await adminDb.collection("buildBudsIdentityLinkRequests").doc(requestId).get().catch(() => null);
    if (!snap?.exists) return null;
    return snap.data() as BuildBudsIdentityLinkRequestRecord;
  }

  async listRequests(
    status: IdentityLinkStatus | "all" = "all",
    limit = 100
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    const snap = await adminDb.collection("buildBudsIdentityLinkRequests").limit(200).get().catch(() => null);
    if (!snap) return [];
    return snap.docs
      .map((d) => d.data() as BuildBudsIdentityLinkRequestRecord)
      .filter((r) => (status === "all" ? true : r.status === status))
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || "0") - Date.parse(a.updatedAt || a.createdAt || "0"))
      .slice(0, limit);
  }

  async findPendingOrActiveRequestsForStudent(
    jaystarblissStudentId: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    const snap = await adminDb
      .collection("buildBudsIdentityLinkRequests")
      .where("jaystarblissStudentId", "==", jaystarblissStudentId)
      .limit(20)
      .get()
      .catch(() => null);
    if (!snap) return [];
    const relevant = new Set<IdentityLinkStatus>([
      "PENDING_JAYSTARBLISS_APPROVAL",
      "ADDITIONAL_VERIFICATION_REQUESTED",
      "APPROVED_SYNC_PENDING",
      "ACTIVE",
      "SYNC_FAILED",
    ]);
    return snap.docs
      .map((d) => d.data() as BuildBudsIdentityLinkRequestRecord)
      .filter((r) => relevant.has(r.status));
  }

  async findPendingOrActiveRequestsForBuildBudsUid(
    buildBudsUid: string
  ): Promise<BuildBudsIdentityLinkRequestRecord[]> {
    const snap = await adminDb
      .collection("buildBudsIdentityLinkRequests")
      .where("buildBudsUid", "==", buildBudsUid)
      .limit(20)
      .get()
      .catch(() => null);
    if (!snap) return [];
    const relevant = new Set<IdentityLinkStatus>([
      "PENDING_JAYSTARBLISS_APPROVAL",
      "ADDITIONAL_VERIFICATION_REQUESTED",
      "APPROVED_SYNC_PENDING",
      "ACTIVE",
      "SYNC_FAILED",
    ]);
    return snap.docs
      .map((d) => d.data() as BuildBudsIdentityLinkRequestRecord)
      .filter((r) => relevant.has(r.status));
  }

  async saveRequest(record: BuildBudsIdentityLinkRequestRecord): Promise<void> {
    await adminDb
      .collection("buildBudsIdentityLinkRequests")
      .doc(record.requestId)
      .set(record, { merge: true });
  }

  async getLinkByStudentId(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null> {
    const snap = await adminDb
      .collection("ecosystemIdentityLinks")
      .doc(jaystarblissStudentId)
      .get()
      .catch(() => null);
    if (!snap?.exists) return null;
    return snap.data() as EcosystemIdentityLinkRecord;
  }

  async getLinkByBuildBudsUid(buildBudsUid: string): Promise<EcosystemIdentityLinkRecord | null> {
    const reverseHash = sha256Hex(buildBudsUid);
    const reverseSnap = await adminDb
      .collection("ecosystemIdentityLinkReverseIndex")
      .doc(reverseHash)
      .get()
      .catch(() => null);
    if (reverseSnap?.exists) {
      const rData = reverseSnap.data() || {};
      if (rData.active && rData.jaystarblissStudentId) {
        const link = await this.getLinkByStudentId(String(rData.jaystarblissStudentId));
        if (link) return link;
      }
    }
    const querySnap = await adminDb
      .collection("ecosystemIdentityLinks")
      .where("buildBudsUid", "==", buildBudsUid)
      .limit(1)
      .get()
      .catch(() => null);
    if (!querySnap || querySnap.empty) return null;
    return querySnap.docs[0].data() as EcosystemIdentityLinkRecord;
  }

  async listLinks(limit = 100): Promise<EcosystemIdentityLinkRecord[]> {
    const snap = await adminDb.collection("ecosystemIdentityLinks").limit(limit).get().catch(() => null);
    if (!snap) return [];
    return snap.docs
      .map((d) => d.data() as EcosystemIdentityLinkRecord)
      .sort((a, b) => Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0"));
  }

  async approveLinkAtomically(params: {
    requestId: string;
    actor: SuperAdminActor;
    linkRecord: EcosystemIdentityLinkRecord;
    reviewNote: string | null;
    nowIso: string;
  }): Promise<AtomicApproveIdentityLinkResult> {
    const reqRef = adminDb.collection("buildBudsIdentityLinkRequests").doc(params.requestId);

    return adminDb.runTransaction(async (tx) => {
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists) return { status: "REQUEST_NOT_FOUND" as const };
      const req = reqSnap.data() as BuildBudsIdentityLinkRequestRecord;

      const linkRef = adminDb.collection("ecosystemIdentityLinks").doc(req.jaystarblissStudentId);
      const reverseRef = adminDb
        .collection("ecosystemIdentityLinkReverseIndex")
        .doc(sha256Hex(req.buildBudsUid));

      const [existingLinkSnap, existingReverseSnap] = await Promise.all([
        tx.get(linkRef),
        tx.get(reverseRef),
      ]);

      const activeStatuses = new Set<IdentityLinkStatus>([
        "APPROVED_SYNC_PENDING",
        "ACTIVE",
        "SYNC_FAILED",
      ]);

      if (activeStatuses.has(req.status)) {
        const existingLink = existingLinkSnap.exists
          ? (existingLinkSnap.data() as EcosystemIdentityLinkRecord)
          : undefined;
        if (existingLink && existingLink.buildBudsUid === req.buildBudsUid && existingLink.approvalRequestId === req.requestId) {
          return {
            status: "ALREADY_APPROVED_IDEMPOTENT" as const,
            request: req,
            link: existingLink,
          };
        }
      }

      if (
        req.status !== "PENDING_JAYSTARBLISS_APPROVAL" &&
        req.status !== "ADDITIONAL_VERIFICATION_REQUESTED"
      ) {
        return {
          status: "INVALID_REQUEST_STATE" as const,
          request: req,
          conflictMessage: `Request cannot be approved from state '${req.status}'.`,
        };
      }

      if (existingLinkSnap.exists) {
        const existing = existingLinkSnap.data() as EcosystemIdentityLinkRecord;
        if (
          existing.verificationStatus === "VERIFIED" &&
          !existing.revokedAt &&
          existing.buildBudsUid &&
          existing.buildBudsUid !== req.buildBudsUid
        ) {
          return {
            status: "STUDENT_ALREADY_LINKED_CONFLICT" as const,
            conflictMessage: `Jaystarbliss student '${req.jaystarblissStudentId}' is already linked to another Build Buds account.`,
          };
        }
      }

      if (existingReverseSnap.exists) {
        const rev = existingReverseSnap.data() || {};
        if (rev.active && rev.jaystarblissStudentId !== req.jaystarblissStudentId) {
          return {
            status: "BUILD_BUDS_UID_ALREADY_LINKED_CONFLICT" as const,
            conflictMessage: `Build Buds account '${req.buildBudsUid}' is already linked to another Jaystarbliss student.`,
          };
        }
      }

      const nextLink: EcosystemIdentityLinkRecord = {
        ...params.linkRecord,
        jaystarblissStudentId: req.jaystarblissStudentId,
        buildBudsUid: req.buildBudsUid,
        verificationStatus: "VERIFIED",
        linkStatus: "APPROVED_SYNC_PENDING",
        approvalRequestId: req.requestId,
        approvedBySuperAdminUid: params.actor.adminUid,
        approvedBySuperAdminName: params.actor.adminName,
        approvedAt: params.nowIso,
        syncStatus: "PENDING_ACK",
        buildBudsAcknowledgedAt: null,
        revokedAt: null,
        revokedByUid: null,
        revokedReason: null,
        updatedAt: params.nowIso,
      };

      const nextReq: BuildBudsIdentityLinkRequestRecord = {
        ...req,
        status: "APPROVED_SYNC_PENDING",
        syncStatus: "PENDING_ACK",
        reviewedBy: {
          adminUid: params.actor.adminUid,
          adminName: params.actor.adminName,
          adminEmail: params.actor.adminEmail || null,
        },
        reviewedAt: params.nowIso,
        reviewNote: params.reviewNote,
        decisionHistory: [
          ...(Array.isArray(req.decisionHistory) ? req.decisionHistory : []),
          {
            at: params.nowIso,
            actorUid: params.actor.adminUid,
            actorName: params.actor.adminName,
            actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
            action: "APPROVED",
            fromStatus: req.status,
            toStatus: "APPROVED_SYNC_PENDING",
            note: params.reviewNote,
          },
        ],
        updatedAt: params.nowIso,
      };

      tx.set(linkRef, nextLink);
      tx.set(reverseRef, {
        buildBudsUid: req.buildBudsUid,
        jaystarblissStudentId: req.jaystarblissStudentId,
        approvalRequestId: req.requestId,
        active: true,
        updatedAt: params.nowIso,
      });
      tx.set(reqRef, nextReq);

      return {
        status: "APPROVED" as const,
        request: nextReq,
        link: nextLink,
      };
    });
  }

  async updateLinkAndRequestSyncState(params: {
    requestId: string | null;
    jaystarblissStudentId: string;
    nextStatus: IdentityLinkStatus;
    syncStatus: IdentityLinkSyncStatus;
    syncEventId?: string | null;
    lastSyncError?: string | null;
    buildBudsAcknowledgedAt?: string | null;
    nowIso: string;
  }): Promise<{
    request: BuildBudsIdentityLinkRequestRecord | null;
    link: EcosystemIdentityLinkRecord | null;
  }> {
    let updatedReq: BuildBudsIdentityLinkRequestRecord | null = null;
    let updatedLink: EcosystemIdentityLinkRecord | null = null;

    if (params.requestId) {
      const reqRef = adminDb.collection("buildBudsIdentityLinkRequests").doc(params.requestId);
      const snap = await reqRef.get().catch(() => null);
      if (snap?.exists) {
        const prev = snap.data() as BuildBudsIdentityLinkRequestRecord;
        updatedReq = {
          ...prev,
          status: params.nextStatus,
          syncStatus: params.syncStatus,
          syncEventId: params.syncEventId !== undefined ? params.syncEventId : prev.syncEventId || null,
          lastSyncError: params.lastSyncError !== undefined ? params.lastSyncError : prev.lastSyncError || null,
          buildBudsAcknowledgedAt:
            params.buildBudsAcknowledgedAt !== undefined
              ? params.buildBudsAcknowledgedAt
              : prev.buildBudsAcknowledgedAt,
          updatedAt: params.nowIso,
        };
        await reqRef.set(updatedReq, { merge: true });
      }
    }

    const linkRef = adminDb.collection("ecosystemIdentityLinks").doc(params.jaystarblissStudentId);
    const linkSnap = await linkRef.get().catch(() => null);
    if (linkSnap?.exists) {
      const prevLink = linkSnap.data() as EcosystemIdentityLinkRecord;
      updatedLink = {
        ...prevLink,
        linkStatus: params.nextStatus,
        syncStatus: params.syncStatus,
        buildBudsAcknowledgedAt:
          params.buildBudsAcknowledgedAt !== undefined
            ? params.buildBudsAcknowledgedAt
            : prevLink.buildBudsAcknowledgedAt || null,
        updatedAt: params.nowIso,
      };
      await linkRef.set(updatedLink, { merge: true });
    }

    return { request: updatedReq, link: updatedLink };
  }

  async revokeLinkAtomically(params: {
    jaystarblissStudentId: string;
    requestId?: string | null;
    actor: SuperAdminActor;
    reason: string;
    nowIso: string;
  }): Promise<AtomicRevokeIdentityLinkResult> {
    const linkRef = adminDb.collection("ecosystemIdentityLinks").doc(params.jaystarblissStudentId);

    return adminDb.runTransaction(async (tx) => {
      const linkSnap = await tx.get(linkRef);
      const link = linkSnap.exists ? (linkSnap.data() as EcosystemIdentityLinkRecord) : null;
      const effectiveReqId = params.requestId || link?.approvalRequestId || null;
      const reqRef = effectiveReqId
        ? adminDb.collection("buildBudsIdentityLinkRequests").doc(effectiveReqId)
        : null;
      const reqSnap = reqRef ? await tx.get(reqRef) : null;
      const req = reqSnap?.exists ? (reqSnap.data() as BuildBudsIdentityLinkRequestRecord) : null;

      if (!link && !req) return { status: "NOT_FOUND" as const };
      if (link && link.verificationStatus === "REVOKED" && link.linkStatus === "REVOKED") {
        return { status: "ALREADY_REVOKED" as const, link, request: req };
      }

      let updatedLink: EcosystemIdentityLinkRecord | undefined;
      if (link) {
        if (link.buildBudsUid) {
          const reverseRef = adminDb
            .collection("ecosystemIdentityLinkReverseIndex")
            .doc(sha256Hex(link.buildBudsUid));
          tx.set(
            reverseRef,
            {
              buildBudsUid: link.buildBudsUid,
              jaystarblissStudentId: link.jaystarblissStudentId,
              active: false,
              revokedAt: params.nowIso,
              updatedAt: params.nowIso,
            },
            { merge: true }
          );
        }
        updatedLink = {
          ...link,
          verificationStatus: "REVOKED",
          linkStatus: "REVOKED",
          syncStatus: "PENDING_ACK",
          revokedAt: params.nowIso,
          revokedByUid: params.actor.adminUid,
          revokedReason: params.reason,
          updatedAt: params.nowIso,
        };
        tx.set(linkRef, updatedLink, { merge: true });
      }

      let updatedReq: BuildBudsIdentityLinkRequestRecord | null = null;
      if (req && reqRef) {
        updatedReq = {
          ...req,
          status: "REVOKED",
          syncStatus: "PENDING_ACK",
          reviewNote: params.reason,
          decisionHistory: [
            ...(Array.isArray(req.decisionHistory) ? req.decisionHistory : []),
            {
              at: params.nowIso,
              actorUid: params.actor.adminUid,
              actorName: params.actor.adminName,
              actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
              action: "REVOKED",
              fromStatus: req.status,
              toStatus: "REVOKED",
              note: params.reason,
            },
          ],
          updatedAt: params.nowIso,
        };
        tx.set(reqRef, updatedReq, { merge: true });
      }

      return { status: "REVOKED" as const, link: updatedLink, request: updatedReq };
    });
  }

  async appendAuditLog(entry: EcosystemIdentityAuditLogRecord): Promise<void> {
    await Promise.all([
      adminDb.collection("ecosystemIdentityAuditLogs").doc(entry.auditId).set(entry),
      adminDb.collection("adminAuditLogs").add({
        ...entry,
        timestamp: FieldValue.serverTimestamp(),
      }),
    ]).catch(() => undefined);
  }

  async listAuditLogs(limit = 50): Promise<EcosystemIdentityAuditLogRecord[]> {
    const snap = await adminDb
      .collection("ecosystemIdentityAuditLogs")
      .orderBy("createdAt", "desc")
      .limit(limit)
      .get()
      .catch(async () => adminDb.collection("ecosystemIdentityAuditLogs").limit(limit).get().catch(() => null));
    if (!snap) return [];
    return snap.docs
      .map((d) => d.data() as EcosystemIdentityAuditLogRecord)
      .sort((a, b) => Date.parse(b.createdAt || "0") - Date.parse(a.createdAt || "0"))
      .slice(0, limit);
  }

  async notifySuperAdmins(params: {
    title: string;
    message: string;
    type: string;
    link?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): Promise<void> {
    await adminDb
      .collection("notifications")
      .add({
        title: params.title,
        message: params.message,
        type: params.type || "build_buds_identity_link",
        category: "ecosystem",
        recipientId: "super_admins",
        recipientType: "super_admins",
        targetRole: "super_admin",
        link: params.link || "/admin/ecosystem?tab=identity-links",
        metadata: params.metadata || null,
        read: false,
        readBy: [],
        createdAt: FieldValue.serverTimestamp(),
        timestamp: FieldValue.serverTimestamp(),
      })
      .catch(() => undefined);
  }
}

export class FirestoreProjectShareStore implements ProjectShareStore {
  async getByIdempotencyKey(idempotencyKey: string): Promise<ProjectShareRecord | null> {
    const snap = await adminDb
      .collection("ecosystemProjectShares")
      .where("idempotencyKey", "==", idempotencyKey)
      .limit(1)
      .get()
      .catch(() => null);
    if (!snap || snap.empty) return null;
    return snap.docs[0].data() as ProjectShareRecord;
  }

  async saveShareRecord(record: ProjectShareRecord): Promise<void> {
    await adminDb.collection("ecosystemProjectShares").doc(record.shareId).set(record, { merge: true });
  }

  async findOwnedProject(params: {
    projectId: string;
    jaystarblissUid: string;
    jaystarblissStudentId: string;
  }): Promise<StudentShareableProjectRecord | null> {
    const collections = ["studentProjects", "codingLabSubmissions", "assignmentSubmissions", "portfolio"];
    for (const col of collections) {
      const snap = await adminDb.collection(col).doc(params.projectId).get().catch(() => null);
      if (!snap?.exists) continue;
      const d = snap.data() || {};
      const ownerUid = String(d.studentUid || d.userId || d.firebaseUid || d.ownerUid || "");
      const ownerStudentId = String(d.studentId || d.jaystarblissStudentId || ownerUid);
      const visibilityRaw = String(d.visibility || (d.isPrivate ? "private" : "public")).toLowerCase();
      const visibility: "public" | "private" | "school_only" =
        visibilityRaw === "private" || visibilityRaw === "school_only" ? visibilityRaw : "public";
      return {
        projectId: snap.id,
        ownerUid,
        ownerStudentId,
        title: String(d.title || d.projectTitle || d.name || ""),
        description: String(d.description || d.summary || ""),
        projectUrl: String(d.projectUrl || d.liveUrl || d.url || ""),
        coverImageUrl: d.coverImageUrl || d.imageUrl || d.thumbnailUrl || null,
        tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
        visibility,
      };
    }
    return null;
  }
}

export class FirestoreSyncEventStore implements SyncEventStore {
  async getEventById(eventId: string): Promise<EcosystemSyncEventRecord | null> {
    const snap = await adminDb.collection("ecosystemSyncEvents").doc(eventId).get().catch(() => null);
    if (!snap?.exists) return null;
    return snap.data() as EcosystemSyncEventRecord;
  }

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
 * Keeps Identity Linking strictly separate from Private Hub Entitlement:
 * - Revoking Private Hub entitlement (`student.revoked` / `student.entitlement_updated`) does NOT revoke
 *   an approved identity link; the student remains linked without Private Hub posting access.
 * - Suspending a student account (`student.suspended`) marks the link suspended and dispatches logout.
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
    const linkRef = adminDb.collection("ecosystemIdentityLinks").doc(params.jaystarblissStudentId);
    const linkSnap = await linkRef.get().catch(() => null);
    const existingLink = linkSnap?.exists ? (linkSnap.data() as EcosystemIdentityLinkRecord) : null;

    if (existingLink) {
      if (params.eventType === "student.suspended") {
        await linkRef
          .set(
            {
              privateHubEligible: false,
              entitlementStatus: "SUSPENDED",
              verificationStatus: "SUSPENDED",
              updatedAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
      } else if (params.eventType === "student.revoked" || params.eventType === "student.entitlement_updated") {
        // Keep identity link intact while updating Private Hub entitlement immediately
        await linkRef
          .set(
            {
              privateHubEligible: false,
              entitlementStatus: "REVOKED",
              updatedAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
      } else if (params.eventType === "student.entitlement_restored") {
        await linkRef
          .set(
            {
              privateHubEligible: true,
              entitlementStatus: "ACTIVE_ELIGIBLE",
              ...(existingLink.verificationStatus === "SUSPENDED" ? { verificationStatus: "VERIFIED" } : {}),
              updatedAt: nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
      }
    }

    await enqueueAndDispatchSyncEvent({
      eventType: params.eventType,
      entityType: "student",
      entityId: params.jaystarblissStudentId,
      payload: {
        jaystarblissStudentId: params.jaystarblissStudentId,
        jaystarblissUid: params.jaystarblissUid || existingLink?.jaystarblissUid || null,
        buildBudsUid: existingLink?.buildBudsUid || null,
        privateHubAccess: params.eventType === "student.entitlement_restored",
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

