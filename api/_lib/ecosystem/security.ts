import crypto from "node:crypto";

export interface EcosystemRequestLike {
  httpMethod?: string;
  path?: string;
  rawUrl?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
}

export interface EcosystemResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface NonceStore {
  consumeOnce(nonceHash: string, ttlMs: number): Promise<boolean>;
}

const DEFAULT_ALLOWED_ORIGINS = [
  "https://jaystarblissstudios.com",
  "https://www.jaystarblissstudios.com",
  "https://buildbuds.jaystarblissstudios.com",
];

const DEV_LOCAL_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8888",
  "http://127.0.0.1:8888",
];

const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|authorization|api[_-]?key|private[_-]?key|signature|cookie|credential)/i;

export function getHeader(
  headers: Record<string, string | undefined> | undefined,
  name: string
): string {
  if (!headers) return "";
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && typeof v === "string") {
      return v.trim();
    }
  }
  return "";
}

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const ctx = String(env.CONTEXT || env.NODE_ENV || "").toLowerCase();
  return ctx === "production" || ctx === "deploy-preview";
}

export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = String(env.ECOSYSTEM_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => s && s !== "*");

  const extraSingle = [
    env.PUBLIC_APP_URL,
    env.BUILD_BUDS_BASE_URL,
    env.URL,
  ]
    .map((s) => String(s || "").trim().replace(/\/+$/, ""))
    .filter((s) => s && s !== "*");

  const origins = new Set<string>([...DEFAULT_ALLOWED_ORIGINS, ...configured, ...extraSingle]);
  if (!isProductionRuntime(env)) {
    for (const dev of DEV_LOCAL_ORIGINS) origins.add(dev);
  }
  return Array.from(origins);
}

export function getCorsHeaders(
  event: EcosystemRequestLike,
  env: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const origin = getHeader(event.headers, "origin").replace(/\/+$/, "");
  const allowed = getAllowedOrigins(env);
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Ecosystem-Api-Version": "v1",
    "X-Ecosystem-Contract-Version": "1.1",
    Vary: "Origin",
  };

  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, OPTIONS";
    headers["Access-Control-Allow-Headers"] =
      "Authorization, Content-Type, X-JBS-API-Version, X-Ecosystem-Contract-Version, X-JBS-Service-Id, X-JBS-Key-Id, X-JBS-Signature, X-JBS-Timestamp, X-JBS-Nonce, X-Idempotency-Key";
  }

  return headers;
}

export function jsonResponse(
  event: EcosystemRequestLike,
  statusCode: number,
  body: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env
): EcosystemResponse {
  return {
    statusCode,
    headers: getCorsHeaders(event, env),
    body: JSON.stringify(body),
  };
}

export function isHttpsRequest(
  event: EcosystemRequestLike,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!isProductionRuntime(env)) return true;
  const proto = getHeader(event.headers, "x-forwarded-proto").toLowerCase();
  if (proto) {
    return proto.split(",")[0].trim() === "https";
  }
  const rawUrl = String(event.rawUrl || "").toLowerCase();
  if (rawUrl) {
    return rawUrl.startsWith("https://");
  }
  return true;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function computePseudonymousStudentId(
  canonicalStudentId: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const salt =
    String(env.ECOSYSTEM_PSEUDONYM_SALT || "").trim() ||
    "jbs-ecosystem-pseudonym-v1";
  const digest = hmacSha256Hex(salt, `student:${canonicalStudentId}`).slice(0, 20);
  return `jbs_stu_${digest}`;
}

export function redactSensitiveForLogs(input: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (input === null || input === undefined) return input;
  if (typeof input === "string") {
    if (input.length > 400) return `${input.slice(0, 120)}...[REDACTED_LEN_${input.length}]`;
    return input;
  }
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => redactSensitiveForLogs(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveForLogs(v, depth + 1);
      }
    }
    return out;
  }
  return input;
}

export function logEcosystemEvent(
  level: "info" | "warn" | "error",
  event: string,
  details: Record<string, unknown> = {}
): void {
  const payload = {
    ts: new Date().toISOString(),
    component: "jaystarbliss-ecosystem",
    level,
    event,
    details: redactSensitiveForLogs(details),
  };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

/**
 * Memory-backed nonce store for tests and single-instance fast checks;
 * production handlers pass a Firestore-backed NonceStore for cross-instance replay defense.
 */
export class InMemoryNonceStore implements NonceStore {
  private entries = new Map<string, number>();

  async consumeOnce(nonceHash: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    for (const [key, exp] of this.entries.entries()) {
      if (exp <= now) this.entries.delete(key);
    }
    const existing = this.entries.get(nonceHash);
    if (existing && existing > now) {
      return false;
    }
    this.entries.set(nonceHash, now + ttlMs);
    return true;
  }
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number, now = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  } {
    const cutoff = now - windowMs;
    const recent = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }
}

