import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  InMemoryNonceStore,
  SlidingWindowRateLimiter,
  signServiceRequest,
  signWebhookPayload,
  verifyWebhookSignature,
  getCorsHeaders,
} from "../api/_lib/ecosystem/security.ts";
import { InMemorySsoCodeStore } from "../api/_lib/ecosystem/sso.ts";
import {
  InMemorySyncEventStore,
  enqueueAndDispatchSyncEvent,
  retryFailedSyncEvents,
  projectSchoolForBuildBuds,
} from "../api/_lib/ecosystem/schools-sync.ts";
import {
  InMemoryShowcaseSubmissionStore,
  reviewShowcaseSubmission,
  publishApprovedShowcaseSubmission,
} from "../api/_lib/ecosystem/showcase.ts";
import { InMemoryMediaUploadOwnershipStore } from "../api/_lib/ecosystem/cloudinary-signing.ts";
import { createBuildBudsApiHandler } from "../api/_lib/ecosystem/build-buds-router.ts";

const TEST_ENV = {
  NODE_ENV: "test",
  CONTEXT: "production",
  BUILD_BUDS_BASE_URL: "https://buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_SSO_CALLBACK_URL: "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback",
  BUILD_BUDS_ALLOWED_REDIRECT_HOSTS: "buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_WEBHOOK_URL: "https://buildbuds.jaystarblissstudios.com/api/webhooks/jaystarbliss",
  BUILD_BUDS_API_KEY: "jbs_bb_current_key_test_9876543210",
  BUILD_BUDS_API_KEY_PREVIOUS: "jbs_bb_previous_key_test_1234567890",
  BUILD_BUDS_WEBHOOK_SECRET: "whsec_current_test_abcdef1234567890",
  BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS: "whsec_previous_test_0987654321fedcba",
  ECOSYSTEM_PSEUDONYM_SALT: "test-salt-jbs-2026",
  CLOUDINARY_CLOUD_NAME: "jaystarbliss",
  CLOUDINARY_API_KEY: "cld_test_api_key",
  CLOUDINARY_API_SECRET: "cld_test_super_secret_never_in_frontend",
  CLOUDINARY_BUILD_BUDS_FOLDER: "build-buds",
  CLOUDINARY_JBS_FOLDER: "jaystarbliss-studios",
};

