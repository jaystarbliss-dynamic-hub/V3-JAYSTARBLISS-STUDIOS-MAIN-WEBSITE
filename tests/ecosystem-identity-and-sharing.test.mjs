import test from "node:test";
import assert from "node:assert/strict";

import {
  InMemoryNonceStore,
  SlidingWindowRateLimiter,
  signServiceRequest,
} from "../api/_lib/ecosystem/security.ts";
import {
  InMemorySsoCodeStore,
  InMemoryPortalHandoffStore,
} from "../api/_lib/ecosystem/sso.ts";
import {
  InMemorySyncEventStore,
  enqueueAndDispatchSyncEvent,
} from "../api/_lib/ecosystem/schools-sync.ts";
import {
  InMemoryIdentityLinkStore,
  maskEmailAddress,
  reviewBuildBudsIdentityLinkRequest,
  unlinkOrRevokeIdentityLink,
  retryIdentityLinkSync,
} from "../api/_lib/ecosystem/identity-links.ts";
import { InMemoryProjectShareStore } from "../api/_lib/ecosystem/project-sharing.ts";
import { InMemoryShowcaseSubmissionStore } from "../api/_lib/ecosystem/showcase.ts";
import { InMemoryMediaUploadOwnershipStore } from "../api/_lib/ecosystem/cloudinary-signing.ts";
import { createBuildBudsApiHandler } from "../api/_lib/ecosystem/build-buds-router.ts";

const TEST_ENV = {
  NODE_ENV: "test",
  CONTEXT: "production",
  PUBLIC_APP_URL: "https://jaystarblissstudios.com",
  BUILD_BUDS_BASE_URL: "https://buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_SSO_CALLBACK_URL: "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback",
  BUILD_BUDS_ALLOWED_REDIRECT_HOSTS: "buildbuds.jaystarblissstudios.com",
  BUILD_BUDS_WEBHOOK_URL: "https://buildbuds.jaystarblissstudios.com/api/v1/integrations/jaystarbliss/webhooks",
  BUILD_BUDS_KEY_ID: "jbs-bb-k1",
  BUILD_BUDS_API_KEY: "jbs_bb_current_key_test_9876543210",
  BUILD_BUDS_WEBHOOK_KEY_ID: "jbs-wh-k1",
  BUILD_BUDS_WEBHOOK_SECRET: "whsec_current_test_abcdef1234567890",
  ECOSYSTEM_PSEUDONYM_SALT: "test-salt-jbs-2026",
};

function makeStudent(overrides = {}) {
  return {
    canonicalStudentId: "stu_001",
    firebaseUid: "uid_001",
    role: "student",
    displayName: "Zainab Musa",
    fullName: "Zainab Musa",
    email: "zainab.musa@school.edu.ng",
    schoolId: "sch_01",
    schoolName: "Heritage STEM Academy",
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
    hasActiveEnrolment: true,
    isLocked: false,
    hasActiveRestriction: false,
    basicHistoricalOnlyMode: false,
    isVerifiedOfficialStudent: true,
    sourceCollection: "students",
    ...overrides,
  };
}