export interface ServiceKeySlot {
  slot: "current" | "previous";
  keyId: string;
  secret: string;
}

export interface ServiceAuthResult {
  ok: boolean;
  serviceId?: string;
  keyId?: string;
  keySlot?: "current" | "previous";
  errorCode?: string;
  errorMessage?: string;
  statusCode?: number;
}

export function getBuildBudsServiceKeys(env: NodeJS.ProcessEnv = process.env): {
  current: ServiceKeySlot | null;
  previous: ServiceKeySlot | null;
} {
  const currentSecret = String(env.BUILD_BUDS_API_KEY || "").trim();
  const previousSecret = String(env.BUILD_BUDS_API_KEY_PREVIOUS || "").trim();
  const currentKeyId = sanitizePlainText(env.BUILD_BUDS_KEY_ID || "jbs-bb-k1", 64) || "jbs-bb-k1";
  const previousKeyId =
    sanitizePlainText(env.BUILD_BUDS_KEY_ID_PREVIOUS || "jbs-bb-k0", 64) || "jbs-bb-k0";

  return {
    current: currentSecret ? { slot: "current", keyId: currentKeyId, secret: currentSecret } : null,
    previous: previousSecret ? { slot: "previous", keyId: previousKeyId, secret: previousSecret } : null,
  };
}

export function getBuildBudsApiKeys(env: NodeJS.ProcessEnv = process.env): {
  current: string;
  previous: string;
} {
  const slots = getBuildBudsServiceKeys(env);
  return {
    current: slots.current?.secret || "",
    previous: slots.previous?.secret || "",
  };
}

export function getBuildBudsWebhookKeys(env: NodeJS.ProcessEnv = process.env): {
  current: ServiceKeySlot | null;
  previous: ServiceKeySlot | null;
} {
  const currentSecret = String(env.BUILD_BUDS_WEBHOOK_SECRET || "").trim();
  const previousSecret = String(env.BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS || "").trim();
  const currentKeyId =
    sanitizePlainText(env.BUILD_BUDS_WEBHOOK_KEY_ID || "jbs-wh-k1", 64) || "jbs-wh-k1";
  const previousKeyId =
    sanitizePlainText(env.BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS || "jbs-wh-k0", 64) || "jbs-wh-k0";

  return {
    current: currentSecret ? { slot: "current", keyId: currentKeyId, secret: currentSecret } : null,
    previous: previousSecret ? { slot: "previous", keyId: previousKeyId, secret: previousSecret } : null,
  };
}

export function getBuildBudsWebhookSecrets(env: NodeJS.ProcessEnv = process.env): {
  current: string;
  previous: string;
} {
  const slots = getBuildBudsWebhookKeys(env);
  return {
    current: slots.current?.secret || "",
    previous: slots.previous?.secret || "",
  };
}

/**
 * Canonical V1.1 HMAC-SHA256 Service Signing String:
 *   METHOD\nCANONICAL_PATH\nTIMESTAMP\nNONCE\nSHA256_HEX(RAW_BODY)\nSERVICE_ID\nKEY_ID
 *
 * Identical across Jaystarbliss Studios and Build Buds.
 */
export function buildServiceRequestSigningPayload(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  serviceId: string;
  keyId: string;
}): string {
  const bodyHash = sha256Hex(params.rawBody || "");
  const normalizedMethod = String(params.method || "GET").trim().toUpperCase();
  const normalizedPath = String(params.path || "/").trim();
  const normalizedServiceId = String(params.serviceId || "").trim().toLowerCase();
  const normalizedKeyId = String(params.keyId || "").trim();
  return [
    normalizedMethod,
    normalizedPath,
    String(params.timestamp || "").trim(),
    String(params.nonce || "").trim(),
    bodyHash,
    normalizedServiceId,
    normalizedKeyId,
  ].join("\n");
}

export function signServiceRequest(params: {
  secret: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  serviceId: string;
  keyId: string;
}): string {
  return `v1=${hmacSha256Hex(params.secret, buildServiceRequestSigningPayload(params))}`;
}

/**
 * Canonical V1.1 Outbound/Inbound Webhook Signing String:
 *   TIMESTAMP\nNONCE\nEVENT_ID\nSERVICE_ID\nKEY_ID\nSHA256_HEX(RAW_BODY)
 *
 * Header format: `X-JBS-Signature: v1=<hex>`
 */
