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
  sha256Hex,
} from "../api/_lib/ecosystem/security.ts";
import { evaluateStudentRecordPrivateHub } from "../api/_lib/ecosystem/private-hub.ts";
import { InMemorySsoCodeStore } from "../api/_lib/ecosystem/sso.ts";
import { InMemoryIdentityLinkStore } from "../api/_lib/ecosystem/identity-links.ts";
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
  projectShowcaseSubmissionStatus,
} from "../api/_lib/ecosystem/showcase.ts";
import { InMemoryMediaUploadOwnershipStore } from "../api/_lib/ecosystem/cloudinary-signing.ts";
import { createBuildBudsApiHandler } from "../api/_lib/ecosystem/build-buds-router.ts";
import {
  fetchBuildBudsCommunityStatistics,
  parseBuildBudsCommunityStatisticsPayload,
  computeTruthfulIntegrationStatus,
} from "../api/_lib/ecosystem/community-stats.ts";

const TEST_ENV = {
  NODE_ENV: "test",
  CONTEXT: "production",
  PUBLIC_APP_URL: "https://jaystarblissstudios.com",
  BUILD_BUDS_BASE_URL: "https://buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_SSO_CALLBACK_URL: "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback",
  BUILD_BUDS_ALLOWED_REDIRECT_HOSTS: "buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_WEBHOOK_URL: "https://buildbuds.jaystarblissstudios.com/api/webhooks/jaystarbliss",
  BUILD_BUDS_COMMUNITY_STATISTICS_URL: "https://buildbuds.jaystarblissstudios.com/api/integrations/jaystarbliss/community-statistics",
  BUILD_BUDS_KEY_ID: "jbs-bb-k1",
  BUILD_BUDS_API_KEY: "jbs_bb_current_key_test_9876543210",
  BUILD_BUDS_KEY_ID_PREVIOUS: "jbs-bb-k0",
  BUILD_BUDS_API_KEY_PREVIOUS: "jbs_bb_previous_key_test_1234567890",
  BUILD_BUDS_WEBHOOK_KEY_ID: "jbs-wh-k1",
  BUILD_BUDS_WEBHOOK_SECRET: "whsec_current_test_abcdef1234567890",
  BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS: "jbs-wh-k0",
  BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS: "whsec_previous_test_0987654321fedcba",
  ECOSYSTEM_PSEUDONYM_SALT: "test-salt-jbs-2026",
  CLOUDINARY_CLOUD_NAME: "jaystarbliss",
  CLOUDINARY_API_KEY: "cld_test_api_key",
  CLOUDINARY_API_SECRET: "cld_test_super_secret_never_in_frontend",
  CLOUDINARY_BUILD_BUDS_FOLDER: "build-buds",
  CLOUDINARY_JBS_FOLDER: "jaystarbliss-studios",
};

function makeBaseStudent(overrides = {}) {
  return {
    canonicalStudentId: "stu_base_001",
    firebaseUid: "uid_base_001",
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
    privateHubAccess: null,
    privateHubStatus: null,
    privateHubExpiresAt: null,
    privateHubOverrideHistorical: false,
    entitlementAuthorizesPrivateHub: false,
    hasEntitlementRecord: true,
    entitlementLookupFailed: false,
    hasActiveEnrolment: false,
    isLocked: false,
    hasActiveRestriction: false,
    basicHistoricalOnlyMode: false,
    isVerifiedOfficialStudent: true,
    ...overrides,
  };
}

