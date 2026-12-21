import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { DashboardQuerySchema } from '../../lib/schema/dashboard';
import { requireAction } from '../auth/middleware';
import { loadDashboard } from './service';

/** PM dashboard API (PMs and admins). Read-only. */
export function dashboardRouter(prisma: PrismaClient): Router {
  const router = Router();
  router.get('/dashboard', requireAction('dashboard.view'), async (req, res, next) => {
    try {
      const parsed = DashboardQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return void res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Check the filters and try again.',
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      res.json(await loadDashboard(prisma, parsed.data));
    } catch (err) {
      next(err);
    }
  });
  return router;
}
