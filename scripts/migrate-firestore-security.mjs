/**
 * Idempotent Firestore Security & Data Hardening Migration CLI
 *
 * Usage:
 *   npm run migrate:firestore-security              # Dry-run inspection only (no writes)
 *   npm run migrate:firestore-security -- --apply   # Apply all 4 hardening migrations live
 *
 * Requires Firebase Admin credentials in environment variables:
 *   FIREBASE_PROJECT_ID (defaults to jaystarbliss-studios)
 *   FIREBASE_CLIENT_EMAIL
 *   FIREBASE_PRIVATE_KEY
 *   (or GOOGLE_APPLICATION_CREDENTIALS pointing to a service account JSON file)
 */

import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import {
  pickPublicBannerSettings,
  pickPublicCloudinarySettings,
  pickPublicEdclubSettings,
  pickPublicGlobalSettings,
} from '../src/lib/publicSettings.ts';
import {
  computeCleanUniqueProgramSlug,
  isCorruptedLegacyProgramSlug,
  normalizeTutorAssignmentsSafe,
} from '../src/lib/programSlugAndStaffUtils.ts';
import { sanitizeAtmosphereConfig } from '../api/_lib/atmosphere.ts';

const SECRET_KEYS = [
  'cloudinaryApiSecret',
  'cloudinaryApiKey',
  'apiSecret',
  'apiKey',
];

function hasAnySecretField(data) {
  if (!data || typeof data !== 'object') return false;
  return SECRET_KEYS.some((key) => {
    const val = data[key];
    return val !== undefined && val !== null && String(val).trim() !== '';
  });
}

