/** A failed PM action: the server's own message; on 409 (someone else changed the request) a Reload button. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { actionError } from '@/hooks/useTriage';
import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Props = {
  refCode: string;
  error: unknown;
  /** Called after the detail has been reloaded (clear the failed mutation). */
  onReloaded?: () => void;
  className?: string;
};

export function isStale(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function ActionError({ refCode, error, onReloaded, className }: Props) {
  const queryClient = useQueryClient();
  const [reloading, setReloading] = useState(false);
  const message = actionError(error);
  if (!message) return null;

  async function reload() {
    setReloading(true);
    try {
      await queryClient.refetchQueries({ queryKey: ['triage-detail', refCode] });
      onReloaded?.();
    } finally {
      setReloading(false);
    }
  }

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-md border border-gap/50 px-3 py-2 text-sm',
        className,
      )}
    >
      <p className="min-w-0 flex-1">{message}</p>
      {isStale(error) && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void reload()}
          disabled={reloading}
        >
          {reloading ? 'Reloading…' : 'Reload'}
        </Button>
      )}
    </div>
  );
}
