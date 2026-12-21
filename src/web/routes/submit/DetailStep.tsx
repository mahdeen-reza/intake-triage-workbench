import { useState } from 'react';
import { Controller, useFieldArray, useFormContext, useWatch } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import type { FormOptions, SubmitInput } from '../../../lib/schema/submit';
import { LIMITS } from '../../../lib/schema/submit';
import {
  ChipGroup,
  Counter,
  Field,
  Select,
  StaleOption,
  TextArea,
  TextInput,
} from '@/components/form/fields';
import { Button } from '@/components/ui/button';

type DetailText = 'currentState' | 'inScope' | 'outOfScope' | 'riskIfNotDone' | 'implRisks';
const TEXTS: Array<{ name: DetailText; label: string; hint: string }> = [
  { name: 'currentState', label: 'Current state', hint: 'How it works today, including workarounds.' },
  { name: 'inScope', label: 'In scope', hint: 'What this request should cover.' },
  { name: 'outOfScope', label: 'Out of scope', hint: 'What it should not cover.' },
  { name: 'riskIfNotDone', label: 'Risk if not done', hint: 'What happens if IS does not do this.' },
  {
    name: 'implRisks',
    label: 'Implementation risks',
    hint: 'Anything that could make this harder or risky to deliver.',
  },
];

const OTHER = '__other';