function createTestHarness() {
  const studentsById = new Map([
    [
      "stu_active_001",
      makeBaseStudent({
        canonicalStudentId: "stu_active_001",
        firebaseUid: "uid_active_001",
        privateHubAccess: true,
        privateHubStatus: "ACTIVE",
        hasActiveEnrolment: true,
      }),
    ],
    [
      "stu_school_only_002",
      makeBaseStudent({
        canonicalStudentId: "stu_school_only_002",
        firebaseUid: "uid_school_only_002",
        displayName: "Chinedu Bello",
        fullName: "Chinedu Bello",
        schoolId: "sch_approved_01",
        schoolName: "Greenfield Academy",
        schoolAffiliationActive: true,
        hasActiveEnrolment: true,
        privateHubAccess: null,
        privateHubStatus: null,
        entitlementAuthorizesPrivateHub: false,
      }),
    ],
    [
      "stu_revoked_003",
      makeBaseStudent({
        canonicalStudentId: "stu_revoked_003",
        firebaseUid: "uid_revoked_003",
        displayName: "Tolu Adeyemi",
        fullName: "Tolu Adeyemi",
        privateHubAccess: false,
        privateHubStatus: "REVOKED",
        entitlementAuthorizesPrivateHub: true,
        hasActiveEnrolment: true,
      }),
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
      email: "principal@greenfield.edu.ng",
      contactEmail: "admin@greenfield.edu.ng",
      phone: "+2348000000001",
      billing: { baseAmount: 500000, status: "PAID" },
      adminUid: "uid_school_admin_1",
      notes: "Confidential internal commercial terms",
    },
    {
      id: "sch_approved_02",
      name: "Crescent Tech High",
      schoolCode: "JSB-CRSC-1002",
      status: "ACTIVE",
      onboardingStatus: "APPROVED",
      state: "Abuja",
      updatedAt: "2026-12-09T10:00:00.000Z",
    },
    {
      id: "sch_pending_03",
      name: "Pending Horizon School",
      schoolCode: "JSB-PEND-2002",
      status: "PENDING_APPROVAL",
      onboardingStatus: "PENDING_APPROVAL",
      updatedAt: "2026-12-05T10:00:00.000Z",
      email: "pending@horizon.edu.ng",
    },
    {
      id: "sch_rejected_04",
      name: "Rejected Application School",
      status: "REJECTED",
      partnershipStatus: "REJECTED",
      updatedAt: "2026-12-05T12:00:00.000Z",
    },
    {
      id: "sch_suspended_05",
      name: "Suspended Crest School",
      schoolCode: "JSB-SUSP-4004",
      status: "SUSPENDED",
      state: "Abuja",
      updatedAt: "2026-12-08T09:00:00.000Z",
    },
    {
      id: "sch_deaff_06",
      name: "Former Partner School",
      schoolCode: "JSB-DEAF-6006",
      status: "DE_AFFILIATED",
      state: "Lagos",
      updatedAt: "2026-12-10T09:00:00.000Z",
    },
  ];

  const nonceStore = new InMemoryNonceStore();
  const rateLimiter = new SlidingWindowRateLimiter();
  const ssoStore = new InMemorySsoCodeStore();
  const identityLinkStore = new InMemoryIdentityLinkStore();
  const syncStore = new InMemorySyncEventStore();
  const showcaseStore = new InMemoryShowcaseSubmissionStore();
  const mediaOwnershipStore = new InMemoryMediaUploadOwnershipStore();
  let currentTimeMs = Date.parse("2026-12-11T12:00:00.000Z");

  // Seed canonical approved 1-to-1 identity link ONLY for stu_active_001 <-> bb_user_555
  // (stu_school_only_002 intentionally remains unlinked to verify fail-closed SSO enforcement)
  identityLinkStore.links.set("stu_active_001", {
    jaystarblissStudentId: "stu_active_001",
    jaystarblissUid: "uid_active_001",
    buildBudsUid: "bb_user_555",
    pseudonymousId: "jbs_pseudo_active_001",
    displayName: "Adaeze Okafor",
    schoolId: "sch_approved_01",
    schoolName: "Greenfield Academy",
    verificationStatus: "VERIFIED",
    linkStatus: "ACTIVE",
    syncStatus: "ACKNOWLEDGED",
    privateHubEligible: true,
    entitlementStatus: "ACTIVE_ELIGIBLE",
    approvedAt: "2026-12-11T11:00:00.000Z",
    approvedBySuperAdminUid: "super_admin_1",
    approvedBySuperAdminName: "John Rufai",
    linkedAt: "2026-12-11T11:00:00.000Z",
    lastVerifiedAt: "2026-12-11T11:00:00.000Z",
    lastSsoAt: null,
    revokedAt: null,
    updatedAt: "2026-12-11T11:00:00.000Z",
  });
  identityLinkStore.reverseIndex.set(sha256Hex("bb_user_555"), {
    jaystarblissStudentId: "stu_active_001",
    buildBudsUid: "bb_user_555",
    active: true,
  });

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
    identityLinkStore,
    syncStore,
    showcaseStore,
    mediaOwnershipStore,
    listRawSchools: async () => rawSchools,
    verifyFirebaseIdToken: async (token) => {
      if (token === "fb_token_active_001") return { uid: "uid_active_001", email: "adaeze@example.com" };
      if (token === "fb_token_school_only_002") return { uid: "uid_school_only_002", email: "chinedu@example.com" };
      if (token === "fb_token_revoked_003") return { uid: "uid_revoked_003", email: "tolu@example.com" };
      throw new Error("Invalid Firebase token");
    },
    isBackendReady: () => true,
  });

  function signedServiceHeaders({
    method,
    path: apiPath,
    rawBody = "",
    secret = TEST_ENV.BUILD_BUDS_API_KEY,
    keyId = TEST_ENV.BUILD_BUDS_KEY_ID,
    serviceId = "build-buds",
    nonce,
    timestampOverride,
  }) {
    const timestamp = timestampOverride ?? String(Math.floor(currentTimeMs / 1000));
    const reqNonce = nonce || `nonce_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    const signature = signServiceRequest({
      secret,
      method,
      path: apiPath,
      timestamp,
      nonce: reqNonce,
      rawBody,
      serviceId,
      keyId,
    });
    return {
      "x-forwarded-proto": "https",
      origin: "https://buildbuds.jaystarblissstudios.com",
      "x-jbs-service-id": serviceId,
      "x-jbs-key-id": keyId,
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

test("Contract V1.1 deterministic HMAC-SHA256 service & webhook signing test vectors", () => {
  // Vector 1: Service Request
  const svcBody = '{"jaystarblissStudentId":"stu_vector_001"}';
  assert.equal(
    sha256Hex(svcBody),
    "f7f33bddd3bd8d435af03a2332c9205f9df033f2cd116fb0bf77de2969f31a9a"
  );
  const svcSig = signServiceRequest({
    secret: "jbs_test_vector_service_secret_v11_0001",
    method: "POST",
    path: "/api/v1/integrations/build-buds/students/verify",
    timestamp: "1735689600",
    nonce: "nonce_vector_service_0001",
    rawBody: svcBody,
    serviceId: "build-buds",
    keyId: "jbs-bb-k1",
  });
  assert.equal(
    svcSig,
    "v1=d61a1525a6c9bbab5dd9c652138e0fa2d0ed59b351d5776dad2e1f559ce1ca84"
  );

  // Vector 2: Outbound Webhook
  const whBody =
    '{"apiVersion":"v1","eventId":"evt_vector_0001","idempotencyKey":"idem_vector_0001","sourceSystem":"jaystarbliss-studios","targetApp":"build-buds","eventType":"showcase.status_updated","entityType":"showcase","entityId":"sub_bb_vector_001","occurredAt":"2025-01-01T00:00:00.000Z","payload":{"status":"published"}}';
  assert.equal(
    sha256Hex(whBody),
    "0efb4f903b428d08672926b531be9c2a7bfd20bc30b3d575d5353ea515231101"
  );
  const whSig = signWebhookPayload({
    secret: "jbs_test_vector_webhook_secret_v11_0001",
    timestamp: "1735689600",
    nonce: "nonce_vector_webhook_0001",
    eventId: "evt_vector_0001",
    serviceId: "jaystarbliss-studios",
    keyId: "jbs-wh-k1",
    rawBody: whBody,
  });
  assert.equal(
    whSig,
    "v1=3de1a43105e24aa14a435eaa60d7cacb5c7b3ce33205fe167a6dee2e5ccb1cd7"
  );

  const verified = verifyWebhookSignature({
    signatureHeader: whSig,
    timestampHeader: "1735689600",
    nonceHeader: "nonce_vector_webhook_0001",
    eventIdHeader: "evt_vector_0001",
    serviceIdHeader: "jaystarbliss-studios",
    keyIdHeader: "jbs-wh-k1",
    rawBody: whBody,
    keys: [{ keyId: "jbs-wh-k1", secret: "jbs_test_vector_webhook_secret_v11_0001" }],
    nowMs: 1735689600 * 1000,
  });
  assert.equal(verified.ok, true);
});

test("Private Hub V1.1 Entitlement Matrix (all 10 fail-closed cases)", () => {
  const now = new Date("2026-12-11T12:00:00.000Z");

  // 1. Verified active student with explicit admin Private Hub grant -> ALLOWED
  const c1 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({ privateHubAccess: true, privateHubStatus: "ACTIVE" }),
    { env: TEST_ENV, now }
  );
  assert.equal(c1.verified, true);
  assert.equal(c1.privateHubEligible, true);
  assert.equal(c1.entitlementStatus, "ACTIVE_ELIGIBLE");

  // 2. Verified active student with active non-expired entitlement source authorizing Private Hub -> ALLOWED
  const c2 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: null,
      privateHubStatus: null,
      entitlementAuthorizesPrivateHub: true,
      privateHubExpiresAt: "2027-01-01T00:00:00.000Z",
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c2.privateHubEligible, true);
  assert.equal(c2.entitlementStatus, "ACTIVE_ELIGIBLE");

  // 3. Active school affiliation + enrolment ONLY (no explicit Private Hub grant) -> DENIED
  const c3 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      schoolId: "sch_approved_01",
      schoolAffiliationActive: true,
      hasActiveEnrolment: true,
      privateHubAccess: null,
      privateHubStatus: null,
      entitlementAuthorizesPrivateHub: false,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c3.verified, true);
  assert.equal(c3.privateHubEligible, false);
  assert.equal(c3.entitlementStatus, "INACTIVE_NOT_ENROLLED");
  assert.equal(c3.reasonCode, "PRIVATE_HUB_NOT_ENTITLED");

  // 4. Ordinary / unentitled student -> DENIED
  const c4 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({ schoolId: null, schoolAffiliationActive: false, hasActiveEnrolment: false }),
    { env: TEST_ENV, now }
  );
  assert.equal(c4.privateHubEligible, false);
  assert.equal(c4.reasonCode, "PRIVATE_HUB_NOT_ENTITLED");

  // 5. Explicit revocation ALWAYS overrides previous approval / active entitlement -> DENIED
  const c5a = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: false,
      privateHubStatus: "ACTIVE",
      entitlementAuthorizesPrivateHub: true,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c5a.privateHubEligible, false);
  assert.equal(c5a.entitlementStatus, "REVOKED");
  assert.equal(c5a.reasonCode, "PRIVATE_HUB_EXPLICITLY_REVOKED");

  const c5b = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: true,
      privateHubStatus: "REVOKED",
      entitlementAuthorizesPrivateHub: true,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c5b.privateHubEligible, false);
  assert.equal(c5b.entitlementStatus, "REVOKED");

  // 6. Expired Private Hub entitlement fails closed -> DENIED (EXPIRED)
  const c6 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: true,
      privateHubStatus: "ACTIVE",
      privateHubExpiresAt: "2026-12-10T23:59:59.000Z",
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c6.privateHubEligible, false);
  assert.equal(c6.entitlementStatus, "EXPIRED");
  assert.equal(c6.reasonCode, "PRIVATE_HUB_ENTITLEMENT_EXPIRED");

  // 7. Billing lock or active administrative restriction -> DENIED
  const c7 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({ privateHubAccess: true, isLocked: true }),
    { env: TEST_ENV, now }
  );
  assert.equal(c7.privateHubEligible, false);
  assert.equal(c7.entitlementStatus, "LOCKED_BILLING");

  // 8. Historical-only mode denies unless explicit policy override is granted
  const c8Denied = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: true,
      basicHistoricalOnlyMode: true,
      privateHubOverrideHistorical: false,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c8Denied.privateHubEligible, false);
  assert.equal(c8Denied.reasonCode, "HISTORICAL_ONLY_NO_ACTIVE_ENTITLEMENT");

  const c8Allowed = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: true,
      basicHistoricalOnlyMode: true,
      privateHubOverrideHistorical: true,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c8Allowed.privateHubEligible, true);

  // 9. Missing entitlement record without explicit admin grant -> DENIED
  const c9 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      hasEntitlementRecord: false,
      entitlementAuthorizesPrivateHub: true,
      privateHubAccess: null,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c9.privateHubEligible, false);
  assert.equal(c9.reasonCode, "MISSING_ENTITLEMENT_RECORD");

  // 10. Inconsistent / failed entitlement lookup fails closed -> DENIED
  const c10 = evaluateStudentRecordPrivateHub(
    makeBaseStudent({
      privateHubAccess: true,
      entitlementAuthorizesPrivateHub: true,
      entitlementLookupFailed: true,
    }),
    { env: TEST_ENV, now }
  );
  assert.equal(c10.privateHubEligible, false);
  assert.equal(c10.reasonCode, "ENTITLEMENT_DATA_INCONSISTENT");
});

test("SSO V1.1: /sso/start redirect, >256-char cryptographic state + nonce preserved, state/nonce verification, replay & expiry protection", async () => {
  const h = createTestHarness();
  const redirectUri = "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback";
  // Long cryptographic signed state (>256 chars, MUST NOT be truncated to 128)
  const longSignedState = `v1.${"a".repeat(260)}.${"b".repeat(64)}`;
  const longNonce = `bb_nonce_${"n".repeat(160)}`;

  // 1. Build Buds-initiated GET /sso/start preserves full state & nonce
  const startRes = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/sso/start",
    headers: { "x-forwarded-proto": "https" },
    queryStringParameters: {
      redirect_uri: redirectUri,
      state: longSignedState,
      nonce: longNonce,
    },
  });
  assert.equal(startRes.statusCode, 302);
  const handoffUrl = new URL(startRes.headers.Location);
  assert.equal(handoffUrl.pathname, "/sso/build-buds");
  assert.equal(handoffUrl.searchParams.get("redirect_uri"), redirectUri);
  assert.equal(handoffUrl.searchParams.get("state"), longSignedState);
  assert.equal(handoffUrl.searchParams.get("nonce"), longNonce);

  // Oversized state (>2048 chars) is rejected rather than silently truncated
  const oversizedStart = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/sso/start",
    headers: { "x-forwarded-proto": "https" },
    queryStringParameters: {
      redirect_uri: redirectUri,
      state: "x".repeat(2049),
    },
  });
  assert.equal(oversizedStart.statusCode, 400);
  assert.equal(JSON.parse(oversizedStart.body).errorCode, "INVALID_SSO_STATE");

  // 2. Issue SSO code preserving full cryptographic state & nonce
  const authRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: {
      "x-forwarded-proto": "https",
      origin: "https://jaystarblissstudios.com",
      authorization: "Bearer fb_token_active_001",
    },
    body: JSON.stringify({ redirect_uri: redirectUri, state: longSignedState, nonce: longNonce }),
  });
  assert.equal(authRes.statusCode, 200);
  const authJson = JSON.parse(authRes.body);
  assert.equal(authJson.state, longSignedState, "Long cryptographic state MUST NOT be truncated");
  assert.equal(authJson.nonce, longNonce, "Long cryptographic nonce MUST NOT be truncated");
  const cbUrl = new URL(authJson.redirectUrl);
  assert.equal(cbUrl.searchParams.get("state"), longSignedState);
  assert.equal(cbUrl.searchParams.get("code"), authJson.code);
  assert.equal(authJson.redirectUrl.includes("fb_token_active_001"), false);

  // 3. Exchange succeeds when BOTH original state and nonce match
  const exchangeBody = JSON.stringify({
    code: authJson.code,
    redirectUri,
    state: longSignedState,
    nonce: longNonce,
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
  assert.equal(exJson.session.state, longSignedState);
  assert.equal(exJson.session.nonce, longNonce);
  assert.equal(exJson.student.privateHubEligible, true);

  // 4. Replaying the same authorization code fails (409 SSO_CODE_ALREADY_USED)
  const replayCodeRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: exchangeBody,
    }),
    body: exchangeBody,
  });
  assert.equal(replayCodeRes.statusCode, 409);
  assert.equal(JSON.parse(replayCodeRes.body).errorCode, "SSO_CODE_ALREADY_USED");

  // 5. Replaying the same SSO nonce with a fresh code fails (409 SSO_NONCE_REPLAYED)
  const authResNonceReuse = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer fb_token_active_001" },
    body: JSON.stringify({ redirectUri, state: "state_fresh_1", nonce: longNonce }),
  });
  const codeNonceReuse = JSON.parse(authResNonceReuse.body).code;
  const reuseNonceBody = JSON.stringify({
    code: codeNonceReuse,
    redirectUri,
    state: "state_fresh_1",
    nonce: longNonce,
  });
  const reuseNonceRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: reuseNonceBody,
    }),
    body: reuseNonceBody,
  });
  assert.equal(reuseNonceRes.statusCode, 409);
  assert.equal(JSON.parse(reuseNonceRes.body).errorCode, "SSO_NONCE_REPLAYED");

  // 6. State mismatch and nonce mismatch are rejected
  const authResMismatch = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer fb_token_active_001" },
    body: JSON.stringify({ redirectUri, state: "state_expected_1", nonce: "nonce_expected_1" }),
  });
  const codeMismatch = JSON.parse(authResMismatch.body).code;
  const badNonceBody = JSON.stringify({
    code: codeMismatch,
    redirectUri,
    state: "state_expected_1",
    nonce: "nonce_tampered_999",
  });
  const badNonceRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signedServiceHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: badNonceBody,
    }),
    body: badNonceBody,
  });
  assert.equal(badNonceRes.statusCode, 400);
  assert.equal(JSON.parse(badNonceRes.body).errorCode, "SSO_NONCE_MISMATCH");

  // 7. Expired SSO code (> 60s) is rejected
  const authResExp = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer fb_token_active_001" },
    body: JSON.stringify({ redirectUri, state: "state_exp_1", nonce: "nonce_exp_1" }),
  });
  const codeExp = JSON.parse(authResExp.body).code;
  h.setNowMs(h.getNowMs() + 65_000);
  const expBody = JSON.stringify({
    code: codeExp,
    redirectUri,
    state: "state_exp_1",
    nonce: "nonce_exp_1",
  });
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

  // 8. Unlinked student MUST be blocked from SSO (403 IDENTITY_LINK_REQUIRED)
  const unlinkedAuthRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: {
      "x-forwarded-proto": "https",
      origin: "https://jaystarblissstudios.com",
      authorization: "Bearer fb_token_school_only_002",
    },
    body: JSON.stringify({ redirect_uri: redirectUri, state: "state_unlinked_1", nonce: "nonce_unlinked_1" }),
  });
  assert.equal(unlinkedAuthRes.statusCode, 403);
  assert.equal(JSON.parse(unlinkedAuthRes.body).errorCode, "IDENTITY_LINK_REQUIRED");
});

test("Private Hub API endpoints: school-affiliated-only denied, immediate revocation, and full-name-only denied", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/students/authorize-post";

  // School-affiliated student WITHOUT explicit Private Hub grant -> DENIED
  const schoolOnlyBody = JSON.stringify({
    jaystarblissStudentId: "stu_school_only_002",
    action: "CREATE_POST",
  });
  const schoolOnlyRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: schoolOnlyBody }),
    body: schoolOnlyBody,
  });
  assert.equal(schoolOnlyRes.statusCode, 200);
  const schoolOnlyJson = JSON.parse(schoolOnlyRes.body);
  assert.equal(schoolOnlyJson.authorized, false);
  assert.equal(schoolOnlyJson.reasonCode, "PRIVATE_HUB_NOT_ENTITLED");

  // Revoked student -> DENIED immediately
  const revBody = JSON.stringify({ jaystarblissStudentId: "stu_revoked_003", action: "PUBLISH_PROJECT" });
  const revRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: revBody }),
    body: revBody,
  });
  assert.equal(JSON.parse(revRes.body).authorized, false);
  assert.equal(JSON.parse(revRes.body).reasonCode, "PRIVATE_HUB_EXPLICITLY_REVOKED");

  // Full-name-only verification fails closed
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
  assert.equal(JSON.parse(nameOnlyRes.body).reasonCode, "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED");
});

test("Schools Sync V1.1: initial, incremental updatedSince, cursor pagination, reconciliation, sensitive field stripping & V1.1 signed webhooks", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/schools";

  // Cursor pagination (limit=1)
  const page1Res = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    queryStringParameters: { limit: "1" },
    headers: h.signedServiceHeaders({ method: "GET", path: apiPath }),
  });
  assert.equal(page1Res.statusCode, 200);
  const page1 = JSON.parse(page1Res.body);
  assert.equal(page1.contractVersion, "1.1");
  assert.equal(page1.schools.length, 1);
  assert.equal(page1.pagination.hasMore, true);
  assert.equal(page1.schools[0].schoolId, "sch_approved_01");
  assert.equal("email" in page1.schools[0], false);
  assert.equal("billing" in page1.schools[0], false);
  assert.equal("adminUid" in page1.schools[0], false);

  const page2Res = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    queryStringParameters: { limit: "1", cursor: page1.pagination.nextCursor },
    headers: h.signedServiceHeaders({ method: "GET", path: apiPath }),
  });
  const page2 = JSON.parse(page2Res.body);
  assert.equal(page2.schools.length, 1);
  assert.equal(page2.schools[0].schoolId, "sch_approved_02");
  assert.equal(page2.pagination.hasMore, false);

  // Incremental + reconciliation (includeInactive=true includes SUSPENDED and DE_AFFILIATED, excludes PENDING/REJECTED)
  const reconRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    queryStringParameters: {
      updatedSince: "2026-12-07T00:00:00.000Z",
      includeInactive: "true",
    },
    headers: h.signedServiceHeaders({ method: "GET", path: apiPath }),
  });
  const recon = JSON.parse(reconRes.body);
  const ids = recon.schools.map((s) => s.schoolId);
  assert.deepEqual(ids, ["sch_approved_02", "sch_deaff_06", "sch_suspended_05"]);

  // Signed V1.1 Webhook verification + idempotency + retry recovery
  const deliveries = [];
  const okFetch = async (url, init) => {
    deliveries.push({ url, init });
    const verification = verifyWebhookSignature({
      signatureHeader: init.headers["X-JBS-Signature"],
      timestampHeader: init.headers["X-JBS-Timestamp"],
      nonceHeader: init.headers["X-JBS-Nonce"],
      eventIdHeader: init.headers["X-JBS-Delivery-Id"],
      serviceIdHeader: init.headers["X-JBS-Service-Id"],
      keyIdHeader: init.headers["X-JBS-Key-Id"],
      rawBody: init.body,
      keys: [{ keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID, secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET }],
      nowMs: h.getNowMs(),
    });
    assert.equal(verification.ok, true);
    return { ok: true, status: 200, text: async () => "ok" };
  };

  const approvedSchool = projectSchoolForBuildBuds({
    id: "sch_new_approved_07",
    name: "Starlight STEM College",
    status: "ACTIVE",
    onboardingStatus: "APPROVED",
    state: "Lagos",
    updatedAt: "2026-12-11T12:00:00.000Z",
  });
  const d1 = await enqueueAndDispatchSyncEvent({
    eventType: "school.approved",
    entityType: "school",
    entityId: approvedSchool.schoolId,
    payload: { school: approvedSchool },
    idempotencyKey: "school_approved_07_v11",
    store: h.syncStore,
    fetchFn: okFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(d1.record.status, "DELIVERED");
  assert.equal(deliveries.length, 1);

  // Deduplicated on same idempotencyKey
  const d2 = await enqueueAndDispatchSyncEvent({
    eventType: "school.approved",
    entityType: "school",
    entityId: approvedSchool.schoolId,
    payload: { school: approvedSchool },
    idempotencyKey: "school_approved_07_v11",
    store: h.syncStore,
    fetchFn: okFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(d2.deduplicated, true);
  assert.equal(deliveries.length, 1);

  // Retry recovery
  let failFirst = true;
  const flakyFetch = async () => {
    if (failFirst) {
      failFirst = false;
      return { ok: false, status: 503, text: async () => "temporary error" };
    }
    return { ok: true, status: 200, text: async () => "ok" };
  };
  const failed = await enqueueAndDispatchSyncEvent({
    eventType: "school.suspended",
    entityType: "school",
    entityId: "sch_approved_01",
    payload: { schoolId: "sch_approved_01" },
    idempotencyKey: "school_susp_retry_01",
    store: h.syncStore,
    fetchFn: flakyFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(failed.record.status, "FAILED");

  const retry = await retryFailedSyncEvents({
    store: h.syncStore,
    fetchFn: flakyFetch,
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(retry.delivered, 1);
  assert.equal(retry.failed, 0);
});

test("Showcase V1.1: media ownership verification, atomic dedupe, GET status endpoint, editorial webhook, and separate publish", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/showcase-submissions";

  const mediaPublicId = "build-buds/student-projects/stu_active_001/bb_proj_solar_rover_42/rover";
  const basePayload = {
    sourceProjectId: "bb_proj_solar_rover_42",
    sourceProjectUrl: "https://buildbuds.jaystarblissstudios.com/projects/bb_proj_solar_rover_42",
    title: "Solar Mars Rover Simulator",
    description: "An interactive robotics and physics rover simulation built by a Jaystarbliss student.",
    category: "Robotics & Games",
    techStack: ["Scratch", "JavaScript"],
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
        secureUrl: `https://res.cloudinary.com/jaystarbliss/image/upload/v1733900000/${mediaPublicId}.png`,
        publicId: mediaPublicId,
        resourceType: "image",
        ownershipVerified: true,
        publicUseConsentVerified: true,
      },
    ],
    submittedBy: {
      adminId: "bb_admin_01",
      adminName: "Build Buds Moderator",
    },
  };

  // 1. Missing server-side Cloudinary ownership record is REJECTED (422)
  const rawBody = JSON.stringify(basePayload);
  const missingOwnershipRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
    body: rawBody,
  });
  assert.equal(missingOwnershipRes.statusCode, 422);
  assert.equal(JSON.parse(missingOwnershipRes.body).errorCode, "MEDIA_OWNERSHIP_RECORD_NOT_FOUND");

  // 2. Ownership record belonging to a DIFFERENT student is REJECTED (422 MEDIA_OWNERSHIP_MISMATCH)
  await h.mediaOwnershipStore.recordOwnership({
    ownershipTrackingId: "media_wrong_owner",
    scope: "build_buds_student_project",
    ownerId: "stu_other_999",
    projectId: "bb_proj_solar_rover_42",
    folder: "build-buds/student-projects/stu_active_001/bb_proj_solar_rover_42",
    uploadPreset: "bb-student-projects-signed",
    publicId: mediaPublicId,
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 512_000,
    requestedBySystem: "build-buds",
    requestedByActorId: "stu_other_999",
    createdAt: "2026-12-11T11:50:00.000Z",
  });
  const wrongOwnerRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
    body: rawBody,
  });
  assert.equal(wrongOwnerRes.statusCode, 422);
  assert.equal(JSON.parse(wrongOwnerRes.body).errorCode, "MEDIA_OWNERSHIP_MISMATCH");

  // 3. Valid server-side ownership record -> intake creates pending_review
  h.mediaOwnershipStore.records.clear();
  await h.mediaOwnershipStore.recordOwnership({
    ownershipTrackingId: "media_valid_owner",
    scope: "build_buds_student_project",
    ownerId: "stu_active_001",
    projectId: "bb_proj_solar_rover_42",
    folder: "build-buds/student-projects/stu_active_001/bb_proj_solar_rover_42",
    uploadPreset: "bb-student-projects-signed",
    publicId: mediaPublicId,
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 512_000,
    requestedBySystem: "build-buds",
    requestedByActorId: "stu_active_001",
    createdAt: "2026-12-11T11:55:00.000Z",
  });

  const intakeRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
    body: rawBody,
  });
  assert.equal(intakeRes.statusCode, 201);
  const submissionId = JSON.parse(intakeRes.body).submission.id;

  // 4. Atomic duplicate prevention for same sourceProjectId with different idempotency key
  const dupRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: {
      ...h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody }),
      "x-idempotency-key": "different_idem_key",
    },
    body: rawBody,
  });
  assert.equal(dupRes.statusCode, 409);
  assert.equal(JSON.parse(dupRes.body).errorCode, "DUPLICATE_SHOWCASE_SUBMISSION");

  // 5. GET /showcase-submissions/:submissionId returns ONLY minimal status fields (no publishedUrl yet)
  const statusPath = `/api/v1/integrations/build-buds/showcase-submissions/${submissionId}`;
  const pendingStatusRes = await h.handler({
    httpMethod: "GET",
    path: statusPath,
    headers: h.signedServiceHeaders({ method: "GET", path: statusPath }),
  });
  assert.equal(pendingStatusRes.statusCode, 200);
  const pendingStatus = JSON.parse(pendingStatusRes.body);
  assert.deepEqual(Object.keys(pendingStatus).sort(), [
    "apiVersion",
    "reviewerResponse",
    "sourceProjectId",
    "status",
    "submissionId",
    "updatedAt",
  ]);
  assert.equal(pendingStatus.status, "pending_review");
  assert.equal("publishedUrl" in pendingStatus, false);

  // 6. Approve then Publish -> GET status now exposes publishedUrl & publishedAt, and showcase.status_updated webhook delivers cleanly
  const reviewed = await reviewShowcaseSubmission({
    submissionId,
    nextStatus: "approved",
    editorialTitle: "Solar Mars Rover Showcase",
    actor: { adminUid: "admin_1", adminName: "Jaystarbliss Editor" },
    store: h.showcaseStore,
  });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.statusChanged, true);

  const published = await publishApprovedShowcaseSubmission({
    submissionId,
    actor: { adminUid: "admin_1", adminName: "Jaystarbliss Editor" },
    isFeatured: true,
    store: h.showcaseStore,
    mediaOwnershipStore: h.mediaOwnershipStore,
    env: TEST_ENV,
  });
  assert.equal(published.ok, true);
  assert.equal(
    published.submission.publishedUrl,
    "https://jaystarblissstudios.com/portfolio/solar-mars-rover-showcase"
  );

  const publishedStatusRes = await h.handler({
    httpMethod: "GET",
    path: statusPath,
    headers: h.signedServiceHeaders({ method: "GET", path: statusPath }),
  });
  const publishedStatus = JSON.parse(publishedStatusRes.body);
  assert.equal(publishedStatus.status, "published");
  assert.equal(
    publishedStatus.publishedUrl,
    "https://jaystarblissstudios.com/portfolio/solar-mars-rover-showcase"
  );
  assert.ok(publishedStatus.publishedAt);

  // Emit showcase.status_updated webhook & verify V1.1 signature + envelope
  let capturedEvent = null;
  const whDispatch = await enqueueAndDispatchSyncEvent({
    eventType: "showcase.status_updated",
    entityType: "showcase",
    entityId: submissionId,
    payload: projectShowcaseSubmissionStatus(published.submission, TEST_ENV),
    store: h.syncStore,
    fetchFn: async (_url, init) => {
      capturedEvent = { headers: init.headers, body: JSON.parse(init.body) };
      return { ok: true, status: 200, text: async () => "ok" };
    },
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(whDispatch.record.status, "DELIVERED");
  assert.equal(capturedEvent.headers["X-JBS-Event"], "showcase.status_updated");
  assert.equal(capturedEvent.body.entityType, "showcase");
  assert.equal(capturedEvent.body.payload.status, "published");
  assert.equal(
    capturedEvent.body.payload.publishedUrl,
    "https://jaystarblissstudios.com/portfolio/solar-mars-rover-showcase"
  );
});

