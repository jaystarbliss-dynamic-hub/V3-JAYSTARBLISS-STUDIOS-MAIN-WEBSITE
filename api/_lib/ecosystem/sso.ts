import crypto from "node:crypto";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type EcosystemIdentityLinkRecord,
  type IdentityLinkStatus,
  type PortalHandoffTokenRecord,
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
  timingSafeEqualStr,
  type NonceStore,
} from "./security.ts";
import {
  evaluateStudentRecordPrivateHub,
  type StudentAuthorityLookupAdapter,
} from "./private-hub.ts";
import { isLinkUsableForStudent, type IdentityLinkStore } from "./identity-links.ts";

export const SSO_CODE_TTL_SECONDS = 60;
export const PORTAL_HANDOFF_TTL_SECONDS = 60;
export const SSO_NONCE_REPLAY_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_SSO_STATE_LENGTH = 2048;
export const MAX_SSO_NONCE_LENGTH = 512;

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
  getIdentityLinkByStudentId?(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null>;
  recordSsoLogin?(params: {
    jaystarblissStudentId: string;
    privateHubEligible: boolean;
    entitlementStatus: EcosystemIdentityLinkRecord["entitlementStatus"];
    nowIso: string;
  }): Promise<void>;
}

export interface PortalHandoffStore {
  saveHandoffToken(record: PortalHandoffTokenRecord): Promise<void>;
  consumeHandoffTokenAtomically(params: {
    tokenHash: string;
    nowIso: string;
  }): Promise<
    | { status: "CONSUMED"; record: PortalHandoffTokenRecord }
    | { status: "NOT_FOUND" }
    | { status: "ALREADY_USED" }
    | { status: "EXPIRED" }
  >;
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

  async getIdentityLinkByStudentId(jaystarblissStudentId: string): Promise<EcosystemIdentityLinkRecord | null> {
    const link = this.links.get(jaystarblissStudentId);
    return link ? { ...link } : null;
  }

  async recordSsoLogin(params: {
    jaystarblissStudentId: string;
    privateHubEligible: boolean;
    entitlementStatus: EcosystemIdentityLinkRecord["entitlementStatus"];
    nowIso: string;
  }): Promise<void> {
    const prev = this.links.get(params.jaystarblissStudentId);
    if (!prev) return;
    this.links.set(params.jaystarblissStudentId, {
      ...prev,
      privateHubEligible: params.privateHubEligible,
      entitlementStatus: params.entitlementStatus,
      lastVerifiedAt: params.nowIso,
      lastSsoAt: params.nowIso,
      updatedAt: params.nowIso,
    });
  }
}

export class InMemoryPortalHandoffStore implements PortalHandoffStore {
  public tokens = new Map<string, PortalHandoffTokenRecord>();

  async saveHandoffToken(record: PortalHandoffTokenRecord): Promise<void> {
    this.tokens.set(record.tokenHash, { ...record });
  }

