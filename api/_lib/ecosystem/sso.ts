import crypto from "node:crypto";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type EcosystemIdentityLinkRecord,
  type SsoAuthorizationCodeRecord,
  type SsoAuthorizeResponse,
  type SsoExchangeResponse,
} from "./types.ts";
import {
  computePseudonymousStudentId,
  isProductionRuntime,
  isSafePublicHttpsUrl,
  sanitizePlainText,
  sha256Hex,
} from "./security.ts";
import {
  evaluateStudentRecordPrivateHub,
  type StudentAuthorityLookupAdapter,
} from "./private-hub.ts";

export const SSO_CODE_TTL_SECONDS = 60;

export interface SsoCodeStore {
  saveCode(record: SsoAuthorizationCodeRecord): Promise<void>;
  consumeCodeAtomically(params: {
    codeHash: string;
    consumedByService: string;
    nowIso: string;
  }): Promise<
    | { status: "CONSUMED"; record: SsoAuthorizationCodeRecord }
    | { status: "NOT_FOUND" }
    | { status: "ALREADY_USED" }
    | { status: "EXPIRED" }
  >;
  upsertIdentityLink(link: EcosystemIdentityLinkRecord): Promise<void>;
}

export class InMemorySsoCodeStore implements SsoCodeStore {
  public codes = new Map<string, SsoAuthorizationCodeRecord>();
  public links = new Map<string, EcosystemIdentityLinkRecord>();

  async saveCode(record: SsoAuthorizationCodeRecord): Promise<void> {
    this.codes.set(record.codeHash, { ...record });
  }

  async consumeCodeAtomically(params: {
    codeHash: string;
    consumedByService: string;
    nowIso: string;
  }) {
    const existing = this.codes.get(params.codeHash);
    if (!existing) return { status: "NOT_FOUND" as const };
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
    this.codes.set(params.codeHash, updated);
    return { status: "CONSUMED" as const, record: updated };
  }

  async upsertIdentityLink(link: EcosystemIdentityLinkRecord): Promise<void> {
    const prev = this.links.get(link.jaystarblissStudentId);
    this.links.set(link.jaystarblissStudentId, {
      ...prev,
      ...link,
      linkedAt: prev?.linkedAt || link.linkedAt,
    });
  }
}

export function getAllowedBuildBudsRedirectHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const hosts = new Set<string>(["buildbuds.jaystarblissstudios.com"]);
  const configuredBase = String(env.BUILD_BUDS_BASE_URL || "").trim();
  if (configuredBase) {
    try {
      hosts.add(new URL(configuredBase).hostname.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }
  const extraRedirects = String(env.BUILD_BUDS_ALLOWED_REDIRECT_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of extraRedirects) hosts.add(h);
  if (!isProductionRuntime(env)) {
    hosts.add("localhost");
    hosts.add("127.0.0.1");
  }
  return Array.from(hosts);
}

export function validateBuildBudsRedirectUri(
  redirectUri: string,
  env: NodeJS.ProcessEnv = process.env
): { ok: true; normalized: string } | { ok: false; errorCode: string; message: string } {
  const allowedHosts = getAllowedBuildBudsRedirectHosts(env);
  const allowLocal = !isProductionRuntime(env);

  if (
    !isSafePublicHttpsUrl(redirectUri, {
      allowHttpLocalhost: allowLocal,
      allowedHosts,
    })
  ) {
    return {
      ok: false,
      errorCode: "INVALID_SSO_REDIRECT_URI",
      message: "The Build Buds SSO callback redirect URI is not on the approved allowlist.",
    };
  }

  const parsed = new URL(redirectUri);
  // Strip any fragment and reject embedded credentials
  if (parsed.username || parsed.password || parsed.hash) {
    return {
      ok: false,
      errorCode: "INVALID_SSO_REDIRECT_URI",
      message: "Redirect URI must not contain credentials or URL fragments.",
    };
  }

  return { ok: true, normalized: parsed.toString() };
}

export async function issueBuildBudsSsoCode(params: {
  firebaseUid: string;
  redirectUri?: string | null;
  state?: string | null;
  nonce?: string | null;
  studentAdapter: StudentAuthorityLookupAdapter;
  ssoStore: SsoCodeStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; data: SsoAuthorizeResponse }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const defaultCallback =
    String(env.BUILD_BUDS_SSO_CALLBACK_URL || "").trim() ||
    `${String(env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com").replace(/\/+$/, "")}/auth/jaystarbliss/callback`;

  const candidateRedirect = sanitizePlainText(params.redirectUri || defaultCallback, 512);
  const redirectCheck = validateBuildBudsRedirectUri(candidateRedirect, env);
  if ("errorCode" in redirectCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: redirectCheck.errorCode,
      message: redirectCheck.message,
    };
  }

  const studentRecord = await params.studentAdapter.findStudentByUid(params.firebaseUid);
  const evalResult = evaluateStudentRecordPrivateHub(studentRecord, { env, now });

  if (!studentRecord || !evalResult.verified || !evalResult.studentId) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: evalResult.reasonCode,
      message: "Only active verified Jaystarbliss Studios student accounts can sign into Build Buds via SSO.",
    };
  }

  const rawCode = crypto.randomBytes(32).toString("base64url");
  const codeHash = sha256Hex(rawCode);
  const state =
    sanitizePlainText(params.state || "", 128) || crypto.randomBytes(16).toString("base64url");
  const nonce =
    sanitizePlainText(params.nonce || "", 128) || crypto.randomBytes(16).toString("base64url");

  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + SSO_CODE_TTL_SECONDS * 1000).toISOString();

  await params.ssoStore.saveCode({
    codeHash,
    clientId: BUILD_BUDS_APP_ID,
    redirectUri: redirectCheck.normalized,
    state,
    nonce,
    jaystarblissUid: params.firebaseUid,
    canonicalStudentId: evalResult.studentId,
    pseudonymousId: evalResult.pseudonymousId || computePseudonymousStudentId(evalResult.studentId, env),
    issuedAt,
    expiresAt,
    consumed: false,
    consumedAt: null,
    consumedByService: null,
  });

  // Redirect URL strictly contains ONLY opaque short-lived code and state (never ID tokens or secrets)
  const targetUrl = new URL(redirectCheck.normalized);
  targetUrl.searchParams.set("code", rawCode);
  targetUrl.searchParams.set("state", state);

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      code: rawCode,
      state,
      nonce,
      redirectUrl: targetUrl.toString(),
      expiresInSeconds: SSO_CODE_TTL_SECONDS,
      expiresAt,
    },
  };
}

