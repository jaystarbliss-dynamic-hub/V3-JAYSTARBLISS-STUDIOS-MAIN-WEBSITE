import type { Handler } from '@netlify/functions';
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  hasAdminAuth,
  hasAdminDb,
} from '../../api/_lib/firebase-admin';
import { getUserRecord } from '../../api/_lib/billing';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  sanitizeAtmosphereConfig,
} from '../../api/_lib/atmosphere';

const HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const TRUSTED_SUPER_ADMIN_EMAILS = new Set(['johnrufai242@gmail.com']);
const ADMIN_ROLES = new Set(['admin', 'super_admin', 'superadmin']);

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: HEADERS,
  body: JSON.stringify(body),
});

function bearerToken(event: any): string {
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function resolveAdminCaller(uid: string, email: string, claims: Record<string, any>) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (TRUSTED_SUPER_ADMIN_EMAILS.has(normalizedEmail)) {
    return {
      isAdmin: true,
      uid,
      email: normalizedEmail,
      name: String(claims?.name || normalizedEmail || 'Super Admin'),
      role: 'super_admin',
    };
  }

  const [userRecord, adminSnap] = await Promise.all([
    getUserRecord(uid, normalizedEmail).catch(() => null),
    adminDb.collection('admins').doc(uid).get().catch(() => null),
  ]);

  const adminDoc = adminSnap?.exists ? (adminSnap.data() as Record<string, any>) : null;
  const rawRole = String(
    adminDoc?.role ||
      (userRecord as any)?.role ||
      claims?.role ||
      (claims?.superAdmin === true ? 'super_admin' : '')
  )
    .trim()
    .toLowerCase();

  const status = String(
    adminDoc?.accountStatus ||
      adminDoc?.status ||
      (userRecord as any)?.accountStatus ||
      (userRecord as any)?.status ||
      'ACTIVE'
  )
    .trim()
    .toUpperCase();

  const active = status !== 'DISABLED' && status !== 'SUSPENDED' && status !== 'BANNED';
  const isAdmin = active && (ADMIN_ROLES.has(rawRole) || Boolean(adminDoc?.isAdmin) || Boolean((userRecord as any)?.isAdmin));

  return {
    isAdmin,
    uid,
    email: normalizedEmail,
    name: String(
      adminDoc?.fullName ||
        adminDoc?.name ||
        (userRecord as any)?.fullName ||
        (userRecord as any)?.name ||
        claims?.name ||
        normalizedEmail ||
        'Admin'
    ).trim(),
    role: rawRole || 'unknown',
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

    const caller = await resolveAdminCaller(decodedUid, decodedEmail, decodedClaims);
    if (!caller.isAdmin) {
      return json(403, {
        ok: false,
        code: 'ADMIN_REQUIRED',
        error: 'Only verified administrators can update platform Atmosphere settings.',
      });
    }

    let body: Record<string, any> = {};
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return json(400, { ok: false, error: 'Invalid JSON request body.' });
    }

    const action = String(body.action || 'save_atmosphere_config').trim().toLowerCase();
    const docRef = adminDb.collection('settings').doc('atmosphere');
    const prevSnap = await docRef.get().catch(() => null);
    const prevConfig = prevSnap?.exists ? prevSnap.data() : DEFAULT_ATMOSPHERE_CONFIG;

    let nextConfig = sanitizeAtmosphereConfig(body.config || DEFAULT_ATMOSPHERE_CONFIG, caller.email || caller.uid);
    if (action === 'emergency_disable') {
      nextConfig = sanitizeAtmosphereConfig(
        { ...prevConfig, emergencyDisable: true, enabled: false },
        caller.email || caller.uid
      );
    } else if (action === 'restore_normal') {
      nextConfig = sanitizeAtmosphereConfig(
        {
          ...DEFAULT_ATMOSPHERE_CONFIG,
          enabled: false,
          emergencyDisable: false,
          activeSeason: 'none',
          activeEvent: 'none',
        },
        caller.email || caller.uid
      );
    } else if (action !== 'save_atmosphere_config') {
      return json(400, { ok: false, error: `Unsupported action "${action}".` });
    }

    const publicDocRef = adminDb.collection('publicSettings').doc('atmosphere');
    const auditRef = adminDb.collection('adminAuditLogs').doc();
    const batch = adminDb.batch();
    batch.set(docRef, nextConfig, { merge: false });
    batch.set(publicDocRef, nextConfig, { merge: false });
    batch.set(auditRef, {
      action: `atmosphere.${action}`,
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorName: caller.name,
      actorRole: caller.role,
      reason: String(body.reason || 'Updated Seasonal & Event Atmosphere settings').slice(0, 240),
      previousSummary: {
        enabled: Boolean((prevConfig as any)?.enabled),
        emergencyDisable: Boolean((prevConfig as any)?.emergencyDisable),
        activeSeason: (prevConfig as any)?.activeSeason || 'none',
        activeEvent: (prevConfig as any)?.activeEvent || 'none',
      },
      nextSummary: {
        enabled: nextConfig.enabled,
        emergencyDisable: nextConfig.emergencyDisable,
        activeSeason: nextConfig.activeSeason,
        activeEvent: nextConfig.activeEvent,
        intensity: nextConfig.intensity,
        scheduleCount: nextConfig.schedules.length,
      },
      createdAt: new Date().toISOString(),
    });
    await batch.commit();

    return json(200, {
      ok: true,
      config: nextConfig,
      auditId: auditRef.id,
    });
  } catch (err) {
    console.error('[admin-atmosphere] error:', err);
    return json(500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save Atmosphere settings.',
    });
  }
};
