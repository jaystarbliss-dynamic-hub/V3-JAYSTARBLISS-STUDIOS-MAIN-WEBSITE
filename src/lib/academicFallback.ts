import {
  addDoc,
  collection,
  deleteDoc,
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
import { auth, db } from './firebase';
import {
  buildAttendanceRecordKey,
  classifyStudentEnrolment,
  formatNormalizedClassDisplay,
  resolvePartnerSchoolName,
} from './classes';
import { getEffectiveAuth } from '../utils/impersonation';
import {
  isSchoolBillingEntitledForOperations,
  normalizeSchoolProgrammeRecord,
} from './schoolProgrammeEntitlement';
import {
  buildActiveSessionScopeKey,
  deduplicatePendingRequest,
  getPortalCache,
  PORTAL_CACHE_TTL,
  setPortalCache,
} from './portalDataCache';

const tutorContextMemCache = new Map<
  string,
  { value: TutorAssignedContext; timestamp: number }
>();

if (typeof window !== 'undefined') {
  window.addEventListener('jaystar:session-scope-changed', () => {
    tutorContextMemCache.clear();
  });
}

function chunkValues<T>(items: T[], size = 10): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

const assignmentFields = [
  'tutorId',
  'staffId',
  'assignedTutorId',
  'assignedStaffId',
  'instructorId',
  'assignedTo',
  'assignedUserId',
];

const toIso = (val: any): string | null => {
  if (!val) return null;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val;
  return null;
};

const normLower = (val: unknown): string => String(val || '').trim().toLowerCase();

export interface AcademicStudentRecord {
  id: string;
  fullName: string;
  studentName: string;
  username: string;
  email: string;
  class: string;
  grade: string;
  plan: string;
  track: string;
  schoolId: string;
  schoolName: string;
  parentId: string;
  parentName: string;
  parentEmail: string;
  tutorId: string;
  tutorName: string;
  firebaseUid: string;
  accessCode?: string;
  accessCodeHash?: string;
  portalAccessEnabled?: boolean;
  accountStatus?: string;
  assignmentCategory: 'school' | 'private';
  isPrivate: boolean;
  privateSubType?: 'parent' | 'individual' | null;
  privateLabel?: string;
  studentType?: 'school' | 'parent' | 'personal';
}

export interface TutorAssignedSchoolMeta {
  id: string;
  name: string;
  code: string;
  status?: string;
  onboardingStatus?: string | null;
  isPaidEntitled?: boolean;
  programs?: Array<{
    id: string;
    name: string;
    status: string;
    startDate: string;
    endDate: string;
    durationMode: string;
    classRange: string;
    targetClasses: string[];
    hasCodingLab: boolean;
    hasAssessments: boolean;
    hasResources: boolean;
  }>;
}

export interface TutorAssignedContext {
  uid: string;
  email: string;
  name: string;
  role: string;
  isAdmin: boolean;
  aliasTutorIds: Set<string>;
  assignedSchools: TutorAssignedSchoolMeta[];
  assignedSchoolIds: Set<string>;
  schoolNameMap: Map<string, string>;
}

const buildSafeTutorSchoolMeta = (
  sId: string,
  sName: string,
  sCode: string,
  s: Record<string, any>
): TutorAssignedSchoolMeta => {
  const rawPrograms = Array.isArray(s.programs)
    ? s.programs
    : Array.isArray(s.approvedPrograms)
    ? s.approvedPrograms
    : [];
  const safePrograms = rawPrograms.map((prog: any, idx: number) => {
    const norm = normalizeSchoolProgrammeRecord(prog, idx);
    return {
      id: norm.id,
      name: norm.name,
      status: norm.status,
      startDate: norm.startDate,
      endDate: norm.endDate,
      durationMode: norm.durationMode,
      classRange: norm.classRange,
      targetClasses: norm.targetClasses,
      hasCodingLab: norm.hasCodingLab === true,
      hasAssessments: norm.hasAssessments !== false,
      hasResources: norm.hasResources !== false,
    };
  });
  return {
    id: sId,
    name: sName,
    code: sCode,
    status: s.status || 'Active',
    onboardingStatus: s.onboardingStatus || null,
    isPaidEntitled: isSchoolBillingEntitledForOperations({ schoolDoc: s }),
    programs: safePrograms,
  };
};

/**
 * Resolves the effective tutor/staff identity (including Admin "Log In As" impersonation),
 * all legacy/alias tutor document IDs, and all assigned partner schools.
 */
export async function resolveTutorAssignedContext(): Promise<TutorAssignedContext> {
  const scopeKey = buildActiveSessionScopeKey('staff');
  const cached = tutorContextMemCache.get(scopeKey);
  if (cached && Date.now() - cached.timestamp < PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS) {
    return cached.value;
  }

  return deduplicatePendingRequest(`tutor_ctx::${scopeKey}`, async () => {
    const innerCached = tutorContextMemCache.get(scopeKey);
    if (innerCached && Date.now() - innerCached.timestamp < PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS) {
      return innerCached.value;
    }

    const effective = getEffectiveAuth();
    const currentUser = auth.currentUser;
    const uid = String(effective.effectiveUid || currentUser?.uid || '').trim();
    const userSnap = uid ? await getDoc(doc(db, 'users', uid)).catch(() => null) : null;
    const userData: Record<string, any> = userSnap?.exists() ? userSnap.data() || {} : {};

  const email = normLower(
    effective.effectiveEmail ||
      userData.email ||
      (!effective.isMasquerading ? currentUser?.email || sessionStorage.getItem('userEmail') : '') ||
      ''
  );
  const name = String(
    effective.effectiveName ||
      userData.fullName ||
      userData.name ||
      userData.displayName ||
      (!effective.isMasquerading ? currentUser?.displayName || sessionStorage.getItem('userName') : '') ||
      ''
  ).trim();
  const GENERIC_TUTOR_NAMES = new Set([
    'tutor',
    'staff',
    'instructor',
    'teacher',
    'faculty',
    'admin',
    'user',
    'jaystarbliss tutor',
    'portal user',
  ]);
  const rawNameLower = normLower(name);
  const nameLower = GENERIC_TUTOR_NAMES.has(rawNameLower) ? '' : rawNameLower;

  const role = String(
    effective.effectiveRole ||
      userData.role ||
      sessionStorage.getItem('userRole') ||
      localStorage.getItem('jaystar_cached_user_role') ||
      'TUTOR'
  )
    .trim()
    .toUpperCase();

  const isAdmin =
    !effective.isMasquerading &&
    ['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN', 'ACADEMIC_ADMIN', 'EDUCATION_ADMIN'].some((r) =>
      role.includes(r)
    );

  const aliasTutorIds = new Set<string>();
  if (uid) aliasTutorIds.add(uid);
  if (Array.isArray(userData.aliasTutorIds)) {
    userData.aliasTutorIds.forEach((id: any) => {
      if (id) aliasTutorIds.add(String(id).trim());
    });
  }

  const profileSchoolIds = new Set<string>();
  const staffAccessSchoolIds = new Set<string>();
  let hasExplicitStaffAccessDoc = false;

  const addSchoolIdTo = (target: Set<string>, val: any) => {
    if (!val) return;
    if (typeof val === 'string' && val.trim()) target.add(val.trim());
    else if (typeof val === 'object') {
      const candidate = val.id || val.schoolId || val.code;
      if (candidate) target.add(String(candidate).trim());
    }
  };

  addSchoolIdTo(profileSchoolIds, userData.schoolId);
  if (Array.isArray(userData.schoolIds)) userData.schoolIds.forEach((v: any) => addSchoolIdTo(profileSchoolIds, v));
  if (Array.isArray(userData.assignedSchools)) userData.assignedSchools.forEach((v: any) => addSchoolIdTo(profileSchoolIds, v));
  if (Array.isArray(userData.assignedSchoolIds)) userData.assignedSchoolIds.forEach((v: any) => addSchoolIdTo(profileSchoolIds, v));

  // Discover alias tutor IDs and school bindings via targeted direct-doc & email queries
  // (avoids scanning 150+ docs across tutors/staff/staffSchoolAccess on every tutor mount)
  const [tutorsDocs, staffDocs, accessDocs, schoolsSnap] = isAdmin
    ? [
        [] as any[],
        [] as any[],
        [] as any[],
        await getDocs(query(collection(db, 'schools'), limit(300))).catch(() => ({ docs: [] } as any)),
      ]
    : await (async () => {
        const [
          tutorDirect,
          staffDirect,
          accessDirect,
          tutorByEmail,
          staffByEmail,
          accessByStaffId,
          schoolsRes,
        ] = await Promise.all([
          getDoc(doc(db, 'tutors', uid)).catch(() => null),
          getDoc(doc(db, 'staff', uid)).catch(() => null),
          getDoc(doc(db, 'staffSchoolAccess', uid)).catch(() => null),
          email
            ? getDocs(query(collection(db, 'tutors'), where('email', '==', email), limit(5))).catch(() => ({ docs: [] } as any))
            : Promise.resolve({ docs: [] } as any),
          email
            ? getDocs(query(collection(db, 'staff'), where('email', '==', email), limit(5))).catch(() => ({ docs: [] } as any))
            : Promise.resolve({ docs: [] } as any),
          getDocs(query(collection(db, 'staffSchoolAccess'), where('staffId', '==', uid), limit(5))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'schools'), limit(250))).catch(() => ({ docs: [] } as any)),
        ]);

        const dedupeDocs = (list: any[]) => {
          const map = new Map<string, any>();
          for (const item of list) {
            if (item && item.exists?.() !== false && item.id) {
              map.set(item.id, item);
            }
          }
          return Array.from(map.values());
        };

        return [
          dedupeDocs([tutorDirect?.exists() ? tutorDirect : null, ...(tutorByEmail.docs || [])]),
          dedupeDocs([staffDirect?.exists() ? staffDirect : null, ...(staffByEmail.docs || [])]),
          dedupeDocs([accessDirect?.exists() ? accessDirect : null, ...(accessByStaffId.docs || [])]),
          schoolsRes,
        ];
      })();

  const tutorsSnap = { docs: tutorsDocs };
  const staffSnap = { docs: staffDocs };
  const accessSnap = { docs: accessDocs };

  const checkAndAddTutorDoc = (d: any) => {
    const data = d.data() || {};
    const docId = d.id;
    const docUid = String(data.uid || data.userId || data.canonicalUid || '').trim();
    const docEmail = normLower(data.email);
    const docName = normLower(data.fullName || data.name || data.displayName);

    const idMatches = aliasTutorIds.has(docId) || (docUid && aliasTutorIds.has(docUid));
    const emailMatches = Boolean(email && docEmail && docEmail === email);
    // Only match by display name when neither docUid nor docEmail conflicts with this tutor
    const hasConflictingIdentity =
      (docUid && !aliasTutorIds.has(docUid)) ||
      (email && docEmail && docEmail !== email);
    const nameMatches = Boolean(!hasConflictingIdentity && nameLower && docName && docName === nameLower);

    if (idMatches || emailMatches || nameMatches) {
      aliasTutorIds.add(docId);
      if (docUid) aliasTutorIds.add(docUid);
      if (Array.isArray(data.aliasIds)) {
        data.aliasIds.forEach((a: any) => {
          if (a) aliasTutorIds.add(String(a).trim());
        });
      }
      addSchoolIdTo(profileSchoolIds, data.schoolId);
      if (Array.isArray(data.schoolIds)) data.schoolIds.forEach((v: any) => addSchoolIdTo(profileSchoolIds, v));
      if (Array.isArray(data.assignedSchools)) data.assignedSchools.forEach((v: any) => addSchoolIdTo(profileSchoolIds, v));
    }
  };

  tutorsSnap.docs?.forEach(checkAndAddTutorDoc);
  staffSnap.docs?.forEach(checkAndAddTutorDoc);

  accessSnap.docs?.forEach((d: any) => {
    const data = d.data() || {};
    const docId = d.id;
    const staffId = String(data.staffId || data.tutorId || '').trim();
    const docEmail = normLower(data.email);
    const aliases = Array.isArray(data.aliasTutorIds) ? data.aliasTutorIds.map(String) : [];

    const idMatch =
      aliasTutorIds.has(docId) ||
      (staffId && aliasTutorIds.has(staffId)) ||
      aliases.some((a: string) => aliasTutorIds.has(a));
    const hasConflictingStaffId = Boolean(staffId && !aliasTutorIds.has(staffId) && !aliasTutorIds.has(docId));
    const emailMatch = Boolean(!hasConflictingStaffId && email && docEmail && docEmail === email);

    if (idMatch || emailMatch) {
      hasExplicitStaffAccessDoc = true;
      aliasTutorIds.add(docId);
      if (staffId) aliasTutorIds.add(staffId);
      aliases.forEach((a: string) => {
        if (a) aliasTutorIds.add(a);
      });
      addSchoolIdTo(staffAccessSchoolIds, data.schoolId);
      if (Array.isArray(data.schoolIds)) data.schoolIds.forEach((v: any) => addSchoolIdTo(staffAccessSchoolIds, v));
      if (Array.isArray(data.assignedSchools)) data.assignedSchools.forEach((v: any) => addSchoolIdTo(staffAccessSchoolIds, v));
    }
  });

  const assignedSchools: TutorAssignedSchoolMeta[] = [];
  const assignedSchoolIds = new Set<string>();
  const schoolNameMap = new Map<string, string>();

  // Match a single tutor assignment entry as a unit:
  // If an object entry carries an explicit tutorId/id/uid, it ONLY matches if that ID is in aliasTutorIds
  // (preventing stale tutorEmail/tutorName fields from matching a different tutor!).
  const doesTutorEntryMatch = (entry: any): boolean => {
    if (!entry) return false;
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed) return false;
      return (
        aliasTutorIds.has(trimmed) ||
        (Boolean(email) && normLower(trimmed) === email) ||
        (Boolean(nameLower) && normLower(trimmed) === nameLower)
      );
    }
    if (typeof entry === 'object') {
      const entryIds = [entry.tutorId, entry.id, entry.uid, entry.staffId, entry.userId]
        .map((v: any) => String(v || '').trim())
        .filter(Boolean);
      if (entryIds.length > 0) {
        return entryIds.some((id) => aliasTutorIds.has(id));
      }
      const entryEmail = normLower(entry.tutorEmail || entry.email);
      if (entryEmail) {
        return Boolean(email && entryEmail === email);
      }
      const entryName = normLower(entry.tutorName || entry.name || entry.fullName);
      if (entryName) {
        return Boolean(nameLower && entryName === nameLower);
      }
    }
    return false;
  };

  const doesSchoolHaveAnyAssignedTutors = (s: Record<string, any>): boolean => {
    const topArrays = [
      s.tutors,
      s.assignedTutors,
      s.assignedTutorIds,
      s.assignedStaff,
      s.staffIds,
      s.tutorIds,
    ];
    if (topArrays.some((arr) => Array.isArray(arr) && arr.length > 0)) return true;
    if (s.tutorId || s.staffId || s.assignedTutorId) return true;
    if (
      Array.isArray(s.programs) &&
      s.programs.some(
        (prog: any) =>
          (Array.isArray(prog?.assignedTutors) && prog.assignedTutors.length > 0) ||
          (Array.isArray(prog?.tutors) && prog.tutors.length > 0)
      )
    ) {
      return true;
    }
    return false;
  };

  const isTutorAssignedOnSchoolDoc = (s: Record<string, any>): boolean => {
    const entries: any[] = [
      ...(Array.isArray(s.tutors) ? s.tutors : []),
      ...(Array.isArray(s.assignedTutors) ? s.assignedTutors : []),
      ...(Array.isArray(s.assignedTutorIds) ? s.assignedTutorIds : []),
      ...(Array.isArray(s.assignedStaff) ? s.assignedStaff : []),
      ...(Array.isArray(s.staffIds) ? s.staffIds : []),
      ...(Array.isArray(s.tutorIds) ? s.tutorIds : []),
      ...(s.tutorId ? [String(s.tutorId).trim()] : []),
      ...(s.staffId ? [String(s.staffId).trim()] : []),
      ...(s.assignedTutorId ? [String(s.assignedTutorId).trim()] : []),
    ];
    if (Array.isArray(s.programs)) {
      s.programs.forEach((prog: any) => {
        if (Array.isArray(prog?.assignedTutors)) entries.push(...prog.assignedTutors);
        if (Array.isArray(prog?.tutors)) entries.push(...prog.tutors);
      });
    }
    return entries.some(doesTutorEntryMatch);
  };

  schoolsSnap.docs?.forEach((d: any) => {
    const s = d.data() || {};
    const sId = d.id;
    const sCode = String(s.schoolId || s.code || s.schoolCode || '').trim();
    const sName =
      resolvePartnerSchoolName(s.name, s.schoolName, s.institutionName) || `Partner School (${sId})`;
    schoolNameMap.set(sId, sName);
    if (sCode) schoolNameMap.set(sCode, sName);

    if (isAdmin) {
      assignedSchoolIds.add(sId);
      if (sCode) assignedSchoolIds.add(sCode);
      assignedSchools.push(buildSafeTutorSchoolMeta(sId, sName, sCode, s));
      return;
    }

    const matchedOnSchoolDoc = isTutorAssignedOnSchoolDoc(s);
    const matchedViaStaffAccess =
      staffAccessSchoolIds.has(sId) || Boolean(sCode && staffAccessSchoolIds.has(sCode));
    const schoolHasExplicitTutorRoster = doesSchoolHaveAnyAssignedTutors(s);
    // Only fall back to legacy profileSchoolIds when there is no explicit staffSchoolAccess doc
    // AND the school document itself doesn't assign specific other tutors.
    const matchedViaLegacyProfile =
      !hasExplicitStaffAccessDoc &&
      !schoolHasExplicitTutorRoster &&
      (profileSchoolIds.has(sId) || Boolean(sCode && profileSchoolIds.has(sCode)));

    if (matchedOnSchoolDoc || matchedViaStaffAccess || matchedViaLegacyProfile) {
      assignedSchoolIds.add(sId);
      if (sCode) assignedSchoolIds.add(sCode);
      assignedSchools.push(buildSafeTutorSchoolMeta(sId, sName, sCode, s));
    }
  });

  assignedSchools.sort((a, b) => a.name.localeCompare(b.name));

  const resolvedContext: TutorAssignedContext = {
    uid,
    email,
    name,
    role,
    isAdmin,
    aliasTutorIds,
    assignedSchools,
    assignedSchoolIds,
    schoolNameMap,
  };

  tutorContextMemCache.set(scopeKey, { value: resolvedContext, timestamp: Date.now() });
  return resolvedContext;
  });
}

