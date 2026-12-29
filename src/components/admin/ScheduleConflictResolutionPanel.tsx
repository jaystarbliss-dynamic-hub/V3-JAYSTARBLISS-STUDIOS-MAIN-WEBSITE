import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { auth, getDatabaseHeaders } from '../../lib/firebase';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import {
  ORG_DEFAULT_TIME_ZONE,
  getSupportedTimeZoneOptions,
  projectScheduleToViewerTimeZone,
} from '../../../api/_lib/timezone-core';

export interface ConflictScheduleRecord {
  id: string;
  title?: string;
  programName?: string;
  date: string;
  startTime: string;
  endTime: string;
  scheduleTimeZone?: string;
  startAtIso?: string;
  endAtIso?: string;
  tutorId?: string;
  tutorName?: string;
  tutorIds?: string[];
  coTutorIds?: string[];
  studentName?: string;
  schoolName?: string;
  classLevel?: string;
  status?: string;
  conflictState?: string;
  hasPendingConflict?: boolean;
  conflictDetails?: {
    source?: string;
    detectedAt?: string;
    summary?: string;
    conflicts?: Array<{
      resourceKind: string;
      resourceId: string;
      conflictingScheduleId: string;
      conflictingTitle?: string;
      conflictingTutorName?: string;
      conflictingDate?: string;
      conflictingStartTime?: string;
      conflictingEndTime?: string;
      conflictingScheduleTimeZone?: string;
      reason: string;
    }>;
  } | null;
  pendingConflictEdit?: {
    proposedDate?: string;
    proposedStartTime?: string;
    proposedEndTime?: string;
    proposedScheduleTimeZone?: string;
    proposedTutorId?: string;
    proposedTutorName?: string;
    detectedAt?: string;
    source?: string;
    conflictDetails?: {
      summary?: string;
      conflicts?: Array<{
        resourceKind: string;
        resourceId: string;
        conflictingScheduleId: string;
        conflictingTitle?: string;
        conflictingTutorName?: string;
        reason: string;
      }>;
    };
  } | null;
}

export interface ConflictTutorOption {
  id: string;
  name: string;
  email?: string;
}

interface ScheduleConflictResolutionPanelProps {
  conflicts: ConflictScheduleRecord[];
  tutors: ConflictTutorOption[];
  loading?: boolean;
  onRefresh: () => Promise<void> | void;
}

interface MigrationSummary {
  dryRun: boolean;
  scanned: number;
  migratedTimeZoneCount: number;
  slotLocksIndexedCount: number;
  flaggedOverlapCount: number;
  malformedCount: number;
  skippedHistoricalCount: number;
}

