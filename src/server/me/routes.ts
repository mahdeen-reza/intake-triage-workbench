import { Router } from 'express';
import type { Env } from '../../lib/env';
import { capabilities } from '../auth/authorize';
import { DEMO_USERS } from '../auth/demoUsers';

/** GET /api/me: the signed-in user, their role and what the UI may show them. */
export function meRouter(env: Env): Router {
  const router = Router();
  router.get('/me', (req, res) => {
    const user = req.user!;
    res.json({
      email: user.email,
      name: user.name,
      department: user.department,
      role: user.role,
      capabilities: capabilities(user),
      // The dev user switcher exists only for local dev identities, never behind SSO.
      devAuth:
        env.devAuth && user.identitySource === 'dev'
          ? { users: DEMO_USERS.map(({ email, name, role }) => ({ email, name, role })) }
          : null,
    });
  });
  return router;
}
