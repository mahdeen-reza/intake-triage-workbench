import type { Role } from './authorize';

/**
 * Invented demo users (seed/demo/demo_requests.json). Only usable when dev auth is on
 * (NODE_ENV development/test); in production identity comes from SSO only.
 */
export const DEMO_USERS: ReadonlyArray<{ email: string; name: string; department: string; role: Role }> = [
  {
    email: 'demo.employee1@example.com',
    name: 'Demo Employee One',
    department: 'Direct Sales',
    role: 'employee',
  },
  {
    email: 'demo.employee2@example.com',
    name: 'Demo Employee Two',
    department: 'Support',
    role: 'employee',
  },
  { email: 'demo.pm@example.com', name: 'Demo PM', department: 'IS', role: 'pm' },
  {
    email: 'demo.admin@example.com',
    name: 'Demo Admin',
    department: 'IS',
    role: 'admin',
  },
];
