import {
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_CONTRACT_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type CloudinaryUploadScope,
  type PrivateHubAuthorizationDecision,
} from "./types.ts";
import {
  getBuildBudsServiceKeys,
  getBuildBudsWebhookKeys,
  getHeader,
  isHttpsRequest,
  jsonResponse,
  logEcosystemEvent,
  sanitizePlainText,
  SlidingWindowRateLimiter,
  verifyBuildBudsServiceRequest,
  type EcosystemRequestLike,
  type EcosystemResponse,
  type NonceStore,
} from "./security.ts";
import {
  authorizePrivateHubAction,
  evaluateStudentRecordPrivateHub,
  verifyStudentIdentityForBuildBuds,
  type StudentAuthorityLookupAdapter,
} from "./private-hub.ts";
import {
  buildSsoStartHandoffUrl,
  completePortalHandoffToken,
  exchangeBuildBudsSsoCode,
  issueBuildBudsSsoCode,
  issuePortalHandoffToken,
  type PortalHandoffStore,
  type SsoCodeStore,
} from "./sso.ts";
import {
  acknowledgeIdentityLinkSync,
  isLinkUsableForStudent,
  searchOfficialStudentsForBuildBuds,
  submitBuildBudsIdentityLinkRequest,
  submitBuildBudsIdentityUnlinkRequest,
  unlinkOrRevokeIdentityLink,
  type IdentityLinkStore,
  type SuperAdminActor,
} from "./identity-links.ts";
import {
  fetchPermittedBuildBudsShareDestinations,
  shareStudentProjectToBuildBuds,
  type BuildBudsOutboundFetchFn,
  type ProjectShareStore,
} from "./project-sharing.ts";
import {
  buildSchoolsDirectoryResponse,
  enqueueAndDispatchSyncEvent,
  type RawSchoolDoc,
  type SyncEventStore,
} from "./schools-sync.ts";
import {
  ingestBuildBudsShowcaseSubmission,
  projectShowcaseSubmissionStatus,
  type ShowcaseSubmissionStore,
} from "./showcase.ts";
import {
  generateSignedCloudinaryUpload,
  getCloudinaryConfig,
  type MediaUploadOwnershipStore,
} from "./cloudinary-signing.ts";

export interface BuildBudsApiDependencies {
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  nonceStore: NonceStore;
  rateLimiter: SlidingWindowRateLimiter;
  studentAdapter: StudentAuthorityLookupAdapter;
  ssoStore: SsoCodeStore;
  identityLinkStore?: IdentityLinkStore;
  handoffStore?: PortalHandoffStore;
  shareStore?: ProjectShareStore;
  syncStore: SyncEventStore;
  showcaseStore: ShowcaseSubmissionStore;
  mediaOwnershipStore: MediaUploadOwnershipStore;
  listRawSchools: () => Promise<RawSchoolDoc[]>;
  verifyFirebaseIdToken: (token: string) => Promise<{ uid: string; email?: string | null }>;
  verifySuperAdminToken?: (token: string) => Promise<SuperAdminActor | null>;
  createFirebaseCustomToken?: (
    uid: string,
    developerClaims?: Record<string, unknown>
  ) => Promise<string>;
  outboundFetchFn?: BuildBudsOutboundFetchFn;
  recordEntitlementCheckAt?: (iso: string) => Promise<void>;
  isBackendReady: () => boolean;
}

export function extractBuildBudsSubpath(event: EcosystemRequestLike): string {
  const rawPath = String(event.path || "").trim();
  const patterns = [
    /^\/api\/v1\/integrations\/build-buds(\/.*)?$/i,
    /^\/\.netlify\/functions\/ecosystem-build-buds(\/.*)?$/i,
    /^\/ecosystem-build-buds(\/.*)?$/i,
  ];
  for (const regex of patterns) {
    const match = rawPath.match(regex);
    if (match) {
      const sub = (match[1] || "/").replace(/\/+$/, "") || "/";
      return sub;
    }
  }
  const qRoute = sanitizePlainText(event.queryStringParameters?.route || "", 120);
  if (qRoute) {
    return (qRoute.startsWith("/") ? qRoute : `/${qRoute}`).replace(/\/+$/, "") || "/";
  }
  return "/";
}

