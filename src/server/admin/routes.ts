import express, { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { requireAction } from '../auth/middleware';
import { commitLegacyImport, dryRunLegacyImport, parseLegacyFile } from './legacyImport/service';

/**
 * Admin routes. Mounted BEFORE the global 100kb JSON parser: the legacy file (~1 MB) gets its own 5 MB
 * parser, which only runs after the admin check, so non-admins never make the server parse a large body.
 */
export function adminRouter(prisma: PrismaClient): Router {
  const router = Router();
  const importBody = express.json({ limit: '5mb' });

  router.post(
    '/admin/import/legacy/:mode',
    requireAction('admin.manage'),
    importBody,
    async (req, res, next) => {
      try {
        const mode = req.params.mode;
        if (mode !== 'dry-run' && mode !== 'commit') {
          res.status(404).json({ error: 'Not found' });
          return;
        }
        const parsed = parseLegacyFile(req.body);
        if (!parsed.ok) {
          res.status(400).json({
            error: 'This is not a cleaned legacy file (legacy_requests.json).',
            issues: parsed.issues,
          });
          return;
        }
        const report =
          mode === 'dry-run'
            ? await dryRunLegacyImport(prisma, parsed.records)
            : await commitLegacyImport(prisma, parsed.records, req.user!.id);
        res.json({ mode, report });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
