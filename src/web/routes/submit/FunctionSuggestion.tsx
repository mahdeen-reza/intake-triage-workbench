import { useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { Check, Sparkles } from 'lucide-react';
import {
  LIMITS,
  type FormOptions,
  type FunctionSuggestionResponse,
  type SubmitInput,
} from '../../../lib/schema/submit';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';

const long = (v: string | null | undefined, min: number) => (v ?? '').trim().length >= min;
/**
 * An AI Function suggestion for the person filling in the form, run when they press the button. Advisory: it suggests,
 * the person decides, and nothing is stored. The Function stays their own selection. A result is kept for that exact
 * text, so the Review step shows it without asking again.
 */
export function FunctionSuggestion({ options }: { options: FormOptions }) {
  const { control, setValue } = useFormContext<SubmitInput>();
  const [title, type, problem, desiredOutcome, expectedBenefit, chosen] = useWatch({
    control,
    name: ['title', 'type', 'problem', 'desiredOutcome', 'expectedBenefit', 'functionId'],
  });
  const ready =
    long(title, LIMITS.title.min) &&
    long(problem, LIMITS.problem.min) &&
    long(desiredOutcome, LIMITS.desiredOutcome.min) &&
    long(expectedBenefit, LIMITS.expectedBenefit.min);
  const key = JSON.stringify([
    title?.trim(),
    type ?? null,
    problem?.trim(),
    desiredOutcome?.trim(),
    expectedBenefit?.trim(),
  ]);
  /** The text that was last checked on this page, to say when the answers have changed since. */
  const [checkedKey, setCheckedKey] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['function-suggestion', key],
    queryFn: () =>
      api<FunctionSuggestionResponse>('/api/ai/function-suggestion', {
        method: 'POST',
        body: JSON.stringify({
          title: title?.trim(),
          type: type ?? null,
          problem: problem?.trim(),
          desiredOutcome: desiredOutcome?.trim(),
          expectedBenefit: expectedBenefit?.trim(),
        }),
      }),
    // Only on the button. Disabled queries still return what is cached for this text.
    enabled: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });

  if (!options.aiFunctionSuggestions) return null;

  const data = query.data;
  const loading = query.isFetching;
  const changed = checkedKey !== null && checkedKey !== key;
  const check = () => {
    setCheckedKey(key);
    void query.refetch();
  };

  let body;
  if (loading) {
    body = <p className="text-muted">AI is reading your answers…</p>;
  } else if (data?.status === 'ok' && data.suggestions.length > 0) {
    const agrees = data.suggestions.some((s) => s.functionId === chosen);
    body = (
      <>
        <p className="font-medium">
          {agrees
            ? 'AI agrees with your Function.'
            : typeof chosen === 'string'
              ? 'AI suggests a different Function. It can be wrong, so you decide.'
              : 'AI suggests this Function. It can be wrong, so you decide.'}
        </p>
        <ul className="mt-2 flex flex-col gap-3">
          {data.suggestions.map((s) => (
            <li key={s.functionId} className="rounded-md bg-surface px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{s.label}</span>
                {s.functionId === chosen ? (
                  <span className="flex items-center gap-1 text-xs font-semibold text-accent-strong">
                    <Check className="size-3.5" aria-hidden /> Your choice
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setValue('functionId', s.functionId, { shouldDirty: true, shouldValidate: true })
                    }
                  >
                    Use {s.label}
                  </Button>
                )}
              </div>
              <p className="mt-1 text-text-2">{s.reason}</p>
              <p className="mt-1 text-xs text-muted">
                From your answers: “{s.requestQuote}”. From the definition: “{s.definitionQuote}”.
              </p>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (data?.status === 'ok') {
    body = (
      <p className="text-muted">AI has no suggestion for this one. Choose the Function that fits best.</p>
    );
  } else if (data?.status === 'off') {
    body = (
      <p className="text-muted">AI suggestions are not available right now. Choose a Function yourself.</p>
    );
  } else if (data) {
    body = (
      <p className="text-muted">
        AI could not suggest a Function just now. Try again, or choose one yourself.
      </p>
    );
  } else if (query.isError) {
    body = <p className="text-muted">{query.error.message} Choose a Function yourself.</p>;
  } else if (!ready) {
    body = (
      <p className="text-muted">
        Write the title, problem, desired outcome and expected benefit, then AI can check which Function fits.
      </p>
    );
  } else if (changed) {
    body = <p className="text-muted">Your answers changed since the last check.</p>;
  } else {
    body = (
      <p className="text-muted">Not sure which Function fits? AI can check your answers against each one.</p>
    );
  }

  // A suggestion for these exact answers stays as it is: asking again would only risk replacing it with a different
  // answer from the model. The button comes back when there is none, or when the answers have changed.
  const hasSuggestion = data?.status === 'ok' && data.suggestions.length > 0;
  const checkedBefore = Boolean(data) || query.isError;
  return (
    <section
      aria-label="AI Function suggestion"
      aria-live="polite"
      className="rounded-lg bg-blue-tint px-4 py-3.5 text-sm text-ink"
    >
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-link">
        <Sparkles className="size-3.5" aria-hidden /> AI suggestion
      </p>
      {body}
      {!hasSuggestion && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="mt-3"
          disabled={!ready || loading}
          onClick={check}
        >
          {loading ? 'Checking…' : checkedBefore || changed ? 'Check again' : 'Check Function with AI'}
        </Button>
      )}
    </section>
  );
}