function createHarness(options = {}) {
  const students = new Map([
    ["stu_001", makeStudent()],
    [
      "stu_002",
      makeStudent({
        canonicalStudentId: "stu_002",
        firebaseUid: "uid_002",
        displayName: "Zainab Musa",
        fullName: "Zainab Musa",
        email: "zainab.other@school.edu.ng",
        schoolId: "sch_02",
        schoolName: "Summit College",
        privateHubAccess: true,
        privateHubStatus: "ACTIVE",
      }),
    ],
    [
      "stu_003",
      makeStudent({
        canonicalStudentId: "stu_003",
        firebaseUid: "uid_003",
        displayName: "Kemi Balogun",
        fullName: "Kemi Balogun",
        email: "kemi@individual.ng",
        schoolId: null,
        schoolName: null,
        schoolAffiliationActive: false,
        privateHubAccess: true,
        privateHubStatus: "ACTIVE",
        sourceCollection: "individualStudents",
      }),
    ],
  ]);

  const nonceStore = new InMemoryNonceStore();
  const rateLimiter = new SlidingWindowRateLimiter();
  const ssoStore = new InMemorySsoCodeStore();
  const identityLinkStore = new InMemoryIdentityLinkStore();
  const handoffStore = new InMemoryPortalHandoffStore();
  const shareStore = new InMemoryProjectShareStore();
  const syncStore = new InMemorySyncEventStore();
  const showcaseStore = new InMemoryShowcaseSubmissionStore();
  const mediaOwnershipStore = new InMemoryMediaUploadOwnershipStore();
  let currentTimeMs = Date.parse("2026-12-16T10:00:00.000Z");

  const studentAdapter = {
    async findStudentByCanonicalId(studentId) {
      return students.get(studentId) || null;
    },
    async findStudentByUid(uid) {
      for (const s of students.values()) {
        if (s.firebaseUid === uid) return s;
      }
      return null;
    },
    async searchStudents({ query, schoolId, limit }) {
      const q = String(query || "").toLowerCase();
      const out = [];
      for (const s of students.values()) {
        if (schoolId && s.schoolId !== schoolId) continue;
        if (
          s.canonicalStudentId.toLowerCase().includes(q) ||
          (s.displayName || "").toLowerCase().includes(q) ||
          (s.email || "").toLowerCase().includes(q)
        ) {
          out.push(s);
        }
      }
      return out.slice(0, limit);
    },
  };

  let outboundFetchFn = options.outboundFetchFn || (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ acknowledged: true }),
  }));

  const handler = createBuildBudsApiHandler({
    env: TEST_ENV,
    now: () => new Date(currentTimeMs),
    nonceStore,
    rateLimiter,
    studentAdapter,
    ssoStore,
    identityLinkStore,
    handoffStore,
    shareStore,
    syncStore,
    showcaseStore,
    mediaOwnershipStore,
    outboundFetchFn: (...args) => outboundFetchFn(...args),
    createFirebaseCustomToken: async (uid, claims) =>
      `custom_tok_${uid}_${claims?.jaystarblissStudentId || "none"}`,
    verifyFirebaseIdToken: async (token) => {
      if (token === "tok_stu_001") return { uid: "uid_001", email: "zainab.musa@school.edu.ng" };
      if (token === "tok_stu_002") return { uid: "uid_002", email: "zainab.other@school.edu.ng" };
      if (token === "tok_stu_003") return { uid: "uid_003", email: "kemi@individual.ng" };
      throw new Error("Invalid token");
    },
    verifySuperAdminToken: async (token) => {
      if (token === "tok_super_admin") {
        return {
          uid: "sa_01",
          email: "johnrufai242@gmail.com",
          name: "John Rufai",
          role: "super_admin",
          isSuperAdmin: true,
        };
      }
      if (token === "tok_ordinary_admin") {
        return {
          uid: "adm_02",
          email: "ops@jaystarbliss.com",
          name: "Ops Admin",
          role: "admin",
          isSuperAdmin: false,
        };
      }
      return null;
    },
    listRawSchools: async () => [],
    isBackendReady: () => true,
  });

  function signHeaders({ method, path, rawBody = "", nonce }) {
    const timestamp = String(Math.floor(currentTimeMs / 1000));
    const reqNonce = nonce || `nonce_${Math.random().toString(36).slice(2)}_${currentTimeMs}`;
    const signature = signServiceRequest({
      secret: TEST_ENV.BUILD_BUDS_API_KEY,
      method,
      path,
      timestamp,
      nonce: reqNonce,
      rawBody,
      serviceId: "build-buds",
      keyId: TEST_ENV.BUILD_BUDS_KEY_ID,
    });
    return {
      "x-forwarded-proto": "https",
      origin: "https://buildbuds.jaystarblissstudios.com",
      "x-jbs-service-id": "build-buds",
      "x-jbs-key-id": TEST_ENV.BUILD_BUDS_KEY_ID,
      "x-jbs-timestamp": timestamp,
      "x-jbs-nonce": reqNonce,
      "x-jbs-signature": signature,
    };
  }

  return {
    handler,
    students,
    studentAdapter,
    identityLinkStore,
    handoffStore,
    shareStore,
    syncStore,
    signHeaders,
    setOutboundFetch: (fn) => {
      outboundFetchFn = fn;
    },
    advanceMs: (delta) => {
      currentTimeMs += delta;
    },
    getNow: () => new Date(currentTimeMs),
  };
}

// =============================================================================
// 14.1 Official Student Search (HMAC, Replay, Rate Limit, Minimization, Ambiguity)
// =============================================================================
test("14.1 Official student search enforces HMAC, replay protection, minimal masked fields, and ambiguity warning", async () => {
  const h = createHarness();
  const apiPath = "/api/v1/integrations/build-buds/students/search";

  // Masking helper check (masks both local part and domain root)
  assert.equal(maskEmailAddress("zainab.musa@school.edu.ng"), "za***@sc***.edu.ng");

  // Missing HMAC rejected
  const noAuth = await h.handler({
    httpMethod: "POST",
    path: apiPath,
    headers: { "x-forwarded-proto": "https" },
    body: JSON.stringify({ query: "Zainab" }),
  });
  assert.equal(noAuth.statusCode, 401);

  // Valid search returns minimal fields + masked email + ambiguous match warning
  const rawBody = JSON.stringify({ query: "Zainab" });
  const headers = h.signHeaders({ method: "POST", path: apiPath, rawBody, nonce: "search_nonce_001" });
  const res = await h.handler({ httpMethod: "POST", path: apiPath, headers, body: rawBody });
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.results.length, 2);
  assert.equal(data.ambiguousMatchWarning, true);
  assert.equal(data.results[0].maskedEmail, "za***@sc***.edu.ng");
  assert.equal("email" in data.results[0], false, "Raw email must never be returned");
  assert.equal("password" in data.results[0], false);

  // Replayed nonce rejected (409)
  const replay = await h.handler({ httpMethod: "POST", path: apiPath, headers, body: rawBody });
  assert.equal(replay.statusCode, 409);

  // Rate limit triggers after 30 searches/min
  let rateLimited = false;
  for (let i = 0; i < 32; i += 1) {
    const rb = JSON.stringify({ query: "Kemi" });
    const r = await h.handler({
      httpMethod: "POST",
      path: apiPath,
      headers: h.signHeaders({ method: "POST", path: apiPath, rawBody: rb }),
      body: rb,
    });
    if (r.statusCode === 429) {
      rateLimited = true;
      break;
    }
  }
  assert.equal(rateLimited, true, "Expected search endpoint rate limiter to enforce 30/min ceiling");
});

