/**
 * Original answers tab: every answer exactly as the requester submitted it (request_original). PM edits are
 * shown beside the answer they changed; the original text is never replaced. Legacy imports and demo rows have
 * no snapshot, so their current answers are shown instead, plus the full spreadsheet row for legacy requests.
 */
import { useId, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import {
  NOT_SURE_LABEL,
  REQUEST_TYPE_LABELS,
  TIMING_LABELS,
  UNKNOWN_LABEL,
  type RequestType,
  type TimingKind,
} from '../../../../lib/schema/request';
import type { FieldEdit, TriageAnswers, TriageDetail } from '../../../../lib/schema/triage';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';

/** One answer, already turned into readable text. null / empty = not answered. */
type Value = string | string[] | null;

type Answers = {
  title: Value;
  type: string | null;
  isNew: boolean;
  existingWork: Value;
  existingWorkUnknown: boolean;
  department: Value;
  businessUnits: Value;
  regions: Value;
  function: Value;
  problem: Value;
  desiredOutcome: Value;
  expectedBenefit: Value;
  privateFields: string[];
  timing: Value;
  timingUnknown: boolean;
  /** undefined = the timing has no reason to give (no deadline, unknown). */
  timingReason: Value | undefined;
  details: Array<{ label: string; value: Value; signal?: boolean }> | null;
};

export function OriginalTab({ detail }: { detail: TriageDetail }) {
  const { original, legacy, edits } = detail;
  const isLegacy = detail.card.source === 'legacy';
  const answers = original ? fromSnapshot(original.answers) : fromCurrent(detail.answers);
  // Legacy timing is free text from the sheet; show it as written.
  if (!original && isLegacy && detail.card.timingRaw) answers.timing = detail.card.timingRaw;
  const hasPrivate = answers.privateFields.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {original ? (
        <p className="text-sm text-muted">
          Exactly as submitted{original.submittedAt ? ` on ${formatDate(original.submittedAt)}` : ''}. PM
          changes are shown beside the answer they changed; the original is kept.
        </p>
      ) : (
        <p className="text-sm text-muted">
          {isLegacy
            ? 'Imported from the legacy sheet, so there is no copy of the original answers. These are the current answers.'
            : 'There is no copy of the original answers for this request. These are the current answers.'}
        </p>
      )}

      {hasPrivate && (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <Lock className="size-3.5 shrink-0" aria-hidden />
          Answers marked Private are seen only by the requester and IS PMs, never on the Request board.
        </p>
      )}

      <AnswerSection title="Request">
        <Row label="Title" value={answers.title} edits={edits.title} />
        <Row label="Request type" value={answers.type} />
        {!answers.isNew && (
          <Row
            label="Existing work"
            value={answers.existingWorkUnknown ? UNKNOWN_LABEL : answers.existingWork}
            gap={answers.existingWorkUnknown}
          />
        )}
        <Row label="Business" value={answers.businessUnits} edits={edits.business_units} />
        <Row label="Region" value={answers.regions} edits={edits.regions} />
        <Row label="Department" value={answers.department} />
        <Row
          label="Problem"
          value={answers.problem}
          isPrivate={answers.privateFields.includes('problem')}
          long
        />
        <Row
          label="Desired outcome"
          value={answers.desiredOutcome}
          isPrivate={answers.privateFields.includes('desired_outcome')}
          long
        />
        <Row
          label="Expected benefit"
          value={answers.expectedBenefit}
          isPrivate={answers.privateFields.includes('expected_benefit')}
          long
        />
        <Row
          label="Function"
          value={answers.function}
          gap={answers.function === NOT_SURE_LABEL}
          edits={edits.function}
        />
        <Row label="Timing" value={answers.timing} gap={answers.timingUnknown} />
        {answers.timingReason !== undefined && (
          <Row label="Why this timing" value={answers.timingReason} long />
        )}
      </AnswerSection>

      <AnswerSection title="More detail">
        {answers.details ? (
          answers.details.map((d) => (
            <Row key={d.label} label={d.label} value={d.value} signal={d.signal} long />
          ))
        ) : (
          <p className="py-2.5 text-sm text-muted">Not answered.</p>
        )}
      </AnswerSection>

      {isLegacy && legacy && <LegacyRow legacyId={legacy.legacyId} payload={legacy.payload} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Rendering
// ------------------------------------------------------------------------------------------------

function AnswerSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      <dl className="mt-1 flex flex-col divide-y divide-line">{children}</dl>
    </section>
  );
}

const isEmpty = (v: Value) => v === null || (Array.isArray(v) ? v.length === 0 : v.trim() === '');
const asText = (v: Value) => (Array.isArray(v) ? v.join(', ') : (v ?? ''));

function Row({
  label,
  value,
  isPrivate,
  edits,
  gap,
  signal,
  long,
}: {
  label: string;
  value: Value;
  isPrivate?: boolean;
  edits?: FieldEdit[];
  /** Highlight amber (Not sure / Unknown). */
  gap?: boolean;
  /** Showstopper: signal red. */
  signal?: boolean;
  /** Free text: keep the requester's line breaks. */
  long?: boolean;
}) {
  const empty = isEmpty(value);
  return (
    <div className="grid gap-1 py-2.5 text-sm sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="flex flex-col items-start gap-1 text-muted">
        {label}
        {isPrivate && (
          <Badge className="gap-1 text-ink" title="Not shown on the Request board">
            <Lock className="size-3" aria-hidden />
            Private
          </Badge>
        )}
      </dt>
      <dd className="min-w-0">
        {empty ? (
          <span className="text-muted">Not answered</span>
        ) : Array.isArray(value) && value.length > 1 && long ? (
          <ul className="flex flex-col gap-1">
            {value.map((v, i) => (
              <li key={i} className="break-words whitespace-pre-wrap">
                {v}
              </li>
            ))}
          </ul>
        ) : (
          <p
            className={cn(
              'break-words',
              long && 'whitespace-pre-wrap',
              gap && 'font-medium text-gap',
              signal && 'font-medium text-signal',
            )}
          >
            {asText(value)}
          </p>
        )}
        {edits && edits.length > 0 && (
          <ul
            className="mt-2 flex flex-col gap-1 border-l-2 border-line pl-3"
            aria-label={`PM changes to ${label}`}
          >
            {edits.map((e, i) => (
              <li key={i} className="text-xs">
                <span className="text-muted">
                  Changed by {e.actor ?? 'a PM'} on {formatDate(e.at)}:
                </span>{' '}
                <span className="break-words">
                  {e.from ?? 'None'} <span aria-hidden>→</span>
                  <span className="sr-only">to</span> {e.to ?? 'None'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  );
}

function LegacyRow({ legacyId, payload }: { legacyId: string | null; payload: unknown }) {
  const entries =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? Object.entries(payload as Record<string, unknown>)
      : null;
  return (
    <details className="rounded-md border border-line px-4 py-2.5 text-sm">
      <summary className="cursor-pointer font-medium">
        Legacy spreadsheet row{legacyId ? ` (${legacyId})` : ''}
      </summary>
      {entries ? (
        <dl className="mt-2 flex flex-col divide-y divide-line">
          {entries.map(([key, value]) => {
            const text = legacyText(value);
            return (
              <div key={key} className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr] sm:gap-4">
                <dt className="break-words text-muted">{key}</dt>
                <dd className="min-w-0 break-words whitespace-pre-wrap">
                  {text ?? <span className="text-muted">Empty</span>}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="mt-2 text-muted">
          {payload === null || payload === undefined ? 'The row was not kept.' : legacyText(payload)}
        </p>
      )}
    </details>
  );
}

function legacyText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() ? value : null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value, null, 2);
}

// ------------------------------------------------------------------------------------------------
// Normalising the two sources (snake_case snapshot, camelCase current answers)
// ------------------------------------------------------------------------------------------------

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const objs = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.map(obj).filter((x): x is Record<string, unknown> => x !== null) : [];

function typeLabel(type: string | null): string | null {
  if (!type) return null;
  return REQUEST_TYPE_LABELS[type as RequestType] ?? type;
}

function timingLabel(kind: string | null, quarter: string | null, date: string | null): string | null {
  if (!kind) return null;
  if (kind === 'quarter') return quarter ?? TIMING_LABELS.quarter;
  if (kind === 'date') return date ? `By ${formatDate(date)}` : TIMING_LABELS.date;
  return TIMING_LABELS[kind as TimingKind] ?? kind;
}

type Team = { team: string; role: string; informed: boolean };
type Metric = { metric: string; baseline: string | null; target: string | null; targetDate: string | null };
type Impact = { value: number | null; unit: string; period: string | null; assumption: string | null };

const teamText = (t: Team) =>
  `${t.team} (${t.role || 'no role'}${t.informed ? ', informed' : ', not informed'})`;
const metricText = (m: Metric) =>
  [
    m.metric,
    m.baseline && `from ${m.baseline}`,
    m.target && `to ${m.target}`,
    m.targetDate && `by ${formatDate(m.targetDate)}`,
  ]
    .filter(Boolean)
    .join(' ');
const impactText = (m: Impact) =>
  [m.value ?? UNKNOWN_LABEL, m.unit, m.period, m.assumption ? `(${m.assumption})` : null]
    .filter((x) => x !== null && x !== '')
    .join(' ');

function detailRows(d: {
  currentState: string | null;
  inScope: string | null;
  outOfScope: string | null;
  riskIfNotDone: string | null;
  implRisks: string | null;
  systems: string[];
  tmo: string | null;
  tmoOther: string | null;
  sponsorEmail: string | null;
  workstreamLeadEmail: string | null;
  showstopper: string | null;
  showstopperJustification: string | null;
  teams: Team[];
  metrics: Metric[];
  impacts: Impact[];
}): NonNullable<Answers['details']> {
  return [
    { label: 'Current state', value: d.currentState },
    { label: 'In scope', value: d.inScope },
    { label: 'Out of scope', value: d.outOfScope },
    { label: 'Risk if not done', value: d.riskIfNotDone },
    { label: 'Implementation risks', value: d.implRisks },
    { label: 'Systems impacted', value: d.systems },
    { label: 'TMO initiative', value: d.tmo ?? d.tmoOther },
    { label: 'Director sponsor', value: d.sponsorEmail },
    { label: 'Workstream Lead', value: d.workstreamLeadEmail },
    { label: 'Teams impacted', value: d.teams.map(teamText) },
    { label: 'Quantified impact', value: d.impacts.map(impactText) },
    { label: 'Success metrics', value: d.metrics.map(metricText) },
    { label: 'Showstopper category', value: d.showstopper, signal: Boolean(d.showstopper) },
    { label: 'Why it can’t wait', value: d.showstopperJustification },
  ];
}

/** The immutable snapshot written at submit (src/server/submit/service.ts snapshot()). */
function fromSnapshot(a: Record<string, unknown>): Answers {
  const type = str(a.type);
  const timingKind = str(a.timing_kind);
  const d = obj(a.details);
  return {
    title: str(a.title),
    type: typeLabel(type),
    isNew: type === 'new',
    existingWork: str(a.existing_work_ref),
    existingWorkUnknown: a.existing_work_unknown === true,
    department: str(a.department),
    businessUnits: strs(a.business_units),
    regions: strs(a.regions),
    function: str(a.function) ?? NOT_SURE_LABEL,
    problem: str(a.problem),
    desiredOutcome: str(a.desired_outcome),
    expectedBenefit: str(a.expected_benefit),
    privateFields: strs(a.private_fields),
    timing: timingLabel(timingKind, str(a.target_cycle), str(a.target_date)),
    timingUnknown: timingKind === 'unknown',
    timingReason: timingKind === 'quarter' || timingKind === 'date' ? str(a.timing_reason) : undefined,
    details: d
      ? detailRows({
          currentState: str(d.current_state),
          inScope: str(d.in_scope),
          outOfScope: str(d.out_of_scope),
          riskIfNotDone: str(d.risk_if_not_done),
          implRisks: str(d.impl_risks),
          systems: strs(d.systems),
          tmo: str(d.tmo),
          tmoOther: str(d.tmo_other),
          sponsorEmail: str(d.sponsor_email),
          workstreamLeadEmail: str(d.workstream_lead_email),
          showstopper: str(d.showstopper_category),
          showstopperJustification: str(d.showstopper_justification),
          teams: objs(d.teams).map((t) => ({
            team: str(t.team) ?? '',
            role: str(t.role) ?? '',
            informed: t.informed === true,
          })),
          metrics: objs(d.metrics).map((m) => ({
            metric: str(m.metric) ?? '',
            baseline: str(m.baseline),
            target: str(m.target),
            targetDate: str(m.target_date),
          })),
          impacts: objs(d.impacts).map((m) => ({
            value: typeof m.value === 'number' ? m.value : null,
            unit: str(m.unit) ?? '',
            period: str(m.period),
            assumption: str(m.assumption),
          })),
        })
      : null,
  };
}

/** No snapshot (legacy import, demo data): the request's current answers. */
function fromCurrent(a: TriageAnswers): Answers {
  return {
    title: a.title,
    type: typeLabel(a.type),
    isNew: a.type === 'new',
    existingWork: a.existingWorkRef,
    existingWorkUnknown: a.existingWorkUnknown,
    department: a.department,
    businessUnits: a.businessUnits,
    regions: a.regions,
    function: a.submittedFunction || NOT_SURE_LABEL,
    problem: a.problem,
    desiredOutcome: a.desiredOutcome,
    expectedBenefit: a.expectedBenefit,
    privateFields: a.privateFields,
    timing: timingLabel(a.timing.kind, a.timing.quarter, a.timing.date),
    timingUnknown: a.timing.kind === 'unknown',
    timingReason:
      a.timing.kind === 'quarter' || a.timing.kind === 'date' || a.timingReason ? a.timingReason : undefined,
    details: a.details ? detailRows(a.details) : null,
  };
}
