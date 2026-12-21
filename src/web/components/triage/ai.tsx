import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import type { TriageDetail } from '../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { Badge } from '@/components/ui/badge';

/** Everything AI-made is labelled with this badge, so PMs never mistake it for a human answer. */
export function AiBadge() {
  return (
    <Badge className="gap-1">
      <Sparkles className="size-3" aria-hidden />
      AI
    </Badge>
  );
}

const POLL_MS = 3000;
const GIVE_UP_MS = 30_000;

/** Re-run both AI calls, then check back until the new summary lands (or give up quietly). */
export function useAiRefresh(detail: TriageDetail) {
  const ref = detail.card.refCode;
  const action = useTriageAction(ref);
  const queryClient = useQueryClient();
  const [waiting, setWaiting] = useState<{ since: number; from: string | null } | null>(null);

  useEffect(() => {
    if (!waiting) return;
    if (detail.ai.generatedAt !== waiting.from || Date.now() - waiting.since > GIVE_UP_MS) {
      setWaiting(null);
      return;
    }
    const timer = setInterval(
      () => void queryClient.invalidateQueries({ queryKey: ['triage-detail', ref] }),
      POLL_MS,
    );
    const stop = setTimeout(() => setWaiting(null), GIVE_UP_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [waiting, detail.ai.generatedAt, queryClient, ref]);

  return {
    busy: action.isPending || waiting !== null,
    error: action.error,
    refresh: () =>
      action.mutate(
        { kind: 'ai_refresh' },
        { onSuccess: () => setWaiting({ since: Date.now(), from: detail.ai.generatedAt }) },
      ),
  };
}
