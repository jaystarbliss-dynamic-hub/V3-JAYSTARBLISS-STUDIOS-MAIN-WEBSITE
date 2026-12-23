import type { Handler } from '@netlify/functions';
import { adminAuth, adminDb, applyRequestDatabaseHeader } from '../../api/_lib/firebase-admin';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  detectScheduleOverlaps,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
} from '../../api/_lib/atmosphere';

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  },
  body: JSON.stringify(body),
});

function extractBearerToken(headers: Record<string, string | undefined>): string {
  const raw = headers.authorization || headers.Authorization || '';
  return raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
}

async function verifyAuthoritativeAdmin(uid: string): Promise<{
  isAdmin: boolean;
  role: string;
}> {
  const [adminSnap, userSnap] = await Promise.all([
    adminDb.collection('admins').doc(uid).get().catch(() => null),
    adminDb.collection('users').doc(uid).get().catch(() => null),
  ]);

  if (adminSnap?.exists) {
    const role = String(adminSnap.data()?.role || 'admin').toLowerCase();
    return { isAdmin: true, role };
  }

  const userRole = String(userSnap?.data()?.role || '').toLowerCase();
  if (userRole === 'admin' || userRole === 'super_admin' || userRole === 'superadmin') {
    return { isAdmin: true, role: userRole };
  }

  return { isAdmin: false, role: userRole || 'unknown' };
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);

  if (event.httpMethod === 'GET') {
    try {
      const snap = await adminDb.collection('settings').doc('atmosphere').get();
      const config = snap.exists
        ? sanitizeAtmosphereConfig(snap.data())
        : { ...DEFAULT_ATMOSPHERE_CONFIG };
      return json(200, { ok: true, config });
    } catch (err) {
      console.error('Atmosphere config read failed:', err);
      return json(200, { ok: true, config: { ...DEFAULT_ATMOSPHERE_CONFIG } });
    }
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { ok: false, error: 'Method Not Allowed' });
  }

  try {
    const bearer = extractBearerToken(event.headers as Record<string, string | undefined>);
    if (!bearer) {
      return json(401, { ok: false, error: 'Administrator authentication required.' });
    }

    const decoded = await adminAuth.verifyIdToken(bearer);
    const adminCheck = await verifyAuthoritativeAdmin(decoded.uid);
    if (!adminCheck.isAdmin) {
      return json(403, {
        ok: false,
        error: 'Only authorised administrators can modify Seasonal & Event Atmosphere settings.',
      });
    }

    const body = JSON.parse(event.body || '{}') as Record<string, unknown>;
    const action = String(body.action || 'save_config').trim();

    const docRef = adminDb.collection('settings').doc('atmosphere');
    const existingSnap = await docRef.get();
    const prevConfig: AtmosphereConfig = existingSnap.exists
      ? sanitizeAtmosphereConfig(existingSnap.data())
      : { ...DEFAULT_ATMOSPHERE_CONFIG };

    let nextConfig: AtmosphereConfig;
    let auditAction = 'atmosphere_config_updated';
    let auditSummary = 'Updated Seasonal & Event Atmosphere settings';

    if (action === 'emergency_disable') {
      nextConfig = {
        ...prevConfig,
        atmosphereEnabled: false,
        configurationVersion: prevConfig.configurationVersion + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: decoded.uid,
        updatedByEmail: decoded.email || '',
      };
      auditAction = 'atmosphere_emergency_disabled';
      auditSummary = 'Emergency-disabled Seasonal & Event Atmosphere globally';
    } else if (action === 'restore_normal') {
      nextConfig = {
        ...DEFAULT_ATMOSPHERE_CONFIG,
        pageCoverage: prevConfig.pageCoverage,
        configurationVersion: prevConfig.configurationVersion + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: decoded.uid,
        updatedByEmail: decoded.email || '',
      };
      auditAction = 'atmosphere_restored_normal';
      auditSummary = 'Restored normal Jaystarbliss Studios appearance (no season, no event)';
    } else {
      const sanitized = sanitizeAtmosphereConfig(body.config);
      nextConfig = {
        ...sanitized,
        configurationVersion: Math.max(prevConfig.configurationVersion + 1, sanitized.configurationVersion),
        updatedAt: new Date().toISOString(),
        updatedBy: decoded.uid,
        updatedByEmail: decoded.email || '',
      };
      auditSummary = `Atmosphere ${nextConfig.atmosphereEnabled ? 'enabled' : 'disabled'} · Season: ${nextConfig.activeSeason} · Event: ${nextConfig.activeEvent} · Intensity: ${nextConfig.intensity}`;
    }

    const overlaps = detectScheduleOverlaps(nextConfig.schedules);

    await docRef.set(nextConfig, { merge: false });

    // Record authoritative admin audit trail
    await adminDb
      .collection('activityLogs')
      .add({
        type: 'atmosphere_settings',
        action: auditAction,
        message: auditSummary,
        description: auditSummary,
        actorId: decoded.uid,
        userId: decoded.uid,
        userEmail: decoded.email || '',
        userType: adminCheck.role,
        route: '/admin/settings',
        method: 'POST',
        details: {
          atmosphereEnabled: nextConfig.atmosphereEnabled,
          activeSeason: nextConfig.activeSeason,
          activeEvent: nextConfig.activeEvent,
          intensity: nextConfig.intensity,
          scheduleEnabled: nextConfig.scheduleEnabled,
          scheduleCount: nextConfig.schedules.length,
          configurationVersion: nextConfig.configurationVersion,
        },
        timestamp: new Date(),
        source: 'admin_atmosphere_settings',
      })
      .catch((auditErr) => console.warn('Atmosphere audit log warning:', auditErr));

    return json(200, {
      ok: true,
      config: nextConfig,
      overlaps,
    });
  } catch (err) {
    console.error('Admin atmosphere update error:', err);
    return json(500, { ok: false, error: 'Unable to update atmosphere configuration.' });
  }
};