// =============================================================================
// 14.2 Identity-Link Approval Workflow, Strict Super Admin RBAC, 1-to-1 Uniqueness,
//      Durable Sync Lifecycle, Retry Recovery, Audit Logs & Super Admin Notifications
// =============================================================================
test("14.2 Identity-link two-sided approval workflow, Super Admin RBAC, 1-to-1 uniqueness, sync lifecycle & retry", async () => {
  const h = createHarness();
  const reqPath = "/api/v1/integrations/build-buds/identity-link-requests";

  const payload = {
    requestId: "bb_req_idem_001",
    buildBudsUid: "bb_uid_zainab_1",
    buildBudsDisplayName: "Zainab M.",
    buildBudsEmail: "zainab@buildbuds.example",
    jaystarblissStudentId: "stu_001",
    requestedByBuildBudsAdmin: {
      adminId: "bb_admin_1",
      adminName: "Build Buds Moderator",
    },
    verificationEvidence: {
      matchMethod: "school_id_card",
      summary: "Verified school ID card during club onboarding",
      submittedIndicators: ["school_id_card"],
    },
  };
  const rawBody = JSON.stringify(payload);

  // 1. Submit request -> PENDING_JAYSTARBLISS_APPROVAL + Super Admin notification created
  const sub1 = await h.handler({
    httpMethod: "POST",
    path: reqPath,
    headers: h.signHeaders({ method: "POST", path: reqPath, rawBody }),
    body: rawBody,
  });
  assert.equal(sub1.statusCode, 201);
  const sub1Json = JSON.parse(sub1.body);
  const requestId = sub1Json.request.requestId;
  assert.equal(sub1Json.request.status, "PENDING_JAYSTARBLISS_APPROVAL");
  assert.equal(h.identityLinkStore.superAdminNotifications.length, 1);

  // 2. Duplicate submission with same idempotencyKey deduplicates safely
  const sub2 = await h.handler({
    httpMethod: "POST",
    path: reqPath,
    headers: h.signHeaders({ method: "POST", path: reqPath, rawBody }),
    body: rawBody,
  });
  assert.equal(sub2.statusCode, 200);
  assert.equal(JSON.parse(sub2.body).deduplicated, true);

  // 3. Ordinary admin, tutor, or Build Buds admin CANNOT approve (strict Super Admin required)
  const nonSuperApprove = await reviewBuildBudsIdentityLinkRequest({
    requestId,
    decision: "approve",
    actor: {
      adminUid: "adm_02",
      adminName: "Ops Admin",
      adminEmail: "ops@jaystarbliss.com",
      role: "admin",
      isSuperAdmin: false,
    },
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in nonSuperApprove, true);
  assert.equal(nonSuperApprove.statusCode, 403);
  assert.equal(nonSuperApprove.errorCode, "SUPER_ADMIN_REQUIRED");

  // 4. Reject / Request More Verification requires a clear note
  const missingNoteRes = await reviewBuildBudsIdentityLinkRequest({
    requestId,
    decision: "request_more_verification",
    reviewNote: "",
    actor: {
      adminUid: "sa_01",
      adminName: "John Rufai",
      adminEmail: "johnrufai242@gmail.com",
      role: "super_admin",
      isSuperAdmin: true,
    },
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in missingNoteRes, true);
  assert.equal(missingNoteRes.errorCode, "REVIEW_NOTE_REQUIRED");

  // 5. Super Admin approves when Build Buds webhook fails first -> SYNC_FAILED (canonical link created, Private Hub NOT elevated)
  const approveFail = await reviewBuildBudsIdentityLinkRequest({
    requestId,
    decision: "approve",
    reviewNote: "Matched official enrolment roster",
    actor: {
      adminUid: "sa_01",
      adminName: "John Rufai",
      adminEmail: "johnrufai242@gmail.com",
      role: "super_admin",
      isSuperAdmin: true,
    },
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({ ok: false, status: 503, text: async () => "Build Buds unavailable" }),
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in approveFail, false);
  assert.equal(approveFail.request.status, "SYNC_FAILED");
  assert.equal(approveFail.link.privateHubEligible, false, "Approving identity link MUST NOT grant Private Hub access");
  const approvalEvent = Array.from(h.syncStore.events.values()).find(
    (event) => event.eventType === "identity_link.approved"
  );
  assert.ok(approvalEvent, "Approval must emit the canonical identity_link.approved event");
  assert.equal(approvalEvent.payload.linkStatus, "APPROVED_SYNC_PENDING");
  assert.equal(approvalEvent.payload.identityStatus, "identity_verified");
  assert.equal(approvalEvent.payload.privateHubAccess, false);

  // 6. Retry sync succeeds (HTTP 200 without explicit ack -> APPROVED_SYNC_PENDING; then explicit /ack -> ACTIVE)
  const retryPending = await retryIdentityLinkSync({
    requestId,
    actor: {
      adminUid: "sa_01",
      adminName: "John Rufai",
      adminEmail: "johnrufai242@gmail.com",
      role: "super_admin",
      isSuperAdmin: true,
    },
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ received: true }) }),
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in retryPending, false);
  assert.equal(retryPending.request.status, "APPROVED_SYNC_PENDING");

  // Build Buds acknowledges via signed POST /identity-link-requests/:requestId/ack -> transitions to ACTIVE
  const ackPath = `/api/v1/integrations/build-buds/identity-link-requests/${requestId}/ack`;
  const ackBody = JSON.stringify({
    buildBudsUid: "bb_uid_zainab_1",
    jaystarblissStudentId: "stu_001",
    status: "ACKNOWLEDGED",
  });
  const ackRes = await h.handler({
    httpMethod: "POST",
    path: ackPath,
    headers: h.signHeaders({ method: "POST", path: ackPath, rawBody: ackBody }),
    body: ackBody,
  });
  assert.equal(ackRes.statusCode, 200);
  const ackJson = JSON.parse(ackRes.body);
  assert.equal(ackJson.acknowledged, true);
  assert.equal(ackJson.status, "ACTIVE");
  assert.equal(ackJson.syncStatus, "SYNCHRONIZED");
  const activeLink = await h.identityLinkStore.getLinkByStudentId("stu_001");
  assert.equal(activeLink?.linkStatus, "ACTIVE");

  // 7. 1-to-1 Uniqueness: linking ANOTHER Build Buds UID to stu_001 fails (409)
  const dupStudentBody = JSON.stringify({
    ...payload,
    idempotencyKey: "bb_req_idem_conflict_student",
    buildBudsUid: "bb_uid_hijacker_999",
  });
  const dupStudentRes = await h.handler({
    httpMethod: "POST",
    path: reqPath,
    headers: h.signHeaders({ method: "POST", path: reqPath, rawBody: dupStudentBody }),
    body: dupStudentBody,
  });
  assert.equal(dupStudentRes.statusCode, 409);
  assert.equal(JSON.parse(dupStudentRes.body).errorCode, "STUDENT_ALREADY_LINKED");

  // 8. 1-to-1 Uniqueness: linking SAME buildBudsUid to ANOTHER student stu_002 fails (409)
  const dupBbUidBody = JSON.stringify({
    ...payload,
    idempotencyKey: "bb_req_idem_conflict_bbuid",
    jaystarblissStudentId: "stu_002",
  });
  const dupBbUidRes = await h.handler({
    httpMethod: "POST",
    path: reqPath,
    headers: h.signHeaders({ method: "POST", path: reqPath, rawBody: dupBbUidBody }),
    body: dupBbUidBody,
  });
  assert.equal(dupBbUidRes.statusCode, 409);
  assert.equal(JSON.parse(dupBbUidRes.body).errorCode, "BUILD_BUDS_ACCOUNT_ALREADY_LINKED");

  // 9. Audit logs recorded every lifecycle step
  const logs = await h.identityLinkStore.listAuditLogs(50);
  const actions = logs.map((l) => l.action);
  assert.ok(actions.includes("IDENTITY_LINK_REQUEST_SUBMITTED"));
  assert.ok(actions.includes("IDENTITY_LINK_APPROVED"));
  assert.ok(actions.includes("IDENTITY_LINK_SYNC_RETRIED"));
  assert.ok(actions.includes("IDENTITY_LINK_SYNC_ACKNOWLEDGED"));

  // 10. Build Buds admins can request unlink, but only Jaystarbliss Super Admin can approve it.
  const unlinkPath = "/api/v1/integrations/build-buds/identity-link-revoke-requests";
  const unlinkPayload = {
    requestId: "bb_unlink_req_001",
    idempotencyKey: "bb_unlink_req_001",
    buildBudsUid: "bb_uid_zainab_1",
    jaystarblissStudentId: "stu_001",
    reason: "Guardian requested account unlink.",
    requestedByBuildBudsAdmin: {
      adminId: "bb_admin_1",
      adminName: "Build Buds Moderator",
      adminEmail: "moderator@buildbuds.example",
    },
  };
  const unlinkBody = JSON.stringify(unlinkPayload);
  const unlinkSubmission = await h.handler({
    httpMethod: "POST",
    path: unlinkPath,
    headers: h.signHeaders({ method: "POST", path: unlinkPath, rawBody: unlinkBody }),
    body: unlinkBody,
  });
  assert.equal(unlinkSubmission.statusCode, 201);
  assert.equal(JSON.parse(unlinkSubmission.body).request.status, "PENDING_JAYSTARBLISS_APPROVAL");

  const unlinkApproval = await reviewBuildBudsIdentityLinkRequest({
    requestId: "bb_unlink_req_001",
    decision: "approve",
    reviewNote: "Unlink approved after identity verification.",
    actor: {
      adminUid: "sa_01",
      adminName: "John Rufai",
      adminEmail: "johnrufai242@gmail.com",
      role: "super_admin",
      isSuperAdmin: true,
    },
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ received: true, acknowledged: true }),
    }),
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in unlinkApproval, false);
  assert.equal(unlinkApproval.request.status, "REVOKED");
  assert.equal(unlinkApproval.link?.linkStatus, "REVOKED");
  assert.ok(Array.from(h.syncStore.events.values()).some(
    (event) => event.eventType === "identity_link.revoked"
  ));
});

