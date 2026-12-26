import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  hasAdminAuth,
  hasAdminDb,
} from "../../api/_lib/firebase-admin.ts";
import { CURATED_EMAIL_MEDIA_LIBRARY } from "../../api/_lib/email-templates.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

const PLATFORM_ADMIN_ROLES = new Set([
  "admin",
  "super_admin",
  "superadmin",
  "education_admin",
  "finance_admin",
  "billing_admin",
  "content_admin",
  "cms_admin",
  "services_admin",
  "marketing_admin",
  "support_admin",
  "academic_admin",
  "academic_support_admin",
  "operations_admin",
  "director",
]);

const KNOWN_PLATFORM_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
  "admin@jaystar.com",
]);

interface NormalizedMediaResult {
  id: string;
  title: string;
  url: string;
  thumbnailUrl: string;
  alt: string;
  photographer: string;
  provider: "Pexels" | "Unsplash" | "Curated Library";
  attributionUrl?: string;
}

const getBearer = (event: any) => {
  const value = event.headers?.authorization || event.headers?.Authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
};

const clean = (val: unknown, max = 100) => String(val ?? "").trim().slice(0, max);

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader((event.headers || {}) as Record<string, string | undefined>);

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }
  if (event.httpMethod !== "POST" && event.httpMethod !== "GET") {
    return json(405, { error: "Method Not Allowed" });
  }
  if (!hasAdminAuth() || !hasAdminDb()) {
    return json(503, { error: "Authentication service is unavailable." });
  }

  try {
    const token = getBearer(event);
    if (!token) {
      return json(401, { error: "Authentication required." });
    }
    const decoded = await adminAuth.verifyIdToken(token);
    const callerUid = decoded.uid;
    const callerEmail = String(decoded.email || "").trim().toLowerCase();

    const [userSnap, adminSnap] = await Promise.all([
      adminDb.collection("users").doc(callerUid).get().catch(() => null),
      adminDb.collection("admins").doc(callerUid).get().catch(() => null),
    ]);
    const userData = userSnap?.exists ? userSnap.data() || {} : {};
    const role = String(userData.role || "").trim().toLowerCase();
    const blocked = ["DISABLED", "SUSPENDED", "BANNED", "DELETED"].includes(
      String(userData.accountStatus || userData.status || "ACTIVE").toUpperCase()
    );

    const isAdmin =
      !blocked &&
      (KNOWN_PLATFORM_ADMIN_EMAILS.has(callerEmail) ||
        Boolean(adminSnap?.exists) ||
        PLATFORM_ADMIN_ROLES.has(role));

    if (!isAdmin) {
      return json(403, { error: "Administrator privileges are required to search media." });
    }

    let query = "";
    let page = 1;
    if (event.httpMethod === "GET") {
      query = clean(event.queryStringParameters?.q || "", 80);
      page = Math.min(10, Math.max(1, Number(event.queryStringParameters?.page || 1)));
    } else {
      const parsed = JSON.parse(event.body || "{}");
      query = clean(parsed.q || parsed.query || "", 80);
      page = Math.min(10, Math.max(1, Number(parsed.page || 1)));
    }

    const effectiveQuery = query || "students coding classroom technology";
    const pexelsKey = String(process.env.PEXELS_API_KEY || "").trim();
    const unsplashKey = String(process.env.UNSPLASH_ACCESS_KEY || "").trim();

    if (pexelsKey) {
      const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(effectiveQuery)}&per_page=18&page=${page}&orientation=landscape`;
      const resp = await fetch(url, {
        headers: { Authorization: pexelsKey },
      });
      if (resp.ok) {
        const data: any = await resp.json();
        const results: NormalizedMediaResult[] = (data.photos || []).map((photo: any) => ({
          id: `pexels_${photo.id}`,
          title: clean(photo.alt || effectiveQuery, 120),
          url: String(photo.src?.large2x || photo.src?.large || photo.src?.original || ""),
          thumbnailUrl: String(photo.src?.medium || photo.src?.small || photo.src?.large || ""),
          alt: clean(photo.alt || `Photo by ${photo.photographer || "Pexels"}`, 160),
          photographer: clean(photo.photographer || "Pexels Photographer", 80),
          provider: "Pexels",
          attributionUrl: String(photo.url || "https://www.pexels.com"),
        }));
        return json(200, {
          success: true,
          externalSearchConfigured: true,
          provider: "Pexels",
          query: effectiveQuery,
          page,
          results,
        });
      }
    }

    if (unsplashKey) {
      const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(effectiveQuery)}&per_page=18&page=${page}&orientation=landscape`;
      const resp = await fetch(url, {
        headers: { Authorization: `Client-ID ${unsplashKey}` },
      });
      if (resp.ok) {
        const data: any = await resp.json();
        const results: NormalizedMediaResult[] = (data.results || []).map((photo: any) => ({
          id: `unsplash_${photo.id}`,
          title: clean(photo.alt_description || photo.description || effectiveQuery, 120),
          url: String(photo.urls?.regular || photo.urls?.full || ""),
          thumbnailUrl: String(photo.urls?.small || photo.urls?.thumb || ""),
          alt: clean(photo.alt_description || `Photo by ${photo.user?.name || "Unsplash"}`, 160),
          photographer: clean(photo.user?.name || "Unsplash Photographer", 80),
          provider: "Unsplash",
          attributionUrl: String(photo.links?.html || "https://unsplash.com"),
        }));
        return json(200, {
          success: true,
          externalSearchConfigured: true,
          provider: "Unsplash",
          query: effectiveQuery,
          page,
          results,
        });
      }
    }

    // Graceful curated fallback when external stock search API key is not yet configured
    const terms = effectiveQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const matched = CURATED_EMAIL_MEDIA_LIBRARY.filter((asset) => {
      if (!query) return true;
      const hay = `${asset.title} ${asset.category} ${asset.alt} ${asset.photographer}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
    const list = (matched.length > 0 ? matched : CURATED_EMAIL_MEDIA_LIBRARY).map((asset) => ({
      id: asset.id,
      title: asset.title,
      url: asset.url,
      thumbnailUrl: asset.thumbnailUrl || asset.url,
      alt: asset.alt,
      photographer: asset.photographer,
      provider: "Curated Library" as const,
      attributionUrl: "https://www.pexels.com",
    }));

    return json(200, {
      success: true,
      externalSearchConfigured: false,
      provider: "Curated Library",
      query: effectiveQuery,
      page: 1,
      results: list,
      setupHint:
        "Live online stock photo search is ready once PEXELS_API_KEY or UNSPLASH_ACCESS_KEY is configured in Netlify environment variables. Showing curated Jaystarbliss editorial media below.",
    });
  } catch (err: any) {
    console.error("[admin-media-search] Error:", err);
    return json(500, { error: err?.message || "Failed to search online media." });
  }
};