test("Service Auth V1.1: key rotation by X-JBS-Key-Id, unknown key rejection, replay detection, timestamp skew, HTTPS & CORS", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/schools";

  // 1. Previous key slot accepted when X-JBS-Key-Id matches BUILD_BUDS_KEY_ID_PREVIOUS
  const prevRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: h.signedServiceHeaders({
      method: "GET",
      path: apiPath,
      keyId: TEST_ENV.BUILD_BUDS_KEY_ID_PREVIOUS,
      secret: TEST_ENV.BUILD_BUDS_API_KEY_PREVIOUS,
    }),
  });
  assert.equal(prevRes.statusCode, 200);

  // 2. Unknown X-JBS-Key-Id rejected
  const badKeyIdRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: h.signedServiceHeaders({
      method: "GET",
      path: apiPath,
      keyId: "jbs-bb-unknown",
      secret: TEST_ENV.BUILD_BUDS_API_KEY,
    }),
  });
  assert.equal(badKeyIdRes.statusCode, 401);
  assert.equal(JSON.parse(badKeyIdRes.body).errorCode, "UNKNOWN_KEY_ID");

  // 3. Legacy Bearer-only without HMAC headers rejected
  const bearerOnlyRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: {
      "x-forwarded-proto": "https",
      "x-jbs-service-id": "build-buds",
      authorization: `Bearer ${TEST_ENV.BUILD_BUDS_API_KEY}`,
    },
  });
  assert.equal(bearerOnlyRes.statusCode, 401);
  assert.equal(JSON.parse(bearerOnlyRes.body).errorCode, "MISSING_KEY_ID");

  // 4. Nonce replay rejected (409 REPLAY_DETECTED)
  const replayHeaders = h.signedServiceHeaders({
    method: "GET",
    path: apiPath,
    nonce: "fixed_replay_nonce_v11_001",
  });
  assert.equal((await h.handler({ httpMethod: "GET", path: apiPath, headers: replayHeaders })).statusCode, 200);
  const replayRes = await h.handler({ httpMethod: "GET", path: apiPath, headers: replayHeaders });
  assert.equal(replayRes.statusCode, 409);
  assert.equal(JSON.parse(replayRes.body).errorCode, "REPLAY_DETECTED");

  // 5. Expired timestamp (>300s skew) rejected
  const staleRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: h.signedServiceHeaders({
      method: "GET",
      path: apiPath,
      timestampOverride: String(Math.floor(h.getNowMs() / 1000) - 360),
    }),
  });
  assert.equal(staleRes.statusCode, 401);
  assert.equal(JSON.parse(staleRes.body).errorCode, "INVALID_TIMESTAMP");

  // 6. Plain HTTP rejected in production & rogue CORS rejected
  const httpRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: { ...h.signedServiceHeaders({ method: "GET", path: apiPath }), "x-forwarded-proto": "http" },
  });
  assert.equal(httpRes.statusCode, 403);
  assert.equal(
    getCorsHeaders({ headers: { origin: "https://rogue.example.com" } }, TEST_ENV)[
      "Access-Control-Allow-Origin"
    ],
    undefined
  );
});

