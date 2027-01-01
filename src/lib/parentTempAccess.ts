import { sendPasswordResetEmail } from 'firebase/auth';
import { addDoc, collection, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from './firebase';

export interface IssuedParentTempCredential {
  parentId: string;
  parentName: string;
  email: string;
  temporaryPassword: string;
  expiresAt: string;
  authPasswordUpdated: boolean;
}

const generateClientTempPassword = (): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const randomBytes = new Uint8Array(10);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(randomBytes);
  } else {
    throw new Error('Secure random generator is unavailable in this browser.');
  }
  let tokenPart = '';
  for (let i = 0; i < randomBytes.length; i++) {
    tokenPart += alphabet[randomBytes[i] % alphabet.length];
  }
  return `JBS-${tokenPart}-26!`;
};

const sha256Hex = async (value: string): Promise<string> => {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Cryptographic hashing is unavailable in this browser.');
  }
  const encoded = new TextEncoder().encode(value);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

/**
 * Issues a 72-hour single-use temporary access password for a parent account.
 * Calls the authoritative server endpoint (`admin-parent-family` with `action: 'issue_temp_password'`)
 * to update Firebase Auth directly and persist only the SHA-256 hash in Firestore.
 * Falls back cleanly to hashed Firestore credential metadata if Netlify functions are offline.
 */
export async function issueParentTemporaryPassword(params: {
  parentId: string;
  email: string;
  parentName: string;
}): Promise<IssuedParentTempCredential> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const cleanName = String(params.parentName || 'Parent / Guardian').trim();
  const cleanParentId = String(params.parentId || '').trim();

  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('This parent account does not have a valid email address on file.');
  }

  const token = await auth.currentUser?.getIdToken().catch(() => '');
  if (token) {
    try {
      const res = await fetch('/.netlify/functions/admin-parent-family', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...getDatabaseHeaders(),
        },
        body: JSON.stringify({
          action: 'issue_temp_password',
          parentId: cleanParentId,
          email: cleanEmail,
          parentName: cleanName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.temporaryPassword && !data?.fallback) {
        return {
          parentId: String(data.parentId || cleanParentId),
          parentName: String(data.parentName || cleanName),
          email: String(data.email || cleanEmail),
          temporaryPassword: String(data.temporaryPassword),
          expiresAt: String(
            data.tempPasswordExpiresAt || new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
          ),
          authPasswordUpdated: data.authPasswordUpdated !== false,
        };
      }
      if (res.status >= 400 && res.status < 500 && data?.error) {
        throw new Error(String(data.error));
      }
    } catch (err: any) {
      if (err?.message && !String(err.message).toLowerCase().includes('fetch')) {
        // Surface real validation/permission errors from the server
        if (
          err.message.includes('Administrator') ||
          err.message.includes('parent accounts') ||
          err.message.includes('valid parent email')
        ) {
          throw err;
        }
      }
      // Otherwise proceed to client-side cryptographic fallback
    }
  }

  const issuedPassword = generateClientTempPassword();
  const tempPasswordHash = await sha256Hex(issuedPassword);
  const issuedAtIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

  const credentialMeta = {
    email: cleanEmail,
    tempPasswordHash,
    forcePasswordReset: true,
    tempPasswordSingleUse: true,
    tempPasswordIssuedAt: issuedAtIso,
    tempPasswordExpiresAt: expiresAtIso,
    tempPasswordIssuedBy: auth.currentUser?.uid || 'admin',
    updatedAt: serverTimestamp(),
  };

  if (cleanParentId) {
    await setDoc(doc(db, 'parents', cleanParentId), credentialMeta, { merge: true }).catch(() => undefined);
    await setDoc(doc(db, 'users', cleanParentId), credentialMeta, { merge: true }).catch(() => undefined);
  }

  await setDoc(
    doc(db, 'invites', cleanEmail),
    {
      name: cleanName,
      role: 'PARENT',
      parentUid: cleanParentId || null,
      status: 'ACTIVE',
      ...credentialMeta,
    },
    { merge: true }
  ).catch(() => undefined);

  const existingUsersSnap = await getDocs(
    query(collection(db, 'users'), where('email', '==', cleanEmail))
  ).catch(() => null);
  if (existingUsersSnap && !existingUsersSnap.empty) {
    await Promise.all(
      existingUsersSnap.docs.map((uDoc) => {
        const uRole = String(uDoc.data()?.role || '').toLowerCase();
        if (uRole && !['parent', 'guardian', 'user'].includes(uRole)) return Promise.resolve();
        return setDoc(doc(db, 'users', uDoc.id), credentialMeta, { merge: true }).catch(() => undefined);
      })
    );
  }

  await addDoc(collection(db, 'adminAuditLogs'), {
    action: 'PARENT_TEMP_PASSWORD_ISSUED',
    actorUid: auth.currentUser?.uid || 'admin',
    actorEmail: auth.currentUser?.email || '',
    targetUid: cleanParentId || null,
    targetEmail: cleanEmail,
    targetName: cleanName,
    expiresAt: expiresAtIso,
    timestamp: serverTimestamp(),
  }).catch(() => undefined);

  return {
    parentId: cleanParentId,
    parentName: cleanName,
    email: cleanEmail,
    temporaryPassword: issuedPassword,
    expiresAt: expiresAtIso,
    authPasswordUpdated: false,
  };
}

/**
 * Sends a branded password reset email to a parent (with automatic Firebase Auth fallback).
 */
export async function sendParentResetLinkEmail(email: string): Promise<string> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('A valid parent email address is required.');
  }

  try {
    const res = await fetch('/.netlify/functions/auth-password-reset', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify({ email: cleanEmail }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && !data?.fallback) {
      return String(data.message || `Password reset link sent to ${cleanEmail}.`);
    }
  } catch {
    // Fall through to Firebase client reset email
  }

  await sendPasswordResetEmail(auth, cleanEmail);
  return `Password reset link sent to ${cleanEmail}.`;
}
