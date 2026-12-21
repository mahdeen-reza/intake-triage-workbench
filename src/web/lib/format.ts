import type { Timing } from '../../lib/schema/request';
import { TIMING_LABELS, UNKNOWN_LABEL } from '../../lib/schema/request';

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "12 Mar 2027" from an ISO date or timestamp. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : DATE.format(d);
}

/** Whole days from today (UTC) to an ISO date; negative once passed. */
export function daysUntil(isoDate: string, now = new Date()): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((new Date(`${isoDate}T00:00:00Z`).getTime() - today) / 86_400_000);
}

export function timingText(timing: Timing | null): string {
  if (!timing) return UNKNOWN_LABEL;
  if (timing.kind === 'quarter') return timing.quarter ?? TIMING_LABELS.quarter;
  if (timing.kind === 'date') return timing.date ? `By ${formatDate(timing.date)}` : TIMING_LABELS.date;
  return TIMING_LABELS[timing.kind];
}