export const ScheduleConflictResolutionPanel: React.FC<ScheduleConflictResolutionPanelProps> = ({
  conflicts,
  tutors,
  loading = false,
  onRefresh,
}) => {
  const { effectiveTimeZone, effectiveTimeZoneAbbr } = useTimeZone();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeEditorId, setActiveEditorId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'CHANGE_TUTOR' | 'CHANGE_TIME' | null>(null);
  const [newTutorId, setNewTutorId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newStartTime, setNewStartTime] = useState('');
  const [newEndTime, setNewEndTime] = useState('');
  const [newScheduleTz, setNewScheduleTz] = useState(ORG_DEFAULT_TIME_ZONE);
  const [note, setNote] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Legacy migration runner state
  const [migrating, setMigrating] = useState(false);
  const [migrationReport, setMigrationReport] = useState<MigrationSummary | null>(null);

  const tzOptions = useMemo(() => getSupportedTimeZoneOptions(), []);

  const callAdminScheduleApi = useCallback(async (payload: Record<string, unknown>) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Administrator authentication required.');
    const res = await fetch('/.netlify/functions/class-schedules', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Request failed with status ${res.status}`);
    }
    return data;
  }, []);

  const openEditor = (item: ConflictScheduleRecord, mode: 'CHANGE_TUTOR' | 'CHANGE_TIME') => {
    setActiveEditorId(item.id);
    setEditorMode(mode);
    setNewTutorId(item.pendingConflictEdit?.proposedTutorId || item.tutorId || '');
    setNewDate(item.pendingConflictEdit?.proposedDate || item.date || '');
    setNewStartTime(item.pendingConflictEdit?.proposedStartTime || item.startTime || '');
    setNewEndTime(item.pendingConflictEdit?.proposedEndTime || item.endTime || '');
    setNewScheduleTz(
      item.pendingConflictEdit?.proposedScheduleTimeZone ||
        item.scheduleTimeZone ||
        ORG_DEFAULT_TIME_ZONE
    );
    setNote('');
    setBanner(null);
  };

  const executeResolution = async (
    item: ConflictScheduleRecord,
    resolutionAction:
      | 'CHANGE_TUTOR'
      | 'CHANGE_TIME'
      | 'DISCARD_PROPOSED_EDIT'
      | 'CANCEL_CLASS'
      | 'REVALIDATE_AND_ACTIVATE'
  ) => {
    setBusyId(item.id);
    setBanner(null);
    try {
      const selectedTutor = tutors.find((t) => t.id === newTutorId);
      const data = await callAdminScheduleApi({
        action: 'resolve_conflict',
        scheduleId: item.id,
        resolutionAction,
        newTutorId: resolutionAction === 'CHANGE_TUTOR' ? newTutorId : undefined,
        newTutorName: resolutionAction === 'CHANGE_TUTOR' ? selectedTutor?.name || '' : undefined,
        newDate: resolutionAction === 'CHANGE_TIME' ? newDate : undefined,
        newStartTime: resolutionAction === 'CHANGE_TIME' ? newStartTime : undefined,
        newEndTime: resolutionAction === 'CHANGE_TIME' ? newEndTime : undefined,
        newScheduleTimeZone: resolutionAction === 'CHANGE_TIME' ? newScheduleTz : undefined,
        note: note.trim() || undefined,
      });

      if (data?.resolved) {
        setBanner({
          type: 'success',
          text: data.message || 'Conflict resolved and booking state updated.',
        });
        setActiveEditorId(null);
        setEditorMode(null);
        await onRefresh();
      } else {
        setBanner({
          type: 'error',
          text: data?.message || 'The selected change still conflicts with another confirmed booking.',
        });
      }
    } catch (err: any) {
      setBanner({
        type: 'error',
        text: err?.message || 'Unable to resolve schedule conflict.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const runLegacyMigration = async (dryRun: boolean) => {
    setMigrating(true);
    setBanner(null);
    try {
      const data = await callAdminScheduleApi({
        action: 'migrate_legacy_schedules',
        dryRun,
        limit: 500,
      });
      setMigrationReport(data as MigrationSummary);
      setBanner({
        type: 'success',
        text: dryRun
          ? `Dry-run scan complete: ${data.scanned} schedules inspected, ${data.migratedTimeZoneCount} need Africa/Lagos instant backfill, ${data.flaggedOverlapCount} future overlaps detected.`
          : `Migration applied: ${data.migratedTimeZoneCount} schedules backfilled, ${data.slotLocksIndexedCount} slot locks indexed, ${data.flaggedOverlapCount} future overlaps flagged for review.`,
      });
      if (!dryRun) {
        await onRefresh();
      }
    } catch (err: any) {
      setBanner({
        type: 'error',
        text: err?.message || 'Legacy schedule scan failed.',
      });
    } finally {
      setMigrating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Legacy Migration Toolbar */}
      <div className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 flex items-center justify-center shrink-0">
            <ShieldAlert size={19} className="text-[#B91C1C]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              Schedule Conflict Resolution Centre
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 max-w-2xl leading-relaxed">
              Unresolved conflicts are quarantined here so they never appear as active classes to students, parents, schools, or tutors, and never trigger live links, attendance, reminders, or auto-completion. Times shown in your viewing zone ({effectiveTimeZone} · {effectiveTimeZoneAbbr}) alongside original scheduling zones.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={migrating}
            onClick={() => runLegacyMigration(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
          >
            {migrating ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
            <span>Dry-Run Legacy Scan</span>
          </button>
          <button
            type="button"
            disabled={migrating}
            onClick={() => runLegacyMigration(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-50"
          >
            {migrating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>Backfill &amp; Index Slots</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl text-xs border ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {migrationReport && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: 'Scanned', value: migrationReport.scanned },
            { label: 'TZ Backfilled', value: migrationReport.migratedTimeZoneCount },
            { label: 'Slots Indexed', value: migrationReport.slotLocksIndexedCount },
            { label: 'Future Overlaps', value: migrationReport.flaggedOverlapCount },
            { label: 'Historical Preserved', value: migrationReport.skippedHistoricalCount },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3.5 py-2.5"
            >
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-zinc-400">
                {stat.label}
              </p>
              <p className="text-lg font-bold text-slate-900 dark:text-zinc-100 mt-0.5">
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Conflict Queue */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 size={16} className="animate-spin" />
          <span>Loading conflict queue...</span>
        </div>
      ) : conflicts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-10 text-center space-y-2">
          <div className="w-11 h-11 rounded-full bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-center mx-auto">
            <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400" />
          </div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
            No Unresolved Schedule Conflicts
          </h4>
          <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
            All active tutor bookings are conflict-free across time zones. Any future overlapping booking attempt will be quarantined here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {conflicts.map((item) => {
            const isPreservedEdit = Boolean(item.hasPendingConflict && item.pendingConflictEdit);
            const activeProjection = projectScheduleToViewerTimeZone(item, effectiveTimeZone);
            const proposedProjection = isPreservedEdit && item.pendingConflictEdit
              ? projectScheduleToViewerTimeZone(
                  {
                    date: item.pendingConflictEdit.proposedDate || item.date,
                    startTime: item.pendingConflictEdit.proposedStartTime || item.startTime,
                    endTime: item.pendingConflictEdit.proposedEndTime || item.endTime,
                    scheduleTimeZone:
                      item.pendingConflictEdit.proposedScheduleTimeZone ||
                      item.scheduleTimeZone ||
                      ORG_DEFAULT_TIME_ZONE,
                  },
                  effectiveTimeZone
                )
              : null;

            const detailBlock = isPreservedEdit
              ? item.pendingConflictEdit?.conflictDetails
              : item.conflictDetails;
            const conflictList = detailBlock?.conflicts || [];
            const detectedAt =
              (isPreservedEdit
                ? item.pendingConflictEdit?.detectedAt
                : item.conflictDetails?.detectedAt) || '';
            const sourceTag =
              (isPreservedEdit ? item.pendingConflictEdit?.source : item.conflictDetails?.source) ||
              'SCHEDULE_CHECK';
            const isBusy = busyId === item.id;
            const isEditingThis = activeEditorId === item.id;

            return (
              <div
                key={item.id}
                className="rounded-2xl border border-red-200/80 dark:border-red-900/50 bg-white dark:bg-[#111114] p-5 space-y-4 shadow-2xs"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/60">
                        <AlertTriangle size={11} />
                        {isPreservedEdit ? 'Pending Conflicting Edit' : 'Quarantined Conflict'}
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                        Origin: {sourceTag.replace(/_/g, ' ')}
                      </span>
                      {detectedAt && (
                        <span className="text-[11px] text-slate-400">
                          Detected {new Date(detectedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
                      {item.title || item.programName || 'Untitled Class'}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      {item.programName ? `Programme: ${item.programName} · ` : ''}
                      Tutor: <span className="font-semibold text-slate-700 dark:text-zinc-200">{item.tutorName || item.tutorId || 'Unassigned'}</span>
                      {item.studentName ? ` · Student: ${item.studentName}` : ''}
                      {item.schoolName ? ` · School: ${item.schoolName}` : ''}
                      {item.classLevel ? ` (${item.classLevel})` : ''}
                    </p>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditor(item, 'CHANGE_TUTOR')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                    >
                      <UserCheck size={13} />
                      <span>Change Tutor</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditor(item, 'CHANGE_TIME')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                    >
                      <CalendarClock size={13} />
                      <span>Change Time</span>
                    </button>
                    {isPreservedEdit ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => executeResolution(item, 'DISCARD_PROPOSED_EDIT')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 disabled:opacity-50"
                      >
                        <RotateCcw size={13} />
                        <span>Keep Original &amp; Discard Edit</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => executeResolution(item, 'REVALIDATE_AND_ACTIVATE')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50"
                        >
                          <CheckCircle2 size={13} />
                          <span>Revalidate &amp; Activate</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => executeResolution(item, 'CANCEL_CLASS')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                        >
                          <XCircle size={13} />
                          <span>Cancel Class</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Time & Version Comparison */}
                <div className={`grid grid-cols-1 ${isPreservedEdit ? 'md:grid-cols-2' : ''} gap-3`}>
                  <div className="rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800 p-3.5 text-xs space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      {isPreservedEdit ? 'Preserved Active Booking (Currently Live)' : 'Scheduled Slot'}
                    </p>
                    <p className="font-semibold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Clock size={13} className="text-[#B91C1C]" />
                      {activeProjection.displayFormattedDate}, {activeProjection.displayTimeRange12} ({activeProjection.viewerTimeZone})
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                      <Globe size={12} />
                      Original zone: {activeProjection.sourceFormattedDate}, {activeProjection.sourceTimeRange12} ({activeProjection.sourceTimeZone})
                    </p>
                  </div>

                  {isPreservedEdit && proposedProjection && item.pendingConflictEdit && (
                    <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 p-3.5 text-xs space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                        Proposed Conflicting Edit (Not Applied)
                      </p>
                      <p className="font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                        <Clock size={13} className="text-amber-700 dark:text-amber-400" />
                        {proposedProjection.displayFormattedDate}, {proposedProjection.displayTimeRange12} ({proposedProjection.viewerTimeZone})
                      </p>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        Original zone: {proposedProjection.sourceFormattedDate}, {proposedProjection.sourceTimeRange12} ({proposedProjection.sourceTimeZone})
                        {item.pendingConflictEdit.proposedTutorName
                          ? ` · Proposed Tutor: ${item.pendingConflictEdit.proposedTutorName}`
                          : ''}
                      </p>
                    </div>
                  )}
                </div>

                {/* Overlapping Confirmed Class Details */}
                {conflictList.length > 0 && (
                  <div className="rounded-xl bg-red-50/60 dark:bg-red-950/20 border border-red-200/70 dark:border-red-900/40 p-3.5 space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-red-700 dark:text-red-300">
                      Conflicting Confirmed Booking(s)
                    </p>
                    {conflictList.map((c, idx) => (
                      <div
                        key={`${c.conflictingScheduleId}-${idx}`}
                        className="text-xs text-red-900 dark:text-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <span className="font-medium">{c.reason}</span>
                        <span className="text-[11px] font-mono text-red-700/80 dark:text-red-300/80">
                          {c.resourceKind} · Ref #{c.conflictingScheduleId.slice(0, 14)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline Resolution Editor */}
                {isEditingThis && editorMode && (
                  <div className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                        {editorMode === 'CHANGE_TUTOR'
                          ? 'Reassign to an Available Tutor'
                          : 'Move to a Conflict-Free Date / Time'}
                      </h5>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveEditorId(null);
                          setEditorMode(null);
                        }}
                        className="text-xs text-slate-500 hover:text-slate-700"
                      >
                        Close
                      </button>
                    </div>

                    {editorMode === 'CHANGE_TUTOR' ? (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                        <div className="md:col-span-6">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            Select Replacement Tutor
                          </label>
                          <select
                            value={newTutorId}
                            onChange={(e) => setNewTutorId(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          >
                            <option value="">Choose a tutor...</option>
                            {tutors.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name} {t.email ? `(${t.email})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-6">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            Resolution Audit Note (optional)
                          </label>
                          <input
                            type="text"
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder="e.g. Reassigned due to overlapping cohort"
                            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            New Date
                          </label>
                          <input
                            type="date"
                            value={newDate}
                            onChange={(e) => setNewDate(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            Start Time
                          </label>
                          <input
                            type="time"
                            value={newStartTime}
                            onChange={(e) => setNewStartTime(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            End Time
                          </label>
                          <input
                            type="time"
                            value={newEndTime}
                            onChange={(e) => setNewEndTime(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          />
                        </div>
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                            Scheduling Time Zone
                          </label>
                          <select
                            value={newScheduleTz}
                            onChange={(e) => setNewScheduleTz(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-slate-900 dark:text-zinc-100"
                          >
                            {tzOptions.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={isBusy || (editorMode === 'CHANGE_TUTOR' && !newTutorId)}
                        onClick={() => executeResolution(item, editorMode)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#B91C1C] hover:bg-[#991B1B] text-white disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                        <span>Validate &amp; Apply Resolution</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ScheduleConflictResolutionPanel;
