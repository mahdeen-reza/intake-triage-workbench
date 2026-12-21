import { Check } from 'lucide-react';
import type { Ref } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import type { FormOptions, SubmitInput } from '../../../lib/schema/submit';
import { LIMITS } from '../../../lib/schema/submit';
import type { PrivateFieldName, RequestType, TimingKind } from '../../../lib/schema/request';
import { NOT_SURE_LABEL, REQUEST_TYPE_LABELS, TIMING_LABELS } from '../../../lib/schema/request';
import {
  ChipGroup,
  Counter,
  Field,
  FieldError,
  PrivateToggle,
  RadioCards,
  Select,
  StaleOption,
  TextArea,
  TextInput,
} from '@/components/form/fields';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FunctionSuggestion } from './FunctionSuggestion';

const TYPE_OPTIONS: Array<{ value: RequestType; label: string; description: string }> = [
  {
    value: 'new',
    label: REQUEST_TYPE_LABELS.new,
    description: 'Something IS has not been asked for before.',
  },
  {
    value: 'scope_change',
    label: REQUEST_TYPE_LABELS.scope_change,
    description: 'Change what an existing request or project covers.',
  },
  {
    value: 'reprioritization',
    label: REQUEST_TYPE_LABELS.reprioritization,
    description: 'Move existing work earlier or later.',
  },
];

const TIMING_OPTIONS: Array<{ value: TimingKind; label: string; description: string }> = [
  { value: 'none', label: TIMING_LABELS.none, description: 'Whenever IS can fit it in.' },
  { value: 'unknown', label: TIMING_LABELS.unknown, description: 'You are not sure yet.' },
  { value: 'quarter', label: TIMING_LABELS.quarter, description: 'Needed in a planning quarter.' },
  { value: 'date', label: TIMING_LABELS.date, description: 'A fixed date, with the reason.' },
];

type AnswerName = 'problem' | 'desiredOutcome' | 'expectedBenefit';
const ANSWERS: Array<{
  name: AnswerName;
  privateName: PrivateFieldName;
  label: string;
  hint: string;
  placeholder: string;
}> = [
  {
    name: 'problem',
    privateName: 'problem',
    label: 'Problem',
    hint: 'What is wrong or missing today, and for whom?',
    placeholder:
      'e.g. Support agents only hear about compromised merchant accounts through chat, so they miss them on later contacts.',
  },
  {
    name: 'desiredOutcome',
    privateName: 'desired_outcome',
    label: 'Desired outcome',
    hint: 'What does success look like?',
    placeholder: 'e.g. Every agent sees a security flag on the account during any interaction.',
  },
  {
    name: 'expectedBenefit',
    privateName: 'expected_benefit',
    label: 'Expected benefit',
    hint: 'Who benefits and how? Add numbers if you know them.',
    placeholder: 'e.g. Fewer payout-fraud cases and about 40 fewer escalations to Security a month.',
  },
];

