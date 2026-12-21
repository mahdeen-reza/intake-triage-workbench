import { useFormContext, useWatch } from 'react-hook-form';
import { Check } from 'lucide-react';
import { LIMITS, type SubmitInput } from '../../../lib/schema/submit';
import { cn } from '@/lib/utils';

type Item = { label: string; done: boolean; hint: string };

const long = (value: string | null | undefined, min: number) => (value ?? '').trim().length >= min;

/** "Your request": what is still missing before the request can be submitted, updating as the person types. */
export function ReadyPanel() {
  const { control } = useFormContext<SubmitInput>();
  const [title, problem, desiredOutcome, expectedBenefit, functionId, timingKind] = useWatch({
    control,
    name: ['title', 'problem', 'desiredOutcome', 'expectedBenefit', 'functionId', 'timingKind'],
  });
  const items: Item[] = [
    {
      label: 'Title',
      done: long(title, LIMITS.title.min),
      hint: `Add at least ${LIMITS.title.min} characters`,
    },
    {
      label: 'Problem',
      done: long(problem, LIMITS.problem.min),
      hint: `Add at least ${LIMITS.problem.min} characters`,
    },
    {
      label: 'Desired outcome',
      done: long(desiredOutcome, LIMITS.desiredOutcome.min),
      hint: `Add at least ${LIMITS.desiredOutcome.min} characters`,
    },
    {
      label: 'Expected benefit',
      done: long(expectedBenefit, LIMITS.expectedBenefit.min),
      hint: `Add at least ${LIMITS.expectedBenefit.min} characters`,
    },
    { label: 'Function', done: functionId !== undefined, hint: 'Choose a Function, or Not sure' },
    { label: 'Timing', done: Boolean(timingKind), hint: 'Choose when this is needed' },
  ];
  const doneCount = items.filter((i) => i.done).length;
  return (
    <aside
      aria-labelledby="ready-title"
      className="rounded-lg border border-line bg-surface p-4 lg:sticky lg:top-0"
    >
      <p id="ready-title" className="text-xs font-medium text-muted">
        Your request
      </p>
      <p className="mt-2 flex items-baseline justify-between text-[13px] font-medium">
        Ready to submit
        <span className="tabular-nums">
          {doneCount} of {items.length}
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="Ready to submit"
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={doneCount}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-lane"
      >
        <div
          className="h-full rounded-full bg-accent"
          style={{ width: `${(doneCount / items.length) * 100}%` }}
        />
      </div>
      <ul className="mt-4 flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={item.label} className="flex items-start gap-2.5 text-[13px]">
            <span
              aria-hidden
              className={cn(
                'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2 border-line-strong text-white',
                item.done && 'border-navy bg-navy',
              )}
            >
              {item.done && <Check className="size-2.5" strokeWidth={3} />}
            </span>
            <span>
              <span className="font-semibold">{item.label}</span>
              <span className="sr-only">{item.done ? ' (done)' : ' (still needed)'}</span>
              {!item.done && <span className="block text-muted">{item.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
