import crypto from "node:crypto";
import {
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type BuildBudsCommunityStatistics,
  type BuildBudsCommunityStatisticsMetrics,
} from "./types.ts";
import {
  getBuildBudsServiceKeys,
  isSafePublicHttpsUrl,
  sanitizePlainText,
  signServiceRequest,
} from "./security.ts";

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  if (!value) return fallback;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? fallback : new Date(parsed).toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  return fallback;
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0 && Math.floor(val) === val;
}

/**
 * Strictly validates the V1.1 Build Buds Community Statistics aggregate schema.
 * Returns null if required fields are missing or malformed (never fabricates zero/dummy metrics).
 */
export function parseBuildBudsCommunityStatisticsPayload(
  raw: unknown,
  fallbackGeneratedAt: string
): BuildBudsCommunityStatisticsMetrics | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, any>;
  const m = (root.statistics || root.metrics || root) as Record<string, any>;
  if (!m || typeof m !== "object") return null;

  if (!isNonNegativeInt(m.registeredBuilders) || !isNonNegativeInt(m.verifiedJaystarblissBuilders)) {
    return null;
  }

  const ab = m.activeBuilders;
  if (!ab || typeof ab !== "object" || !isNonNegativeInt(ab.count) || !isNonNegativeInt(ab.windowDays)) {
    return null;
  }

  const pp = m.publishedProjects;
  if (
    !pp ||
    typeof pp !== "object" ||
    !isNonNegativeInt(pp.total) ||
    !isNonNegativeInt(pp.publicCount) ||
    !isNonNegativeInt(pp.privateHubCount)
  ) {
    return null;
  }

  const as = m.approvedShowcases;
  if (
    !as ||
    typeof as !== "object" ||
    !isNonNegativeInt(as.submittedCount) ||
    !isNonNegativeInt(as.approvedCount) ||
    !isNonNegativeInt(as.publishedCount)
  ) {
    return null;
  }

  const sp = m.schoolParticipation;
  if (
    !sp ||
    typeof sp !== "object" ||
    !isNonNegativeInt(sp.syncedApprovedSchoolsCount) ||
    !isNonNegativeInt(sp.activeParticipatingSchoolsCount) ||
    !isNonNegativeInt(sp.schoolLinkedBuildersCount)
  ) {
    return null;
  }

  const parsed: BuildBudsCommunityStatisticsMetrics = {
    registeredBuilders: m.registeredBuilders,
    verifiedJaystarblissBuilders: m.verifiedJaystarblissBuilders,
    activeBuilders: {
      count: ab.count,
      windowDays: ab.windowDays,
    },
    publishedProjects: {
      total: pp.total,
      publicCount: pp.publicCount,
      privateHubCount: pp.privateHubCount,
    },
    approvedShowcases: {
      submittedCount: as.submittedCount,
      approvedCount: as.approvedCount,
      publishedCount: as.publishedCount,
    },
    schoolParticipation: {
      syncedApprovedSchoolsCount: sp.syncedApprovedSchoolsCount,
      activeParticipatingSchoolsCount: sp.activeParticipatingSchoolsCount,
      schoolLinkedBuildersCount: sp.schoolLinkedBuildersCount,
    },
    generatedAt: normalizeIsoTimestamp(m.generatedAt || root.generatedAt, fallbackGeneratedAt),
  };

  if (isNonNegativeInt(m.activeDiscussionsCount)) {
    parsed.activeDiscussionsCount = m.activeDiscussionsCount;
  }
  if (isNonNegativeInt(m.pendingModerationCount)) {
    parsed.pendingModerationCount = m.pendingModerationCount;
  }

  return parsed;
}

export type StatisticsFetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * Fetches live aggregate Build Buds Community Statistics for the Jaystarbliss Admin Center
 * using canonical V1.1 HMAC-SHA256 service authentication.
 * Strictly returns `available: false, metrics: null` when unconfigured, unreachable, or malformed —
 * NEVER fabricates missing statistics.
 */