  async consumeHandoffTokenAtomically(params: { tokenHash: string; nowIso: string }) {
    const existing = this.tokens.get(params.tokenHash);
    if (!existing) return { status: "NOT_FOUND" as const };
    if (existing.consumed) return { status: "ALREADY_USED" as const };
    if (Date.parse(existing.expiresAt) <= Date.parse(params.nowIso)) {
      return { status: "EXPIRED" as const };
    }
    const updated: PortalHandoffTokenRecord = {
      ...existing,
      consumed: true,
      consumedAt: params.nowIso,
    };
    this.tokens.set(params.tokenHash, updated);
    return { status: "CONSUMED" as const, record: updated };
  }
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates an opaque cryptographic SSO parameter (`state` or `nonce`) WITHOUT silently truncating it.
 */
export function validateOpaqueSsoParam(
  rawValue: string | null | undefined,
  options: {
    fieldName: "state" | "nonce";
    maxLength: number;
    required: boolean;
  }
): { ok: true; value: string } | { ok: false; errorCode: string; message: string } {
  const errorCode = options.fieldName === "state" ? "INVALID_SSO_STATE" : "INVALID_SSO_NONCE";
  if (rawValue === null || rawValue === undefined || rawValue === "") {
    if (options.required) {
      return {
        ok: false,
        errorCode,
        message: `SSO ${options.fieldName} parameter is required.`,
      };
    }
    return { ok: true, value: "" };
  }

  if (typeof rawValue !== "string") {
    return {
      ok: false,
      errorCode,
      message: `SSO ${options.fieldName} parameter must be a string.`,
    };
  }

  if (rawValue.length > options.maxLength) {
    return {
      ok: false,
      errorCode,
      message: `SSO ${options.fieldName} exceeds maximum allowed length of ${options.maxLength} characters.`,
    };
  }

  if (hasControlOrWhitespace(rawValue)) {
    return {
      ok: false,
      errorCode,
      message: `SSO ${options.fieldName} must not contain whitespace or control characters.`,
    };
  }

  return { ok: true, value: rawValue };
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
  if (parsed.username || parsed.password || parsed.hash) {
    return {
      ok: false,
      errorCode: "INVALID_SSO_REDIRECT_URI",
      message: "Redirect URI must not contain credentials or URL fragments.",
    };
  }

  return { ok: true, normalized: parsed.toString() };
}

/**
 * Validates Build Buds-initiated SSO entry parameters (`redirect_uri`, `state`, `nonce`)
 * and builds the Jaystarbliss frontend SSO handoff URL (`/sso/build-buds`).
 */
export function buildSsoStartHandoffUrl(params: {
  redirectUri?: string | null;
  state?: string | null;
  nonce?: string | null;
  env?: NodeJS.ProcessEnv;
}):
  | { ok: true; location: string; redirectUri: string; state: string; nonce: string }
  | { ok: false; statusCode: number; errorCode: string; message: string } {
  const env = params.env || process.env;
  const defaultCallback =
    String(env.BUILD_BUDS_SSO_CALLBACK_URL || "").trim() ||
    `${String(env.BUILD_BUDS_BASE_URL || "https://buildbuds.jaystarblissstudios.com").replace(/\/+$/, "")}/auth/jaystarbliss/callback`;

  const candidateRedirect = String(params.redirectUri || defaultCallback).trim();
  const redirectCheck = validateBuildBudsRedirectUri(candidateRedirect, env);
  if ("errorCode" in redirectCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: redirectCheck.errorCode,
      message: redirectCheck.message,
    };
  }

  const stateCheck = validateOpaqueSsoParam(params.state, {
    fieldName: "state",
    maxLength: MAX_SSO_STATE_LENGTH,
    required: false,
  });
  if ("errorCode" in stateCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: stateCheck.errorCode,
      message: stateCheck.message,
    };
  }

  const nonceCheck = validateOpaqueSsoParam(params.nonce, {
    fieldName: "nonce",
    maxLength: MAX_SSO_NONCE_LENGTH,
    required: false,
  });
  if ("errorCode" in nonceCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: nonceCheck.errorCode,
      message: nonceCheck.message,
    };
  }

  const publicOrigin = String(env.PUBLIC_APP_URL || "https://jaystarblissstudios.com")
    .trim()
    .replace(/\/+$/, "");

  const handoff = new URL(`${publicOrigin}/sso/build-buds`);
  handoff.searchParams.set("redirect_uri", redirectCheck.normalized);
  if (stateCheck.value) handoff.searchParams.set("state", stateCheck.value);
  if (nonceCheck.value) handoff.searchParams.set("nonce", nonceCheck.value);

  return {
    ok: true,
    location: handoff.toString(),
    redirectUri: redirectCheck.normalized,
    state: stateCheck.value,
    nonce: nonceCheck.value,
  };
}

async function resolveApprovedLinkForStudent(params: {
  studentId: string;
  identityLinkStore?: IdentityLinkStore;
  ssoStore: SsoCodeStore;
}): Promise<
  | { ok: true; link: EcosystemIdentityLinkRecord }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const link = params.identityLinkStore
    ? await params.identityLinkStore.getLinkByStudentId(params.studentId)
    : params.ssoStore.getIdentityLinkByStudentId
    ? await params.ssoStore.getIdentityLinkByStudentId(params.studentId)
    : null;

  if (link && isLinkUsableForStudent(link)) {
    return { ok: true, link };
  }

  if (link && (link.revokedAt || link.verificationStatus === "REVOKED" || link.linkStatus === "REVOKED")) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REVOKED",
      message:
        "Your Build Buds identity link has been revoked. Please contact a Jaystarbliss Super Admin to review your account.",
    };
  }

  if (params.identityLinkStore) {
    const reqs = await params.identityLinkStore.findPendingOrActiveRequestsForStudent(params.studentId);
    const pending = reqs.find(
      (r) =>
        r.status === "PENDING_JAYSTARBLISS_APPROVAL" ||
        r.status === "ADDITIONAL_VERIFICATION_REQUESTED"
    );
    if (pending) {
      return {
        ok: false,
        statusCode: 403,
        errorCode: "IDENTITY_LINK_PENDING",
        message:
          "Your Build Buds identity-link request is awaiting Jaystarbliss Super Admin approval before SSO can proceed.",
      };
    }
  }

  return {
    ok: false,
    statusCode: 403,
    errorCode: "IDENTITY_LINK_REQUIRED",
    message:
      "Your Jaystarbliss student account is not yet linked to an approved Build Buds account. An administrator must approve the link first.",
  };
}

