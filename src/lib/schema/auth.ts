/** Roles and actions shared by the server (authorize) and the web app (nav, route guards). */
export const ROLES = ['employee', 'pm', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  'board.view',
  'vote.cast',
  'request.submit',
  'request.view_own',
  'triage.view',
  'triage.decide',
  'dashboard.view',
  'admin.manage',
] as const;
export type Action = (typeof ACTIONS)[number];

/** Response of GET /api/me. */
export type Me = {
  email: string;
  name: string | null;
  department: string | null;
  role: Role;
  capabilities: Action[];
  devAuth: { users: Array<{ email: string; name: string; role: Role }> } | null;
};