export function buildWebhookSigningPayload(params: {
  timestamp: string;
  nonce: string;
  eventId: string;
  serviceId: string;
  keyId: string;
  rawBody: string;
}): string {
  return [
    String(params.timestamp || "").trim(),
    String(params.nonce || "").trim(),
    String(params.eventId || "").trim(),
    String(params.serviceId || "").trim().toLowerCase(),
    String(params.keyId || "").trim(),
    sha256Hex(params.rawBody || ""),
  ].join("\n");
}

export function signWebhookPayload(params: {
  secret: string;
  timestamp: string;
  nonce: string;
  eventId: string;
  serviceId: string;
  keyId: string;
  rawBody: string;
}): string {
  return `v1=${hmacSha256Hex(params.secret, buildWebhookSigningPayload(params))}`;
}

export function normalizeSignatureHeader(signatureHeader: string): string {
  const trimmed = String(signatureHeader || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("v1=")) return trimmed.toLowerCase();
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) return `v1=${trimmed.toLowerCase()}`;
  return trimmed.toLowerCase();
}

export function verifyWebhookSignature(params: {
  signatureHeader: string;
  timestampHeader: string;
  nonceHeader: string;
  eventIdHeader: string;
  serviceIdHeader: string;
  keyIdHeader: string;
  rawBody: string;
  keys: ServiceKeySlot[];
  expectedServiceId?: string;
  nowMs?: number;
  maxSkewSeconds?: number;
}): { ok: boolean; keySlot?: "current" | "previous"; errorCode?: string } {
  const expectedSvc = (params.expectedServiceId || "jaystarbliss-studios").toLowerCase();
  const actualSvc = String(params.serviceIdHeader || "").trim().toLowerCase();
  if (actualSvc !== expectedSvc) {
    return { ok: false, errorCode: "WEBHOOK_SERVICE_IDENTITY_INVALID" };
  }

  const tsStr = String(params.timestampHeader || "").trim();
  const tsNum = Number(tsStr);
  const nowMs = params.nowMs ?? Date.now();
  const maxSkew = (params.maxSkewSeconds ?? 300) * 1000;
  if (!tsStr || !/^\d+$/.test(tsStr) || !Number.isFinite(tsNum) || Math.abs(nowMs - tsNum * 1000) > maxSkew) {
    return { ok: false, errorCode: "WEBHOOK_TIMESTAMP_OUT_OF_WINDOW" };
  }

  const nonce = String(params.nonceHeader || "").trim();
  const eventId = String(params.eventIdHeader || "").trim();
  const keyId = String(params.keyIdHeader || "").trim();
  if (!nonce || nonce.length < 12 || nonce.length > 128 || !eventId || !keyId) {
    return { ok: false, errorCode: "WEBHOOK_HEADERS_INCOMPLETE" };
  }

  const provided = normalizeSignatureHeader(params.signatureHeader);
  if (!provided) {
    return { ok: false, errorCode: "WEBHOOK_SIGNATURE_MISSING" };
  }

  const matchingKeys = params.keys.filter((k) => k.secret && k.keyId === keyId);
  if (matchingKeys.length === 0) {
    return { ok: false, errorCode: "WEBHOOK_KEY_ID_INVALID" };
  }

  for (const key of matchingKeys) {
    const expected = signWebhookPayload({
      secret: key.secret,
      timestamp: tsStr,
      nonce,
      eventId,
      serviceId: actualSvc,
      keyId,
      rawBody: params.rawBody,
    });
    if (timingSafeEqualStr(provided, expected)) {
      return { ok: true, keySlot: key.slot };
    }
  }

  return { ok: false, errorCode: "WEBHOOK_SIGNATURE_INVALID" };
}

/**
 * Verifies Build Buds server-to-server integration calls using the canonical V1.1 HMAC-SHA256 contract:
 * Required headers:
 *   - X-JBS-Service-Id: build-buds
 *   - X-JBS-Key-Id: <configured current or previous key ID>
 *   - X-JBS-Timestamp: <unix-seconds within +/- 300s>
 *   - X-JBS-Nonce: <12..128 char unique nonce, atomically consumed>
 *   - X-JBS-Signature: v1=<hex(HMAC-SHA256(secret, canonicalPayload))>
 */
