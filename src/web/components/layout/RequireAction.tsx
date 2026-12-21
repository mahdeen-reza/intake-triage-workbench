import type { ReactNode } from 'react';
import type { Action, Me } from '../../../lib/schema/auth';
import { can } from '@/hooks/useMe';
import { StatePanel } from '@/components/states/StatePanel';

/** Hides pages the role can't open. The server enforces the same rule on every API route. */
export function RequireAction({ me, action, children }: { me: Me; action: Action; children: ReactNode }) {
  if (!can(me, action)) {
    return (
      <StatePanel title="You don't have access to this page">
        It's for IS PMs and admins. If you need access, ask an IS admin.
      </StatePanel>
    );
  }
  return <>{children}</>;
}
