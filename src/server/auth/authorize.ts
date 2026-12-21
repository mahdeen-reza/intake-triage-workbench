/**
 * Server-side authorization (CLAUDE.md: authorize(user, action, resource) on every route).
 * Phase 1 enforces the role matrix from BUILD_SPEC "Scope, roles and requirements".
 * Resource-level rules (own request, published only, private answers) arrive in phase 2.
 */
import { ACTIONS, type Action, type Role } from '../../lib/schema/auth';

export { ACTIONS, ROLES, type Action, type Role } from '../../lib/schema/auth';

export type Principal = { role: Role; isActive: boolean };

const EMPLOYEE: readonly Action[] = ['board.view', 'vote.cast', 'request.submit', 'request.view_own'];
const PM: readonly Action[] = [...EMPLOYEE, 'triage.view', 'triage.decide', 'dashboard.view'];

const ROLE_ACTIONS: Record<Role, ReadonlySet<Action>> = {
  employee: new Set(EMPLOYEE),
  pm: new Set(PM),
  admin: new Set(ACTIONS),
};

export function authorize(user: Principal, action: Action, _resource?: unknown): boolean {
  if (!user.isActive) return false;
  return ROLE_ACTIONS[user.role].has(action);
}

export function capabilities(user: Principal): Action[] {
  return ACTIONS.filter((action) => authorize(user, action));
}
