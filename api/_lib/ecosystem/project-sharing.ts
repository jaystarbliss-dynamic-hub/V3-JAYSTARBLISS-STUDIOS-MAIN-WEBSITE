import crypto from "node:crypto";
import {
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_CONTRACT_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsShareDestination,
} from "./types.ts";
import {
  getBuildBudsServiceKeys,
  isSafePublicHttpsUrl,
  logEcosystemEvent,
  sanitizePlainText,
  sha256Hex,
  signServiceRequest,
} from "./security.ts";
import {
  evaluateStudentRecordPrivateHub,
  type StudentAuthorityLookupAdapter,
} from "./private-hub.ts";
import { isLinkUsableForStudent, type IdentityLinkStore } from "./identity-links.ts";

export interface StudentShareableProjectRecord {
  projectId: string;
  ownerUid: string;
  ownerStudentId: string;
  title: string;
  description: string;
  projectUrl: string;
  coverImageUrl?: string | null;
  tags?: string[];
  visibility: "public" | "private" | "school_only";
}

export interface ProjectShareRecord {
  shareId: string;
  idempotencyKey: string;
  jaystarblissStudentId: string;
  jaystarblissUid: string;
  buildBudsUid: string;
  destinationType: BuildBudsShareDestination["type"];
  destinationId: string;
  title: string;
  description: string;
  projectUrl: string;
  coverImageUrl: string | null;
  sourceProjectId: string | null;
  buildBudsPostId: string | null;
  buildBudsPostUrl: string | null;
  createdAt: string;
}

export interface ProjectShareStore {
  getByIdempotencyKey(idempotencyKey: string): Promise<ProjectShareRecord | null>;
  saveShareRecord(record: ProjectShareRecord): Promise<void>;
  findOwnedProject?(params: {
    projectId: string;
    jaystarblissUid: string;
    jaystarblissStudentId: string;
  }): Promise<StudentShareableProjectRecord | null>;
}

export class InMemoryProjectShareStore implements ProjectShareStore {
  public sharesByIdem = new Map<string, ProjectShareRecord>();
  public projects = new Map<string, StudentShareableProjectRecord>();

  async getByIdempotencyKey(idempotencyKey: string): Promise<ProjectShareRecord | null> {
    const rec = this.sharesByIdem.get(idempotencyKey);
    return rec ? { ...rec } : null;
  }

  async saveShareRecord(record: ProjectShareRecord): Promise<void> {
    this.sharesByIdem.set(record.idempotencyKey, { ...record });
  }

  async findOwnedProject(params: {
    projectId: string;
    jaystarblissUid: string;
    jaystarblissStudentId: string;
  }): Promise<StudentShareableProjectRecord | null> {
    const proj = this.projects.get(params.projectId);
    if (!proj) return null;
    return { ...proj };
  }
}

export type BuildBudsOutboundFetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string }
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

function resolveBuildBudsBaseUrl(env: NodeJS.ProcessEnv): string {
  const configured = String(env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com")
    .trim()
    .replace(/\/+$/, "");
  return configured;
}

function buildSignedOutboundHeaders(params: {
  method: "GET" | "POST";
  canonicalPath: string;
  rawBody: string;
  idempotencyKey?: string;
  env: NodeJS.ProcessEnv;
  now: Date;
}): { ok: true; headers: Record<string, string> } | { ok: false; errorCode: string; message: string } {
  const keys = getBuildBudsServiceKeys(params.env);
  if (!keys.current) {
    return {
      ok: false,
      errorCode: "INTEGRATION_CREDENTIALS_NOT_CONFIGURED",
      message: "Build Buds integration service credentials are not configured.",
    };
  }

  const timestamp = String(Math.floor(params.now.getTime() / 1000));
  const nonce = crypto.randomBytes(16).toString("hex");
  const signature = signServiceRequest({
    secret: keys.current.secret,
    method: params.method,
    path: params.canonicalPath,
    timestamp,
    nonce,
    rawBody: params.rawBody,
    serviceId: ECOSYSTEM_SOURCE_SYSTEM,
    keyId: keys.current.keyId,
  });

  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-JBS-API-Version": ECOSYSTEM_API_VERSION,
    "X-Ecosystem-Contract-Version": ECOSYSTEM_CONTRACT_VERSION,
    "X-JBS-Service-Id": ECOSYSTEM_SOURCE_SYSTEM,
    "X-JBS-Key-Id": keys.current.keyId,
    "X-JBS-Timestamp": timestamp,
    "X-JBS-Nonce": nonce,
    "X-JBS-Signature": signature,
  };
  if (params.method === "POST") {
    headers["Content-Type"] = "application/json; charset=utf-8";
  }
  if (params.idempotencyKey) {
    headers["X-Idempotency-Key"] = params.idempotencyKey;
  }

  return { ok: true, headers };
}

function defaultFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string }
): Promise<{ ok: boolean; status: number; text: () => Promise<string> }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  return fetch(url, { ...init, signal: controller.signal })
    .then((res) => ({
      ok: res.ok,
      status: res.status,
      text: () => res.text(),
    }))
    .finally(() => clearTimeout(timeout));
}

/**
 * Fetches permitted Build Buds sharing destinations (community feed, channels, groups)
 * for an authenticated, identity-linked Jaystarbliss student.
 */
export async function fetchPermittedBuildBudsShareDestinations(params: {
  firebaseUid: string;
  studentAdapter: StudentAuthorityLookupAdapter;
  identityLinkStore: IdentityLinkStore;
  fetchFn?: BuildBudsOutboundFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      data: {
        apiVersion: typeof ECOSYSTEM_API_VERSION;
        privateHubEligible: boolean;
        destinations: BuildBudsShareDestination[];
        degraded?: boolean;
      };
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();

  const student = await params.studentAdapter.findStudentByUid(params.firebaseUid);
  const evalResult = evaluateStudentRecordPrivateHub(student, { env, now });
  if (!student || !evalResult.verified || !evalResult.studentId) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: evalResult.reasonCode,
      message: "Only active verified Jaystarbliss student accounts can access Build Buds sharing.",
    };
  }

  const link = await params.identityLinkStore.getLinkByStudentId(evalResult.studentId);
  if (!link || !isLinkUsableForStudent(link) || !link.buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REQUIRED",
      message: "An approved Build Buds identity link is required before sharing projects.",
    };
  }

  const baseUrl = resolveBuildBudsBaseUrl(env);
  if (!isSafePublicHttpsUrl(baseUrl, { allowHttpLocalhost: env.NODE_ENV === "test" })) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: "BUILD_BUDS_BASE_URL_INVALID",
      message: "Build Buds integration URL is not configured securely.",
    };
  }

  const canonicalPath = "/api/v1/integrations/jaystarbliss/share-destinations";
  const signedHeaders = buildSignedOutboundHeaders({
    method: "GET",
    canonicalPath,
    rawBody: "",
    env,
    now,
  });
  if ("errorCode" in signedHeaders) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: signedHeaders.errorCode,
      message: signedHeaders.message,
    };
  }

  const targetUrl = new URL(`${baseUrl}${canonicalPath}`);
  targetUrl.searchParams.set("buildBudsUid", link.buildBudsUid);
  targetUrl.searchParams.set("jaystarblissStudentId", evalResult.studentId);

  const fetcher = params.fetchFn || defaultFetch;
  try {
    const res = await fetcher(targetUrl.toString(), {
      method: "GET",
      headers: signedHeaders.headers,
    });
    if (!res.ok) {
      return {
        ok: false,
        statusCode: 502,
        errorCode: "BUILD_BUDS_DESTINATIONS_UNAVAILABLE",
        message: `Build Buds could not load share destinations right now (HTTP ${res.status}).`,
      };
    }

    const rawText = await res.text();
    const parsed = JSON.parse(rawText || "{}");
    const rawList = Array.isArray(parsed.destinations) ? parsed.destinations : [];
    const destinations: BuildBudsShareDestination[] = [];
    for (const item of rawList.slice(0, 50)) {
      if (!item || typeof item !== "object") continue;
      const type = String(item.type || "").trim();
      if (type !== "community_feed" && type !== "channel" && type !== "group") continue;
      const id = sanitizePlainText(item.id || "", 128);
      const label = sanitizePlainText(item.label || item.name || "", 120);
      if (!id || !label) continue;
      const visibilityRaw = String(item.visibility || "public").trim().toLowerCase();
      const visibility: BuildBudsShareDestination["visibility"] =
        visibilityRaw === "private" || visibilityRaw === "restricted" ? visibilityRaw : "public";
      const requiresPrivateHub = Boolean(item.requiresPrivateHub || visibility !== "public");
      // Filter out restricted destinations the student cannot currently access
      if (requiresPrivateHub && !evalResult.privateHubEligible) continue;
      destinations.push({
        id,
        type,
        label,
        visibility,
        requiresPrivateHub,
      });
    }

    return {
      ok: true,
      data: {
        apiVersion: ECOSYSTEM_API_VERSION,
        privateHubEligible: evalResult.privateHubEligible,
        destinations,
      },
    };
  } catch (err: any) {
    logEcosystemEvent("warn", "build_buds_share_destinations_failed", {
      studentId: evalResult.studentId,
      error: err?.message || "network error",
    });
    return {
      ok: false,
      statusCode: 502,
      errorCode: "BUILD_BUDS_DESTINATIONS_UNAVAILABLE",
      message: "Unable to reach Build Buds to load sharing destinations.",
    };
  }
}

