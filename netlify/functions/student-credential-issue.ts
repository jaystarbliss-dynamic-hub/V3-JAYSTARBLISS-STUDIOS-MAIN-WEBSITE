import type { Handler } from '@netlify/functions';
import { createHash, randomBytes } from 'node:crypto';
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getAdminDbPair,
  hasAdminAuth,
  hasAdminDb,
} from '../../api/_lib/firebase-admin';
import {
  commitPrimaryAndReplicate,
  type PrimaryWriteItem,
} from '../../api/_lib/database-replication';
import { enforceEntitlementOrLock } from '../../api/_lib/subscription-service';
import {
  buildServerStudentAccessIndexEntry,
  buildStudentCodeHashes,
} from '../../api/_lib/student-login-compat.mjs';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const bearer = (event: any) => {
  const value = event.headers?.authorization || event.headers?.Authorization || '';
  return value.startsWith('Bearer ') ? value.slice(7) : '';
};
const blocked = (value: unknown) =>
  ['SUSPENDED', 'BANNED', 'DISABLED'].includes(String(value || 'ACTIVE').toUpperCase());
const hashCode = (value: string) => createHash('sha256').update(value.trim().toUpperCase()).digest('hex');
const makeCode = () => `JBS-${randomBytes(5).toString('hex').toUpperCase()}`;
const roleOf = (value: unknown) => String(value || '').trim().toLowerCase();
const isAssigned = (student: any, uid: string) =>
  [
    student.tutorId,
    student.staffId,
    student.assignedTutorId,
    student.assignedStaffId,
    student.instructorId,
  ].some((value) => String(value || '') === uid) ||
  (Array.isArray(student.assignedTutors) &&
    student.assignedTutors.some(
      (t: any) => String(t?.tutorId || '') === uid || String(t?.staffId || '') === uid
    ));