export async function verifyBuildBudsServiceRequest(params: {
  event: EcosystemRequestLike;
  canonicalPath: string;
  nonceStore: NonceStore;
  env?: NodeJS.ProcessEnv;
  nowMs?: number;
}): Promise<ServiceAuthResult> {
  const env = params.env || process.env;
  const nowMs = params.nowMs ?? Date.now();

  const serviceId = getHeader(params.event.headers, "x-jbs-service-id").toLowerCase();
  if (serviceId !== "build-buds") {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "INVALID_SERVICE_IDENTITY",
      errorMessage: "Missing or invalid X-JBS-Service-Id header.",
    };
  }

  const apiVersionHeader = getHeader(params.event.headers, "x-jbs-api-version").toLowerCase();
  if (apiVersionHeader && apiVersionHeader !== "v1") {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "UNSUPPORTED_API_VERSION",
      errorMessage: "Unsupported X-JBS-API-Version header. Expected 'v1'.",
    };
  }

  const serviceKeys = getBuildBudsServiceKeys(env);
  const availableSlots = [serviceKeys.current, serviceKeys.previous].filter(
    (s): s is ServiceKeySlot => Boolean(s && s.secret)
  );
  if (availableSlots.length === 0) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: "INTEGRATION_CREDENTIALS_NOT_CONFIGURED",
      errorMessage: "Build Buds integration service credentials are not configured.",
    };
  }

  const keyId = getHeader(params.event.headers, "x-jbs-key-id");
  const timestamp = getHeader(params.event.headers, "x-jbs-timestamp");
  const nonce = getHeader(params.event.headers, "x-jbs-nonce");
  const signature = normalizeSignatureHeader(getHeader(params.event.headers, "x-jbs-signature"));

  if (!keyId) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "MISSING_KEY_ID",
      errorMessage: "X-JBS-Key-Id header is required for signed service requests.",
    };
  }

  if (!signature) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "SIGNATURE_REQUIRED",
      errorMessage: "X-JBS-Signature HMAC-SHA256 header is required.",
    };
  }

  if (!timestamp || !/^\d+$/.test(timestamp) || !nonce || nonce.length < 12 || nonce.length > 128) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "MISSING_REPLAY_PROTECTION_HEADERS",
      errorMessage: "Signed requests must include valid numeric X-JBS-Timestamp and X-JBS-Nonce headers.",
    };
  }

  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds) || Math.abs(nowMs - tsSeconds * 1000) > 5 * 60 * 1000) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "INVALID_TIMESTAMP",
      errorMessage: "Signed request timestamp is outside the 5-minute clock window.",
    };
  }

  const matchedSlot = availableSlots.find((slot) => slot.keyId === keyId);
  if (!matchedSlot) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "UNKNOWN_KEY_ID",
      errorMessage: "Unrecognized X-JBS-Key-Id value.",
    };
  }

  const rawBody = params.event.body || "";
  const method = String(params.event.httpMethod || "GET").toUpperCase();
  const expectedSignature = signServiceRequest({
    secret: matchedSlot.secret,
    method,
    path: params.canonicalPath,
    timestamp,
    nonce,
    rawBody,
    serviceId,
    keyId,
  });

  if (!timingSafeEqualStr(signature, expectedSignature)) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: "INVALID_REQUEST_SIGNATURE",
      errorMessage: "HMAC-SHA256 request signature verification failed.",
    };
  }

  const nonceHash = sha256Hex(`svc:${serviceId}:${keyId}:${nonce}`);
  const fresh = await params.nonceStore.consumeOnce(nonceHash, 10 * 60 * 1000);
  if (!fresh) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "REPLAY_DETECTED",
      errorMessage: "Duplicate request nonce rejected.",
    };
  }

  return { ok: true, serviceId, keyId, keySlot: matchedSlot.slot };
}

export function isSafePublicHttpsUrl(
  value: string,
  options?: { allowHttpLocalhost?: boolean; allowedHosts?: string[] }
): boolean {
  const trimmed = String(value || "").trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();

  if (protocol !== "https:") {
    if (
      options?.allowHttpLocalhost &&
      protocol === "http:" &&
      (host === "localhost" || host === "127.0.0.1")
    ) {
      // permitted only in local dev tests when explicitly opted in
    } else {
      return false;
    }
  }

  // Block private/link-local SSRF targets unless explicitly allowed localhost
  if (
    !options?.allowHttpLocalhost &&
    (host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith(".internal") ||
      host.endsWith(".local"))
  ) {
    return false;
  }

  if (options?.allowedHosts && options.allowedHosts.length > 0) {
    const normalizedAllowed = options.allowedHosts.map((h) => h.toLowerCase());
    if (!normalizedAllowed.includes(host)) return false;
  }

  return true;
}

export function sanitizePlainText(value: unknown, maxLength = 500): string {
  const raw = String(value ?? "");
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue;
    }
    cleaned += raw[i];
  }
  return cleaned.trim().slice(0, maxLength);
}