export async function exchangeBuildBudsSsoCode(params: {
  code: string;
  redirectUri: string;
  state?: string | null;
  buildBudsUid?: string | null;
  serviceId: string;
  studentAdapter: StudentAuthorityLookupAdapter;
  ssoStore: SsoCodeStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; data: SsoExchangeResponse }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const rawCode = sanitizePlainText(params.code || "", 256);
  const redirectUri = sanitizePlainText(params.redirectUri || "", 512);
  if (!rawCode || rawCode.length < 20 || !redirectUri) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SSO_EXCHANGE_REQUEST",
      message: "Authorization code and redirectUri are required.",
    };
  }

  const codeHash = sha256Hex(rawCode);
  const consumedResult = await params.ssoStore.consumeCodeAtomically({
    codeHash,
    consumedByService: params.serviceId,
    nowIso,
  });

  if (consumedResult.status === "NOT_FOUND") {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "SSO_CODE_INVALID",
      message: "Authorization code is invalid.",
    };
  }

  if (consumedResult.status === "ALREADY_USED") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "SSO_CODE_ALREADY_USED",
      message: "Authorization code has already been exchanged and cannot be replayed.",
    };
  }

  if (consumedResult.status === "EXPIRED") {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "SSO_CODE_EXPIRED",
      message: "Authorization code has expired. Please start a fresh sign-in from Jaystarbliss Studios.",
    };
  }

  const record = consumedResult.record;
  if (record.clientId !== BUILD_BUDS_APP_ID) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "SSO_CLIENT_MISMATCH",
      message: "Authorization code is not bound to Build Buds.",
    };
  }

  if (record.redirectUri !== redirectUri) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_REDIRECT_MISMATCH",
      message: "Redirect URI does not match the authorization request.",
    };
  }

  if (params.state && sanitizePlainText(params.state, 128) !== record.state) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_STATE_MISMATCH",
      message: "SSO state parameter mismatch.",
    };
  }

  // Re-verify live authoritative student status and Private Hub eligibility at exchange time
  const liveStudent =
    (await params.studentAdapter.findStudentByCanonicalId(record.canonicalStudentId)) ||
    (await params.studentAdapter.findStudentByUid(record.jaystarblissUid));

  const liveEval = evaluateStudentRecordPrivateHub(liveStudent, { env, now });
  if (!liveStudent || !liveEval.verified || !liveEval.studentId) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: liveEval.reasonCode,
      message: "Student account is no longer eligible for Jaystarbliss SSO verification.",
    };
  }

  await params.ssoStore.upsertIdentityLink({
    jaystarblissStudentId: liveEval.studentId,
    jaystarblissUid: record.jaystarblissUid,
    pseudonymousId: liveEval.pseudonymousId || record.pseudonymousId,
    buildBudsUid: sanitizePlainText(params.buildBudsUid || "", 128) || null,
    displayName: liveEval.displayName || "Jaystarbliss Student",
    schoolId: liveEval.schoolId,
    schoolName: liveEval.schoolName,
    verificationStatus: "VERIFIED",
    privateHubEligible: liveEval.privateHubEligible,
    entitlementStatus: liveEval.entitlementStatus,
    linkedAt: nowIso,
    lastVerifiedAt: nowIso,
    lastSsoAt: nowIso,
    revokedAt: null,
    updatedAt: nowIso,
  });

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      authenticated: true,
      student: {
        jaystarblissStudentId: liveEval.studentId,
        pseudonymousId: liveEval.pseudonymousId || record.pseudonymousId,
        displayName: liveEval.displayName || "Jaystarbliss Student",
        schoolId: liveEval.schoolId,
        schoolName: liveEval.schoolName,
        schoolAffiliationActive: liveEval.schoolAffiliationActive,
        verificationStatus: "VERIFIED",
        privateHubEligible: liveEval.privateHubEligible,
        entitlementStatus: liveEval.entitlementStatus,
        reasonCode: liveEval.reasonCode,
      },
      session: {
        nonce: record.nonce,
        state: record.state,
        issuedAt: record.issuedAt,
        exchangedAt: nowIso,
        sourceSystem: ECOSYSTEM_SOURCE_SYSTEM,
      },
    },
  };
}