test("Community Statistics V1.1 schema validation & truthful Admin health status (never CONNECTED without live verified communication)", async () => {
  const validPayload = {
    registeredBuilders: 142,
    verifiedJaystarblissBuilders: 88,
    activeBuilders: { count: 64, windowDays: 30 },
    publishedProjects: { total: 95, publicCount: 61, privateHubCount: 34 },
    approvedShowcases: { submittedCount: 14, approvedCount: 9, publishedCount: 7 },
    schoolParticipation: {
      syncedApprovedSchoolsCount: 12,
      activeParticipatingSchoolsCount: 8,
      schoolLinkedBuildersCount: 51,
    },
    activeDiscussionsCount: 27,
    pendingModerationCount: 2,
    generatedAt: "2026-12-11T12:00:00.000Z",
  };

  const parsed = parseBuildBudsCommunityStatisticsPayload(validPayload, "2026-12-11T12:00:00.000Z");
  assert.ok(parsed);
  assert.equal(parsed.registeredBuilders, 142);
  assert.equal(parsed.publishedProjects.privateHubCount, 34);

  // Incomplete / legacy schema is rejected (never fabricated)
  assert.equal(
    parseBuildBudsCommunityStatisticsPayload(
      { activeCommunityUsers: 10, verifiedJaystarblissStudents: 5 },
      "2026-12-11T12:00:00.000Z"
    ),
    null
  );

  // Live fetch signs with V1.1 HMAC headers and parses valid stats
  let capturedHeaders = null;
  const liveStats = await fetchBuildBudsCommunityStatistics(TEST_ENV, async (_url, init) => {
    capturedHeaders = init.headers;
    return { ok: true, status: 200, json: async () => validPayload };
  });
  assert.equal(liveStats.available, true);
  assert.equal(liveStats.status, "LIVE");
  assert.equal(capturedHeaders["X-JBS-Service-Id"], "jaystarbliss-studios");
  assert.equal(capturedHeaders["X-JBS-Key-Id"], "jbs-bb-k1");
  assert.ok(capturedHeaders["X-JBS-Signature"].startsWith("v1="));

  // Truthful Admin status NEVER reports CONNECTED when credentials exist but live comms fail
  assert.equal(
    computeTruthfulIntegrationStatus({
      serviceAuthReady: true,
      webhookReady: true,
      cloudinarySigningReady: true,
      liveStatisticsVerified: false,
    }),
    "DEGRADED"
  );
  assert.equal(
    computeTruthfulIntegrationStatus({
      serviceAuthReady: true,
      webhookReady: true,
      cloudinarySigningReady: true,
      liveStatisticsVerified: true,
    }),
    "CONNECTED"
  );
});