test("14.2b Super Admin rejection and additional-verification decisions dispatch Build Buds updates", async () => {
  const h = createHarness();
  const reqPath = "/api/v1/integrations/build-buds/identity-link-requests";

  async function submit(requestId, studentId, buildBudsUid) {
    const payload = {
      requestId,
      idempotencyKey: requestId,
      buildBudsUid,
      buildBudsDisplayName: "Build Buds Student",
      jaystarblissStudentId: studentId,
      requestedByBuildBudsAdmin: {
        adminId: "bb_admin_01",
        adminName: "Build Buds Moderator",
        adminEmail: "moderator@buildbuds.example",
      },
      verificationEvidence: {
        matchMethod: "admin_verified_search",
        summary: "Matched the official student directory.",
        submittedIndicators: ["official_student_directory_match"],
      },
    };
    const rawBody = JSON.stringify(payload);
    const result = await h.handler({
      httpMethod: "POST",
      path: reqPath,
      headers: h.signHeaders({ method: "POST", path: reqPath, rawBody }),
      body: rawBody,
    });
    assert.equal(result.statusCode, 201);
  }

  const actor = {
    adminUid: "sa_01",
    adminName: "John Rufai",
    adminEmail: "johnrufai242@gmail.com",
    role: "super_admin",
    isSuperAdmin: true,
  };
  const ackFetch = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ received: true, acknowledged: true }),
  });

  await submit("bb_req_rejected_01", "stu_001", "bb_rejected_uid");
  const rejected = await reviewBuildBudsIdentityLinkRequest({
    requestId: "bb_req_rejected_01",
    decision: "reject",
    reviewNote: "The submitted student details did not match the official record.",
    actor,
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: ackFetch,
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in rejected, false);
  assert.equal(rejected.request.status, "REJECTED");

  await submit("bb_req_verify_01", "stu_002", "bb_verification_uid");
  const verification = await reviewBuildBudsIdentityLinkRequest({
    requestId: "bb_req_verify_01",
    decision: "request_more_verification",
    reviewNote: "Please provide a clearer proof of enrolment.",
    actor,
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: ackFetch,
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in verification, false);
  assert.equal(verification.request.status, "ADDITIONAL_VERIFICATION_REQUESTED");

  const events = Array.from(h.syncStore.events.values());
  assert.ok(events.some((event) =>
    event.eventType === "identity_link.rejected" &&
    event.payload.requestId === "bb_req_rejected_01"
  ));
  assert.ok(events.some((event) =>
    event.eventType === "identity_link.verification_requested" &&
    event.payload.requestId === "bb_req_verify_01"
  ));
});