export async function fetchAcademicStudentsFallback(options?: {
  scope?: string;
  schoolId?: string;
  forceRefresh?: boolean;
}): Promise<AcademicStudentRecord[]> {
  const effective = getEffectiveAuth();
  const currentUser = auth.currentUser;
  if (!currentUser && !effective.isMasquerading) return [];

  const cacheKey = `academic_students_${options?.scope || 'auto'}_${options?.schoolId || 'all'}`;
  if (!options?.forceRefresh) {
    const cachedStudents = getPortalCache<AcademicStudentRecord[]>(
      cacheKey,
      undefined,
      PORTAL_CACHE_TTL.OPERATIONAL_FRESH_MS,
      { allowStale: false }
    );
    if (cachedStudents?.data) {
      return cachedStudents.data;
    }
  }

  return deduplicatePendingRequest(
    `${buildActiveSessionScopeKey()}::${cacheKey}`,
    async () => {
      const uid = String(effective.effectiveUid || currentUser?.uid || '').trim();
      const userSnap = uid ? await getDoc(doc(db, 'users', uid)).catch(() => null) : null;
      const userData: Record<string, any> = userSnap?.exists() ? userSnap.data() || {} : {};
      const rawRole = String(
        effective.effectiveRole ||
          userData.role ||
          sessionStorage.getItem('userRole') ||
          localStorage.getItem('jaystar_cached_user_role') ||
          ''
      )
        .trim()
        .toUpperCase();
      const role =
        options?.scope === 'all'
          ? 'ADMIN'
          : options?.scope === 'school'
          ? 'SCHOOL'
          : options?.scope === 'tutor'
          ? 'TUTOR'
          : rawRole;

      const docs = new Map<string, any>();
      const addDocEntry = (id: string, data: any) => {
        if (!id) return;
        const prev = docs.get(id) || {};
        docs.set(id, { ...prev, ...data, id });
      };

      let schoolNameMap = new Map<string, string>();

      if (['TUTOR', 'STAFF', 'INSTRUCTOR', 'TEACHER', 'FACULTY'].includes(role)) {
        const ctx = await resolveTutorAssignedContext();
        schoolNameMap = ctx.schoolNameMap;
        const nameLower = normLower(ctx.name);

        let indDocs: any[] = [];
        let stdDocs: any[] = [];
        let enrollDocs: any[] = [];
        let schedDocs: any[] = [];

        if (ctx.isAdmin) {
          const [indSnap, stdSnap, enrollSnap, schedSnap] = await Promise.all([
            getDocs(query(collection(db, 'individualStudents'), limit(400))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'students'), limit(400))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'enrollment_requests'), limit(250))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'classSchedules'), limit(250))).catch(() => ({ docs: [] } as any)),
          ]);
          indDocs = indSnap.docs || [];
          stdDocs = stdSnap.docs || [];
          enrollDocs = enrollSnap.docs || [];
          schedDocs = schedSnap.docs || [];
        } else {
          const tutorIdBatches = chunkValues(Array.from(ctx.aliasTutorIds).filter(Boolean), 10);
          const schoolIdBatches = chunkValues(Array.from(ctx.assignedSchoolIds).filter(Boolean), 10);

          const schedQueries: Promise<any>[] = [];
          tutorIdBatches.forEach((batch) => {
            schedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('tutorId', 'in', batch), limit(120))).catch(
                () => ({ docs: [] })
              )
            );
          });
          if (ctx.email) {
            schedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('tutorEmail', '==', ctx.email), limit(80))).catch(
                () => ({ docs: [] })
              )
            );
          }
          schoolIdBatches.forEach((batch) => {
            schedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('schoolId', 'in', batch), limit(150))).catch(
                () => ({ docs: [] })
              )
            );
          });

          const stdQueries: Promise<any>[] = [];
          const indQueries: Promise<any>[] = [];
          const enrollQueries: Promise<any>[] = [];

          schoolIdBatches.forEach((batch) => {
            stdQueries.push(
              getDocs(query(collection(db, 'students'), where('schoolId', 'in', batch), limit(250))).catch(
                () => ({ docs: [] })
              )
            );
            indQueries.push(
              getDocs(query(collection(db, 'individualStudents'), where('schoolId', 'in', batch), limit(250))).catch(
                () => ({ docs: [] })
              )
            );
          });

          tutorIdBatches.forEach((batch) => {
            for (const field of ['tutorId', 'staffId', 'assignedTutorId', 'assignedStaffId', 'instructorId'] as const) {
              stdQueries.push(
                getDocs(query(collection(db, 'students'), where(field, 'in', batch), limit(120))).catch(
                  () => ({ docs: [] })
                )
              );
              indQueries.push(
                getDocs(query(collection(db, 'individualStudents'), where(field, 'in', batch), limit(120))).catch(
                  () => ({ docs: [] })
                )
              );
            }
            stdQueries.push(
              getDocs(
                query(collection(db, 'students'), where('assignedTutorIds', 'array-contains-any', batch), limit(120))
              ).catch(() => ({ docs: [] }))
            );
            indQueries.push(
              getDocs(
                query(
                  collection(db, 'individualStudents'),
                  where('assignedTutorIds', 'array-contains-any', batch),
                  limit(120)
                )
              ).catch(() => ({ docs: [] }))
            );
            enrollQueries.push(
              getDocs(query(collection(db, 'enrollment_requests'), where('tutorId', 'in', batch), limit(100))).catch(
                () => ({ docs: [] })
              )
            );
          });

          if (ctx.email) {
            stdQueries.push(
              getDocs(query(collection(db, 'students'), where('tutorEmail', '==', ctx.email), limit(80))).catch(
                () => ({ docs: [] })
              ),
              getDocs(
                query(collection(db, 'students'), where('assignedTutorEmails', 'array-contains', ctx.email), limit(80))
              ).catch(() => ({ docs: [] }))
            );
            indQueries.push(
              getDocs(
                query(collection(db, 'individualStudents'), where('tutorEmail', '==', ctx.email), limit(80))
              ).catch(() => ({ docs: [] })),
              getDocs(
                query(
                  collection(db, 'individualStudents'),
                  where('assignedTutorEmails', 'array-contains', ctx.email),
                  limit(80)
                )
              ).catch(() => ({ docs: [] }))
            );
          }

          const [schedSnaps, stdSnaps, indSnaps, enrollSnaps] = await Promise.all([
            Promise.all(schedQueries),
            Promise.all(stdQueries),
            Promise.all(indQueries),
            Promise.all(enrollQueries),
          ]);

          const dedupeSnapDocs = (snaps: any[]) => {
            const map = new Map<string, any>();
            snaps.forEach((snap) => snap?.docs?.forEach((d: any) => map.set(d.id, d)));
            return Array.from(map.values());
          };

          schedDocs = dedupeSnapDocs(schedSnaps);
          stdDocs = dedupeSnapDocs(stdSnaps);
          indDocs = dedupeSnapDocs(indSnaps);
          enrollDocs = dedupeSnapDocs(enrollSnaps);
        }

        // Identify any private student IDs linked via classSchedules for this tutor
        const scheduleStudentIds = new Set<string>();
        schedDocs.forEach((d: any) => {
          const sc = d.data() || {};
          const scTutorId = String(sc.tutorId || '').trim();
          const scTutorEmail = normLower(sc.tutorEmail);
          const scTutorName = normLower(sc.tutorName);
          const hasConflictingTutorId = Boolean(scTutorId && !ctx.aliasTutorIds.has(scTutorId));
          const matchesTutor =
            (scTutorId && ctx.aliasTutorIds.has(scTutorId)) ||
            (!hasConflictingTutorId && ctx.email && scTutorEmail === ctx.email) ||
            (!hasConflictingTutorId && nameLower && scTutorName === nameLower);
          if (matchesTutor) {
            if (sc.studentId) {
              const rawSid = String(sc.studentId).trim();
              scheduleStudentIds.add(rawSid);
              if (rawSid.startsWith('student_')) {
                scheduleStudentIds.add(rawSid.replace(/^student_/, ''));
              }
            }
          }
        });

        // Direct fetch any schedule-linked student IDs not already retrieved by scoped queries
        if (!ctx.isAdmin && scheduleStudentIds.size > 0) {
          const alreadyFetchedIds = new Set<string>([
            ...stdDocs.map((d: any) => d.id),
            ...indDocs.map((d: any) => d.id),
          ]);
          const missingIds = Array.from(scheduleStudentIds)
            .filter((sid) => sid && !alreadyFetchedIds.has(sid))
            .slice(0, 40);
          if (missingIds.length > 0) {
            const directSnaps = await Promise.all(
              missingIds.flatMap((sid) => [
                getDoc(doc(db, 'individualStudents', sid))
                  .then((snap) => (snap.exists() ? { col: 'individualStudents', snap } : null))
                  .catch(() => null),
                getDoc(doc(db, 'students', sid))
                  .then((snap) => (snap.exists() ? { col: 'students', snap } : null))
                  .catch(() => null),
              ])
            );
            directSnaps.forEach((item) => {
              if (!item) return;
              if (item.col === 'individualStudents') indDocs.push(item.snap);
              else stdDocs.push(item.snap);
            });
          }
        }

        const isStudentAssignedToTutor = (docId: string, s: Record<string, any>): boolean => {
          if (ctx.isAdmin) return true;
          const sSchoolId = String(s.schoolId || s.school_id || '').trim();
          if (sSchoolId && ctx.assignedSchoolIds.has(sSchoolId)) return true;

          if (scheduleStudentIds.has(docId)) return true;
          if (s.enrollmentRequestId && scheduleStudentIds.has(String(s.enrollmentRequestId))) return true;

          for (const field of assignmentFields) {
            const val = String(s[field] || '').trim();
            if (val && ctx.aliasTutorIds.has(val)) return true;
          }

          if (ctx.email && normLower(s.tutorEmail) === ctx.email) return true;
          if (nameLower && normLower(s.tutorName || s.assignedTutorName) === nameLower) return true;

          if (Array.isArray(s.assignedTutorIds)) {
            if (s.assignedTutorIds.some((id: any) => ctx.aliasTutorIds.has(String(id || '').trim()))) {
              return true;
            }
          }

          if (ctx.email && Array.isArray(s.assignedTutorEmails)) {
            if (s.assignedTutorEmails.some((em: any) => normLower(em) === ctx.email)) {
              return true;
            }
          }

          if (Array.isArray(s.assignedTutors)) {
            const matchedInArray = s.assignedTutors.some((at: any) => {
              if (!at) return false;
              if (typeof at === 'string') return ctx.aliasTutorIds.has(at.trim());
              const atId = String(at.tutorId || at.id || at.uid || at.staffId || '').trim();
              const atEmail = normLower(at.tutorEmail || at.email);
              const atName = normLower(at.tutorName || at.name);
              return (
                (atId && ctx.aliasTutorIds.has(atId)) ||
                (ctx.email && atEmail === ctx.email) ||
                (nameLower && atName === nameLower)
              );
            });
            if (matchedInArray) return true;
          }

          return false;
        };

        stdDocs.forEach((d: any) => {
          const data = d.data() || {};
          if (isStudentAssignedToTutor(d.id, data)) {
            addDocEntry(d.id, { docSource: 'students', ...data });
          }
        });

        indDocs.forEach((d: any) => {
          const data = d.data() || {};
          if (isStudentAssignedToTutor(d.id, data)) {
            addDocEntry(d.id, { docSource: 'individualStudents', ...data });
          }
        });

        // Also check enrollment_requests for any private/parent learner assigned to this tutor
        enrollDocs.forEach((d: any) => {
          const data = d.data() || {};
          if (isStudentAssignedToTutor(d.id, data)) {
            const targetId = String(data.studentDocId || data.studentId || d.id).trim();
            // Check if already present by name
            const cName = normLower(data.studentName || data.childName || data.fullName);
            const alreadyExists = Array.from(docs.values()).some(
              (existing) =>
                existing.id === targetId ||
                (cName && normLower(existing.fullName || existing.studentName || existing.name) === cName)
            );
            if (!alreadyExists && cName) {
              addDocEntry(targetId, {
                fullName: data.studentName || data.childName || data.fullName || 'Private Learner',
                studentName: data.studentName || data.childName || data.fullName || 'Private Learner',
                class: data.class || data.grade || data.studentAge || 'Grade 1',
                plan: data.programName || data.track || data.learningTrack || 'Private Coaching',
                parentId: data.parentId || '',
                parentName: data.parentName || '',
                parentEmail: data.parentEmail || data.email || '',
                tutorId: data.tutorId || ctx.uid,
                tutorName: data.tutorName || ctx.name,
                studentType: 'parent',
                docSource: 'enrollment_requests',
              });
            }
          }
        });
      } else if (role === 'PARENT') {
    const parentEmail = normLower(
      effective.effectiveEmail || userData.email || currentUser?.email || ''
    );
    const [indSnap, stdSnap] = await Promise.all([
      getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', uid), limit(100))).catch(
        () => null
      ),
      getDocs(query(collection(db, 'students'), where('parentId', '==', uid), limit(100))).catch(
        () => null
      ),
    ]);
    indSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'individualStudents', ...d.data() }));
    stdSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'students', ...d.data() }));

    if (parentEmail) {
      const [indEmailSnap, stdEmailSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'individualStudents'), where('parentEmail', '==', parentEmail), limit(100))
        ).catch(() => null),
        getDocs(
          query(collection(db, 'students'), where('parentEmail', '==', parentEmail), limit(100))
        ).catch(() => null),
      ]);
      indEmailSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'individualStudents', ...d.data() }));
      stdEmailSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'students', ...d.data() }));
    }
  } else if (role.includes('SCHOOL')) {
    const sid = String(
      options?.schoolId ||
        effective.effectiveSchoolId ||
        userData.schoolId ||
        userData.schoolDocId ||
        sessionStorage.getItem('schoolId') ||
        sessionStorage.getItem('schoolDocId') ||
        localStorage.getItem('jaystar_cached_school_doc_id') ||
        uid
    );
    for (const colName of ['individualStudents', 'students'] as const) {
      const snap = await getDocs(
        query(collection(db, colName), where('schoolId', '==', sid), limit(400))
      ).catch(() => null);
      snap?.docs.forEach((d) => addDocEntry(d.id, { docSource: colName, ...d.data() }));
    }
  } else if (role.includes('STUDENT')) {
    const candidateId = String(
      effective.effectiveStudentDocId ||
        userData.studentDocId ||
        sessionStorage.getItem('studentDocId') ||
        localStorage.getItem('jaystar_cached_student_doc_id') ||
        ''
    ).trim();
    if (candidateId) {
      for (const colName of ['individualStudents', 'students'] as const) {
        const snap = await getDoc(doc(db, colName, candidateId)).catch(() => null);
        if (snap?.exists()) addDocEntry(snap.id, { docSource: colName, ...snap.data() });
      }
    }
    if (docs.size === 0 && uid) {
      for (const colName of ['individualStudents', 'students'] as const) {
        const snap = await getDocs(
          query(collection(db, colName), where('firebaseUid', '==', uid), limit(10))
        ).catch(() => null);
        snap?.docs.forEach((d) => addDocEntry(d.id, { docSource: colName, ...d.data() }));
      }
    }
  } else if (role.includes('ADMIN')) {
    const [schoolsSnap, indSnap, stdSnap] = await Promise.all([
      getDocs(query(collection(db, 'schools'), limit(300))).catch(() => null),
      getDocs(query(collection(db, 'individualStudents'), limit(500))).catch(() => null),
      getDocs(query(collection(db, 'students'), limit(500))).catch(() => null),
    ]);
    schoolsSnap?.docs.forEach((d) => {
      const sd = d.data() || {};
      schoolNameMap.set(
        d.id,
        resolvePartnerSchoolName(sd.name, sd.schoolName, sd.institutionName) || d.id
      );
    });
    stdSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'students', ...d.data() }));
    indSnap?.docs.forEach((d) => addDocEntry(d.id, { docSource: 'individualStudents', ...d.data() }));
  }

  // Deduplicate by normalized name + schoolId/parentId if duplicate IDs exist across collections
  const deduplicated = new Map<string, AcademicStudentRecord>();
  Array.from(docs.values()).forEach((s) => {
    const fullName = String(s.fullName || s.studentName || s.name || '').trim();
    if (!fullName) return;
    const schoolId = String(s.schoolId || s.school_id || '').trim();
    const schoolName =
      String(s.schoolName || (schoolId ? schoolNameMap.get(schoolId) : '') || '').trim();
    const enrolment = classifyStudentEnrolment({
      ...s,
      schoolId,
      schoolName,
    });
    const isSchoolStudent = enrolment.isSchool;
    const isPrivateStudent = enrolment.isPrivate;

    const normalizedClass = formatNormalizedClassDisplay(
      s.class || s.className || s.grade || s.classLevel,
      'Grade 1'
    );
    const plan = String(
      s.plan || s.programName || s.program || s.track || s.learningTrack || 'Digital Literacy & Tech'
    ).trim();
    const existingCode = String(s.accessCode || s.passcode || s.code || '').trim();

    const record: AcademicStudentRecord = {
      id: s.id,
      fullName,
      studentName: fullName,
      username: String(s.username || s.studentUsername || s.id).trim(),
      email: String(s.email || s.studentEmail || s.parentEmail || '').trim(),
      class: normalizedClass,
      grade: normalizedClass,
      plan,
      track: plan,
      schoolId: isSchoolStudent ? schoolId : '',
      schoolName: isSchoolStudent ? schoolName || 'Partner School' : '',
      parentId: String(s.parentId || s.parentUid || '').trim(),
      parentName: String(s.parentName || s.guardianName || '').trim(),
      parentEmail: String(s.parentEmail || s.guardianEmail || '').trim(),
      tutorId: String(
        s.tutorId || s.staffId || s.assignedTutorId || s.assignedStaffId || s.instructorId || ''
      ).trim(),
      tutorName: String(s.tutorName || s.assignedTutorName || '').trim(),
      firebaseUid: String(s.firebaseUid || s.userId || '').trim(),
      accessCode: existingCode || undefined,
      accessCodeHash: String(s.accessCodeHash || s.passcodeHash || s.codeHash || '').trim() || undefined,
      portalAccessEnabled: s.portalAccessEnabled !== false,
      accountStatus: String(s.accountStatus || s.status || 'ACTIVE').toUpperCase(),
      assignmentCategory: isSchoolStudent ? 'school' : 'private',
      isPrivate: isPrivateStudent,
      privateSubType: enrolment.privateSubType,
      privateLabel: enrolment.privateLabel,
      studentType: isSchoolStudent
        ? 'school'
        : enrolment.privateSubType === 'parent'
        ? 'parent'
        : 'personal',
    };

    deduplicated.set(s.id, record);
  });

      const result = Array.from(deduplicated.values()).sort((a, b) =>
        a.fullName.localeCompare(b.fullName)
      );
      setPortalCache(cacheKey, result, { tags: ['academic_students', 'staff_dashboard'] });
      return result;
    }
  );
}

