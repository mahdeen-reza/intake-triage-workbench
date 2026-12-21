/**
 * Admin › Users and PM access (BUILD_SPEC "Admin console pages"): search people, grant or remove PM and Admin access,
 * deactivate, and give someone a role before they first sign in. The server enforces every rule; this page only
 * explains them.
 */
import { useEffect, useId, useState } from 'react';
import { Search } from 'lucide-react';
import { ROLES, type Role } from '../../../lib/schema/auth';
import type { AdminUser } from '../../../lib/schema/admin';
import { AdminPage, ConfirmDialog, ErrorLine } from '@/components/admin/AdminPage';
import { announce } from '@/components/triage/decisions/announce';
import { inputClass, Select } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAdminUsers, useCreateUser, useUpdateUser } from '@/hooks/useAdmin';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const ROLE_LABELS: Record<Role, string> = { employee: 'Employee', pm: 'PM', admin: 'Admin' };
const SEARCH_DEBOUNCE_MS = 300;

type Pending =
  { kind: 'role'; user: AdminUser; role: Role } | { kind: 'active'; user: AdminUser; isActive: boolean };

export function UsersPage() {
  const searchId = useId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Pending | null>(null);
  const update = useUpdateUser();

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const search = new URLSearchParams(
    Object.entries({ q, role, status, page: page > 1 ? String(page) : '' }).filter(([, v]) => v),
  ).toString();
  const { data, isPending, isError, refetch, isFetching } = useAdminUsers(search);
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  function apply(change: Pending) {
    const body = change.kind === 'role' ? { role: change.role } : { isActive: change.isActive };
    update.mutate(
      { id: change.user.id, body },
      {
        onSuccess: () => {
          setPending(null);
          announce(
            change.kind === 'role'
              ? `${change.user.email} is now ${ROLE_LABELS[change.role]}.`
              : `${change.user.email} is ${change.isActive ? 'active again' : 'deactivated'}.`,
          );
        },
      },
    );
  }

  // Granting or removing Admin, and deactivating, are confirmed; PM and Employee changes apply straight away.
  function chooseRole(user: AdminUser, next: Role) {
    if (next === user.role) return;
    update.reset();
    const change: Pending = { kind: 'role', user, role: next };
    if (next === 'admin' || user.role === 'admin') setPending(change);
    else apply(change);
  }

  return (
    <AdminPage
      title="Users and PM access"
      intro="Everyone who signs in starts as an Employee. Give people PM or Admin access here. Changes apply on their next request and are recorded in the audit log."
    >
      <AddPerson />

      <div role="search" aria-label="Find people" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={searchId}>Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted" aria-hidden />
            <input
              id={searchId}
              type="search"
              value={text}
              maxLength={120}
              onChange={(e) => setText(e.target.value)}
              placeholder="Name or email"
              className={cn(inputClass, 'h-8 w-64 py-1 pl-8')}
            />
          </div>
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Access
          <Select
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
            className="h-8 w-40 py-1 text-ink"
          >
            <option value="">All</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          State
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-8 w-40 py-1 text-ink"
          >
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="inactive">Deactivated</option>
          </Select>
        </label>
        <p className="pb-1.5 text-sm text-muted tabular-nums" aria-live="polite">
          {data && `${data.total} ${data.total === 1 ? 'person' : 'people'}`}
        </p>
      </div>

      {update.error && !pending && <ErrorLine error={update.error} />}

      {isPending && <p className="text-sm text-muted">Loading people…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The list did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && data.users.length === 0 && (
        <StatePanel title="Nobody matches">Try a different search, or clear the filters.</StatePanel>
      )}
      {data && data.users.length > 0 && (
        <div className={cn('overflow-x-auto rounded-lg border border-line', isFetching && 'opacity-70')}>
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
            <caption className="sr-only">People and their access</caption>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-4 py-2 font-medium">
                  Person
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Access
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  State
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Last seen
                </th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  busy={update.isPending}
                  onRole={(next) => chooseRole(u, next)}
                  onActive={(isActive) => {
                    update.reset();
                    setPending({ kind: 'active', user: u, isActive });
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && lastPage > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-muted tabular-nums">
            Page {data.page} of {lastPage}
          </span>
          <Button variant="secondary" size="sm" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={confirmTitle(pending)}
        confirmLabel={pending?.kind === 'active' && !pending.isActive ? 'Deactivate' : 'Confirm'}
        busy={update.isPending}
        error={update.error}
        onConfirm={() => pending && apply(pending)}
      >
        {pending && <ConfirmText pending={pending} />}
      </ConfirmDialog>
    </AdminPage>
  );
}

function confirmTitle(p: Pending | null): string {
  if (!p) return '';
  if (p.kind === 'active') return p.isActive ? `Reactivate ${p.user.email}` : `Deactivate ${p.user.email}`;
  return p.role === 'admin'
    ? `Make ${p.user.email} an Admin`
    : `Change ${p.user.email} to ${ROLE_LABELS[p.role]}`;
}

function ConfirmText({ pending }: { pending: Pending }) {
  if (pending.kind === 'active') {
    return pending.isActive ? (
      <p>They can sign in again with the access they had.</p>
    ) : (
      <p>
        They are signed out of everything and cannot sign in until you reactivate them. Their requests and
        votes stay.
      </p>
    );
  }
  if (pending.role === 'admin') {
    return (
      <p>
        Admins manage access, picklists, planning cycles and AI settings, and see every request, private
        answers included. Only do this for someone who needs it.
      </p>
    );
  }
  return (
    <p>
      They lose Admin access and become {ROLE_LABELS[pending.role]}. If they are named in an environment list,
      this change stays: they are not made an Admin again at their next sign-in.
    </p>
  );
}

function UserRow({
  user: u,
  busy,
  onRole,
  onActive,
}: {
  user: AdminUser;
  busy: boolean;
  onRole: (role: Role) => void;
  onActive: (isActive: boolean) => void;
}) {
  const selectId = useId();
  return (
    <tr className="border-b border-line/60 last:border-b-0">
      <th scope="row" className="px-4 py-2.5 font-normal">
        <p className="font-medium">{u.name ?? u.email}</p>
        {u.name && <p className="text-muted">{u.email}</p>}
        <div className="mt-1 flex flex-wrap gap-1">
          {u.isYou && <Badge>You</Badge>}
          {u.neverSignedIn && <Badge>Not signed in yet</Badge>}
          {u.listedInEnv && (
            <Badge title="Named in BOOTSTRAP_ADMINS or EXTRA_ADMINS">In an environment list</Badge>
          )}
        </div>
      </th>
      <td className="px-3 py-2.5">
        <label htmlFor={selectId} className="sr-only">
          Access for {u.email}
        </label>
        <Select
          id={selectId}
          value={u.role}
          disabled={busy || u.isYou}
          onChange={(e) => onRole(e.target.value as Role)}
          className="h-8 w-32 py-1"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
        {u.isYou && <p className="mt-1 text-xs text-muted">Ask another admin to change yours.</p>}
      </td>
      <td className="px-3 py-2.5">
        <p className={cn(!u.isActive && 'text-signal')}>{u.isActive ? 'Active' : 'Deactivated'}</p>
        {!u.isYou && (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3 mt-0.5"
            disabled={busy}
            onClick={() => onActive(!u.isActive)}
          >
            {u.isActive ? 'Deactivate' : 'Reactivate'}
            <span className="sr-only"> {u.email}</span>
          </Button>
        )}
      </td>
      <td className="px-3 py-2.5 text-muted">{u.lastSeenAt ? formatDate(u.lastSeenAt) : 'Never'}</td>
    </tr>
  );
}

/** Pre-assign a role: the person gets it the first time they sign in. */
function AddPerson() {
  const emailId = useId();
  const roleId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('pm');
  const create = useCreateUser();

  return (
    <form
      aria-label="Give someone access before they sign in"
      className="flex flex-col gap-2 rounded-lg border border-line px-5 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          { email, role },
          {
            onSuccess: (user) => {
              announce(`${user.email} will be ${ROLE_LABELS[user.role]} when they first sign in.`);
              setEmail('');
            },
          },
        );
      }}
    >
      <h2 className="text-sm font-semibold">Give someone access before they sign in</h2>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={emailId}>Work email</label>
          <input
            id={emailId}
            type="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              create.reset();
            }}
            placeholder="name@example.com"
            className={cn(inputClass, 'h-8 w-72 py-1')}
          />
        </div>
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={roleId}>Access</label>
          <Select
            id={roleId}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            className="h-8 w-32 py-1 text-ink"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </Select>
        </div>
        <Button
          type="submit"
          size="sm"
          disabled={create.isPending || !email.trim()}
          aria-busy={create.isPending}
        >
          Add
        </Button>
      </div>
      <ErrorLine error={create.error} />
      {create.isSuccess && (
        <p role="status" className="text-sm text-muted">
          Added {create.data.email}. They get {ROLE_LABELS[create.data.role]} access at their first sign-in.
        </p>
      )}
    </form>
  );
}
