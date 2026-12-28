import React, { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { useTheme, type Theme } from '../../contexts/ThemeContext';

interface ThemeModeMenuProps {
  /** Custom class for the trigger button */
  buttonClassName?: string;
  /** Icon size in pixels */
  iconSize?: number;
  /** Alignment of the dropdown panel */
  align?: 'left' | 'right';
}

export const ThemeModeMenu: React.FC<ThemeModeMenuProps> = ({
  buttonClassName = 'p-2 rounded-xl text-[#64748B] hover:text-[#1E293B] dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer',
  iconSize = 18,
  align = 'right',
}) => {
  const {
    themePreference,
    resolvedTheme,
    activeThemeSource,
    seasonalDefaultTheme,
    seasonalThemeLabel,
    setTheme,
  } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const automaticSubtitle =
    seasonalDefaultTheme && seasonalThemeLabel
      ? `Following ${seasonalThemeLabel} (${seasonalDefaultTheme === 'dark' ? 'Dark' : 'Light'})`
      : seasonalDefaultTheme
      ? `Following seasonal default (${seasonalDefaultTheme === 'dark' ? 'Dark' : 'Light'})`
      : `Following device (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`;

  const triggerLabel =
    themePreference === 'system'
      ? `Appearance: Automatic (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
      : themePreference === 'dark'
      ? 'Appearance: Dark Mode'
      : 'Appearance: Light Mode';

  const options: Array<{
    value: Theme;
    label: string;
    description: string;
    icon: React.ReactNode;
  }> = [
    {
      value: 'system',
      label: 'Automatic',
      description: automaticSubtitle,
      icon:
        seasonalDefaultTheme && activeThemeSource === 'seasonal' ? (
          <Sparkles size={14} />
        ) : (
          <Monitor size={14} />
        ),
    },
    {
      value: 'light',
      label: 'Light Mode',
      description: 'Always use light appearance',
      icon: <Sun size={14} />,
    },
    {
      value: 'dark',
      label: 'Dark Mode',
      description: 'Always use dark appearance',
      icon: <Moon size={14} />,
    },
  ];

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={buttonClassName}
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={triggerLabel}
      >
        {resolvedTheme === 'dark' ? <Sun size={iconSize} /> : <Moon size={iconSize} />}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Theme appearance options"
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-2 w-60 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-[#111114]/95 backdrop-blur-xl shadow-xl p-1.5 z-50`}
        >
          <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            Appearance
          </div>
          {options.map((opt) => {
            const active = themePreference === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  setTheme(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-rose-50/80 dark:bg-rose-950/30 text-[#991B1B] dark:text-rose-300'
                    : 'text-slate-700 dark:text-zinc-200 hover:bg-slate-100/80 dark:hover:bg-zinc-800/70'
                }`}
              >
                <span className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`mt-0.5 shrink-0 ${
                      active ? 'text-[#B91C1C] dark:text-rose-400' : 'text-slate-400 dark:text-zinc-400'
                    }`}
                  >
                    {opt.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold leading-tight">{opt.label}</span>
                    <span className="block text-[11px] font-normal text-slate-500 dark:text-zinc-400 leading-snug mt-0.5 truncate">
                      {opt.description}
                    </span>
                  </span>
                </span>
                {active && <Check size={14} className="shrink-0 mt-0.5 text-[#B91C1C] dark:text-rose-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ThemeModeMenu;