function parseJsonBody(rawBody?: string | null): { ok: true; data: Record<string, any> } | { ok: false } {
  if (!rawBody || !rawBody.trim()) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(rawBody);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ok: true, data: parsed as Record<string, any> };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export function createBuildBudsApiHandler(deps: BuildBudsApiDependencies) {
  return async (event: EcosystemRequestLike): Promise<EcosystemResponse> => {
    const env = deps.env || process.env;
    const now = deps.now ? deps.now() : new Date();
    const method = String(event.httpMethod || "GET").toUpperCase();
    const subpath = extractBuildBudsSubpath(event);
    const canonicalPath = `/api/v1/integrations/build-buds${subpath === "/" ? "" : subpath}`;

    if (method === "OPTIONS") {
      return jsonResponse(event, 204, {}, env);
    }

    if (!isHttpsRequest(event, env)) {
      return jsonResponse(
        event,
        403,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          errorCode: "HTTPS_REQUIRED",
          error: "HTTPS is required for all ecosystem integration requests.",
        },
        env
      );
    }

    const clientIp =
      getHeader(event.headers, "x-nf-client-connection-ip") ||
      getHeader(event.headers, "x-forwarded-for").split(",")[0].trim() ||
      "unknown";
    const serviceHeader = getHeader(event.headers, "x-jbs-service-id").toLowerCase() || "public";
    const maxPerMinute =
      subpath.startsWith("/sso/") || subpath === "/students/search" ? 30 : 120;
    const limitResult = deps.rateLimiter.check(
      `${serviceHeader}:${clientIp}:${subpath}`,
      maxPerMinute,
      60_000,
      now.getTime()
    );
    if (!limitResult.allowed) {
      const base = jsonResponse(
        event,
        429,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          errorCode: "RATE_LIMIT_EXCEEDED",
          error: "Too many integration requests. Please retry shortly.",
          retryAfterSeconds: limitResult.retryAfterSeconds,
        },
        env
      );
      return {
        ...base,
        headers: {
          ...base.headers,
          "Retry-After": String(limitResult.retryAfterSeconds),
        },
      };
    }

    // 1. HEALTH CHECK
    if (method === "GET" && (subpath === "/health" || subpath === "/")) {
      const serviceKeys = getBuildBudsServiceKeys(env);
      const webhookKeys = getBuildBudsWebhookKeys(env);
      const cloudinary = getCloudinaryConfig(env);
      const serviceAuthConfigured = Boolean(serviceKeys.current || serviceKeys.previous);
      return jsonResponse(
        event,
        200,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          contractVersion: ECOSYSTEM_CONTRACT_VERSION,
          sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
          status: deps.isBackendReady() ? "OK" : "DEGRADED",
          checkedAt: now.toISOString(),
          capabilities: {
            serviceAuthConfigured,
            keyIdConfigured: Boolean(serviceKeys.current?.keyId),
            webhookSigningConfigured: Boolean(webhookKeys.current || webhookKeys.previous),
            outboundWebhookConfigured: Boolean(env.BUILD_BUDS_WEBHOOK_URL && webhookKeys.current),
            cloudinarySigningConfigured: Boolean(
              cloudinary.cloudName && cloudinary.apiKey && cloudinary.apiSecret
            ),
            ssoConfigured: serviceAuthConfigured,
            identityLinkingConfigured: Boolean(deps.identityLinkStore),
            reciprocalPortalHandoffConfigured: Boolean(
              deps.handoffStore && deps.createFirebaseCustomToken
            ),
            projectSharingConfigured: Boolean(deps.shareStore && serviceAuthConfigured),
          },
        },
        env
      );
    }

    // 2A. BUILD BUDS-INITIATED SSO START (OAuth-style query params redirect_uri, state, nonce)
    if (method === "GET" && subpath === "/sso/start") {
      const q = event.queryStringParameters || {};
      const handoff = buildSsoStartHandoffUrl({
        redirectUri: q.redirect_uri || q.redirectUri,
        state: q.state,
        nonce: q.nonce,
        env,
      });

      if ("errorCode" in handoff) {
        return jsonResponse(
          event,
          handoff.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: handoff.errorCode,
            error: handoff.message,
          },
          env
        );
      }

      return {
        statusCode: 302,
        headers: {
          Location: handoff.location,
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Content-Type-Options": "nosniff",
          "X-Ecosystem-Api-Version": ECOSYSTEM_API_VERSION,
          "X-Ecosystem-Contract-Version": ECOSYSTEM_CONTRACT_VERSION,
        },
        body: "",
      };
    }

    // 2B. RECIPROCAL SSO COMPLETION (Browser on /sso/build-buds/return exchanges single-use token -> Custom Token)
    if (method === "POST" && subpath === "/sso/portal-handoff/complete") {
      if (!deps.handoffStore || !deps.identityLinkStore || !deps.createFirebaseCustomToken) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "PORTAL_HANDOFF_UNAVAILABLE",
            error: "Build Buds to Jaystarbliss Portal SSO handoff is not configured.",
          },
          env
        );
      }

      const parsed = parseJsonBody(event.body);
      if (!parsed.ok) {
        return jsonResponse(
          event,
          400,
          { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_JSON", error: "Malformed JSON request body." },
          env
        );
      }

      const completed = await completePortalHandoffToken({
        token: parsed.data.token,
        identityLinkStore: deps.identityLinkStore,
        studentAdapter: deps.studentAdapter,
        handoffStore: deps.handoffStore,
        createFirebaseCustomToken: deps.createFirebaseCustomToken,
        env,
        now,
      });

      if ("errorCode" in completed) {
        logEcosystemEvent("warn", "portal_handoff_complete_rejected", {
          errorCode: completed.errorCode,
        });
        return jsonResponse(
          event,
          completed.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: completed.errorCode,
            error: completed.message,
          },
          env
        );
      }

      logEcosystemEvent("info", "portal_handoff_completed", {
        jaystarblissStudentId: completed.data.jaystarblissStudentId,
        destinationPath: completed.data.destinationPath,
      });
      return jsonResponse(event, 200, completed.data as unknown as Record<string, unknown>, env);
    }

    // 2C. STUDENT-AUTHENTICATED ENDPOINTS (Firebase ID Token Bearer)
    const isStudentBearerRoute =
      (method === "POST" && subpath === "/sso/authorize") ||
      (method === "POST" && subpath === "/sso/logout") ||
      (method === "GET" && subpath === "/student/link-status") ||
      (method === "GET" && subpath === "/student/share-destinations") ||
      (method === "POST" && subpath === "/student/share");

    if (isStudentBearerRoute) {
      const authHeader = getHeader(event.headers, "authorization");
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      if (!idToken) {
        return jsonResponse(
          event,
          401,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "STUDENT_AUTH_REQUIRED",
            error: "An active Jaystarbliss Studios student session is required.",
          },
          env
        );
      }

      let decoded: { uid: string; email?: string | null };
      try {
        decoded = await deps.verifyFirebaseIdToken(idToken);
      } catch {
        return jsonResponse(
          event,
          401,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "INVALID_SESSION_TOKEN",
            error: "Your Jaystarbliss session has expired. Please sign in again.",
          },
          env
        );
      }

      // 2C-1. POST /sso/authorize
      if (method === "POST" && subpath === "/sso/authorize") {
        const parsed = parseJsonBody(event.body);
        if (!parsed.ok) {
          return jsonResponse(
            event,
            400,
            { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_JSON", error: "Malformed JSON request body." },
            env
          );
        }

        const issued = await issueBuildBudsSsoCode({
          firebaseUid: decoded.uid,
          redirectUri: parsed.data.redirectUri || parsed.data.redirect_uri,
          state: parsed.data.state,
          nonce: parsed.data.nonce,
          studentAdapter: deps.studentAdapter,
          ssoStore: deps.ssoStore,
          identityLinkStore: deps.identityLinkStore,
          env,
          now,
        });

        if ("errorCode" in issued) {
          logEcosystemEvent("warn", "sso_authorize_denied", {
            uid: decoded.uid,
            errorCode: issued.errorCode,
          });
          return jsonResponse(
            event,
            issued.statusCode,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: issued.errorCode,
              error: issued.message,
            },
            env
          );
        }

        logEcosystemEvent("info", "sso_code_issued", {
          uid: decoded.uid,
          expiresAt: issued.data.expiresAt,
        });
        return jsonResponse(event, 200, issued.data as unknown as Record<string, unknown>, env);
      }

      // 2C-2. POST /sso/logout
      if (method === "POST" && subpath === "/sso/logout") {
        const student = await deps.studentAdapter.findStudentByUid(decoded.uid);
        if (student) {
          const link = deps.identityLinkStore
            ? await deps.identityLinkStore.getLinkByStudentId(student.canonicalStudentId)
            : null;
          await enqueueAndDispatchSyncEvent({
            eventType: "student.session.logout",
            entityType: "student",
            entityId: student.canonicalStudentId,
            payload: {
              jaystarblissStudentId: student.canonicalStudentId,
              jaystarblissUid: decoded.uid,
              buildBudsUid: link?.buildBudsUid || null,
              loggedOutAt: now.toISOString(),
            },
            store: deps.syncStore,
            env,
            now,
          });
        }

        return jsonResponse(
          event,
          200,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            signedOut: true,
            processedAt: now.toISOString(),
          },
          env
        );
      }

      // 2C-3. GET /student/link-status
      if (method === "GET" && subpath === "/student/link-status") {
        const student = await deps.studentAdapter.findStudentByUid(decoded.uid);
        const evaluated = evaluateStudentRecordPrivateHub(student, { env, now });
        if (!student || !evaluated.verified || !evaluated.studentId) {
          return jsonResponse(
            event,
            200,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              verifiedStudent: false,
              linked: false,
              identityStatus: "NOT_LINKED",
              privateHubEligible: false,
              entitlementStatus: evaluated.entitlementStatus,
              reasonCode: evaluated.reasonCode,
              buildBudsBaseUrl: String(
                env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com"
              ).replace(/\/+$/, ""),
            },
            env
          );
        }

        const link = deps.identityLinkStore
          ? await deps.identityLinkStore.getLinkByStudentId(evaluated.studentId)
          : deps.ssoStore.getIdentityLinkByStudentId
          ? await deps.ssoStore.getIdentityLinkByStudentId(evaluated.studentId)
          : null;

        let latestRequestStatus: string | null = null;
        let reviewNote: string | null = null;
        if (deps.identityLinkStore) {
          const allReqs = await deps.identityLinkStore.listRequests("all", 50);
          const studentReq = allReqs.find((r) => r.jaystarblissStudentId === evaluated.studentId);
          if (studentReq) {
            latestRequestStatus = studentReq.status;
            reviewNote = studentReq.reviewNote;
          }
        }

        const linked = Boolean(link && isLinkUsableForStudent(link));
        const identityStatus = linked
          ? link!.linkStatus || "ACTIVE"
          : link && (link.revokedAt || link.linkStatus === "REVOKED" || link.verificationStatus === "REVOKED")
          ? "REVOKED"
          : latestRequestStatus || "NOT_LINKED";

        return jsonResponse(
          event,
          200,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            verifiedStudent: true,
            jaystarblissStudentId: evaluated.studentId,
            linked,
            identityStatus,
            syncStatus: link?.syncStatus || null,
            buildBudsLinked: linked,
            privateHubEligible: evaluated.privateHubEligible,
            entitlementStatus: evaluated.entitlementStatus,
            reasonCode: evaluated.reasonCode,
            reviewNote,
            lastSsoAt: link?.lastSsoAt || null,
            buildBudsBaseUrl: String(
              env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com"
            ).replace(/\/+$/, ""),
          },
          env
        );
      }

      // 2C-4. GET /student/share-destinations
      if (method === "GET" && subpath === "/student/share-destinations") {
        if (!deps.identityLinkStore) {
          return jsonResponse(
            event,
            503,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: "SHARING_UNAVAILABLE",
              error: "Build Buds identity-link store is not configured.",
            },
            env
          );
        }

        const result = await fetchPermittedBuildBudsShareDestinations({
          firebaseUid: decoded.uid,
          studentAdapter: deps.studentAdapter,
          identityLinkStore: deps.identityLinkStore,
          fetchFn: deps.outboundFetchFn,
          env,
          now,
        });

        if ("errorCode" in result) {
          return jsonResponse(
            event,
            result.statusCode,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: result.errorCode,
              error: result.message,
            },
            env
          );
        }

        return jsonResponse(event, 200, result.data as unknown as Record<string, unknown>, env);
      }

      // 2C-5. POST /student/share
      if (method === "POST" && subpath === "/student/share") {
        if (!deps.identityLinkStore || !deps.shareStore) {
          return jsonResponse(
            event,
            503,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: "SHARING_UNAVAILABLE",
              error: "Build Buds project sharing is not configured.",
            },
            env
          );
        }

        const parsed = parseJsonBody(event.body);
        if (!parsed.ok) {
          return jsonResponse(
            event,
            400,
            { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_JSON", error: "Malformed JSON request body." },
            env
          );
        }

        const result = await shareStudentProjectToBuildBuds({
          firebaseUid: decoded.uid,
          payload: parsed.data,
          idempotencyKeyHeader: getHeader(event.headers, "x-idempotency-key"),
          studentAdapter: deps.studentAdapter,
          identityLinkStore: deps.identityLinkStore,
          shareStore: deps.shareStore,
          fetchFn: deps.outboundFetchFn,
          env,
          now,
        });

        if ("errorCode" in result) {
          return jsonResponse(
            event,
            result.statusCode,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: result.errorCode,
              error: result.message,
            },
            env
          );
        }

        return jsonResponse(
          event,
          result.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            deduplicated: result.deduplicated,
            share: result.share,
          },
          env
        );
      }
    }

    // 2D. SUPER-ADMIN DIRECT UNLINK ENDPOINT (`POST /identity-link-requests/:requestId/unlink`)
    // Strictly requires Jaystarbliss Super Admin bearer auth — Build Buds admins can NEVER unlink unilaterally.
    const unlinkMatch = subpath.match(/^\/identity-link-requests\/([^/]+)\/unlink$/);
    if (method === "POST" && unlinkMatch) {
      const authHeader = getHeader(event.headers, "authorization");
      const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      if (!token || !deps.verifySuperAdminToken || !deps.identityLinkStore) {
        return jsonResponse(
          event,
          403,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "SUPER_ADMIN_REQUIRED",
            error: "Only Jaystarbliss Super Admins can unlink or revoke an approved Build Buds identity mapping.",
          },
          env
        );
      }

      const actor = await deps.verifySuperAdminToken(token).catch(() => null);
      if (!actor || !actor.isSuperAdmin) {
        return jsonResponse(
          event,
          403,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "SUPER_ADMIN_REQUIRED",
            error: "Only Jaystarbliss Super Admins can unlink or revoke an approved Build Buds identity mapping.",
          },
          env
        );
      }

      let requestId = "";
      try {
        requestId = sanitizePlainText(decodeURIComponent(unlinkMatch[1]), 128);
      } catch {
        return jsonResponse(
          event,
          400,
          { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_REQUEST_ID", error: "Invalid requestId." },
          env
        );
      }

      const parsed = parseJsonBody(event.body);
      if (!parsed.ok) {
        return jsonResponse(
          event,
          400,
          { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_JSON", error: "Malformed JSON request body." },
          env
        );
      }

      const unlinked = await unlinkOrRevokeIdentityLink({
        requestId,
        jaystarblissStudentId: parsed.data.jaystarblissStudentId || parsed.data.studentId,
        reason: parsed.data.reason,
        actor,
        identityStore: deps.identityLinkStore,
        syncStore: deps.syncStore,
        env,
        now,
      });

      if ("errorCode" in unlinked) {
        return jsonResponse(
          event,
          unlinked.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: unlinked.errorCode,
            error: unlinked.message,
          },
          env
        );
      }

      return jsonResponse(
        event,
        200,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          revoked: true,
          syncStatus: unlinked.syncStatus,
          link: unlinked.link,
          request: unlinked.request,
        },
        env
      );
    }

    // Server-to-server Build Buds canonical HMAC-SHA256 authentication required below
    const serviceAuth = await verifyBuildBudsServiceRequest({
      event,
      canonicalPath,
      nonceStore: deps.nonceStore,
      env,
      nowMs: now.getTime(),
    });

    if (!serviceAuth.ok) {
      logEcosystemEvent("warn", "service_auth_rejected", {
        path: canonicalPath,
        errorCode: serviceAuth.errorCode,
      });
      return jsonResponse(
        event,
        serviceAuth.statusCode || 401,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          errorCode: serviceAuth.errorCode || "UNAUTHORIZED_SERVICE",
          error: serviceAuth.errorMessage || "Unauthorized ecosystem integration request.",
        },
        env
      );
    }

    // 4. GET /schools
    if (method === "GET" && subpath === "/schools") {
      const q = event.queryStringParameters || {};
      const limit = q.limit ? Number(q.limit) : 50;
      const cursor = q.cursor ? sanitizePlainText(q.cursor, 128) : null;
      const updatedSince = q.updatedSince ? sanitizePlainText(q.updatedSince, 64) : null;
      const includeInactive = String(q.includeInactive || "").toLowerCase() === "true";

      const rawSchools = await deps.listRawSchools();
      const payload = buildSchoolsDirectoryResponse({
        rawSchools,
        limit,
        cursor,
        updatedSince,
        includeInactive,
        now,
      });

      return jsonResponse(event, 200, payload as unknown as Record<string, unknown>, env);
    }

    // 5. GET /showcase-submissions/:submissionId (Minimal showcase review/publication status)
    const showcaseStatusMatch = subpath.match(/^\/showcase-submissions\/([^/]+)$/);
    if (method === "GET" && showcaseStatusMatch) {
      let decodedId = "";
      try {
        decodedId = sanitizePlainText(decodeURIComponent(showcaseStatusMatch[1]), 128);
      } catch {
        return jsonResponse(
          event,
          400,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "INVALID_SUBMISSION_ID",
            error: "Invalid showcase submission identifier.",
          },
          env
        );
      }

      if (!decodedId) {
        return jsonResponse(
          event,
          400,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "INVALID_SUBMISSION_ID",
            error: "Showcase submission identifier is required.",
          },
          env
        );
      }

      const submission = await deps.showcaseStore.getById(decodedId);
      if (!submission) {
        return jsonResponse(
          event,
          404,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "SUBMISSION_NOT_FOUND",
            error: "Showcase submission was not found.",
          },
          env
        );
      }

      const statusPayload = projectShowcaseSubmissionStatus(submission, env);
      return jsonResponse(event, 200, statusPayload as unknown as Record<string, unknown>, env);
    }

    const parsedBody = parseJsonBody(event.body);
    if (!parsedBody.ok) {
      return jsonResponse(
        event,
        400,
        { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_JSON", error: "Malformed JSON request body." },
        env
      );
    }
    const body = parsedBody.data;

    // 5B. POST /students/search (Protected official student search for Build Buds admin identity linking)
    if (method === "POST" && subpath === "/students/search") {
      if (!deps.identityLinkStore) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "IDENTITY_LINKING_UNAVAILABLE",
            error: "Identity-linking service store is not configured.",
          },
          env
        );
      }

      const result = await searchOfficialStudentsForBuildBuds({
        query: body.query,
        searchType: body.searchType,
        schoolId: body.schoolId,
        limit: body.limit,
        requestedByAdminId: body.requestedByAdminId || body.requestedBy?.adminId,
        requestedByAdminName: body.requestedByAdminName || body.requestedBy?.adminName,
        studentAdapter: deps.studentAdapter,
        identityStore: deps.identityLinkStore,
        now,
      });

      if ("errorCode" in result) {
        return jsonResponse(
          event,
          result.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: result.errorCode,
            error: result.message,
          },
          env
        );
      }

      return jsonResponse(event, 200, result.data as unknown as Record<string, unknown>, env);
    }

    // 5C. POST /identity-link-requests (Submit a Build Buds identity-link request for Super Admin approval)
    if (method === "POST" && subpath === "/identity-link-requests") {
      if (!deps.identityLinkStore) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "IDENTITY_LINKING_UNAVAILABLE",
            error: "Identity-linking service store is not configured.",
          },
          env
        );
      }

      const result = await submitBuildBudsIdentityLinkRequest({
        payload: body,
        studentAdapter: deps.studentAdapter,
        identityStore: deps.identityLinkStore,
        env,
        now,
      });

      if ("errorCode" in result) {
        return jsonResponse(
          event,
          result.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: result.errorCode,
            error: result.message,
          },
          env
        );
      }

      return jsonResponse(
        event,
        result.statusCode,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          deduplicated: result.deduplicated,
          request: {
            requestId: result.request.requestId,
            buildBudsUid: result.request.buildBudsUid,
            jaystarblissStudentId: result.request.jaystarblissStudentId,
            status: result.request.status,
            syncStatus: result.request.syncStatus,
            requestedAt: result.request.requestedAt,
          },
        },
        env
      );
    }

    // 5C-2. POST /identity-link-revoke-requests (Build Buds admin requests JBS Super Admin approval)
    if (method === "POST" && subpath === "/identity-link-revoke-requests") {
      if (!deps.identityLinkStore) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "IDENTITY_LINKING_UNAVAILABLE",
            error: "Identity-linking service store is not configured.",
          },
          env
        );
      }

      const result = await submitBuildBudsIdentityUnlinkRequest({
        payload: body,
        identityStore: deps.identityLinkStore,
        now,
      });
      if ("errorCode" in result) {
        return jsonResponse(
          event,
          result.statusCode,
          { apiVersion: ECOSYSTEM_API_VERSION, errorCode: result.errorCode, error: result.message },
          env
        );
      }
      return jsonResponse(
        event,
        result.statusCode,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          deduplicated: result.deduplicated,
          request: {
            requestId: result.request.requestId,
            buildBudsUid: result.request.buildBudsUid,
            jaystarblissStudentId: result.request.jaystarblissStudentId,
            status: result.request.status,
            syncStatus: result.request.syncStatus,
            requestedAt: result.request.requestedAt,
          },
        },
        env
      );
    }

    // 5D. POST /identity-link-requests/:requestId/ack (Build Buds confirms applying approval/revocation)
    const ackMatch = subpath.match(/^\/identity-link-requests\/([^/]+)\/ack$/);
    if (method === "POST" && ackMatch) {
      if (!deps.identityLinkStore) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "IDENTITY_LINKING_UNAVAILABLE",
            error: "Identity-linking service store is not configured.",
          },
          env
        );
      }

      let requestId = "";
      try {
        requestId = sanitizePlainText(decodeURIComponent(ackMatch[1]), 128);
      } catch {
        return jsonResponse(
          event,
          400,
          { apiVersion: ECOSYSTEM_API_VERSION, errorCode: "INVALID_REQUEST_ID", error: "Invalid requestId." },
          env
        );
      }

      const acked = await acknowledgeIdentityLinkSync({
        requestId,
        buildBudsUid: body.buildBudsUid,
        jaystarblissStudentId: body.jaystarblissStudentId,
        acknowledged: body.acknowledged !== false,
        syncError: body.syncError || body.error,
        identityStore: deps.identityLinkStore,
        now,
      });

      if ("errorCode" in acked) {
        return jsonResponse(
          event,
          acked.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: acked.errorCode,
            error: acked.message,
          },
          env
        );
      }

      return jsonResponse(
        event,
        200,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          acknowledged: true,
          requestId: acked.request.requestId,
          status: acked.request.status,
          syncStatus: acked.request.syncStatus,
          buildBudsAcknowledgedAt: acked.request.buildBudsAcknowledgedAt,
        },
        env
      );
    }

    // 5E. POST /sso/portal-handoff (Reciprocal SSO: Build Buds -> Jaystarbliss Portal)
    if (method === "POST" && subpath === "/sso/portal-handoff") {
      if (!deps.handoffStore || !deps.identityLinkStore) {
        return jsonResponse(
          event,
          503,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "PORTAL_HANDOFF_UNAVAILABLE",
            error: "Build Buds to Jaystarbliss Portal SSO handoff is not configured.",
          },
          env
        );
      }

      const handoff = await issuePortalHandoffToken({
        buildBudsUid: body.buildBudsUid,
        destinationPath: body.destinationPath || body.destination,
        identityLinkStore: deps.identityLinkStore,
        studentAdapter: deps.studentAdapter,
        handoffStore: deps.handoffStore,
        env,
        now,
      });

      if ("errorCode" in handoff) {
        logEcosystemEvent("warn", "portal_handoff_issue_denied", {
          errorCode: handoff.errorCode,
        });
        return jsonResponse(
          event,
          handoff.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: handoff.errorCode,
            error: handoff.message,
          },
          env
        );
      }

      return jsonResponse(event, 200, handoff.data as unknown as Record<string, unknown>, env);
    }

    // 6. POST /students/verify
    if (method === "POST" && subpath === "/students/verify") {
      const decision = await verifyStudentIdentityForBuildBuds({
        jaystarblissStudentId: body.jaystarblissStudentId || body.studentId,
        jaystarblissUid: body.jaystarblissUid || body.uid,
        fullName: body.fullName,
        adapter: deps.studentAdapter,
        env,
        now,
      });

      const statusCode =
        decision.reasonCode === "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED" ? 400 : 200;
      return jsonResponse(event, statusCode, decision as unknown as Record<string, unknown>, env);
    }

    // 7. POST /students/authorize-post
    if (method === "POST" && subpath === "/students/authorize-post") {
      const rawAction = String(body.action || "CREATE_POST").toUpperCase();
      const action: PrivateHubAuthorizationDecision["action"] =
        rawAction === "PUBLISH_PROJECT" ||
        rawAction === "UPLOAD_MEDIA" ||
        rawAction === "GENERAL_PUBLISH"
          ? rawAction
          : "CREATE_POST";

      const decision = await authorizePrivateHubAction({
        jaystarblissStudentId: body.jaystarblissStudentId || body.studentId,
        jaystarblissUid: body.jaystarblissUid || body.uid,
        buildBudsUid: body.buildBudsUid,
        fullName: body.fullName,
        action,
        adapter: deps.studentAdapter,
        identityLinkStore: deps.identityLinkStore,
        requireApprovedIdentityLink: Boolean(body.buildBudsUid || body.requireApprovedIdentityLink),
        env,
        now,
      });

      if (deps.recordEntitlementCheckAt) {
        await deps.recordEntitlementCheckAt(now.toISOString()).catch(() => undefined);
      }

      const statusCode =
        decision.reasonCode === "IDENTIFIER_REQUIRED_NAME_ONLY_DENIED" ? 400 : 200;
      return jsonResponse(event, statusCode, decision as unknown as Record<string, unknown>, env);
    }

    // 8. POST /sso/exchange
    if (method === "POST" && subpath === "/sso/exchange") {
      const exchanged = await exchangeBuildBudsSsoCode({
        code: body.code,
        redirectUri: body.redirectUri || body.redirect_uri,
        state: body.state,
        nonce: body.nonce,
        buildBudsUid: body.buildBudsUid,
        serviceId: serviceAuth.serviceId || "build-buds",
        studentAdapter: deps.studentAdapter,
        ssoStore: deps.ssoStore,
        identityLinkStore: deps.identityLinkStore,
        nonceStore: deps.nonceStore,
        env,
        now,
      });

      if ("errorCode" in exchanged) {
        logEcosystemEvent("warn", "sso_exchange_rejected", {
          errorCode: exchanged.errorCode,
        });
        return jsonResponse(
          event,
          exchanged.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: exchanged.errorCode,
            error: exchanged.message,
          },
          env
        );
      }

      logEcosystemEvent("info", "sso_code_exchanged", {
        studentId: exchanged.data.student.jaystarblissStudentId,
        privateHubEligible: exchanged.data.student.privateHubEligible,
      });
      return jsonResponse(event, 200, exchanged.data as unknown as Record<string, unknown>, env);
    }

    // 9. POST /showcase-submissions
    if (method === "POST" && subpath === "/showcase-submissions") {
      const idemHeader = getHeader(event.headers, "x-idempotency-key");
      const result = await ingestBuildBudsShowcaseSubmission({
        payload: body,
        idempotencyKeyHeader: idemHeader || body.idempotencyKey,
        store: deps.showcaseStore,
        mediaOwnershipStore: deps.mediaOwnershipStore,
        env,
        now,
      });

      if ("errorCode" in result) {
        return jsonResponse(
          event,
          result.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: result.errorCode,
            error: result.message,
          },
          env
        );
      }

      logEcosystemEvent("info", "showcase_submission_received", {
        submissionId: result.submission.id,
        sourceProjectId: result.submission.sourceProjectId,
        status: result.submission.status,
        deduplicated: result.deduplicated,
      });

      return jsonResponse(
        event,
        result.statusCode,
        {
          apiVersion: ECOSYSTEM_API_VERSION,
          deduplicated: result.deduplicated,
          submission: {
            id: result.submission.id,
            sourceProjectId: result.submission.sourceProjectId,
            status: result.submission.status,
            submittedAt: result.submission.submittedAt,
          },
        },
        env
      );
    }

    // 10. POST /media/sign
    if (method === "POST" && subpath === "/media/sign") {
      const scope = sanitizePlainText(body.scope || "", 64) as CloudinaryUploadScope;
      if (scope !== "build_buds_student_project" && scope !== "build_buds_profile_media") {
        return jsonResponse(
          event,
          403,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: "UPLOAD_SCOPE_FORBIDDEN",
            error: "Build Buds may only request signed uploads for Build Buds student or profile media scopes.",
          },
          env
        );
      }

      // Student project uploads ALWAYS enforce live fail-closed Private Hub entitlement authorization
      if (scope === "build_buds_student_project") {
        const authz = await authorizePrivateHubAction({
          jaystarblissStudentId: body.jaystarblissStudentId || body.studentId || body.ownerId,
          jaystarblissUid: body.jaystarblissUid,
          buildBudsUid: body.buildBudsUid,
          action: "UPLOAD_MEDIA",
          adapter: deps.studentAdapter,
          identityLinkStore: deps.identityLinkStore,
          requireApprovedIdentityLink: Boolean(body.buildBudsUid),
          env,
          now,
        });
        if (!authz.authorized) {
          return jsonResponse(
            event,
            403,
            {
              apiVersion: ECOSYSTEM_API_VERSION,
              errorCode: authz.reasonCode,
              error: "Student is not currently authorized for Private Hub project media uploads.",
              authorization: authz,
            },
            env
          );
        }
      }

      const signed = await generateSignedCloudinaryUpload({
        request: {
          scope,
          resourceType: body.resourceType === "video" ? "video" : "image",
          mimeType: String(body.mimeType || ""),
          fileSizeBytes: Number(body.fileSizeBytes || 0),
          ownerId: sanitizePlainText(body.ownerId || body.jaystarblissStudentId || "", 128),
          projectId: body.projectId ? sanitizePlainText(body.projectId, 128) : null,
          originalFilename: body.originalFilename ? sanitizePlainText(body.originalFilename, 160) : null,
        },
        requestedBySystem: "build-buds",
        requestedByActorId: sanitizePlainText(body.ownerId || body.jaystarblissStudentId || "build-buds", 128),
        ownershipStore: deps.mediaOwnershipStore,
        env,
        now,
      });

      if ("errorCode" in signed) {
        return jsonResponse(
          event,
          signed.statusCode,
          {
            apiVersion: ECOSYSTEM_API_VERSION,
            errorCode: signed.errorCode,
            error: signed.message,
          },
          env
        );
      }

      return jsonResponse(event, 200, signed.data as unknown as Record<string, unknown>, env);
    }

    return jsonResponse(
      event,
      404,
      {
        apiVersion: ECOSYSTEM_API_VERSION,
        errorCode: "ENDPOINT_NOT_FOUND",
        error: `Integration endpoint '${method} ${canonicalPath}' was not found.`,
      },
      env
    );
  };
}