export async function issueBuildBudsSsoCode(params: {
  firebaseUid: string;
  redirectUri?: string | null;
  state?: string | null;
  nonce?: string | null;
  studentAdapter: StudentAuthorityLookupAdapter;
  ssoStore: SsoCodeStore;
  identityLinkStore?: IdentityLinkStore;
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

  const candidateRedirect = String(params.redirectUri || defaultCallback).trim();
  const redirectCheck = validateBuildBudsRedirectUri(candidateRedirect, env);
  if ("errorCode" in redirectCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: redirectCheck.errorCode,
      message: redirectCheck.message,
    };
  }

  // Never truncate cryptographic state or nonce supplied by Build Buds
  const stateCheck = validateOpaqueSsoParam(params.state, {
    fieldName: "state",
    maxLength: MAX_SSO_STATE_LENGTH,
    required: false,
  });
  if ("errorCode" in stateCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: stateCheck.errorCode,
      message: stateCheck.message,
    };
  }

  const nonceCheck = validateOpaqueSsoParam(params.nonce, {
    fieldName: "nonce",
    maxLength: MAX_SSO_NONCE_LENGTH,
    required: false,
  });
  if ("errorCode" in nonceCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: nonceCheck.errorCode,
      message: nonceCheck.message,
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

  // Enforce authoritative approved identity link before issuing any SSO code
  const linkCheck = await resolveApprovedLinkForStudent({
    studentId: evalResult.studentId,
    identityLinkStore: params.identityLinkStore,
    ssoStore: params.ssoStore,
  });
  if ("errorCode" in linkCheck) {
    return linkCheck;
  }

  const approvedLink = linkCheck.link;
  const rawCode = crypto.randomBytes(32).toString("base64url");
  const codeHash = sha256Hex(rawCode);
  const state = stateCheck.value || crypto.randomBytes(24).toString("base64url");
  const nonce = nonceCheck.value || crypto.randomBytes(24).toString("base64url");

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
    buildBudsUid: approvedLink.buildBudsUid!,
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
  nonce?: string | null;
  buildBudsUid?: string | null;
  serviceId: string;
  studentAdapter: StudentAuthorityLookupAdapter;
  ssoStore: SsoCodeStore;
  identityLinkStore?: IdentityLinkStore;
  nonceStore: NonceStore;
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
  const redirectUri = String(params.redirectUri || "").trim();
  if (!rawCode || rawCode.length < 20 || !redirectUri) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SSO_EXCHANGE_REQUEST",
      message: "Authorization code and redirectUri are required.",
    };
  }

  const stateCheck = validateOpaqueSsoParam(params.state, {
    fieldName: "state",
    maxLength: MAX_SSO_STATE_LENGTH,
    required: true,
  });
  if ("errorCode" in stateCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_STATE_MISMATCH",
      message: "Original SSO state parameter is required and must match the authorization request.",
    };
  }

  const nonceCheck = validateOpaqueSsoParam(params.nonce, {
    fieldName: "nonce",
    maxLength: MAX_SSO_NONCE_LENGTH,
    required: true,
  });
  if ("errorCode" in nonceCheck) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_NONCE_MISMATCH",
      message: "Original SSO nonce parameter is required and must match the authorization request.",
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

  if (!timingSafeEqualStr(stateCheck.value, record.state)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_STATE_MISMATCH",
      message: "SSO state parameter mismatch.",
    };
  }

  if (!timingSafeEqualStr(nonceCheck.value, record.nonce)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SSO_NONCE_MISMATCH",
      message: "SSO nonce parameter mismatch.",
    };
  }

  // Persist single-use SSO nonce consumption across serverless instances
  const nonceKey = sha256Hex(`sso:nonce:${BUILD_BUDS_APP_ID}:${record.nonce}`);
  const nonceFresh = await params.nonceStore.consumeOnce(nonceKey, SSO_NONCE_REPLAY_TTL_MS);
  if (!nonceFresh) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "SSO_NONCE_REPLAYED",
      message: "SSO nonce has already been consumed and cannot be replayed.",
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

  // Re-verify active approved identity link at exchange time — NEVER create or silently upsert a new link!
  const linkCheck = await resolveApprovedLinkForStudent({
    studentId: liveEval.studentId,
    identityLinkStore: params.identityLinkStore,
    ssoStore: params.ssoStore,
  });
  if ("errorCode" in linkCheck) {
    return linkCheck;
  }

  const approvedLink = linkCheck.link;
  if (approvedLink.buildBudsUid !== record.buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_UID_MISMATCH",
      message: "Approved Build Buds identity link changed after SSO code issuance.",
    };
  }

  const suppliedBuildBudsUid = sanitizePlainText(params.buildBudsUid || "", 128);
  if (suppliedBuildBudsUid && suppliedBuildBudsUid !== approvedLink.buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_UID_MISMATCH",
      message: "Supplied buildBudsUid does not match the approved identity link.",
    };
  }

  // Update only lastSsoAt / lastVerifiedAt on the already-approved link
  if (params.ssoStore.recordSsoLogin) {
    await params.ssoStore.recordSsoLogin({
      jaystarblissStudentId: liveEval.studentId,
      privateHubEligible: liveEval.privateHubEligible,
      entitlementStatus: liveEval.entitlementStatus,
      nowIso,
    });
  }

  const identityStatus: IdentityLinkStatus = approvedLink.linkStatus || "ACTIVE";

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      authenticated: true,
      student: {
        jaystarblissStudentId: liveEval.studentId,
        buildBudsUid: approvedLink.buildBudsUid!,
        pseudonymousId: liveEval.pseudonymousId || record.pseudonymousId,
        displayName: liveEval.displayName || "Jaystarbliss Student",
        schoolId: liveEval.schoolId,
        schoolName: liveEval.schoolName,
        schoolAffiliationActive: liveEval.schoolAffiliationActive,
        verificationStatus: "VERIFIED",
        identityStatus,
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

const ALLOWED_PORTAL_DESTINATIONS = new Set([
  "/portal/student",
  "/portal/student/courses",
  "/portal/student/coding-lab",
  "/portal/student/assignments",
  "/portal/student/certificates",
  "/portal/student/profile",
]);

export function sanitizePortalDestinationPath(raw?: string | null): string {
  const candidate = sanitizePlainText(raw || "", 160);
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//")) {
    return "/portal/student";
  }
  const cleanPath = candidate.split("?")[0].split("#")[0];
  if (ALLOWED_PORTAL_DESTINATIONS.has(cleanPath)) {
    return cleanPath;
  }
  return "/portal/student";
}

