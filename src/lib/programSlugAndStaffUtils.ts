/**
 * Pure, runtime-agnostic helpers for programme slug hygiene and private tutor
 * assignment normalization. Safe to import in browser bundles, Netlify functions,
 * Node CLI migration scripts, and unit tests.
 */

export interface NormalizedProgramTutorAssignment {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  percentage: number;
  assignedAt?: string;
  assignedBy?: string;
}

export function normalizeTutorAssignmentsSafe(
  raw: unknown
): NormalizedProgramTutorAssignment[] {
  if (!Array.isArray(raw)) return [];
  const results: NormalizedProgramTutorAssignment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const tutorId = String(obj.tutorId ?? obj.staffId ?? obj.uid ?? '').trim();
    if (!tutorId) continue;
    const tutorName = String(obj.tutorName ?? obj.staffName ?? obj.name ?? '').trim();
    const tutorEmail = String(obj.tutorEmail ?? obj.email ?? '').trim();
    const pct = Number(obj.percentage ?? obj.sharePercentage ?? obj.earningPercentage ?? 0);
    results.push({
      tutorId,
      tutorName: tutorName || 'Assigned Tutor',
      ...(tutorEmail ? { tutorEmail } : {}),
      percentage: Number.isFinite(pct) ? Math.round(pct * 100) / 100 : 0,
      ...(obj.assignedAt ? { assignedAt: String(obj.assignedAt) } : {}),
      ...(obj.assignedBy ? { assignedBy: String(obj.assignedBy) } : {}),
    });
  }
  return results;
}

/**
 * Checks whether a programme's Firestore `slug` is missing or contains a corrupted
 * legacy URL / path (e.g. `https://jaystarbliss-studios.name.ng/pages/auth/login`).
 */
export function isCorruptedLegacyProgramSlug(rawSlug: unknown): boolean {
  const slug = String(rawSlug || '').trim();
  if (!slug) return true;
  if (slug.startsWith('http://') || slug.startsWith('https://')) return true;
  if (slug.includes('/') || slug.includes(' ')) return true;
  if (slug.toLowerCase().includes('jaystarbliss-studios.name.ng')) return true;
  return false;
}

export function slugifyCleanProgramTitle(title: unknown, fallbackId = ''): string {
  const clean = String(title || '')
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  if (clean) return clean;
  return String(fallbackId || 'programme')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Computes a clean, unique, human-readable slug for a programme whose legacy slug
 * is empty or corrupted.
 */
export function computeCleanUniqueProgramSlug(
  programId: string,
  title: unknown,
  rawSlug: unknown,
  usedSlugsLower: Set<string>
): string {
  const trimmed = String(rawSlug || '').trim();
  if (!isCorruptedLegacyProgramSlug(trimmed)) {
    usedSlugsLower.add(trimmed.toLowerCase());
    return trimmed;
  }

  const base = slugifyCleanProgramTitle(title, programId);
  let candidate = base;
  let suffix = 2;
  while (usedSlugsLower.has(candidate.toLowerCase())) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  usedSlugsLower.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Pure helper to separate private staff assignment fields (`tutorAssignments`,
 * `assignedTutorIds`) out of a public programme payload using a caller-supplied
 * delete sentinel (e.g. client `deleteField()` or Admin SDK `FieldValue.delete()`).
 */
export function extractPublicAndInternalProgramData<T extends Record<string, any>>(
  payload: T,
  deleteSentinel: unknown
): {
  publicPayload: Record<string, any>;
  tutorAssignments: NormalizedProgramTutorAssignment[];
  assignedTutorIds: string[];
} {
  const normalized = normalizeTutorAssignmentsSafe(payload.tutorAssignments);
  const assignedTutorIds = Array.from(
    new Set(
      [
        ...normalized.map((a) => a.tutorId),
        ...(Array.isArray(payload.assignedTutorIds)
          ? payload.assignedTutorIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
          : []),
      ].filter(Boolean)
    )
  );

  const {
    tutorAssignments: _omitAssignments,
    assignedTutorIds: _omitIds,
    ...rest
  } = payload;

  return {
    publicPayload: {
      ...rest,
      tutorAssignments: deleteSentinel,
      assignedTutorIds: deleteSentinel,
    },
    tutorAssignments: normalized,
    assignedTutorIds,
  };
}