test("Cloudinary signed uploads enforce Private Hub unconditionally (no client bypass) and zero secrets in frontend", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/media/sign";

  // Attempting to bypass Private Hub with requiresPrivateHub: false MUST STILL BE BLOCKED
  const bypassAttempt = JSON.stringify({
    scope: "build_buds_student_project",
    requiresPrivateHub: false,
    jaystarblissStudentId: "stu_school_only_002",
    ownerId: "stu_school_only_002",
    resourceType: "image",
    mimeType: "image/png",
    fileSizeBytes: 500_000,
  });
  const bypassRes = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: h.signedServiceHeaders({ method: "POST", path: apiPath, rawBody: bypassAttempt }),
    body: bypassAttempt,
  });
  assert.equal(bypassRes.statusCode, 403);
  assert.equal(JSON.parse(bypassRes.body).errorCode, "PRIVATE_HUB_NOT_ENTITLED");

  // Active Private Hub student gets valid server-signed upload params & ownership record is stored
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
  assert.equal(okRes.body.includes(TEST_ENV.CLOUDINARY_API_SECRET), false);
  const storedOwnership = await h.mediaOwnershipStore.findByPublicId(`${okJson.folder}/${okJson.publicId}`);
  assert.ok(storedOwnership);
  assert.equal(storedOwnership.ownerId, "stu_active_001");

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
          assert.equal(content.includes(pattern), false, `Forbidden secret ${pattern} in ${full}`);
        }
      }
    }
  };
  scanDir(srcRoot);
});

