import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Check, ChevronDown, GraduationCap, X } from 'lucide-react';
import { normalizeClassName } from '../../lib/classes';

export const RESOURCE_GRADE_CLASSES = [
  'Grade 1',
  'Grade 2',
  'Grade 3',
  'Grade 4',
  'Grade 5',
  'Grade 6',
  'Grade 7',
  'Grade 8',
  'Grade 9',
  'Grade 10',
  'Grade 11',
  'Grade 12',
] as const;

export const STANDARD_RESOURCE_CLASSES: string[] = [
  'All Classes',
  ...RESOURCE_GRADE_CLASSES,
];

const GRADE_ORDER_MAP = new Map<string, number>(
  RESOURCE_GRADE_CLASSES.map((grade, index) => [grade, index])
);

/**
 * Normalizes any raw or legacy class list (e.g. "Primary 1", "JSS 1", "Year 3")
 * into canonical "Grade 1" .. "Grade 12" or ["All Classes"], removing duplicates
 * and legacy "Primary" labels.
 */
export function normalizeResourceAssignedClasses(
  rawClasses?: string[] | string | null,
  fallbackClassLevel?: string | null
): string[] {
  const rawList: string[] = [];

  if (Array.isArray(rawClasses)) {
    rawClasses.forEach((item) => {
      if (typeof item === 'string' && item.trim()) {
        rawList.push(item.trim());
      }
    });
  } else if (typeof rawClasses === 'string' && rawClasses.trim()) {
    rawClasses
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => rawList.push(s));
  }

  if (rawList.length === 0 && typeof fallbackClassLevel === 'string' && fallbackClassLevel.trim()) {
    fallbackClassLevel
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => rawList.push(s));
  }

  if (rawList.length === 0) {
    return ['All Classes'];
  }

  const hasAll = rawList.some((c) => {
    const lower = c.toLowerCase();
    return (
      lower === 'all classes' ||
      lower === 'all' ||
      lower === 'general' ||
      lower === 'universal'
    );
  });

  const normalizedGrades = new Set<string>();

  for (const item of rawList) {
    const lower = item.toLowerCase();
    if (
      lower === 'all classes' ||
      lower === 'all' ||
      lower === 'general' ||
      lower === 'universal'
    ) {
      continue;
    }

    if (GRADE_ORDER_MAP.has(item)) {
      normalizedGrades.add(item);
      continue;
    }

    const canonical = normalizeClassName(item);
    if (canonical && GRADE_ORDER_MAP.has(canonical)) {
      normalizedGrades.add(canonical);
    }
  }

  if (normalizedGrades.size === 0) {
    return ['All Classes'];
  }

  if (hasAll && rawList.length === 1) {
    return ['All Classes'];
  }

  return Array.from(normalizedGrades).sort(
    (a, b) => (GRADE_ORDER_MAP.get(a) ?? 99) - (GRADE_ORDER_MAP.get(b) ?? 99)
  );
}

export interface ResourceClassCheckboxDropdownProps {
  selectedClasses: string[];
  onChange: (nextClasses: string[]) => void;
  label?: string;
  helperText?: string;
  placeholder?: string;
  showSelectedTags?: boolean;
}