function initAdminFirestore() {
  if (getApps().length === 0) {
    const projectId = process.env.FIREBASE_PROJECT_ID || 'jaystarbliss-studios';
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;

    if (clientEmail && rawPrivateKey) {
      initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey: rawPrivateKey.replace(/\\n/g, '\n'),
        }),
        projectId,
      });
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      initializeApp({ projectId });
    } else {
      throw new Error(
        'Missing Firebase Admin credentials. Set FIREBASE_CLIENT_EMAIL & FIREBASE_PRIVATE_KEY (or GOOGLE_APPLICATION_CREDENTIALS), or run the migration from Admin Settings -> Advanced.'
      );
    }
  }
  const databaseId = process.env.FIRESTORE_DATABASE_ID || '(default)';
  return databaseId === '(default)' ? getFirestore() : getFirestore(databaseId);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const db = initAdminFirestore();

  console.log(
    `[migrate-firestore-security] Mode: ${apply ? 'APPLY (LIVE WRITES)' : 'DRY-RUN (READ ONLY)'}`
  );

  const [
    settingsGlobalSnap,
    settingsCloudinarySnap,
    settingsBannerSnap,
    settingsAtmosphereSnap,
    settingsEdclubSnap,
    programsSnap,
    existingStaffSnap,
  ] = await Promise.all([
    db.doc('settings/global').get(),
    db.doc('settings/cloudinary').get(),
    db.doc('settings/banner').get(),
    db.doc('settings/atmosphere').get(),
    db.doc('settings/edclub').get(),
    db.collection('programs').get(),
    db.collection('programInternalStaff').get(),
  ]);

  const globalData = settingsGlobalSnap.exists ? settingsGlobalSnap.data() || {} : {};
  const cloudData = settingsCloudinarySnap.exists ? settingsCloudinarySnap.data() || {} : {};
  const bannerData = settingsBannerSnap.exists ? settingsBannerSnap.data() || {} : {};
  const atmosphereData = settingsAtmosphereSnap.exists ? settingsAtmosphereSnap.data() || null : null;
  const edclubData = settingsEdclubSnap.exists ? settingsEdclubSnap.data() || null : null;

  console.log(
    `1. Legacy secrets present -> settings/global: ${hasAnySecretField(globalData) ? 'YES' : 'NO'}, settings/cloudinary: ${hasAnySecretField(cloudData) ? 'YES' : 'NO'}`
  );

  const publicGlobalPayload = pickPublicGlobalSettings(globalData);
  const publicCloudPayload = pickPublicCloudinarySettings({
    cloudName: cloudData.cloudName || globalData.cloudinaryCloudName,
    uploadPreset: cloudData.uploadPreset || globalData.cloudinaryUploadPreset,
  });

  console.log(
    `2. Allowlisted publicSettings/global keys (${Object.keys(publicGlobalPayload).length}): ${Object.keys(publicGlobalPayload).join(', ')}`
  );

  const usedSlugsLower = new Set();
  const programDocs = programsSnap.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
  for (const item of programDocs) {
    const slug = String(item.data.slug || '').trim();
    if (!isCorruptedLegacyProgramSlug(slug)) {
      usedSlugsLower.add(slug.toLowerCase());
    }
  }

  const existingStaffMap = new Map();
  existingStaffSnap.docs.forEach((d) => existingStaffMap.set(d.id, d.data() || {}));

  const plannedSlugFixes = [];
  const plannedStaffSeparations = [];

  for (const item of programDocs) {
    const title = String(item.data.title || item.data.name || item.id).trim();
    const rawSlug = String(item.data.slug || '').trim();
    if (isCorruptedLegacyProgramSlug(rawSlug)) {
      const nextSlug = computeCleanUniqueProgramSlug(item.id, title, rawSlug, usedSlugsLower);
      plannedSlugFixes.push({ id: item.id, title, rawSlug, nextSlug });
    }
    const hasPublicTutorFields =
      Object.prototype.hasOwnProperty.call(item.data, 'tutorAssignments') ||
      Object.prototype.hasOwnProperty.call(item.data, 'assignedTutorIds');
    if (hasPublicTutorFields) {
      plannedStaffSeparations.push({ id: item.id, title, data: item.data });
    }
  }

  console.log(`3. Legacy corrupted programme slugs to clean: ${plannedSlugFixes.length} / ${programDocs.length}`);
  for (const fix of plannedSlugFixes) {
    console.log(`   - ${fix.id} ("${fix.title}"): "${fix.rawSlug || '(empty)'}" -> "${fix.nextSlug}"`);
  }

  console.log(`4. Programmes with public tutor assignment fields to separate: ${plannedStaffSeparations.length}`);

  if (!apply) {
    console.log('[migrate-firestore-security] Dry-run complete. Re-run with --apply to commit.');
    return;
  }

  const writes = [];
  if (settingsGlobalSnap.exists) {
    writes.push(
      db.doc('settings/global').set(
        {
          cloudinaryApiSecret: FieldValue.delete(),
          cloudinaryApiKey: FieldValue.delete(),
          apiSecret: FieldValue.delete(),
          apiKey: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      )
    );
  }
  if (settingsCloudinarySnap.exists) {
    writes.push(
      db.doc('settings/cloudinary').set(
        {
          apiSecret: FieldValue.delete(),
          apiKey: FieldValue.delete(),
          cloudinaryApiSecret: FieldValue.delete(),
          cloudinaryApiKey: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      )
    );
  }

  writes.push(
    db.doc('publicSettings/global').set(
      {
        ...publicGlobalPayload,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: false }
    )
  );
  writes.push(
    db.doc('publicSettings/cloudinary').set(
      {
        ...publicCloudPayload,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: false }
    )
  );

  if (settingsBannerSnap.exists) {
    writes.push(
      db.doc('publicSettings/banner').set(
        {
          ...pickPublicBannerSettings(bannerData),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: false }
      )
    );
  }

  if (atmosphereData) {
    const sanitizedAtmo = sanitizeAtmosphereConfig(atmosphereData);
    const { updatedBy: _omitUpdatedBy, ...publicAtmosphere } = sanitizedAtmo;
    writes.push(db.doc('publicSettings/atmosphere').set(publicAtmosphere, { merge: false }));
  }

  if (edclubData) {
    writes.push(
      db.doc('publicSettings/edclub').set(
        {
          ...pickPublicEdclubSettings(edclubData),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: false }
      )
    );
  }

  await Promise.all(writes);

  const slugById = new Map(plannedSlugFixes.map((f) => [f.id, f.nextSlug]));
  const staffById = new Map(plannedStaffSeparations.map((s) => [s.id, s.data]));
  const impactedIds = new Set([...slugById.keys(), ...staffById.keys()]);

  let batch = db.batch();
  let ops = 0;
  const flush = async (force = false) => {
    if (ops > 0 && (force || ops >= 350)) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  };

  for (const programId of impactedIds) {
    const programUpdate = { updatedAt: new Date().toISOString() };
    if (slugById.has(programId)) {
      programUpdate.slug = slugById.get(programId);
    }
    if (staffById.has(programId)) {
      const legacyData = staffById.get(programId);
      const existingPrivate = existingStaffMap.get(programId);
      const existingAssignments = normalizeTutorAssignmentsSafe(
        existingPrivate?.tutorAssignments
      );
      const legacyAssignments = normalizeTutorAssignmentsSafe(
        legacyData?.tutorAssignments
      );
      const mergedAssignments =
        existingAssignments.length > 0 ? existingAssignments : legacyAssignments;
      const mergedIds = Array.from(
        new Set(
          [
            ...mergedAssignments.map((a) => a.tutorId),
            ...(Array.isArray(existingPrivate?.assignedTutorIds)
              ? existingPrivate.assignedTutorIds
              : []),
            ...(Array.isArray(legacyData?.assignedTutorIds) ? legacyData.assignedTutorIds : []),
          ]
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        )
      );

      if (mergedAssignments.length > 0 || mergedIds.length > 0) {
        batch.set(
          db.doc(`programInternalStaff/${programId}`),
          {
            programId,
            tutorAssignments: mergedAssignments,
            assignedTutorIds: mergedIds,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        ops += 1;
      }

      programUpdate.tutorAssignments = FieldValue.delete();
      programUpdate.assignedTutorIds = FieldValue.delete();
    }

    batch.set(db.doc(`programs/${programId}`), programUpdate, { merge: true });
    ops += 1;
    await flush(false);
  }

  await flush(true);

  console.log(
    `[migrate-firestore-security] Applied successfully: scrubbed settings/* secrets, populated publicSettings/*, cleaned ${plannedSlugFixes.length} slug(s), and separated tutor assignments on ${plannedStaffSeparations.length} programme(s).`
  );
}

main().catch((err) => {
  console.error('[migrate-firestore-security] Error:', err?.message || err);
  process.exitCode = 1;
});
