import type { Handler } from "@netlify/functions";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_CONTRACT_VERSION,
  type CloudinaryUploadScope,
  type EcosystemIdentityLinkRecord,
  type EcosystemSyncEventRecord,
  type IdentityLinkStatus,
  type ShowcaseSubmissionStatus,
} from "../../api/_lib/ecosystem/types.ts";
import {
  getBuildBudsServiceKeys,
  getBuildBudsWebhookKeys,
  getHeader,
  jsonResponse,
  logEcosystemEvent,
  sanitizePlainText,
} from "../../api/_lib/ecosystem/security.ts";
import {
  classifySchoolAffiliationStatus,
  retryFailedSyncEvents,
  type RawSchoolDoc,
} from "../../api/_lib/ecosystem/schools-sync.ts";
import {
  publishApprovedShowcaseSubmission,
  reviewShowcaseSubmission,
} from "../../api/_lib/ecosystem/showcase.ts";
import {
  retryIdentityLinkSync,
  reviewBuildBudsIdentityLinkRequest,
  unlinkOrRevokeIdentityLink,
} from "../../api/_lib/ecosystem/identity-links.ts";
import {
  generateSignedCloudinaryUpload,
  getCloudinaryConfig,
} from "../../api/_lib/ecosystem/cloudinary-signing.ts";
import {
  computeTruthfulIntegrationStatus,
  fetchBuildBudsCommunityStatistics,
} from "../../api/_lib/ecosystem/community-stats.ts";
import {
  FirestoreIdentityLinkStore,
  FirestoreMediaUploadOwnershipStore,
  FirestoreShowcaseSubmissionStore,
  FirestoreStudentAuthorityAdapter,
  FirestoreSyncEventStore,
  notifyBuildBudsSchoolLifecycle,
  notifyBuildBudsShowcaseStatusUpdated,
  notifyBuildBudsStudentEntitlementChange,
} from "../../api/_lib/ecosystem/firestore-adapters.ts";

export { computeTruthfulIntegrationStatus };

const ALLOWED_ECOSYSTEM_ADMIN_ROLES = new Set([
  "super_admin",
  "superadmin",
  "admin",
  "cms_admin",
  "content_admin",
  "academic_admin",
  "education_admin",
  "support_admin",
  "services_admin",
  "marketing_admin",
]);

const PUBLISH_ALLOWED_ROLES = new Set([
  "super_admin",
  "superadmin",
  "admin",
  "cms_admin",
  "content_admin",
]);

const PRIVATE_HUB_ADMIN_ROLES = new Set([
  "super_admin",
  "superadmin",
  "admin",
  "academic_admin",
  "education_admin",
]);

const SUPER_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
]);

async function authenticateAdmin(event: any): Promise<
  | {
      ok: true;
      uid: string;
      email: string;
      name: string;
      role: string;
      isSuperAdmin: boolean;
      isStrictSuperAdmin: boolean;
    }
  | { ok: false; statusCode: number; error: string }