function collectExistingCodeHashes(record: Record<string, any> | null | undefined): string[] {
  if (!record || typeof record !== 'object') return [];
  const hashes = new Set<string>();
  const rawCodes = [
    record.accessCode,
    record.passcode,
    record.code,
    record.studentCode,
    record.loginCode,
    record.accessPin,
    record.customPassword,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  for (const raw of rawCodes) {
    for (const h of buildStudentCodeHashes(raw)) {
      hashes.add(h);
    }
  }
  for (const existingHash of [record.accessCodeHash, record.passcodeHash, record.codeHash]) {
    const cleaned = String(existingHash || '').trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(cleaned)) hashes.add(cleaned);
  }
  return Array.from(hashes);
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  try {
    if (!hasAdminAuth() || !hasAdminDb()) {
      return json(200, { fallback: true });
    }
    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      return json(503, { error: 'Authoritative primary database is unavailable. Credentials were not issued.' });
    }

    const token = bearer(event);
    if (!token) return json(401, { error: 'Authentication required.' });
    const decoded = await adminAuth.verifyIdToken(token);
    const callerSnap = await primaryDb.collection('users').doc(decoded.uid).get();
    if (!callerSnap.exists) return json(403, { error: 'Portal profile not found.' });
    const caller = callerSnap.data() || {};
    const callerRole = roleOf(caller.role);
    if (blocked(caller.accountStatus || caller.status)) return json(403, { error: 'Your account is not active.' });
    const isAdmin = [
      'admin',
      'super_admin',
      'content_admin',
      'education_admin',
      'services_admin',
      'marketing_admin',
      'support_admin',
    ].includes(callerRole);
    const isTeachingStaff = ['staff', 'tutor', 'instructor'].includes(callerRole);
    const isSchool = ['school', 'school_admin', 'schooladmin', 'partner_school', 'institution'].includes(callerRole);
    if (!isAdmin && !isTeachingStaff && !isSchool) {
      return json(403, { error: 'You are not authorized to issue student credentials.' });
    }

    if (isSchool) {
      const lockCheck = await enforceEntitlementOrLock(event);
      if (!lockCheck.ok) return lockCheck.response;
    }

    const body = JSON.parse(event.body || '{}');
    const studentId = String(body.studentId || '').trim();
    if (!studentId) return json(400, { error: 'A student record is required.' });

    const [indSnap, stuSnap] = await Promise.all([
      primaryDb.collection('individualStudents').doc(studentId).get(),
      primaryDb.collection('students').doc(studentId).get(),
    ]);
    const studentSnap = indSnap.exists ? indSnap : stuSnap.exists ? stuSnap : null;
    if (!studentSnap) return json(404, { error: 'Student record not found.' });
    const student = studentSnap.data() || {};
    const existingCollections: string[] = [];
    if (indSnap.exists) existingCollections.push('individualStudents');
    if (stuSnap.exists) existingCollections.push('students');

    if (blocked(student.accountStatus || student.status)) {
      return json(403, { error: 'This student account is not active.' });
    }

    const hasSchoolAccess = async (uid: string, schoolId: string) => {
      if (!schoolId) return false;
      const snap = await primaryDb.collection('staffSchoolAccess').doc(uid).get();
      if (!snap.exists) return false;
      const d = snap.data() || {};
      const ids = Array.isArray(d.schoolIds) ? d.schoolIds.map(String) : [];
      if (d.schoolId) ids.push(String(d.schoolId));
      return ids.includes(String(schoolId));
    };

    if (isTeachingStaff && !isAssigned(student, decoded.uid) && !(await hasSchoolAccess(decoded.uid, String(student.schoolId || '').trim()))) {
      return json(403, {
        error: 'You can only issue credentials for students in your assigned school(s) or students assigned to you.',
      });
    }

    if (isSchool) {
      let schoolId = String(caller.schoolId || '').trim();
      if (!schoolId) {
        const sDoc = await primaryDb.collection('schools').doc(decoded.uid).get();
        if (sDoc.exists) {
          schoolId = sDoc.id;
        } else {
          const userEmail = (caller.email || decoded.email || '').toLowerCase();
          if (userEmail) {
            const byEmail = await primaryDb.collection('schools').where('contactEmail', '==', userEmail).limit(1).get();
            if (!byEmail.empty) schoolId = byEmail.docs[0].id;
            else {
              const byEmail2 = await primaryDb.collection('schools').where('email', '==', userEmail).limit(1).get();
              if (!byEmail2.empty) schoolId = byEmail2.docs[0].id;
              else {
                const byAdminEmail = await primaryDb.collection('schools').where('adminEmail', '==', userEmail).limit(1).get();
                if (!byAdminEmail.empty) schoolId = byAdminEmail.docs[0].id;
              }
            }
          }
          if (!schoolId) {
            const byAdminUid = await primaryDb.collection('schools').where('adminUid', '==', decoded.uid).limit(1).get();
            if (!byAdminUid.empty) schoolId = byAdminUid.docs[0].id;
          }
        }
      }
      if (
        !schoolId ||
        (String(student.schoolId || '').trim().toLowerCase() !== schoolId.toLowerCase() &&
          String(student.schoolId || '') !== decoded.uid)
      ) {
        return json(403, { error: 'You can only issue credentials for students in your school.' });
      }
    }

    let username = String(student.username || '').trim().toLowerCase();
    if (!username) {
      const baseName =
        String(student.fullName || student.studentName || 'student')
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 10) || 'student';
      username = `${baseName}${Math.floor(100 + Math.random() * 900)}`;
    }

    const accessCode = makeCode();
    const accessCodeHash = hashCode(accessCode);
    const duplicate = await primaryDb
      .collection('studentAccessIndex')
      .doc(accessCodeHash)
      .get();
    if (duplicate.exists && String(duplicate.data()?.studentDocId || '') !== studentId) {
      return json(409, { error: 'A credential collision occurred. Please try again.' });
    }

    // Collect old code hashes BEFORE updating so rotated codes are immediately invalidated
    const oldCodeHashes = new Set<string>([
      ...collectExistingCodeHashes(indSnap.exists ? indSnap.data() : null),
      ...collectExistingCodeHashes(stuSnap.exists ? stuSnap.data() : null),
    ]);

    const now = new Date();
    const credentialPayload = {
      username,
      accessCode,
      passcode: accessCode,
      code: accessCode,
      accessCodeHash,
      portalAccessEnabled: true,
      accountStatus: 'ACTIVE',
      status: 'ACTIVE',
      credentialIssuedAt: now.toISOString(),
      credentialIssuedBy: decoded.uid,
      updatedAt: now,
    };

    const issuedAccessIndex = buildServerStudentAccessIndexEntry(studentId, {
      ...student,
      ...credentialPayload,
    });
    const newHashSet = new Set<string>(issuedAccessIndex?.codeHashes || []);

    const writeItems: PrimaryWriteItem[] = [];
    for (const col of existingCollections) {
      writeItems.push({
        collection: col,
        documentId: studentId,
        operation: 'update',
        data: credentialPayload,
        merge: true,
        reason: 'student_credential_issue',
      });
    }

    // Delete obsolete access-code hashes from studentAccessIndex (and propagate tombstone deletions!)
    for (const oldHash of oldCodeHashes) {
      if (!newHashSet.has(oldHash)) {
        writeItems.push({
          collection: 'studentAccessIndex',
          documentId: oldHash,
          operation: 'delete',
          reason: 'student_credential_rotate_revoke',
        });
      }
    }

    // Write new zero-PII SHA-256 access index entries
    if (issuedAccessIndex) {
      for (const h of issuedAccessIndex.codeHashes) {
        writeItems.push({
          collection: 'studentAccessIndex',
          documentId: h,
          operation: 'update',
          data: issuedAccessIndex.payload,
          merge: true,
          reason: 'student_credential_issue_index',
        });
      }
    }

    const linkedUid = String(student.firebaseUid || student.userId || '').trim();
    if (linkedUid) {
      const authUser = await adminAuth.getUser(linkedUid).catch(() => null);
      if (authUser) {
        await adminAuth
          .updateUser(linkedUid, {
            disabled: false,
            ...(accessCode.length >= 6 ? { password: accessCode } : {}),
          })
          .catch(() => null);
      }
      writeItems.push({
        collection: 'users',
        documentId: linkedUid,
        operation: 'update',
        data: {
          username,
          accessCode,
          passcode: accessCode,
          code: accessCode,
          accessCodeHash,
          portalAccessEnabled: true,
          accountStatus: 'ACTIVE',
          status: 'ACTIVE',
          updatedAt: now,
        },
        merge: true,
        reason: 'student_credential_issue_user',
      });
    }

    const replication = await commitPrimaryAndReplicate({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: writeItems,
      actorUid: decoded.uid,
    });

    await primaryDb
      .collection('activityLogs')
      .add({
        actorId: decoded.uid,
        action: 'STUDENT_CREDENTIAL_ISSUED',
        targetId: studentId,
        targetType: 'student',
        schoolId: student.schoolId || null,
        timestamp: now,
        metadata: { username, issuedRole: callerRole, replicationStatus: replication.replicationStatus },
      })
      .catch(() => null);

    return json(200, {
      student: {
        id: studentId,
        fullName: student.fullName || student.studentName || 'Student',
        username,
        portal: '/portal',
      },
      credentials: { username, accessCode, portal: '/portal' },
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
    });
  } catch (error: any) {
    console.error('Student credential issuance error:', error?.message || String(error));
    return json(500, {
      error: 'Could not issue student credentials right now. Please retry.',
    });
  }
};
