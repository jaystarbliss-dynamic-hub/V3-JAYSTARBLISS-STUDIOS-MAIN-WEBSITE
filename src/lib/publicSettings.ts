/**
 * Strict allowlist projections for Firestore `publicSettings/*` documents.
 *
 * Security invariant:
 * - `settings/*` is strictly admin-only (`allow read, write: if isAnyAdmin()`).
 * - `publicSettings/*` is intentionally public-readable and MUST ONLY ever contain
 *   explicitly allowlisted branding, contact, banner, atmosphere, or unsigned-upload fields.
 * - Private credentials (`cloudinaryApiSecret`, `cloudinaryApiKey`, `apiSecret`, `apiKey`, etc.)
 *   and internal metadata (`updatedBy` UIDs) are NEVER projected into `publicSettings/*`.
 */

export const PUBLIC_GLOBAL_SETTINGS_KEYS = [
  'companyName',
  'siteTitle',
  'tagline',
  'contactEmail',
  'privacyEmail',
  'contactPhone',
  'secondaryPhone',
  'infoEmail',
  'infoWhatsapp',
  'supportEmail',
  'supportWhatsapp',
  'whatsappNumber',
  'googleBusinessUrl',
  'address',
  'heroHeading',
  'heroSubheading',
  'twitter',
  'linkedin',
  'instagram',
  'facebook',
  'youtube',
  'customChannels',
  'defaultSchedulingTimeZone',
] as const;

export const PUBLIC_BANNER_SETTINGS_KEYS = [
  'enabled',
  'message',
  'badgeText',
  'variant',
  'speed',
  'linkUrl',
  'linkLabel',
  'showDismiss',
] as const;

export const PUBLIC_EDCLUB_SETTINGS_KEYS = [
  'portalUrl',
  'bannerUrl',
  'title',
  'subtitle',
  'name',
  'enabled',
] as const;

const FORBIDDEN_PUBLIC_SETTING_KEYS = new Set([
  'cloudinaryApiSecret',
  'cloudinaryApiKey',
  'apiSecret',
  'apiKey',
  'secret',
  'privateKey',
  'token',
  'updatedBy',
  'adminNotes',
]);

function pickAllowlistedFields(
  raw: Record<string, unknown> | null | undefined,
  allowedKeys: readonly string[]
): Record<string, unknown> {
  const source = raw && typeof raw === 'object' ? raw : {};
  const out: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (FORBIDDEN_PUBLIC_SETTING_KEYS.has(key)) continue;
    const val = source[key];
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

export function pickPublicGlobalSettings(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const picked = pickAllowlistedFields(raw, PUBLIC_GLOBAL_SETTINGS_KEYS);
  if (Array.isArray(picked.customChannels)) {
    picked.customChannels = picked.customChannels
      .filter((ch): ch is Record<string, unknown> => Boolean(ch && typeof ch === 'object'))
      .map((ch) => ({
        id: String(ch.id || ''),
        label: String(ch.label || ''),
        type: String(ch.type || ''),
        value: String(ch.value || ''),
        description: String(ch.description || ''),
        href: String(ch.href || ''),
        active: ch.active !== false,
        enabled: ch.enabled !== false && ch.active !== false,
      }));
  }
  return picked;
}

export function pickPublicBannerSettings(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  return pickAllowlistedFields(raw, PUBLIC_BANNER_SETTINGS_KEYS);
}

export function pickPublicCloudinarySettings(
  raw: Record<string, unknown> | null | undefined
): { cloudName: string; uploadPreset: string } {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    cloudName: String(
      source.cloudName || source.cloudinaryCloudName || 'jaystarbliss'
    ).trim() || 'jaystarbliss',
    uploadPreset: String(
      source.uploadPreset || source.cloudinaryUploadPreset || 'jaystarbliss_cms'
    ).trim() || 'jaystarbliss_cms',
  };
}

export function pickPublicEdclubSettings(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  return pickAllowlistedFields(raw, PUBLIC_EDCLUB_SETTINGS_KEYS);
}
