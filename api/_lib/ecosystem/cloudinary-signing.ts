import crypto from "node:crypto";
import {
  ECOSYSTEM_API_VERSION,
  type CloudinaryUploadScope,
  type ShowcaseMediaAsset,
  type SignedCloudinaryUploadRequest,
  type SignedCloudinaryUploadResponse,
} from "./types.ts";
import { isSafePublicHttpsUrl, sanitizePlainText } from "./security.ts";

export interface CloudinaryScopeConfig {
  scope: CloudinaryUploadScope;
  folderPrefix: string;
  uploadPreset: string;
  allowedResourceTypes: Array<"image" | "video">;
  maxImageBytes: number;
  maxVideoBytes: number;
  allowedImageMimeTypes: string[];
  allowedVideoMimeTypes: string[];
  allowedImageFormats: string[];
  allowedVideoFormats: string[];
  tagPrefix: string;
}

export interface MediaUploadOwnershipRecord {
  ownershipTrackingId: string;
  scope: CloudinaryUploadScope;
  ownerId: string;
  projectId: string | null;
  folder: string;
  uploadPreset: string;
  publicId: string;
  resourceType: "image" | "video";
  mimeType: string;
  fileSizeBytes: number;
  requestedBySystem: "build-buds" | "jaystarbliss-studios";
  requestedByActorId: string;
  createdAt: string;
}

export interface MediaUploadOwnershipStore {
  recordOwnership(record: MediaUploadOwnershipRecord): Promise<void>;
  findByPublicId(publicId: string): Promise<MediaUploadOwnershipRecord | null>;
}

export class InMemoryMediaUploadOwnershipStore implements MediaUploadOwnershipStore {
  public records = new Map<string, MediaUploadOwnershipRecord>();

  async recordOwnership(record: MediaUploadOwnershipRecord): Promise<void> {
    this.records.set(record.ownershipTrackingId, { ...record });
  }

  async findByPublicId(publicId: string): Promise<MediaUploadOwnershipRecord | null> {
    const normalized = String(publicId || "").trim().replace(/^\/+/, "");
    if (!normalized) return null;
    for (const item of this.records.values()) {
      if (String(item.publicId || "").replace(/^\/+/, "") === normalized) {
        return { ...item };
      }
    }
    return null;
  }
}

export function getCloudinaryConfig(env: NodeJS.ProcessEnv = process.env): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folders: {
    buildBudsRoot: string;
    jaystarblissRoot: string;
  };
  presets: Record<CloudinaryUploadScope, string>;
} {
  const buildBudsRoot = sanitizePlainText(env.CLOUDINARY_BUILD_BUDS_FOLDER || "build-buds", 64).replace(
    /^\/+|\/+$/g,
    ""
  );
  const jaystarblissRoot = sanitizePlainText(
    env.CLOUDINARY_JBS_FOLDER || "jaystarbliss-studios",
    64
  ).replace(/^\/+|\/+$/g, "");

  return {
    cloudName: sanitizePlainText(env.CLOUDINARY_CLOUD_NAME || "", 80),
    apiKey: sanitizePlainText(env.CLOUDINARY_API_KEY || "", 120),
    apiSecret: String(env.CLOUDINARY_API_SECRET || "").trim(),
    folders: {
      buildBudsRoot: buildBudsRoot || "build-buds",
      jaystarblissRoot: jaystarblissRoot || "jaystarbliss-studios",
    },
    presets: {
      build_buds_student_project: sanitizePlainText(
        env.CLOUDINARY_PRESET_BB_STUDENT_PROJECTS || "bb-student-projects-signed",
        80
      ),
      build_buds_profile_media: sanitizePlainText(
        env.CLOUDINARY_PRESET_BB_PROFILE_MEDIA || "bb-profile-media-signed",
        80
      ),
      jbs_showcase_media: sanitizePlainText(
        env.CLOUDINARY_PRESET_JBS_SHOWCASE || "jbs-showcase-media-signed",
        80
      ),
      jbs_official_site_media: sanitizePlainText(
        env.CLOUDINARY_PRESET_JBS_OFFICIAL_SITE || "jbs-official-site-media-signed",
        80
      ),
    },
  };
}