export const ResourceClassCheckboxDropdown: React.FC<ResourceClassCheckboxDropdownProps> = ({
  selectedClasses,
  onChange,
  label,
  helperText,
  placeholder = 'Select target class(es)...',
  showSelectedTags = true,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const normalizedSelected = useMemo(
    () => normalizeResourceAssignedClasses(selectedClasses),
    [selectedClasses]
  );

  const isAllClasses =
    normalizedSelected.length === 0 ||
    normalizedSelected.includes('All Classes') ||
    normalizedSelected.length === RESOURCE_GRADE_CLASSES.length;

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleToggleAllClasses = () => {
    onChange(['All Classes']);
  };

  const handleToggleGrade = (grade: string) => {
    const currentSpecific = normalizedSelected.filter((c) => c !== 'All Classes');
    let next: string[];

    if (isAllClasses && ! normalizedSelected.includes(grade)) {
      // Switching from "All Classes" to checking a specific grade
      next = [grade];
    } else if (currentSpecific.includes(grade)) {
      next = currentSpecific.filter((c) => c !== grade);
      if (next.length === 0) {
        next = ['All Classes'];
      }
    } else {
      next = [...currentSpecific, grade].sort(
        (a, b) => (GRADE_ORDER_MAP.get(a) ?? 99) - (GRADE_ORDER_MAP.get(b) ?? 99)
      );
    }

    onChange(next);
  };

  const summaryText = useMemo(() => {
    if (isAllClasses) {
      return 'All Classes (Grade 1 – Grade 12)';
    }
    if (normalizedSelected.length <= 3) {
      return normalizedSelected.join(', ');
    }
    const firstThree = normalizedSelected.slice(0, 3).join(', ');
    return `${firstThree} (+${normalizedSelected.length - 3} more)`;
  }, [isAllClasses, normalizedSelected]);

  return (
    <div ref={containerRef} className="relative space-y-2">
      {label && (
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <GraduationCap size={14} className="text-brand-red shrink-0" />
            <span>{label}</span>
          </label>
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            {isAllClasses
              ? 'All 12 Grades'
              : `${normalizedSelected.length} ${
                  normalizedSelected.length === 1 ? 'Grade' : 'Grades'
                } selected`}
          </span>
        </div>
      )}

      {/* Dropdown Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold transition-all flex items-center justify-between gap-2 cursor-pointer ${
          isOpen
            ? 'border-brand-red ring-2 ring-brand-red/15 bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700 text-slate-900 dark:text-white'
        }`}
      >
        <span className="truncate">{summaryText || placeholder}</span>
        <div className="flex items-center gap-2 shrink-0">
          {!isAllClasses && (
            <span className="px-1.5 py-0.5 rounded-md bg-brand-red text-white text-[10px] font-bold tabular-nums">
              {normalizedSelected.length}
            </span>
          )}
          <ChevronDown
            size={15}
            className={`text-slate-400 transition-transform duration-150 ${
              isOpen ? 'rotate-180 text-brand-red' : ''
            }`}
          />
        </div>
      </button>

      {/* Dropdown Checkbox List Popover */}
      {isOpen && (
        <div className="absolute left-0 right-0 z-50 mt-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden animate-in fade-in duration-150">
          {/* Header Bar */}
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
              Check Target Class(es)
            </span>
            <div className="flex items-center gap-2.5">
              {!isAllClasses && (
                <button
                  type="button"
                  onClick={handleToggleAllClasses}
                  className="text-[11px] font-bold text-slate-500 hover:text-brand-red transition-colors cursor-pointer"
                >
                  Reset to All
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-2.5 py-1 rounded-lg bg-brand-red hover:bg-red-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>

          {/* Scrollable Checkbox List */}
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 custom-scrollbar">
            {/* Option 0: All Classes */}
            <label
              onClick={(e) => {
                e.preventDefault();
                handleToggleAllClasses();
              }}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs font-bold cursor-pointer select-none transition-colors ${
                isAllClasses
                  ? 'bg-red-50/70 dark:bg-red-950/25 text-brand-red'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <input
                  type="checkbox"
                  checked={isAllClasses}
                  onChange={handleToggleAllClasses}
                  className="sr-only"
                />
                <span
                  className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                    isAllClasses
                      ? 'bg-brand-red border-brand-red text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                  }`}
                >
                  {isAllClasses && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="truncate">All Classes (Grade 1 – Grade 12)</span>
              </div>
              <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                Universal
              </span>
            </label>

            {/* Grades 1 through 12 */}
            {RESOURCE_GRADE_CLASSES.map((grade) => {
              const isChecked = !isAllClasses && normalizedSelected.includes(grade);
              return (
                <label
                  key={grade}
                  onClick={(e) => {
                    e.preventDefault();
                    handleToggleGrade(grade);
                  }}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.25 text-xs font-semibold cursor-pointer select-none transition-colors ${
                    isChecked
                      ? 'bg-red-50/60 dark:bg-red-950/20 text-slate-900 dark:text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => handleToggleGrade(grade)}
                      className="sr-only"
                    />
                    <span
                      className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                        isChecked
                          ? 'bg-brand-red border-brand-red text-white'
                          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                      }`}
                    >
                      {isChecked && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="truncate">{grade}</span>
                  </div>
                  {isChecked && (
                    <span className="text-[10px] font-bold text-brand-red shrink-0">
                      Assigned
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Grade Tags (when specific grades are checked) */}
      {showSelectedTags && !isAllClasses && normalizedSelected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {normalizedSelected.map((cls) => (
            <button
              key={cls}
              type="button"
              onClick={() => handleToggleGrade(cls)}
              title={`Uncheck ${cls}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-700 dark:text-slate-200 hover:text-brand-red border border-slate-200 dark:border-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <span>{cls}</span>
              <X size={11} className="opacity-70" />
            </button>
          ))}
        </div>
      )}

      {helperText && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {helperText}
        </p>
      )}
    </div>
  );
};

export default ResourceClassCheckboxDropdown;