/**
 * Shares a Jaystarbliss student project/link into a permitted Build Buds feed, channel, or group.
 * Enforces:
 * - Active approved identity link
 * - Project ownership & visibility checks (private submissions cannot be shared to public feed)
 * - HTTPS-only SSRF-safe URLs & optional Open Graph / cover image preview metadata
 * - Live Private Hub authorization for restricted destinations
 * - Idempotency key deduplication
 */
export async function shareStudentProjectToBuildBuds(params: {
  firebaseUid: string;
  payload: Record<string, any>;
  idempotencyKeyHeader?: string | null;
  studentAdapter: StudentAuthorityLookupAdapter;
  identityLinkStore: IdentityLinkStore;
  shareStore: ProjectShareStore;
  fetchFn?: BuildBudsOutboundFetchFn;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      statusCode: number;
      deduplicated: boolean;
      share: ProjectShareRecord;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const body = params.payload || {};

  const student = await params.studentAdapter.findStudentByUid(params.firebaseUid);
  const evalResult = evaluateStudentRecordPrivateHub(student, { env, now });
  if (!student || !evalResult.verified || !evalResult.studentId) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: evalResult.reasonCode,
      message: "Only active verified Jaystarbliss student accounts can share projects to Build Buds.",
    };
  }

  const link = await params.identityLinkStore.getLinkByStudentId(evalResult.studentId);
  if (!link || !isLinkUsableForStudent(link) || !link.buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REQUIRED",
      message: "Your account must have an approved Build Buds identity link before sharing projects.",
    };
  }

  const destinationTypeRaw = sanitizePlainText(body.destinationType || "", 32);
  if (
    destinationTypeRaw !== "community_feed" &&
    destinationTypeRaw !== "channel" &&
    destinationTypeRaw !== "group"
  ) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SHARE_DESTINATION",
      message: "destinationType must be 'community_feed', 'channel', or 'group'.",
    };
  }
  const destinationType: BuildBudsShareDestination["type"] = destinationTypeRaw;
  const destinationId = sanitizePlainText(body.destinationId || (destinationType === "community_feed" ? "community_feed" : ""), 128);
  if (!destinationId) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SHARE_DESTINATION",
      message: "destinationId is required for the selected destination.",
    };
  }

  const requiresPrivateHub = Boolean(
    body.requiresPrivateHub === true ||
      String(body.destinationVisibility || "").toLowerCase() === "restricted" ||
      String(body.destinationVisibility || "").toLowerCase() === "private"
  );
  if (requiresPrivateHub && !evalResult.privateHubEligible) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: evalResult.reasonCode || "PRIVATE_HUB_NOT_ENTITLED",
      message: "Private Hub entitlement is required to share into this restricted Build Buds destination.",
    };
  }

  // Optional internal Jaystarbliss project ownership & privacy verification
  const sourceProjectId = sanitizePlainText(body.sourceProjectId || "", 128) || null;
  let ownedProject: StudentShareableProjectRecord | null = null;
  if (sourceProjectId && params.shareStore.findOwnedProject) {
    ownedProject = await params.shareStore.findOwnedProject({
      projectId: sourceProjectId,
      jaystarblissUid: params.firebaseUid,
      jaystarblissStudentId: evalResult.studentId,
    });
    if (!ownedProject) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: "PROJECT_NOT_FOUND",
        message: "Referenced Jaystarbliss project was not found.",
      };
    }
    if (
      ownedProject.ownerUid !== params.firebaseUid &&
      ownedProject.ownerStudentId !== evalResult.studentId
    ) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: "PROJECT_OWNERSHIP_REQUIRED",
        message: "You can only share projects that belong to your own student account.",
      };
    }
    if (ownedProject.visibility === "private" && destinationType === "community_feed") {
      return {
        ok: false,
        statusCode: 403,
        errorCode: "PRIVATE_PROJECT_PUBLIC_SHARE_FORBIDDEN",
        message: "Private submissions cannot be shared to the public Build Buds community feed.",
      };
    }
  }

  const title = sanitizePlainText(body.title || ownedProject?.title || "", 160);
  const description = sanitizePlainText(body.description || ownedProject?.description || "", 1000);
  const projectUrl = sanitizePlainText(body.projectUrl || ownedProject?.projectUrl || "", 1024);
  const coverImageUrlCandidate = sanitizePlainText(
    body.coverImageUrl || ownedProject?.coverImageUrl || "",
    1024
  );

  if (!title || title.length < 2) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SHARE_PAYLOAD",
      message: "A project title (at least 2 characters) is required.",
    };
  }

  if (!projectUrl || !isSafePublicHttpsUrl(projectUrl)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_PROJECT_URL",
      message: "projectUrl must be a valid public HTTPS URL.",
    };
  }

  let coverImageUrl: string | null = null;
  if (coverImageUrlCandidate) {
    if (!isSafePublicHttpsUrl(coverImageUrlCandidate)) {
      return {
        ok: false,
        statusCode: 400,
        errorCode: "INVALID_COVER_IMAGE_URL",
        message: "coverImageUrl must be a valid public HTTPS URL.",
      };
    }
    coverImageUrl = coverImageUrlCandidate;
  }

  const tags = Array.isArray(body.tags)
    ? body.tags
        .map((t: unknown) => sanitizePlainText(t, 32).toLowerCase())
        .filter(Boolean)
        .slice(0, 8)
    : ownedProject?.tags || [];

  const idempotencyKey =
    sanitizePlainText(params.idempotencyKeyHeader || body.idempotencyKey || "", 128) ||
    `share_${sha256Hex(`${evalResult.studentId}:${destinationType}:${destinationId}:${projectUrl}:${title}`).slice(0, 24)}`;

  const existingShare = await params.shareStore.getByIdempotencyKey(idempotencyKey);
  if (existingShare) {
    return {
      ok: true,
      statusCode: 200,
      deduplicated: true,
      share: existingShare,
    };
  }

  const baseUrl = resolveBuildBudsBaseUrl(env);
  if (!isSafePublicHttpsUrl(baseUrl, { allowHttpLocalhost: env.NODE_ENV === "test" })) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: "BUILD_BUDS_BASE_URL_INVALID",
      message: "Build Buds integration URL is not configured securely.",
    };
  }

  const canonicalPath = "/api/v1/integrations/jaystarbliss/share";
  const outboundBodyObj = {
    apiVersion: ECOSYSTEM_API_VERSION,
    sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
    idempotencyKey,
    author: {
      jaystarblissStudentId: evalResult.studentId,
      buildBudsUid: link.buildBudsUid,
      pseudonymousId: evalResult.pseudonymousId,
      displayName: evalResult.displayName || "Jaystarbliss Student",
      schoolId: evalResult.schoolId,
      schoolName: evalResult.schoolName,
      privateHubEligible: evalResult.privateHubEligible,
    },
    destination: {
      type: destinationType,
      id: destinationId,
      requiresPrivateHub,
    },
    project: {
      sourceProjectId,
      title,
      description,
      projectUrl,
      coverImageUrl,
      tags,
      previewMeta: {
        ogTitle: sanitizePlainText(body.ogTitle || title, 160),
        ogDescription: sanitizePlainText(body.ogDescription || description, 300),
        ogImage: coverImageUrl,
        sourceDomain: new URL(projectUrl).hostname.toLowerCase(),
      },
    },
    sharedAt: nowIso,
  };
  const rawBody = JSON.stringify(outboundBodyObj);

  const signedHeaders = buildSignedOutboundHeaders({
    method: "POST",
    canonicalPath,
    rawBody,
    idempotencyKey,
    env,
    now,
  });
  if ("errorCode" in signedHeaders) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: signedHeaders.errorCode,
      message: signedHeaders.message,
    };
  }

  const fetcher = params.fetchFn || defaultFetch;
  try {
    const res = await fetcher(`${baseUrl}${canonicalPath}`, {
      method: "POST",
      headers: signedHeaders.headers,
      body: rawBody,
    });
    const text = await res.text().catch(() => "");
    let parsedResp: Record<string, any> = {};
    if (text && text.trim().startsWith("{")) {
      try {
        parsedResp = JSON.parse(text);
      } catch {
        parsedResp = {};
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.status === 403 ? 403 : 502,
        errorCode: sanitizePlainText(parsedResp.errorCode || "BUILD_BUDS_SHARE_FAILED", 64),
        message:
          sanitizePlainText(parsedResp.error || parsedResp.message || "", 240) ||
          `Build Buds could not publish your share right now (HTTP ${res.status}).`,
      };
    }

    const postUrlCandidate = sanitizePlainText(parsedResp.postUrl || parsedResp.url || "", 1024);
    const buildBudsPostUrl =
      postUrlCandidate && isSafePublicHttpsUrl(postUrlCandidate, { allowHttpLocalhost: env.NODE_ENV === "test" })
        ? postUrlCandidate
        : null;

    const shareRecord: ProjectShareRecord = {
      shareId: `shr_${crypto.randomBytes(10).toString("hex")}`,
      idempotencyKey,
      jaystarblissStudentId: evalResult.studentId,
      jaystarblissUid: params.firebaseUid,
      buildBudsUid: link.buildBudsUid,
      destinationType,
      destinationId,
      title,
      description,
      projectUrl,
      coverImageUrl,
      sourceProjectId,
      buildBudsPostId: sanitizePlainText(parsedResp.postId || parsedResp.id || "", 128) || null,
      buildBudsPostUrl,
      createdAt: nowIso,
    };

    await params.shareStore.saveShareRecord(shareRecord);
    return {
      ok: true,
      statusCode: 201,
      deduplicated: false,
      share: shareRecord,
    };
  } catch (err: any) {
    logEcosystemEvent("error", "build_buds_project_share_failed", {
      studentId: evalResult.studentId,
      error: err?.message || "network error",
    });
    return {
      ok: false,
      statusCode: 502,
      errorCode: "BUILD_BUDS_SHARE_FAILED",
      message: "Unable to reach Build Buds to complete your project share.",
    };
  }
}