// =============================================================================
// 14.3 Private Hub Entitlement Separation & 14.4 Bidirectional SSO
// =============================================================================
test("14.3 & 14.4 Private Hub separation + Bidirectional SSO (Jaystarbliss -> Build Buds & Reciprocal Portal Handoff)", async () => {
  const h = createHarness();
  const superAdmin = {
    adminUid: "sa_01",
    adminName: "John Rufai",
    adminEmail: "johnrufai242@gmail.com",
    role: "super_admin",
    isSuperAdmin: true,
  };

  // Link stu_001 (school-affiliated ONLY, NO Private Hub grant) to bb_uid_001
  const linkReq1Body = JSON.stringify({
    requestId: "idem_link_stu001",
    buildBudsUid: "bb_uid_001",
    buildBudsDisplayName: "Zainab",
    jaystarblissStudentId: "stu_001",
    requestedByBuildBudsAdmin: { adminId: "bb_adm", adminName: "BB Admin" },
  });
  const submit1 = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/identity-link-requests",
    headers: h.signHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/identity-link-requests",
      rawBody: linkReq1Body,
    }),
    body: linkReq1Body,
  });
  const req1Id = JSON.parse(submit1.body).request.requestId;
  await reviewBuildBudsIdentityLinkRequest({
    requestId: req1Id,
    decision: "approve",
    actor: superAdmin,
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ acknowledged: true }) }),
    env: TEST_ENV,
    now: h.getNow(),
  });

  // 14.3: Approved identity link + school affiliation ONLY -> authorize-post MUST STILL DENY Private Hub
  const authPostPath = "/api/v1/integrations/build-buds/students/authorize-post";
  const postBody = JSON.stringify({
    jaystarblissStudentId: "stu_001",
    buildBudsUid: "bb_uid_001",
    action: "CREATE_POST",
  });
  const postRes = await h.handler({
    httpMethod: "POST",
    path: authPostPath,
    headers: h.signHeaders({ method: "POST", path: authPostPath, rawBody: postBody }),
    body: postBody,
  });
  const postJson = JSON.parse(postRes.body);
  assert.equal(postJson.authorized, false);
  assert.equal(postJson.identityStatus, "ACTIVE");
  assert.equal(postJson.privateHubAccess, false);
  assert.equal(postJson.explicitPrivateHubGrant, false);
  assert.equal(postJson.schoolAffiliationOnly, true);
  assert.equal(postJson.reasonCode, "PRIVATE_HUB_NOT_ENTITLED");

  // 14.3: Mismatched buildBudsUid rejected with IDENTITY_LINK_UID_MISMATCH
  const mismatchBody = JSON.stringify({
    jaystarblissStudentId: "stu_001",
    buildBudsUid: "bb_uid_wrong",
    action: "CREATE_POST",
  });
  const mismatchRes = await h.handler({
    httpMethod: "POST",
    path: authPostPath,
    headers: h.signHeaders({ method: "POST", path: authPostPath, rawBody: mismatchBody }),
    body: mismatchBody,
  });
  assert.equal(JSON.parse(mismatchRes.body).authorized, false);
  assert.equal(JSON.parse(mismatchRes.body).reasonCode, "IDENTITY_LINK_UID_MISMATCH");

  // 14.4A: Jaystarbliss -> Build Buds SSO rejects mismatched buildBudsUid on exchange
  const redirectUri = "https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback";
  const authRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/authorize",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: JSON.stringify({ redirectUri, state: "st_1", nonce: "nn_1" }),
  });
  assert.equal(authRes.statusCode, 200);
  const { code } = JSON.parse(authRes.body);

  const badExBody = JSON.stringify({
    code,
    redirectUri,
    state: "st_1",
    nonce: "nn_1",
    buildBudsUid: "bb_uid_impostor",
  });
  const badExRes = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/sso/exchange",
    headers: h.signHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/sso/exchange",
      rawBody: badExBody,
    }),
    body: badExBody,
  });
  assert.equal(badExRes.statusCode, 403);
  assert.equal(JSON.parse(badExRes.body).errorCode, "IDENTITY_LINK_UID_MISMATCH");

  // 14.4B: Reciprocal SSO (Build Buds -> Jaystarbliss Portal)
  const handoffPath = "/api/v1/integrations/build-buds/sso/portal-handoff";
  const handoffBody = JSON.stringify({
    buildBudsUid: "bb_uid_001",
    destinationPath: "/portal/student/courses",
  });
  const handoffRes = await h.handler({
    httpMethod: "POST",
    path: handoffPath,
    headers: h.signHeaders({ method: "POST", path: handoffPath, rawBody: handoffBody }),
    body: handoffBody,
  });
  assert.equal(handoffRes.statusCode, 200);
  const handoffJson = JSON.parse(handoffRes.body);
  const handoffUrl = new URL(handoffJson.handoffUrl);
  assert.equal(handoffUrl.pathname, "/sso/build-buds/return");
  const rawToken = handoffUrl.searchParams.get("token");
  assert.ok(rawToken && rawToken.length >= 20);

  // Completing the handoff exchanges token atomically for customToken
  const completePath = "/api/v1/integrations/build-buds/sso/portal-handoff/complete";
  const comp1 = await h.handler({
    httpMethod: "POST",
    path: completePath,
    headers: { "x-forwarded-proto": "https" },
    body: JSON.stringify({ token: rawToken }),
  });
  assert.equal(comp1.statusCode, 200);
  const comp1Json = JSON.parse(comp1.body);
  assert.equal(comp1Json.customToken, "custom_tok_uid_001_stu_001");
  assert.equal(comp1Json.destinationPath, "/portal/student/courses");

  // Replaying same handoff token fails (409 HANDOFF_TOKEN_ALREADY_USED)
  const comp2 = await h.handler({
    httpMethod: "POST",
    path: completePath,
    headers: { "x-forwarded-proto": "https" },
    body: JSON.stringify({ token: rawToken }),
  });
  assert.equal(comp2.statusCode, 409);
  assert.equal(JSON.parse(comp2.body).errorCode, "HANDOFF_TOKEN_ALREADY_USED");

  // Unlinking immediately revokes access fail-closed EVEN IF Build Buds webhook fails
  const unlinkRes = await unlinkOrRevokeIdentityLink({
    jaystarblissStudentId: "stu_001",
    reason: "Guardian requested unlink",
    actor: superAdmin,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({ ok: false, status: 500, text: async () => "down" }),
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal("errorCode" in unlinkRes, false);
  assert.equal(unlinkRes.link.linkStatus, "REVOKED");

  // Subsequent reciprocal handoff fails immediately
  const handoffAfterRevoke = await h.handler({
    httpMethod: "POST",
    path: handoffPath,
    headers: h.signHeaders({ method: "POST", path: handoffPath, rawBody: handoffBody }),
    body: handoffBody,
  });
  assert.equal(handoffAfterRevoke.statusCode, 403);
  assert.equal(JSON.parse(handoffAfterRevoke.body).errorCode, "IDENTITY_LINK_REVOKED");
});

