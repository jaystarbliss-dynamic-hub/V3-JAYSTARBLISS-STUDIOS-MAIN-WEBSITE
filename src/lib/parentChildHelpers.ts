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

const PLACEHOLDER_IDENTITY_VALUES = new Set([
  '',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'pending',
  'tbd',
  'unknown',
  'student',
  'scholar',
  'learner',
  'child',
  'admin',
  'parent',
  'user',
  '0',
  '-',
  '--',
  'nil',
]);

export function isValidIdentityToken(raw: unknown): boolean {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!clean || clean.length < 3) return false;
  return !PLACEHOLDER_IDENTITY_VALUES.has(clean);
}

const IGNORED_NAME_WORDS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'jr', 'sr', 'the', 'student', 'learner', 'scholar']);

function extractNameWords(data: Record<string, any> | null | undefined): string[] {
  if (!data || typeof data !== 'object') return [];
  const rawName = String(data.fullName || data.studentName || data.name || data.childName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  return rawName
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !IGNORED_NAME_WORDS.has(w));
}

/**
 * Returns true when two student records have compatible names (or at least one lacks a name).
 * Prevents unrelated learners (e.g., "Amanullah Adeniyi" and "Robinson Ogeh") from ever being
 * merged together due to a polluted/shared legacy ID or placeholder field.
 */
export function namesAreCompatible(
  a: Record<string, any> | null | undefined,
  b: Record<string, any> | null | undefined
): boolean {
  const wordsA = extractNameWords(a);
  const wordsB = extractNameWords(b);
  if (wordsA.length === 0 || wordsB.length === 0) return true;
  const setB = new Set(wordsB);
  return wordsA.some((w) => setB.has(w));
}

/**
 * Strictly verifies whether a student document explicitly belongs to the given parent account.
 * Never trusts stale IDs sitting inside `parents/{uid}` arrays alone.
 */
