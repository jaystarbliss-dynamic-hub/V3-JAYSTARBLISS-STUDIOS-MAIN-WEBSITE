import crypto from "node:crypto";
import {
  BUILD_BUDS_APP_ID,
  ECOSYSTEM_API_VERSION,
  ECOSYSTEM_SOURCE_SYSTEM,
  type ShowcaseAuditEntry,
  type ShowcaseMediaAsset,
  type ShowcaseSubmissionRecord,
  type ShowcaseSubmissionStatus,
  type ShowcaseSubmissionStatusResponse,
} from "./types.ts";
import {
  isSafePublicHttpsUrl,
  sanitizePlainText,
  sha256Hex,
} from "./security.ts";
import {
  verifyShowcaseMediaOwnership,
  type MediaUploadOwnershipStore,
} from "./cloudinary-signing.ts";

export interface ShowcaseSubmissionIntakePayload {
  sourceProjectId: string;
  sourceProjectUrl: string;
  title: string;
  description: string;
  category?: string;
  techStack?: string[];
  liveUrl?: string | null;
  embedUrl?: string | null;
  githubUrl?: string | null;
  student: {
    jaystarblissStudentId?: string | null;
    pseudonymousId?: string | null;
    displayName: string;
    attributionLabel?: string | null;
    schoolId?: string | null;
    schoolName?: string | null;
    studentType?: "SCHOOL_STUDENT" | "PRIVATE_STUDENT";
    publicityPreference?: "FULL_NAME" | "FIRST_NAME_INITIAL" | "PSEUDONYM";
  };
  publicityConsent: {
    verified: boolean;
    consentReference?: string | null;
    consentCapturedAt?: string | null;
    guardianApproved?: boolean;
  };
  media: Array<Partial<ShowcaseMediaAsset>>;
  submittedBy: {
    adminId: string;
    adminName: string;
    adminEmail?: string | null;
  };
  editorialNotes?: string;
}

export type AtomicCreateSubmissionResult =
  | { status: "CREATED" }
  | { status: "DUPLICATE_IDEMPOTENCY"; existing: ShowcaseSubmissionRecord }
  | { status: "DUPLICATE_PROJECT"; existing: ShowcaseSubmissionRecord };

export interface ShowcaseSubmissionStore {
  findBySourceProjectId(sourceProjectId: string): Promise<ShowcaseSubmissionRecord | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<ShowcaseSubmissionRecord | null>;
  getById(submissionId: string): Promise<ShowcaseSubmissionRecord | null>;
  createSubmissionAtomically(record: ShowcaseSubmissionRecord): Promise<AtomicCreateSubmissionResult>;
  saveSubmission(record: ShowcaseSubmissionRecord): Promise<void>;
  listSubmissions(status?: ShowcaseSubmissionStatus | "all"): Promise<ShowcaseSubmissionRecord[]>;
  publishToExistingPortfolio(params: {
    submission: ShowcaseSubmissionRecord;
    portfolioDoc: Record<string, unknown>;
    existingPortfolioId?: string | null;
  }): Promise<{ portfolioId: string }>;
  writeAdminAuditLog(entry: Record<string, unknown>): Promise<void>;
}

export class InMemoryShowcaseSubmissionStore implements ShowcaseSubmissionStore {
  public submissions = new Map<string, ShowcaseSubmissionRecord>();
  public portfolio = new Map<string, Record<string, unknown>>();
  public auditLogs: Array<Record<string, unknown>> = [];

  async findBySourceProjectId(sourceProjectId: string): Promise<ShowcaseSubmissionRecord | null> {
    for (const item of this.submissions.values()) {
      if (item.sourceProjectId === sourceProjectId) return { ...item };
    }
    return null;
  }

  async findByIdempotencyKey(idempotencyKey: string): Promise<ShowcaseSubmissionRecord | null> {
    for (const item of this.submissions.values()) {
      if (item.idempotencyKey === idempotencyKey) return { ...item };
    }
    return null;
  }

