import React, { useMemo, useState } from 'react';
import { ExternalLink, Link2 } from 'lucide-react';
import {
  SITE_ROUTE_GROUPS,
  isKnownSiteRoute,
  type SiteRouteOption,
} from '../../lib/siteRoutes';

const CUSTOM_SENTINEL = '__custom__';

interface SiteRouteSelectProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  name?: string;
  placeholder?: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  allowCustom?: boolean;
  extraRoutes?: SiteRouteOption[];
  extraGroupLabel?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Reusable grouped page/route dropdown for any admin button link or CTA URL.
 * Presents every visitor-clickable route cleanly grouped by section, with an
 * optional "Custom / External URL" fallback when an external destination is needed.
 */
export const SiteRouteSelect: React.FC<SiteRouteSelectProps> = ({
  value,
  onChange,
  id,
  name,
  placeholder = 'https://... or /custom-path',
  emptyLabel = '— No button link selected —',
  allowEmpty = false,
  allowCustom = true,
  extraRoutes = [],
  extraGroupLabel = 'Dynamic Pages & Programmes',
  className = '',
  disabled = false,
}) => {
  const trimmed = String(value || '').trim();

  const knownExtraSet = useMemo(
    () => new Set(extraRoutes.map((r) => r.path)),
    [extraRoutes]
  );

  const isKnownValue = Boolean(
    trimmed && (isKnownSiteRoute(trimmed) || knownExtraSet.has(trimmed))
  );

  const [manualCustomMode, setManualCustomMode] = useState(
    Boolean(trimmed && !isKnownValue)
  );

  const isCustomActive =
    allowCustom && (manualCustomMode || (Boolean(trimmed) && !isKnownValue));

  const selectValue = isCustomActive
    ? CUSTOM_SENTINEL
    : isKnownValue
    ? trimmed
    : '';

  const handleSelectChange = (next: string) => {
    if (next === CUSTOM_SENTINEL) {
      setManualCustomMode(true);
      if (isKnownValue) {
        onChange('');
      }
      return;
    }
    setManualCustomMode(false);
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div className="relative">
        <Link2
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
        />
        <select
          id={id}
          name={name}
          disabled={disabled}
          value={selectValue}
          onChange={(e) => handleSelectChange(e.target.value)}
          className={
            className ||
            'w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500 transition-colors'
          }
        >
          {(allowEmpty || !selectValue) && (
            <option value="">{emptyLabel}</option>
          )}
          {SITE_ROUTE_GROUPS.map((group) => (
            <optgroup key={group.id} label={group.label}>
              {group.routes.map((route) => (
                <option key={route.path} value={route.path}>
                  {route.label}
                </option>
              ))}
            </optgroup>
          ))}
          {extraRoutes.length > 0 && (
            <optgroup label={extraGroupLabel}>
              {extraRoutes.map((route) => (
                <option key={route.path} value={route.path}>
                  {route.label}
                </option>
              ))}
            </optgroup>
          )}
          {allowCustom && (
            <optgroup label="Other">
              <option value={CUSTOM_SENTINEL}>
                Custom / External URL...
              </option>
            </optgroup>
          )}
        </select>
      </div>

      {isCustomActive && (
        <div className="relative">
          <ExternalLink
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
          />
          <input
            type="text"
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500 font-mono"
          />
        </div>
      )}
    </div>
  );
};

export default SiteRouteSelect;
