import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { triggerEntitlementRefresh } from '../contexts/SubscriptionEntitlementContext';
import { clearAllPortalCaches, invalidatePortalCacheByTag } from './portalDataCache';
import { clearAcademicSyncMemoryCache } from './academicSyncEngine';
import {
  isValidIdentityToken,
  namesAreCompatible,
} from './parentChildHelpers';
import {
  buildFamilyLinkUpdatePlan,
  buildFamilyUnlinkUpdatePlan,
  isLearnerLinkedToParent,
  resolveFamilyLearnerScope,
  type FamilyLearnerScope,
  type FamilyLinkUpdatePlan,
  type FamilyLinkableLearner,
  type FamilyParentOption,
  type FamilyUnlinkUpdatePlan,
} from './familyLinkingPlanner';
import {
  isRealPartnerSchoolId,
  isRealPartnerSchoolName,
  normalizeBillingSourceToken,
} from '../../api/_lib/billing-responsibility';

export {
  buildFamilyLinkUpdatePlan,
  buildFamilyUnlinkUpdatePlan,
  isLearnerLinkedToParent,
  resolveFamilyLearnerScope,
  type FamilyLearnerScope,
  type FamilyLinkUpdatePlan,
  type FamilyLinkableLearner,
  type FamilyParentOption,
  type FamilyUnlinkUpdatePlan,
};

export interface FamilyParentOptionWithMeta extends FamilyParentOption {
  duplicateParentDocIds?: string[];
  duplicateUserDocIds?: string[];
  hasAuthUserDoc?: boolean;
}

export interface FamilyLinkableLearnerWithMeta extends FamilyLinkableLearner {
  rawStatus?: string;
  unlinkedFromParent?: boolean;
  hasUnlinkedAt?: boolean;
  linkedToParentByName?: string;
  linkedToParentAt?: string;
}

export interface FamilyLinkRepairIssue {
  learnerId: string;
  learnerName: string;
  parentUid: string;
  parentName: string;
  reasons: string[];
  targetCols: Array<{ col: 'individualStudents' | 'students'; docId: string }>;
}

export interface StaleParentArrayRef {
  parentUid: string;
  parentName: string;
  parentEmail: string;
  studentId: string;
  studentName: string;
  reason: string;
  sourceCols: Array<'parents' | 'users'>;
}

export interface AutoRepairedLinkEntry {
  learner: FamilyLinkableLearnerWithMeta;
  parentUid: string;
  parentName: string;
  parentEmail: string;
  linkedAt?: string;
}

export interface DuplicateParentGroup {
  canonicalUid: string;
  canonicalName: string;
  email: string;
  duplicateParentDocIds: string[];
  duplicateUserDocIds: string[];
}

export interface FamilyLinkRepairReport {
  dryRun: boolean;
  scannedParents: number;
  scannedLearners: number;
  issuesFound: number;
  repairedCount: number;
  cleanedStaleCount: number;
  mergedDuplicateCount: number;
  issues: FamilyLinkRepairIssue[];
  staleArrayRefs: StaleParentArrayRef[];
  autoRepairedLinks: AutoRepairedLinkEntry[];
  duplicateParents: DuplicateParentGroup[];
}

function extractIdList(...sources: Array<unknown>): string[] {
  const out = new Set<string>();
  for (const src of sources) {
    if (!Array.isArray(src)) continue;
    for (const item of src) {
      const clean = String(
        item && typeof item === 'object'
          ? (item as any).id || (item as any).studentId || (item as any).uid || ''
          : item || ''
      ).trim();
      if (clean && isValidIdentityToken(clean)) out.add(clean);
    }
  }
  return Array.from(out);
}

function isDeletedLearnerDoc(raw: Record<string, any> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return true;
  if (
    raw.deleted === true ||
    raw.isDeleted === true ||
    raw.accountDeleted === true ||
    raw.archived === true ||
    raw.isArchived === true ||
    Boolean(raw.deletedAt)
  ) {
    return true;
  }
  const st = String(raw.status || raw.accountStatus || '').trim().toLowerCase();
  return ['deleted', 'archived', 'removed', 'rejected', 'cancelled', 'canceled', 'inactive_deleted'].includes(st);
}

function isSyntheticDocId(docId: string): boolean {
  const lower = docId.trim().toLowerCase();
  return lower.includes('@') || lower.startsWith('parent_') || lower.startsWith('legacy_');
}

function notifyFamilyLinksChanged(): void {
  try {
    invalidatePortalCacheByTag('parent_dashboard');
    invalidatePortalCacheByTag('parent');
    clearAcademicSyncMemoryCache();
    clearAllPortalCaches();
  } catch {
    // Non-fatal in non-browser contexts
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jaystar:parent-links-changed'));
  }
  triggerEntitlementRefresh();
}

/**
 * Loads all parent accounts from `parents` and `users` for Admin Family Linking.
 * Queries all parent role casings + `isParent == true`, skips flagged duplicates (`isDuplicate === true`),
 * resolves strictly to the canonical Firebase Auth UID, and tracks duplicate doc IDs for safe cleanup.
 */