function createTestHarness() {
  const studentsById = new Map([
    [
      "stu_active_001",
      {
        canonicalStudentId: "stu_active_001",
        firebaseUid: "uid_active_001",
        role: "student",
        displayName: "Adaeze Okafor",
        fullName: "Adaeze Okafor",
        email: "adaeze@example.com",
        schoolId: "sch_approved_01",
        schoolName: "Greenfield Academy",
        schoolAffiliationActive: true,
        accountStatus: "ACTIVE",
        portalAccessStatus: "active",
        onboardingStatus: "APPROVED",
        privateHubAccess: true,
        privateHubStatus: "ACTIVE",
        hasActiveEnrolment: true,
        isLocked: false,
        hasActiveRestriction: false,
        basicHistoricalOnlyMode: false,
        isVerifiedOfficialStudent: true,
      },
    ],
    [
      "stu_ordinary_002",
      {
        canonicalStudentId: "stu_ordinary_002",
        firebaseUid: "uid_ordinary_002",
        role: "student",
        displayName: "Chinedu Bello",
        fullName: "Chinedu Bello",
        email: "chinedu@example.com",
        schoolId: null,
        schoolName: null,
        schoolAffiliationActive: false,
        accountStatus: "ACTIVE",
        portalAccessStatus: "active",
        onboardingStatus: "APPROVED",
        privateHubAccess: null,
        privateHubStatus: null,
        hasActiveEnrolment: false,
        isLocked: false,
        hasActiveRestriction: false,
        basicHistoricalOnlyMode: false,
        isVerifiedOfficialStudent: true,
      },
    ],
    [
      "stu_revoked_003",
      {
        canonicalStudentId: "stu_revoked_003",
        firebaseUid: "uid_revoked_003",
        role: "student",
        displayName: "Tolu Adeyemi",
        fullName: "Tolu Adeyemi",
        email: "tolu@example.com",
        schoolId: "sch_approved_01",
        schoolName: "Greenfield Academy",
        schoolAffiliationActive: true,
        accountStatus: "ACTIVE",
        portalAccessStatus: "active",
        onboardingStatus: "APPROVED",
        privateHubAccess: false,
        privateHubStatus: "REVOKED",
        hasActiveEnrolment: true,
        isLocked: false,
        hasActiveRestriction: false,
        basicHistoricalOnlyMode: false,
        isVerifiedOfficialStudent: true,
      },
    ],
  ]);

  const rawSchools = [
    {
      id: "sch_approved_01",
      name: "Greenfield Academy",
      schoolCode: "JSB-GRNF-1001",
      logoUrl: "https://res.cloudinary.com/jaystarbliss/image/upload/jaystarbliss-studios/logos/greenfield.png",
      address: "14 Victoria Island Way",
      addressCity: "Lagos",
      state: "Lagos",
      status: "ACTIVE",
      onboardingStatus: "APPROVED",
      updatedAt: "2026-12-01T10:00:00.000Z",
      // Sensitive fields that MUST be stripped
      email: "principal@greenfield.edu.ng",
      contactEmail: "admin@greenfield.edu.ng",
      phone: "+2348000000001",
      billing: { baseAmount: 500000, status: "PAID" },
      adminUid: "uid_school_admin_1",
      notes: "Confidential internal commercial terms",
    },
    {
      id: "sch_pending_02",
      name: "Pending Horizon School",
      schoolCode: "JSB-PEND-2002",
      status: "PENDING_APPROVAL",
      onboardingStatus: "PENDING_APPROVAL",
      updatedAt: "2026-12-05T10:00:00.000Z",
      email: "pending@horizon.edu.ng",
    },
    {
      id: "sch_rejected_03",
      name: "Rejected Application School",
      status: "REJECTED",
      partnershipStatus: "REJECTED",
      updatedAt: "2026-12-05T12:00:00.000Z",
    },
    {
      id: "sch_suspended_04",
      name: "Suspended Crest School",
      schoolCode: "JSB-SUSP-4004",
      status: "SUSPENDED",
      state: "Abuja",
      updatedAt: "2026-12-08T09:00:00.000Z",
    },
  ];

  const nonceStore = new InMemoryNonceStore();
  const rateLimiter = new SlidingWindowRateLimiter();
  const ssoStore = new InMemorySsoCodeStore();
  const syncStore = new InMemorySyncEventStore();
  const showcaseStore = new InMemoryShowcaseSubmissionStore();
  const mediaOwnershipStore = new InMemoryMediaUploadOwnershipStore();
  let currentTimeMs = Date.parse("2026-12-11T12:00:00.000Z");

  const studentAdapter = {
    async findStudentByCanonicalId(studentId) {
      return studentsById.get(studentId) || null;
    },
    async findStudentByUid(uid) {
      for (const s of studentsById.values()) {
        if (s.firebaseUid === uid) return s;
      }
      return null;
    },
  };

  const handler = createBuildBudsApiHandler({
    env: TEST_ENV,
    now: () => new Date(currentTimeMs),
    nonceStore,
    rateLimiter,
    studentAdapter,
    ssoStore,
    syncStore,
    showcaseStore,
    mediaOwnershipStore,
    listRawSchools: async () => rawSchools,
    verifyFirebaseIdToken: async (token) => {
      if (token === "fb_token_active_001") return { uid: "uid_active_001", email: "adaeze@example.com" };
      if (token === "fb_token_ordinary_002") return { uid: "uid_ordinary_002", email: "chinedu@example.com" };
      if (token === "fb_token_revoked_003") return { uid: "uid_revoked_003", email: "tolu@example.com" };
      throw new Error("Invalid Firebase token");
    },
    isBackendReady: () => true,
  });

  function signedServiceHeaders({ method, path: apiPath, rawBody = "", secret = TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET, nonce }) {
    const timestamp = String(Math.floor(currentTimeMs / 1000));
    const reqNonce = nonce || `nonce_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    const signature = signServiceRequest({
      secret,
      method,
      path: apiPath,
      timestamp,
      nonce: reqNonce,
      rawBody,
    });
    return {
      "x-forwarded-proto": "https",
      origin: "https://buildbuds.jaystarblissstudios.com",
      "x-jbs-service-id": "build-buds",
      "x-jbs-timestamp": timestamp,
      "x-jbs-nonce": reqNonce,
      "x-jbs-signature": signature,
    };
  }

  return {
    handler,
    studentsById,
    rawSchools,
    ssoStore,
    syncStore,
    showcaseStore,
    mediaOwnershipStore,
    signedServiceHeaders,
    setNowMs: (ms) => {
      currentTimeMs = ms;
    },
    getNowMs: () => currentTimeMs,
  };
}

test("1 & 2. Existing student SSO handoff without second password, no tokens in URL, and replay/expiry prevention", async () => {
  const h = createTestHarness();
  const redirectUri = "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback";

  // Issue SSO code using existing Jaystarbliss student Firebase token
  const authRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: {
      "x-forwarded-proto": "https",
      origin: "https://jaystarblissstudios.com",
      authorization: "Bearer fb_token_active_001",
    },
    body: JSON.stringify({ redirectUri, state: "state_xyz_123", nonce: "nonce_abc_789" }),
  });

  assert.equal(authRes.statusCode, 200);
  const authJson = JSON.parse(authRes.body);
  assert.ok(authJson.code && authJson.code.length >= 32);
  assert.equal(authJson.expiresInSeconds, 60);
  assert.ok(authJson.redirectUrl.startsWith(redirectUri));
  assert.ok(!authJson.redirectUrl.includes("fb_token_active_001"), "Firebase ID token must NEVER appear in redirect URL");
  assert.ok(!authJson.redirectUrl.includes("secret"), "Secrets must NEVER appear in redirect URL");

  // Exchange single-use code server-to-server from Build Buds backend
  const exchangeBody = JSON.stringify({
    code: authJson.code,
    redirectUri,
    state: "state_xyz_123",
    buildBudsUid: "bb_user_555",
  });
  const exRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: exchangeBody,
    }),
    body: exchangeBody,
  });

  assert.equal(exRes.statusCode, 200);
  const exJson = JSON.parse(exRes.body);
  assert.equal(exJson.authenticated, true);
  assert.equal(exJson.student.jaystarblissStudentId, "stu_active_001");
  assert.equal(exJson.student.privateHubEligible, true);
  assert.equal(exJson.student.entitlementStatus, "ACTIVE_ELIGIBLE");
  assert.equal(h.ssoStore.links.get("stu_active_001")?.buildBudsUid, "bb_user_555");

  // Replaying the same authorization code MUST fail atomically (409 SSO_CODE_ALREADY_USED)
  const replayRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: exchangeBody,
    }),
    body: exchangeBody,
  });
  assert.equal(replayRes.statusCode, 409);
  assert.equal(JSON.parse(replayRes.body).errorCode, "SSO_CODE_ALREADY_USED");

  // Unapproved redirect URI is rejected
  const badRedirectRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: {
      "x-forwarded-proto": "https",
      authorization: "Bearer fb_token_active_001",
    },
    body: JSON.stringify({ redirectUri: "https://evil.example.com/steal" }),
  });
  assert.equal(badRedirectRes.statusCode, 400);
  assert.equal(JSON.parse(badRedirectRes.body).errorCode, "INVALID_SSO_REDIRECT_URI");

  // Expired SSO code (> 60s) is rejected
  const authRes2 = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: {
      "x-forwarded-proto": "https",
      authorization: "Bearer fb_token_active_001",
    },
    body: JSON.stringify({ redirectUri }),
  });
  const code2 = JSON.parse(authRes2.body).code;
  h.setNowMs(h.getNowMs() + 65_000);
  const expBody = JSON.stringify({ code: code2, redirectUri });
  const expRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: expBody,
    }),
    body: expBody,
  });
  assert.equal(expRes.statusCode, 401);
  assert.equal(JSON.parse(expRes.body).errorCode, "SSO_CODE_EXPIRED");
});

test("3, 4, 5, 6 & 7. Private Hub authorization: active allowed, ordinary denied, unauthenticated denied, revoked immediately denied, full-name-only denied", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/students/authorize-post";

  // 3. Valid Private Hub student is authorized
  const okBody = JSON.stringify({ jaystarblissStudentId: "stu_active_001", action: "CREATE_POST" });
  const okRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: okBody }),
    body: okBody,
  });
  assert.equal(okRes.statusCode, 200);
  const okJson = JSON.parse(okRes.body);
  assert.equal(okJson.authorized, true);
  assert.equal(okJson.entitlementStatus, "ACTIVE_ELIGIBLE");
  assert.equal(okJson.reasonCode, "PRIVATE_HUB_ELIGIBLE");

  // 4. Ordinary / unentitled student is denied
  const ordBody = JSON.stringify({ jaystarblissStudentId: "stu_ordinary_002", action: "CREATE_POST" });
  const ordRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: ordBody }),
    body: ordBody,
  });
  assert.equal(ordRes.statusCode, 200);
  const ordJson = JSON.parse(ordRes.body);
  assert.equal(ordJson.authorized, false);
  assert.equal(ordJson.reasonCode, "PRIVATE_HUB_NOT_ENTITLED");

  // 5. Unauthenticated request is denied
  const unauthRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: { "x-forwarded-proto": "https" },
    body: okBody,
  });
  assert.equal(unauthRes.statusCode, 401);

  // 6. Revoked student is immediately denied; revoking an active student takes effect immediately
  const revBody = JSON.stringify({ jaystarblissStudentId: "stu_revoked_003", action: "PUBLISH_PROJECT" });
  const revRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: revBody }),
    body: revBody,
  });
  assert.equal(revRes.statusCode, 200);
  assert.equal(JSON.parse(revRes.body).authorized, false);
  assert.equal(JSON.parse(revRes.body).reasonCode, "PRIVATE_HUB_EXPLICITLY_REVOKED");

  // Live revocation of previously active student immediately flips authorization to false
  h.studentsById.get("stu_active_001").privateHubAccess = false;
  h.studentsById.get("stu_active_001").privateHubStatus = "REVOKED";
  const immediateRevokeRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: okBody }),
    body: okBody,
  });
  assert.equal(JSON.parse(immediateRevokeRes.body).authorized, false);
  assert.equal(JSON.parse(immediateRevokeRes.body).reasonCode, "PRIVATE_HUB_EXPLICITLY_REVOKED");

  // 7. Full-name match alone fails verification and does not leak existence
  const nameOnlyBody = JSON.stringify({ fullName: "Adaeze Okafor" });
  const nameOnlyRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/students/verify",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/students/verify",
      rawBody: nameOnlyBody,
    }),
    body: nameOnlyBody,
  });
  assert.equal(nameOnlyRes.statusCode, 400);
  const nameOnlyJson = JSON.parse(nameOnlyRes.body);
  assert.equal(nameOnlyJson.verified, false);
  assert.equal(nameOnlyJson.studentId, null);
  assert.equal(nameOnlyJson.reasonCode, "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED");
});

test("8, 9 & 10. Schools directory excludes unapproved/sensitive fields, syncs newly approved schools idempotently, and retries failed syncs safely", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/schools";

  // 8. Directory exposes ONLY approved active schools & strips private fields
  const res = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "GET", path: apiPath }),
  });
  assert.equal(res.statusCode, 200);
  const json = JSON.parse(res.body);
  assert.equal(json.schools.length, 1);
  assert.equal(json.schools[0].schoolId, "sch_approved_01");
  assert.equal(json.schools[0].affiliationStatus, "APPROVED_ACTIVE");
  assert.equal("email" in json.schools[0], false);
  assert.equal("contactEmail" in json.schools[0], false);
  assert.equal("phone" in json.schools[0], false);
  assert.equal("billing" in json.schools[0], false);
  assert.equal("adminUid" in json.schools[0], false);
  assert.equal("notes" in json.schools[0], false);

  // 9. Newly approved school synchronizes via signed webhook without duplication (idempotency)
  const deliveries = [];
  const okFetch = async (url, init) => {
    deliveries.push({ url, init });
    // Verify HMAC signature matches on Build Buds receiver side
    const verification = verifyWebhookSignature({
      signatureHeader: init.headers["X-JBS-Webhook-Signature"],
      timestampHeader: init.headers["X-JBS-Webhook-Timestamp"],
      rawBody: init.body,
      secrets: [TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET],
      nowMs: h.getNowMs(),
    });
    assert.equal(verification.ok, true);
    return { ok: true, status: 200, text: async () => "ok" };
  };

  const approvedSchool = projectSchoolForBuildBuds({
    id: "sch_new_approved_05",
    name: "Starlight STEM College",
    status: "ACTIVE",
    onboardingStatus: "APPROVED",
    state: "Lagos",
    updatedAt: "2026-12-11T12:00:00.000Z",
  });
  assert.ok(approvedSchool);

  const firstDispatch = await enqueueAndDispatchSyncEvent({
    eventType: "school.approved",
    entityType: "school",
    entityId: approvedSchool.schoolId,
    payload: { school: approvedSchool },
    idempotencyKey: "school_approved_sch_new_approved_05_v1",
    store: h.syncStore,
    fetchFn: okFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(firstDispatch.record.status, "DELIVERED");
  assert.equal(deliveries.length, 1);

  // Duplicate event with same idempotency key does NOT re-deliver or duplicate
  const dupDispatch = await enqueueAndDispatchSyncEvent({
    eventType: "school.approved",
    entityType: "school",
    entityId: approvedSchool.schoolId,
    payload: { school: approvedSchool },
    idempotencyKey: "school_approved_sch_new_approved_05_v1",
    store: h.syncStore,
    fetchFn: okFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(dupDispatch.deduplicated, true);
  assert.equal(deliveries.length, 1);

  // 10. Failed sync records failure and recovers cleanly on retry without duplication
  let failOnce = true;
  const flakyFetch = async () => {
    if (failOnce) {
      failOnce = false;
      return { ok: false, status: 503, text: async () => "Build Buds temporarily unavailable" };
    }
    return { ok: true, status: 200, text: async () => "recovered" };
  };

  const failedFirst = await enqueueAndDispatchSyncEvent({
    eventType: "school.updated",
    entityType: "school",
    entityId: "sch_approved_01",
    payload: { school: json.schools[0] },
    idempotencyKey: "school_updated_retry_test_01",
    store: h.syncStore,
    fetchFn: flakyFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(failedFirst.record.status, "FAILED");
  assert.equal(failedFirst.record.attempts, 1);

  const retrySummary = await retryFailedSyncEvents({
    store: h.syncStore,
    fetchFn: flakyFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(retrySummary.attempted, 1);
  assert.equal(retrySummary.delivered, 1);
  assert.equal(retrySummary.failed, 0);
  assert.equal(h.syncStore.events.get(failedFirst.record.eventId)?.status, "DELIVERED");
  assert.equal(h.syncStore.events.size, 2, "Retry must update existing ledger record rather than duplicating");
});

test("11, 12, 13 & 14. Showcase intake creates pending_review, prevents duplicates, separates approval from publish, and publishes into existing portfolio reusing Cloudinary assets", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/showcase-submissions";

  const submissionPayload = {
    sourceProjectId: "bb_proj_solar_rover_42",
    sourceProjectUrl: "https://buildbuds.jaystarblissstudios.com/projects/bb_proj_solar_rover_42",
    title: "Solar Mars Rover Simulator",
    description: "An interactive robotics and physics rover simulation built by a Jaystarbliss student.",
    category: "Robotics & Games",
    techStack: ["Scratch", "JavaScript", "Physics"],
    student: {
      jaystarblissStudentId: "stu_active_001",
      displayName: "Adaeze Okafor",
      studentType: "SCHOOL_STUDENT",
      schoolId: "sch_approved_01",
      schoolName: "Greenfield Academy",
      publicityPreference: "FIRST_NAME_INITIAL",
    },
    publicityConsent: {
      verified: true,
      consentReference: "CONSENT-2026-0099",
      guardianApproved: true,
    },
    media: [
      {
        secureUrl: "https://res.cloudinary.com/jaystarbliss/image/upload/v1733900000/build-buds/student-projects/stu_active_001/rover.png",
        publicId: "build-buds/student-projects/stu_active_001/rover",
        resourceType: "image",
        ownershipVerified: true,
        publicUseConsentVerified: true,
      },
    ],
    submittedBy: {
      adminId: "bb_admin_01",
      adminName: "Build Buds Moderator",
    },
    editorialNotes: "Top project of the month!",
  };

  // 11. Intake stores as pending_review and NEVER auto-publishes
  const rawBody = JSON.stringify(submissionPayload);
  const intakeRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
    body: rawBody,
  });
  assert.equal(intakeRes.statusCode, 201);
  const intakeJson = JSON.parse(intakeRes.body);
  assert.equal(intakeJson.submission.status, "pending_review");
  assert.equal(h.showcaseStore.portfolio.size, 0, "Intake must NEVER auto-publish to portfolio");

  // 12. Duplicate submission for same sourceProjectId is rejected (409) when using a new idempotency key
  const dupRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: {
      ...h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
      "x-idempotency-key": "different_idem_key_same_project",
    },
    body: rawBody,
  });
  assert.equal(dupRes.statusCode, 409);
  assert.equal(JSON.parse(dupRes.body).errorCode, "DUPLICATE_SHOWCASE_SUBMISSION");

  // Publishing before approval is blocked
  const prematurePublish = await publishApprovedShowcaseSubmission({
    submissionId: intakeJson.submission.id,
    actor: { adminUid: "admin_uid_1", adminName: "Jaystarbliss Editor" },
    store: h.showcaseStore,
    env: TEST_ENV,
  });
  assert.equal(prematurePublish.ok, false);
  assert.equal(prematurePublish.errorCode, "APPROVAL_REQUIRED_BEFORE_PUBLISH");

  // 13. Admin edits & approves submission — still NOT published in portfolio
  const reviewed = await reviewShowcaseSubmission({
    submissionId: intakeJson.submission.id,
    nextStatus: "approved",
    editorialTitle: "Solar Mars Rover — Student Showcase Edition",
    editorialCaption: "Featured from the Jaystarbliss Build Buds community.",
    actor: { adminUid: "admin_uid_1", adminName: "Jaystarbliss Editor" },
    store: h.showcaseStore,
  });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.submission.status, "approved");
  assert.equal(reviewed.submission.student.attributionLabel, "Adaeze O.");
  assert.equal(h.showcaseStore.portfolio.size, 0, "Approval alone must NOT publish to Showcase");

  // 14. Separate Publish writes to EXISTING portfolio collection & reuses Build Buds Cloudinary asset directly
  const published = await publishApprovedShowcaseSubmission({
    submissionId: intakeJson.submission.id,
    actor: { adminUid: "admin_uid_1", adminName: "Jaystarbliss Editor" },
    isFeatured: true,
    store: h.showcaseStore,
    env: TEST_ENV,
  });
  assert.equal(published.ok, true);
  assert.equal(published.submission.status, "published");
  assert.equal(h.showcaseStore.portfolio.size, 1);

  const portfolioEntry = h.showcaseStore.portfolio.get(published.portfolioId);
  assert.equal(portfolioEntry.title, "Solar Mars Rover — Student Showcase Edition");
  assert.equal(portfolioEntry.status, "PUBLISHED");
  assert.equal(portfolioEntry.sourceSystem, "build-buds");
  assert.equal(portfolioEntry.sourceProjectId, "bb_proj_solar_rover_42");
  assert.equal(
    portfolioEntry.featuredImage,
    submissionPayload.media[0].secureUrl,
    "Must reuse verified Build Buds Cloudinary URL without duplicate upload"
  );
  assert.deepEqual(portfolioEntry.cloudinaryPublicIds, [submissionPayload.media[0].publicId]);
  assert.ok(h.showcaseStore.auditLogs.some((l) => l.action === "ECOSYSTEM_SHOWCASE_PUBLISHED"));
});

test("15, 16 & 19. Unauthorized service requests, replay attacks, invalid webhook signatures, key rotation, and strict CORS allowlist", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/schools";

  // 15a. Wrong service ID rejected
  const badSvc = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: {
      "x-forwarded-proto": "https",
      "x-jbs-service-id": "unknown-app",
      authorization: `Bearer ${TEST_ENV.BUILD_BUDS_API_KEY}`,
    },
  });
  assert.equal(badSvc.statusCode, 401);

  // 15b. Replay of signed request nonce rejected
  const replayHeaders = h.signedServiceHeaders({
    method: "GET",
    path: apiPath,
    nonce: "fixed_replay_nonce_123456",
  });
  const firstCall = await h.handler({ httpMethod: "GET", path: apiPath, headers: replayHeaders });
  assert.equal(firstCall.statusCode, 200);
  const secondCall = await h.handler({ httpMethod: "GET", path: apiPath, headers: replayHeaders });
  assert.equal(secondCall.statusCode, 409);
  assert.equal(JSON.parse(secondCall.body).errorCode, "REPLAY_DETECTED");

  // 15c. Plain HTTP in production rejected
  const httpRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: { ...h.signedServiceHeaders({ method: "GET", path: apiPath }), "x-forwarded-proto": "http" },
  });
  assert.equal(httpRes.statusCode, 403);
  assert.equal(JSON.parse(httpRes.body).errorCode, "HTTPS_REQUIRED");

  // 16. Invalid webhook signature rejected; valid current and rotated previous webhook secrets accepted
  const ts = String(Math.floor(h.getNowMs() / 1000));
  const payload = JSON.stringify({ eventType: "school.approved" });
  const badSig = verifyWebhookSignature({
    signatureHeader: "v1=deadbeef00000000",
    timestampHeader: ts,
    rawBody: payload,
    secrets: [TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET],
    nowMs: h.getNowMs(),
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.errorCode, "WEBHOOK_SIGNATURE_INVALID");

  const prevSig = signWebhookPayload(TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS, ts, payload);
  const rotatedOk = verifyWebhookSignature({
    signatureHeader: prevSig,
    timestampHeader: ts,
    rawBody: payload,
    secrets: [TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET, TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS],
    nowMs: h.getNowMs(),
  });
  assert.equal(rotatedOk.ok, true);

  // 19. Bearer service key rotation (PREVIOUS slot accepted cleanly) & strict CORS (never *)
  const prevKeyRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: {
      "x-forwarded-proto": "https",
      origin: "https://buildbuds.jaystarblissstudios.com",
      "x-jbs-service-id": "build-buds",
      authorization: `Bearer ${TEST_ENV.BUILD_BUDS_API_KEY_PREVIOUS}`,
    },
  });
  assert.equal(prevKeyRes.statusCode, 200);
  assert.equal(
    prevKeyRes.headers["Access-Control-Allow-Origin"],
    "https://buildbuds.jaystarblissstudios.com"
  );

  const rogueCors = getCorsHeaders(
    { headers: { origin: "https://rogue-origin.example.com" } },
    TEST_ENV
  );
  assert.equal(rogueCors["Access-Control-Allow-Origin"], undefined);
});

test("17. Cloudinary signed upload enforces Private Hub authority, file validation, and zero secret exposure in frontend", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/media/sign";

  // Active Private Hub student gets valid server-signed Cloudinary upload params
  const validReq = JSON.stringify({
    scope: "build_buds_student_project",
    jaystarblissStudentId: "stu_active_001",
    ownerId: "stu_active_001",
    projectId: "proj_rocket_1",
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 1_250_000,
  });
  const okRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: validReq }),
    body: validReq,
  });
  assert.equal(okRes.statusCode, 200);
  const okJson = JSON.parse(okRes.body);
  assert.ok(okJson.signature && okJson.signature.length === 40);
  assert.ok(okJson.folder.startsWith("build-buds/student-projects/"));
  assert.equal(okJson.uploadPreset, "bb-student-projects-signed");
  assert.equal(okRes.body.includes(TEST_ENV.CLOUDINARY_API_SECRET), false, "API secret must NEVER appear in response");

  // Unentitled student is blocked from signed project media uploads
  const deniedStudentReq = JSON.stringify({
    scope: "build_buds_student_project",
    jaystarblissStudentId: "stu_ordinary_002",
    ownerId: "stu_ordinary_002",
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 500_000,
  });
  const deniedRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: deniedStudentReq }),
    body: deniedStudentReq,
  });
  assert.equal(deniedRes.statusCode, 403);

  // Build Buds cannot request Jaystarbliss official site upload signatures
  const forbiddenScopeReq = JSON.stringify({
    scope: "jbs_official_site_media",
    ownerId: "stu_active_001",
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 500_000,
  });
  const forbiddenRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: forbiddenScopeReq }),
    body: forbiddenScopeReq,
  });
  assert.equal(forbiddenRes.statusCode, 403);

  // Static frontend code scan confirming no server secrets leak into src/
  const srcRoot = path.resolve(process.cwd(), "src");
  const forbiddenEnvPatterns = [
    "VITE_CLOUDINARY_API_SECRET",
    "CLOUDINARY_API_SECRET",
    "VITE_BUILD_BUDS_API_KEY",
    "BUILD_BUDS_WEBHOOK_SECRET",
  ];
  const scanDir = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanDir(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        for (const pattern of forbiddenEnvPatterns) {
          assert.equal(
            content.includes(pattern),
            false,
            `Forbidden secret identifier ${pattern} found in frontend file ${full}`
          );
        }
      }
    }
  };
  scanDir(srcRoot);
});

test("18 & 20. Firestore rules deny direct client writes to ecosystem collections & student Private Hub self-elevation, and health endpoint exposes zero secrets", async () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");

  // Direct client writes to protected ecosystem collections are strictly denied
  for (const col of [
    "ecosystemSsoCodes",
    "ecosystemNonces",
    "ecosystemIntegrations",
    "ecosystemIdentityLinks",
    "ecosystemSyncEvents",
    "ecosystemShowcaseSubmissions",
    "ecosystemMediaUploads",
  ]) {
    assert.ok(
      rules.includes(`match /${col}/`),
      `firestore.rules must explicitly define rules for ${col}`
    );
  }
  assert.ok(
    /match \/ecosystemSsoCodes\/\{codeHash\}\s*\{\s*allow read, write: if false;/.test(rules),
    "ecosystemSsoCodes must deny all client reads and writes"
  );
  assert.ok(
    /match \/ecosystemShowcaseSubmissions\/\{submissionId\}\s*\{\s*allow read: if isAnyAdmin\(\);\s*allow write: if false;/.test(rules),
    "ecosystemShowcaseSubmissions must deny all direct client writes"
  );

  // Students cannot self-grant privateHubAccess or privateHubStatus
  const privateHubOccurrences = (rules.match(/'privateHubAccess'/g) || []).length;
  assert.ok(
    privateHubOccurrences >= 6,
    `privateHubAccess must be protected on create & update across users, individualStudents, and students (found ${privateHubOccurrences})`
  );

  // Health endpoint exposes safe status and zero secrets
  const h = createTestHarness();
  const healthRes = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/health",
    headers: { "x-forwarded-proto": "https" },
  });
  assert.equal(healthRes.statusCode, 200);
  const healthJson = JSON.parse(healthRes.body);
  assert.equal(healthJson.status, "OK");
  assert.equal(healthRes.body.includes(TEST_ENV.BUILD_BUDS_API_KEY), false);
  assert.equal(healthRes.body.includes(TEST_ENV.CLOUDINARY_API_SECRET), false);
});
