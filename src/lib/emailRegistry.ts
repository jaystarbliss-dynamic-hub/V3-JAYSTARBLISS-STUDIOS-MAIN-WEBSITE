import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from './firebase';

export const EMAIL_DUPLICATE_MESSAGE =
  'This email address is already registered. Each email can only be used for one account. Please sign in or use a different email address.';

export function normalizeEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmailFormat(raw: string): boolean {
  const clean = normalizeEmail(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * Deterministic Firestore document key for emailRegistry/{key}.
 * Avoids '/', '.', and uppercase variance.
 */
export function emailToDocKey(rawEmail: string): string {
  const clean = normalizeEmail(rawEmail);
  return encodeURIComponent(clean).replace(/\./g, '%2E');
}

export interface EmailAvailabilityResult {
  available: boolean;
  cleanEmail: string;
  reason?: string;
}

const CLIENT_EMAIL_COLLECTIONS: Array<{ name: string; fields: string[] }> = [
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

/**
 * Checks whether an email address is already registered anywhere on the platform.
 * Uses the backend check-email-availability function (which checks Firebase Auth + Firestore)
 * and falls back/reinforces with client Firestore emailRegistry & collection checks.
 */
export async function checkEmailAvailability(
  rawEmail: string,
  excludeIds: string[] = []
): Promise<EmailAvailabilityResult> {
  const cleanEmail = normalizeEmail(rawEmail);

  if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
    return {
      available: false,
      cleanEmail,
      reason: 'Please enter a valid email address.',
    };
  }

  const excludeSet = new Set(excludeIds.filter(Boolean));

  // 1. Authoritative backend check (Firebase Auth + Admin Firestore across all collections)
  try {
    const res = await fetch('/.netlify/functions/check-email-availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        excludeIds: Array.from(excludeSet),
      }),
    });
    if (res.ok) {
      const payload = await res.json().catch(() => null);
      if (payload && typeof payload.available === 'boolean') {
        if (!payload.available) {
          return {
            available: false,
            cleanEmail,
            reason: payload.reason || EMAIL_DUPLICATE_MESSAGE,
          };
        }
        // Backend confirmed not in Firebase Auth or admin Firestore; also verify registry below if needed
        return { available: true, cleanEmail };
      }
    }
  } catch {
    // Fall through to Firestore client checks if local dev server doesn't proxy Netlify functions
  }

  // 2. Direct Firestore emailRegistry lookup (publicly readable by exact key, zero PII)
  try {
    const key = emailToDocKey(cleanEmail);
    const regSnap = await getDoc(doc(db, 'emailRegistry', key));
    if (regSnap.exists()) {
      const ownerId = String(regSnap.data()?.ownerId || '');
      if (!ownerId || !excludeSet.has(ownerId)) {
        return {
          available: false,
          cleanEmail,
          reason: EMAIL_DUPLICATE_MESSAGE,
        };
      }
    }
  } catch {
    // Ignore permission errors if rule not yet deployed
  }

  // 3. Client collection scan (works for signed-in admins / public readable registries)
  for (const colCfg of CLIENT_EMAIL_COLLECTIONS) {
    for (const field of colCfg.fields) {
      try {
        const snap = await getDocs(
          query(collection(db, colCfg.name), where(field, '==', cleanEmail))
        );
        for (const docSnap of snap.docs) {
          const data = docSnap.data() || {};
          const uid = String(data.uid || data.firebaseUid || docSnap.id || '');
          const status = String(data.status || data.accountStatus || '').toUpperCase();
          if (status === 'DELETED' || status === 'REJECTED') continue;
          if (!excludeSet.has(docSnap.id) && (!uid || !excludeSet.has(uid))) {
            return {
              available: false,
              cleanEmail,
              reason: EMAIL_DUPLICATE_MESSAGE,
            };
          }
        }
      } catch {
        // Collection may be restricted for unauthenticated visitors
      }
    }
  }

  return { available: true, cleanEmail };
}

/**
 * Reserves an email address in the global emailRegistry collection once an account is created.
 */
export async function claimGlobalEmail(
  rawEmail: string,
  ownerInfo: {
    ownerId: string;
    role: string;
    fullName?: string;
  }
): Promise<void> {
  const cleanEmail = normalizeEmail(rawEmail);
  if (!cleanEmail || !isValidEmailFormat(cleanEmail)) return;
  const key = emailToDocKey(cleanEmail);
  try {
    await setDoc(
      doc(db, 'emailRegistry', key),
      {
        email: cleanEmail,
        ownerId: ownerInfo.ownerId,
        role: String(ownerInfo.role || 'USER').toUpperCase(),
        claimedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Global email registry claim notice:', err);
  }
}
