import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
  className?: string;
};

/** Shared empty / error / not-yet-built panel. Copy tells people what to do next. */
export function StatePanel({ title, children, action, tone = 'neutral', className }: Props) {
  return (
    <section
      role={tone === 'error' ? 'alert' : undefined}
      className={cn(
        'max-w-xl rounded-lg border border-line bg-surface px-6 py-5',
        tone === 'error' && 'border-signal/40',
        className,
      )}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {children && <div className="mt-1.5 text-sm text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </section>
  );
}

export function FullPageLoading() {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted" aria-live="polite">
      Loading…
    </div>
  );
}
