import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleOff,
  Compass,
  Eye,
  EyeOff,
  Flower2,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  LayoutDashboard,
  Leaf,
  Loader2,
  MoonStar,
  Palette,
  PartyPopper,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sprout,
  Star,
  Sun,
  SunMoon,
  Trash2,
  TreePine,
  Users,
} from 'lucide-react';
import {
  ATMOSPHERE_EVENTS,
  ATMOSPHERE_SEASONS,
  DEFAULT_ATMOSPHERE_CONFIG,
  detectScheduleOverlaps,
  getConfiguredEventAppearance,
  getConfiguredSeasonAppearance,
  resolveEffectiveAtmosphere,
  sanitizeAtmosphereConfig,
  type AtmosphereConfig,
  type AtmosphereDefaultAppearance,
  type AtmosphereEventId,
  type AtmosphereIntensity,
  type AtmosphereScheduleEntry,
  type AtmosphereSeasonId,
} from '../../../api/_lib/atmosphere';
import { useAtmosphere } from '../../contexts/AtmosphereContext';
import { saveAtmosphereConfigAdmin } from '../../services/atmosphereService';
import appearanceBannerImg from '../../assets/images/appearance_atmosphere_banner_1798204332631.jpg';

type IconComponent = React.ComponentType<{ className?: string }>;

const SEASON_META: Record<
  AtmosphereSeasonId,
  { icon: IconComponent; iconClass: string; badgeBg: string }
> = {
  none: {
    icon: SunMoon,
    iconClass: 'text-slate-600 dark:text-slate-300',
    badgeBg: 'bg-slate-100 dark:bg-slate-800',
  },
  winter: {
    icon: Snowflake,
    iconClass: 'text-sky-600 dark:text-sky-400',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/60',
  },
  spring: {
    icon: Flower2,
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/60',
  },
  summer: {
    icon: Sun,
    iconClass: 'text-amber-600 dark:text-amber-400',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/60',
  },
  autumn: {
    icon: Leaf,
    iconClass: 'text-orange-600 dark:text-orange-400',
    badgeBg: 'bg-orange-50 dark:bg-orange-950/60',
  },
};

const EVENT_META: Record<
  AtmosphereEventId,
  { icon: IconComponent; iconClass: string; badgeBg: string; group: 'default' | 'holiday' | 'lunar' | 'community' }
> = {
  none: {
    icon: CircleOff,
    iconClass: 'text-slate-500 dark:text-slate-400',
    badgeBg: 'bg-slate-100 dark:bg-slate-800',
    group: 'default',
  },
  christmas: {
    icon: TreePine,
    iconClass: 'text-emerald-700 dark:text-emerald-400',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/60',
    group: 'holiday',
  },
  new_year: {
    icon: PartyPopper,
    iconClass: 'text-amber-600 dark:text-amber-400',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/60',
    group: 'holiday',
  },
  valentines_day: {
    icon: Heart,
    iconClass: 'text-rose-600 dark:text-rose-400',
    badgeBg: 'bg-rose-50 dark:bg-rose-950/60',
    group: 'holiday',
  },
  easter: {
    icon: Sprout,
    iconClass: 'text-teal-600 dark:text-teal-400',
    badgeBg: 'bg-teal-50 dark:bg-teal-950/60',
    group: 'holiday',
  },
  ramadan_kareem: {
    icon: MoonStar,
    iconClass: 'text-amber-600 dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/60',
    group: 'lunar',
  },
  eid_mubarak: {
    icon: Star,
    iconClass: 'text-yellow-600 dark:text-yellow-400',
    badgeBg: 'bg-yellow-50 dark:bg-yellow-950/60',
    group: 'lunar',
  },
  mothers_day: {
    icon: Flower2,
    iconClass: 'text-pink-600 dark:text-pink-400',
    badgeBg: 'bg-pink-50 dark:bg-pink-950/60',
    group: 'community',
  },
  fathers_day: {
    icon: Compass,
    iconClass: 'text-sky-700 dark:text-sky-400',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/60',
    group: 'community',
  },
  boys_day: {
    icon: Rocket,
    iconClass: 'text-blue-600 dark:text-blue-400',
    badgeBg: 'bg-blue-50 dark:bg-blue-950/60',
    group: 'community',
  },
};

const EVENT_GROUP_LABELS: Array<{ id: 'default' | 'holiday' | 'lunar' | 'community'; title: string }> = [
  { id: 'default', title: 'Standard' },
  { id: 'holiday', title: 'Seasonal & Holiday Celebrations' },
  { id: 'lunar', title: 'Lunar Calendar Events' },
  { id: 'community', title: 'Family & Youth Celebrations' },
];