test("Firestore rules deny direct client writes to all ecosystem collections & Private Hub fields, and health exposes contractVersion 1.1 with zero secrets", async () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");

  for (const col of [
    "ecosystemSsoCodes",
    "ecosystemNonces",
    "ecosystemIntegrations",
    "ecosystemIdentityLinks",
    "ecosystemSyncEvents",
    "ecosystemShowcaseSubmissions",
    "ecosystemShowcaseIdemLocks",
    "ecosystemShowcaseProjectLocks",
    "ecosystemMediaUploads",
    "buildBudsIdentityLinkRequests",
    "ecosystemIdentityLinkReverseIndex",
    "ecosystemIdentityAuditLogs",
    "ecosystemPortalHandoffTokens",
    "ecosystemProjectShares",
  ]) {
    assert.ok(rules.includes(`match /${col}/`), `firestore.rules must cover ${col}`);
  }

  for (const field of [
    "privateHubAccess",
    "privateHubStatus",
    "privateHubExpiresAt",
    "privateHubOverrideHistorical",
    "entitlementAuthorizesPrivateHub",
  ]) {
    const count = (rules.match(new RegExp(`'${field}'`, "g")) || []).length;
    assert.ok(count >= 12, `Expected ${field} to be protected across all non-admin create/update rules (found ${count})`);
  }

  const h = createTestHarness();
  const healthRes = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/health",
    headers: { "x-forwarded-proto": "https" },
  });
  assert.equal(healthRes.statusCode, 200);
  const healthJson = JSON.parse(healthRes.body);
  assert.equal(healthJson.contractVersion, "1.1");
  assert.equal(healthJson.capabilities.keyIdConfigured, true);
  assert.equal(healthRes.body.includes(TEST_ENV.BUILD_BUDS_API_KEY), false);
  assert.equal(healthRes.body.includes(TEST_ENV.CLOUDINARY_API_SECRET), false);
});

