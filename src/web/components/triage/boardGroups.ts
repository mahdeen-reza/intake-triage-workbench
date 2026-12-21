/**
 * Workbench board helpers: URL parameters and column building. Pure functions, no React.
 * Columns keep the server order (newest first by default, showstoppers pinned) inside each column.
 */
import type { PmCard, RequestStatus } from '../../../lib/schema/request';
import {
  NOT_SURE_LABEL,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPES,
  STATUS_LABELS,
  TIMING_KINDS,
  TIMING_LABELS,
} from '../../../lib/schema/request';
import type { TriageGroup, TriageOptions } from '../../../lib/schema/triage';
import { CLOSED_STATUSES, OPEN_STATUSES, TRIAGE_GROUPS } from '../../../lib/schema/triage';

/** Parameters sent to the list API (everything except group and open). */
export const LIST_PARAM_KEYS = [
  'view',
  'queue',
  'q',
  'type',
  'timing',
  'functionId',
  'businessUnitId',
  'regionId',
  'status',
  'gap',
  'from',
  'to',
  'closed',
  'sort',
] as const;

/** Parameters "Clear filters" removes. View, queue, closed, sort, group and open stay. */
export const FILTER_PARAM_KEYS = [
  'q',
  'type',
  'timing',
  'functionId',
  'businessUnitId',
  'regionId',
  'status',
  'gap',
  'from',
  'to',
] as const;

export const GROUP_LABELS: Record<TriageGroup, string> = {
  status: 'Status',
  type: 'Type',
  timing: 'Timing',
  function: 'Function',
  business: 'Business',
  region: 'Region',
};

export const NONE_LABEL = 'None';

export function parseGroup(value: string | null): TriageGroup {
  return TRIAGE_GROUPS.includes(value as TriageGroup) ? (value as TriageGroup) : 'status';
}

/** The list API query string from the board URL. */
export function listSearch(params: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const key of LIST_PARAM_KEYS) {
    const value = params.get(key)?.trim();
    if (value) out.set(key, value);
  }
  return out.toString();
}

export function hasFilters(params: URLSearchParams): boolean {
  return FILTER_PARAM_KEYS.some((k) => Boolean(params.get(k)));
}

export const cardTitle = (card: Pick<PmCard, 'title' | 'refCode'>) =>
  card.title ?? `Untitled (${card.refCode})`;

export type BoardColumn = {
  id: string;
  label: string;
  /** Set when grouped by status: the column is a drop target for that status. */
  status: RequestStatus | null;
  cards: PmCard[];
};

function byKeys(cards: PmCard[], keysOf: (card: PmCard) => string[]): Map<string, PmCard[]> {
  const map = new Map<string, PmCard[]>();
  for (const card of cards) {
    for (const key of keysOf(card)) {
      const list = map.get(key);
      if (list) list.push(card);
      else map.set(key, [card]);
    }
  }
  return map;
}

/** Labels in picklist order first, then any others (retired items) alphabetically, then the trailing ones. */
function orderLabels(present: Iterable<string>, preferred: string[], last: string[]): string[] {
  const set = new Set(present);
  const ordered = preferred.filter((l) => set.has(l) && !last.includes(l));
  const rest = [...set]
    .filter((l) => !preferred.includes(l) && !last.includes(l))
    .sort((a, b) => a.localeCompare(b));
  return [...ordered, ...rest, ...last.filter((l) => set.has(l))];
}

function labelColumns(
  prefix: string,
  cards: PmCard[],
  keysOf: (card: PmCard) => string[],
  preferred: string[],
  last: string[],
): BoardColumn[] {
  const map = byKeys(cards, keysOf);
  return orderLabels(map.keys(), preferred, last).map((label) => ({
    id: `${prefix}:${label}`,
    label,
    status: null,
    cards: map.get(label) ?? [],
  }));
}

export function buildColumns(
  cards: PmCard[],
  group: TriageGroup,
  { showClosed, options }: { showClosed: boolean; options?: TriageOptions },
): BoardColumn[] {
  switch (group) {
    case 'status': {
      const map = byKeys(cards, (c) => [c.status]);
      const statuses: RequestStatus[] = [
        ...OPEN_STATUSES,
        ...CLOSED_STATUSES.filter((s) => showClosed || map.has(s)),
      ];
      return statuses.map((status) => ({
        id: status,
        label: STATUS_LABELS[status],
        status,
        cards: map.get(status) ?? [],
      }));
    }
    case 'type': {
      const map = byKeys(cards, (c) => [c.type]);
      return REQUEST_TYPES.filter((t) => map.has(t)).map((t) => ({
        id: `type:${t}`,
        label: REQUEST_TYPE_LABELS[t],
        status: null,
        cards: map.get(t) ?? [],
      }));
    }
    case 'timing': {
      const map = byKeys(cards, (c) => [c.timing.kind]);
      return TIMING_KINDS.filter((t) => map.has(t)).map((t) => ({
        id: `timing:${t}`,
        label: TIMING_LABELS[t],
        status: null,
        cards: map.get(t) ?? [],
      }));
    }
    case 'function':
      return labelColumns(
        'function',
        cards,
        (c) => [c.functionLabel || NOT_SURE_LABEL],
        (options?.functions ?? []).map((f) => f.label),
        [NOT_SURE_LABEL],
      );
    case 'business':
      return labelColumns(
        'business',
        cards,
        (c) => (c.businessUnits.length ? c.businessUnits : [NONE_LABEL]),
        (options?.businessUnits ?? []).map((b) => b.label),
        [NONE_LABEL],
      );
    case 'region':
      return labelColumns(
        'region',
        cards,
        (c) => (c.regions.length ? c.regions : [NONE_LABEL]),
        (options?.regions ?? []).map((r) => r.label),
        [NONE_LABEL],
      );
  }
}

/** "3 days in column" from the time the card entered its status. */
export function timeInColumn(statusSince: string, now = Date.now()): string {
  const since = new Date(statusSince).getTime();
  if (Number.isNaN(since)) return '';
  const days = Math.floor((now - since) / 86_400_000);
  if (days < 1) return 'Under a day in column';
  return `${days} ${days === 1 ? 'day' : 'days'} in column`;
}