const COVERAGE_GROUPS: Array<{
  title: string;
  items: Array<{
    key: keyof AtmosphereConfig['coverage'];
    label: string;
    helper: string;
    icon: IconComponent;
  }>;
}> = [
  {
    title: 'Public & User Portals',
    items: [
      {
        key: 'publicWebsite',
        label: 'Public Website',
        helper: 'Homepage, programmes, and marketing pages',
        icon: Globe,
      },
      {
        key: 'studentPortal',
        label: 'Student Portal',
        helper: 'Student dashboard, courses, and progress views',
        icon: GraduationCap,
      },
      {
        key: 'parentPortal',
        label: 'Parent Portal',
        helper: 'Parent overview, attendance, and billing views',
        icon: Users,
      },
      {
        key: 'tutorPortal',
        label: 'Tutor & Staff Portal',
        helper: 'Instructor workspace and lesson management',
        icon: Briefcase,
      },
      {
        key: 'adminPortal',
        label: 'Admin Dashboard',
        helper: 'Executive overview and operational pages',
        icon: LayoutDashboard,
      },
    ],
  },
  {
    title: 'Focus & Safety Guards',
    items: [
      {
        key: 'codingLabGameplay',
        label: 'Coding Lab Gameplay',
        helper: 'Off by default to keep interactive puzzles distraction-free',
        icon: Gamepad2,
      },
      {
        key: 'disableInAdminSettings',
        label: 'Keep Disabled in Admin Settings',
        helper: 'Keeps configuration screens calm unless Live Preview is toggled',
        icon: ShieldCheck,
      },
    ],
  },
];

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red/40 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${
      checked ? 'bg-slate-900 dark:bg-sky-500' : 'bg-slate-200 dark:bg-slate-700'
    }`}
  >
    <span
      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform duration-150 ${
        checked ? 'translate-x-5.5' : 'translate-x-0.5'
      }`}
    />
  </button>
);