> {
  const authHeader = getHeader(event.headers, "authorization");
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false, statusCode: 401, error: "Administrator authentication required." };
  }

  let decoded: any;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch {
    return { ok: false, statusCode: 401, error: "Administrator session expired. Please sign in again." };
  }

  const email = String(decoded.email || "").trim().toLowerCase();
  const userSnap = await adminDb.collection("users").doc(decoded.uid).get().catch(() => null);
  const userData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};
  const role = String(userData.role || "").trim().toLowerCase();
  const accountStatus = String(userData.accountStatus || "ACTIVE").trim().toUpperCase();
  const isStrictSuperAdmin =
    SUPER_ADMIN_EMAILS.has(email) || role === "super_admin" || role === "superadmin";
  const isSuper = isStrictSuperAdmin || role === "admin";

  if (["DISABLED", "SUSPENDED", "BANNED"].includes(accountStatus)) {
    return { ok: false, statusCode: 403, error: "Administrator account is not active." };
  }

  if (!isSuper && !ALLOWED_ECOSYSTEM_ADMIN_ROLES.has(role)) {
    return { ok: false, statusCode: 403, error: "Insufficient administrator permissions for Jaystarbliss Ecosystem." };
  }

  const name = sanitizePlainText(
    userData.fullName || userData.name || decoded.name || email || "Jaystarbliss Admin",
    120
  );

  return {
    ok: true,
    uid: decoded.uid,
    email,
    name,
    role: isStrictSuperAdmin ? "super_admin" : role || "admin",
    isSuperAdmin: isSuper,
    isStrictSuperAdmin,
  };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(event, 204, {});
  }
  if (event.httpMethod !== "POST") {
    return jsonResponse(event, 405, { error: "Method Not Allowed" });
  }

  try {
    const admin = await authenticateAdmin(event);
    if ("error" in admin) {
      return jsonResponse(event, admin.statusCode, { error: admin.error });
    }

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return jsonResponse(event, 400, { error: "Malformed JSON request body." });
    }

    const action = sanitizePlainText(body.action || "", 64).toLowerCase();
    const showcaseStore = new FirestoreShowcaseSubmissionStore();
    const syncStore = new FirestoreSyncEventStore();
    const mediaOwnershipStore = new FirestoreMediaUploadOwnershipStore();
    const identityLinkStore = new FirestoreIdentityLinkStore();
    const studentAdapter = new FirestoreStudentAuthorityAdapter();

    // 1. ECOSYSTEM OVERVIEW (Truthful Integration Health + Identity-Link Queue + Live Build Buds Community Statistics)
    if (action === "get_overview") {
      const [
        integrationSnap,
        linksSnap,
        schoolsSnap,
        submissions,
        syncEventsSnap,
        publishedPortfolioSnap,
        communityStatistics,
        identityRequests,
        identityAuditLogs,
      ] = await Promise.all([
        adminDb.collection("ecosystemIntegrations").doc(BUILD_BUDS_APP_ID).get().catch(() => null),
        adminDb.collection("ecosystemIdentityLinks").get().catch(() => null),
        adminDb.collection("schools").get().catch(() => null),
        showcaseStore.listSubmissions("all").catch(() => []),
        adminDb.collection("ecosystemSyncEvents").limit(80).get().catch(() => null),
        adminDb.collection("portfolio").where("sourceSystem", "==", BUILD_BUDS_APP_ID).get().catch(() => null),
        fetchBuildBudsCommunityStatistics(),
        identityLinkStore.listRequests("all", 200).catch(() => []),
        identityLinkStore.listAuditLogs(25).catch(() => []),
      ]);

      const integrationDoc = integrationSnap?.exists ? (integrationSnap.data() as Record<string, any>) : {};
      const links = linksSnap ? linksSnap.docs.map((d) => d.data() as EcosystemIdentityLinkRecord) : [];
      const rawSchools = schoolsSnap
        ? schoolsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }) as RawSchoolDoc)
        : [];
      const approvedSchools = rawSchools.filter((s) => classifySchoolAffiliationStatus(s) === "APPROVED_ACTIVE");
      const suspendedSchools = rawSchools.filter((s) => classifySchoolAffiliationStatus(s) === "SUSPENDED");

      const syncEvents = (syncEventsSnap ? syncEventsSnap.docs.map((d) => d.data() as EcosystemSyncEventRecord) : [])
        .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || "0") - Date.parse(a.updatedAt || a.createdAt || "0"));
      const failedSyncEvents = syncEvents.filter((e) => e.status === "FAILED");
      const deliveredSyncEvents = syncEvents.filter((e) => e.status === "DELIVERED");
      const deliveredSchoolSyncEvents = deliveredSyncEvents.filter((e) => e.entityType === "school");

      const submissionCounts: Record<ShowcaseSubmissionStatus, number> = {
        pending_review: 0,
        under_review: 0,
        changes_requested: 0,
        approved: 0,
        published: 0,
        rejected: 0,
      };
      for (const s of submissions) {
        if (s.status in submissionCounts) {
          submissionCounts[s.status] += 1;
        }
      }

      const identityLinkCounts: Record<IdentityLinkStatus, number> = {
        PENDING_JAYSTARBLISS_APPROVAL: 0,
        ADDITIONAL_VERIFICATION_REQUESTED: 0,
        APPROVED_SYNC_PENDING: 0,
        ACTIVE: 0,
        REJECTED: 0,
        SYNC_FAILED: 0,
        REVOKED: 0,
      };
      for (const req of identityRequests) {
        if (req.status in identityLinkCounts) {
          identityLinkCounts[req.status] += 1;
        }
      }

      const serviceKeys = getBuildBudsServiceKeys();
      const webhookKeys = getBuildBudsWebhookKeys();
      const cloudinary = getCloudinaryConfig();

      const serviceAuthReady = Boolean(serviceKeys.current || serviceKeys.previous);
      const webhookReady = Boolean(process.env.BUILD_BUDS_WEBHOOK_URL && webhookKeys.current);
      const ssoReady = serviceAuthReady;
      const cloudinarySigningReady = Boolean(
        cloudinary.cloudName && cloudinary.apiKey && cloudinary.apiSecret
      );

      const integrationStatus = computeTruthfulIntegrationStatus({
        serviceAuthReady,
        webhookReady,
        cloudinarySigningReady,
        liveStatisticsVerified: communityStatistics.available,
      });

      const configuredBaseUrl = String(process.env.BUILD_BUDS_BASE_URL || "").trim();
      const safeSubdomain =
        configuredBaseUrl && configuredBaseUrl.startsWith("https://")
          ? configuredBaseUrl
          : "https://buildbuds.jaystarblissstudios.com";

      const publishedCount = Math.max(
        submissionCounts.published,
        publishedPortfolioSnap?.size || 0
      );

      const activeLinks = links.filter(
        (l) => !l.revokedAt && l.verificationStatus === "VERIFIED" && l.linkStatus !== "REVOKED"
      );

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        contractVersion: ECOSYSTEM_CONTRACT_VERSION,
        actor: {
          role: admin.role,
          isStrictSuperAdmin: admin.isStrictSuperAdmin,
        },
        integration: {
          appId: BUILD_BUDS_APP_ID,
          appName: "Build Buds",
          subdomain: safeSubdomain,
          status: integrationStatus,
          liveCommunicationVerified: communityStatistics.available,
          ssoReady,
          serviceAuthReady,
          serviceKeyId: serviceKeys.current?.keyId || null,
          webhookReady,
          webhookKeyId: webhookKeys.current?.keyId || null,
          cloudinarySigningReady,
          // Backward-compatible aliases for any existing UI bindings
          credentialsConfigured: serviceAuthReady,
          webhookConfigured: webhookReady,
          cloudinarySigningConfigured: cloudinarySigningReady,
          lastSyncAttemptAt: integrationDoc.lastSyncAttemptAt || syncEvents[0]?.lastAttemptAt || null,
          lastSuccessfulSyncAt:
            integrationDoc.lastSuccessfulSyncAt || deliveredSyncEvents[0]?.deliveredAt || null,
          lastSuccessfulSchoolSyncAt:
            integrationDoc.lastSuccessfulSchoolSyncAt ||
            deliveredSchoolSyncEvents[0]?.deliveredAt ||
            null,
          lastSuccessfulSsoAt: integrationDoc.lastSuccessfulSsoAt || null,
          lastEntitlementCheckAt: integrationDoc.lastEntitlementCheckAt || null,
          lastSyncError: integrationDoc.lastSyncError || failedSyncEvents[0]?.lastError || null,
        },
        metrics: {
          linkedStudentsCount: activeLinks.length,
          totalIdentityLinksCount: links.length,
          activePrivateHubLinkedCount: activeLinks.filter((l) => l.privateHubEligible).length,
          pendingIdentityLinkRequestsCount:
            identityLinkCounts.PENDING_JAYSTARBLISS_APPROVAL +
            identityLinkCounts.ADDITIONAL_VERIFICATION_REQUESTED,
          syncPendingIdentityLinksCount: identityLinkCounts.APPROVED_SYNC_PENDING,
          syncFailedIdentityLinksCount: identityLinkCounts.SYNC_FAILED,
          identityLinkCounts,
          approvedAffiliatedSchoolsCount: approvedSchools.length,
          suspendedSchoolsCount: suspendedSchools.length,
          totalShowcaseSubmissionsCount: submissions.length,
          pendingShowcaseReviewCount:
            submissionCounts.pending_review + submissionCounts.under_review,
          approvedAwaitingPublishCount: submissionCounts.approved,
          publishedBuildBudsProjectsCount: publishedCount,
          failedSyncEventsCount: failedSyncEvents.length,
          submissionCounts,
          showcasePublicationSummary: {
            totalSubmitted: submissions.length,
            pendingReview: submissionCounts.pending_review,
            underReview: submissionCounts.under_review,
            changesRequested: submissionCounts.changes_requested,
            approvedAwaitingPublish: submissionCounts.approved,
            published: publishedCount,
            rejected: submissionCounts.rejected,
          },
        },
        recentErrors: failedSyncEvents.slice(0, 10),
        recentSyncEvents: syncEvents.slice(0, 15),
        recentIdentityAuditLogs: identityAuditLogs,
        communityStatistics,
        cloudinaryConfigSummary: {
          cloudName: cloudinary.cloudName || null,
          buildBudsFolder: cloudinary.folders.buildBudsRoot,
          jaystarblissFolder: cloudinary.folders.jaystarblissRoot,
          presets: cloudinary.presets,
          signingReady: cloudinarySigningReady,
        },
      });
    }

    // 1B. LIST IDENTITY-LINK REQUESTS
    if (action === "list_identity_link_requests") {
      if (!admin.isStrictSuperAdmin) {
        return jsonResponse(event, 403, {
          errorCode: "SUPER_ADMIN_REQUIRED",
          error: "Only Jaystarbliss Super Admins can view and manage Build Buds identity-link approval requests.",
        });
      }
      const statusFilter = sanitizePlainText(body.status || "all", 48) as IdentityLinkStatus | "all";
      const requests = await identityLinkStore.listRequests(statusFilter, 200);
      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        requests,
      });
    }

    // 1C. REVIEW IDENTITY-LINK REQUEST (STRICT SUPER ADMIN ONLY)
    if (action === "review_identity_link_request") {
      const decisionRaw = sanitizePlainText(body.decision || "", 40).toLowerCase();
      if (
        decisionRaw !== "approve" &&
        decisionRaw !== "reject" &&
        decisionRaw !== "request_more_verification"
      ) {
        return jsonResponse(event, 400, {
          error: "decision must be 'approve', 'reject', or 'request_more_verification'.",
        });
      }

      const result = await reviewBuildBudsIdentityLinkRequest({
        requestId: body.requestId,
        decision: decisionRaw,
        reviewNote: body.reviewNote || body.reason,
        actor: {
          adminUid: admin.uid,
          adminName: admin.name,
          adminEmail: admin.email,
          role: admin.role,
          isSuperAdmin: admin.isStrictSuperAdmin,
        },
        studentAdapter,
        identityStore: identityLinkStore,
        syncStore,
      });

      if ("errorCode" in result) {
        return jsonResponse(event, result.statusCode, {
          errorCode: result.errorCode,
          error: result.message,
        });
      }

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        request: result.request,
        link: result.link,
        syncDispatched: result.syncDispatched,
        syncStatus: result.syncStatus,
      });
    }

    // 1D. UNLINK / REVOKE APPROVED IDENTITY LINK (STRICT SUPER ADMIN ONLY)
    if (action === "unlink_identity_link") {
      const result = await unlinkOrRevokeIdentityLink({
        jaystarblissStudentId: body.jaystarblissStudentId || body.studentId,
        requestId: body.requestId,
        reason: body.reason,
        actor: {
          adminUid: admin.uid,
          adminName: admin.name,
          adminEmail: admin.email,
          role: admin.role,
          isSuperAdmin: admin.isStrictSuperAdmin,
        },
        identityStore: identityLinkStore,
        syncStore,
      });

      if ("errorCode" in result) {
        return jsonResponse(event, result.statusCode, {
          errorCode: result.errorCode,
          error: result.message,
        });
      }

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        revoked: true,
        link: result.link,
        request: result.request,
        syncStatus: result.syncStatus,
      });
    }

    // 1E. RETRY FAILED OR PENDING IDENTITY-LINK SYNC (STRICT SUPER ADMIN ONLY)
    if (action === "retry_identity_link_sync") {
      const result = await retryIdentityLinkSync({
        requestId: body.requestId,
        actor: {
          adminUid: admin.uid,
          adminName: admin.name,
          adminEmail: admin.email,
          role: admin.role,
          isSuperAdmin: admin.isStrictSuperAdmin,
        },
        identityStore: identityLinkStore,
        syncStore,
      });

      if ("errorCode" in result) {
        return jsonResponse(event, result.statusCode, {
          errorCode: result.errorCode,
          error: result.message,
        });
      }

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        request: result.request,
        link: result.link,
        syncStatus: result.syncStatus,
        eventId: result.eventId,
      });
    }

    // 1F. LIST IDENTITY AUDIT LOGS
    if (action === "list_identity_audit_logs") {
      if (!admin.isStrictSuperAdmin) {
        return jsonResponse(event, 403, {
          errorCode: "SUPER_ADMIN_REQUIRED",
          error: "Only Jaystarbliss Super Admins can inspect identity-link audit logs.",
        });
      }
      const logs = await identityLinkStore.listAuditLogs(Math.min(100, Number(body.limit || 50) || 50));
      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        auditLogs: logs,
      });
    }

    // 2. LIST SHOWCASE SUBMISSIONS
    if (action === "list_showcase_submissions") {
      const statusFilter = sanitizePlainText(body.status || "all", 32) as ShowcaseSubmissionStatus | "all";
      const submissions = await showcaseStore.listSubmissions(statusFilter);
      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        submissions,
      });
    }

    // 3. REVIEW / EDIT / APPROVE / REQUEST CHANGES / REJECT SHOWCASE SUBMISSION
    if (action === "review_showcase_submission") {
      const submissionId = sanitizePlainText(body.submissionId || "", 128);
      if (!submissionId) {
        return jsonResponse(event, 400, { error: "submissionId is required." });
      }

      const allowedNext = new Set([
        "pending_review",
        "under_review",
        "changes_requested",
        "approved",
        "rejected",
      ]);
      const nextStatusRaw = body.nextStatus ? sanitizePlainText(body.nextStatus, 32) : undefined;
      if (nextStatusRaw && !allowedNext.has(nextStatusRaw)) {
        return jsonResponse(event, 400, {
          error: "Invalid review status. Use the separate publish action to publish approved projects.",
        });
      }

      const result = await reviewShowcaseSubmission({
        submissionId,
        nextStatus: nextStatusRaw as Exclude<ShowcaseSubmissionStatus, "published"> | undefined,
        editorialTitle: body.editorialTitle,
        editorialDescription: body.editorialDescription,
        editorialCaption: body.editorialCaption,
        editorialNotes: body.editorialNotes,
        attributionLabel: body.attributionLabel,
        decisionReason: body.decisionReason,
        actor: { adminUid: admin.uid, adminName: admin.name },
        store: showcaseStore,
      });

      if ("errorCode" in result) {
        return jsonResponse(event, result.statusCode, {
          errorCode: result.errorCode,
          error: result.message,
        });
      }

      // Emit signed showcase.status_updated webhook on editorial status changes
      if (result.statusChanged) {
        await notifyBuildBudsShowcaseStatusUpdated(result.submission);
      }

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        submission: result.submission,
      });
    }

    // 4. SEPARATE PUBLISH ACTION (Writes to existing Jaystarbliss `portfolio` Showcase collection)
    if (action === "publish_showcase_submission") {
      if (!admin.isSuperAdmin && !PUBLISH_ALLOWED_ROLES.has(admin.role)) {
        return jsonResponse(event, 403, {
          error: "Only Super Admins or CMS Admins may publish approved submissions to the public Showcase.",
        });
      }

      const submissionId = sanitizePlainText(body.submissionId || "", 128);
      if (!submissionId) {
        return jsonResponse(event, 400, { error: "submissionId is required." });
      }

      const result = await publishApprovedShowcaseSubmission({
        submissionId,
        actor: { adminUid: admin.uid, adminName: admin.name },
        isFeatured: Boolean(body.isFeatured),
        store: showcaseStore,
        mediaOwnershipStore,
      });

      if ("errorCode" in result) {
        return jsonResponse(event, result.statusCode, {
          errorCode: result.errorCode,
          error: result.message,
        });
      }

      // Emit signed showcase.status_updated webhook with publishedUrl & publishedAt
      await notifyBuildBudsShowcaseStatusUpdated(result.submission);

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        published: true,
        portfolioId: result.portfolioId,
        publishedUrl: result.submission.publishedUrl,
        submission: result.submission,
      });
    }

    // 5. RETRY FAILED SYNC EVENTS
    if (action === "retry_sync_events") {
      const summary = await retryFailedSyncEvents({ store: syncStore, limit: 25 });
      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        ...summary,
      });
    }

    // 6. TRIGGER SCHOOL SYNC (Single school or all approved schools)
    if (action === "trigger_school_sync") {
      const targetSchoolId = sanitizePlainText(body.schoolId || "", 128);
      if (targetSchoolId) {
        await notifyBuildBudsSchoolLifecycle({
          eventType: "school.updated",
          schoolId: targetSchoolId,
        });
        return jsonResponse(event, 200, {
          apiVersion: ECOSYSTEM_API_VERSION,
          synced: 1,
          schoolId: targetSchoolId,
        });
      }

      const snap = await adminDb.collection("schools").get();
      let dispatched = 0;
      for (const docSnap of snap.docs) {
        const raw = { id: docSnap.id, ...(docSnap.data() || {}) } as RawSchoolDoc;
        const status = classifySchoolAffiliationStatus(raw);
        if (status === "APPROVED_ACTIVE") {
          await notifyBuildBudsSchoolLifecycle({
            eventType: "school.updated",
            schoolId: docSnap.id,
            rawSchool: raw,
          });
          dispatched += 1;
        }
      }
      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        synced: dispatched,
      });
    }

    // 7. LIST LINKED STUDENTS
    if (action === "list_linked_students") {
      const snap = await adminDb.collection("ecosystemIdentityLinks").limit(100).get();
      const links = snap.docs
        .map((d) => d.data() as EcosystemIdentityLinkRecord)
        .sort((a, b) => Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0"));
      return jsonResponse(event, 200, { apiVersion: ECOSYSTEM_API_VERSION, links });
    }

    // 8. AUTHORITATIVE ADMIN GRANT/REVOKE OF STUDENT PRIVATE HUB ACCESS
    if (action === "update_student_private_hub_access") {
      if (!admin.isSuperAdmin && !PRIVATE_HUB_ADMIN_ROLES.has(admin.role)) {
        return jsonResponse(event, 403, {
          error: "Only Super Admins or Academic Admins may modify student Private Hub entitlements.",
        });
      }

      const studentId = sanitizePlainText(body.studentId || "", 128);
      const allow = Boolean(body.allow);
      const reason = sanitizePlainText(
        body.reason || (allow ? "Granted by Jaystarbliss Admin" : "Revoked by Jaystarbliss Admin"),
        240
      );
      const expiresAtRaw = body.expiresAt ? sanitizePlainText(body.expiresAt, 64) : null;
      const overrideHistorical = Boolean(body.overrideHistorical);

      if (!studentId) {
        return jsonResponse(event, 400, { error: "studentId is required." });
      }

      if (expiresAtRaw && !Number.isFinite(Date.parse(expiresAtRaw))) {
        return jsonResponse(event, 400, { error: "expiresAt must be a valid ISO-8601 timestamp." });
      }

      const nowIso = new Date().toISOString();
      const patch: Record<string, unknown> = {
        privateHubAccess: allow,
        privateHubStatus: allow ? "ACTIVE" : "REVOKED",
        privateHubReason: reason,
        privateHubExpiresAt: allow ? expiresAtRaw : null,
        privateHubOverrideHistorical: allow ? overrideHistorical : false,
        privateHubUpdatedAt: nowIso,
        privateHubUpdatedBy: admin.uid,
        updatedAt: nowIso,
      };

      const [stdSnap, indSnap, userSnap] = await Promise.all([
        adminDb.collection("students").doc(studentId).get().catch(() => null),
        adminDb.collection("individualStudents").doc(studentId).get().catch(() => null),
        adminDb.collection("users").doc(studentId).get().catch(() => null),
      ]);

      let firebaseUid: string | null = userSnap?.exists ? userSnap.id : null;
      if (stdSnap?.exists) {
        firebaseUid = firebaseUid || String(stdSnap.data()?.firebaseUid || stdSnap.data()?.userId || "") || null;
        await adminDb.collection("students").doc(studentId).set(patch, { merge: true });
      }
      if (indSnap?.exists) {
        firebaseUid = firebaseUid || String(indSnap.data()?.firebaseUid || indSnap.data()?.userId || "") || null;
        await adminDb.collection("individualStudents").doc(studentId).set(patch, { merge: true });
      }
      if (firebaseUid) {
        await adminDb.collection("users").doc(firebaseUid).set(patch, { merge: true });
      }

      await notifyBuildBudsStudentEntitlementChange({
        eventType: allow ? "student.entitlement_restored" : "student.revoked",
        jaystarblissStudentId: studentId,
        jaystarblissUid: firebaseUid,
        reason,
      });

      await adminDb.collection("adminAuditLogs").add({
        action: allow ? "PRIVATE_HUB_ACCESS_GRANTED" : "PRIVATE_HUB_ACCESS_REVOKED",
        studentId,
        firebaseUid,
        reason,
        expiresAt: allow ? expiresAtRaw : null,
        overrideHistorical: allow ? overrideHistorical : false,
        actorId: admin.uid,
        actorName: admin.name,
        timestamp: FieldValue.serverTimestamp(),
      });

      return jsonResponse(event, 200, {
        apiVersion: ECOSYSTEM_API_VERSION,
        updated: true,
        studentId,
        privateHubAccess: allow,
        privateHubStatus: allow ? "ACTIVE" : "REVOKED",
      });
    }

    // 9. SIGNED CLOUDINARY UPLOAD FOR JAYSTARBLISS SHOWCASE / OFFICIAL SITE MEDIA
    if (action === "sign_jbs_media_upload") {
      const scope = sanitizePlainText(body.scope || "jbs_showcase_media", 64) as CloudinaryUploadScope;
      if (scope !== "jbs_showcase_media" && scope !== "jbs_official_site_media") {
        return jsonResponse(event, 400, { error: "Invalid Jaystarbliss media upload scope." });
      }

      const signed = await generateSignedCloudinaryUpload({
        request: {
          scope,
          resourceType: body.resourceType === "video" ? "video" : "image",
          mimeType: String(body.mimeType || ""),
          fileSizeBytes: Number(body.fileSizeBytes || 0),
          ownerId: admin.uid,
          projectId: body.projectId ? sanitizePlainText(body.projectId, 128) : null,
          originalFilename: body.originalFilename ? sanitizePlainText(body.originalFilename, 160) : null,
        },
        requestedBySystem: "jaystarbliss-studios",
        requestedByActorId: admin.uid,
        ownershipStore: mediaOwnershipStore,
      });

      if ("errorCode" in signed) {
        return jsonResponse(event, signed.statusCode, {
          errorCode: signed.errorCode,
          error: signed.message,
        });
      }

      return jsonResponse(event, 200, signed.data as unknown as Record<string, unknown>);
    }

    return jsonResponse(event, 400, { error: `Unsupported ecosystem admin action '${action}'.` });
  } catch (err: any) {
    logEcosystemEvent("error", "ecosystem_admin_unhandled_error", {
      error: err?.message || "unexpected error",
    });
    return jsonResponse(event, 500, { error: "Unable to complete the Jaystarbliss Ecosystem request." });
  }
};