export function getScopeConfig(
  scope: CloudinaryUploadScope,
  env: NodeJS.ProcessEnv = process.env
): CloudinaryScopeConfig {
  const cfg = getCloudinaryConfig(env);
  const commonImages = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  const commonImageFormats = ["jpg", "jpeg", "png", "webp", "gif"];
  const commonVideos = ["video/mp4", "video/webm", "video/quicktime"];
  const commonVideoFormats = ["mp4", "webm", "mov"];

  switch (scope) {
    case "build_buds_student_project":
      return {
        scope,
        folderPrefix: `${cfg.folders.buildBudsRoot}/student-projects`,
        uploadPreset: cfg.presets.build_buds_student_project,
        allowedResourceTypes: ["image", "video"],
        maxImageBytes: 8 * 1024 * 1024,
        maxVideoBytes: 40 * 1024 * 1024,
        allowedImageMimeTypes: commonImages,
        allowedVideoMimeTypes: commonVideos,
        allowedImageFormats: commonImageFormats,
        allowedVideoFormats: commonVideoFormats,
        tagPrefix: "build-buds,student-project",
      };
    case "build_buds_profile_media":
      return {
        scope,
        folderPrefix: `${cfg.folders.buildBudsRoot}/profile-media`,
        uploadPreset: cfg.presets.build_buds_profile_media,
        allowedResourceTypes: ["image"],
        maxImageBytes: 3 * 1024 * 1024,
        maxVideoBytes: 0,
        allowedImageMimeTypes: ["image/jpeg", "image/png", "image/webp"],
        allowedVideoMimeTypes: [],
        allowedImageFormats: ["jpg", "jpeg", "png", "webp"],
        allowedVideoFormats: [],
        tagPrefix: "build-buds,profile-media",
      };
    case "jbs_showcase_media":
      return {
        scope,
        folderPrefix: `${cfg.folders.jaystarblissRoot}/showcase`,
        uploadPreset: cfg.presets.jbs_showcase_media,
        allowedResourceTypes: ["image", "video"],
        maxImageBytes: 12 * 1024 * 1024,
        maxVideoBytes: 60 * 1024 * 1024,
        allowedImageMimeTypes: commonImages,
        allowedVideoMimeTypes: commonVideos,
        allowedImageFormats: commonImageFormats,
        allowedVideoFormats: commonVideoFormats,
        tagPrefix: "jaystarbliss-studios,showcase",
      };
    case "jbs_official_site_media":
      return {
        scope,
        folderPrefix: `${cfg.folders.jaystarblissRoot}/official-site`,
        uploadPreset: cfg.presets.jbs_official_site_media,
        allowedResourceTypes: ["image", "video"],
        maxImageBytes: 12 * 1024 * 1024,
        maxVideoBytes: 60 * 1024 * 1024,
        allowedImageMimeTypes: commonImages,
        allowedVideoMimeTypes: commonVideos,
        allowedImageFormats: commonImageFormats,
        allowedVideoFormats: commonVideoFormats,
        tagPrefix: "jaystarbliss-studios,official-site",
      };
  }
}

/**
 * Computes Cloudinary's official signed upload signature (SHA-1 over sorted non-empty params + apiSecret).
 * Secret never leaves the server.
 */
export function computeCloudinarySignature(
  paramsToSign: Record<string, string | number>,
  apiSecret: string
): string {
  const canonical = Object.keys(paramsToSign)
    .filter((key) => {
      const val = paramsToSign[key];
      return val !== undefined && val !== null && String(val).trim() !== "";
    })
    .sort()
    .map((key) => `${key}=${paramsToSign[key]}`)
    .join("&");

  return crypto
    .createHash("sha1")
    .update(`${canonical}${apiSecret}`, "utf8")
    .digest("hex");
}

function sanitizeSegment(raw: string, maxLen = 40): string {
  const cleaned = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, maxLen);
  return cleaned || "asset";
}

