/**
 * The body of a request as PMs see it (BUILD_SPEC "PM detail drawer"): four tabs and the sticky decision bar.
 * Shared by the drawer on the workbench and the full-page view (/triage/:ref). AI is off, so it opens on
 * Original answers.
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { Globe, Maximize2 } from 'lucide-react';
import { STATUS_LABELS } from '../../../lib/schema/request';
import type { TriageDetail } from '../../../lib/schema/triage';
import { useTriageDetail } from '@/hooks/useTriage';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { DecisionBar } from './DecisionBar';
import { cardTitle } from './boardGroups';
import { SummaryTab } from './tabs/SummaryTab';
import { OriginalTab } from './tabs/OriginalTab';
import { RelatedTab } from './tabs/RelatedTab';
import { ActivityTab } from './tabs/ActivityTab';

type Layout = 'drawer' | 'page';
type TabKey = 'summary' | 'original' | 'related' | 'activity';
const TABS: TabKey[] = ['summary', 'original', 'related', 'activity'];

export function RequestDetail({ refCode, layout }: { refCode: string; layout: Layout }) {
  const query = useTriageDetail(refCode);

  if (query.isPending) {
    return (
      <p className="px-5 py-6 text-sm text-muted" aria-live="polite">
        Loading {refCode}…
      </p>
    );
  }
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className={cn(layout === 'drawer' && 'px-5 py-4')}>
        {notFound ? (
          <StatePanel title="Request not found">
            There is no request {refCode}, or it is not one you can see. Check the reference and try again.
          </StatePanel>
        ) : (
          <StatePanel
            tone="error"
            title={`${refCode} couldn't load`}
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Retry
              </Button>
            }
          >
            {query.error.message}
          </StatePanel>
        )}
      </div>
    );
  }
  // Keyed so another request starts again on Original answers with empty forms.
  return <DetailBody key={refCode} detail={query.data} layout={layout} />;
}

function DetailBody({ detail, layout }: { detail: TriageDetail; layout: Layout }) {
  const base = useId();
  const [tab, setTab] = useState<TabKey>('original');
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  const relatedCount = detail.related.filter((r) => r.relation !== 'dismissed').length;

  const labels: Record<TabKey, string> = {
    summary: 'Summary',
    original: 'Original answers',
    related: `Related (${relatedCount})`,
    activity: 'Activity',
  };

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.indexOf(tab);
    let next: TabKey | null = null;
    if (e.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length]!;
    else if (e.key === 'ArrowLeft') next = TABS[(i - 1 + TABS.length) % TABS.length]!;
    else if (e.key === 'Home') next = TABS[0]!;
    else if (e.key === 'End') next = TABS[TABS.length - 1]!;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  return (
    // Drawer: this column scrolls and the decision bar (last child) sticks to its bottom.
    // Page: the app's main area scrolls; the bar sticks to the bottom of the window.
    <div
      className={cn(
        'flex flex-col',
        layout === 'drawer'
          ? 'min-h-0 flex-1 overflow-y-auto'
          : 'min-h-[calc(100vh-12rem)] rounded-lg border border-line bg-surface',
      )}
    >
      <div
        role="tablist"
        aria-label="Request details"
        onKeyDown={onKeyDown}
        className={cn(
          'sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-line bg-surface px-4',
          layout === 'page' && 'rounded-t-lg',
        )}
      >
        {TABS.map((key) => {
          const selected = tab === key;
          return (
            <button
              key={key}
              ref={(el) => {
                tabRefs.current[key] = el;
              }}
              id={`${base}-tab-${key}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel-${key}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(key)}
              className={cn(
                '-mb-px shrink-0 border-b-2 px-2.5 py-2.5 text-sm whitespace-nowrap',
                selected ? 'border-ink font-medium text-ink' : 'border-transparent text-muted hover:text-ink',
              )}
            >
              {labels[key]}
            </button>
          );
        })}
      </div>

      {TABS.map((key) => (
        <div
          key={key}
          id={`${base}-panel-${key}`}
          role="tabpanel"
          aria-labelledby={`${base}-tab-${key}`}
          tabIndex={0}
          hidden={tab !== key}
          className="flex-1 px-5 py-5 focus-visible:outline-offset-[-2px]"
        >
          {key === 'summary' && <SummaryTab detail={detail} />}
          {key === 'original' && <OriginalTab detail={detail} />}
          {key === 'related' && <RelatedTab detail={detail} />}
          {key === 'activity' && <ActivityTab detail={detail} />}
        </div>
      ))}

      <DecisionBar detail={detail} />
    </div>
  );
}

/** Reference, status and key flags, with a link to the full page (drawer only). */
export function RequestMeta({ detail, showOpenLink }: { detail: TriageDetail; showOpenLink?: boolean }) {
  const { card } = detail;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <ul className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Status and flags">
        <li className="text-muted tabular-nums">
          {card.refCode}
          {card.legacyId && <span> ({card.legacyId})</span>}
        </li>
        <li>
          <Badge className="text-ink">{STATUS_LABELS[card.status]}</Badge>
        </li>
        {card.showstopper && (
          <li>
            <Badge className="border-signal/60 text-signal">Showstopper: {card.showstopper}</Badge>
          </li>
        )}
        {card.source === 'legacy' && (
          <li>
            <Badge>Legacy</Badge>
          </li>
        )}
        {card.isPublished && (
          <li>
            <Badge className="gap-1">
              <Globe className="size-3" aria-hidden />
              Published
            </Badge>
          </li>
        )}
        {card.needsReview && (
          <li>
            <Badge className="border-gap/60 text-gap">Needs review</Badge>
          </li>
        )}
      </ul>
      {showOpenLink && (
        <Link
          to={`/triage/${card.refCode}`}
          className="ml-auto inline-flex items-center gap-1 text-sm underline underline-offset-4 hover:text-ink"
        >
          Open full page
          <Maximize2 className="size-3.5" aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** "Title" or "Untitled (IS-REQ-…)". */
export const detailTitle = (detail: TriageDetail) => cardTitle(detail.card);
