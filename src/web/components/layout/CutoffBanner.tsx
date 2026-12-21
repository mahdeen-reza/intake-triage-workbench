import { CalendarClock } from 'lucide-react';
import { useCutoff } from '@/hooks/useFormOptions';
import { daysUntil, formatDate } from '@/lib/format';

/** Top-bar planning-cutoff banner (BUILD_SPEC "UX and card design"). Hidden when no cutoff is ahead. */
export function CutoffBanner() {
  const { data: cutoff } = useCutoff();
  if (!cutoff) return null;
  const days = daysUntil(cutoff.cutoffDate);
  return (
    <p className="mr-auto flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px]">
      <CalendarClock className="size-[18px] text-accent" aria-hidden />
      <span>
        {cutoff.label} planning cutoff: <span className="font-semibold">{formatDate(cutoff.cutoffDate)}</span>
      </span>
      <span className="rounded-full bg-accent-tint px-2 py-0.5 text-xs font-semibold text-accent-strong">
        {days === 0 ? 'today' : days === 1 ? 'tomorrow' : `${days} days left`}
      </span>
    </p>
  );
}