export async function fetchBuildBudsCommunityStatistics(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn?: StatisticsFetchFn
): Promise<BuildBudsCommunityStatistics> {
  const fetchedAt = new Date().toISOString();
  const statsUrl = String(
    env.BUILD_BUDS_COMMUNITY_STATISTICS_URL || env.BUILD_BUDS_COMMUNITY_OVERVIEW_URL || ""
  ).trim();
  const { current: serviceKey } = getBuildBudsServiceKeys(env);

  if (!statsUrl) {
    return {
      available: false,
      status: "UNCONFIGURED",
      fetchedAt,
      sourceUrl: null,
      errorMessage:
        "BUILD_BUDS_COMMUNITY_STATISTICS_URL is not configured yet. Configure the Build Buds statistics endpoint to verify live communication.",
      metrics: null,
    };
  }

  if (!serviceKey) {
    return {
      available: false,
      status: "UNCONFIGURED",
      fetchedAt,
      sourceUrl: null,
      errorMessage:
        "BUILD_BUDS_API_KEY (and BUILD_BUDS_KEY_ID) must be configured to authenticate live Build Buds statistics requests.",
      metrics: null,
    };
  }

  if (!isSafePublicHttpsUrl(statsUrl, { allowHttpLocalhost: env.NODE_ENV === "test" })) {
    return {
      available: false,
      status: "UNAVAILABLE",
      fetchedAt,
      sourceUrl: null,
      errorMessage: "Configured Build Buds Community Statistics URL failed HTTPS validation.",
      metrics: null,
    };
  }

  try {
    const parsed = new URL(statsUrl);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = `stats_${crypto.randomBytes(12).toString("hex")}`;
    const signature = signServiceRequest({
      secret: serviceKey.secret,
      method: "GET",
      path: parsed.pathname,
      timestamp,
      nonce,
      rawBody: "",
      serviceId: ECOSYSTEM_SOURCE_SYSTEM,
      keyId: serviceKey.keyId,
    });

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-JBS-API-Version": ECOSYSTEM_API_VERSION,
      "X-JBS-Service-Id": ECOSYSTEM_SOURCE_SYSTEM,
      "X-JBS-Key-Id": serviceKey.keyId,
      "X-JBS-Timestamp": timestamp,
      "X-JBS-Nonce": nonce,
      "X-JBS-Signature": signature,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const doFetch: StatisticsFetchFn =
      fetchFn ||
      ((url, init) =>
        fetch(url, init).then((res) => ({
          ok: res.ok,
          status: res.status,
          json: () => res.json(),
        })));

    try {
      const res = await doFetch(statsUrl, { method: "GET", headers, signal: controller.signal });
      if (!res.ok) {
        return {
          available: false,
          status: "UNAVAILABLE",
          fetchedAt,
          sourceUrl: parsed.origin,
          errorMessage: `Build Buds Community Statistics API returned HTTP ${res.status}.`,
          metrics: null,
        };
      }

      const data = await res.json().catch(() => null);
      const validated = parseBuildBudsCommunityStatisticsPayload(data, fetchedAt);
      if (!validated) {
        return {
          available: false,
          status: "UNAVAILABLE",
          fetchedAt,
          sourceUrl: parsed.origin,
          errorMessage:
            "Build Buds Community Statistics returned an incompatible or incomplete response schema.",
          metrics: null,
        };
      }

      return {
        available: true,
        status: "LIVE",
        fetchedAt,
        sourceUrl: parsed.origin,
        errorMessage: null,
        metrics: validated,
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: any) {
    return {
      available: false,
      status: "UNAVAILABLE",
      fetchedAt,
      sourceUrl: null,
      errorMessage: sanitizePlainText(
        err?.message || "Unable to reach Build Buds Community Statistics API.",
        220
      ),
      metrics: null,
    };
  }
}

/**
 * Truthfully computes Jaystarbliss <-> Build Buds integration health status.
 * NEVER reports CONNECTED merely because credentials exist — requires verified live authenticated communication.
 */
export function computeTruthfulIntegrationStatus(params: {
  serviceAuthReady: boolean;
  webhookReady: boolean;
  cloudinarySigningReady: boolean;
  liveStatisticsVerified: boolean;
}): "CONNECTED" | "DEGRADED" | "PARTIALLY_CONFIGURED" | "NOT_CONFIGURED" {
  if (params.serviceAuthReady && params.webhookReady && params.liveStatisticsVerified) {
    return "CONNECTED";
  }
  if (params.serviceAuthReady && params.webhookReady) {
    return "DEGRADED";
  }
  if (params.serviceAuthReady || params.webhookReady || params.cloudinarySigningReady) {
    return "PARTIALLY_CONFIGURED";
  }
  return "NOT_CONFIGURED";
}
