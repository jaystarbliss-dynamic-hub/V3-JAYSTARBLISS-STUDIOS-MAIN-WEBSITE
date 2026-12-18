export type ProgramAvailabilityStatus = 'ACTIVE' | 'PAUSED' | 'UPCOMING' | 'COMPLETED';

export interface ProgramScheduleLifecycleInput {
  sessionStartAt?: string | null;
  sessionEndAt?: string | null;
  isPaused?: boolean;
  manuallyCompleted?: boolean;
}

function parseProgramTimestampMs(raw?: string | null): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseProgramDateEndOfDayMs(raw?: string | null): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const parsed = Date.parse(`${s}T23:59:59.999Z`);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return parseProgramTimestampMs(s);
}

/**
 * Resolves the authoritative real-time lifecycle availability status of a programme:
 * - COMPLETED: End date has passed (automatic) or admin marked manuallyCompleted.
 * - PAUSED: Admin manually paused the programme.
 * - UPCOMING: Start date is in the future.
 * - ACTIVE: Open and running normally.
 */
export function resolveProgramAvailabilityStatus(
  program: ProgramScheduleLifecycleInput,
  nowMs: number = Date.now()
): ProgramAvailabilityStatus {
  const endMs = parseProgramDateEndOfDayMs(program.sessionEndAt);
  if (program.manuallyCompleted === true || (endMs !== null && nowMs > endMs)) {
    return 'COMPLETED';
  }
  if (program.isPaused === true) {
    return 'PAUSED';
  }
  const startMs = parseProgramTimestampMs(program.sessionStartAt);
  if (startMs !== null && nowMs < startMs) {
    return 'UPCOMING';
  }
  return 'ACTIVE';
}

export function getProgramAvailabilityBadgeMeta(status: ProgramAvailabilityStatus): {
  label: string;
  shortLabel: string;
  badgeClass: string;
} {
  switch (status) {
    case 'COMPLETED':
      return {
        label: 'Completed / Concluded',
        shortLabel: 'Completed',
        badgeClass:
          'bg-slate-200/90 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
    case 'PAUSED':
      return {
        label: 'Paused',
        shortLabel: 'Paused',
        badgeClass:
          'bg-amber-100/95 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
      };
    case 'UPCOMING':
      return {
        label: 'Upcoming',
        shortLabel: 'Upcoming',
        badgeClass:
          'bg-sky-100/95 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
      };
    case 'ACTIVE':
    default:
      return {
        label: 'Active',
        shortLabel: 'Active',
        badgeClass:
          'bg-emerald-100/95 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
      };
  }
}

export function isAvailabilityOpenForEnrollment(
  program: ProgramScheduleLifecycleInput,
  nowMs: number = Date.now()
): boolean {
  const availability = resolveProgramAvailabilityStatus(program, nowMs);
  return availability !== 'PAUSED' && availability !== 'COMPLETED';
}