export function DetailStep({ options }: { options: FormOptions }) {
  const { register, control, formState, setValue, getValues } = useFormContext<SubmitInput>();
  const e = formState.errors.details;
  const teams = useFieldArray({ control, name: 'details.teams' });
  const metrics = useFieldArray({ control, name: 'details.metrics' });
  const impacts = useFieldArray({ control, name: 'details.impacts' });
  const [showstopper, justification] = useWatch({
    control,
    name: ['details.showstopperCategoryId', 'details.showstopperJustification'],
  });
  const tmoItemId = useWatch({ control, name: 'details.tmoItemId' });
  const [tmoOther, setTmoOther] = useState(() => Boolean(getValues('details.tmoOther')));

  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-2xl text-sm text-muted">
        Everything on this step is optional. Only IS PMs see it; it never appears on the Request board. Add
        what you know: it helps PMs size and plan the work.
      </p>

      <Section title="Context">
        {TEXTS.map((t) => (
          <Field key={t.name} label={t.label} hint={t.hint} optional error={e?.[t.name]?.message}>
            {({ id, describedBy, invalid }) => (
              <TextArea
                id={id}
                rows={2}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={LIMITS.detailText}
                {...register(`details.${t.name}`)}
              />
            )}
          </Field>
        ))}
      </Section>

      <Section title="Systems and initiatives">
        <Controller
          control={control}
          name="details.systemIds"
          render={({ field }) => (
            <ChipGroup
              legend="Systems impacted"
              optional
              options={options.systems}
              value={field.value ?? []}
              onChange={field.onChange}
              error={e?.systemIds?.message}
              inputRef={field.ref}
            />
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="TMO initiative" optional error={e?.tmoItemId?.message}>
            {({ id, describedBy, invalid }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={tmoOther ? OTHER : (tmoItemId ?? '')}
                onChange={(ev) => {
                  const v = ev.target.value;
                  setTmoOther(v === OTHER);
                  setValue('details.tmoItemId', v === OTHER ? '' : v, { shouldDirty: true });
                  if (v !== OTHER) setValue('details.tmoOther', '', { shouldDirty: true });
                }}
              >
                <option value="">None</option>
                {!tmoOther && <StaleOption value={tmoItemId} known={options.tmo.map((t) => t.id)} />}
                {options.tmo.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
                <option value={OTHER}>Other</option>
              </Select>
            )}
          </Field>
          {tmoOther && (
            <Field label="Which initiative?" error={e?.tmoOther?.message}>
              {({ id, describedBy, invalid }) => (
                <TextInput
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  {...register('details.tmoOther')}
                />
              )}
            </Field>
          )}
        </div>
      </Section>

      <Section title="People">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Director sponsor" hint="Their work email." optional error={e?.sponsorEmail?.message}>
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                type="email"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...register('details.sponsorEmail')}
              />
            )}
          </Field>
          <Field
            label="Workstream Lead"
            hint="Their work email."
            optional
            error={e?.workstreamLeadEmail?.message}
          >
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                type="email"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...register('details.workstreamLeadEmail')}
              />
            )}
          </Field>
        </div>

        <Rows
          title="Teams impacted"
          empty="No teams added."
          addLabel="Add a team"
          onAdd={() => teams.append({ team: '', role: '', informed: false })}
        >
          {teams.fields.map((row, i) => (
            <Row key={row.id} onRemove={() => teams.remove(i)} label={`team ${i + 1}`}>
              <Field label="Team" error={e?.teams?.[i]?.team?.message} className="flex-1">
                {({ id, describedBy, invalid }) => (
                  <TextInput
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    {...register(`details.teams.${i}.team`)}
                  />
                )}
              </Field>
              <Field label="Role" error={e?.teams?.[i]?.role?.message} className="sm:w-48">
                {({ id, describedBy, invalid }) => (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    {...register(`details.teams.${i}.role`)}
                  >
                    <option value="">Choose a role</option>
                    {options.teamRoles.map((r) => (
                      <option key={r.id} value={r.label}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <label className="flex items-center gap-2 pb-2 text-sm sm:self-end">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--ink)]"
                  {...register(`details.teams.${i}.informed`)}
                />
                Informed
              </label>
            </Row>
          ))}
        </Rows>
      </Section>

      <Section title="Impact and success">
        <Rows
          title="Quantified impact"
          empty="No impact added."
          addLabel="Add an impact"
          onAdd={() => impacts.append({ value: Number.NaN, unit: '', period: '', assumption: '' })}
        >
          {impacts.fields.map((row, i) => (
            <Row key={row.id} onRemove={() => impacts.remove(i)} label={`impact ${i + 1}`}>
              <Field label="Value" error={e?.impacts?.[i]?.value?.message} className="sm:w-28">
                {({ id, describedBy, invalid }) => (
                  <TextInput
                    id={id}
                    type="number"
                    step="any"
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    {...register(`details.impacts.${i}.value`, { valueAsNumber: true })}
                  />
                )}
              </Field>
              <Field label="Unit" error={e?.impacts?.[i]?.unit?.message} className="sm:w-40">
                {({ id, describedBy, invalid }) => (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    {...register(`details.impacts.${i}.unit`)}
                  >
                    <option value="">Choose a unit</option>
                    {options.impactUnits.map((u) => (
                      <option key={u.id} value={u.label}>
                        {u.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Period" optional className="sm:w-32">
                {({ id }) => (
                  <TextInput id={id} placeholder="per month" {...register(`details.impacts.${i}.period`)} />
                )}
              </Field>
              <Field label="Assumption" optional className="flex-1">
                {({ id }) => <TextInput id={id} {...register(`details.impacts.${i}.assumption`)} />}
              </Field>
            </Row>
          ))}
        </Rows>

        <Rows
          title="Success metrics"
          empty="No metrics added."
          addLabel="Add a metric"
          onAdd={() => metrics.append({ metric: '', baseline: '', target: '', targetDate: '' })}
        >
          {metrics.fields.map((row, i) => (
            <Row key={row.id} onRemove={() => metrics.remove(i)} label={`metric ${i + 1}`}>
              <Field label="Metric" error={e?.metrics?.[i]?.metric?.message} className="flex-1">
                {({ id, describedBy, invalid }) => (
                  <TextInput
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    {...register(`details.metrics.${i}.metric`)}
                  />
                )}
              </Field>
              <Field label="Baseline" optional className="sm:w-28">
                {({ id }) => <TextInput id={id} {...register(`details.metrics.${i}.baseline`)} />}
              </Field>
              <Field label="Target" optional className="sm:w-28">
                {({ id }) => <TextInput id={id} {...register(`details.metrics.${i}.target`)} />}
              </Field>
              <Field label="By" optional error={e?.metrics?.[i]?.targetDate?.message} className="sm:w-40">
                {({ id }) => (
                  <TextInput id={id} type="date" {...register(`details.metrics.${i}.targetDate`)} />
                )}
              </Field>
            </Row>
          ))}
        </Rows>
      </Section>

      <Section title="Showstopper">
        <p className="-mt-2 max-w-2xl text-sm text-muted">
          Only for outages, major bugs, or security, legal and compliance issues that can’t wait for quarterly
          planning.
        </p>
        <Field
          label="Showstopper category"
          optional
          error={e?.showstopperCategoryId?.message}
          className="max-w-sm"
        >
          {({ id, describedBy, invalid }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...register('details.showstopperCategoryId')}
            >
              <option value="">Not a showstopper</option>
              <StaleOption value={showstopper} known={options.showstopperCategories.map((c) => c.id)} />
              {options.showstopperCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {showstopper && (
          <Field
            label="Why can’t this wait?"
            error={e?.showstopperJustification?.message}
            aside={
              <Counter
                value={justification}
                min={LIMITS.showstopperJustification.min}
                max={LIMITS.showstopperJustification.max}
              />
            }
          >
            {({ id, describedBy, invalid }) => (
              <TextArea
                id={id}
                rows={3}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                maxLength={LIMITS.showstopperJustification.max}
                {...register('details.showstopperJustification')}
              />
            )}
          </Field>
        )}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Rows({
  title,
  empty,
  addLabel,
  onAdd,
  children,
}: {
  title: string;
  empty: string;
  addLabel: string;
  onAdd: () => void;
  children: React.ReactNode[];
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">
        {title} <span className="font-normal text-muted">(optional)</span>
      </legend>
      {children.length === 0 ? <p className="text-sm text-muted">{empty}</p> : children}
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={onAdd}>
          <Plus aria-hidden /> {addLabel}
        </Button>
      </div>
    </fieldset>
  );
}

function Row({
  children,
  onRemove,
  label,
}: {
  children: React.ReactNode;
  onRemove: () => void;
  label: string;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-3 sm:flex-row sm:items-start">
      {children}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="self-end sm:mt-6 sm:self-start"
        aria-label={`Remove ${label}`}
        onClick={onRemove}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}