export function doesStudentDocBelongToParent(
  data: Record<string, any> | null | undefined,
  parentUid: string,
  parentEmail?: string
): boolean {
  if (!data || typeof data !== 'object') return false;
  if (isDeletedOrUnlinkedChildRecord(data)) return false;

  const cleanUid = String(parentUid || '').trim();
  const cleanEmail = String(parentEmail || '').trim().toLowerCase();

  const docParentIds = [
    data.parentId,
    data.parentUid,
    data.parentUserId,
    data.guardianId,
  ]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  if (cleanUid && docParentIds.includes(cleanUid)) {
    return true;
  }

  // Only fall back to email match if the doc is NOT explicitly linked to a different parent UID
  const hasExplicitDifferentParentUid =
    Boolean(cleanUid) &&
    docParentIds.some((id) => !id.includes('@') && id !== cleanUid);
  if (hasExplicitDifferentParentUid) {
    return false;
  }

  if (cleanEmail) {
    const pEmail = String(data.parentEmail || '').trim().toLowerCase();
    const gEmail = String(data.guardianEmail || '').trim().toLowerCase();
    const pIdAsEmail = String(data.parentId || '').trim().toLowerCase();
    if (pEmail === cleanEmail || gEmail === cleanEmail || pIdAsEmail === cleanEmail) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts all stable, namespaced identity tokens for a child student record so mirrored
 * copies across `students` and `individualStudents` collapse into a single child entry.
 *
 * Intentionally excludes:
 * - `parentEmail` (siblings share a parent's email)
 * - `accessCode` (legacy/placeholder codes are not guaranteed unique)
 * - `enrollmentRequestId` (multi-child/retried requests can share an ID)
 * - `userId` (often holds parent/admin/creator UID on legacy docs)
 * - Any value equal to the document's own parent/guardian UID
 */
export function collectChildIdentityTokens(
  docId: string,
  data: Record<string, any> | null | undefined
): string[] {
  const tokens = new Set<string>();
  const parentIds = new Set<string>();
  if (data && typeof data === 'object') {
    [data.parentId, data.parentUid, data.parentUserId, data.guardianId].forEach((v) => {
      const clean = String(v ?? '').trim().toLowerCase();
      if (clean) parentIds.add(clean);
    });
  }

  const add = (prefix: string, raw: unknown) => {
    const clean = String(raw ?? '').trim().toLowerCase();
    if (!isValidIdentityToken(clean)) return;
    if ((prefix === 'id' || prefix === 'uid') && parentIds.has(clean)) return;
    tokens.add(`${prefix}:${clean}`);
  };

  add('id', docId);
  if (!data || typeof data !== 'object') return Array.from(tokens);

  add('id', data.id);
  add('id', data.linkedStudentId);
  add('id', data.studentDocId);
  add('uid', data.firebaseUid);
  add('uid', data.studentUid);
  add('u', data.username);

  const studentEmail = String(data.email || '').trim().toLowerCase();
  const parentEmail = String(data.parentEmail || data.guardianEmail || '').trim().toLowerCase();
  if (studentEmail && studentEmail.includes('@') && studentEmail !== parentEmail) {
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
  const docIdByKey = new Map<string, Set<string>>();

  const bindTokens = (tokens: string[], canonicalKey: string) => {
    for (const token of tokens) {
      tokenToKey.set(token, canonicalKey);
    }
  };

  const add = (docId: string, data: Record<string, any>, normalizedPatch?: Partial<T>) => {
    if (isDeletedOrUnlinkedChildRecord(data)) return;

    const cleanDocId = String(docId || '').trim().toLowerCase();
    const targetId = String(
      data.linkedStudentId || data.studentDocId || data.id || docId
    ).trim();
    if (!targetId) return;

    const tokens = collectChildIdentityTokens(docId, data);
    const matchedKeys = new Set<string>();
    for (const token of tokens) {
      const foundKey = tokenToKey.get(token);
      if (foundKey && recordsByKey.has(foundKey)) {
        const existing = recordsByKey.get(foundKey)!;
        const existingDocIds = docIdByKey.get(foundKey);
        const sameExactDocId = Boolean(cleanDocId && existingDocIds?.has(cleanDocId));
        if (sameExactDocId || namesAreCompatible(existing, data)) {
          matchedKeys.add(foundKey);
        } else {
          console.warn(
            `[ParentChildDeduplicator] Refused to merge unrelated records on token "${token}":`,
            existing.fullName || existing.name,
            'vs',
            data.fullName || data.name
          );
        }
      }
    }

    const incomingStatusActive = String(data.status || '').trim().toLowerCase() === 'active';
    const incomingPayload: Record<string, any> = {
      ...data,
      id: targetId,
      ...(normalizedPatch || {}),
    };

    if (matchedKeys.size === 0) {
      // Ensure unique canonical key even if a conflicting record already used targetId
      let canonicalKey = `id:${targetId.toLowerCase()}`;
      if (recordsByKey.has(canonicalKey)) {
        canonicalKey = `doc:${cleanDocId || `${targetId.toLowerCase()}_${recordsByKey.size}`}`;
      }
      recordsByKey.set(canonicalKey, incomingPayload as T);
      docIdByKey.set(canonicalKey, new Set(cleanDocId ? [cleanDocId] : []));
      bindTokens(tokens, canonicalKey);
      tokenToKey.set(canonicalKey, canonicalKey);
      return;
    }

    const matchedKeyList = Array.from(matchedKeys);
    const primaryKey = matchedKeyList[0];
    let merged = recordsByKey.get(primaryKey)!;
    const primaryDocIds = docIdByKey.get(primaryKey) || new Set<string>();
    if (cleanDocId) primaryDocIds.add(cleanDocId);

    // Transitive merge if this doc bridges two previously separate compatible keys
    for (let i = 1; i < matchedKeyList.length; i += 1) {
      const secondaryKey = matchedKeyList[i];
      const secondary = recordsByKey.get(secondaryKey);
      if (secondary && namesAreCompatible(merged, secondary)) {
        const secondaryActive = String(secondary.status || '').trim().toLowerCase() === 'active';
        const mergedActive = String(merged.status || '').trim().toLowerCase() === 'active';
        merged = mergeDefinedRecordFields(merged, secondary, secondaryActive && !mergedActive);
        docIdByKey.get(secondaryKey)?.forEach((d) => primaryDocIds.add(d));
        recordsByKey.delete(secondaryKey);
        docIdByKey.delete(secondaryKey);
        for (const [tok, k] of tokenToKey.entries()) {
          if (k === secondaryKey) tokenToKey.set(tok, primaryKey);
        }
      }
    }

    const existingActive = String(merged.status || '').trim().toLowerCase() === 'active';
    const preferIncoming = incomingStatusActive && !existingActive;
    const nextRecord = mergeDefinedRecordFields(merged, incomingPayload, preferIncoming);
    nextRecord.id = String(merged.id || targetId).trim();

    recordsByKey.set(primaryKey, nextRecord);
    docIdByKey.set(primaryKey, primaryDocIds);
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

