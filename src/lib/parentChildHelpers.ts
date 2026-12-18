/**
 * Shared pure helpers for Parent Portal child record filtering, ghost-record suppression,
 * and Microsoft Teams / live class meeting link extraction.
 */

const INACTIVE_CHILD_STATUSES = new Set([
  'deleted',
  'archived',
  'unlinked',
  'removed',
  'rejected',
  'cancelled',
  'canceled',
  'inactive_deleted',
]);

export function isDeletedOrUnlinkedChildRecord(data: Record<string, any> | null | undefined): boolean {
  if (!data || typeof data !== 'object') return true;
  if (
    data.deleted === true ||
    data.isDeleted === true ||
    data.accountDeleted === true ||
    data.archived === true ||
    data.isArchived === true
  ) {
    return true;
  }
  if (data.unlinkedFromParent === true || data.deletedAt || data.unlinkedAt) {
    // Only treat unlinkedAt as hidden if parentId/parentEmail were actually cleared or explicitly flagged
    if (data.deleted === true || data.isDeleted === true || data.deletedAt) return true;
    if (data.unlinkedFromParent === true) return true;
  }
  const statusNorm = String(data.status || data.accountStatus || '').trim().toLowerCase();
  if (statusNorm && INACTIVE_CHILD_STATUSES.has(statusNorm)) {
    return true;
  }
  return false;
}

/**
 * Determines whether an `enrollment_requests` document is a stale/ghost entry whose
 * student record was already deleted or unlinked, and therefore must NOT be rendered
 * as an active child card on the Parent Dashboard.
 */
export function isGhostEnrollmentRequest(
  erData: Record<string, any> | null | undefined,
  existingStudentDocIds: Set<string>
): boolean {
  if (!erData || typeof erData !== 'object') return true;
  if (isDeletedOrUnlinkedChildRecord(erData)) return true;

  const statusNorm = String(erData.status || '').trim().toLowerCase();
  if (INACTIVE_CHILD_STATUSES.has(statusNorm)) return true;

  // An already-approved or active enrollment request should only ever be backed by a real
  // student document in `individualStudents` or `students`. If that student document no longer
  // exists, the enrollment request is a stale ghost left behind after deletion.
  if (statusNorm === 'approved' || statusNorm === 'active' || statusNorm === 'completed') {
    const candidateIds = [
      erData.linkedStudentId,
      erData.studentDocId,
      erData.studentId,
      erData.firebaseUid,
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean);

    // If any linked student ID exists in the active student set, the real student doc already represents this child.
    if (candidateIds.some((id) => existingStudentDocIds.has(id))) {
      return true;
    }
    // Even if there is no linkedStudentId, an approved enrollment_request with no matching live
    // student record in `students`/`individualStudents` is an orphaned ghost record.
    return true;
  }

  return false;
}

export interface ParsedScheduleMeeting {
  meetingUrl: string | null;
  cleanScheduleText: string;
  providerLabel: string;
}

function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = String(raw || '')
    .trim()
    .replace(/^[<(]+/, '')
    .replace(/[>),.;]+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function detectMeetingProviderLabel(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('teams.live.com') || lower.includes('teams.microsoft.com')) {
    return 'Microsoft Teams Live Class';
  }
  if (lower.includes('meet.google.com')) {
    return 'Google Meet Live Class';
  }
  if (lower.includes('zoom.us')) {
    return 'Zoom Live Class';
  }
  return 'Live Class Meeting Link';
}

/**
 * Extracts a safe http(s) meeting link from explicit child fields or embedded inside
 * `child.schedule`, returning both the validated URL and a clean human-readable schedule label.
 */
export function extractMeetingLinkAndCleanSchedule(
  scheduleText?: string | null,
  explicitLink?: string | null
): ParsedScheduleMeeting {
  const rawSchedule = String(scheduleText || '').trim();
  const explicitValid = explicitLink ? sanitizeHttpUrl(explicitLink) : null;

  const urlRegex = /https?:\/\/[^\s)<>]+/i;
  const match = rawSchedule.match(urlRegex);
  const embeddedValid = match ? sanitizeHttpUrl(match[0]) : null;
  const meetingUrl = explicitValid || embeddedValid;

  let cleanScheduleText = rawSchedule;
  if (match) {
    // Strip the embedded URL along with any enclosing parentheses and stray trailing bullets
    cleanScheduleText = cleanScheduleText
      .replace(/\(\s*https?:\/\/[^\s)<>]+\s*\)/gi, '')
      .replace(/https?:\/\/[^\s)<>]+/gi, '')
      .replace(/\s*[•·|-]\s*$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  return {
    meetingUrl,
    cleanScheduleText,
    providerLabel: meetingUrl ? detectMeetingProviderLabel(meetingUrl) : 'Live Class',
  };
}

/**
 * Extracts all stable, namespaced identity tokens for a child student record so mirrored
 * copies across `students` and `individualStudents` (even when one lacks `linkedStudentId`
 * or `studentDocId`) always collapse into a single child entry.
 *
 * Intentionally excludes `parentEmail` from student email tokens so siblings sharing a
 * parent's email address are never falsely merged together.
 */
