import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import {
  ORG_DEFAULT_TIME_ZONE,
  getSupportedTimeZoneOptions,
  getTimeZoneAbbreviation,
  type TimeZoneSource,
} from '../../../api/_lib/timezone-core';

interface TimeZoneSettingsCardProps {
  /** When true, also displays the Organisation Default Scheduling Time Zone control (Admin Settings only). */
  adminOrgMode?: boolean;
}

function formatSourceLabel(source: TimeZoneSource): string {
  switch (source) {
    case 'ADMIN_ENFORCED':
      return 'Managed by Administrator Policy';
    case 'USER_SAVED':
      return 'Personal Saved Preference';
    case 'ADMIN_DEFAULT':
      return 'Administrator-Assigned Default';
    case 'BROWSER_DETECTED':
      return 'Detected from Browser';
    case 'ORG_DEFAULT':
    default:
      return 'Organisation Default';
  }
}

function formatLiveClockInZone(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(now);
  } catch {
    return now.toUTCString();
  }
}

export const TimeZoneSettingsCard: React.FC<TimeZoneSettingsCardProps> = ({
  adminOrgMode = false,
}) => {
  const {
    effectiveTimeZone,
    effectiveTimeZoneAbbr,
    source,
    canUserOverride,
    policyNotice,
    browserTimeZone,
    orgDefaultTimeZone,
    userSavedTimeZone,
    adminAssignedTimeZone,
    saving,
    saveUserTimeZone,
    clearUserTimeZone,
    saveOrgDefaultTimeZone,
  } = useTimeZone();

  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTz, setSelectedTz] = useState<string>(effectiveTimeZone);
  const [selectedOrgTz, setSelectedOrgTz] = useState<string>(orgDefaultTimeZone);
  const [orgSearchQuery, setOrgSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [orgStatusMessage, setOrgStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setSelectedTz(effectiveTimeZone);
  }, [effectiveTimeZone]);

  useEffect(() => {
    setSelectedOrgTz(orgDefaultTimeZone);
  }, [orgDefaultTimeZone]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const allOptions = useMemo(() => getSupportedTimeZoneOptions(nowTick), [nowTick]);

  const filteredPersonalOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(
      (opt) =>
        opt.id.toLowerCase().includes(q) ||
        opt.label.toLowerCase().includes(q) ||
        opt.city.toLowerCase().includes(q) ||
        opt.region.toLowerCase().includes(q) ||
        opt.offsetLabel.toLowerCase().includes(q)
    );
  }, [allOptions, searchQuery]);

  const filteredOrgOptions = useMemo(() => {
    const q = orgSearchQuery.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(
      (opt) =>
        opt.id.toLowerCase().includes(q) ||
        opt.label.toLowerCase().includes(q) ||
        opt.city.toLowerCase().includes(q) ||
        opt.region.toLowerCase().includes(q)
    );
  }, [allOptions, orgSearchQuery]);

  const previewClock = useMemo(
    () => formatLiveClockInZone(nowTick, selectedTz || effectiveTimeZone),
    [nowTick, selectedTz, effectiveTimeZone]
  );

  const previewAbbr = useMemo(
    () => getTimeZoneAbbreviation(nowTick, selectedTz || effectiveTimeZone),
    [nowTick, selectedTz, effectiveTimeZone]
  );

  const showBrowserSuggestion =
    Boolean(browserTimeZone) &&
    canUserOverride &&
    browserTimeZone !== userSavedTimeZone &&
    browserTimeZone !== selectedTz;

  const handleSavePersonal = async () => {
    setStatusMessage(null);
    const res = await saveUserTimeZone(selectedTz);
    if (res.ok) {
      setStatusMessage({
        type: 'success',
        text: `Time zone updated to ${selectedTz}. All calendars, class schedules, and live session times now reflect this zone.`,
      });
    } else {
      setStatusMessage({
        type: 'error',
        text: res.error || 'Unable to save time zone.',
      });
    }
  };

  const handleUseDetected = async () => {
    if (!browserTimeZone) return;
    setSelectedTz(browserTimeZone);
    setStatusMessage(null);
    const res = await saveUserTimeZone(browserTimeZone);
    if (res.ok) {
      setStatusMessage({
        type: 'success',
        text: `Confirmed browser time zone (${browserTimeZone}).`,
      });
    } else {
      setStatusMessage({
        type: 'error',
        text: res.error || 'Unable to save detected time zone.',
      });
    }
  };

  const handleResetPersonal = async () => {
    setStatusMessage(null);
    const res = await clearUserTimeZone();
    if (res.ok) {
      setStatusMessage({
        type: 'success',
        text: 'Personal override cleared. Your account now uses automatic default resolution.',
      });
    } else {
      setStatusMessage({
        type: 'error',
        text: res.error || 'Unable to reset time zone.',
      });
    }
  };

  const handleSaveOrgDefault = async () => {
    setOrgStatusMessage(null);
    const res = await saveOrgDefaultTimeZone(selectedOrgTz);
    if (res.ok) {
      setOrgStatusMessage({
        type: 'success',
        text: `Organisation default scheduling time zone updated to ${selectedOrgTz}. Legacy schedules without an explicit zone remain anchored to ${ORG_DEFAULT_TIME_ZONE}.`,
      });
    } else {
      setOrgStatusMessage({
        type: 'error',
        text: res.error || 'Unable to update organisation default time zone.',
      });
    }
  };

  return (
    <section
      id="timezone-region-settings"
      className="bg-white dark:bg-[#111114] rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-6 sm:p-8 shadow-2xs space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-100 dark:border-zinc-800/80 pb-5">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 flex items-center justify-center shrink-0">
            <Globe size={19} className="text-[#B91C1C]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              Time Zone &amp; Region
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 max-w-2xl leading-relaxed">
              Choose the IANA time zone used to display your class schedules, calendars, live classrooms, and countdowns. Underlying class instants never shift when you change your viewing zone.
            </p>
          </div>
        </div>

        <div className="flex flex-col items-start sm:items-end gap-1 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border border-slate-200/80 dark:border-zinc-700">
            <Clock size={12} className="text-[#B91C1C]" />
            <span>
              {effectiveTimeZone} ({effectiveTimeZoneAbbr})
            </span>
          </span>
          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            Source: {formatSourceLabel(source)}
          </span>
        </div>
      </div>

      {/* Admin-enforced policy banner */}
      {!canUserOverride && policyNotice && (
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200">
          <ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <p className="leading-relaxed">{policyNotice}</p>
        </div>
      )}

      {/* Browser detection suggestion */}
      {showBrowserSuggestion && browserTimeZone && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200 dark:border-zinc-800">
          <div className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-zinc-300">
            <Sparkles size={15} className="shrink-0 mt-0.5 text-[#B91C1C]" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-zinc-100">
                Detected browser time zone: <span className="font-mono">{browserTimeZone}</span>
              </p>
              <p className="text-slate-500 dark:text-zinc-400 mt-0.5">
                Confirm this zone to save it across all devices, or choose another IANA zone below.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleUseDetected}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors shrink-0 disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
            <span>Use {browserTimeZone}</span>
          </button>
        </div>
      )}

      {/* Personal Time Zone Picker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-3">
          <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
            {adminOrgMode ? 'Your Personal Viewing Time Zone' : 'Your Time Zone (IANA Identifier)'}
          </label>

          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              disabled={!canUserOverride}
              placeholder="Filter by city, country, or offset (e.g. Lagos, London, New York, Kolkata)..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/30 focus:border-[#B91C1C] disabled:opacity-50"
            />
          </div>

          <select
            value={selectedTz}
            onChange={(e) => setSelectedTz(e.target.value)}
            disabled={!canUserOverride}
            className="w-full px-3 py-2.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/30 focus:border-[#B91C1C] disabled:opacity-50"
          >
            {!filteredPersonalOptions.some((o) => o.id === selectedTz) && selectedTz && (
              <option value={selectedTz}>{selectedTz}</option>
            )}
            {filteredPersonalOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          {adminAssignedTimeZone && (
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Administrator default for this account:{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-zinc-200">
                {adminAssignedTimeZone}
              </span>
              {canUserOverride ? ' (you may override this with your own selection).' : '.'}
            </p>
          )}
        </div>

        {/* Live Preview Panel */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-4 flex flex-col justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-zinc-400">
              Current Local Time Preview
            </p>
            <p className="text-sm font-bold text-slate-900 dark:text-zinc-100 mt-1.5">
              {previewClock}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 font-mono">
              {selectedTz} ({previewAbbr})
            </p>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-zinc-400 border-t border-slate-200/70 dark:border-zinc-800 pt-2.5">
            Organisation default:{' '}
            <span className="font-mono font-medium text-slate-700 dark:text-zinc-300">
              {orgDefaultTimeZone}
            </span>
          </div>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-xl text-xs border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
          ) : (
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {canUserOverride && (
        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          {userSavedTimeZone && (
            <button
              type="button"
              disabled={saving}
              onClick={handleResetPersonal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50"
            >
              <RotateCcw size={13} />
              <span>Reset to Automatic</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving || (selectedTz === userSavedTimeZone && Boolean(userSavedTimeZone))}
            onClick={handleSavePersonal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#B91C1C] hover:bg-[#991B1B] text-white transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>Save Time Zone</span>
          </button>
        </div>
      )}

      {/* Organisation Default Scheduling Time Zone (Admin only) */}
      {adminOrgMode && (
        <div className="border-t border-slate-200/80 dark:border-zinc-800 pt-6 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-zinc-100">
              Organisation Default Scheduling Time Zone
            </h4>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
              Pre-selected time zone when administrators create new class schedules and fallback zone when a user has no saved or detected zone. Existing legacy schedules without an explicit time zone always remain anchored to{' '}
              <span className="font-mono font-semibold">{ORG_DEFAULT_TIME_ZONE}</span>.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                Filter IANA Zones
              </label>
              <input
                type="text"
                value={orgSearchQuery}
                onChange={(e) => setOrgSearchQuery(e.target.value)}
                placeholder="Search organisation default zone..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100"
              />
            </div>
            <div className="md:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-400 mb-1">
                Default Scheduling Time Zone
              </label>
              <select
                value={selectedOrgTz}
                onChange={(e) => setSelectedOrgTz(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-900 dark:text-zinc-100"
              >
                {!filteredOrgOptions.some((o) => o.id === selectedOrgTz) && selectedOrgTz && (
                  <option value={selectedOrgTz}>{selectedOrgTz}</option>
                )}
                {filteredOrgOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                disabled={saving || selectedOrgTz === orgDefaultTimeZone}
                onClick={handleSaveOrgDefault}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-50"
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                <span>Update</span>
              </button>
            </div>
          </div>

          {orgStatusMessage && (
            <div
              className={`flex items-start gap-2.5 p-3 rounded-xl text-xs border ${
                orgStatusMessage.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
              }`}
            >
              {orgStatusMessage.type === 'success' ? (
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
              )}
              <span>{orgStatusMessage.text}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default TimeZoneSettingsCard;
