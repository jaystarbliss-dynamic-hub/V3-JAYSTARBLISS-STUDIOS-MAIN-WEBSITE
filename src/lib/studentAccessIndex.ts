import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';

export const STUDENT_ACCESS_INDEX_COLLECTION = 'studentAccessIndex';
export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export interface StudentAccessIndexRecord {
  studentDocId: string;
  usernameHash: string;
  identifierHashes: string[];
  authEmail: string;
  schoolId: string;
  registrationType: 'school' | 'parent' | 'individual';
  active: boolean;
  updatedAt?: unknown;
}

export function sanitizeAccessInput(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .trim();
}

export function normalizeAccessUsername(value: unknown): string {
  return sanitizeAccessInput(value).toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
}

export function normalizeAccessAlnum(value: unknown): string {
  return sanitizeAccessInput(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function sha256HexClient(input: string): Promise<string> {
  const normalized = String(input ?? '');
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto?.subtle) {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  // Node.js fallback for unit tests / SSR
  try {
    const nodeCryptoSpecifier = `node:${'crypto'}`;
    const nodeCrypto = (await import(/* @vite-ignore */ nodeCryptoSpecifier)) as typeof import('node:crypto');
    return nodeCrypto.createHash('sha256').update(normalized).digest('hex');
  } catch {
    return '';
  }
}

export function buildClientAccessCodeVariants(value: unknown): string[] {
  const raw = sanitizeAccessInput(value);
  if (!raw) return [];
  const upper = raw.toUpperCase();
  const stripped = upper.replace(/[\s-]+/g, '');
  const variants = new Set<string>([raw, upper]);
  if (stripped) variants.add(stripped);

  if (stripped.startsWith('JBS') && stripped.length > 3) {
    const rest = stripped.slice(3);
    variants.add(`JBS-${rest}`);
    if (rest.length === 8) {
      variants.add(`JBS-${rest.slice(0, 4)}-${rest.slice(4)}`);
    }
  }

  if (stripped.startsWith('CADET') && stripped.length > 5) {
    const rest = stripped.slice(5);
    variants.add(`CADET-${rest}`);
    if (rest.length >= 6) {
      variants.add(`CADET-${rest.slice(0, 4)}-${rest.slice(4)}`);
    }
  }

  return Array.from(variants).filter(Boolean);
}

export async function buildClientAccessCodeHashes(value: unknown): Promise<string[]> {
  const variants = buildClientAccessCodeVariants(value);
  if (!variants.length) return [];
  const hashed = await Promise.all(variants.map((variant) => sha256HexClient(variant)));
  return Array.from(new Set(hashed.filter((h) => SHA256_HEX_REGEX.test(h))));
}

export async function buildClientIdentifierHashes(
  identifier: unknown,
  extraValues: unknown[] = []
): Promise<string[]> {
  const rawInputs = [identifier, ...extraValues].map((v) => sanitizeAccessInput(v)).filter(Boolean);
  const canonicalTokens = new Set<string>();

  for (const raw of rawInputs) {
    const normUser = normalizeAccessUsername(raw);
    const alnum = normalizeAccessAlnum(raw);
    const lower = raw.toLowerCase();

    if (normUser) canonicalTokens.add(normUser);
    if (alnum.length >= 3) canonicalTokens.add(alnum);
    if (lower.includes('@')) {
      canonicalTokens.add(lower);
      const localPart = lower.split('@')[0];
      if (localPart) canonicalTokens.add(localPart);
    }
  }

  const ordered = Array.from(canonicalTokens).slice(0, 6);
  const hashes = await Promise.all(ordered.map((token) => sha256HexClient(token)));
  return Array.from(new Set(hashes.filter((h) => SHA256_HEX_REGEX.test(h)))).slice(0, 6);
}

function isSyntheticAuthEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return (
    lower.endsWith('.local') ||
    lower.endsWith('@jaystarbliss-studios.firebaseapp.com')
  );
}

function isStudentBlocked(data: Record<string, any>): boolean {
  const status = String(data.accountStatus || data.status || 'ACTIVE').toUpperCase();
  return ['DISABLED', 'SUSPENDED', 'BANNED'].includes(status) || data.portalAccessEnabled === false;
}

/**
 * Builds a zero-PII access index document keyed by SHA-256(accessCode).
 * Contains NO names, personal emails, phone numbers, grades, or plaintext credentials.
 */
export async function buildStudentAccessIndexEntry(
  studentDocId: string,
  studentData: Record<string, any>
): Promise<{ codeHashes: string[]; payload: StudentAccessIndexRecord } | null> {
  const cleanDocId = sanitizeAccessInput(studentDocId);
  if (!cleanDocId || !studentData || typeof studentData !== 'object') return null;

  const plainCodes = [
    studentData.accessCode,
    studentData.passcode,
    studentData.code,
    studentData.studentCode,
    studentData.loginCode,
    studentData.accessPin,
  ]
    .map((v) => sanitizeAccessInput(v))
    .filter(Boolean);

  const codeHashSet = new Set<string>();
  for (const code of plainCodes) {
    const variants = buildClientAccessCodeVariants(code);
    // Primary canonical hash is uppercase trimmed code; also index exact & formatted variants
    const hashes = await Promise.all(variants.slice(0, 4).map((v) => sha256HexClient(v)));
    hashes.forEach((h) => {
      if (SHA256_HEX_REGEX.test(h)) codeHashSet.add(h);
    });
  }

  const existingHashes = [
    studentData.accessCodeHash,
    studentData.passcodeHash,
    studentData.codeHash,
    studentData.hashedAccessCode,
  ]
    .map((v) => sanitizeAccessInput(v).toLowerCase())
    .filter((v) => SHA256_HEX_REGEX.test(v));
  existingHashes.forEach((h) => codeHashSet.add(h));

  const codeHashes = Array.from(codeHashSet);
  if (codeHashes.length === 0) return null;

  const rawUsername = sanitizeAccessInput(
    studentData.username || studentData.studentUsername || studentData.loginUsername || ''
  );
  const normUser = normalizeAccessUsername(rawUsername);
  const usernameHash = normUser ? await sha256HexClient(normUser) : '';

  const identifierHashes = await buildClientIdentifierHashes(rawUsername || cleanDocId, [
    cleanDocId,
    studentData.fullName || studentData.studentName || studentData.name || '',
    studentData.email || studentData.studentEmail || '',
    studentData.regNumber || studentData.registrationNumber || studentData.admissionNumber || '',
  ]);

  if (usernameHash && !identifierHashes.includes(usernameHash)) {
    identifierHashes.unshift(usernameHash);
  }

  const rawAuthEmail = sanitizeAccessInput(studentData.authEmail || '');
  const authEmail = rawAuthEmail && isSyntheticAuthEmail(rawAuthEmail) ? rawAuthEmail.toLowerCase() : '';

  const schoolId = sanitizeAccessInput(
    studentData.schoolId || studentData.schoolDocId || studentData.school_id || ''
  ).slice(0, 128);

  const registrationType: 'school' | 'parent' | 'individual' =
    studentData.isIndependent === true || (!schoolId && !studentData.parentId)
      ? 'individual'
      : studentData.parentId
      ? 'parent'
      : 'school';

  return {
    codeHashes,
    payload: {
      studentDocId: cleanDocId.slice(0, 140),
      usernameHash: SHA256_HEX_REGEX.test(usernameHash) ? usernameHash : '',
      identifierHashes: identifierHashes.slice(0, 6),
      authEmail: authEmail.slice(0, 180),
      schoolId,
      registrationType,
      active: !isStudentBlocked(studentData),
    },
  };
}

export async function syncStudentAccessIndexEntry(
  targetDb: Firestore,
  studentDocId: string,
  studentData: Record<string, any>
): Promise<boolean> {
  try {
    const built = await buildStudentAccessIndexEntry(studentDocId, studentData);
    if (!built) return false;
    let wroteAny = false;
    await Promise.all(
      built.codeHashes.map((codeHash) =>
        setDoc(
          doc(targetDb, STUDENT_ACCESS_INDEX_COLLECTION, codeHash),
          {
            ...built.payload,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
          .then(() => {
            wroteAny = true;
          })
          .catch(() => null)
      )
    );
    return wroteAny;
  } catch {
    return false;
  }
}

/**
 * Syncs a single student's zero-PII SHA-256 login hashes across both the active
 * and standby databases so students can sign in immediately regardless of which
 * database is active.
 */
export async function syncStudentAccessIndexEntryAcrossDbs(
  primaryDb: Firestore,
  standbyDb: Firestore | null | undefined,
  studentDocId: string,
  studentData: Record<string, any>
): Promise<boolean> {
  const targets = standbyDb && standbyDb !== primaryDb ? [primaryDb, standbyDb] : [primaryDb];
  const results = await Promise.all(
    targets.map((target) => syncStudentAccessIndexEntry(target, studentDocId, studentData).catch(() => false))
  );
  return results.some(Boolean);
}

const syncedSessionCache = new Set<string>();

/**
 * Idempotently syncs a list of student records into the zero-PII studentAccessIndex
 * collection in bounded concurrent batches. Safe to invoke from Admin, School, or Tutor views.
 */
export async function syncStudentsBatchToAccessIndex(
  targetDb: Firestore,
  students: Array<{ id: string; data: Record<string, any> }>,
  options?: { force?: boolean; standbyDb?: Firestore | null }
): Promise<number> {
  const force = Boolean(options?.force);
  const standbyDb = options?.standbyDb || null;
  const pending = students.filter((item) => {
    const codeKey = String(
      item.data?.accessCodeHash || item.data?.accessCode || item.data?.passcode || item.data?.code || ''
    ).trim();
    if (!item.id || !codeKey) return false;
    const statusKey = `${item.data?.accountStatus || item.data?.status || 'ACTIVE'}:${item.data?.portalAccessEnabled !== false}`;
    const cacheKey = `${item.id}:${codeKey}:${statusKey}`;
    if (!force && syncedSessionCache.has(cacheKey)) return false;
    syncedSessionCache.add(cacheKey);
    return true;
  });

  if (pending.length === 0) return 0;

  let syncedCount = 0;
  const BATCH_SIZE = 10;
  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const chunk = pending.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      chunk.map((item) =>
        standbyDb && standbyDb !== targetDb
          ? syncStudentAccessIndexEntryAcrossDbs(targetDb, standbyDb, item.id, item.data)
          : syncStudentAccessIndexEntry(targetDb, item.id, item.data)
      )
    );
    syncedCount += results.filter(Boolean).length;
  }
  return syncedCount;
}

export interface AccessIndexLookupMatch {
  codeHash: string;
  entry: StudentAccessIndexRecord;
  effectiveCode: string;
  effectiveIdentifier: string;
  swapped: boolean;
}

/**
 * Looks up a student's zero-PII access index entry using ONLY single-doc `get`
 * operations keyed by SHA-256(accessCode). Verifies that the supplied identifier
 * matches one of the entry's SHA-256 identifier hashes.
 */
export async function lookupStudentAccessIndex(
  targetDb: Firestore,
  rawIdentifier: string,
  rawCode: string
): Promise<AccessIndexLookupMatch | null> {
  const cleanId = sanitizeAccessInput(rawIdentifier);
  const cleanCode = sanitizeAccessInput(rawCode);
  if (!cleanId || !cleanCode) return null;

  const [codeHashes, idHashes, swappedCodeHashes, swappedIdHashes] = await Promise.all([
    buildClientAccessCodeHashes(cleanCode),
    buildClientIdentifierHashes(cleanId),
    buildClientAccessCodeHashes(cleanId),
    buildClientIdentifierHashes(cleanCode),
  ]);

  const checkCandidateSet = async (
    candidateCodeHashes: string[],
    candidateIdHashes: string[],
    effectiveCode: string,
    effectiveIdentifier: string,
    swapped: boolean
  ): Promise<AccessIndexLookupMatch | null> => {
    if (!candidateCodeHashes.length) return null;
    const snaps = await Promise.all(
      candidateCodeHashes.map((h) =>
        getDoc(doc(targetDb, STUDENT_ACCESS_INDEX_COLLECTION, h))
          .then((snap) => ({ codeHash: h, snap }))
          .catch(() => null)
      )
    );

    const idHashSet = new Set(candidateIdHashes);
    for (const item of snaps) {
      if (!item?.snap?.exists()) continue;
      const data = item.snap.data() as StudentAccessIndexRecord;
      if (!data?.studentDocId) continue;

      const storedHashes = new Set<string>(
        [
          data.usernameHash,
          ...(Array.isArray(data.identifierHashes) ? data.identifierHashes : []),
        ].filter((h): h is string => typeof h === 'string' && SHA256_HEX_REGEX.test(h))
      );

      // Require identifier hash match (or allow code-in-both-fields if identifier itself hashed to codeHash)
      const identifierMatched =
        storedHashes.size === 0 ||
        Array.from(idHashSet).some((h) => storedHashes.has(h)) ||
        swappedCodeHashes.includes(item.codeHash);

      if (identifierMatched) {
        return {
          codeHash: item.codeHash,
          entry: data,
          effectiveCode,
          effectiveIdentifier,
          swapped,
        };
      }
    }
    return null;
  };

  const direct = await checkCandidateSet(codeHashes, idHashes, cleanCode, cleanId, false);
  if (direct) return direct;

  // Preserve historical swapped-input support (student pasted access code into username box)
  const swapped = await checkCandidateSet(swappedCodeHashes, swappedIdHashes, cleanId, cleanCode, true);
  if (swapped) return swapped;

  return null;
}