  async getById(submissionId: string): Promise<ShowcaseSubmissionRecord | null> {
    const found = this.submissions.get(submissionId);
    return found ? { ...found, auditHistory: [...found.auditHistory] } : null;
  }

  async createSubmissionAtomically(
    record: ShowcaseSubmissionRecord
  ): Promise<AtomicCreateSubmissionResult> {
    for (const item of this.submissions.values()) {
      if (item.idempotencyKey === record.idempotencyKey) {
        return { status: "DUPLICATE_IDEMPOTENCY", existing: { ...item } };
      }
    }
    for (const item of this.submissions.values()) {
      if (item.sourceProjectId === record.sourceProjectId && item.status !== "rejected") {
        return { status: "DUPLICATE_PROJECT", existing: { ...item } };
      }
    }
    this.submissions.set(record.id, { ...record, auditHistory: [...record.auditHistory] });
    return { status: "CREATED" };
  }

  async saveSubmission(record: ShowcaseSubmissionRecord): Promise<void> {
    this.submissions.set(record.id, { ...record, auditHistory: [...record.auditHistory] });
  }

  async listSubmissions(status?: ShowcaseSubmissionStatus | "all"): Promise<ShowcaseSubmissionRecord[]> {
    return Array.from(this.submissions.values())
      .filter((item) => (!status || status === "all" ? true : item.status === status))
      .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  }

  async publishToExistingPortfolio(params: {
    submission: ShowcaseSubmissionRecord;
    portfolioDoc: Record<string, unknown>;
    existingPortfolioId?: string | null;
  }): Promise<{ portfolioId: string }> {
    const portfolioId = params.existingPortfolioId || `portfolio_bb_${params.submission.sourceProjectId}`;
    this.portfolio.set(portfolioId, { id: portfolioId, ...params.portfolioDoc });
    return { portfolioId };
  }

  async writeAdminAuditLog(entry: Record<string, unknown>): Promise<void> {
    this.auditLogs.push(entry);
  }
}

export function slugifyPortfolioTitle(title: string, fallbackId: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "")
    .slice(0, 72);
  return base || `build-buds-${fallbackId.slice(0, 12)}`;
}

export function buildPublishedShowcaseUrl(
  slug: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const origin = String(env.PUBLIC_APP_URL || "https://jaystarblissstudios.com")
    .trim()
    .replace(/\/+$/, "");
  return `${origin}/portfolio/${encodeURIComponent(slug)}`;
}

