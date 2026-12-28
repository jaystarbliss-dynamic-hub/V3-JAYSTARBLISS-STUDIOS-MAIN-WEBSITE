import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  },
  body: JSON.stringify(body),
});

const EMAIL_DUPLICATE_MESSAGE =
  'This email address is already registered. Each email can only be used for one account. Please sign in or use a different email address.';

const normalizeEmail = (raw: unknown): string => String(raw ?? '').trim().toLowerCase();

const emailToDocKey = (cleanEmail: string): string =>
  encodeURIComponent(cleanEmail).replace(/\./g, '%2E');

const COLLECTIONS_TO_CHECK: Array<{ name: string; fields: string[] }> = [
  { name: 'users', fields: ['email'] },
  { name: 'parents', fields: ['email'] },
  { name: 'individualStudents', fields: ['email'] },
  { name: 'students', fields: ['email'] },
  { name: 'tutors', fields: ['email'] },
  { name: 'staff', fields: ['email'] },
  { name: 'schools', fields: ['contactEmail', 'email'] },
  { name: 'tutor_applications', fields: ['email'] },
  { name: 'student_requests', fields: ['email'] },
];

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);

  if (event.httpMethod === 'OPTIONS') {
    return json(200, { ok: true });
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const cleanEmail = normalizeEmail(body.email);
    const excludeIds = new Set<string>(
      Array.isArray(body.excludeIds)
        ? body.excludeIds.map((v: unknown) => String(v || '').trim()).filter(Boolean)
        : []
    );

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return json(200, {
        available: false,
        cleanEmail,
        reason: 'Please enter a valid email address.',
      });
    }

    // 1. Check Firebase Authentication first (authoritative global identity store)
    try {
      const existingAuth = await adminAuth.getUserByEmail(cleanEmail);
      if (existingAuth && !excludeIds.has(existingAuth.uid)) {
        return json(200, {
          available: false,
          cleanEmail,
          reason: EMAIL_DUPLICATE_MESSAGE,
        });
      }
    } catch (authErr: any) {
      if (authErr?.code !== 'auth/user-not-found') {
        console.warn('check-email-availability auth lookup notice:', authErr?.code || authErr?.message);
      }
    }

    // 2. Check emailRegistry
    try {
      const regSnap = await adminDb.collection('emailRegistry').doc(emailToDocKey(cleanEmail)).get();
      if (regSnap.exists) {
        const ownerId = String(regSnap.data()?.ownerId || '');
        if (!ownerId || !excludeIds.has(ownerId)) {
          return json(200, {
            available: false,
            cleanEmail,
            reason: EMAIL_DUPLICATE_MESSAGE,
          });
        }
      }
    } catch {
      // Continue with collection checks
    }

    // 3. Check canonical Firestore account & application collections
    for (const col of COLLECTIONS_TO_CHECK) {
      for (const field of col.fields) {
        try {
          const snap = await adminDb
            .collection(col.name)
            .where(field, '==', cleanEmail)
            .limit(5)
            .get();
          for (const docSnap of snap.docs) {
            const data = docSnap.data() || {};
            const status = String(data.status || data.accountStatus || '').toUpperCase();
            if (status === 'DELETED' || status === 'REJECTED') continue;
            const uid = String(data.uid || data.firebaseUid || docSnap.id || '');
            if (!excludeIds.has(docSnap.id) && (!uid || !excludeIds.has(uid))) {
              return json(200, {
                available: false,
                cleanEmail,
                reason: EMAIL_DUPLICATE_MESSAGE,
              });
            }
          }
        } catch {
          // Ignore individual collection lookup failures
        }
      }
    }

    return json(200, { available: true, cleanEmail });
  } catch (err: any) {
    console.error('check-email-availability error:', err);
    return json(500, { error: 'Unable to verify email availability right now.' });
  }
};