export function CoreStep({ options }: { options: FormOptions }) {
  const { register, control, formState, setValue } = useFormContext<SubmitInput>();
  const errors = formState.errors;
  const [type, timingKind, existingWorkUnknown, title, privateFields, targetCycleId, departmentId] = useWatch(
    {
      control,
      name: [
        'type',
        'timingKind',
        'existingWorkUnknown',
        'title',
        'privateFields',
        'targetCycleId',
        'departmentId',
      ],
    },
  );
  const answers = useWatch({
    control,
    name: ['problem', 'desiredOutcome', 'expectedBenefit', 'timingReason'],
  });
  const isPrivate = (f: PrivateFieldName) => (privateFields ?? []).includes(f);
  const togglePrivate = (f: PrivateFieldName, on: boolean) => {
    const current = privateFields ?? [];
    setValue('privateFields', on ? [...current, f] : current.filter((x) => x !== f), { shouldDirty: true });
  };

  return (
    <div className="flex flex-col gap-7">
      <Field
        label="Title"
        hint="A short name people will recognise on the Request board."
        error={errors.title?.message}
        aside={<Counter value={title} min={LIMITS.title.min} max={LIMITS.title.max} />}
      >
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            maxLength={LIMITS.title.max}
            placeholder="e.g. Flag compromised merchant accounts in Salesforce"
            {...register('title')}
          />
        )}
      </Field>

      <Controller
        control={control}
        name="type"
        render={({ field }) => (
          <RadioCards
            legend="Request type"
            name="type"
            options={TYPE_OPTIONS}
            value={field.value}
            onChange={field.onChange}
            error={errors.type?.message}
            inputRef={field.ref}
          />
        )}
      />

      {type && type !== 'new' && (
        <Field
          label="Existing work"
          hint="The request ID (IS-REQ-0001), ticket key (ABC-123) or link of the work this changes."
          error={errors.existingWorkRef?.message}
        >
          {({ id, describedBy, invalid }) => (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <TextInput
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                disabled={existingWorkUnknown}
                className="sm:max-w-sm"
                {...register('existingWorkRef')}
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--ink)]"
                  {...register('existingWorkUnknown', {
                    onChange: (e: { target: { checked: boolean } }) => {
                      if (e.target.checked) setValue('existingWorkRef', '');
                    },
                  })}
                />
                Unknown: I don’t know the reference
              </label>
            </div>
          )}
        </Field>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Controller
          control={control}
          name="businessUnitIds"
          render={({ field }) => (
            <ChipGroup
              legend="Business"
              hint="Choose every business this affects."
              options={options.businessUnits}
              value={field.value ?? []}
              onChange={field.onChange}
              error={errors.businessUnitIds?.message}
              inputRef={field.ref}
            />
          )}
        />
        <Controller
          control={control}
          name="regionIds"
          render={({ field }) => (
            <ChipGroup
              legend="Region"
              options={options.regions}
              value={field.value ?? []}
              onChange={field.onChange}
              error={errors.regionIds?.message}
              inputRef={field.ref}
            />
          )}
        />
      </div>

      {/* Hidden until IS has a department list (or when an old draft holds one that was retired). */}
      {(options.departments.length > 0 || departmentId) && (
        <Field
          label="Your department"
          optional
          hint="Shown on the Request board as “Someone in …”. Your name is never shown."
          error={errors.departmentId?.message}
          className="max-w-sm"
        >
          {({ id, describedBy, invalid }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...register('departmentId')}
            >
              <option value="">Not given</option>
              <StaleOption value={departmentId} known={options.departments.map((d) => d.id)} />
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {ANSWERS.map((a, i) => {
        const limits = LIMITS[a.name];
        return (
          <Field
            key={a.name}
            label={a.label}
            hint={a.hint}
            error={errors[a.name]?.message}
            aside={
              <span className="flex items-center gap-3">
                <PrivateToggle
                  checked={isPrivate(a.privateName)}
                  onChange={(on) => togglePrivate(a.privateName, on)}
                />
                <Counter value={answers[i]} min={limits.min} max={limits.max} />
              </span>
            }
          >
            {({ id, describedBy, invalid }) => (
              <TextArea
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={limits.max}
                placeholder={a.placeholder}
                rows={a.name === 'problem' ? 5 : 3}
                {...register(a.name)}
              />
            )}
          </Field>
        );
      })}

      <Controller
        control={control}
        name="functionId"
        render={({ field }) => (
          <FunctionPicker
            functions={options.functions}
            value={field.value}
            onChange={field.onChange}
            error={errors.functionId?.message}
            inputRef={field.ref}
          />
        )}
      />
      <FunctionSuggestion options={options} />

      <div className="flex flex-col gap-4">
        <Controller
          control={control}
          name="timingKind"
          render={({ field }) => (
            <RadioCards
              legend="When is this needed?"
              name="timingKind"
              options={TIMING_OPTIONS}
              value={field.value}
              onChange={field.onChange}
              error={errors.timingKind?.message}
              inputRef={field.ref}
              columns="sm:grid-cols-2 lg:grid-cols-4"
            />
          )}
        />

        {timingKind === 'quarter' && (
          <Field label="Target quarter" error={errors.targetCycleId?.message} className="max-w-sm">
            {({ id, describedBy, invalid }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...register('targetCycleId')}
              >
                <option value="">Choose a quarter</option>
                <StaleOption value={targetCycleId} known={options.cycles.map((c) => c.id)} />
                {options.cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} (planning cutoff {formatDate(c.cutoffDate)})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {timingKind === 'quarter' && options.cycles.length === 0 && (
          <FieldError>No quarters are open for planning. Choose another option or ask IS.</FieldError>
        )}
        {timingKind === 'date' && (
          <Field label="Target date" error={errors.targetDate?.message} className="max-w-56">
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                type="date"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...register('targetDate')}
              />
            )}
          </Field>
        )}
        {(timingKind === 'date' || timingKind === 'quarter') && (
          <Field
            label="Why this timing?"
            optional={timingKind === 'quarter'}
            hint="What happens on that date or in that quarter: a launch, a contract, a regulation."
            error={errors.timingReason?.message}
            aside={
              <Counter
                value={answers[3]}
                min={timingKind === 'date' ? LIMITS.timingReason.min : undefined}
                max={LIMITS.timingReason.max}
              />
            }
          >
            {({ id, describedBy, invalid }) => (
              <TextArea
                id={id}
                rows={2}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={LIMITS.timingReason.max}
                {...register('timingReason')}
              />
            )}
          </Field>
        )}
      </div>
    </div>
  );
}

function FunctionPicker({
  functions,
  value,
  onChange,
  error,
  inputRef,
}: {
  functions: FormOptions['functions'];
  value: string | null | undefined;
  onChange: (next: string | null) => void;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const cards = [
    ...functions.map((f) => ({
      key: f.id,
      id: f.id as string | null,
      label: f.label,
      definition: f.definition,
      examples: f.examples,
    })),
    {
      key: 'not-sure',
      id: null,
      label: NOT_SURE_LABEL,
      definition: 'Pick this if none fits or you can’t tell. An IS PM will choose the right Function.',
      examples: [] as string[],
    },
  ];
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={error ? 'function-error' : undefined}>
      <legend className="text-sm font-medium">Function</legend>
      <p className="-mt-0.5 text-xs text-muted">
        The part of the customer or business journey this improves.
      </p>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c, i) => {
          const checked = value !== undefined && value === c.id;
          return (
            <label
              key={c.key}
              className={cn(
                'relative flex cursor-pointer flex-col gap-1 rounded-lg border-2 px-3.5 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--link-blue)]',
                checked ? 'border-accent bg-selected' : 'border-line bg-surface hover:border-line-strong',
                c.id === null && 'border-dashed',
              )}
            >
              <input
                ref={i === 0 ? inputRef : undefined}
                type="radio"
                name="functionId"
                className="sr-only"
                checked={checked}
                onChange={() => onChange(c.id)}
              />
              {checked && (
                <span
                  aria-hidden
                  className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-accent text-white"
                >
                  <Check className="size-3" strokeWidth={3} />
                </span>
              )}
              <span className="pr-6 text-sm font-medium">{c.label}</span>
              {c.definition && <span className="line-clamp-3 text-xs text-muted">{c.definition}</span>}
              {c.examples.length > 0 && (
                <span className="text-xs">
                  <span className="text-muted">For example: </span>
                  {c.examples.join('; ')}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {error && <FieldError id="function-error">{error}</FieldError>}
    </fieldset>
  );
}