export function buildSafeStudentAttribution(student: ShowcaseSubmissionRecord["student"]): string {
  const explicit = sanitizePlainText(student.attributionLabel || "", 120);
  if (explicit) return explicit;
  const display = sanitizePlainText(student.displayName || "Jaystarbliss Scholar", 120);
  if (student.publicityPreference === "FIRST_NAME_INITIAL") {
    const parts = display.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]} ${parts[1].charAt(0).toUpperCase()}.`;
    }
  }
  return display;
}

/**
 * Projects a showcase submission record into the strictly minimal public-status contract
 * returned by `GET /api/v1/integrations/build-buds/showcase-submissions/:submissionId`
 * and emitted in `showcase.status_updated` webhooks.
 */
export function projectShowcaseSubmissionStatus(
  record: ShowcaseSubmissionRecord,
  env: NodeJS.ProcessEnv = process.env
): ShowcaseSubmissionStatusResponse {
  const reviewerResponse =
    record.reviewDecisionReason ||
    (record.status === "changes_requested" || record.status === "rejected"
      ? record.editorialNotes || null
      : null);

  const response: ShowcaseSubmissionStatusResponse = {
    apiVersion: ECOSYSTEM_API_VERSION,
    submissionId: record.id,
    sourceProjectId: record.sourceProjectId,
    status: record.status,
    reviewerResponse: reviewerResponse ? sanitizePlainText(reviewerResponse, 500) : null,
    updatedAt: record.updatedAt,
  };

  if (record.status === "published") {
    const slug =
      record.publishedPortfolioSlug ||
      slugifyPortfolioTitle(record.editorialTitle || record.title, record.sourceProjectId);
    response.publishedUrl = record.publishedUrl || buildPublishedShowcaseUrl(slug, env);
    response.publishedAt = record.publishedAt || record.updatedAt;
  }

  return response;
}

/**
 * Ingests a showcase submission forwarded by Build Buds admin.
 * Strictly validates consent, media ownership records, source URL, prevents duplicates atomically,
 * and ALWAYS stores with status `pending_review` (NEVER auto-publishes).
 */
export async function ingestBuildBudsShowcaseSubmission(params: {
  payload: Partial<ShowcaseSubmissionIntakePayload>;
  idempotencyKeyHeader?: string | null;
  store: ShowcaseSubmissionStore;
  mediaOwnershipStore: MediaUploadOwnershipStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; statusCode: number; deduplicated: boolean; submission: ShowcaseSubmissionRecord }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const p = params.payload || {};

  const sourceProjectId = sanitizePlainText(p.sourceProjectId || "", 128);
  const sourceProjectUrl = sanitizePlainText(p.sourceProjectUrl || "", 1024);
  const title = sanitizePlainText(p.title || "", 160);
  const description = sanitizePlainText(p.description || "", 4000);

  if (!sourceProjectId || !title || !description) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SUBMISSION_PAYLOAD",
      message: "sourceProjectId, title, and description are required.",
    };
  }

  const allowedProjectHosts = ["buildbuds.jaystarblissstudios.com"];
  if (env.BUILD_BUDS_BASE_URL) {
    try {
      allowedProjectHosts.push(new URL(env.BUILD_BUDS_BASE_URL).hostname.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }

  if (
    !sourceProjectUrl ||
    !isSafePublicHttpsUrl(sourceProjectUrl, {
      allowedHosts: allowedProjectHosts,
      allowHttpLocalhost: env.NODE_ENV === "test",
    })
  ) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "INVALID_SOURCE_PROJECT_URL",
      message: "sourceProjectUrl must point to an approved Build Buds HTTPS origin.",
    };
  }

  if (!p.publicityConsent || p.publicityConsent.verified !== true) {
    return {
      ok: false,
      statusCode: 422,
      errorCode: "PUBLICITY_CONSENT_REQUIRED",
      message: "Verified student publicity consent is required before submitting a project for Showcase review.",
    };
  }

  if (
    !p.submittedBy ||
    !sanitizePlainText(p.submittedBy.adminId || "", 128) ||
    !sanitizePlainText(p.submittedBy.adminName || "", 120)
  ) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "SUBMITTING_ADMIN_REQUIRED",
      message: "Submitting Build Buds administrator details are required.",
    };
  }

  if (!p.student || !sanitizePlainText(p.student.displayName || "", 120)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "STUDENT_ATTRIBUTION_REQUIRED",
      message: "Student display name and attribution metadata are required.",
    };
  }

  const rawMedia = Array.isArray(p.media) ? p.media : [];
  if (rawMedia.length === 0 || rawMedia.length > 10) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "MEDIA_ASSETS_REQUIRED",
      message: "Between 1 and 10 verified Cloudinary media assets are required.",
    };
  }

  const expectedOwnerIds = [
    p.student.jaystarblissStudentId,
    p.student.pseudonymousId,
  ];
  const validatedMedia: ShowcaseMediaAsset[] = [];
  for (const item of rawMedia) {
    const check = await verifyShowcaseMediaOwnership({
      asset: item,
      ownershipStore: params.mediaOwnershipStore,
      expectedOwnerIds,
      expectedProjectId: sourceProjectId,
      env,
    });
    if ("errorCode" in check) {
      return {
        ok: false,
        statusCode: 422,
        errorCode: check.errorCode,
        message: check.message,
      };
    }
    validatedMedia.push(check.normalized);
  }

  const idempotencyKey =
    sanitizePlainText(params.idempotencyKeyHeader || "", 128) ||
    `bb_showcase_${sha256Hex(`${BUILD_BUDS_APP_ID}:${sourceProjectId}`).slice(0, 24)}`;

  const liveUrl = p.liveUrl && isSafePublicHttpsUrl(p.liveUrl) ? sanitizePlainText(p.liveUrl, 1024) : null;
  const embedUrl = p.embedUrl && isSafePublicHttpsUrl(p.embedUrl) ? sanitizePlainText(p.embedUrl, 1024) : null;
  const githubUrl = p.githubUrl && isSafePublicHttpsUrl(p.githubUrl) ? sanitizePlainText(p.githubUrl, 1024) : null;

  const studentPref =
    p.student.publicityPreference === "FIRST_NAME_INITIAL" ||
    p.student.publicityPreference === "PSEUDONYM"
      ? p.student.publicityPreference
      : "FULL_NAME";

  const studentMeta: ShowcaseSubmissionRecord["student"] = {
    jaystarblissStudentId: sanitizePlainText(p.student.jaystarblissStudentId || "", 128) || null,
    pseudonymousId: sanitizePlainText(p.student.pseudonymousId || "", 128) || null,
    displayName: sanitizePlainText(p.student.displayName, 120),
    attributionLabel: sanitizePlainText(p.student.attributionLabel || "", 120),
    schoolId: sanitizePlainText(p.student.schoolId || "", 128) || null,
    schoolName: sanitizePlainText(p.student.schoolName || "", 180) || null,
    studentType: p.student.studentType === "SCHOOL_STUDENT" ? "SCHOOL_STUDENT" : "PRIVATE_STUDENT",
    publicityPreference: studentPref,
  };
  studentMeta.attributionLabel = buildSafeStudentAttribution(studentMeta);

  const techStack = Array.isArray(p.techStack)
    ? p.techStack.map((t) => sanitizePlainText(t, 48)).filter(Boolean).slice(0, 12)
    : [];

  const submissionId = `sub_bb_${crypto.randomBytes(8).toString("hex")}`;
  const submittedBy = {
    adminId: sanitizePlainText(p.submittedBy.adminId, 128),
    adminName: sanitizePlainText(p.submittedBy.adminName, 120),
    adminEmail: sanitizePlainText(p.submittedBy.adminEmail || "", 160) || null,
  };

  const initialAudit: ShowcaseAuditEntry = {
    at: nowIso,
    action: "SUBMITTED_FOR_REVIEW",
    actorId: submittedBy.adminId,
    actorName: submittedBy.adminName,
    actorSystem: BUILD_BUDS_APP_ID,
    fromStatus: null,
    toStatus: "pending_review",
    note: sanitizePlainText(p.editorialNotes || "Forwarded from Build Buds for Jaystarbliss Showcase review.", 500),
  };

  const record: ShowcaseSubmissionRecord = {
    id: submissionId,
    idempotencyKey,
    sourceApp: BUILD_BUDS_APP_ID,
    sourceProjectId,
    sourceProjectUrl,
    title,
    description,
    editorialTitle: title,
    editorialDescription: description,
    editorialCaption: "",
    category: sanitizePlainText(p.category || "Student Innovation", 80),
    techStack,
    liveUrl,
    embedUrl,
    githubUrl,
    student: studentMeta,
    publicityConsent: {
      verified: true,
      consentReference: sanitizePlainText(p.publicityConsent.consentReference || "", 128) || null,
      consentCapturedAt: sanitizePlainText(p.publicityConsent.consentCapturedAt || nowIso, 64) || nowIso,
      guardianApproved: Boolean(p.publicityConsent.guardianApproved),
    },
    media: validatedMedia,
    submittedBy,
    submittedAt: nowIso,
    status: "pending_review", // NEVER auto-published
    editorialNotes: sanitizePlainText(p.editorialNotes || "", 1500),
    reviewDecisionReason: null,
    reviewedBy: null,
    publishedPortfolioId: null,
    publishedPortfolioSlug: null,
    publishedUrl: null,
    publishedAt: null,
    publishedBy: null,
    auditHistory: [initialAudit],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const atomicResult = await params.store.createSubmissionAtomically(record);
  if (atomicResult.status === "DUPLICATE_IDEMPOTENCY") {
    return {
      ok: true,
      statusCode: 200,
      deduplicated: true,
      submission: atomicResult.existing,
    };
  }
  if (atomicResult.status === "DUPLICATE_PROJECT") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "DUPLICATE_SHOWCASE_SUBMISSION",
      message: "This Build Buds project already has an active or published showcase submission.",
    };
  }

  return {
    ok: true,
    statusCode: 201,
    deduplicated: false,
    submission: record,
  };
}

const ALLOWED_REVIEW_TRANSITIONS: Record<ShowcaseSubmissionStatus, ShowcaseSubmissionStatus[]> = {
  pending_review: ["under_review", "changes_requested", "approved", "rejected"],
  under_review: ["under_review", "changes_requested", "approved", "rejected"],
  changes_requested: ["under_review", "approved", "rejected"],
  approved: ["under_review", "changes_requested", "approved", "rejected"],
  published: ["published"], // editorial notes only; published remains published
  rejected: ["under_review"], // allows admin reconsideration if desired
};

export async function reviewShowcaseSubmission(params: {
  submissionId: string;
  nextStatus?: Exclude<ShowcaseSubmissionStatus, "published">;
  editorialTitle?: string;
  editorialDescription?: string;
  editorialCaption?: string;
  editorialNotes?: string;
  attributionLabel?: string;
  decisionReason?: string;
  actor: { adminUid: string; adminName: string };
  store: ShowcaseSubmissionStore;
  now?: Date;
}): Promise<
  | { ok: true; statusChanged: boolean; submission: ShowcaseSubmissionRecord }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const nowIso = (params.now ?? new Date()).toISOString();
  const existing = await params.store.getById(params.submissionId);
  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "SUBMISSION_NOT_FOUND",
      message: "Showcase submission was not found.",
    };
  }

  const targetStatus: ShowcaseSubmissionStatus = params.nextStatus || existing.status;
  if (
    params.nextStatus &&
    !ALLOWED_REVIEW_TRANSITIONS[existing.status].includes(params.nextStatus)
  ) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "INVALID_STATUS_TRANSITION",
      message: `Cannot transition showcase submission from '${existing.status}' to '${params.nextStatus}'.`,
    };
  }

  if (
    (targetStatus === "changes_requested" || targetStatus === "rejected") &&
    !sanitizePlainText(params.decisionReason || params.editorialNotes || "", 500)
  ) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: "REVIEW_NOTE_REQUIRED",
      message: "Please provide a clear editorial reason when requesting changes or rejecting a submission.",
    };
  }

  const statusChanged = targetStatus !== existing.status;

  const updated: ShowcaseSubmissionRecord = {
    ...existing,
    editorialTitle:
      params.editorialTitle !== undefined
        ? sanitizePlainText(params.editorialTitle, 160) || existing.editorialTitle
        : existing.editorialTitle,
    editorialDescription:
      params.editorialDescription !== undefined
        ? sanitizePlainText(params.editorialDescription, 4000) || existing.editorialDescription
        : existing.editorialDescription,
    editorialCaption:
      params.editorialCaption !== undefined
        ? sanitizePlainText(params.editorialCaption, 600)
        : existing.editorialCaption,
    editorialNotes:
      params.editorialNotes !== undefined
        ? sanitizePlainText(params.editorialNotes, 1500)
        : existing.editorialNotes,
    student: {
      ...existing.student,
      attributionLabel:
        params.attributionLabel !== undefined
          ? sanitizePlainText(params.attributionLabel, 120) || existing.student.attributionLabel
          : existing.student.attributionLabel,
    },
    status: targetStatus,
    reviewDecisionReason:
      params.decisionReason !== undefined
        ? sanitizePlainText(params.decisionReason, 500) || null
        : existing.reviewDecisionReason,
    reviewedBy: {
      adminUid: params.actor.adminUid,
      adminName: params.actor.adminName,
      reviewedAt: nowIso,
    },
    auditHistory: [
      ...existing.auditHistory,
      {
        at: nowIso,
        action: params.nextStatus ? `STATUS_${params.nextStatus.toUpperCase()}` : "EDITORIAL_EDITED",
        actorId: params.actor.adminUid,
        actorName: params.actor.adminName,
        actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
        fromStatus: existing.status,
        toStatus: targetStatus,
        note: sanitizePlainText(params.decisionReason || params.editorialNotes || "", 500) || null,
      },
    ],
    updatedAt: nowIso,
  };

  await params.store.saveSubmission(updated);
  await params.store.writeAdminAuditLog({
    action: "ECOSYSTEM_SHOWCASE_REVIEWED",
    submissionId: updated.id,
    sourceProjectId: updated.sourceProjectId,
    fromStatus: existing.status,
    toStatus: updated.status,
    actorId: params.actor.adminUid,
    actorName: params.actor.adminName,
    createdAt: nowIso,
  });

  return { ok: true, statusChanged, submission: updated };
}

/**
 * Separate explicit publish action: publishes ONLY an `approved` Build Buds submission into
 * the EXISTING Jaystarbliss `portfolio` Showcase collection while reusing verified Cloudinary assets.
 */
export async function publishApprovedShowcaseSubmission(params: {
  submissionId: string;
  actor: { adminUid: string; adminName: string };
  isFeatured?: boolean;
  store: ShowcaseSubmissionStore;
  mediaOwnershipStore: MediaUploadOwnershipStore;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}): Promise<
  | { ok: true; submission: ShowcaseSubmissionRecord; portfolioId: string; portfolioDoc: Record<string, unknown> }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const env = params.env || process.env;
  const nowIso = (params.now ?? new Date()).toISOString();
  const existing = await params.store.getById(params.submissionId);
  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: "SUBMISSION_NOT_FOUND",
      message: "Showcase submission was not found.",
    };
  }

  if (existing.status === "published" && existing.publishedPortfolioId) {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "ALREADY_PUBLISHED",
      message: "This showcase submission has already been published to the Jaystarbliss Showcase.",
    };
  }

  if (existing.status !== "approved") {
    return {
      ok: false,
      statusCode: 409,
      errorCode: "APPROVAL_REQUIRED_BEFORE_PUBLISH",
      message: "Only approved submissions can be published to the public Jaystarbliss Showcase.",
    };
  }

  if (!existing.publicityConsent?.verified) {
    return {
      ok: false,
      statusCode: 422,
      errorCode: "PUBLICITY_CONSENT_REQUIRED",
      message: "Publicity consent must remain verified before public publication.",
    };
  }

  // Re-validate Cloudinary media assets AND server-side ownership records (zero duplicate uploads)
  const verifiedMedia: ShowcaseMediaAsset[] = [];
  for (const mediaItem of existing.media) {
    const check = await verifyShowcaseMediaOwnership({
      asset: mediaItem,
      ownershipStore: params.mediaOwnershipStore,
      expectedOwnerIds: [existing.student.jaystarblissStudentId, existing.student.pseudonymousId],
      expectedProjectId: existing.sourceProjectId,
      env,
    });
    if ("errorCode" in check) {
      return {
        ok: false,
        statusCode: 422,
        errorCode: check.errorCode,
        message: check.message,
      };
    }
    verifiedMedia.push(check.normalized);
  }

  const primaryMedia = verifiedMedia.find((m) => m.resourceType === "image") || verifiedMedia[0];
  const publishTitle = existing.editorialTitle || existing.title;
  const publishSlug = slugifyPortfolioTitle(publishTitle, existing.sourceProjectId);
  const publishedUrl = buildPublishedShowcaseUrl(publishSlug, env);
  const publishDescription = existing.editorialCaption
    ? `${existing.editorialDescription || existing.description}\n\n${existing.editorialCaption}`
    : existing.editorialDescription || existing.description;
  const attribution = existing.student.attributionLabel || buildSafeStudentAttribution(existing.student);

  // Matches existing `AdminPortfolioForm.tsx` -> `portfolio` collection schema exactly
  const portfolioDoc: Record<string, unknown> = {
    title: publishTitle,
    slug: publishSlug,
    portfolioType: "STUDENT_WORK",
    creatorType: "STUDENT",
    creatorName: attribution,
    creator: attribution,
    studentName: attribution,
    studentAge: "",
    studentType: existing.student.studentType,
    schoolName: existing.student.studentType === "SCHOOL_STUDENT" ? existing.student.schoolName || "" : "",
    icon: "Sparkles",
    category: existing.category || "Student Innovation",
    techStack: existing.techStack,
    description: publishDescription,
    editorialCaption: existing.editorialCaption || "",
    embedUrl: existing.embedUrl || "",
    liveUrl: existing.liveUrl || existing.sourceProjectUrl,
    githubUrl: existing.githubUrl || "",
    featuredImage: primaryMedia?.secureUrl || "",
    imageUrl: primaryMedia?.secureUrl || "",
    heroImage: primaryMedia?.secureUrl || "",
    mediaGallery: verifiedMedia.map((m) => ({
      secureUrl: m.secureUrl,
      publicId: m.publicId,
      resourceType: m.resourceType,
      altText: m.altText || publishTitle,
      reusedFromBuildBuds: true,
    })),
    cloudinaryPublicIds: verifiedMedia.map((m) => m.publicId),
    status: "PUBLISHED",
    isFeatured: Boolean(params.isFeatured),
    featured: Boolean(params.isFeatured),
    featuredInHero: false,
    heroOrder: 0,
    likes: 0,
    sourceSystem: BUILD_BUDS_APP_ID,
    sourceProjectId: existing.sourceProjectId,
    sourceProjectUrl: existing.sourceProjectUrl,
    ecosystemSubmissionId: existing.id,
    publicityConsentVerified: true,
    publishedByUid: params.actor.adminUid,
    publishedByName: params.actor.adminName,
    publishedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { portfolioId } = await params.store.publishToExistingPortfolio({
    submission: existing,
    portfolioDoc,
    existingPortfolioId: existing.publishedPortfolioId,
  });

  const updated: ShowcaseSubmissionRecord = {
    ...existing,
    status: "published",
    publishedPortfolioId: portfolioId,
    publishedPortfolioSlug: publishSlug,
    publishedUrl,
    publishedAt: nowIso,
    publishedBy: {
      adminUid: params.actor.adminUid,
      adminName: params.actor.adminName,
    },
    auditHistory: [
      ...existing.auditHistory,
      {
        at: nowIso,
        action: "PUBLISHED_TO_SHOWCASE",
        actorId: params.actor.adminUid,
        actorName: params.actor.adminName,
        actorSystem: ECOSYSTEM_SOURCE_SYSTEM,
        fromStatus: "approved",
        toStatus: "published",
        note: `Published to Jaystarbliss Showcase portfolio/${portfolioId} reusing ${verifiedMedia.length} verified Cloudinary asset(s).`,
      },
    ],
    updatedAt: nowIso,
  };

  await params.store.saveSubmission(updated);
  await params.store.writeAdminAuditLog({
    action: "ECOSYSTEM_SHOWCASE_PUBLISHED",
    submissionId: updated.id,
    sourceProjectId: updated.sourceProjectId,
    portfolioId,
    publishedUrl,
    actorId: params.actor.adminUid,
    actorName: params.actor.adminName,
    reusedMediaCount: verifiedMedia.length,
    createdAt: nowIso,
  });

  return { ok: true, submission: updated, portfolioId, portfolioDoc };
}
