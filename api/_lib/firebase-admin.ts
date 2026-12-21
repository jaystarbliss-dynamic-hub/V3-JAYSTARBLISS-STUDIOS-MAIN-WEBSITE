import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

let cachedApp: App | null = null;
let cachedAuth: Auth | null = null;

function readServiceAccount(): Record<string, any> {
  const raw =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;

  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, any>;
    } catch {
      // Some deployment dashboards store JSON secrets as base64.
      try {
        const parsed: unknown = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, any>;
      } catch {
        console.error("Firebase Admin service-account secret is invalid JSON/base64.");
      }
    }
  }

  // Check if GOOGLE_APPLICATION_CREDENTIALS is a file path
  const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (gacPath && typeof gacPath === "string") {
    try {
      if (existsSync(gacPath)) {
        const fileContent = readFileSync(gacPath, "utf8");
        const parsed = JSON.parse(fileContent);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch (err) {
      console.warn("Could not read GOOGLE_APPLICATION_CREDENTIALS file path:", err);
    }
  }

  return {};
}

export function getAdminApp(): App | null {
  if (cachedApp) return cachedApp;
  const existing = getApps().find((app) => app.name === "[DEFAULT]");
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }

  const serviceAccount = readServiceAccount();
  const projectId = "jaystarbliss-studios";
  const configuredProjectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    serviceAccount.project_id ||
    serviceAccount.projectId;
  if (configuredProjectId && configuredProjectId !== projectId) {
    console.warn("[firebase-admin] Ignoring project ID override that differs from the browser project.");
  }
  const clientEmail =
    process.env.FIREBASE_CLIENT_EMAIL ||
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL ||
    process.env.GOOGLE_CLIENT_EMAIL ||
    serviceAccount.client_email ||
    serviceAccount.clientEmail;
  const rawPrivateKey =
    process.env.FIREBASE_PRIVATE_KEY ||
    process.env.FIREBASE_ADMIN_PRIVATE_KEY ||
    process.env.GOOGLE_PRIVATE_KEY ||
    serviceAccount.private_key ||
    serviceAccount.privateKey;
  let privateKey = typeof rawPrivateKey === "string" ? rawPrivateKey.replace(/\\n/g, "\n").trim() : "";
  if (privateKey.startsWith('"') && privateKey.endsWith('"')) {
    privateKey = privateKey.slice(1, -1).replace(/\\n/g, "\n").trim();
  }
  if (privateKey.startsWith("'") && privateKey.endsWith("'")) {
    privateKey = privateKey.slice(1, -1).replace(/\\n/g, "\n").trim();
  }

  if (projectId && clientEmail && privateKey) {
    try {
      cachedApp = initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
      return cachedApp;
    } catch (err) {
      console.error("Could not initialize Firebase Admin SDK with cert:", err instanceof Error ? err.message : String(err));
    }
  }

  // Fallback initialization only if running with explicit ADC file or matching GCP project
  const hasAmbientGcpCreds = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    process.env.FIREBASE_CONFIG ||
    process.env.GOOGLE_CLOUD_PROJECT === "jaystarbliss-studios"
  );
  if (hasAmbientGcpCreds) {
    try {
      cachedApp = initializeApp({ projectId: projectId || "jaystarbliss-studios" });
      return cachedApp;
    } catch (err) {
      console.warn("Firebase Admin ambient init warning:", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  return null;
}

export function getAdminAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const app = getAdminApp();
  if (!app) return null;
  cachedAuth = getAuth(app);
  return cachedAuth;
}

let cachedDefaultDb: Firestore | null = null;
let cachedLegacyNamedDb: Firestore | null = null;

export const DEFAULT_DATABASE_ID = "(default)";
export const LEGACY_NAMED_DATABASE_ID = "ai-studio-jaystarblissdyna-085e16ac-52ee-43ae-9c0c-52f6db7f8f7c";
export const CONFIGURED_DATABASE_IDS = [DEFAULT_DATABASE_ID, LEGACY_NAMED_DATABASE_ID] as const;

export type ConfiguredDatabaseId = (typeof CONFIGURED_DATABASE_IDS)[number];

export class InvalidDatabaseIdError extends Error {
  readonly code = "INVALID_DATABASE_ID";
  readonly statusCode = 400;
  readonly received: string;

  constructor(received: string) {
    super(`Unsupported Firebase database ID requested: "${received}".`);
    this.name = "InvalidDatabaseIdError";
    this.received = received;
  }
}

export class DatabaseUnavailableError extends Error {
  readonly code = "DATABASE_UNAVAILABLE";
  readonly statusCode = 503;
  readonly databaseId: string;

  constructor(databaseId: string, detail?: string) {
    super(
      detail
        ? `Requested Firebase database "${databaseId}" is unavailable: ${detail}`
        : `Requested Firebase database "${databaseId}" is unavailable.`
    );
    this.name = "DatabaseUnavailableError";
    this.databaseId = databaseId;
  }
}

export function isConfiguredDatabaseId(raw?: string | null): raw is ConfiguredDatabaseId {
  const cleaned = String(raw || "").trim();
  return cleaned === DEFAULT_DATABASE_ID || cleaned === LEGACY_NAMED_DATABASE_ID;
}

/**
 * Authoritative primary database for writes and replication outbox ownership.
 * Defaults to "(default)" unless explicitly pinned via FIREBASE_PRIMARY_DATABASE_ID.
 * Client request headers and UI switches NEVER alter authoritative primary ownership.
 */
export function getAuthoritativePrimaryDatabaseId(): ConfiguredDatabaseId {
  const envPrimary = String(process.env.FIREBASE_PRIMARY_DATABASE_ID || "").trim();
  if (isConfiguredDatabaseId(envPrimary)) {
    return envPrimary;
  }
  return DEFAULT_DATABASE_ID;
}

export function getSecondaryReplicaDatabaseId(): ConfiguredDatabaseId {
  return getAuthoritativePrimaryDatabaseId() === DEFAULT_DATABASE_ID
    ? LEGACY_NAMED_DATABASE_ID
    : DEFAULT_DATABASE_ID;
}

export const AUTHORITATIVE_PRIMARY_DATABASE_ID: ConfiguredDatabaseId = getAuthoritativePrimaryDatabaseId();
export const SECONDARY_REPLICA_DATABASE_ID: ConfiguredDatabaseId = getSecondaryReplicaDatabaseId();

/**
 * Request-scoped AsyncLocalStorage so concurrent serverless requests targeting
 * different database IDs never bleed into each other.
 */
const requestDatabaseContext = new AsyncLocalStorage<ConfiguredDatabaseId>();

export function normalizeDatabaseId(raw?: string | null): ConfiguredDatabaseId {
  const cleaned = String(raw || "").trim();
  if (cleaned === LEGACY_NAMED_DATABASE_ID) return LEGACY_NAMED_DATABASE_ID;
  return DEFAULT_DATABASE_ID;
}

export function parseStrictDatabaseId(raw?: string | null): ConfiguredDatabaseId {
  const cleaned = String(raw || "").trim();
  if (!cleaned) {
    return getDefaultRequestDatabaseId();
  }
  if (!isConfiguredDatabaseId(cleaned)) {
    throw new InvalidDatabaseIdError(cleaned);
  }
  return cleaned;
}

function getDefaultRequestDatabaseId(): ConfiguredDatabaseId {
  const envDefault = String(process.env.FIREBASE_DATABASE_ID || "").trim();
  if (isConfiguredDatabaseId(envDefault)) {
    return envDefault;
  }
  return getAuthoritativePrimaryDatabaseId();
}

export function extractRequestDatabaseHeader(
  headers?: Record<string, string | undefined> | null
): string {
  if (!headers) return "";
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === "x-firebase-database-id" && typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return "";
}

export function resolveRequestDatabaseId(
  headers?: Record<string, string | undefined> | null,
  options?: { strict?: boolean }
): ConfiguredDatabaseId {
  const rawHeader = extractRequestDatabaseHeader(headers);
  if (rawHeader) {
    if (options?.strict) {
      return parseStrictDatabaseId(rawHeader);
    }
    if (isConfiguredDatabaseId(rawHeader)) {
      return rawHeader;
    }
    console.warn(`[firebase-admin] Ignoring unrecognized X-Firebase-Database-Id header "${rawHeader}".`);
  }
  return getDefaultRequestDatabaseId();
}

export function getActiveAdminDatabaseId(): ConfiguredDatabaseId {
  const scoped = requestDatabaseContext.getStore();
  if (scoped) return scoped;
  return getDefaultRequestDatabaseId();
}

/**
 * Binds the current async execution context to the request's database ID using
 * AsyncLocalStorage.enterWith(). Existing Netlify functions calling this at handler
 * entry gain strict per-request isolation without shared global mutation.
 */
export function applyRequestDatabaseHeader(
  headers?: Record<string, string | undefined> | null,
  options?: { strict?: boolean }
): ConfiguredDatabaseId {
  const resolved = resolveRequestDatabaseId(headers, options);
  requestDatabaseContext.enterWith(resolved);
  return resolved;
}

/**
 * Executes a callback inside an isolated AsyncLocalStorage database context.
 */
export function runWithRequestDatabase<T>(
  headersOrDbId: Record<string, string | undefined> | string | null | undefined,
  fn: () => T,
  options?: { strict?: boolean }
): T {
  const resolved: ConfiguredDatabaseId =
    typeof headersOrDbId === "string"
      ? options?.strict
        ? parseStrictDatabaseId(headersOrDbId)
        : normalizeDatabaseId(headersOrDbId)
      : resolveRequestDatabaseId(headersOrDbId, options);
  return requestDatabaseContext.run(resolved, fn);
}

/**
 * Higher-order wrapper for Netlify/API handlers to enforce isolated request DB routing.
 */
export function withRequestDatabase<TEvent extends { headers?: Record<string, string | undefined> | null }, TResult>(
  handler: (event: TEvent, ...rest: any[]) => Promise<TResult> | TResult,
  options?: { strict?: boolean }
): (event: TEvent, ...rest: any[]) => Promise<TResult> {
  return async (event: TEvent, ...rest: any[]) => {
    const dbId = resolveRequestDatabaseId(event?.headers, options);
    return requestDatabaseContext.run(dbId, () => handler(event, ...rest));
  };
}

export function getDefaultAdminDb(): Firestore | null {
  if (cachedDefaultDb) return cachedDefaultDb;
  const app = getAdminApp();
  if (!app) return null;
  const instance = getFirestore(app);
  try {
    instance.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Firestore instance settings already applied in warm serverless runtime
  }
  cachedDefaultDb = instance;
  return cachedDefaultDb;
}

export function getLegacyNamedAdminDb(): Firestore | null {
  if (cachedLegacyNamedDb) return cachedLegacyNamedDb;
  const app = getAdminApp();
  if (!app) return null;
  try {
    const instance = getFirestore(app, LEGACY_NAMED_DATABASE_ID);
    try {
      instance.settings({ ignoreUndefinedProperties: true });
    } catch {
      // Firestore instance settings already applied
    }
    cachedLegacyNamedDb = instance;
    return cachedLegacyNamedDb;
  } catch (err) {
    console.error(
      `[firebase-admin] Failed to initialize named database "${LEGACY_NAMED_DATABASE_ID}":`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

/**
 * Returns the Firestore Admin handle for an exact database ID.
 * NEVER silently falls back to "(default)" if the named database cannot be initialized.
 */
export function getAdminDbForId(
  databaseId: string,
  options?: { strict?: boolean }
): Firestore | null {
  const cleaned = String(databaseId || "").trim();
  if (!isConfiguredDatabaseId(cleaned)) {
    if (options?.strict) {
      throw new InvalidDatabaseIdError(cleaned);
    }
    return null;
  }
  if (cleaned === LEGACY_NAMED_DATABASE_ID) {
    return getLegacyNamedAdminDb();
  }
  return getDefaultAdminDb();
}

export function getAdminDb(preferredDbId?: string | null): Firestore | null {
  if (preferredDbId !== undefined && preferredDbId !== null && String(preferredDbId).trim() !== "") {
    const cleaned = String(preferredDbId).trim();
    if (!isConfiguredDatabaseId(cleaned)) {
      return null;
    }
    return getAdminDbForId(cleaned);
  }
  const targetDbId = getActiveAdminDatabaseId();
  return getAdminDbForId(targetDbId);
}

export function getAuthoritativeAdminDb(): Firestore | null {
  return getAdminDbForId(getAuthoritativePrimaryDatabaseId());
}

export function getSecondaryReplicaAdminDb(): Firestore | null {
  return getAdminDbForId(getSecondaryReplicaDatabaseId());
}

export function getAdminDbPair(): {
  primaryDbId: ConfiguredDatabaseId;
  secondaryDbId: ConfiguredDatabaseId;
  primaryDb: Firestore | null;
  secondaryDb: Firestore | null;
} {
  const primaryDbId = getAuthoritativePrimaryDatabaseId();
  const secondaryDbId = getSecondaryReplicaDatabaseId();
  return {
    primaryDbId,
    secondaryDbId,
    primaryDb: getAdminDbForId(primaryDbId),
    secondaryDb: getAdminDbForId(secondaryDbId),
  };
}

export function getAdminDatabases(): Firestore[] {
  const active = getAdminDb();
  return active ? [active] : [];
}

export function getAllAdminDbs(): Firestore[] {
  return getAdminDatabases();
}

// Proxied exports preserve compatibility with existing API and Netlify function imports.
export const adminAuth = new Proxy({} as Auth, {
  get(_, prop) {
    const auth = getAdminAuth();
    if (!auth) {
      throw new Error("Firebase Admin Auth is not configured. Check the Netlify Firebase Admin environment variables.");
    }
    const val = (auth as any)[prop];
    return typeof val === "function" ? val.bind(auth) : val;
  },
});

export const adminDb = new Proxy({} as Firestore, {
  get(_, prop) {
    const activeId = getActiveAdminDatabaseId();
    const db = getAdminDbForId(activeId);
    if (!db) {
      throw new DatabaseUnavailableError(
        activeId,
        "Check Firebase Admin credentials and database configuration."
      );
    }
    const val = (db as any)[prop];
    return typeof val === "function" ? val.bind(db) : val;
  },
});

export const hasAdminAuth = (): boolean => getAdminAuth() !== null;
export const hasAdminDb = (): boolean => getAdminDb() !== null;