export async function fetchAcademicSchoolsFallback() {
  const effective = getEffectiveAuth();
  const currentUser = auth.currentUser;
  if (!currentUser && !effective.isMasquerading) return [];

  const uid = String(effective.effectiveUid || currentUser?.uid || '').trim();
  const userSnap = uid ? await getDoc(doc(db, 'users', uid)).catch(() => null) : null;
  const userData: Record<string, any> = userSnap?.exists() ? userSnap.data() || {} : {};
  const role = String(
    effective.effectiveRole ||
      userData.role ||
      sessionStorage.getItem('userRole') ||
      localStorage.getItem('jaystar_cached_user_role') ||
      ''
  )
    .trim()
    .toUpperCase();

  if (['TUTOR', 'STAFF', 'INSTRUCTOR', 'TEACHER', 'FACULTY'].includes(role) || role.includes('ADMIN')) {
    const ctx = await resolveTutorAssignedContext();
    return ctx.assignedSchools;
  }

  const schools = new Map<string, any>();
  if (role.includes('SCHOOL')) {
    const sid = String(
      effective.effectiveSchoolId ||
        userData.schoolId ||
        userData.schoolDocId ||
        sessionStorage.getItem('schoolId') ||
        sessionStorage.getItem('schoolDocId') ||
        localStorage.getItem('jaystar_cached_school_doc_id') ||
        uid
    );
    const snap = await getDoc(doc(db, 'schools', sid)).catch(() => null);
    if (snap?.exists()) schools.set(snap.id, { id: snap.id, ...snap.data() });
  }

  return Array.from(schools.values())
    .map((s) =>
      buildSafeTutorSchoolMeta(
        s.id,
        resolvePartnerSchoolName(s.name, s.schoolName, s.institutionName) || 'School',
        String(s.code || s.schoolCode || '').trim(),
        s
      )
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function handleAssignmentsFallback(url: string, options: RequestInit = {}) {
  const effective = getEffectiveAuth();
  const user = auth.currentUser;
  const uid = effective.effectiveUid || user?.uid;
  if (!uid) throw new Error('Please sign in again.');

  const parsedUrl = new URL(url, window.location.origin);
  const method = (options.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const studentId = parsedUrl.searchParams.get('studentId') || '';
    const snap = studentId
      ? await getDocs(
          query(collection(db, 'assignments'), where('studentId', '==', studentId), limit(150))
        ).catch(() => null)
      : await getDocs(query(collection(db, 'assignments'), limit(200))).catch(() => null);

    const rows = (snap?.docs || []).map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        ...data,
        dueDate: toIso(data.dueDate),
        createdAt: toIso(data.createdAt),
        submittedAt: toIso(data.submittedAt),
        reviewedAt: toIso(data.reviewedAt),
      };
    });
    return { assignments: rows };
  }

  const body = JSON.parse(String(options.body || '{}'));
  const action = String(body.action || '').trim();

  if (action === 'create') {
    const studentId = String(body.studentId || '').trim();
    let studentName = 'Student';
    for (const colName of ['individualStudents', 'students'] as const) {
      const sSnap = await getDoc(doc(db, colName, studentId)).catch(() => null);
      if (sSnap?.exists()) {
        const sd = sSnap.data() || {};
        studentName = sd.fullName || sd.studentName || sd.name || 'Student';
        break;
      }
    }
    const payload = {
      studentId,
      studentName,
      tutorId: uid,
      tutorName:
        effective.effectiveName ||
        user?.displayName ||
        sessionStorage.getItem('userName') ||
        'Tutor',
      title: String(body.title || '').trim(),
      instructions: String(body.instructions || '').trim(),
      dueDate: body.dueDate || null,
      resourceTitle: String(body.resourceTitle || '').trim() || null,
      resourceUrl: String(body.resourceUrl || '').trim() || null,
      status: 'PUBLISHED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const ref = await addDoc(collection(db, 'assignments'), payload);
    return { assignment: { id: ref.id, ...payload } };
  }

  if (action === 'submit') {
    const assignmentId = String(body.assignmentId || '').trim();
    await updateDoc(doc(db, 'assignments', assignmentId), {
      submissionText: String(body.submissionText || '').trim(),
      submissionUrl: String(body.submissionUrl || '').trim() || null,
      status: 'SUBMITTED',
      submittedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  }

  if (action === 'review') {
    const assignmentId = String(body.assignmentId || '').trim();
    const reviewStatus = String(body.reviewStatus || 'COMPLETED').toUpperCase();
    await updateDoc(doc(db, 'assignments', assignmentId), {
      grade: body.grade === '' || body.grade == null ? null : Number(body.grade),
      feedback: String(body.feedback || '').trim(),
      reviewStatus,
      status: reviewStatus,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  }

  return { ok: true };
}

export async function handleMilestonesFallback(url: string, options: RequestInit = {}) {
  const effective = getEffectiveAuth();
  const user = auth.currentUser;
  const uid = effective.effectiveUid || user?.uid;
  if (!uid) throw new Error('Please sign in again.');

  const parsedUrl = new URL(url, window.location.origin);
  const method = (options.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const targetType = (parsedUrl.searchParams.get('targetType') || 'STUDENT').toUpperCase();
    const targetId = parsedUrl.searchParams.get('targetId') || '';
    if (!targetId) return { milestones: [] };
    const snap = await getDocs(
      query(collection(db, 'milestones'), where('targetId', '==', targetId), limit(200))
    ).catch(() => null);
    const milestones = (snap?.docs || [])
      .map((d) => {
        const data = d.data() || {};
        return {
          id: d.id,
          ...data,
          targetType: data.targetType || targetType,
          dueDate: toIso(data.dueDate),
          completedAt: toIso(data.completedAt),
          createdAt: toIso(data.createdAt),
        };
      })
      .filter((m: any) => String(m.targetType || 'STUDENT').toUpperCase() === targetType)
      .sort((a: any, b: any) => Number(a.position || 0) - Number(b.position || 0));
    return { milestones };
  }

  const body = JSON.parse(String(options.body || '{}'));
  const action = String(body.action || '').trim();

  if (action === 'create') {
    const payload = {
      title: String(body.title || '').trim(),
      description: String(body.description || '').trim(),
      targetType: String(body.targetType || 'STUDENT').toUpperCase(),
      targetId: String(body.targetId || '').trim(),
      position: Number(body.position || 1),
      status: 'NOT_STARTED',
      dueDate: body.dueDate || null,
      ownerId: uid,
      ownerName:
        effective.effectiveName ||
        user?.displayName ||
        sessionStorage.getItem('userName') ||
        'Tutor',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const ref = await addDoc(collection(db, 'milestones'), payload);
    return { milestone: { id: ref.id, ...payload } };
  }

  if (action === 'complete' || action === 'status') {
    const milestoneId = String(body.milestoneId || '').trim();
    const status =
      action === 'complete' ? 'COMPLETED' : String(body.status || 'IN_PROGRESS').toUpperCase();
    await updateDoc(doc(db, 'milestones', milestoneId), {
      status,
      completedAt: status === 'COMPLETED' ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  }

  if (action === 'delete') {
    const milestoneId = String(body.milestoneId || '').trim();
    await deleteDoc(doc(db, 'milestones', milestoneId));
    return { deleted: true };
  }

  return { ok: true };
}

export async function handleAssessmentsFallback(url: string, options: RequestInit = {}) {
  const effective = getEffectiveAuth();
  const user = auth.currentUser;
  const uid = effective.effectiveUid || user?.uid;
  if (!uid) throw new Error('Please sign in again.');

  const parsedUrl = new URL(url, window.location.origin);
  const method = (options.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const studentId = parsedUrl.searchParams.get('studentId') || '';
    if (!studentId) return { records: [] };
    const snap = await getDocs(
      query(collection(db, 'academic_assessments'), where('studentId', '==', studentId), limit(100))
    ).catch(() => null);
    const records = (snap?.docs || []).map((d) => ({ id: d.id, ...d.data() }));
    return { records };
  }

  const body = JSON.parse(String(options.body || '{}'));
  const payload = {
    studentId: String(body.studentId || '').trim(),
    title: String(body.title || '').trim(),
    subject: String(body.subject || '').trim(),
    assessmentType: String(body.assessmentType || 'QUIZ').trim(),
    score: body.score === '' || body.score == null ? null : Number(body.score),
    feedback: String(body.feedback || '').trim(),
    assessedBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const ref = await addDoc(collection(db, 'academic_assessments'), payload);
  return { assessment: { id: ref.id, ...payload } };
}

export async function handleAttendanceFallback(url: string, options: RequestInit = {}) {
  const effective = getEffectiveAuth();
  const user = auth.currentUser;
  const uid = effective.effectiveUid || user?.uid;
  if (!uid) throw new Error('Please sign in again.');

  const parsedUrl = new URL(url, window.location.origin);
  const method = (options.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const studentId = parsedUrl.searchParams.get('studentId') || '';
    const scheduleId = parsedUrl.searchParams.get('scheduleId') || '';
    if (!studentId && !scheduleId) return { records: [] };
    const snap =
      scheduleId && !studentId
        ? await getDocs(
            query(collection(db, 'attendance'), where('scheduleId', '==', scheduleId), limit(250))
          ).catch(() => null)
        : await getDocs(
            query(collection(db, 'attendance'), where('studentId', '==', studentId), limit(200))
          ).catch(() => null);
    const records = (snap?.docs || [])
      .map((d) => {
        const data = d.data() || {};
        return {
          id: d.id,
          ...data,
          date: toIso(data.date) || data.dateKey || null,
        };
      })
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));
    return { records };
  }

  const body = JSON.parse(String(options.body || '{}'));

  if (body.action === 'batch' && Array.isArray(body.entries)) {
    const scheduleId = String(body.scheduleId || '').trim();
    const dateKey = String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const sessionTitle = String(body.sessionTitle || '').trim();
    const schoolId = String(body.schoolId || '').trim() || null;
    const savedRecords: Record<string, any>[] = [];

    for (const entry of body.entries) {
      const studentId = String(entry?.studentId || '').trim();
      if (!studentId) continue;
      const docId = buildAttendanceRecordKey({ studentId, dateKey, scheduleId });
      const payload = {
        studentId,
        studentName: String(entry?.studentName || 'Student').trim(),
        tutorId: uid,
        schoolId,
        scheduleId: scheduleId || null,
        sessionTitle: sessionTitle || null,
        date: dateKey,
        dateKey,
        status: String(entry?.status || 'PRESENT').toUpperCase(),
        notes: String(entry?.notes || '').trim(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(
        doc(db, 'attendance', docId),
        { ...payload, createdAt: serverTimestamp() },
        { merge: true }
      );
      savedRecords.push({ id: docId, ...payload });
    }
    return { records: savedRecords, count: savedRecords.length };
  }

  const studentId = String(body.studentId || '').trim();
  const scheduleId = String(body.scheduleId || '').trim();
  const dateKey = String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const docId = buildAttendanceRecordKey({ studentId, dateKey, scheduleId });
  const payload = {
    studentId,
    tutorId: uid,
    scheduleId: scheduleId || null,
    sessionTitle: String(body.sessionTitle || '').trim() || null,
    date: dateKey,
    dateKey,
    status: String(body.status || 'PRESENT').toUpperCase(),
    notes: String(body.notes || '').trim(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'attendance', docId), { ...payload, createdAt: serverTimestamp() }, { merge: true });
  return { record: { id: docId, ...payload } };
}

export async function academicApiWithFallback(path: string, options: RequestInit = {}) {
  const effective = getEffectiveAuth();
  const user = auth.currentUser;
  if (!user && !effective.isMasquerading) throw new Error('Please sign in again.');

  // Always use the unified client-side resolver for academic-students and academic-schools
  // so that tutor alias IDs, impersonation, and school/private categorization are 100% consistent.
  if (path.includes('academic-students')) {
    return { students: await fetchAcademicStudentsFallback(), fallback: true };
  }
  if (path.includes('academic-schools')) {
    return { schools: await fetchAcademicSchoolsFallback(), fallback: true };
  }

  if (user && !effective.isMasquerading) {
    try {
      const token = await user.getIdToken();
      const response = await fetch(path, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(options.headers || {}),
        },
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && !data?.fallback) {
        return data;
      }
    } catch {
      // Fall through to client-side Firestore fallback
    }
  }

  if (path.includes('academic-assignments')) {
    return handleAssignmentsFallback(path, options);
  }
  if (path.includes('academic-milestones')) {
    return handleMilestonesFallback(path, options);
  }
  if (path.includes('academic-assessments')) {
    return handleAssessmentsFallback(path, options);
  }
  if (path.includes('academic-attendance')) {
    return handleAttendanceFallback(path, options);
  }
  return {};
}
