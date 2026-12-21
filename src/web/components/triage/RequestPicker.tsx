/** Search for another request by words or reference code (choose an original, link a related request). */
import { useId, useState } from 'react';
import type { RequestPick } from '../../../lib/schema/triage';
import { STATUS_LABELS } from '../../../lib/schema/request';
import { useTriagePick } from '@/hooks/useTriage';
import { cn } from '@/lib/utils';

type Props = {
  label: string;
  /** The request being decided on: never offered as its own match. */
  excludeRef: string;
  selected: RequestPick | null;
  onSelect: (pick: RequestPick | null) => void;
};

export function RequestPicker({ label, excludeRef, selected, onSelect }: Props) {
  const id = useId();
  const [q, setQ] = useState('');
  const picks = useTriagePick(q);
  const results = (picks.data?.requests ?? []).filter((p) => p.refCode !== excludeRef);

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search by words or IS-REQ number"
        className="h-9 w-full rounded-md border border-line bg-surface px-3 text-sm"
        autoComplete="off"
      />
      {q.trim().length > 0 && q.trim().length < 3 && (
        <p className="text-xs text-muted">Type at least 3 characters.</p>
      )}
      {q.trim().length >= 3 && !picks.isFetching && results.length === 0 && (
        <p className="text-xs text-muted">No requests match.</p>
      )}
      {results.length > 0 && (
        <ul className="max-h-56 overflow-y-auto rounded-md border border-line" aria-label="Matching requests">
          {results.map((p) => {
            const isSelected = selected?.refCode === p.refCode;
            return (
              <li key={p.refCode}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(isSelected ? null : p)}
                  className={cn(
                    'flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-line/50',
                    isSelected && 'bg-line/70',
                  )}
                >
                  <span className="shrink-0 font-medium tabular-nums">{p.refCode}</span>
                  <span className="min-w-0 flex-1 truncate">{p.title ?? `Untitled (${p.refCode})`}</span>
                  <span className="shrink-0 text-xs text-muted">{STATUS_LABELS[p.status]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {selected && (
        <p className="text-sm">
          Selected: <span className="font-medium">{selected.refCode}</span> {selected.title ?? ''}
        </p>
      )}
    </div>
  );
}
