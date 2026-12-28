import React, { useState } from 'react';
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { invalidatePublicSettingsCache } from '../../lib/publicSettingsClient';
import {
  pickPublicBannerSettings,
  pickPublicCloudinarySettings,
  pickPublicEdclubSettings,
  pickPublicGlobalSettings,
} from '../../lib/publicSettings';
import {
  PROGRAM_INTERNAL_STAFF_COLLECTION,
  computeCleanUniqueProgramSlug,
  isCorruptedLegacyProgramSlug,
} from '../../lib/programInternalStaff';
import { normalizeProgrammeTutorAssignmentsClient } from '../../lib/programHierarchy';
import { sanitizeAtmosphereConfig } from '../../../api/_lib/atmosphere';

interface SlugFixPreview {
  programId: string;
  title: string;
  oldSlug: string;
  newSlug: string;
}

interface SecurityInspectionReport {
  inspectedAt: string;
  settingsGlobalHasSecrets: boolean;
  settingsCloudinaryHasSecrets: boolean;
  publicSettingsMissing: string[];
  publicSettingsHaveSecrets: string[];
  totalPrograms: number;
  corruptedSlugFixes: SlugFixPreview[];
  programsWithPublicTutorFields: Array<{
    programId: string;
    title: string;
    assignmentCount: number;
  }>;
}

const SECRET_KEYS = [
  'cloudinaryApiSecret',
  'cloudinaryApiKey',
  'apiSecret',
  'apiKey',
];

function hasAnySecretField(data: Record<string, unknown> | undefined | null): boolean {
  if (!data || typeof data !== 'object') return false;
  return SECRET_KEYS.some((key) => {
    const val = data[key];
    return val !== undefined && val !== null && String(val).trim() !== '';
  });
}

