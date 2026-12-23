/**
 * Admin Settings Panel — Seasonal & Special Event Atmosphere Controls.
 *
 * Located under Admin Dashboard -> Settings -> Appearance & Atmosphere.
 * Supports:
 * - Master Enable / Disable toggle + Emergency Global Disable
 * - 4 Seasons (Winter, Spring, Summer, Autumn) + No Season
 * - 9 Special Events (Christmas, New Year, Valentine's Day, Easter, Ramadan Kareem,
 *   Eid Mubarak, Mother's Day, Father's Day, Boys' Day) + None — strictly subtle visual motifs
 * - Intensity selector (Subtle default / Standard / Expressive)
 * - Page Coverage toggles (Public, Student/Parent/Tutor/Admin Portals, Admin Settings, Coding Lab)
 * - Africa/Lagos Scheduling with overlap detection, precedence rules, lunar-date guidance & Manual Override
 * - Safe Local Live Preview (never modifies Firestore until Save & Activate Now is clicked)
 * - Restore Normal Appearance one-click reset
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CloudSnow,
  Eye,
  Flower2,
  Info,
  Leaf,
  Loader2,
  MoonStar,
  Plus,
  PowerOff,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  DEFAULT_ATMOSPHERE_TIMEZONE,
  EVENT_METADATA,
  SEASON_METADATA,
  VALID_EVENTS,
  VALID_INTENSITIES,
  VALID_SEASONS,
  detectScheduleOverlaps,
  formatAtmosphereTimestamp,
  resolveEffectiveAtmosphere,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
  type AtmosphereEvent,
  type AtmosphereIntensity,
  type AtmosphereScheduleEntry,
  type AtmosphereSeason,
} from '../../../api/_lib/atmosphere';
import { useAtmosphere } from '../../contexts/AtmosphereContext';
import { saveAdminAtmosphereConfig } from '../../services/atmosphereService';

/**
 * Converts an ISO UTC timestamp into an HTML datetime-local string in Africa/Lagos (UTC+1, no DST).
 */
