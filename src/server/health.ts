import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** /api/health checks the database; /health keeps the template's plain "ok". Neither needs identity. */
export function healthRouter(prisma: PrismaClient): Router {
  const router = Router();
  const version = readVersion();

  router.get('/health', (_req, res) => {
    res.status(200).type('text/plain').send('ok');
  });

  router.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', db: 'ok', version });
    } catch {
      res.status(503).json({ status: 'error', db: 'unreachable', version });
    }
  });

  return router;
}