// =============================================================================
// 14.5 Webhook Explicit { acknowledged: false } Fail-Closed & Exponential Backoff
// =============================================================================
test("14.5 Webhook dispatcher fails closed on 2xx { acknowledged: false } and schedules exponential nextRetryAt", async () => {
  const h = createHarness();
  const res = await enqueueAndDispatchSyncEvent({
    eventType: "student.identity_link_approved",
    entityType: "identity_link",
    entityId: "req_ack_false_01",
    payload: { requestId: "req_ack_false_01" },
    idempotencyKey: "idem_ack_false_01",
    store: h.syncStore,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ acknowledged: false, error: "Temporary DB lock" }),
    }),
    env: TEST_ENV,
    now: h.getNow(),
  });
  assert.equal(res.record.status, "FAILED");
  assert.equal(res.record.acknowledgedAt, null);
  assert.ok(res.record.nextRetryAt, "Failed webhook must record nextRetryAt backoff timestamp");
  assert.ok(res.record.deliveryId, "Webhook must record deliveryId");
});

test("14.5b Webhook dispatcher uses the canonical Build Buds receiver when no URL override is configured", async () => {
  const h = createHarness();
  let deliveredUrl = "";
  const env = { ...TEST_ENV, BUILD_BUDS_WEBHOOK_URL: "" };
  const result = await enqueueAndDispatchSyncEvent({
    eventType: "identity_link.approved",
    entityType: "identity_link",
    entityId: "req_default_webhook_url_01",
    payload: { requestId: "req_default_webhook_url_01" },
    idempotencyKey: "idem_default_webhook_url_01",
    store: h.syncStore,
    fetchFn: async (url) => {
      deliveredUrl = url;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ received: true, acknowledged: true }),
      };
    },
    env,
    now: h.getNow(),
  });
  assert.equal(
    deliveredUrl,
    "https://buildbuds.jaystarblissstudios.com/api/v1/integrations/jaystarbliss/webhooks"
  );
  assert.equal(result.record.status, "DELIVERED");
  assert.ok(result.record.acknowledgedAt);
});