function isoToLagosInput(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const lagosDate = new Date(ms + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${lagosDate.getUTCFullYear()}-${pad(lagosDate.getUTCMonth() + 1)}-${pad(
    lagosDate.getUTCDate()
  )}T${pad(lagosDate.getUTCHours())}:${pad(lagosDate.getUTCMinutes())}`;
}

/**
 * Converts an HTML datetime-local string entered in Africa/Lagos (UTC+1) to an ISO-8601 UTC string.
 */
function lagosInputToIso(input: string): string | null {
  if (!input || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input)) return null;
  const parsed = Date.parse(`${input.slice(0, 16)}:00+01:00`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

const SEASON_ICONS: Record<AtmosphereSeason, React.ComponentType<{ size?: number; className?: string }>> = {
  none: PowerOff,
  winter: CloudSnow,
  spring: Flower2,
  summer: Sun,
  autumn: Leaf,
};

export const AdminAtmosphereSettingsPanel: React.FC = () => {
  const navigate = useNavigate();
  const {
    liveConfig,
    previewConfig,
    isPreviewActive,
    setPreviewConfig,
    setLiveConfigLocal,
  } = useAtmosphere();

  const [draft, setDraft] = useState<AtmosphereConfig>(() =>
    sanitizeAtmosphereConfig(previewConfig || liveConfig)
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    null
  );

  // New schedule builder state
  const [newKind, setNewKind] = useState<'season' | 'event'>('event');
  const [newSeason, setNewSeason] = useState<AtmosphereSeason>('winter');
  const [newEvent, setNewEvent] = useState<AtmosphereEvent>('christmas');
  const [newLabel, setNewLabel] = useState('');
  const [newFrom, setNewFrom] = useState(() => isoToLagosInput(new Date().toISOString()));
  const [newUntil, setNewUntil] = useState(() =>
    isoToLagosInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString())
  );
  const [newPriority, setNewPriority] = useState<number>(20);
  const [newNote, setNewNote] = useState('');

  // Keep draft synchronized with live config when not editing an active preview
  useEffect(() => {
    if (!isPreviewActive) {
      setDraft(sanitizeAtmosphereConfig(liveConfig));
    }
  }, [liveConfig, isPreviewActive]);

  // If live preview is already running, mirror draft tweaks live locally without touching Firestore
  useEffect(() => {
    if (isPreviewActive) {
      setPreviewConfig({ ...draft, atmosphereEnabled: true });
    }
  }, [draft, isPreviewActive, setPreviewConfig]);

  const overlapWarnings = useMemo(() => detectScheduleOverlaps(draft.schedules), [draft.schedules]);
  const effectivePreview = useMemo(() => resolveEffectiveAtmosphere(draft), [draft]);

  const isDirty = useMemo(
    () =>
      JSON.stringify({ ...draft, updatedAt: undefined, updatedBy: undefined, updatedByEmail: undefined }) !==
      JSON.stringify({
        ...liveConfig,
        updatedAt: undefined,
        updatedBy: undefined,
        updatedByEmail: undefined,
      }),
    [draft, liveConfig]
  );

  const handleTogglePreview = () => {
    if (isPreviewActive) {
      setPreviewConfig(null);
      setFeedback({ type: 'info', text: 'Exited Live Preview. Public visitors were not affected.' });
      return;
    }
    const previewPayload: AtmosphereConfig = {
      ...draft,
      atmosphereEnabled: true,
    };
    setPreviewConfig(previewPayload);
    setFeedback({
      type: 'info',
      text: 'Live Preview is active on your browser only. Navigate to the Homepage or click Save & Activate Now when ready.',
    });
  };

  const handleSaveActivate = async (
    action: 'save_config' | 'emergency_disable' | 'restore_normal' = 'save_config',
    overrideConfig?: AtmosphereConfig,
    customSuccessText?: string
  ) => {
    setSaving(true);
    setFeedback(null);
    try {
      const payload = sanitizeAtmosphereConfig(overrideConfig || draft);
      const { config: saved } = await saveAdminAtmosphereConfig(action, payload);
      setLiveConfigLocal(saved);
      setDraft(saved);
      setPreviewConfig(null);
      setFeedback({
        type: 'success',
        text:
          customSuccessText ||
          (saved.atmosphereEnabled
            ? 'Atmosphere configuration saved and activated across enabled pages.'
            : 'Atmosphere configuration saved (currently disabled).'),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save atmosphere settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEmergencyDisable = () => {
    void handleSaveActivate(
      'emergency_disable',
      { ...draft, atmosphereEnabled: false },
      'Emergency Disable activated. All seasonal and event effects are immediately paused sitewide.'
    );
  };

  const handleRestoreNormal = () => {
    void handleSaveActivate(
      'restore_normal',
      {
        ...DEFAULT_ATMOSPHERE_CONFIG,
        pageCoverage: draft.pageCoverage,
      },
      'Normal Jaystarbliss Studios appearance restored with no active season or event.'
    );
  };

  const handleAddSchedule = () => {
    const fromIso = lagosInputToIso(newFrom);
    const untilIso = lagosInputToIso(newUntil);
    if (!fromIso || !untilIso || Date.parse(untilIso) <= Date.parse(fromIso)) {
      setFeedback({
        type: 'error',
        text: 'Please choose a valid start and end date/time in Africa/Lagos (end must be after start).',
      });
      return;
    }

    const defaultLabel =
      newKind === 'season' ? SEASON_METADATA[newSeason].label : EVENT_METADATA[newEvent].label;
    const entry: AtmosphereScheduleEntry = {
      id: `sched_${Date.now().toString(36)}`,
      label: (newLabel.trim() || `${defaultLabel} Schedule`).slice(0, 80),
      kind: newKind,
      ...(newKind === 'season' ? { season: newSeason } : { event: newEvent }),
      activeFrom: fromIso,
      activeUntil: untilIso,
      priority: Math.max(1, Math.min(100, Math.round(Number(newPriority) || 20))),
      enabled: true,
      note: newNote.trim() ? newNote.trim().slice(0, 160) : undefined,
    };

    setDraft((prev) => ({
      ...prev,
      scheduleEnabled: true,
      schedules: [...prev.schedules, entry],
    }));
    setNewLabel('');
    setNewNote('');
    setFeedback({
      type: 'info',
      text: `Added "${entry.label}" to schedule list. Click Save & Activate Now to publish.`,
    });
  };

  const handleToggleScheduleRow = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      schedules: prev.schedules.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
    }));
  };

  const handleRemoveScheduleRow = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      schedules: prev.schedules.filter((s) => s.id !== id),
    }));
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-red/25 focus:border-brand-red';

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : feedback.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
                : 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : feedback.type === 'error' ? (
              <AlertTriangle size={16} className="shrink-0" />
            ) : (
              <Info size={16} className="shrink-0" />
            )}
            <span className="font-medium">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-65 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Top Master Control & Quick Action Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Seasonal &amp; Event Atmosphere
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-md ${
                  liveConfig.atmosphereEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    liveConfig.atmosphereEnabled ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {liveConfig.atmosphereEnabled ? 'Live Globally' : 'Disabled Globally'}
              </span>
              {isPreviewActive && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  <Eye size={12} />
                  Local Preview Active
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
              Add subtle, natural seasonal ambiance and tasteful visual event motifs across Jaystarbliss Studios.
              All event themes are purely visual and never insert greeting banners or cover website controls.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePreview}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                isPreviewActive
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {isPreviewActive ? <X size={14} /> : <Eye size={14} />}
              <span>{isPreviewActive ? 'Cancel Preview' : 'Live Preview'}</span>
            </button>

            {isPreviewActive && (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                <span>Preview on Homepage</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSaveActivate()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-red hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer shadow-xs"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{saving ? 'Saving...' : 'Save & Activate Now'}</span>
            </button>
          </div>
        </div>

        {/* Master Switch + Emergency Disable + Restore Normal */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <label className="inline-flex items-center gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={draft.atmosphereEnabled}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, atmosphereEnabled: e.target.checked }))
              }
              className="sr-only peer"
            />
            <div className="relative w-11 h-6 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-brand-red after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Enable Global Atmosphere System
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Effective combination:{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {SEASON_METADATA[effectivePreview.season].label}
                  {effectivePreview.event !== 'none'
                    ? ` + ${EVENT_METADATA[effectivePreview.event].label}`
                    : ''}
                </span>
                {isDirty && <span className="ml-2 text-amber-600 dark:text-amber-400">(Unsaved)</span>}
              </div>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreNormal}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Restore Normal Appearance</span>
            </button>
            <button
              type="button"
              onClick={handleEmergencyDisable}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/80 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/60 text-xs font-semibold text-red-700 dark:text-red-300 transition-colors cursor-pointer"
            >
              <ShieldAlert size={13} />
              <span>Emergency Disable</span>
            </button>
          </div>
        </div>
      </section>

      {/* Section 1: Season Selector */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active Season</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Choose one seasonal atmosphere layer (runs simultaneously with any selected special event).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {VALID_SEASONS.map((seasonKey) => {
            const meta = SEASON_METADATA[seasonKey];
            const Icon = SEASON_ICONS[seasonKey];
            const selected = draft.activeSeason === seasonKey;
            return (
              <button
                key={seasonKey}
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    activeSeason: seasonKey,
                    atmosphereEnabled: seasonKey !== 'none' ? true : prev.atmosphereEnabled,
                  }))
                }
                className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-2 ${
                  selected
                    ? 'border-brand-red bg-brand-red/5 dark:bg-brand-red/10 ring-1 ring-brand-red/30'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${meta.accentHex}1A`, color: meta.accentHex }}
                  >
                    <Icon size={16} />
                  </span>
                  {selected && (
                    <CheckCircle2 size={15} className="text-brand-red shrink-0" />
                  )}
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{meta.label}</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                    {meta.tagline}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 2: Special Event Overlay Selector */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Special Event Overlay (Visual Motifs Only)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Optional celebratory accents that compose cleanly with the active season. Never displays automatic greeting banners.
            </p>
          </div>
          {EVENT_METADATA[draft.activeEvent].lunarNotice && (
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 px-2.5 py-1 rounded-lg">
              <MoonStar size={13} />
              <span>Lunar calendar event — set exact annual dates below</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {VALID_EVENTS.map((eventKey) => {
            const meta = EVENT_METADATA[eventKey];
            const selected = draft.activeEvent === eventKey;
            return (
              <button
                key={eventKey}
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    activeEvent: eventKey,
                    atmosphereEnabled: eventKey !== 'none' ? true : prev.atmosphereEnabled,
                  }))
                }
                className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                  selected
                    ? 'border-brand-red bg-brand-red/5 dark:bg-brand-red/10 ring-1 ring-brand-red/30'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/40 dark:bg-slate-950/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.accentHex }}
                    />
                    {meta.label}
                  </span>
                  {selected && <CheckCircle2 size={14} className="text-brand-red shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                  {meta.tagline}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 3: Intensity & Page Coverage */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Intensity & Motion */}
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center gap-2">
              <Sliders size={16} className="text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Intensity &amp; Motion Comfort
              </h3>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {VALID_INTENSITIES.map((level) => {
                const active = draft.intensity === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, intensity: level as AtmosphereIntensity }))}
                    className={`py-2.5 px-3 rounded-lg border text-xs font-semibold capitalize transition-colors cursor-pointer ${
                      active
                        ? 'border-brand-red bg-brand-red/10 text-brand-red dark:text-red-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {level}
                    {level === 'subtle' && (
                      <span className="block text-[10px] font-normal opacity-75">Recommended</span>
                    )}
                  </button>
                );
              })}
            </div>

            <label className="flex items-start gap-2.5 pt-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.reducedMotionDefault}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, reducedMotionDefault: e.target.checked }))
                }
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-brand-red focus:ring-brand-red"
              />
              <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                <strong className="text-slate-900 dark:text-white">Reduced Motion Default:</strong>{' '}
                Show calm static accents sitewide by default (OS reduced-motion preferences are always respected).
              </span>
            </label>
          </div>

          {/* Page Coverage Toggles */}
          <div className="lg:col-span-7 space-y-3 lg:border-l lg:border-slate-100 lg:dark:border-slate-800 lg:pl-6">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Page Coverage</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Portals automatically use calmer visual density than the public homepage. Active exams are always kept distraction-free.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  ['publicWebsite', 'Public Website (Homepage & Pages)'],
                  ['studentPortal', 'Student Portal'],
                  ['parentPortal', 'Parent Portal'],
                  ['tutorPortal', 'Tutor / Staff Portal'],
                  ['adminPortal', 'Admin Dashboard'],
                  ['disableInAdminSettings', 'Keep Admin Settings Distraction-Free'],
                  ['includeCodingLab', 'Include Coding Lab (Off by default)'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 cursor-pointer select-none"
                >
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{label}</span>
                  <input
                    type="checkbox"
                    checked={draft.pageCoverage[key]}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        pageCoverage: {
                          ...prev.pageCoverage,
                          [key]: e.target.checked,
                        },
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-600 text-brand-red focus:ring-brand-red"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Africa/Lagos Scheduling & Precedence */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CalendarClock size={18} className="text-slate-500 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Automated Scheduling ({draft.timezone || DEFAULT_ATMOSPHERE_TIMEZONE})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Schedule seasonal windows and special events in West Africa Time (WAT / Africa/Lagos). Lunar events such as Ramadan Kareem and Eid Mubarak can be scheduled with exact annual dates.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.scheduleEnabled}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, scheduleEnabled: e.target.checked }))
                }
                className="rounded border-slate-300 dark:border-slate-600 text-brand-red focus:ring-brand-red"
              />
              <span>Enable Schedules</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.manualOverride}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, manualOverride: e.target.checked }))
                }
                className="rounded border-slate-300 dark:border-slate-600 text-brand-red focus:ring-brand-red"
              />
              <span>Manual Selection Takes Priority</span>
            </label>
          </div>
        </div>

        {/* Overlap Warnings */}
        {overlapWarnings.length > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
              <AlertTriangle size={14} />
              <span>Schedule Overlap Detected (Highest Priority Wins Automatically)</span>
            </div>
            {overlapWarnings.map((w, idx) => (
              <p key={idx} className="text-xs text-amber-800/90 dark:text-amber-200/90 pl-5">
                {w.message}
              </p>
            ))}
          </div>
        )}

        {/* Add Schedule Form */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Type
              </label>
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as 'season' | 'event')}
                className={inputClass}
              >
                <option value="event">Special Event</option>
                <option value="season">Season</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                {newKind === 'season' ? 'Season' : 'Event'}
              </label>
              {newKind === 'season' ? (
                <select
                  value={newSeason}
                  onChange={(e) => setNewSeason(e.target.value as AtmosphereSeason)}
                  className={inputClass}
                >
                  {VALID_SEASONS.filter((s) => s !== 'none').map((s) => (
                    <option key={s} value={s}>
                      {SEASON_METADATA[s].label}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={newEvent}
                  onChange={(e) => setNewEvent(e.target.value as AtmosphereEvent)}
                  className={inputClass}
                >
                  {VALID_EVENTS.filter((e) => e !== 'none').map((ev) => (
                    <option key={ev} value={ev}>
                      {EVENT_METADATA[ev].label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Start (Africa/Lagos)
              </label>
              <input
                type="datetime-local"
                value={newFrom}
                onChange={(e) => setNewFrom(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                End (Africa/Lagos)
              </label>
              <input
                type="datetime-local"
                value={newUntil}
                onChange={(e) => setNewUntil(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Priority (1-100)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={newPriority}
                onChange={(e) => setNewPriority(Number(e.target.value))}
                className={inputClass}
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={handleAddSchedule}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-brand-red hover:bg-slate-800 dark:hover:bg-red-700 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Add Window</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Optional schedule label (e.g. Ramadan 2027 Window)"
              className={inputClass}
            />
            <input
              type="text"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="Optional internal note (e.g. Confirm crescent moon sighting date)"
              className={inputClass}
            />
          </div>
        </div>

        {/* Configured Schedule List */}
        {draft.schedules.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 italic">
            No scheduled windows configured yet. Manual selection controls the active atmosphere until schedules are added.
          </p>
        ) : (
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                  <th className="py-2.5 px-3.5">Window</th>
                  <th className="py-2.5 px-3.5">Theme</th>
                  <th className="py-2.5 px-3.5">Active Period ({draft.timezone})</th>
                  <th className="py-2.5 px-3.5">Priority</th>
                  <th className="py-2.5 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {draft.schedules.map((s) => (
                  <tr key={s.id} className={s.enabled ? '' : 'opacity-55'}>
                    <td className="py-2.5 px-3.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{s.label}</div>
                      {s.note && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{s.note}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                        <span className="uppercase text-[10px] font-bold text-slate-400">
                          {s.kind}
                        </span>
                        {s.kind === 'season' && s.season
                          ? SEASON_METADATA[s.season].label
                          : s.event
                            ? EVENT_METADATA[s.event].label
                            : 'None'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-300">
                      <div>{formatAtmosphereTimestamp(s.activeFrom, draft.timezone)}</div>
                      <div className="text-[11px] text-slate-400">
                        to {formatAtmosphereTimestamp(s.activeUntil, draft.timezone)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono text-slate-700 dark:text-slate-300">
                      {s.priority}
                    </td>
                    <td className="py-2.5 px-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleScheduleRow(s.id)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {s.enabled ? 'Pause' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveScheduleRow(s.id)}
                          aria-label="Delete schedule"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-200 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default AdminAtmosphereSettingsPanel;
