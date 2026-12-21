import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { Me } from '../../../lib/schema/auth';
import { can } from '@/hooks/useMe';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { NAV_GROUPS, NAV_ITEMS } from './nav';
import { ThemeToggle } from './ThemeToggle';
import { DevUserSwitcher } from './DevUserSwitcher';
import { CutoffBanner } from './CutoffBanner';

const ROLE_LABEL = { employee: 'Employee', pm: 'IS PM', admin: 'IS Admin' } as const;

const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function AppShell({ me }: { me: Me }) {
  // Same query as the My requests page, so opening it costs nothing extra. Counts questions waiting for an answer.
  const mine = useQuery({
    queryKey: ['my-requests'],
    queryFn: () => api<{ requests: Array<{ status: string }> }>('/api/requests/mine'),
    enabled: can(me, 'request.view_own'),
    refetchOnWindowFocus: true,
  });
  const waiting = mine.data?.requests.filter((r) => r.status === 'needs_info').length ?? 0;
  // New requests nobody has picked up yet. Key under ['triage'] so every PM action refreshes it.
  const awaiting = useQuery({
    queryKey: ['triage', 'badge'],
    queryFn: () => api<{ awaitingReview: number }>('/api/triage/badge'),
    enabled: can(me, 'triage.view'),
    refetchOnWindowFocus: true,
  });
  const awaitingReview = awaiting.data?.awaitingReview ?? 0;
  const displayName = me.name ?? me.email;
  // The New request button sits in the top bar on the pages people start from (not on the form itself).
  const { pathname } = useLocation();
  const showNewRequest = can(me, 'request.submit') && (pathname === '/' || pathname === '/requests/mine');
  return (
    <div className="flex h-full">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-line bg-surface text-ink">
        <div className="flex h-20 items-center gap-3 px-5">
          <img src="/favicon.svg" alt="" aria-hidden className="size-6" />
          <span className="text-[14px] font-semibold text-ink">Intake Triage</span>
        </div>
        <nav aria-label="Main" className="flex flex-col gap-5 px-2.5">
          {NAV_GROUPS.map((group) => {
            const items = NAV_ITEMS.filter((item) => item.group === group.id && can(me, item.action));
            if (items.length === 0) return null;
            const headingId = `nav-group-${group.id}`;
            return (
              <div key={group.id}>
                <h2 id={headingId} className="px-3 pb-2 text-xs font-medium text-muted">
                  {group.label}
                </h2>
                <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
                  {items.map(({ to, label, icon: Icon }) => (
                    <li key={to}>
                      <NavLink
                        to={to}
                        end={to === '/'}
                        className={({ isActive }) =>
                          cn(
                            'flex min-h-10 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-text-2 transition-colors hover:bg-bg',
                            isActive && 'bg-accent-tint text-accent-strong hover:bg-accent-tint',
                          )
                        }
                      >
                        <Icon className="size-[18px]" aria-hidden />
                        {label}
                        {to === '/requests/mine' && waiting > 0 && (
                          <span className="ml-auto rounded-full bg-accent px-1.5 text-xs font-semibold text-white">
                            {waiting}
                            <span className="sr-only"> waiting for your answer</span>
                          </span>
                        )}
                        {to === '/triage' && awaitingReview > 0 && (
                          <span className="ml-auto rounded-full bg-accent px-1.5 text-xs font-semibold text-white">
                            {awaitingReview}
                            <span className="sr-only"> new requests to review</span>
                          </span>
                        )}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="mt-auto flex items-center gap-3 border-t border-line px-5 py-4">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-full bg-navy text-xs font-semibold text-white dark:text-[#1c1917]"
          >
            {initials(displayName)}
          </span>
          <span className="min-w-0 text-[13px] leading-tight">
            <span className="block truncate font-semibold">{displayName}</span>
            <span className="block text-muted">{ROLE_LABEL[me.role]}</span>
          </span>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-end gap-4 border-b border-line bg-surface px-8">
          <CutoffBanner />
          <DevUserSwitcher me={me} />
          {showNewRequest && (
            <Button asChild>
              <Link to="/submit">New request</Link>
            </Button>
          )}
          <ThemeToggle />
        </header>
        {/* relative: visually hidden (sr-only) text is absolutely positioned and must stay inside this scroll area. */}
        <main id="main" className="relative min-h-0 flex-1 overflow-auto px-8 py-7">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