export const AdminAtmosphereSettingsPanel: React.FC = () => {
  const { config, isLivePreview, setPreviewConfig } = useAtmosphere();
  const [draft, setDraft] = useState<AtmosphereConfig>(() => sanitizeAtmosphereConfig(config));
  const [saving, setSaving] = useState(false);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
  const [openMenu, setOpenMenu] = useState<'season' | 'event' | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const seasonMenuRef = useRef<HTMLDivElement | null>(null);
  const eventMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraft(sanitizeAtmosphereConfig(config));
  }, [config]);

  // Keep local Live Preview synchronized while active
  useEffect(() => {
    if (isLivePreview) {
      setPreviewConfig(draft);
    }
  }, [draft, isLivePreview, setPreviewConfig]);

  // Ensure preview cleans up if admin leaves settings
  useEffect(() => {
    return () => {
      setPreviewConfig(null);
    };
  }, [setPreviewConfig]);

  // Close custom dropdowns on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        openMenu === 'season' &&
        seasonMenuRef.current &&
        !seasonMenuRef.current.contains(target)
      ) {
        setOpenMenu(null);
      }
      if (
        openMenu === 'event' &&
        eventMenuRef.current &&
        !eventMenuRef.current.contains(target)
      ) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const effectivePreview = useMemo(() => resolveEffectiveAtmosphere(draft, new Date()), [draft]);
  const overlapWarnings = useMemo(() => detectScheduleOverlaps(draft.schedules), [draft.schedules]);

  const selectedSeason = useMemo(
    () => ATMOSPHERE_SEASONS.find((s) => s.id === draft.activeSeason) || ATMOSPHERE_SEASONS[0],
    [draft.activeSeason]
  );
  const selectedEvent = useMemo(
    () => ATMOSPHERE_EVENTS.find((ev) => ev.id === draft.activeEvent) || ATMOSPHERE_EVENTS[0],
    [draft.activeEvent]
  );

  const SelectedSeasonIcon = SEASON_META[selectedSeason.id].icon;
  const SelectedEventIcon = EVENT_META[selectedEvent.id].icon;
  const HeaderIcon = draft.activeSeason !== 'none' ? SelectedSeasonIcon : Palette;

  const handleSave = async (overrideDraft?: AtmosphereConfig, reason?: string) => {
    const target = sanitizeAtmosphereConfig(overrideDraft || draft);
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await saveAtmosphereConfigAdmin(target, reason);
      setDraft(res.config);
      setPreviewConfig(null);
      setStatusMessage({
        type: 'success',
        text: res.viaServer
          ? 'Appearance & atmosphere settings saved and activated globally with audit log.'
          : 'Appearance & atmosphere settings saved and activated globally.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save appearance settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEmergencyDisable = () => {
    const next: AtmosphereConfig = {
      ...draft,
      enabled: false,
      emergencyDisable: true,
    };
    setDraft(next);
    void handleSave(next, 'Admin triggered Emergency Global Disable for Atmosphere effects');
  };

  const handleRestoreNormal = () => {
    const next: AtmosphereConfig = {
      ...DEFAULT_ATMOSPHERE_CONFIG,
      enabled: false,
      emergencyDisable: false,
      activeSeason: 'none',
      activeEvent: 'none',
      intensity: 'subtle',
      schedules: draft.schedules,
      coverage: draft.coverage,
    };
    setDraft(next);
    void handleSave(next, 'Admin restored normal platform appearance');
  };

  const addSchedule = () => {
    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
    const entry: AtmosphereScheduleEntry = {
      id: `sched_${Date.now().toString(36)}`,
      label: 'Scheduled Event',
      enabled: true,
      season: 'none',
      event: 'none',
      intensity: 'subtle',
      startAt: today,
      endAt: nextWeek,
      priority: 10,
    };
    setDraft((prev) => ({ ...prev, schedules: [...prev.schedules, entry] }));
  };

  const updateSchedule = (id: string, patch: Partial<AtmosphereScheduleEntry>) => {
    setDraft((prev) => ({
      ...prev,
      schedules: prev.schedules.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeSchedule = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      schedules: prev.schedules.filter((item) => item.id !== id),
    }));
  };

  const resolvedSeasonLabel =
    ATMOSPHERE_SEASONS.find((s) => s.id === effectivePreview.season)?.label || 'Normal';
  const resolvedEventLabel =
    ATMOSPHERE_EVENTS.find((e) => e.id === effectivePreview.event)?.label || 'None';

  return (
    <div className="space-y-6">
      {/* Editorial Atmospheric Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-900 via-slate-800 to-sky-950">
        {!bannerImgFailed && (
          <img
            src={appearanceBannerImg}
            alt="Serene seasonal landscape backdrop for platform appearance settings"
            referrerPolicy="no-referrer"
            onError={() => setBannerImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-85"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/72 to-slate-950/42"
        />

        <div className="relative z-10 p-6 sm:p-7 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-white/14 backdrop-blur-md border border-white/20 flex items-center justify-center shrink-0">
                <HeaderIcon className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-xl font-bold tracking-tight text-white">
                  Appearance &amp; Atmosphere
                </h2>
                <p className="text-xs sm:text-sm text-slate-200/90 mt-0.5 leading-relaxed">
                  Curate seasonal ambience, subtle event motifs, and automated date windows across Jaystarbliss.
                </p>
              </div>
            </div>

            {/* Quiet unboxed live status readout */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-200/90 pt-1">
              <span className="font-semibold text-white">
                {effectivePreview.active
                  ? `${resolvedSeasonLabel}${effectivePreview.event !== 'none' ? ` + ${resolvedEventLabel}` : ''}`
                  : 'Standard Appearance'}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="capitalize">{effectivePreview.active ? `${effectivePreview.intensity} intensity` : 'Effects paused'}</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span>Africa/Lagos</span>
              {effectivePreview.matchedScheduleLabel && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span>Schedule: {effectivePreview.matchedScheduleLabel}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setPreviewConfig(
                  isLivePreview ? null : { ...draft, enabled: true, emergencyDisable: false }
                )
              }
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isLivePreview
                  ? 'bg-sky-500 border-sky-400 text-slate-950 hover:bg-sky-400'
                  : 'bg-white/12 hover:bg-white/20 border-white/20 text-white backdrop-blur-sm'
              }`}
            >
              {isLivePreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{isLivePreview ? 'Exit Preview' : 'Live Preview'}</span>
            </button>

            <button
              type="button"
              onClick={handleRestoreNormal}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border border-white/20 bg-white/10 hover:bg-white/18 text-white backdrop-blur-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Normal</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-brand-red hover:bg-red-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save &amp; Activate</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Save Feedback */}
      {statusMessage && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center gap-2.5 border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Unified Settings Sheet — Hairline-Divided Sections (No Nested Cards) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
        {/* SECTION 1: Activation & Theme Selection */}
        <section className="p-6 sm:p-7 flex flex-col lg:flex-row gap-6 lg:gap-12">
          <div className="lg:w-72 shrink-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Theme &amp; Ambience
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Choose the active season, optional event motif, and visual intensity. Effects stay purely visual with zero intrusive banners.
            </p>
          </div>

          <div className="flex-1 min-w-0 divide-y divide-slate-100 dark:divide-slate-800/90">
            {/* Master Toggle Row */}
            <div className="pb-5 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Enable Visual Atmosphere
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Turn seasonal and special-event visual effects on or off across eligible pages.
                </p>
              </div>
              <ToggleSwitch
                checked={draft.enabled}
                ariaLabel="Enable visual atmosphere"
                onChange={(checked) =>
                  setDraft((prev) => ({
                    ...prev,
                    enabled: checked,
                    emergencyDisable: checked ? false : prev.emergencyDisable,
                  }))
                }
              />
            </div>

            {/* Season & Event Dropdown Selectors */}
            <div className="py-5 grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Active Season Custom Icon Dropdown */}
              <div className="space-y-1.5" ref={seasonMenuRef}>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Active Season
                </label>
                <div className="relative">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'season'}
                    onClick={() => setOpenMenu((cur) => (cur === 'season' ? null : 'season'))}
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-left hover:border-slate-400 dark:hover:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red/30 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${SEASON_META[selectedSeason.id].badgeBg}`}
                      >
                        <SelectedSeasonIcon className={`w-4 h-4 ${SEASON_META[selectedSeason.id].iconClass}`} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {selectedSeason.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {selectedSeason.description}
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                        openMenu === 'season' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {openMenu === 'season' && (
                    <div
                      role="listbox"
                      aria-label="Select active season"
                      className="absolute z-30 mt-2 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 max-h-80 overflow-y-auto"
                    >
                      {ATMOSPHERE_SEASONS.map((season) => {
                        const meta = SEASON_META[season.id];
                        const SeasonIcon = meta.icon;
                        const isSelected = draft.activeSeason === season.id;
                        const recAppearance = getConfiguredSeasonAppearance(season.id, draft);
                        return (
                          <button
                            key={season.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, activeSeason: season.id }));
                              setOpenMenu(null);
                            }}
                            className={`w-full flex items-start gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-slate-100/90 dark:bg-slate-800/80'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/45'
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${meta.badgeBg}`}
                            >
                              <SeasonIcon className={`w-4 h-4 ${meta.iconClass}`} />
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                                <span>{season.label}</span>
                                {season.id !== 'none' && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                    Default: {recAppearance === 'dark' ? 'Dark' : recAppearance === 'light' ? 'Light' : 'Device'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                {season.description}
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="w-4 h-4 text-slate-900 dark:text-sky-400 shrink-0 mt-1" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Special Event Grouped Icon Dropdown */}
              <div className="space-y-1.5" ref={eventMenuRef}>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Special Event Overlay
                </label>
                <div className="relative">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'event'}
                    onClick={() => setOpenMenu((cur) => (cur === 'event' ? null : 'event'))}
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-left hover:border-slate-400 dark:hover:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-red/30 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${EVENT_META[selectedEvent.id].badgeBg}`}
                      >
                        <SelectedEventIcon className={`w-4 h-4 ${EVENT_META[selectedEvent.id].iconClass}`} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {selectedEvent.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {selectedEvent.description}
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                        openMenu === 'event' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {openMenu === 'event' && (
                    <div
                      role="listbox"
                      aria-label="Select special event overlay"
                      className="absolute z-30 mt-2 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
                    >
                      {EVENT_GROUP_LABELS.map((group) => {
                        const items = ATMOSPHERE_EVENTS.filter(
                          (ev) => EVENT_META[ev.id].group === group.id
                        );
                        if (items.length === 0) return null;
                        return (
                          <div key={group.id} className="py-1.5 first:pt-0.5 last:pb-0.5">
                            <div className="px-3.5 py-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                              {group.title}
                            </div>
                            {items.map((ev) => {
                              const meta = EVENT_META[ev.id];
                              const EventIcon = meta.icon;
                              const isSelected = draft.activeEvent === ev.id;
                              const recAppearance = getConfiguredEventAppearance(ev.id, draft);
                              return (
                                <button
                                  key={ev.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setDraft((prev) => ({ ...prev, activeEvent: ev.id }));
                                    setOpenMenu(null);
                                  }}
                                  className={`w-full flex items-start gap-3 px-3.5 py-2 text-left transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-slate-100/90 dark:bg-slate-800/80'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/45'
                                  }`}
                                >
                                  <span
                                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${meta.badgeBg}`}
                                  >
                                    <EventIcon className={`w-4 h-4 ${meta.iconClass}`} />
                                  </span>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                                      <span>{ev.label}</span>
                                      {ev.id !== 'none' && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                          Default: {recAppearance === 'dark' ? 'Dark' : recAppearance === 'light' ? 'Light' : 'Device'}
                                        </span>
                                      )}
                                      {ev.lunarVariable && (
                                        <span className="text-[11px] font-normal text-amber-700 dark:text-amber-400">
                                          · Manual lunar date
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                      {ev.description}
                                    </div>
                                  </div>
                                  {isSelected && (
                                    <Check className="w-4 h-4 text-slate-900 dark:text-sky-400 shrink-0 mt-1" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Default Site-Wide Theme Appearance */}
            <div className="pt-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <span>Default Site Appearance</span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      Effective:{' '}
                      {effectivePreview.recommendedAppearance === 'dark'
                        ? 'Dark Mode'
                        : effectivePreview.recommendedAppearance === 'light'
                        ? 'Light Mode'
                        : 'Device Preference'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Applied automatically across the entire website for visitors in Automatic mode. Users who manually pick Light or Dark Mode always keep their personal choice.
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Active default appearance override"
                  className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0 self-start sm:self-auto"
                >
                  {(
                    [
                      { id: 'auto', label: 'Recommended' },
                      { id: 'light', label: 'Light Mode' },
                      { id: 'dark', label: 'Dark Mode' },
                    ] as Array<{ id: AtmosphereDefaultAppearance; label: string }>
                  ).map((opt) => {
                    const active = (draft.defaultAppearance || 'auto') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setDraft((prev) => ({ ...prev, defaultAppearance: opt.id }))}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(draft.activeSeason !== 'none' || draft.activeEvent !== 'none') && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
                  <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-white">Recommendation note: </span>
                    {draft.activeEvent !== 'none'
                      ? selectedEvent.appearanceReason
                      : selectedSeason.appearanceReason}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {draft.activeSeason !== 'none' && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {selectedSeason.label} default:
                        </span>
                        <select
                          value={getConfiguredSeasonAppearance(draft.activeSeason, draft)}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              seasonDefaultAppearances: {
                                ...(prev.seasonDefaultAppearances || {}),
                                [draft.activeSeason]: e.target.value as AtmosphereDefaultAppearance,
                              },
                            }))
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                        >
                          <option value="dark">Dark Mode</option>
                          <option value="light">Light Mode</option>
                          <option value="auto">Follow Device</option>
                        </select>
                      </div>
                    )}
                    {draft.activeEvent !== 'none' && (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {selectedEvent.label} default:
                        </span>
                        <select
                          value={getConfiguredEventAppearance(draft.activeEvent, draft)}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              eventDefaultAppearances: {
                                ...(prev.eventDefaultAppearances || {}),
                                [draft.activeEvent]: e.target.value as AtmosphereDefaultAppearance,
                              },
                            }))
                          }
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-900 dark:text-white focus:outline-none"
                        >
                          <option value="dark">Dark Mode</option>
                          <option value="light">Light Mode</option>
                          <option value="auto">Follow Device</option>
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Visual Intensity Segmented Control */}
            <div className="pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Visual Intensity
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Automatically scales down alongside 3D scenes to preserve smooth frame rates.
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label="Visual intensity"
                className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0 self-start sm:self-auto"
              >
                {(['subtle', 'standard', 'expressive'] as AtmosphereIntensity[]).map((level) => {
                  const active = draft.intensity === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDraft((prev) => ({ ...prev, intensity: level }))}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {level === 'subtle' ? 'Subtle (Default)' : level}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: Page & Portal Coverage (Grouped Hairline Lists) */}
        <section className="p-6 sm:p-7 flex flex-col lg:flex-row gap-6 lg:gap-12">
          <div className="lg:w-72 shrink-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Where Effects Appear
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Control which parts of the platform display visual atmosphere. Exams, assessments, login, and payment screens are always excluded automatically.
            </p>
          </div>

          <div className="flex-1 min-w-0 space-y-6">
            {COVERAGE_GROUPS.map((group) => (
              <div key={group.title}>
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-200 dark:border-slate-800">
                  {group.title}
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {group.items.map((item) => {
                    const ItemIcon = item.icon;
                    const isChecked = Boolean(draft.coverage[item.key]);
                    return (
                      <li
                        key={item.key}
                        className="py-3.5 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <ItemIcon className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {item.label}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {item.helper}
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={isChecked}
                          ariaLabel={`Toggle atmosphere for ${item.label}`}
                          onChange={(checked) =>
                            setDraft((prev) => ({
                              ...prev,
                              coverage: {
                                ...prev.coverage,
                                [item.key]: checked,
                              },
                            }))
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 3: Automated Date Schedules (Clean Tabular List) */}
        <section className="p-6 sm:p-7 flex flex-col lg:flex-row gap-6 lg:gap-12">
          <div className="lg:w-72 shrink-0 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Automated Schedules</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                Plan seasonal transitions or lunar dates such as Ramadan Kareem and Eid Mubarak in Africa/Lagos time.
              </p>
            </div>

            <button
              type="button"
              onClick={addSchedule}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Schedule Window</span>
            </button>
          </div>

          <div className="flex-1 min-w-0 space-y-4">
            {/* Schedule Priority Inline Row */}
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Manual selection overrides schedule
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  When on, your manual Season or Event above takes priority over active schedule dates.
                </div>
              </div>
              <ToggleSwitch
                checked={draft.manualOverridePriority}
                ariaLabel="Manual selection overrides schedule"
                onChange={(checked) =>
                  setDraft((prev) => ({ ...prev, manualOverridePriority: checked }))
                }
              />
            </div>

            {overlapWarnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 space-y-1">
                {overlapWarnings.map((w, idx) => (
                  <div
                    key={idx}
                    className="text-xs font-medium text-amber-900 dark:text-amber-200 flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>{w.message}</span>
                  </div>
                ))}
              </div>
            )}

            {draft.schedules.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No date windows scheduled yet. Add a window to automate seasonal or special-event transitions.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/90">
                {draft.schedules.map((s) => (
                  <div
                    key={s.id}
                    className="py-4 first:pt-1 last:pb-1 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                  >
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Label
                      </label>
                      <input
                        type="text"
                        value={s.label}
                        onChange={(e) => updateSchedule(s.id, { label: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Season
                      </label>
                      <select
                        value={s.season}
                        onChange={(e) =>
                          updateSchedule(s.id, { season: e.target.value as AtmosphereSeasonId })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      >
                        {ATMOSPHERE_SEASONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Event
                      </label>
                      <select
                        value={s.event}
                        onChange={(e) =>
                          updateSchedule(s.id, { event: e.target.value as AtmosphereEventId })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      >
                        {ATMOSPHERE_EVENTS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Theme Default
                      </label>
                      <select
                        value={s.defaultAppearance || 'auto'}
                        onChange={(e) =>
                          updateSchedule(s.id, {
                            defaultAppearance: e.target.value as AtmosphereDefaultAppearance,
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      >
                        <option value="auto">Recommended</option>
                        <option value="dark">Dark Mode</option>
                        <option value="light">Light Mode</option>
                      </select>
                    </div>
                    <div className="md:col-span-1 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Start
                      </label>
                      <input
                        type="date"
                        value={s.startAt.slice(0, 10)}
                        onChange={(e) => updateSchedule(s.id, { startAt: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-[11px] font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        End (Lagos)
                      </label>
                      <input
                        type="date"
                        value={s.endAt.slice(0, 10)}
                        onChange={(e) => updateSchedule(s.id, { endAt: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-[11px] font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-slate-500"
                      />
                    </div>
                    <div className="md:col-span-1 flex items-center justify-end gap-2 pb-1">
                      <ToggleSwitch
                        checked={s.enabled}
                        ariaLabel={`Toggle schedule ${s.label}`}
                        onChange={(checked) => updateSchedule(s.id, { enabled: checked })}
                      />
                      <button
                        type="button"
                        onClick={() => removeSchedule(s.id)}
                        aria-label={`Remove schedule ${s.label}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 4: Emergency Override */}
        <section className="p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Emergency Global Disable
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Immediately stops all active visual effects and scheduled windows across every page and portal.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleEmergencyDisable}
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 hover:bg-rose-600 hover:text-white dark:bg-rose-950/40 dark:hover:bg-rose-600 text-rose-700 dark:text-rose-300 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 self-start lg:self-auto"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Disable All Effects</span>
          </button>
        </section>
      </div>
    </div>
  );
};

export default AdminAtmosphereSettingsPanel;
