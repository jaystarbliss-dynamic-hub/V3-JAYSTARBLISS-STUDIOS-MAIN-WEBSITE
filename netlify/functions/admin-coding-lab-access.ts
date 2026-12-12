import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb } from '../../api/_lib/firebase-admin';
import { getUserRecord } from '../../api/_lib/billing';
import {
  isTrustedSuperAdminCaller,
  prepareSchoolCodingLabOverrideMutation,
  prepareStudentCodingLabOverrideMutation,
  type CodingLabAdminCaller,
} from '../../api/_lib/coding-lab-access-admin';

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
      const studentsDocId = String(body.studentsDocId || '').trim();
      const individualStudentDocId = String(body.individualStudentDocId || '').trim();
      const preferredSource = String(body.docSource || '').trim();
      if (!studentId && !studentsDocId && !individualStudentDocId) {
        return json(400, { ok: false, error: 'Student ID is required.' });
      }

      const primaryStdId = studentsDocId || studentId;
      const primaryIndId = individualStudentDocId || studentId;

      const [stdSnap, indSnap] = await Promise.all([
        primaryStdId
          ? adminDb.collection('students').doc(primaryStdId).get()
          : Promise.resolve(null),
        primaryIndId
          ? adminDb.collection('individualStudents').doc(primaryIndId).get()
          : Promise.resolve(null),
      ]);

      const authoritativeSnap =
        preferredSource === 'individualStudents'
          ? indSnap?.exists
            ? indSnap
            : stdSnap?.exists
            ? stdSnap
            : null
          : preferredSource === 'students'
          ? stdSnap?.exists
            ? stdSnap
            : indSnap?.exists
            ? indSnap
            : null
          : stdSnap?.exists
          ? stdSnap
          : indSnap?.exists
          ? indSnap
          : null;

      if (!authoritativeSnap) {
        return json(404, { ok: false, error: 'Authoritative student record was not found.' });
      }

      const studentData = authoritativeSnap.data() || {};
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
        previousOverride: studentData.codingLabAccessOverride,
      });

      if ('error' in plan) {
        return json(plan.statusCode, { ok: false, code: plan.code, error: plan.error });
      }

      const auditRef = adminDb.collection('adminAuditLogs').doc();
      const batch = adminDb.batch();
      // Update only existing authoritative student record(s) — never create phantom docs or mutate users/billing
      if (stdSnap?.exists) {
        batch.set(stdSnap.ref, plan.docPatch, { merge: true });
      }
      if (indSnap?.exists) {
        batch.set(indSnap.ref, plan.docPatch, { merge: true });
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
