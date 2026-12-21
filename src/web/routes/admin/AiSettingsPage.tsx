/**
 * Admin › AI settings. The deployment decides whether AI exists (AI_ENABLED) and which model it uses; this page can only
 * turn AI down: off as a whole, off per call, and a monthly cap on model calls.
 */
import { useId, useState, type FormEvent } from 'react';
import { AI_CALL_KINDS, AI_CALL_LABELS, BUDGET_MAX, type AiCallKind } from '../../../lib/schema/admin';
import { AdminPage, ErrorLine } from '@/components/admin/AdminPage';
import { announce } from '@/components/triage/decisions/announce';
import { inputClass } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAiAdmin, useUpdateAi } from '@/hooks/useAdmin';
import { cn } from '@/lib/utils';

export function AiSettingsPage() {
  const { data, isPending, isError, refetch } = useAiAdmin();
  const update = useUpdateAi();
  const budgetId = useId();
  const [budget, setBudget] = useState<string | null>(null);

  const save = (body: Parameters<typeof update.mutate>[0], message: string) =>
    update.mutate(body, { onSuccess: () => announce(message) });

  return (
    <AdminPage
      title="AI settings"
      intro="AI only suggests. PMs decide everything, and the app works the same with AI off. Changes apply within seconds and are recorded in the audit log."
    >
      {isPending && <p className="text-sm text-muted">Loading AI settings…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The AI settings did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && (
        <>
          <section aria-labelledby="ai-status" className="rounded-lg border border-line px-5 py-4">
            <div className="flex items-center gap-3">
              <h2 id="ai-status" className="font-semibold">
                Status
              </h2>
              <Badge>{data.running ? 'Running' : 'Not running'}</Badge>
            </div>
            {data.reason && <p className="mt-2 text-sm text-muted">{data.reason}</p>}
            <dl className="mt-3 grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
              <dt className="text-muted">Provider</dt>
              <dd>{data.env.provider}</dd>
              <dt className="text-muted">Model</dt>
              <dd>{data.env.model}</dd>
            </dl>
            <p className="mt-2 text-xs text-muted">
              The provider and model are set by the deployment because the model has to exist on the server.
              {!data.env.enabled && ' AI cannot be switched on here while the deployment has it off.'}
            </p>
          </section>

          {data.usage.level !== 'ok' && (
            <p
              role="status"
              className={cn(
                'rounded-lg border px-4 py-3 text-sm',
                data.usage.level === 'exhausted' ? 'border-signal text-signal' : 'border-line',
              )}
            >
              {data.usage.level === 'exhausted'
                ? `The monthly budget is used up (${data.usage.calls} of ${data.usage.budget} calls). AI is paused.`
                : `${data.usage.percent}% of the monthly budget is used (${data.usage.calls} of ${data.usage.budget} calls).`}
            </p>
          )}

          <section aria-labelledby="ai-switches" className="rounded-lg border border-line">
            <h2 id="ai-switches" className="border-b border-line px-5 py-3 font-semibold">
              What runs
            </h2>
            <ul className="divide-y divide-line">
              <Toggle
                label="AI"
                text="Master switch for everything below."
                checked={data.settings.enabled}
                disabled={update.isPending || !data.env.enabled}
                onChange={(enabled) => save({ enabled }, enabled ? 'AI switched on' : 'AI switched off')}
              />
              {AI_CALL_KINDS.map((kind: AiCallKind) => (
                <Toggle
                  key={kind}
                  label={AI_CALL_LABELS[kind].label}
                  text={AI_CALL_LABELS[kind].text}
                  checked={data.settings.calls[kind]}
                  disabled={update.isPending || !data.env.enabled}
                  onChange={(on) =>
                    save(
                      { calls: { [kind]: on } },
                      `${AI_CALL_LABELS[kind].label} switched ${on ? 'on' : 'off'}`,
                    )
                  }
                />
              ))}
            </ul>
          </section>

          <form
            aria-labelledby="ai-budget"
            className="flex flex-col gap-3 rounded-lg border border-line px-5 py-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const n = Number(budget);
              if (budget !== null) save({ monthlyBudget: n }, 'Monthly budget saved');
              setBudget(null);
            }}
          >
            <h2 id="ai-budget" className="font-semibold">
              Monthly budget
            </h2>
            <p className="text-sm text-muted">
              Each model call counts as one, including retries. When the month's budget is used up AI pauses
              until next month or until you raise it. Used so far in {data.usage.month} (UTC):{' '}
              {data.usage.calls} of {data.usage.budget}.
            </p>
            <div className="flex items-end gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor={budgetId} className="text-sm font-medium">
                  Calls per month
                </label>
                <input
                  id={budgetId}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={BUDGET_MAX}
                  className={cn(inputClass, 'w-40')}
                  value={budget ?? String(data.settings.monthlyBudget)}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={update.isPending || budget === null}>
                Save budget
              </Button>
            </div>
          </form>
          <ErrorLine error={update.error} />
        </>
      )}
    </AdminPage>
  );
}

function Toggle({
  label,
  text,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  text: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <label htmlFor={id} className="text-sm">
        <span className="font-medium">{label}</span>
        <span className="block text-muted">{text}</span>
      </label>
    </li>
  );
}
