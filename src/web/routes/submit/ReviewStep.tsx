import type { ReactNode } from 'react';
import { useFormContext } from 'react-hook-form';
import { Lock } from 'lucide-react';
import type { FormOptions, SubmitInput } from '../../../lib/schema/submit';
import type { PrivateFieldName } from '../../../lib/schema/request';
import {
  NOT_SURE_LABEL,
  REQUEST_TYPE_LABELS,
  TIMING_LABELS,
  UNKNOWN_LABEL,
} from '../../../lib/schema/request';
import { Button } from '@/components/ui/button';
import { FunctionSuggestion } from './FunctionSuggestion';
import { formatDate } from '@/lib/format';

/** Step 3: everything as it will be submitted, with private answers marked. */
export function ReviewStep({ options, onEdit }: { options: FormOptions; onEdit: (step: 1 | 2) => void }) {
  // watch() so the page follows a Function picked from the AI suggestion below.
  const v = useFormContext<SubmitInput>().watch();
  const d = v.details ?? {};
  const label = (list: Array<{ id: string; label: string }>, id: string | null | undefined) =>
    list.find((o) => o.id === id)?.label ?? null;
  const labels = (list: Array<{ id: string; label: string }>, ids: string[] | undefined) =>
    (ids ?? [])
      .map((id) => label(list, id))
      .filter(Boolean)
      .join(', ');
  const isPrivate = (f: PrivateFieldName) => (v.privateFields ?? []).includes(f);

  const timing =
    v.timingKind === 'quarter'
      ? `${label(options.cycles, v.targetCycleId) ?? 'Quarter not chosen'}`
      : v.timingKind === 'date'
        ? `By ${formatDate(v.targetDate)}`
        : v.timingKind
          ? TIMING_LABELS[v.timingKind]
          : '';

  const detailRows: Array<[string, ReactNode]> = [
    ['Current state', d.currentState],
    ['In scope', d.inScope],
    ['Out of scope', d.outOfScope],
    ['Risk if not done', d.riskIfNotDone],
    ['Implementation risks', d.implRisks],
    ['Systems impacted', labels(options.systems, d.systemIds)],
    ['TMO initiative', label(options.tmo, d.tmoItemId) ?? d.tmoOther],
    ['Director sponsor', d.sponsorEmail],
    ['Workstream Lead', d.workstreamLeadEmail],
    [
      'Teams impacted',
      (d.teams ?? []).map((t) => `${t.team} (${t.role}${t.informed ? ', informed' : ''})`).join('; '),
    ],
    [
      'Quantified impact',
      (d.impacts ?? [])
        .map((m) =>
          [m.value, m.unit, m.period, m.assumption ? `(${m.assumption})` : '']
            .filter((x) => x !== '' && x !== null && x !== undefined)
            .join(' '),
        )
        .join('; '),
    ],
    [
      'Success metrics',
      (d.metrics ?? [])
        .map((m) =>
          [
            m.metric,
            m.baseline && `from ${m.baseline}`,
            m.target && `to ${m.target}`,
            m.targetDate && `by ${formatDate(m.targetDate)}`,
          ]
            .filter(Boolean)
            .join(' '),
        )
        .join('; '),
    ],
    [
      'Showstopper',
      d.showstopperCategoryId
        ? `${label(options.showstopperCategories, d.showstopperCategoryId)}: ${d.showstopperJustification ?? ''}`
        : null,
    ],
  ];
  const filledDetail = detailRows.filter(([, value]) => typeof value === 'string' && value.trim() !== '');

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-2xl text-sm text-muted">
        Check your answers. After you submit, IS PMs see the request straight away and your answers are kept
        exactly as written. Answers marked private are shown only to you and IS PMs.
      </p>

      <FunctionSuggestion options={options} />

      <ReviewSection title="Request" onEdit={() => onEdit(1)}>
        <Row label="Title">{v.title}</Row>
        <Row label="Request type">{v.type ? REQUEST_TYPE_LABELS[v.type] : ''}</Row>
        {v.type && v.type !== 'new' && (
          <Row label="Existing work">{v.existingWorkUnknown ? UNKNOWN_LABEL : v.existingWorkRef}</Row>
        )}
        <Row label="Business">{labels(options.businessUnits, v.businessUnitIds)}</Row>
        <Row label="Region">{labels(options.regions, v.regionIds)}</Row>
        {(options.departments.length > 0 || v.departmentId) && (
          <Row label="Your department">{label(options.departments, v.departmentId)}</Row>
        )}
        <Row label="Problem" isPrivate={isPrivate('problem')}>
          {v.problem}
        </Row>
        <Row label="Desired outcome" isPrivate={isPrivate('desired_outcome')}>
          {v.desiredOutcome}
        </Row>
        <Row label="Expected benefit" isPrivate={isPrivate('expected_benefit')}>
          {v.expectedBenefit}
        </Row>
        <Row label="Function">
          {v.functionId === null ? NOT_SURE_LABEL : label(options.functions, v.functionId)}
        </Row>
        <Row label="Timing">{timing}</Row>
        {v.timingReason?.trim() && (v.timingKind === 'quarter' || v.timingKind === 'date') && (
          <Row label="Why this timing">{v.timingReason}</Row>
        )}
      </ReviewSection>

      <ReviewSection title="More detail (IS PMs only)" onEdit={() => onEdit(2)}>
        {filledDetail.length === 0 ? (
          <p className="text-sm text-muted">No optional detail added.</p>
        ) : (
          filledDetail.map(([k, value]) => (
            <Row key={k} label={k}>
              {value}
            </Row>
          ))
        )}
      </ReviewSection>
    </div>
  );
}

function ReviewSection({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
          Edit
        </Button>
      </div>
      <dl className="mt-2 flex flex-col divide-y divide-line">{children}</dl>
    </section>
  );
}

function Row({ label, children, isPrivate }: { label: string; children: ReactNode; isPrivate?: boolean }) {
  return (
    <div className="grid gap-1 py-2.5 text-sm sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-muted">
        {label}
        {isPrivate && (
          <span className="mt-0.5 flex items-center gap-1 text-xs text-ink">
            <Lock className="size-3" aria-hidden /> Private
          </span>
        )}
      </dt>
      <dd className="whitespace-pre-wrap break-words">
        {children || <span className="text-muted">Not given</span>}
      </dd>
    </div>
  );
}
