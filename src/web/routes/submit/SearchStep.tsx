import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { BoardIdea } from '../../../lib/schema/request';
import { api } from '@/lib/api';
import { inputClass } from '@/components/form/fields';
import { IdeaSummary } from '@/components/ideas/IdeaSummary';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { cn } from '@/lib/utils';

const MIN = 3;

/**
 * Step 0 (BUILD_SPEC "Submit flow"): describe the problem, see matching published requests first. The main
 * defence against duplicates; only published requests are searched, through the employee search index.
 */
export function SearchStep({ initial, onContinue }: { initial: string; onContinue: (text: string) => void }) {
  const inputId = useId();
  const [text, setText] = useState(initial);
  const [query, setQuery] = useState(initial.trim());

  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  const search = useQuery({
    queryKey: ['search-ideas', query],
    queryFn: () => api<{ ideas: BoardIdea[] }>(`/api/search/ideas?q=${encodeURIComponent(query)}`),
    enabled: query.length >= MIN,
    staleTime: 30_000,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          What problem do you want IS to solve?
        </label>
        <p className="-mt-0.5 text-xs text-muted">
          Describe it in a sentence. If someone has already asked for it, you’ll see it below.
        </p>
        <div className="relative max-w-2xl">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted" aria-hidden />
          <input
            id={inputId}
            type="search"
            value={text}
            autoFocus
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. agents don’t know when a merchant account is compromised"
            className={cn(inputClass, 'pl-9')}
          />
        </div>
      </div>

      <section aria-live="polite" aria-busy={search.isFetching} className="flex max-w-2xl flex-col gap-3">
        {query.length < MIN ? null : search.isPending ? (
          <p className="text-sm text-muted">Looking for similar requests…</p>
        ) : search.isError ? (
          <StatePanel
            tone="error"
            title="Search isn't working right now"
            action={
              <Button variant="secondary" onClick={() => void search.refetch()}>
                Try again
              </Button>
            }
          >
            You can still start a request.
          </StatePanel>
        ) : search.data.ideas.length === 0 ? (
          <p className="text-sm text-muted">No published request matches yet.</p>
        ) : (
          <>
            <h2 className="text-sm font-medium">
              {search.data.ideas.length === 1
                ? 'One similar request'
                : `${search.data.ideas.length} similar requests`}
            </h2>
            <ul className="flex flex-col gap-2">
              {search.data.ideas.map((idea) => (
                <li key={idea.refCode}>
                  <IdeaSummary idea={idea} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <div>
        <Button onClick={() => onContinue(text.trim())}>
          {query.length >= MIN && search.data?.ideas.length
            ? 'None of these fit: start a request'
            : 'Start a request'}
        </Button>
      </div>
    </div>
  );
}
