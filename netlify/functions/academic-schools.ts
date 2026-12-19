import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  isSchoolBillingEntitledForOperations,
  normalizeSchoolProgrammeRecord,
} from '../../api/_lib/school-programme-entitlement';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const token = (event: any) => {
  const h = event.headers?.authorization || event.headers?.Authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
};
const roleOf = (v: unknown) => String(v || '').trim().toUpperCase();
const blocked = (v: unknown) =>
  ['DISABLED', 'SUSPENDED', 'BANNED'].includes(String(v || 'ACTIVE').toUpperCase());

const toSafeTutorSchoolRecord = (s: Record<string, any>) => {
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
    id: s.id,
    name: s.name || s.schoolName || s.institutionName || 'School',
    code: s.code || s.schoolCode || s.schoolId || '',
    status: s.status || 'Active',
    onboardingStatus: s.onboardingStatus || null,
    isPaidEntitled: isSchoolBillingEntitledForOperations({ schoolDoc: s }),
    programs: safePrograms,
  };
};

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    if (event.httpMethod !== 'GET') return json(405, { error: 'Method Not Allowed' });
    const raw = token(event);
    if (!raw) return json(401, { error: 'Authentication required.' });
    const decoded = await adminAuth.verifyIdToken(raw);
    const userSnap = await adminDb.collection('users').doc(decoded.uid).get();
    if (!userSnap.exists) return json(403, { error: 'Portal profile not found.' });
    const user = userSnap.data() || {};
    if (blocked(user.accountStatus || user.status)) {
      return json(403, { error: 'Your account is not active.' });
    }
    const role = roleOf(user.role);
    const schools = new Map<string, any>();
    if (
      [
        'ADMIN',
        'SUPER_ADMIN',
        'CONTENT_ADMIN',
        'EDUCATION_ADMIN',
        'SERVICES_ADMIN',
        'MARKETING_ADMIN',
        'SUPPORT_ADMIN',
      ].includes(role)
    ) {
      (await adminDb.collection('schools').limit(300).get()).forEach((d) =>
        schools.set(d.id, { id: d.id, ...d.data() })
      );
    } else if (['TUTOR', 'STAFF', 'INSTRUCTOR'].includes(role)) {
      const access = await adminDb.collection('staffSchoolAccess').doc(decoded.uid).get();
      if (access.exists) {
        const data = access.data() || {};
        const ids = Array.from(
          new Set(
            [data.schoolId, ...(Array.isArray(data.schoolIds) ? data.schoolIds : [])]
              .filter(Boolean)
              .map(String)
          )
        );
        for (const id of ids) {
          const snap = await adminDb.collection('schools').doc(id).get();
          if (snap.exists) schools.set(id, { id, ...snap.data() });
        }
      }
    } else if (role === 'SCHOOL') {
      const id = String(user.schoolId || decoded.uid);
      const snap = await adminDb.collection('schools').doc(id).get();
      if (snap.exists) schools.set(id, { id, ...snap.data() });
    }
    const result = Array.from(schools.values())
      .map(toSafeTutorSchoolRecord)
      .sort((a, b) => a.name.localeCompare(b.name));
    return json(200, { schools: result });
  } catch (error) {
    console.warn('Academic schools fallback notice:', error);
    return json(200, { schools: [], fallback: true });
  }
};