test("Contract V1.1 API version header (X-JBS-API-Version): v1 accepted, unsupported version rejected, outbound headers include v1", async () => {
  const h = createTestHarness();
  const apiPath = "/api/v1/integrations/build-buds/schools";

  // Valid v1 header passes
  const validRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: {
      ...h.signedServiceHeaders({ method: "GET", path: apiPath }),
      "x-jbs-api-version": "v1",
    },
  });
  assert.equal(validRes.statusCode, 200);
  assert.equal(validRes.headers["X-Ecosystem-Api-Version"], "v1");
  assert.equal(validRes.headers["X-Ecosystem-Contract-Version"], "1.1");

  // Unsupported version header rejected cleanly
  const badVerRes = await h.handler({
    httpMethod: "GET",
    path: apiPath,
    headers: {
      ...h.signedServiceHeaders({ method: "GET", path: apiPath }),
      "x-jbs-api-version": "v99",
    },
  });
  assert.equal(badVerRes.statusCode, 400);
  assert.equal(JSON.parse(badVerRes.body).errorCode, "UNSUPPORTED_API_VERSION");

  // Outbound webhook & community statistics include X-JBS-API-Version: v1
  let whVersionHeader = null;
  await enqueueAndDispatchSyncEvent({
    eventType: "school.updated",
    entityType: "school",
    entityId: "sch_approved_01",
    payload: { schoolId: "sch_approved_01" },
    idempotencyKey: "idem_api_version_check_01",
    store: h.syncStore,
    fetchFn: async (_url, init) => {
      whVersionHeader = init.headers["X-JBS-API-Version"];
      return { ok: true, status: 200, text: async () => "ok" };
    },
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });
  assert.equal(whVersionHeader, "v1");

  let statsVersionHeader = null;
  await fetchBuildBudsCommunityStatistics(TEST_ENV, async (_url, init) => {
    statsVersionHeader = init.headers["X-JBS-API-Version"];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        registeredBuilders: 1,
        verifiedJaystarblissBuilders: 1,
        activeBuilders: { count: 1, windowDays: 30 },
        publishedProjects: { total: 1, publicCount: 1, privateHubCount: 0 },
        approvedShowcases: { submittedCount: 0, approvedCount: 0, publishedCount: 0 },
        schoolParticipation: { syncedApprovedSchoolsCount: 1, activeParticipatingSchoolsCount: 1, schoolLinkedBuildersCount: 1 },
        generatedAt: "2026-12-11T12:00:00.000Z",
      }),
    };
  });
  assert.equal(statsVersionHeader, "v1");
});