export const AdminSecurityMigrationPanel: React.FC = () => {
  const [inspecting, setInspecting] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [confirmMigration, setConfirmMigration] = useState(false);
  const [report, setReport] = useState<SecurityInspectionReport | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const inspectLiveFirestore = async (): Promise<SecurityInspectionReport> => {
    const [
      settingsGlobalSnap,
      settingsCloudinarySnap,
      settingsBannerSnap,
      settingsAtmosphereSnap,
      settingsEdclubSnap,
      pubGlobalSnap,
      pubCloudinarySnap,
      pubBannerSnap,
      pubAtmosphereSnap,
      pubEdclubSnap,
      programsSnap,
    ] = await Promise.all([
      getDoc(doc(db, 'settings', 'global')),
      getDoc(doc(db, 'settings', 'cloudinary')),
      getDoc(doc(db, 'settings', 'banner')),
      getDoc(doc(db, 'settings', 'atmosphere')),
      getDoc(doc(db, 'settings', 'edclub')),
      getDoc(doc(db, 'publicSettings', 'global')),
      getDoc(doc(db, 'publicSettings', 'cloudinary')),
      getDoc(doc(db, 'publicSettings', 'banner')),
      getDoc(doc(db, 'publicSettings', 'atmosphere')),
      getDoc(doc(db, 'publicSettings', 'edclub')),
      getDocs(query(collection(db, 'programs'), limit(500))),
    ]);

    const settingsGlobalData = settingsGlobalSnap.exists() ? settingsGlobalSnap.data() : {};
    const settingsCloudinaryData = settingsCloudinarySnap.exists()
      ? settingsCloudinarySnap.data()
      : {};

    const publicSettingsMissing: string[] = [];
    const publicSettingsHaveSecrets: string[] = [];

    const pairs: Array<[string, boolean, typeof pubGlobalSnap]> = [
      ['publicSettings/global', settingsGlobalSnap.exists(), pubGlobalSnap],
      ['publicSettings/cloudinary', settingsCloudinarySnap.exists() || settingsGlobalSnap.exists(), pubCloudinarySnap],
      ['publicSettings/banner', settingsBannerSnap.exists(), pubBannerSnap],
      ['publicSettings/atmosphere', settingsAtmosphereSnap.exists(), pubAtmosphereSnap],
      ['publicSettings/edclub', settingsEdclubSnap.exists(), pubEdclubSnap],
    ];

    for (const [label, sourceExists, pubSnap] of pairs) {
      if (sourceExists && !pubSnap.exists()) {
        publicSettingsMissing.push(label);
      }
      if (pubSnap.exists() && hasAnySecretField(pubSnap.data())) {
        publicSettingsHaveSecrets.push(label);
      }
    }

    // Reserve existing valid slugs first so repaired slugs never collide
    const usedSlugsLower = new Set<string>();
    const programDocs = programsSnap.docs.map((d) => ({
      id: d.id,
      data: d.data() || {},
    }));

    for (const item of programDocs) {
      const slug = String(item.data.slug || '').trim();
      if (!isCorruptedLegacyProgramSlug(slug)) {
        usedSlugsLower.add(slug.toLowerCase());
      }
    }

    const corruptedSlugFixes: SlugFixPreview[] = [];
    const programsWithPublicTutorFields: Array<{
      programId: string;
      title: string;
      assignmentCount: number;
    }> = [];

    for (const item of programDocs) {
      const title = String(item.data.title || item.data.name || item.id).trim();
      const rawSlug = String(item.data.slug || '').trim();
      if (isCorruptedLegacyProgramSlug(rawSlug)) {
        const newSlug = computeCleanUniqueProgramSlug(
          item.id,
          title,
          rawSlug,
          usedSlugsLower
        );
        corruptedSlugFixes.push({
          programId: item.id,
          title,
          oldSlug: rawSlug || '(empty)',
          newSlug,
        });
      }

      const hasTutorAssignments = Object.prototype.hasOwnProperty.call(
        item.data,
        'tutorAssignments'
      );
      const hasAssignedTutorIds = Object.prototype.hasOwnProperty.call(
        item.data,
        'assignedTutorIds'
      );
      if (hasTutorAssignments || hasAssignedTutorIds) {
        const normalized = normalizeProgrammeTutorAssignmentsClient(
          item.data.tutorAssignments
        );
        programsWithPublicTutorFields.push({
          programId: item.id,
          title,
          assignmentCount: normalized.length,
        });
      }
    }

    return {
      inspectedAt: new Date().toLocaleTimeString(),
      settingsGlobalHasSecrets: hasAnySecretField(settingsGlobalData),
      settingsCloudinaryHasSecrets: hasAnySecretField(settingsCloudinaryData),
      publicSettingsMissing,
      publicSettingsHaveSecrets,
      totalPrograms: programDocs.length,
      corruptedSlugFixes,
      programsWithPublicTutorFields,
    };
  };

  const handleInspect = async () => {
    setInspecting(true);
    setStatusMessage(null);
    try {
      const result = await inspectLiveFirestore();
      setReport(result);
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Unable to inspect live Firestore documents.',
      });
    } finally {
      setInspecting(false);
    }
  };

  const handleApplyMigration = async () => {
    if (!confirmMigration) {
      setStatusMessage({
        type: 'error',
        text: 'Check the confirmation box before applying live Firestore hardening updates.',
      });
      return;
    }

    setMigrating(true);
    setStatusMessage(null);

    try {
      const [
        settingsGlobalSnap,
        settingsCloudinarySnap,
        settingsBannerSnap,
        settingsAtmosphereSnap,
        settingsEdclubSnap,
        programsSnap,
      ] = await Promise.all([
        getDoc(doc(db, 'settings', 'global')),
        getDoc(doc(db, 'settings', 'cloudinary')),
        getDoc(doc(db, 'settings', 'banner')),
        getDoc(doc(db, 'settings', 'atmosphere')),
        getDoc(doc(db, 'settings', 'edclub')),
        getDocs(query(collection(db, 'programs'), limit(500))),
      ]);

      const globalData = settingsGlobalSnap.exists() ? settingsGlobalSnap.data() : {};
      const cloudData = settingsCloudinarySnap.exists() ? settingsCloudinarySnap.data() : {};
      const bannerData = settingsBannerSnap.exists() ? settingsBannerSnap.data() : {};
      const atmosphereData = settingsAtmosphereSnap.exists() ? settingsAtmosphereSnap.data() : null;
      const edclubData = settingsEdclubSnap.exists() ? settingsEdclubSnap.data() : null;

      // 1. Scrub Cloudinary secrets from settings/global & settings/cloudinary
      const settingsWrites: Promise<void>[] = [];
      if (settingsGlobalSnap.exists()) {
        settingsWrites.push(
          setDoc(
            doc(db, 'settings', 'global'),
            {
              cloudinaryApiSecret: deleteField(),
              cloudinaryApiKey: deleteField(),
              apiSecret: deleteField(),
              apiKey: deleteField(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }
      if (settingsCloudinarySnap.exists()) {
        settingsWrites.push(
          setDoc(
            doc(db, 'settings', 'cloudinary'),
            {
              apiSecret: deleteField(),
              apiKey: deleteField(),
              cloudinaryApiSecret: deleteField(),
              cloudinaryApiKey: deleteField(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      // 2. Populate allowlisted publicSettings/* (overwrite cleanly with merge: false)
      const publicGlobalPayload = pickPublicGlobalSettings(globalData);
      settingsWrites.push(
        setDoc(
          doc(db, 'publicSettings', 'global'),
          {
            ...publicGlobalPayload,
            updatedAt: serverTimestamp(),
          },
          { merge: false }
        )
      );

      const publicCloudPayload = pickPublicCloudinarySettings({
        cloudName: cloudData.cloudName || globalData.cloudinaryCloudName,
        uploadPreset: cloudData.uploadPreset || globalData.cloudinaryUploadPreset,
      });
      settingsWrites.push(
        setDoc(
          doc(db, 'publicSettings', 'cloudinary'),
          {
            ...publicCloudPayload,
            updatedAt: serverTimestamp(),
          },
          { merge: false }
        )
      );

      if (settingsBannerSnap.exists()) {
        settingsWrites.push(
          setDoc(
            doc(db, 'publicSettings', 'banner'),
            {
              ...pickPublicBannerSettings(bannerData),
              updatedAt: serverTimestamp(),
            },
            { merge: false }
          )
        );
      }

      if (atmosphereData) {
        const sanitizedAtmo = sanitizeAtmosphereConfig(atmosphereData);
        const { updatedBy: _omitUpdatedBy, ...publicAtmosphere } = sanitizedAtmo as unknown as Record<
          string,
          unknown
        >;
        settingsWrites.push(
          setDoc(doc(db, 'publicSettings', 'atmosphere'), publicAtmosphere, { merge: false })
        );
      }

      if (edclubData) {
        settingsWrites.push(
          setDoc(
            doc(db, 'publicSettings', 'edclub'),
            {
              ...pickPublicEdclubSettings(edclubData),
              updatedAt: serverTimestamp(),
            },
            { merge: false }
          )
        );
      }

      await Promise.all(settingsWrites);

      // 3 & 4. Clean corrupted legacy slugs + move tutorAssignments/assignedTutorIds to programInternalStaff
      const usedSlugsLower = new Set<string>();
      const programDocs = programsSnap.docs.map((d) => ({
        id: d.id,
        data: d.data() || {},
      }));
      for (const item of programDocs) {
        const slug = String(item.data.slug || '').trim();
        if (!isCorruptedLegacyProgramSlug(slug)) {
          usedSlugsLower.add(slug.toLowerCase());
        }
      }

      // Fetch any existing programInternalStaff docs so we never overwrite newer assignments
      const existingStaffSnap = await getDocs(
        query(collection(db, PROGRAM_INTERNAL_STAFF_COLLECTION), limit(500))
      );
      const existingStaffMap = new Map<string, Record<string, any>>();
      existingStaffSnap.docs.forEach((d) => existingStaffMap.set(d.id, d.data() || {}));

      let slugsCleaned = 0;
      let staffSeparated = 0;

      // Chunk writes cleanly below Firestore 500-op batch limit
      let batch = writeBatch(db);
      let opsInBatch = 0;

      const commitIfNeeded = async (force = false) => {
        if (opsInBatch > 0 && (force || opsInBatch >= 350)) {
          await batch.commit();
          batch = writeBatch(db);
          opsInBatch = 0;
        }
      };

      for (const item of programDocs) {
        const title = String(item.data.title || item.data.name || item.id).trim();
        const rawSlug = String(item.data.slug || '').trim();
        const needsSlugFix = isCorruptedLegacyProgramSlug(rawSlug);
        const hasPublicTutorFields =
          Object.prototype.hasOwnProperty.call(item.data, 'tutorAssignments') ||
          Object.prototype.hasOwnProperty.call(item.data, 'assignedTutorIds');

        if (!needsSlugFix && !hasPublicTutorFields) continue;

        const programUpdate: Record<string, unknown> = {
          updatedAt: new Date().toISOString(),
        };

        if (needsSlugFix) {
          programUpdate.slug = computeCleanUniqueProgramSlug(
            item.id,
            title,
            rawSlug,
            usedSlugsLower
          );
          slugsCleaned += 1;
        }

        if (hasPublicTutorFields) {
          const existingPrivate = existingStaffMap.get(item.id);
          const legacyAssignments = normalizeProgrammeTutorAssignmentsClient(
            item.data.tutorAssignments
          );
          const existingAssignments = normalizeProgrammeTutorAssignmentsClient(
            existingPrivate?.tutorAssignments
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
                ...(Array.isArray(item.data.assignedTutorIds)
                  ? item.data.assignedTutorIds
                  : []),
              ]
                .map((id) => String(id || '').trim())
                .filter(Boolean)
            )
          );

          if (mergedAssignments.length > 0 || mergedIds.length > 0) {
            batch.set(
              doc(db, PROGRAM_INTERNAL_STAFF_COLLECTION, item.id),
              {
                programId: item.id,
                tutorAssignments: mergedAssignments,
                assignedTutorIds: mergedIds,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            );
            opsInBatch += 1;
          }

          programUpdate.tutorAssignments = deleteField();
          programUpdate.assignedTutorIds = deleteField();
          staffSeparated += 1;
        }

        batch.set(doc(db, 'programs', item.id), programUpdate, { merge: true });
        opsInBatch += 1;
        await commitIfNeeded(false);
      }

      await commitIfNeeded(true);

      // Best-effort audit trail
      try {
        await addDoc(collection(db, 'adminAuditLogs'), {
          action: 'firestore_security_hardening_migration',
          actorUid: auth.currentUser?.uid || 'unknown',
          actorEmail: auth.currentUser?.email || 'unknown',
          slugsCleaned,
          staffSeparated,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking audit log
      }

      invalidatePublicSettingsCache();
      const refreshed = await inspectLiveFirestore();
      setReport(refreshed);
      setConfirmMigration(false);
      setStatusMessage({
        type: 'success',
        text: `Hardening migration complete: scrubbed secret fields from settings/*, populated allowlisted publicSettings/*, cleaned ${slugsCleaned} legacy programme slug(s), and separated private tutor assignments on ${staffSeparated} programme doc(s).`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Security hardening migration failed. Verify Super Admin permissions.',
      });
    } finally {
      setMigrating(false);
    }
  };

  const pendingIssueCount = report
    ? (report.settingsGlobalHasSecrets ? 1 : 0) +
      (report.settingsCloudinaryHasSecrets ? 1 : 0) +
      report.publicSettingsMissing.length +
      report.publicSettingsHaveSecrets.length +
      report.corruptedSlugFixes.length +
      report.programsWithPublicTutorFields.length
    : null;

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
      <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
        {/* Left Column */}
        <div className="lg:w-72 shrink-0 flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#B91C1C]/10 dark:bg-[#B91C1C]/25 text-[#B91C1C] dark:text-red-400 flex items-center justify-center shrink-0 mt-0.5">
            <Lock size={18} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Firestore Security &amp; Data Hardening
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              Scrub legacy Cloudinary credentials from <span className="font-mono">settings/*</span>,
              populate allowlisted <span className="font-mono">publicSettings/*</span> documents,
              repair legacy programme slugs, and move tutor assignments into private{' '}
              <span className="font-mono">programInternalStaff/*</span> records.
            </p>
          </div>
        </div>

        {/* Right Column */}
        <div className="flex-1 min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleInspect}
              disabled={inspecting || migrating}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {inspecting ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
              <span>{inspecting ? 'Inspecting...' : 'Inspect Live Status (Dry Run)'}</span>
            </button>

            <button
              type="button"
              onClick={handleApplyMigration}
              disabled={migrating || inspecting || !confirmMigration}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {migrating ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              <span>{migrating ? 'Applying Hardening...' : 'Run Hardening Migration'}</span>
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmMigration}
              onChange={(e) => setConfirmMigration(e.target.checked)}
              className="accent-[#B91C1C] cursor-pointer"
            />
            <span>
              Confirm scrubbing legacy Cloudinary secrets, populating allowlisted{' '}
              <span className="font-mono">publicSettings/*</span>, cleaning corrupted programme slugs,
              and migrating tutor assignments to <span className="font-mono">programInternalStaff/*</span>.
            </span>
          </label>

          {statusMessage && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-[#B91C1C]/5 dark:bg-[#B91C1C]/15 border-[#B91C1C]/40 text-[#B91C1C] dark:text-red-300'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{statusMessage.text}</span>
            </div>
          )}

          {report && (
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                  <ShieldCheck
                    size={15}
                    className={
                      pendingIssueCount === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                    }
                  />
                  <span>
                    {pendingIssueCount === 0
                      ? 'All 4 hardening checks passed (0 pending items)'
                      : `${pendingIssueCount} item(s) ready for hardening remediation`}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Inspected {report.inspectedAt}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">
                    Secret Keys in settings/*
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      report.settingsGlobalHasSecrets || report.settingsCloudinaryHasSecrets
                        ? 'text-[#B91C1C]'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {report.settingsGlobalHasSecrets || report.settingsCloudinaryHasSecrets
                      ? 'Present'
                      : 'Clean'}
                  </div>
                </div>

                <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">
                    Missing publicSettings/*
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      report.publicSettingsMissing.length > 0
                        ? 'text-amber-600'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {report.publicSettingsMissing.length}
                  </div>
                </div>

                <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">
                    Corrupted Slugs
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      report.corruptedSlugFixes.length > 0
                        ? 'text-amber-600'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {report.corruptedSlugFixes.length} / {report.totalPrograms}
                  </div>
                </div>

                <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">
                    Public Tutor Fields
                  </div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      report.programsWithPublicTutorFields.length > 0
                        ? 'text-amber-600'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {report.programsWithPublicTutorFields.length}
                  </div>
                </div>
              </div>

              {report.corruptedSlugFixes.length > 0 && (
                <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Legacy Programme Slugs Scheduled for Cleanup ({report.corruptedSlugFixes.length}):
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                    {report.corruptedSlugFixes.map((fix) => (
                      <div key={fix.programId} className="py-1 flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {fix.title}
                        </span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                          → {fix.newSlug}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {report.programsWithPublicTutorFields.length > 0 && (
                <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Programmes with Public Tutor Assignment Fields ({report.programsWithPublicTutorFields.length}):
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Assignments will be copied into private{' '}
                    <span className="font-mono">programInternalStaff/{'{programId}'}</span> docs and
                    removed from public <span className="font-mono">programs/{'{programId}'}</span>.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-slate-800 dark:text-white">Post-migration checklist:</span>{' '}
            1) Rotate the previously exposed Cloudinary API key &amp; secret in your Cloudinary Dashboard
            and set <span className="font-mono">CLOUDINARY_API_KEY</span> /{' '}
            <span className="font-mono">CLOUDINARY_API_SECRET</span> in Netlify environment variables.{' '}
            2) Deploy the locked <span className="font-mono">firestore.rules</span>.{' '}
            3) Re-run <span className="font-mono">npm run generate:ai-knowledge</span> to publish the cleaned slugs.
          </div>
        </div>
      </div>
    </section>
  );
};

export default AdminSecurityMigrationPanel;