/**
 * Reciprocal SSO Step 1 (Build Buds -> Jaystarbliss Portal):
 * Called server-to-server by Build Buds (HMAC-signed).
 * Resolves the student strictly via an active approved identity link by `buildBudsUid`
 * (NEVER by email or display name), verifies active student status, and issues a short-lived
 * single-use opaque handoff token URL for `/sso/build-buds/return`.
 */
export async function issuePortalHandoffToken(params: {
  buildBudsUid: string;
  destinationPath?: string | null;
  identityLinkStore: IdentityLinkStore;
  studentAdapter: StudentAuthorityLookupAdapter;
  handoffStore: PortalHandoffStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      data: {
        apiVersion: typeof ECOSYSTEM_API_VERSION;
        handoffUrl: string;
        expiresInSeconds: number;
        expiresAt: string;
      };
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const buildBudsUid = sanitizePlainText(params.buildBudsUid || "", 128);
  if (!buildBudsUid) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "BUILD_BUDS_UID_REQUIRED",
      message: "buildBudsUid is required to initiate Jaystarbliss Portal SSO handoff.",
    };
  }

  const link = await params.identityLinkStore.getLinkByBuildBudsUid(buildBudsUid);
  if (!link) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REQUIRED",
      message: "No approved Jaystarbliss identity link exists for this Build Buds account.",
    };
  }

  if (!isLinkUsableForStudent(link) || link.buildBudsUid !== buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REVOKED",
      message: "This Build Buds identity link is not active.",
    };
  }

  const student =
    (await params.studentAdapter.findStudentByCanonicalId(link.jaystarblissStudentId)) ||
    (link.jaystarblissUid ? await params.studentAdapter.findStudentByUid(link.jaystarblissUid) : null);

  const liveEval = evaluateStudentRecordPrivateHub(student, { env, now });
  if (!student || !liveEval.verified || !liveEval.studentId || !student.firebaseUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: liveEval.reasonCode,
      message: "Linked Jaystarbliss student account is not currently active for portal sign-in.",
    };
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + PORTAL_HANDOFF_TTL_SECONDS * 1000).toISOString();
  const destinationPath = sanitizePortalDestinationPath(params.destinationPath);

  await params.handoffStore.saveHandoffToken({
    tokenHash,
    jaystarblissStudentId: liveEval.studentId,
    jaystarblissUid: student.firebaseUid,
    buildBudsUid,
    destinationPath,
    issuedAt,
    expiresAt,
    consumed: false,
    consumedAt: null,
  });

  const publicOrigin = String(env.PUBLIC_APP_URL || "https://jaystarblissstudios.com")
    .trim()
    .replace(/\/+$/, "");
  const handoffUrl = new URL(`${publicOrigin}/sso/build-buds/return`);
  handoffUrl.searchParams.set("token", rawToken);

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      handoffUrl: handoffUrl.toString(),
      expiresInSeconds: PORTAL_HANDOFF_TTL_SECONDS,
      expiresAt,
    },
  };
}

