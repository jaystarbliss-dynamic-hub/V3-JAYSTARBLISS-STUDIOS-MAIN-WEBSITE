import type { Handler } from '@netlify/functions';
import { createHash } from 'node:crypto';
import {
  adminAuth,
  applyRequestDatabaseHeader,
  getAdminDbPair,
} from '../../api/_lib/firebase-admin';
import {
  commitPrimaryAndReplicate,
  type PrimaryWriteItem,
} from '../../api/_lib/database-replication';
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

function extractCodeHashesFromDoc(data: Record<string, any> | undefined): string[] {
  if (!data) return [];
  const hashes = new Set<string>();
  for (const field of [
    data.accessCode,
    data.passcode,
    data.code,
    data.studentCode,
    data.loginCode,
    data.customPassword,
  ]) {
    const raw = String(field || '').trim();
    if (raw) {
      for (const h of buildStudentCodeHashes(raw)) hashes.add(h);
    }
  }
  for (const hField of [data.accessCodeHash, data.passcodeHash, data.codeHash]) {
    const cleaned = String(hField || '').trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(cleaned)) hashes.add(cleaned);
  }
  return Array.from(hashes);
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });

  try {
    const token = bearer(event);
    if (!token) return json(401, { error: 'Authentication required.' });

    const body = JSON.parse(event.body || '{}');
    const newPassword = String(body.newPassword || '').trim();

    if (!newPassword || newPassword.length < 8) {
      return json(400, { error: 'Password must be at least 8 characters long.' });
    }

    let decoded: any;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch (verifyErr: any) {
      const msg = String(verifyErr?.message || '');
      if (msg.includes('not configured') || msg.includes('Firebase Admin')) {
        return json(200, {
          success: true,
          fallback: true,
          message: 'Client password sync active.',
        });
      }
      return json(401, { error: 'Invalid or expired authentication session.' });
    }

    const { primaryDbId, secondaryDbId, primaryDb, secondaryDb } = getAdminDbPair();
    if (!primaryDb) {
      return json(503, { error: 'Authoritative primary database is unavailable. Password was not updated.' });
    }

    const uid = decoded.uid;
    const email = (decoded.email || '').toLowerCase().trim();
    const sha256Hash = createHash('sha256').update(newPassword).digest('hex');
    const upperSha256Hash = createHash('sha256').update(newPassword.toUpperCase()).digest('hex');
    const now = new Date();

    // 1. Update Firebase Auth password
    await adminAuth.updateUser(uid, { password: newPassword });

    // 2. Read authoritative user & student documents from primary DB
    const userSnap = await primaryDb.collection('users').doc(uid).get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    const oldHashes = new Set<string>(extractCodeHashesFromDoc(userData));

    const writeItems: PrimaryWriteItem[] = [
      {
        collection: 'users',
        documentId: uid,
        operation: 'update',
        data: {
          passwordHash: sha256Hash,
          customPasswordHash: sha256Hash,
          accessCodeHash: upperSha256Hash,
          customPassword: newPassword,
          forcePasswordReset: false,
          mustResetPassword: false,
          passwordUpdatedAt: now,
          updatedAt: now,
        },
        merge: true,
        reason: 'student_change_password_user',
      },
    ];

    const studentPatch = {
      passwordHash: sha256Hash,
      customPasswordHash: sha256Hash,
      accessCodeHash: upperSha256Hash,
      customPassword: newPassword,
      accessCode: newPassword,
      passcode: newPassword,
      code: newPassword,
      forcePasswordReset: false,
      mustResetPassword: false,
      passwordUpdatedAt: now,
      updatedAt: now,
    };

    const matchedStudentDocs: Array<{ collection: string; id: string; data: Record<string, any> }> = [];
    const studentDocId = String(userData.studentDocId || '').trim();
    if (studentDocId) {
      for (const coll of ['individualStudents', 'students']) {
        const sSnap = await primaryDb.collection(coll).doc(studentDocId).get();
        if (sSnap.exists) {
          matchedStudentDocs.push({ collection: coll, id: sSnap.id, data: sSnap.data() || {} });
        }
      }
    }

    if (matchedStudentDocs.length === 0) {
      for (const coll of ['individualStudents', 'students']) {
        let qSnap = await primaryDb.collection(coll).where('firebaseUid', '==', uid).limit(1).get();
        if (qSnap.empty) {
          qSnap = await primaryDb.collection(coll).where('userId', '==', uid).limit(1).get();
        }
        if (qSnap.empty && email) {
          qSnap = await primaryDb.collection(coll).where('email', '==', email).limit(1).get();
        }
        if (!qSnap.empty) {
          matchedStudentDocs.push({
            collection: coll,
            id: qSnap.docs[0].id,
            data: qSnap.docs[0].data() || {},
          });
        }
      }
    }

    const newHashSet = new Set<string>();
    for (const sDoc of matchedStudentDocs) {
      for (const h of extractCodeHashesFromDoc(sDoc.data)) oldHashes.add(h);
      writeItems.push({
        collection: sDoc.collection,
        documentId: sDoc.id,
        operation: 'update',
        data: studentPatch,
        merge: true,
        reason: 'student_change_password_record',
      });

      const rebuiltIndex = buildServerStudentAccessIndexEntry(sDoc.id, {
        ...sDoc.data,
        ...studentPatch,
      });
      if (rebuiltIndex) {
        for (const h of rebuiltIndex.codeHashes) {
          newHashSet.add(h);
          writeItems.push({
            collection: 'studentAccessIndex',
            documentId: h,
            operation: 'update',
            data: rebuiltIndex.payload,
            merge: true,
            reason: 'student_change_password_index',
          });
        }
      }
    }

    // Revoke obsolete hashes so old password/code can no longer resolve via studentAccessIndex
    for (const oldHash of oldHashes) {
      if (!newHashSet.has(oldHash)) {
        writeItems.push({
          collection: 'studentAccessIndex',
          documentId: oldHash,
          operation: 'delete',
          reason: 'student_change_password_revoke_old',
        });
      }
    }

    const replication = await commitPrimaryAndReplicate({
      primaryDb,
      secondaryDb,
      primaryDbId,
      secondaryDbId,
      items: writeItems,
      actorUid: uid,
    });

    return json(200, {
      success: true,
      replicationStatus: replication.replicationStatus,
      replicationWarning: replication.warning,
      message: 'Password successfully updated. You can now use your new password to sign in.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('not configured') || msg.includes('Firebase Admin')) {
      return json(200, {
        success: true,
        fallback: true,
        message: 'Client password sync active.',
      });
    }
    console.error('Student password change error:', err?.message || String(err));
    return json(500, { error: 'Failed to update password. Please try again.' });
  }
};