export async function generateSignedCloudinaryUpload(params: {
  request: SignedCloudinaryUploadRequest;
  requestedBySystem: "build-buds" | "jaystarbliss-studios";
  requestedByActorId: string;
  ownershipStore: MediaUploadOwnershipStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; data: SignedCloudinaryUploadResponse }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const cfg = getCloudinaryConfig(env);

  if (!cfg.cloudName || !cfg.apiKey || !cfg.apiSecret) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: "CLOUDINARY_SIGNING_NOT_CONFIGURED",
      message: "Server-side Cloudinary signing credentials are not configured.",
    };
  }

  const scopeCfg = getScopeConfig(params.request.scope, env);
  if (!scopeCfg) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_UPLOAD_SCOPE",
      message: "Unsupported Cloudinary upload scope.",
    };
  }

  const resourceType = params.request.resourceType;
  if (!scopeCfg.allowedResourceTypes.includes(resourceType)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "RESOURCE_TYPE_NOT_PERMITTED",
      message: `Resource type '${resourceType}' is not permitted for scope '${scopeCfg.scope}'.`,
    };
  }

  const mimeType = String(params.request.mimeType || "").trim().toLowerCase();
  const allowedMimes =
    resourceType === "image" ? scopeCfg.allowedImageMimeTypes : scopeCfg.allowedVideoMimeTypes;
  const allowedFormats =
    resourceType === "image" ? scopeCfg.allowedImageFormats : scopeCfg.allowedVideoFormats;
  const maxBytes = resourceType === "image" ? scopeCfg.maxImageBytes : scopeCfg.maxVideoBytes;

  if (!allowedMimes.includes(mimeType)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "FILE_TYPE_NOT_PERMITTED",
      message: `MIME type '${mimeType || "unknown"}' is not permitted for this upload.`,
    };
  }

  const fileSizeBytes = Number(params.request.fileSizeBytes);
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > maxBytes) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "FILE_SIZE_OUT_OF_RANGE",
      message: `File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))}MB.`,
    };
  }

  const ownerSlug = sanitizeSegment(params.request.ownerId, 36);
  const projectSlug = params.request.projectId ? sanitizeSegment(params.request.projectId, 36) : null;
  const folder = projectSlug
    ? `${scopeCfg.folderPrefix}/${ownerSlug}/${projectSlug}`
    : `${scopeCfg.folderPrefix}/${ownerSlug}`;

  const uniqueSuffix = crypto.randomBytes(8).toString("hex");
  const publicId = `${ownerSlug}_${Date.now()}_${uniqueSuffix}`;
  const timestamp = Math.floor(now.getTime() / 1000);
  const ownershipTrackingId = `media_${crypto.randomBytes(10).toString("hex")}`;
  const context = [
    `owner_id=${ownerSlug}`,
    `scope=${scopeCfg.scope}`,
    `system=${params.requestedBySystem}`,
    `tracking_id=${ownershipTrackingId}`,
    ...(projectSlug ? [`project_id=${projectSlug}`] : []),
  ].join("|");
  const tags = `${scopeCfg.tagPrefix},owner_${ownerSlug}`;

  const paramsToSign: Record<string, string | number> = {
    allowed_formats: allowedFormats.join(","),
    context,
    folder,
    public_id: publicId,
    tags,
    timestamp,
    upload_preset: scopeCfg.uploadPreset,
  };

  const signature = computeCloudinarySignature(paramsToSign, cfg.apiSecret);

  await params.ownershipStore.recordOwnership({
    ownershipTrackingId,
    scope: scopeCfg.scope,
    ownerId: sanitizePlainText(params.request.ownerId, 128),
    projectId: params.request.projectId ? sanitizePlainText(params.request.projectId, 128) : null,
    folder,
    uploadPreset: scopeCfg.uploadPreset,
    publicId: `${folder}/${publicId}`,
    resourceType,
    mimeType,
    fileSizeBytes,
    requestedBySystem: params.requestedBySystem,
    requestedByActorId: sanitizePlainText(params.requestedByActorId, 128),
    createdAt: now.toISOString(),
  });

  return {
    ok: true,
    data: {
      apiVersion: ECOSYSTEM_API_VERSION,
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/${resourceType}/upload`,
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      timestamp,
      signature,
      folder,
      uploadPreset: scopeCfg.uploadPreset,
      publicId,
      resourceType,
      allowedFormats,
      maxFileSizeBytes: maxBytes,
      context,
      tags,
      ownershipTrackingId,
    },
  };
}

/**
 * Validates that a Build Buds Cloudinary asset reference is safe and permitted to be reused directly
 * when publishing into the Jaystarbliss Studios Showcase without unnecessary duplicate uploads.
 */
export function validateBuildBudsReusableMediaAsset(
  asset: Partial<ShowcaseMediaAsset>,
  env: NodeJS.ProcessEnv = process.env
): { ok: true; normalized: ShowcaseMediaAsset } | { ok: false; errorCode: string; message: string } {
  const cfg = getCloudinaryConfig(env);
  const secureUrl = sanitizePlainText(asset.secureUrl || "", 1500);
  const publicId = sanitizePlainText(asset.publicId || "", 400).replace(/^\/+/, "");
  const resourceType = asset.resourceType === "video" ? "video" : "image";

  if (!secureUrl || !isSafePublicHttpsUrl(secureUrl, { allowedHosts: ["res.cloudinary.com"] })) {
    return {
      ok: false,
      errorCode: "INVALID_MEDIA_URL",
      message: "Media URL must be a valid HTTPS res.cloudinary.com asset URL.",
    };
  }

  if (cfg.cloudName) {
    const parsed = new URL(secureUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments[0] !== cfg.cloudName) {
      return {
        ok: false,
        errorCode: "UNAPPROVED_CLOUDINARY_ACCOUNT",
        message: "Media asset does not belong to the shared Jaystarbliss Cloudinary environment.",
      };
    }
  }

  const allowedPrefixes = [
    `${cfg.folders.buildBudsRoot}/`,
    `${cfg.folders.jaystarblissRoot}/`,
  ];
  if (!publicId || !allowedPrefixes.some((p) => publicId.startsWith(p))) {
    return {
      ok: false,
      errorCode: "UNAPPROVED_MEDIA_FOLDER",
      message: `Cloudinary publicId must reside under '${cfg.folders.buildBudsRoot}/' or '${cfg.folders.jaystarblissRoot}/'.`,
    };
  }

  if (asset.ownershipVerified !== true) {
    return {
      ok: false,
      errorCode: "MEDIA_OWNERSHIP_UNVERIFIED",
      message: "Media asset ownership must be verified before showcase submission or publication.",
    };
  }

  if (asset.publicUseConsentVerified !== true) {
    return {
      ok: false,
      errorCode: "MEDIA_PUBLIC_CONSENT_REQUIRED",
      message: "Media asset must have verified public-use consent before showcase submission or publication.",
    };
  }

  return {
    ok: true,
    normalized: {
      secureUrl,
      publicId,
      resourceType,
      width: typeof asset.width === "number" ? asset.width : null,
      height: typeof asset.height === "number" ? asset.height : null,
      format: sanitizePlainText(asset.format || "", 20) || null,
      altText: sanitizePlainText(asset.altText || "", 240) || null,
      ownershipVerified: true,
      publicUseConsentVerified: true,
    },
  };
}

/**
 * Verifies a reusable Cloudinary asset against BOTH structural URL/folder checks AND
 * the authoritative server-side `ecosystemMediaUploads` ownership record (fail closed).
 */
export async function verifyShowcaseMediaOwnership(params: {
  asset: Partial<ShowcaseMediaAsset>;
  ownershipStore: MediaUploadOwnershipStore;
  expectedOwnerIds?: Array<string | null | undefined>;
  expectedProjectId?: string | null;
  env?: NodeJS.ProcessEnv;
}): Promise<
  | { ok: true; normalized: ShowcaseMediaAsset; ownershipRecord: MediaUploadOwnershipRecord }
  | { ok: false; errorCode: string; message: string }
> {
  const structural = validateBuildBudsReusableMediaAsset(params.asset, params.env);
  if ("errorCode" in structural) {
    return structural;
  }

  const record = await params.ownershipStore.findByPublicId(structural.normalized.publicId);
  if (!record) {
    return {
      ok: false,
      errorCode: "MEDIA_OWNERSHIP_RECORD_NOT_FOUND",
      message: `Cloudinary asset '${structural.normalized.publicId}' has no verified server-side upload ownership record.`,
    };
  }

  if (record.resourceType !== structural.normalized.resourceType) {
    return {
      ok: false,
      errorCode: "MEDIA_OWNERSHIP_MISMATCH",
      message: "Media asset resourceType does not match its recorded upload ownership metadata.",
    };
  }

  // Build Buds uploads must match the submitting student owner & project (when tracked)
  if (record.requestedBySystem === "build-buds") {
    const cleanOwners = (params.expectedOwnerIds || [])
      .map((id) => sanitizePlainText(id || "", 128))
      .filter(Boolean);
    if (cleanOwners.length > 0 && !cleanOwners.includes(record.ownerId)) {
      return {
        ok: false,
        errorCode: "MEDIA_OWNERSHIP_MISMATCH",
        message: "Media asset ownership record does not match the attributed student.",
      };
    }

    const cleanProjectId = sanitizePlainText(params.expectedProjectId || "", 128);
    if (cleanProjectId && record.projectId && record.projectId !== cleanProjectId) {
      return {
        ok: false,
        errorCode: "MEDIA_OWNERSHIP_MISMATCH",
        message: "Media asset ownership record does not match the submitted Build Buds project.",
      };
    }
  }

  return {
    ok: true,
    normalized: structural.normalized,
    ownershipRecord: record,
  };
}