// =============================================================================
// 14.6 Cross-Platform Student Project Sharing (Jaystarbliss -> Build Buds)
// =============================================================================
test("14.6 Cross-platform student project sharing enforces identity link, ownership, privacy, HTTPS, Private Hub, and idempotency", async () => {
  const h = createHarness();
  const superAdmin = {
    adminUid: "sa_01",
    adminName: "John Rufai",
    adminEmail: "johnrufai242@gmail.com",
    role: "super_admin",
    isSuperAdmin: true,
  };

  // Seed owned & third-party projects in shareStore
  h.shareStore.projects.set("proj_public_stu1", {
    projectId: "proj_public_stu1",
    ownerUid: "uid_001",
    ownerStudentId: "stu_001",
    title: "Solar Rover",
    description: "Interactive robotics simulator",
    projectUrl: "https://jaystarblissstudios.com/coding-lab/projects/solar-rover",
    visibility: "public",
  });
  h.shareStore.projects.set("proj_private_stu1", {
    projectId: "proj_private_stu1",
    ownerUid: "uid_001",
    ownerStudentId: "stu_001",
    title: "Private Exam Draft",
    description: "Unfinished internal assignment",
    projectUrl: "https://jaystarblissstudios.com/coding-lab/projects/private-draft",
    visibility: "private",
  });
  h.shareStore.projects.set("proj_other_student", {
    projectId: "proj_other_student",
    ownerUid: "uid_002",
    ownerStudentId: "stu_002",
    title: "Another Student Project",
    description: "Belongs to stu_002",
    projectUrl: "https://jaystarblissstudios.com/coding-lab/projects/other",
    visibility: "public",
  });

  // 1. Unlinked student cannot fetch destinations or share
  const unlinkedDest = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/student/share-destinations",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
  });
  assert.equal(unlinkedDest.statusCode, 403);
  assert.equal(JSON.parse(unlinkedDest.body).errorCode, "IDENTITY_LINK_REQUIRED");

  // Approve link for stu_001 (NOT Private Hub entitled)
  const shareLinkBody = JSON.stringify({
    requestId: "idem_share_link_01",
    buildBudsUid: "bb_uid_share_01",
    buildBudsDisplayName: "Zainab",
    jaystarblissStudentId: "stu_001",
    requestedByBuildBudsAdmin: { adminId: "bb_adm", adminName: "BB Admin" },
  });
  const submit = await h.handler({
    httpMethod: "POST",
    path: "/api/v1/integrations/build-buds/identity-link-requests",
    headers: h.signHeaders({
      method: "POST",
      path: "/api/v1/integrations/build-buds/identity-link-requests",
      rawBody: shareLinkBody,
    }),
    body: shareLinkBody,
  });
  await reviewBuildBudsIdentityLinkRequest({
    requestId: JSON.parse(submit.body).request.requestId,
    decision: "approve",
    actor: superAdmin,
    studentAdapter: h.studentAdapter,
    identityStore: h.identityLinkStore,
    syncStore: h.syncStore,
    fetchFn: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ acknowledged: true }) }),
    env: TEST_ENV,
    now: h.getNow(),
  });

  // 2. Fetch destinations filters out restricted Private Hub destinations for non-entitled student
  h.setOutboundFetch(async (url) => {
    if (url.includes("/share-destinations")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            destinations: [
              { id: "community_feed", type: "community_feed", label: "Public Feed", visibility: "public", requiresPrivateHub: false },
              { id: "hub_robotics", type: "channel", label: "Private Robotics Hub", visibility: "restricted", requiresPrivateHub: true },
            ],
          }),
      };
    }
    return {
      ok: true,
      status: 201,
      text: async () =>
        JSON.stringify({
          postId: "bb_post_777",
          postUrl: "https://buildbuds.jaystarblissstudios.com/posts/bb_post_777",
        }),
    };
  });

  const destRes = await h.handler({
    httpMethod: "GET",
    path: "/api/v1/integrations/build-buds/student/share-destinations",
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
  });
  assert.equal(destRes.statusCode, 200);
  const destJson = JSON.parse(destRes.body);
  assert.equal(destJson.destinations.length, 1);
  assert.equal(destJson.destinations[0].id, "community_feed");

  const sharePath = "/api/v1/integrations/build-buds/student/share";

  // 3. Attempting to share into restricted Private Hub channel fails closed (403)
  const privDestShare = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: JSON.stringify({
      destinationType: "channel",
      destinationId: "hub_robotics",
      requiresPrivateHub: true,
      title: "Solar Rover",
      projectUrl: "https://jaystarblissstudios.com/projects/solar",
    }),
  });
  assert.equal(privDestShare.statusCode, 403);
  assert.equal(JSON.parse(privDestShare.body).errorCode, "PRIVATE_HUB_NOT_ENTITLED");

  // 4. Private project cannot be shared to public community feed (403)
  const privateProjShare = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: JSON.stringify({
      destinationType: "community_feed",
      destinationId: "community_feed",
      sourceProjectId: "proj_private_stu1",
    }),
  });
  assert.equal(privateProjShare.statusCode, 403);
  assert.equal(JSON.parse(privateProjShare.body).errorCode, "PRIVATE_PROJECT_PUBLIC_SHARE_FORBIDDEN");

  // 5. Sharing another student's project fails (403 PROJECT_OWNERSHIP_REQUIRED)
  const otherProjShare = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: JSON.stringify({
      destinationType: "community_feed",
      destinationId: "community_feed",
      sourceProjectId: "proj_other_student",
    }),
  });
  assert.equal(otherProjShare.statusCode, 403);
  assert.equal(JSON.parse(otherProjShare.body).errorCode, "PROJECT_OWNERSHIP_REQUIRED");

  // 6. Non-HTTPS / SSRF URL fails (400 INVALID_PROJECT_URL)
  const ssrfShare = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: JSON.stringify({
      destinationType: "community_feed",
      destinationId: "community_feed",
      title: "Bad URL",
      projectUrl: "http://169.254.169.254/latest/meta-data",
    }),
  });
  assert.equal(ssrfShare.statusCode, 400);
  assert.equal(JSON.parse(ssrfShare.body).errorCode, "INVALID_PROJECT_URL");

  // 7. Valid share succeeds + returns Build Buds post URL + deduplicates via idempotency key
  let outboundCalls = 0;
  h.setOutboundFetch(async (_url, init) => {
    outboundCalls += 1;
    assert.ok(init.headers["X-JBS-Signature"].startsWith("v1="));
    const parsedOut = JSON.parse(init.body);
    assert.equal(parsedOut.project.previewMeta.sourceDomain, "jaystarblissstudios.com");
    return {
      ok: true,
      status: 201,
      text: async () =>
        JSON.stringify({
          postId: "bb_post_777",
          postUrl: "https://buildbuds.jaystarblissstudios.com/posts/bb_post_777",
        }),
    };
  });

  const validShareBody = JSON.stringify({
    idempotencyKey: "idem_student_share_999",
    destinationType: "community_feed",
    destinationId: "community_feed",
    sourceProjectId: "proj_public_stu1",
    coverImageUrl: "https://res.cloudinary.com/jaystarbliss/image/upload/v1/demo.png",
    tags: ["robotics", "coding"],
  });
  const okShare1 = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: validShareBody,
  });
  assert.equal(okShare1.statusCode, 201);
  assert.equal(JSON.parse(okShare1.body).share.buildBudsPostUrl, "https://buildbuds.jaystarblissstudios.com/posts/bb_post_777");
  assert.equal(outboundCalls, 1);

  const okShare2 = await h.handler({
    httpMethod: "POST",
    path: sharePath,
    headers: { "x-forwarded-proto": "https", authorization: "Bearer tok_stu_001" },
    body: validShareBody,
  });
  assert.equal(okShare2.statusCode, 200);
  assert.equal(JSON.parse(okShare2.body).deduplicated, true);
  assert.equal(outboundCalls, 1, "Idempotent share must not double-post to Build Buds");
});