export async function fetchParentsDirectoryForAdmin(): Promise<FamilyParentOptionWithMeta[]> {
  const [
    parentsSnap,
    usersUpperSnap,
    usersLowerSnap,
    usersTitleSnap,
    usersGuardianUpperSnap,
    usersGuardianLowerSnap,
    usersIsParentSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'parents'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'PARENT'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'parent'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'Parent'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'GUARDIAN'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'guardian'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('isParent', '==', true), limit(400))).catch(() => null),
  ]);

  const seenUserDocs = new Map<string, Record<string, any>>();
  for (const snap of [
    usersUpperSnap,
    usersLowerSnap,
    usersTitleSnap,
    usersGuardianUpperSnap,
    usersGuardianLowerSnap,
    usersIsParentSnap,
  ]) {
    snap?.docs.forEach((d) => {
      const raw = d.data() || {};
      if (raw.isDuplicate === true) return;
      const uid = String(d.id || '').trim();
      if (!uid) return;
      const role = String(raw.role || '').trim().toUpperCase();
      if (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'STAFF' || role === 'TUTOR' || role === 'SCHOOL') {
        if (raw.isParent !== true) return;
      }
      seenUserDocs.set(uid, raw);
    });
  }

  // Prefer real Auth UID docs (non-synthetic IDs) per email
  const authUidByEmail = new Map<string, string>();
  const authUserUids = new Set<string>();
  const duplicateUserDocIdsByCanonical = new Map<string, Set<string>>();

  const sortedUserEntries = Array.from(seenUserDocs.entries()).sort(([idA], [idB]) => {
    const synthA = isSyntheticDocId(idA) ? 1 : 0;
    const synthB = isSyntheticDocId(idB) ? 1 : 0;
    return synthA - synthB;
  });

  for (const [uid, raw] of sortedUserEntries) {
    authUserUids.add(uid);
    const email = String(raw.email || '').trim().toLowerCase();
    if (!email) continue;
    if (!authUidByEmail.has(email)) {
      authUidByEmail.set(email, uid);
    } else {
      const canonical = authUidByEmail.get(email)!;
      if (canonical !== uid) {
        const set = duplicateUserDocIdsByCanonical.get(canonical) || new Set<string>();
        set.add(uid);
        duplicateUserDocIdsByCanonical.set(canonical, set);
      }
    }
  }

  const byUid = new Map<string, FamilyParentOptionWithMeta>();
  const uidByEmail = new Map<string, string>(authUidByEmail);
  const duplicateParentDocIdsByCanonical = new Map<string, Set<string>>();

  const register = (docId: string, raw: Record<string, any>, isUsersDoc: boolean) => {
    if (raw.isDuplicate === true) return;
    const cleanDocId = String(docId || '').trim();
    if (!cleanDocId) return;
    const email = String(raw.email || '').trim().toLowerCase();
    const rawUidField = String(raw.uid || raw.userId || raw.firebaseUid || '').trim();

    let canonicalUid = '';
    if (isUsersDoc) {
      canonicalUid = email && authUidByEmail.has(email) ? authUidByEmail.get(email)! : cleanDocId;
    } else {
      if (email && uidByEmail.has(email)) {
        canonicalUid = uidByEmail.get(email)!;
      } else if (rawUidField && authUserUids.has(rawUidField)) {
        canonicalUid = rawUidField;
      } else if (authUserUids.has(cleanDocId)) {
        canonicalUid = cleanDocId;
      } else {
        canonicalUid = rawUidField || cleanDocId;
      }
    }

    if (!canonicalUid) return;

    if (!isUsersDoc && cleanDocId !== canonicalUid) {
      const set = duplicateParentDocIdsByCanonical.get(canonicalUid) || new Set<string>();
      set.add(cleanDocId);
      duplicateParentDocIdsByCanonical.set(canonicalUid, set);
    }

    const prev = byUid.get(canonicalUid);
    const fullName = String(
      raw.fullName || raw.name || raw.displayName || prev?.fullName || email || 'Parent Account'
    ).trim();
    const resolvedEmail = email || prev?.email || '';
    const phone = String(raw.phone || raw.phoneNumber || prev?.phone || '').trim();

    const childIds = Array.from(
      new Set([
        ...(prev?.linkedStudentIds || []),
        ...extractIdList(raw.children, raw.linkedStudentIds, raw.studentIds),
      ])
    );
    const childUids = Array.from(
      new Set([
        ...(prev?.linkedStudentUids || []),
        ...extractIdList(raw.linkedStudentUids),
      ])
    );

    byUid.set(canonicalUid, {
      uid: canonicalUid,
      fullName,
      email: resolvedEmail,
      phone,
      linkedStudentIds: childIds,
      linkedStudentUids: childUids,
      hasAuthUserDoc: authUserUids.has(canonicalUid) || prev?.hasAuthUserDoc || false,
      duplicateParentDocIds: Array.from(duplicateParentDocIdsByCanonical.get(canonicalUid) || []),
      duplicateUserDocIds: Array.from(duplicateUserDocIdsByCanonical.get(canonicalUid) || []),
    });
    if (resolvedEmail && (!uidByEmail.has(resolvedEmail) || isUsersDoc)) {
      uidByEmail.set(resolvedEmail, canonicalUid);
    }
  };

  sortedUserEntries.forEach(([id, raw]) => register(id, raw, true));
  parentsSnap?.docs.forEach((d) => register(d.id, d.data() || {}, false));

  // Attach tracked duplicate doc IDs cleanly
  byUid.forEach((entry, uid) => {
    entry.duplicateParentDocIds = Array.from(duplicateParentDocIdsByCanonical.get(uid) || []);
    entry.duplicateUserDocIds = Array.from(duplicateUserDocIdsByCanonical.get(uid) || []);
  });

  return Array.from(byUid.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

interface InternalLinkableLearner extends FamilyLinkableLearnerWithMeta {
  studentDocIdRef?: string;
  linkedStudentIdRef?: string;
  mirrorDocIds?: Array<{ col: 'individualStudents' | 'students'; docId: string }>;
}

/**
 * Loads both private learners (`individualStudents`) and school learners (`students`) for Admin Family Linking.
 * Strictly deduplicates mirrored copies ONLY when they share an exact Firestore docId, valid linkedStudentId/studentDocId,
 * or valid firebaseUid/studentUid — NEVER on `raw.userId`, `raw.studentId`, `username`, `email`, or `accessCode` —
 * and ALWAYS refuses to merge two documents whose names are clearly different.
 */
export async function fetchLinkableLearnersForAdmin(): Promise<FamilyLinkableLearnerWithMeta[]> {
  const [indSnap, stdSnap, schoolsSnap] = await Promise.all([
    getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'students'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'schools'), limit(200))).catch(() => null),
  ]);

  const schoolNameById = new Map<string, string>();
  schoolsSnap?.docs.forEach((d) => {
    const s = d.data() || {};
    const name = String(s.schoolName || s.name || s.institutionName || '').trim();
    if (name) schoolNameById.set(d.id, name);
  });

  const merged = new Map<string, InternalLinkableLearner>();
  const tokenToKey = new Map<string, string>();

  const buildMirrorTokens = (docId: string, raw: Record<string, any>): string[] => {
    const tokens = new Set<string>();
    const parentIds = new Set<string>();
    [raw.parentId, raw.parentUid, raw.parentUserId, raw.guardianId].forEach((v) => {
      const clean = String(v ?? '').trim().toLowerCase();
      if (clean) parentIds.add(clean);
    });

    const add = (prefix: string, val: unknown) => {
      const clean = String(val ?? '').trim().toLowerCase();
      if (!isValidIdentityToken(clean)) return;
      if (parentIds.has(clean)) return;
      tokens.add(`${prefix}:${clean}`);
    };

    add('id', docId);
    add('id', raw.linkedStudentId);
    add('id', raw.studentDocId);
    add('uid', raw.firebaseUid);
    add('uid', raw.studentUid);
    return Array.from(tokens);
  };

  const upsert = (
    docId: string,
    source: 'individualStudents' | 'students',
    raw: Record<string, any>
  ) => {
    if (isDeletedLearnerDoc(raw)) return;
    const cleanId = String(docId || '').trim();
    if (!cleanId) return;

    const tokens = buildMirrorTokens(cleanId, raw);
    let existingKey: string | null = null;
    for (const tok of tokens) {
      const hit = tokenToKey.get(tok);
      if (hit && merged.has(hit)) {
        const candidate = merged.get(hit)!;
        const sameExactDocId = candidate.mirrorDocIds?.some((m) => m.docId === cleanId) || false;
        if (sameExactDocId || namesAreCompatible(candidate, raw)) {
          existingKey = hit;
          break;
        }
      }
    }

    const key = existingKey || `${source}:${cleanId}`;
    const prev = merged.get(key);
    const schoolId = String(raw.schoolId || prev?.schoolId || '').trim();
    const schoolName = String(
      raw.schoolName ||
        raw.school ||
        (schoolId ? schoolNameById.get(schoolId) || '' : '') ||
        prev?.schoolName ||
        ''
    ).trim();

    const parentId = String(
      raw.parentId || raw.parentUid || raw.parentUserId || raw.guardianId || prev?.parentId || ''
    ).trim();
    const parentUid = String(
      raw.parentUid || raw.parentId || raw.parentUserId || raw.guardianId || prev?.parentUid || ''
    ).trim();
    const candidateUid = String(raw.firebaseUid || raw.studentUid || '').trim();
    const firebaseUid =
      candidateUid && candidateUid !== parentId && candidateUid !== parentUid
        ? candidateUid
        : prev?.firebaseUid || '';

    const mirrorDocIds = [...(prev?.mirrorDocIds || [])];
    if (!mirrorDocIds.some((m) => m.col === source && m.docId === cleanId)) {
      mirrorDocIds.push({ col: source, docId: cleanId });
    }

    const nextEntry: InternalLinkableLearner = {
      id: prev?.id || String(raw.linkedStudentId || raw.studentDocId || cleanId).trim() || cleanId,
      docSource: source === 'students' && schoolId ? 'students' : prev?.docSource || source,
      studentsDocId: source === 'students' ? cleanId : prev?.studentsDocId,
      individualStudentDocId: source === 'individualStudents' ? cleanId : prev?.individualStudentDocId,
      firebaseUid: firebaseUid || undefined,
      fullName: String(raw.fullName || raw.name || raw.studentName || prev?.fullName || 'Learner').trim(),
      email: String(raw.email || raw.studentEmail || prev?.email || '').trim().toLowerCase(),
      username: String(raw.username || prev?.username || '').trim(),
      className: String(raw.class || raw.grade || prev?.className || '').trim(),
      programName: String(raw.programName || raw.programTitle || raw.track || prev?.programName || '').trim(),
      schoolId,
      schoolName,
      parentId,
      parentUid,
      parentName: String(raw.parentName || raw.guardianName || prev?.parentName || '').trim(),
      parentEmail: String(raw.parentEmail || raw.guardianEmail || prev?.parentEmail || '').trim().toLowerCase(),
      parentPhone: String(raw.parentPhone || prev?.parentPhone || '').trim(),
      studentType: raw.studentType || prev?.studentType,
      registrationType: raw.registrationType || raw.studentRegistrationType || prev?.registrationType,
      studentDocIdRef: String(raw.studentDocId || prev?.studentDocIdRef || '').trim() || undefined,
      linkedStudentIdRef: String(raw.linkedStudentId || prev?.linkedStudentIdRef || '').trim() || undefined,
      mirrorDocIds,
      rawStatus: String(raw.status || raw.accountStatus || prev?.rawStatus || '').trim(),
      unlinkedFromParent: raw.unlinkedFromParent === true || prev?.unlinkedFromParent === true,
      hasUnlinkedAt: Boolean(raw.unlinkedAt) || Boolean(prev?.hasUnlinkedAt),
      linkedToParentByName: String(raw.linkedToParentByName || prev?.linkedToParentByName || '').trim() || undefined,
      linkedToParentAt: String(raw.linkedToParentAt || prev?.linkedToParentAt || '').trim() || undefined,
    };

    merged.set(key, nextEntry);
    tokens.forEach((tok) => tokenToKey.set(tok, key));
  };

  indSnap?.docs.forEach((d) => upsert(d.id, 'individualStudents', d.data() || {}));
  stdSnap?.docs.forEach((d) => upsert(d.id, 'students', d.data() || {}));

  return Array.from(merged.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

async function resolveAllStudentMirrorDocs(
  learner: FamilyLinkableLearner
): Promise<Array<{ col: 'individualStudents' | 'students'; docId: string; data: Record<string, any> }>> {
  const excludedParentIds = new Set(
    [learner.parentId, learner.parentUid]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
  );
  const explicitKnownIds = new Set(
    [learner.id, learner.individualStudentDocId, learner.studentsDocId]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
  );

  const candidateIds = Array.from(
    new Set(
      [
        learner.id,
        learner.individualStudentDocId,
        learner.studentsDocId,
        learner.firebaseUid,
        (learner as InternalLinkableLearner).studentDocIdRef,
        (learner as InternalLinkableLearner).linkedStudentIdRef,
      ]
        .map((v) => String(v || '').trim())
        .filter((v) => isValidIdentityToken(v) && !excludedParentIds.has(v))
    )
  );

  const found = new Map<string, { col: 'individualStudents' | 'students'; docId: string; data: Record<string, any> }>();

  const checks: Promise<void>[] = [];
  for (const cid of candidateIds) {
    for (const col of ['individualStudents', 'students'] as const) {
      checks.push(
        getDoc(doc(db, col, cid))
          .then((snap) => {
            if (!snap.exists()) return;
            const data = snap.data() || {};
            // Safety guard: refuse to touch a doc with a completely different student name
            // unless it is an exact known doc ID for this learner
            const isExactKnown = explicitKnownIds.has(snap.id) && (
              (col === 'individualStudents' && snap.id === learner.individualStudentDocId) ||
              (col === 'students' && snap.id === learner.studentsDocId)
            );
            if (!isExactKnown && !namesAreCompatible(learner, data)) {
              console.warn(
                `[familyLinking] Refused to touch mismatched student doc ${col}/${snap.id} while updating "${learner.fullName}" (found "${data.fullName || data.name}")`
              );
              return;
            }
            found.set(`${col}:${snap.id}`, { col, docId: snap.id, data });
          })
          .catch(() => undefined)
      );
    }
  }
  await Promise.all(checks);
  return Array.from(found.values());
}

/**
 * Links an existing private learner OR school learner to a parent family account.
 * Preserves ALL existing student records & IDs, refuses to touch mismatched student docs,
 * NEVER creates duplicate `users/{nonUid}` parent docs, and transfers open private enrollments.
 */
export async function linkLearnerToParentAccount(params: {
  learner: FamilyLinkableLearner;
  parent: FamilyParentOption;
  actorUid?: string;
  actorName?: string;
}): Promise<{ learnerScope: FamilyLearnerScope; transferredEnrollmentsCount: number }> {
  const { learner, parent, actorUid, actorName } = params;
  const cleanParentUid = String(parent.uid || '').trim();
  if (!cleanParentUid) {
    throw new Error('Please select a valid parent account.');
  }

  // Locate verified mirror documents for this student across both collections
  const existingDocs = await resolveAllStudentMirrorDocs(learner);
  const discoveredIds = existingDocs.map((d) => d.docId).filter((id) => id && id !== cleanParentUid);
  const discoveredFirebaseUids = existingDocs
    .map((d) => String(d.data.firebaseUid || d.data.studentUid || '').trim())
    .filter((id) => isValidIdentityToken(id) && id !== cleanParentUid);

  const enrichedLearner: FamilyLinkableLearner = {
    ...learner,
    individualStudentDocId:
      existingDocs.find((d) => d.col === 'individualStudents')?.docId || learner.individualStudentDocId,
    studentsDocId:
      existingDocs.find((d) => d.col === 'students')?.docId || learner.studentsDocId,
    firebaseUid: discoveredFirebaseUids[0] || (learner.firebaseUid !== cleanParentUid ? learner.firebaseUid : undefined),
  };

  const previousParentUid = String(learner.parentUid || learner.parentId || '').trim();
  const plan = buildFamilyLinkUpdatePlan({
    learner: enrichedLearner,
    parent,
    actorUid,
    actorName,
  });

  const allChildIds = Array.from(new Set([...plan.parentChildIdsToAdd, ...discoveredIds])).filter(
    (id) => isValidIdentityToken(id) && id !== cleanParentUid
  );
  const allChildUids = Array.from(
    new Set([...plan.parentChildUidsToAdd, ...discoveredIds, ...discoveredFirebaseUids])
  ).filter((id) => isValidIdentityToken(id) && id !== cleanParentUid);

  const requiredWrites: Promise<any>[] = [];
  const bestEffortWrites: Promise<any>[] = [];

  // Clean up previous parent arrays if moving this student to a different parent
  if (previousParentUid && previousParentUid !== cleanParentUid) {
    const removalIds = Array.from(new Set([...allChildIds, ...allChildUids]));
    if (removalIds.length > 0) {
      bestEffortWrites.push(
        updateDoc(doc(db, 'parents', previousParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          studentIds: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
      bestEffortWrites.push(
        updateDoc(doc(db, 'users', previousParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          studentIds: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  // Update ALL verified existing student documents in place
  if (existingDocs.length > 0) {
    for (const existing of existingDocs) {
      const statusNorm = String(existing.data.status || '').trim().toLowerCase();
      const accountStatusNorm = String(existing.data.accountStatus || '').trim().toLowerCase();
      const patch: Record<string, any> = {
        ...plan.learnerPatch,
        ...(statusNorm === 'unlinked' ? { status: 'ACTIVE' } : {}),
        ...(accountStatusNorm === 'unlinked' ? { accountStatus: 'ACTIVE' } : {}),
        updatedAt: serverTimestamp(),
      };
      requiredWrites.push(updateDoc(doc(db, existing.col, existing.docId), patch));
    }
  } else if (learner.id) {
    const fallbackCol = plan.learnerScope === 'SCHOOL' ? 'students' : 'individualStudents';
    requiredWrites.push(
      setDoc(
        doc(db, fallbackCol, learner.id),
        {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
    );
  }

  // Sync student's own `users/{studentUid}` doc ONLY if it exists, is a student role, and matches the learner's name
  const userUidCandidates = Array.from(
    new Set([enrichedLearner.firebaseUid, ...discoveredIds].map((v) => String(v || '').trim()).filter(Boolean))
  );
  for (const uId of userUidCandidates) {
    if (uId === cleanParentUid) continue;
    const uSnap = await getDoc(doc(db, 'users', uId)).catch(() => null);
    if (!uSnap?.exists()) continue;
    const uData = uSnap.data() || {};
    const uRole = String(uData.role || '').toUpperCase();
    if (['PARENT', 'GUARDIAN', 'ADMIN', 'SUPER_ADMIN', 'STAFF', 'TUTOR', 'SCHOOL'].includes(uRole)) continue;
    if (!namesAreCompatible(learner, uData)) continue;
    bestEffortWrites.push(
      updateDoc(doc(db, 'users', uId), {
        ...plan.userDocPatch,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }

  // Sync parents/{cleanParentUid}
  const parentDocPayload: Record<string, any> = {
    uid: cleanParentUid,
    role: 'parent',
    fullName: parent.fullName,
    name: parent.fullName,
    email: parent.email,
    ...(parent.phone ? { phone: parent.phone } : {}),
    children: arrayUnion(...allChildIds),
    linkedStudentIds: arrayUnion(...allChildIds),
    linkedStudentUids: arrayUnion(...allChildUids),
    studentIds: arrayUnion(...allChildIds),
    updatedAt: serverTimestamp(),
  };
  requiredWrites.push(setDoc(doc(db, 'parents', cleanParentUid), parentDocPayload, { merge: true }));

  // Update `users/{cleanParentUid}` ONLY if that Auth user doc already exists — NEVER create duplicate `users` docs!
  const parentUserSnap = await getDoc(doc(db, 'users', cleanParentUid)).catch(() => null);
  if (parentUserSnap?.exists()) {
    bestEffortWrites.push(
      updateDoc(doc(db, 'users', cleanParentUid), {
        children: arrayUnion(...allChildIds),
        linkedStudentIds: arrayUnion(...allChildIds),
        linkedStudentUids: arrayUnion(...allChildUids),
        studentIds: arrayUnion(...allChildIds),
        isParent: true,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }

  // Sync studentAccessIndex entry if present (non-fatal)
  for (const sid of allChildIds) {
    const idxRef = doc(db, 'studentAccessIndex', sid);
    const idxSnap = await getDoc(idxRef).catch(() => null);
    if (idxSnap?.exists()) {
      bestEffortWrites.push(
        updateDoc(idxRef, {
          parentId: cleanParentUid,
          registrationType: plan.learnerScope === 'PRIVATE' ? 'parent' : 'school',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  // Transfer open private learner programme enrollments to PARENT_FUNDED
  let transferredEnrollmentsCount = 0;
  if (plan.shouldTransferOpenEnrollmentsToParent) {
    const candidateStudentIds = Array.from(new Set([...allChildIds, ...allChildUids])).filter(Boolean);
    const seenEnrollmentIds = new Set<string>();
    for (const sid of candidateStudentIds) {
      const [byUidSnap, byDocSnap, byStdSnap] = await Promise.all([
        getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', '==', sid), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', '==', sid), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentId', '==', sid), limit(30))).catch(() => null),
      ]);
      for (const enrDoc of [...(byUidSnap?.docs || []), ...(byDocSnap?.docs || []), ...(byStdSnap?.docs || [])]) {
        if (seenEnrollmentIds.has(enrDoc.id)) continue;
        seenEnrollmentIds.add(enrDoc.id);
        const enrData = enrDoc.data() || {};
        const status = String(enrData.enrollmentStatus || '').toUpperCase();
        if (status === 'CANCELLED' || status === 'REJECTED') continue;

        // Strictly NEVER convert school-sponsored, complimentary, free, or already-paid enrollments to PARENT_FUNDED
        const explicitSource =
          normalizeBillingSourceToken(enrData.billingResponsibility) ||
          normalizeBillingSourceToken(enrData.fundingResponsibility) ||
          normalizeBillingSourceToken(enrData.billingSource);
        if (
          explicitSource === 'SCHOOL_FUNDED' ||
          explicitSource === 'COMPLIMENTARY' ||
          enrData.isComplimentary === true ||
          enrData.isFree === true ||
          enrData.isSchoolSponsored === true ||
          isRealPartnerSchoolId(enrData.schoolId) ||
          isRealPartnerSchoolName(enrData.schoolName)
        ) {
          continue;
        }
        const payStatus = String(enrData.paymentStatus || '').toUpperCase();
        if (payStatus === 'PAID' || payStatus === 'COMPLETED' || payStatus === 'SUCCESS' || payStatus === 'SUCCESSFUL') {
          continue;
        }

        transferredEnrollmentsCount += 1;
        bestEffortWrites.push(
          updateDoc(doc(db, 'programme_enrollments', enrDoc.id), {
            billingResponsibility: 'PARENT_FUNDED',
            parentId: cleanParentUid,
            parentUid: cleanParentUid,
            parentName: parent.fullName,
            parentEmail: parent.email,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined)
        );
      }
    }
  }

  await Promise.all(requiredWrites);
  await Promise.all(bestEffortWrites);
  notifyFamilyLinksChanged();

  return {
    learnerScope: plan.learnerScope,
    transferredEnrollmentsCount,
  };
}

/**
 * Unlinks a learner from their current Parent family account.
 * Private learners return to independent self-funded status; school learners return to school-only.
 * NEVER deletes the underlying student record.
 */
export async function unlinkLearnerFromParentAccount(params: {
  learner: FamilyLinkableLearner;
  actorUid?: string;
}): Promise<{ learnerScope: FamilyLearnerScope }> {
  const { learner, actorUid } = params;
  const oldParentUid = String(learner.parentUid || learner.parentId || '').trim();
  const existingDocs = await resolveAllStudentMirrorDocs(learner);
  const discoveredIds = existingDocs.map((d) => d.docId);
  const discoveredFirebaseUids = existingDocs
    .map((d) => String(d.data.firebaseUid || d.data.studentUid || '').trim())
    .filter((id) => isValidIdentityToken(id) && id !== oldParentUid);

  const plan = buildFamilyUnlinkUpdatePlan({
    learner: {
      ...learner,
      individualStudentDocId:
        existingDocs.find((d) => d.col === 'individualStudents')?.docId || learner.individualStudentDocId,
      studentsDocId:
        existingDocs.find((d) => d.col === 'students')?.docId || learner.studentsDocId,
      firebaseUid: discoveredFirebaseUids[0] || learner.firebaseUid,
    },
    actorUid,
  });

  const allChildIds = Array.from(new Set([...plan.parentChildIdsToRemove, ...discoveredIds]));
  const allChildUids = Array.from(
    new Set([...plan.parentChildUidsToRemove, ...discoveredIds, ...discoveredFirebaseUids])
  );

  const requiredWrites: Promise<any>[] = [];
  const bestEffortWrites: Promise<any>[] = [];

  for (const existing of existingDocs) {
    requiredWrites.push(
      updateDoc(doc(db, existing.col, existing.docId), {
        ...plan.learnerPatch,
        updatedAt: serverTimestamp(),
      })
    );
  }

  const userUidCandidates = Array.from(
    new Set([learner.firebaseUid, ...discoveredIds, ...discoveredFirebaseUids].map((v) => String(v || '').trim()).filter(Boolean))
  );
  for (const uId of userUidCandidates) {
    if (uId === oldParentUid) continue;
    const uSnap = await getDoc(doc(db, 'users', uId)).catch(() => null);
    if (!uSnap?.exists()) continue;
    const uData = uSnap.data() || {};
    const uRole = String(uData.role || '').toUpperCase();
    if (['PARENT', 'GUARDIAN', 'ADMIN', 'SUPER_ADMIN', 'STAFF', 'TUTOR', 'SCHOOL'].includes(uRole)) continue;
    if (!namesAreCompatible(learner, uData)) continue;
    bestEffortWrites.push(
      updateDoc(doc(db, 'users', uId), {
        ...plan.userDocPatch,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }

  if (oldParentUid) {
    const removalIds = Array.from(new Set([...allChildIds, ...allChildUids])).filter(Boolean);
    if (removalIds.length > 0) {
      bestEffortWrites.push(
        updateDoc(doc(db, 'parents', oldParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          studentIds: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
      bestEffortWrites.push(
        updateDoc(doc(db, 'users', oldParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          studentIds: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  for (const sid of allChildIds) {
    const idxRef = doc(db, 'studentAccessIndex', sid);
    const idxSnap = await getDoc(idxRef).catch(() => null);
    if (idxSnap?.exists()) {
      bestEffortWrites.push(
        updateDoc(idxRef, {
          parentId: null,
          registrationType: plan.learnerScope === 'PRIVATE' ? 'individual' : 'school',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  if (plan.shouldRestoreEnrollmentsToSelfFunded) {
    const candidateStudentIds = Array.from(new Set([...allChildIds, ...allChildUids])).filter(Boolean);
    const seenIds = new Set<string>();
    for (const sid of candidateStudentIds) {
      const [byUid, byDoc, byStd] = await Promise.all([
        getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', '==', sid), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', '==', sid), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentId', '==', sid), limit(30))).catch(() => null),
      ]);
      for (const enrDoc of [...(byUid?.docs || []), ...(byDoc?.docs || []), ...(byStd?.docs || [])]) {
        if (seenIds.has(enrDoc.id)) continue;
        seenIds.add(enrDoc.id);
        const enrData = enrDoc.data() || {};
        const explicitSource =
          normalizeBillingSourceToken(enrData.billingResponsibility) ||
          normalizeBillingSourceToken(enrData.fundingResponsibility) ||
          normalizeBillingSourceToken(enrData.billingSource);
        if (
          explicitSource === 'SCHOOL_FUNDED' ||
          isRealPartnerSchoolId(enrData.schoolId) ||
          isRealPartnerSchoolName(enrData.schoolName)
        ) {
          continue;
        }
        if (enrData.billingResponsibility === 'PARENT_FUNDED') {
          bestEffortWrites.push(
            updateDoc(doc(db, 'programme_enrollments', enrDoc.id), {
              billingResponsibility: 'STUDENT_SELF_FUNDED',
              parentId: null,
              parentUid: null,
              parentName: null,
              parentEmail: null,
              updatedAt: serverTimestamp(),
            }).catch(() => undefined)
          );
        }
      }
    }
  }

  await Promise.all(requiredWrites);
  await Promise.all(bestEffortWrites);
  notifyFamilyLinksChanged();

  return { learnerScope: plan.learnerScope };
}

/**
 * Safely removes stale/wrong student IDs from parent arrays WITHOUT linking or modifying any student record.
 */
export async function cleanupStaleParentArrayRefs(refs: StaleParentArrayRef[]): Promise<number> {
  if (!refs || refs.length === 0) return 0;
  const byParentCol = new Map<string, { parentUid: string; col: 'parents' | 'users'; ids: Set<string> }>();
  for (const r of refs) {
    for (const col of r.sourceCols) {
      const key = `${col}:${r.parentUid}`;
      const bucket = byParentCol.get(key) || { parentUid: r.parentUid, col, ids: new Set<string>() };
      bucket.ids.add(r.studentId);
      byParentCol.set(key, bucket);
    }
  }

  let removedTotal = 0;
  const ops: Promise<any>[] = [];
  byParentCol.forEach(({ parentUid, col, ids }) => {
    const idArr = Array.from(ids);
    if (idArr.length === 0) return;
    removedTotal += idArr.length;
    ops.push(
      updateDoc(doc(db, col, parentUid), {
        children: arrayRemove(...idArr),
        linkedStudentIds: arrayRemove(...idArr),
        linkedStudentUids: arrayRemove(...idArr),
        studentIds: arrayRemove(...idArr),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  });

  await Promise.all(ops);
  notifyFamilyLinksChanged();
  return removedTotal;
}

/**
 * Safely marks non-canonical duplicate `parents` / `users` documents with `isDuplicate: true`
 * and clears their stale child arrays, consolidating metadata onto the canonical Auth UID record.
 * NEVER deletes Firebase Auth accounts or student documents.
 */
export async function mergeDuplicateParentDocs(groups: DuplicateParentGroup[]): Promise<number> {
  if (!groups || groups.length === 0) return 0;
  let mergedCount = 0;

  for (const group of groups) {
    for (const dupParentId of group.duplicateParentDocIds) {
      if (!dupParentId || dupParentId === group.canonicalUid) continue;
      await updateDoc(doc(db, 'parents', dupParentId), {
        isDuplicate: true,
        mergedIntoUid: group.canonicalUid,
        children: [],
        linkedStudentIds: [],
        linkedStudentUids: [],
        studentIds: [],
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      mergedCount += 1;
    }
    for (const dupUserId of group.duplicateUserDocIds) {
      if (!dupUserId || dupUserId === group.canonicalUid) continue;
      await updateDoc(doc(db, 'users', dupUserId), {
        isDuplicate: true,
        mergedIntoUid: group.canonicalUid,
        children: [],
        linkedStudentIds: [],
        linkedStudentUids: [],
        studentIds: [],
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      mergedCount += 1;
    }
  }

  notifyFamilyLinksChanged();
  return mergedCount;
}

/**
 * Strict, non-destructive family link integrity scanner.
 *
 * CRITICAL SAFETY GUARANTEES:
 * - NEVER guesses a parent from `parents/{uid}` arrays (`children`/`linkedStudentIds`/`studentIds`)
 * - NEVER auto-links an unlinked student or overwrites a student's `parentId` based on email or parent arrays
 * - Surfaces stale/wrong IDs in parent arrays separately so they can be REMOVED safely
 * - Surfaces links previously created by `"Family Link Repair"` so the admin can review and unlink any wrong child
 * - Surfaces duplicate parent documents sharing the same email for safe deduplication
 * - Repairs ONLY companion fields on student docs that ALREADY have an explicit `parentId` or `parentUid` matching a real parent UID
 */
export async function auditAndRepairFamilyLinks(options: {
  dryRun?: boolean;
  actorUid?: string;
  actorName?: string;
} = {}): Promise<FamilyLinkRepairReport> {
  const dryRun = options.dryRun !== false;
  const [parents, learners, indSnap, stdSnap, parentsSnap, usersSnap] = await Promise.all([
    fetchParentsDirectoryForAdmin(),
    fetchLinkableLearnersForAdmin(),
    getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'students'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'parents'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('isParent', '==', true), limit(400))).catch(() => null),
  ]);

  const parentByUid = new Map<string, FamilyParentOptionWithMeta>();
  parents.forEach((p) => parentByUid.set(p.uid, p));

  const rawDocsByKey = new Map<string, { col: 'individualStudents' | 'students'; docId: string; data: Record<string, any> }>();
  const docsById = new Map<string, Array<{ col: 'individualStudents' | 'students'; docId: string; data: Record<string, any> }>>();
  const addRawDoc = (col: 'individualStudents' | 'students', docId: string, data: Record<string, any>) => {
    const entry = { col, docId, data };
    rawDocsByKey.set(`${col}:${docId}`, entry);
    const list = docsById.get(docId) || [];
    list.push(entry);
    docsById.set(docId, list);
  };
  indSnap?.docs.forEach((d) => addRawDoc('individualStudents', d.id, d.data() || {}));
  stdSnap?.docs.forEach((d) => addRawDoc('students', d.id, d.data() || {}));

  // Index which parent array IDs live in `parents/{uid}` vs `users/{uid}`
  const rawParentCols = new Map<string, { col: 'parents' | 'users'; ids: Set<string> }[]>();
  const indexRawArrayDoc = (col: 'parents' | 'users', uid: string, data: Record<string, any>) => {
    if (data.isDuplicate === true) return;
    const ids = new Set(extractIdList(data.children, data.linkedStudentIds, data.linkedStudentUids, data.studentIds));
    if (ids.size === 0) return;
    const list = rawParentCols.get(uid) || [];
    list.push({ col, ids });
    rawParentCols.set(uid, list);
  };
  parentsSnap?.docs.forEach((d) => indexRawArrayDoc('parents', d.id, d.data() || {}));
  usersSnap?.docs.forEach((d) => indexRawArrayDoc('users', d.id, d.data() || {}));

  // 1. Detect duplicate parent docs sharing the same email
  const duplicateParents: DuplicateParentGroup[] = [];
  for (const p of parents) {
    const dupP = p.duplicateParentDocIds || [];
    const dupU = p.duplicateUserDocIds || [];
    if (dupP.length > 0 || dupU.length > 0) {
      duplicateParents.push({
        canonicalUid: p.uid,
        canonicalName: p.fullName,
        email: p.email,
        duplicateParentDocIds: dupP,
        duplicateUserDocIds: dupU,
      });
    }
  }

  // 2. Detect stale/wrong student IDs sitting in parent arrays (do NOT auto-link them!)
  const staleArrayRefs: StaleParentArrayRef[] = [];
  for (const p of parents) {
    const pEmail = String(p.email || '').trim().toLowerCase();
    const sources = rawParentCols.get(p.uid) || [];
    const seenStudentIds = new Map<string, Set<'parents' | 'users'>>();
    for (const src of sources) {
      for (const sid of src.ids) {
        const set = seenStudentIds.get(sid) || new Set<'parents' | 'users'>();
        set.add(src.col);
        seenStudentIds.set(sid, set);
      }
    }

    for (const [sid, sourceColsSet] of seenStudentIds.entries()) {
      // Also check docs that reference this ID via firebaseUid/studentUid
      const matchedDocs = docsById.get(sid) || [];
      let foundReason = '';
      let studentName = sid;

      if (matchedDocs.length === 0) {
        // Could be a student's firebaseUid pointing to another doc ID — check learners
        const byUidLearner = learners.find(
          (l) => l.firebaseUid === sid || l.id === sid || l.individualStudentDocId === sid || l.studentsDocId === sid
        );
        if (!byUidLearner) {
          foundReason = 'Student document no longer exists';
        } else {
          studentName = byUidLearner.fullName;
          const lParentUid = String(byUidLearner.parentUid || byUidLearner.parentId || '').trim();
          const lParentEmail = String(byUidLearner.parentEmail || '').trim().toLowerCase();
          if (lParentUid !== p.uid && !(pEmail && lParentEmail === pEmail && !lParentUid)) {
            foundReason = lParentUid
              ? `Belongs to a different parent (${byUidLearner.parentName || lParentUid})`
              : 'Not linked to this parent on the student record';
          }
        }
      } else {
        const activeDocs = matchedDocs.filter((m) => !isDeletedLearnerDoc(m.data));
        if (activeDocs.length === 0) {
          studentName = String(matchedDocs[0].data.fullName || matchedDocs[0].data.name || sid).trim();
          foundReason = 'Student record is deleted/archived';
        } else {
          studentName = String(activeDocs[0].data.fullName || activeDocs[0].data.name || sid).trim();
          const belongsToThisParent = activeDocs.some((m) => {
            const d = m.data;
            const dParentIds = [d.parentId, d.parentUid, d.parentUserId, d.guardianId]
              .map((v) => String(v || '').trim())
              .filter(Boolean);
            if (dParentIds.includes(p.uid)) return true;
            if (dParentIds.some((id) => !id.includes('@') && id !== p.uid)) return false;
            const dEmail = String(d.parentEmail || d.guardianEmail || '').trim().toLowerCase();
            return Boolean(pEmail && dEmail === pEmail);
          });
          if (!belongsToThisParent) {
            const otherParent = String(
              activeDocs[0].data.parentName || activeDocs[0].data.parentEmail || activeDocs[0].data.parentId || ''
            ).trim();
            foundReason = otherParent
              ? `Belongs to a different parent (${otherParent})`
              : 'Not linked to this parent on the student record';
          }
        }
      }

      if (foundReason) {
        staleArrayRefs.push({
          parentUid: p.uid,
          parentName: p.fullName,
          parentEmail: p.email,
          studentId: sid,
          studentName,
          reason: foundReason,
          sourceCols: Array.from(sourceColsSet),
        });
      }
    }
  }

  // 3. Surface learners previously touched by the old "Family Link Repair" run so admin can inspect/unlink
  const autoRepairedLinks: AutoRepairedLinkEntry[] = [];
  for (const learner of learners) {
    if (learner.linkedToParentByName === 'Family Link Repair' && isLearnerLinkedToParent(learner)) {
      const pUid = String(learner.parentUid || learner.parentId || '').trim();
      const parent = parentByUid.get(pUid);
      autoRepairedLinks.push({
        learner,
        parentUid: pUid,
        parentName: parent?.fullName || learner.parentName || pUid,
        parentEmail: parent?.email || learner.parentEmail || '',
        linkedAt: learner.linkedToParentAt,
      });
    }
  }

  // 4. Find incomplete direct links ONLY where the student doc ALREADY explicitly has parentId or parentUid matching a real parent UID
  const issues: FamilyLinkRepairIssue[] = [];
  let repairedCount = 0;

  for (const learner of learners) {
    const internal = learner as InternalLinkableLearner;
    const mirrorTargets = (internal.mirrorDocIds && internal.mirrorDocIds.length > 0)
      ? internal.mirrorDocIds
      : [
          ...(learner.individualStudentDocId ? [{ col: 'individualStudents' as const, docId: learner.individualStudentDocId }] : []),
          ...(learner.studentsDocId ? [{ col: 'students' as const, docId: learner.studentsDocId }] : []),
        ];

    const pIdRaw = String(learner.parentId || '').trim();
    const pUidRaw = String(learner.parentUid || '').trim();

    // STRICT: Only match an explicit UID already present on the student document!
    const resolvedParent =
      (pUidRaw && parentByUid.get(pUidRaw)) ||
      (pIdRaw && parentByUid.get(pIdRaw)) ||
      null;

    if (!resolvedParent) continue;

    // Never auto-repair a learner whose mirrors were explicitly unlinked
    if (learner.unlinkedFromParent === true) continue;

    const reasons: string[] = [];
    const expectedIds = new Set(mirrorTargets.map((m) => m.docId));

    for (const target of mirrorTargets) {
      const entry = rawDocsByKey.get(`${target.col}:${target.docId}`);
      if (!entry) continue;
      const d = entry.data;
      if (String(d.parentId || '').trim() !== resolvedParent.uid) {
        reasons.push(`${target.col}/${target.docId}: missing or mismatched parentId`);
      }
      if (String(d.parentUid || '').trim() !== resolvedParent.uid) {
        reasons.push(`${target.col}/${target.docId}: missing or mismatched parentUid`);
      }
      if (String(d.parentUserId || '').trim() !== resolvedParent.uid) {
        reasons.push(`${target.col}/${target.docId}: missing parentUserId`);
      }
      if (resolvedParent.email && String(d.parentEmail || '').trim().toLowerCase() !== resolvedParent.email) {
        reasons.push(`${target.col}/${target.docId}: missing or mismatched parentEmail`);
      }
    }

    const missingFromParent = Array.from(expectedIds).some(
      (id) => !resolvedParent.linkedStudentIds.includes(id)
    );
    if (missingFromParent) {
      reasons.push(`parents/${resolvedParent.uid}: missing student ID in children/linkedStudentIds`);
    }

    if (reasons.length === 0) continue;

    issues.push({
      learnerId: learner.id,
      learnerName: learner.fullName,
      parentUid: resolvedParent.uid,
      parentName: resolvedParent.fullName,
      reasons,
      targetCols: mirrorTargets,
    });

    if (!dryRun) {
      // Repair ONLY exact companion fields on the already-confirmed mirror docs (never widen scope!)
      for (const target of mirrorTargets) {
        await updateDoc(doc(db, target.col, target.docId), {
          parentId: resolvedParent.uid,
          parentUid: resolvedParent.uid,
          parentUserId: resolvedParent.uid,
          guardianId: resolvedParent.uid,
          parentName: resolvedParent.fullName,
          parentEmail: resolvedParent.email,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      const addIds = Array.from(expectedIds).filter((id) => id && id !== resolvedParent.uid);
      if (addIds.length > 0) {
        await setDoc(
          doc(db, 'parents', resolvedParent.uid),
          {
            uid: resolvedParent.uid,
            role: 'parent',
            children: arrayUnion(...addIds),
            linkedStudentIds: arrayUnion(...addIds),
            linkedStudentUids: arrayUnion(...addIds),
            studentIds: arrayUnion(...addIds),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => undefined);
      }
      repairedCount += 1;
    }
  }

  if (!dryRun && repairedCount > 0) {
    notifyFamilyLinksChanged();
  }

  return {
    dryRun,
    scannedParents: parents.length,
    scannedLearners: learners.length,
    issuesFound: issues.length,
    repairedCount,
    cleanedStaleCount: 0,
    mergedDuplicateCount: 0,
    issues,
    staleArrayRefs,
    autoRepairedLinks,
    duplicateParents,
  };
}
