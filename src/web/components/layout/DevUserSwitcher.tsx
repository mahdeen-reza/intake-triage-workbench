import { useQueryClient } from '@tanstack/react-query';
import type { Me } from '../../../lib/schema/auth';
import { setDevUser } from '@/lib/devUser';

/** Local development only (the server sends devAuth = null behind SSO, so this never renders there). */
export function DevUserSwitcher({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  if (!me.devAuth) return null;
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      <span>Acting as</span>
      <select
        className="h-8 rounded-md border border-line bg-surface px-2 text-ink"
        value={me.email}
        onChange={(e) => {
          setDevUser(e.target.value);
          // Refetch everything (including /api/me) as the newly selected user.
          void queryClient.resetQueries();
        }}
      >
        {me.devAuth.users.map((u) => (
          <option key={u.email} value={u.email}>
            {u.name} ({u.role})
          </option>
        ))}
      </select>
    </label>
  );
}