test("Outbound Build Buds webhook dispatcher-to-receiver contract: X-JBS-Event-Id, all 9 required headers, key rotation, and strict directional isolation", async () => {
  const h = createTestHarness();
  let captured = null;

  const dispatchResult = await enqueueAndDispatchSyncEvent({
    eventType: "school.approved",
    entityType: "school",
    entityId: "sch_contract_99",
    payload: { schoolId: "sch_contract_99", affiliationStatus: "APPROVED_ACTIVE" },
    idempotencyKey: "idem_webhook_contract_99",
    store: h.syncStore,
    fetchFn: async (_url, init) => {
      captured = { headers: init.headers, rawBody: init.body, envelope: JSON.parse(init.body) };
      return { ok: true, status: 200, text: async () => "ok" };
    },
    env: TEST_ENV,
    now: new Date(h.getNowMs()),
  });

  assert.equal(dispatchResult.record.status, "DELIVERED");
  assert.ok(captured, "Expected outbound webhook request to be dispatched");

  const requiredHeaders = [
    "X-JBS-API-Version",
    "X-JBS-Service-Id",
    "X-JBS-Key-Id",
    "X-JBS-Event",
    "X-JBS-Event-Id",
    "X-JBS-Delivery-Id",
    "X-JBS-Timestamp",
    "X-JBS-Nonce",
    "X-JBS-Signature",
  ];
  for (const name of requiredHeaders) {
    assert.ok(captured.headers[name], `Missing required webhook header: ${name}`);
  }

  assert.equal(captured.headers["X-JBS-API-Version"], "v1");
  assert.equal(captured.headers["X-JBS-Service-Id"], "jaystarbliss-studios");
  assert.equal(captured.headers["X-JBS-Key-Id"], "jbs-wh-k1");
  assert.equal(captured.headers["X-JBS-Event"], "school.approved");
  assert.equal(captured.headers["X-JBS-Event-Id"], captured.envelope.eventId);
  assert.equal(captured.headers["X-JBS-Delivery-Id"], captured.envelope.eventId);

  // Receiver verifies using X-JBS-Event-Id and dedicated webhook secret (current key slot)
  const verified = verifyWebhookSignature({
    signatureHeader: captured.headers["X-JBS-Signature"],
    timestampHeader: captured.headers["X-JBS-Timestamp"],
    nonceHeader: captured.headers["X-JBS-Nonce"],
    eventIdHeader: captured.headers["X-JBS-Event-Id"],
    serviceIdHeader: captured.headers["X-JBS-Service-Id"],
    keyIdHeader: captured.headers["X-JBS-Key-Id"],
    rawBody: captured.rawBody,
    keys: [
      { slot: "current", keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID, secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET },
      { slot: "previous", keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS, secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS },
    ],
    nowMs: h.getNowMs(),
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.keySlot, "current");

  // Previous webhook key rotation works when signed with jbs-wh-k0
  const prevSigned = signWebhookPayload({
    secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS,
    timestamp: captured.headers["X-JBS-Timestamp"],
    nonce: captured.headers["X-JBS-Nonce"],
    eventId: captured.headers["X-JBS-Event-Id"],
    serviceId: "jaystarbliss-studios",
    keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS,
    rawBody: captured.rawBody,
  });
  const verifiedPrev = verifyWebhookSignature({
    signatureHeader: prevSigned,
    timestampHeader: captured.headers["X-JBS-Timestamp"],
    nonceHeader: captured.headers["X-JBS-Nonce"],
    eventIdHeader: captured.headers["X-JBS-Event-Id"],
    serviceIdHeader: "jaystarbliss-studios",
    keyIdHeader: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS,
    rawBody: captured.rawBody,
    keys: [
      { slot: "current", keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID, secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET },
      { slot: "previous", keyId: TEST_ENV.BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS, secret: TEST_ENV.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS },
    ],
    nowMs: h.getNowMs(),
  });
  assert.equal(verifiedPrev.ok, true);
  assert.equal(verifiedPrev.keySlot, "previous");

  // Strict directional isolation: service API key MUST NOT verify webhook signatures
  const crossDir = verifyWebhookSignature({
    signatureHeader: captured.headers["X-JBS-Signature"],
    timestampHeader: captured.headers["X-JBS-Timestamp"],
    nonceHeader: captured.headers["X-JBS-Nonce"],
    eventIdHeader: captured.headers["X-JBS-Event-Id"],
    serviceIdHeader: captured.headers["X-JBS-Service-Id"],
    keyIdHeader: captured.headers["X-JBS-Key-Id"],
    rawBody: captured.rawBody,
    keys: [{ slot: "current", keyId: TEST_ENV.BUILD_BUDS_KEY_ID, secret: TEST_ENV.BUILD_BUDS_API_KEY }],
    nowMs: h.getNowMs(),
  });
  assert.equal(crossDir.ok, false);
  assert.equal(crossDir.errorCode, "WEBHOOK_KEY_ID_INVALID");
});