/**
 * Reciprocal SSO Step 2 (Browser callback on `/sso/build-buds/return`):
 * Atomically consumes the opaque single-use token, re-verifies the approved identity link and
 * active Jaystarbliss student account, and returns a Firebase Custom Token so the browser signs
 * straight into the Jaystarbliss Student Portal without a second login.
 */
export async function completePortalHandoffToken(params: {
  token: string;
  identityLinkStore: IdentityLinkStore;
  studentAdapter: StudentAuthorityLookupAdapter;
  handoffStore: PortalHandoffStore;
  createFirebaseCustomToken: (
    uid: string,
    developerClaims?: Record<string, unknown>
  ) => Promise<string>;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | {
      ok: true;
      data: {
        apiVersion: typeof ECOSYSTEM_API_VERSION;
        customToken: string;
        destinationPath: string;
        jaystarblissStudentId: string;
        displayName: string;
      };
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const rawToken = sanitizePlainText(params.token || "", 256);
  if (!rawToken || rawToken.length < 20) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_HANDOFF_TOKEN",
      message: "A valid portal handoff token is required.",
    };
  }

  const consumed = await params.handoffStore.consumeHandoffTokenAtomically({
    tokenHash: sha256Hex(rawToken),
    nowIso,
  });

  if (consumed.status === "NOT_FOUND") {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "HANDOFF_TOKEN_INVALID",
      message: "Portal handoff token is invalid.",
    };
  }
  if (consumed.status === "ALREADY_USED") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "HANDOFF_TOKEN_ALREADY_USED",
      message: "Portal handoff token has already been used.",
    };
  }
  if (consumed.status === "EXPIRED") {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "HANDOFF_TOKEN_EXPIRED",
      message: "Portal handoff token has expired. Please launch Jaystarbliss Portal again from Build Buds.",
    };
  }

  const record = consumed.record;
  const link = await params.identityLinkStore.getLinkByStudentId(record.jaystarblissStudentId);
  if (!link || !isLinkUsableForStudent(link) || link.buildBudsUid !== record.buildBudsUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: "IDENTITY_LINK_REVOKED",
      message: "Your Build Buds identity link is no longer active.",
    };
  }

  const student =
    (await params.studentAdapter.findStudentByCanonicalId(record.jaystarblissStudentId)) ||
    (await params.studentAdapter.findStudentByUid(record.jaystarblissUid));
  const liveEval = evaluateStudentRecordPrivateHub(student, { env, now });
  if (!student || !liveEval.verified || !liveEval.studentId || !student.firebaseUid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: liveEval.reasonCode,
      message: "Your Jaystarbliss student account is not currently active.",
    };
  }

  const customToken = await params.createFirebaseCustomToken(student.firebaseUid, {
    ssoSource: BUILD_BUDS_APP_ID,
    jaystarblissStudentId: liveEval.studentId,
  });

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      customToken,
      destinationPath: sanitizePortalDestinationPath(record.destinationPath),
      jaystarblissStudentId: liveEval.studentId,
      displayName: liveEval.displayName || "Jaystarbliss Student",
    },
  };
}
