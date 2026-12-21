import type { Handler } from '@netlify/functions';
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getAdminDbPair,
} from '../../api/_lib/firebase-admin';
import {
  commitPrimaryAndReplicate,
  type PrimaryWriteItem,
} from '../../api/_lib/database-replication';
import { enforceEntitlementOrLock } from '../../api/_lib/subscription-service';
import { buildServerStudentAccessIndexEntry } from '../../api/_lib/student-login-compat.mjs';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const blocked = (v: unknown) =>
  ['DISABLED', 'SUSPENDED', 'BANNED'].includes(String(v || 'ACTIVE').toUpperCase());

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  try {
    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      return json(503, { error: 'Authoritative primary database is unavailable.' });
    }
    const raw = event.headers?.authorization || event.headers?.Authorization || '';
    if (!raw.startsWith('Bearer ')) return json(401, { error: 'Authentication required.' });
    const entitlementGuard = await enforceEntitlementOrLock(event);
    if (!entitlementGuard.ok) return entitlementGuard.response;
    const decoded = entitlementGuard.decoded;
    const callerSnap = await primaryDb.collection('users').doc(decoded.uid).get();
    const caller = callerSnap.data() || {};
    if (String(caller.role || '').toUpperCase() !== 'SCHOOL' || blocked(caller.accountStatus || caller.status)) {
      return json(403, { error: 'Only active school administrators can manage their roster.' });
    }
    const schoolId = String(caller.schoolId || '').trim();
    if (!schoolId) return json(403, { error: 'School account is not linked to a school.' });
    const body = JSON.parse(event.body || '{}');
    const studentId = String(body.studentId || '').trim();
    const action = String(body.action || 'disable').toLowerCase();
    if (!studentId || !['disable', 'enable'].includes(action)) {
      return json(400, { error: 'Invalid roster action.' });
    }

    const [indSnap, stuSnap] = await Promise.all([
      primaryDb.collection('individualStudents').doc(studentId).get(),
      primaryDb.collection('students').doc(studentId).get(),
    ]);
    const primarySnap = indSnap.exists ? indSnap : stuSnap.exists ? stuSnap : null;
    if (!primarySnap) return json(404, { error: 'Student record not found.' });
    const student = primarySnap.data() || {};
    if (String(student.schoolId || '') !== schoolId) {
      return json(403, { error: 'This student does not belong to your school.' });
    }

    const active = action === 'enable';
    const now = new Date();
    const statusPatch = {
      portalAccessEnabled: active,
      accountStatus: active ? 'ACTIVE' : 'DISABLED',
      status: active ? 'ACTIVE' : 'DISABLED',
      updatedAt: now,
    };

    const writeItems: PrimaryWriteItem[] = [];
    if (indSnap.exists) {
      writeItems.push({
        collection: 'individualStudents',
        documentId: studentId,
        operation: 'update',
        data: statusPatch,
        merge: true,
        reason: `school_student_status_${action}`,
      });
    }
    if (stuSnap.exists) {
      writeItems.push({
        collection: 'students',
        documentId: studentId,
        operation: 'update',
        data: statusPatch,
        merge: true,
        reason: `school_student_status_${action}`,
      });
    }

    const uid = String(student.firebaseUid || student.userId || '').trim();
    if (uid) {
      writeItems.push({
        collection: 'users',
        documentId: uid,
        operation: 'update',
        data: statusPatch,
        merge: true,
        reason: `school_student_status_${action}_user`,
      });
      try {
        await adminAuth.updateUser(uid, { disabled: !active });
      } catch (error) {
        console.warn('Could not sync Firebase Auth status:', error);
      }
    }

    // Synchronize studentAccessIndex active flag so disabled students are blocked immediately
    const indexEntry = buildServerStudentAccessIndexEntry(studentId, {
      ...student,
      ...statusPatch,
    });
    if (indexEntry) {
      for (const h of indexEntry.codeHashes) {
        writeItems.push({
          collection: 'studentAccessIndex',
          documentId: h,
          operation: 'update',
          data: { ...indexEntry.payload, active },
          merge: true,
          reason: `school_student_status_${action}_index`,
        });
      }
    }

    const replication = await commitPrimaryAndReplicate({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: writeItems,
      actorUid: decoded.uid,
    });

    await primaryDb.collection('activityLogs').add({
      actorId: decoded.uid,
      action: active ? 'SCHOOL_STUDENT_REACTIVATED' : 'SCHOOL_STUDENT_REMOVED_FROM_PORTAL',
      targetId: studentId,
      targetType: 'student',
      schoolId,
      timestamp: now,
      metadata: { portalAccessEnabled: active, replicationStatus: replication.replicationStatus },
    });

    return json(200, {
      success: true,
      studentId,
      portalAccessEnabled: active,
      accountStatus: active ? 'ACTIVE' : 'DISABLED',
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
    });
  } catch (error) {
    console.error('School student status error:', error);
    return json(500, { error: 'Unable to update the student portal access.' });
  }
};
