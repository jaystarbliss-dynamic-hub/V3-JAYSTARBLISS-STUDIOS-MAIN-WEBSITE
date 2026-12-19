import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import { getUserRecord } from '../../api/_lib/billing';
import {
  isTrustedSuperAdminCaller,
  prepareSchoolCodingLabOverrideMutation,
  prepareStudentCodingLabOverrideMutation,
  type CodingLabAdminCaller,
} from '../../api/_lib/coding-lab-access-admin';
import { pickLatestStudentCodingLabOverride } from '../../api/_lib/school-programme-entitlement';

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: HEADERS,
  body: JSON.stringify(body),
});

function bearerToken(event: any): string {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

const TRUSTED_SUPER_ADMIN_EMAILS = new Set(['johnrufai242@gmail.com']);

function isQuotaExhaustedError(err: unknown): boolean {
  const code = (err as any)?.code;
  const msg = String((err as any)?.message || err || '');
  return (
    code === 8 ||
    code === 'resource-exhausted' ||
    code === 'RESOURCE_EXHAUSTED' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota exceeded') ||
    msg.includes('429')
  );
}

async function resolveTrustedCaller(
  uid: string,
  email: string,
  decodedToken?: Record<string, any>
): Promise<CodingLabAdminCaller> {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const claimRole = String(
    decodedToken?.role || (decodedToken?.superAdmin === true ? 'SUPER_ADMIN' : '')
  ).trim();
  const displayNameFromToken = String(decodedToken?.name || '').trim();

  // Trusted primary Super Admin email does not need blocking Firestore lookups that can fail under quota spikes.
  if (TRUSTED_SUPER_ADMIN_EMAILS.has(normalizedEmail)) {
    return {
      uid,
      email: normalizedEmail,
      name: displayNameFromToken || normalizedEmail || 'Super Admin',
      role: 'SUPER_ADMIN',
      accountStatus: 'ACTIVE',
    };
  }

  const [userRecord, adminSnap] = await Promise.all([
    getUserRecord(uid, normalizedEmail).catch(() => null),
    adminDb.collection('admins').doc(uid).get().catch(() => null),
  ]);
  const adminDoc = adminSnap?.exists ? (adminSnap.data() as Record<string, any>) : null;
  const effectiveRole = String(adminDoc?.role || (userRecord as any)?.role || claimRole || '').trim();
  const effectiveName = String(
    (userRecord as any)?.fullName ||
      (userRecord as any)?.name ||
      adminDoc?.fullName ||
      adminDoc?.name ||
      displayNameFromToken ||
      normalizedEmail ||
      'Super Admin'
  ).trim();
  const accountStatus = String(
    adminDoc?.accountStatus ||
      adminDoc?.status ||
      (userRecord as any)?.accountStatus ||
      (userRecord as any)?.status ||
      'ACTIVE'
  ).trim();

  return {
    uid,
    email: normalizedEmail,
    name: effectiveName,
    role: effectiveRole,
    accountStatus,
  };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    if (event.httpMethod === 'OPTIONS') {
      return { statusCode: 204, headers: HEADERS, body: '' };
    }
    if (event.httpMethod !== 'POST') {
      return json(405, { ok: false, error: 'Method Not Allowed' });
    }
    if (!hasAdminAuth() || !hasAdminDb()) {
      return json(503, { ok: false, error: 'Server authentication or database service is unavailable.' });
    }

    const token = bearerToken(event);
    if (!token) {
      return json(401, { ok: false, error: 'Authentication required.' });
    }

    let decodedUid = '';
    let decodedEmail = '';
    let decodedClaims: Record<string, any> = {};
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      decodedUid = decoded.uid;
      decodedEmail = String(decoded.email || '').trim().toLowerCase();
      decodedClaims = decoded as Record<string, any>;
    } catch {
      return json(401, { ok: false, error: 'Invalid or expired authentication token.' });
    }

    const caller = await resolveTrustedCaller(decodedUid, decodedEmail, decodedClaims);
    if (!isTrustedSuperAdminCaller(caller)) {
      return json(403, {
        ok: false,
        code: 'SUPER_ADMIN_REQUIRED',
        error: 'Only a Super Admin can manage Coding Lab access overrides.',
      });
    }

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return json(400, { ok: false, error: 'Invalid JSON request body.' });
    }

    const action = String(body.action || '').trim().toLowerCase();

    if (action === 'set_school_coding_lab_override') {
      const schoolId = String(body.schoolId || '').trim();
      if (!schoolId) {
        return json(400, { ok: false, error: 'School ID is required.' });
      }

      const schoolRef = adminDb.collection('schools').doc(schoolId);
      const schoolSnap = await schoolRef.get();
      if (!schoolSnap.exists) {
        return json(404, { ok: false, error: 'School record was not found.' });
      }
      const schoolData = schoolSnap.data() || {};

      const plan = prepareSchoolCodingLabOverrideMutation({
        caller,
        schoolId,
        schoolName: String(schoolData.name || schoolData.schoolName || schoolId),
        mode: String(body.mode || 'DEFAULT'),
        reason: String(body.reason || ''),
        expiresAt: body.expiresAt ?? null,
        previousOverride: schoolData.codingLabAccessOverride,
      });

      if ('error' in plan) {
        return json(plan.statusCode, { ok: false, code: plan.code, error: plan.error });
      }

      const auditRef = adminDb.collection('adminAuditLogs').doc();
      const batch = adminDb.batch();
      batch.set(schoolRef, plan.docPatch, { merge: true });
      batch.set(auditRef, plan.auditEntry);
      await batch.commit();

      return json(200, {
        ok: true,
        schoolId,
        codingLabAccessOverride: plan.override,
        auditId: auditRef.id,
      });
    }

    if (action === 'set_student_coding_lab_override') {
      const studentId = String(body.studentId || body.studentDocId || '').trim();
      const firebaseUid = String(body.firebaseUid || '').trim();
      const studentsDocId = String(body.studentsDocId || '').trim();
      const individualStudentDocId = String(body.individualStudentDocId || '').trim();
      const preferredSource = String(body.docSource || '').trim();
      if (!studentId && !studentsDocId && !individualStudentDocId && !firebaseUid) {
        return json(400, { ok: false, error: 'Student ID is required.' });
      }

      const targetDocMap = new Map<string, FirebaseFirestore.DocumentSnapshot>();
      const addSnap = (snap: FirebaseFirestore.DocumentSnapshot | null | undefined) => {
        if (snap?.exists) {
          targetDocMap.set(`${snap.ref.parent.id}/${snap.id}`, snap);
        }
      };

      const candidateStdIds = Array.from(new Set([studentsDocId, studentId, firebaseUid].filter(Boolean)));
      const candidateIndIds = Array.from(new Set([individualStudentDocId, studentId, firebaseUid].filter(Boolean)));
      const candidateUidSet = new Set([firebaseUid, ...(preferredSource === 'users' && studentId ? [studentId] : [])].filter(Boolean));

      const initialLookups: Promise<any>[] = [
        ...candidateStdIds.map((id) => adminDb.collection('students').doc(id).get().catch(() => null)),
        ...candidateIndIds.map((id) => adminDb.collection('individualStudents').doc(id).get().catch(() => null)),
        ...Array.from(candidateUidSet).map((id) => adminDb.collection('users').doc(id).get().catch(() => null)),
      ];

      for (const uid of candidateUidSet) {
        initialLookups.push(
          adminDb.collection('students').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
          adminDb.collection('students').where('userId', '==', uid).limit(5).get().catch(() => null),
          adminDb.collection('individualStudents').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
          adminDb.collection('individualStudents').where('userId', '==', uid).limit(5).get().catch(() => null)
        );
      }

      const initialResults = await Promise.all(initialLookups);
      for (const res of initialResults) {
        if (!res) continue;
        if (Array.isArray(res.docs)) {
          res.docs.forEach((d: any) => addSnap(d));
        } else {
          addSnap(res);
        }
      }

      // Discover linked firebaseUid/userId or studentDocId from any matched record and pull sibling records
      const discoveredUids = new Set<string>();
      const discoveredStudentDocIds = new Set<string>();
      for (const snap of targetDocMap.values()) {
        const d = snap.data() || {};
        const linkedUid = String(d.firebaseUid || d.userId || '').trim();
        if (linkedUid && !candidateUidSet.has(linkedUid)) discoveredUids.add(linkedUid);
        const linkedDocId = String(d.studentDocId || d.individualStudentId || d.studentRecordId || '').trim();
        if (linkedDocId) discoveredStudentDocIds.add(linkedDocId);
      }

      if (discoveredUids.size > 0 || discoveredStudentDocIds.size > 0) {
        const followUp: Promise<any>[] = [];
        for (const uid of discoveredUids) {
          followUp.push(
            adminDb.collection('users').doc(uid).get().catch(() => null),
            adminDb.collection('students').where('firebaseUid', '==', uid).limit(5).get().catch(() => null),
            adminDb.collection('individualStudents').where('firebaseUid', '==', uid).limit(5).get().catch(() => null)
          );
        }
        for (const sid of discoveredStudentDocIds) {
          followUp.push(
            adminDb.collection('students').doc(sid).get().catch(() => null),
            adminDb.collection('individualStudents').doc(sid).get().catch(() => null)
          );
        }
        const followUpResults = await Promise.all(followUp);
        for (const res of followUpResults) {
          if (!res) continue;
          if (Array.isArray(res.docs)) {
            res.docs.forEach((d: any) => addSnap(d));
          } else {
            addSnap(res);
          }
        }
      }

      if (targetDocMap.size === 0) {
        return json(404, { ok: false, error: 'Authoritative student record was not found.' });
      }

      const allSnaps = Array.from(targetDocMap.values());
      const authoritativeSnap =
        allSnaps.find((s) => preferredSource && s.ref.parent.id === preferredSource) ||
        allSnaps.find((s) => s.ref.parent.id === 'students') ||
        allSnaps.find((s) => s.ref.parent.id === 'individualStudents') ||
        allSnaps[0];

      const studentData = authoritativeSnap.data() || {};
      const previousOverride = pickLatestStudentCodingLabOverride(
        ...allSnaps.map((s) => s.data()?.codingLabAccessOverride)
      );

      const plan = prepareStudentCodingLabOverrideMutation({
        caller,
        studentId: authoritativeSnap.id,
        studentName: String(
          studentData.fullName || studentData.name || studentData.studentName || authoritativeSnap.id
        ),
        schoolId: studentData.schoolId || null,
        mode: String(body.mode || 'DEFAULT'),
        reason: String(body.reason || ''),
        expiresAt: body.expiresAt ?? null,
        previousOverride,
      });

      if ('error' in plan) {
        return json(plan.statusCode, { ok: false, code: plan.code, error: plan.error });
      }

      const auditRef = adminDb.collection('adminAuditLogs').doc();
      const batch = adminDb.batch();
      for (const snap of allSnaps) {
        batch.set(snap.ref, plan.docPatch, { merge: true });
      }
      batch.set(auditRef, plan.auditEntry);
      await batch.commit();

      return json(200, {
        ok: true,
        studentId: authoritativeSnap.id,
        codingLabAccessOverride: plan.override,
        auditId: auditRef.id,
      });
    }

    return json(400, { ok: false, error: `Unsupported action "${action}".` });
  } catch (err) {
    console.error('[admin-coding-lab-access] error:', err);
    if (isQuotaExhaustedError(err)) {
      return json(429, {
        ok: false,
        code: 'QUOTA_EXHAUSTED',
        error: 'Database quota is temporarily busy. Please wait a few seconds and try again.',
      });
    }
    return json(500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to update Coding Lab access override.',
    });
  }
};