export function collectChildIdentityTokens(
  docId: string,
  data: Record<string, any> | null | undefined
): string[] {
  const tokens = new Set<string>();
  const add = (prefix: string, raw: unknown) => {
    const clean = String(raw ?? '').trim().toLowerCase();
    if (clean) tokens.add(`${prefix}:${clean}`);
  };

  add('id', docId);
  if (!data || typeof data !== 'object') return Array.from(tokens);

  add('id', data.id);
  add('id', data.linkedStudentId);
  add('id', data.studentDocId);
  add('id', data.studentId);
  add('id', data.parentChildId);
  add('uid', data.firebaseUid);
  add('uid', data.studentUid);
  add('u', data.username);
  add('code', data.accessCode);
  add('req', data.enrollmentRequestId);

  const studentEmail = String(data.email || '').trim().toLowerCase();
  const parentEmail = String(data.parentEmail || data.guardianEmail || '').trim().toLowerCase();
  if (studentEmail && studentEmail !== parentEmail) {
    add('email', studentEmail);
  }

  return Array.from(tokens);
}

function mergeDefinedRecordFields<T extends Record<string, any>>(
  base: T,
  incoming: Record<string, any>,
  preferIncoming: boolean
): T {
  const out: Record<string, any> = { ...base };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined || value === null || value === '') continue;
    if (preferIncoming || out[key] === undefined || out[key] === null || out[key] === '') {
      out[key] = value;
    }
  }
  return out as T;
}

export interface ParentChildDeduplicator<T extends { id: string; status?: string }> {
  add: (docId: string, data: Record<string, any>, normalizedPatch?: Partial<T>) => void;
  values: () => T[];
}

export function createParentChildDeduplicator<
  T extends { id: string; status?: string } & Record<string, any>
>(): ParentChildDeduplicator<T> {
  const recordsByKey = new Map<string, T>();
  const tokenToKey = new Map<string, string>();

  const bindTokens = (tokens: string[], canonicalKey: string) => {
    for (const token of tokens) {
      tokenToKey.set(token, canonicalKey);
    }
  };

  const add = (docId: string, data: Record<string, any>, normalizedPatch?: Partial<T>) => {
    if (isDeletedOrUnlinkedChildRecord(data)) return;

    const targetId = String(
      data.linkedStudentId || data.studentDocId || data.id || docId
    ).trim();
    if (!targetId) return;

    const tokens = collectChildIdentityTokens(docId, data);
    const matchedKeys = new Set<string>();
    for (const token of tokens) {
      const foundKey = tokenToKey.get(token);
      if (foundKey && recordsByKey.has(foundKey)) {
        matchedKeys.add(foundKey);
      }
    }

    const incomingStatusActive = String(data.status || '').trim().toLowerCase() === 'active';
    const incomingPayload: Record<string, any> = {
      ...data,
      id: targetId,
      ...(normalizedPatch || {}),
    };

    if (matchedKeys.size === 0) {
      const canonicalKey = `id:${targetId.toLowerCase()}`;
      recordsByKey.set(canonicalKey, incomingPayload as T);
      bindTokens(tokens, canonicalKey);
      tokenToKey.set(canonicalKey, canonicalKey);
      return;
    }

    const matchedKeyList = Array.from(matchedKeys);
    const primaryKey = matchedKeyList[0];
    let merged = recordsByKey.get(primaryKey)!;

    // Transitive merge if this doc bridges two previously separate keys
    for (let i = 1; i < matchedKeyList.length; i += 1) {
      const secondaryKey = matchedKeyList[i];
      const secondary = recordsByKey.get(secondaryKey);
      if (secondary) {
        const secondaryActive = String(secondary.status || '').trim().toLowerCase() === 'active';
        const mergedActive = String(merged.status || '').trim().toLowerCase() === 'active';
        merged = mergeDefinedRecordFields(merged, secondary, secondaryActive && !mergedActive);
        recordsByKey.delete(secondaryKey);
      }
      for (const [tok, k] of tokenToKey.entries()) {
        if (k === secondaryKey) tokenToKey.set(tok, primaryKey);
      }
    }

    const existingActive = String(merged.status || '').trim().toLowerCase() === 'active';
    const preferIncoming = incomingStatusActive && !existingActive;
    const nextRecord = mergeDefinedRecordFields(merged, incomingPayload, preferIncoming);
    nextRecord.id = String(merged.id || targetId).trim();

    recordsByKey.set(primaryKey, nextRecord);
    bindTokens(tokens, primaryKey);
  };

  return {
    add,
    values: () => Array.from(recordsByKey.values()),
  };
}

export function dedupeParentChildList<
  T extends { id: string; status?: string } & Record<string, any>
>(items: T[]): T[] {
  const deduper = createParentChildDeduplicator<T>();
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue;
    deduper.add(String(item.id || ''), item);
  }
  return deduper.values();
}

