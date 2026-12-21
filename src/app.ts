import fs from 'node:fs';
import path from 'node:path';
import express, { type ErrorRequestHandler, type Express } from 'express';
import helmet from 'helmet';
import type { PrismaClient } from '@prisma/client';
import type { Env } from './lib/env';
import type { Logger } from './lib/logger';
import { healthRouter } from './server/health';
import { identify } from './server/auth/middleware';
import { meRouter } from './server/me/routes';
import { adminRouter } from './server/admin/routes';
import { adminConsoleRouter } from './server/admin/console';
import { aiAssistRouter } from './server/ai/assist';
import { requestsRouter } from './server/requests/routes';
import { triageRouter } from './server/triage/routes';
import { dashboardRouter } from './server/dashboard/routes';
import { submitRouter } from './server/submit/routes';
import { boardRouter } from './server/board/routes';
import type { AiJobs } from './server/ai/jobs';
import { apiRateLimit } from './server/rateLimit';
import { sameOriginWrites } from './server/sameOrigin';

export type AppDeps = {
  env: Env;
  prisma: PrismaClient;
  logger: Logger;
  /** Background AI work (summary, related requests). Omitted or disabled = AI off. */
  aiJobs?: AiJobs;
  /** Built SPA directory (defaults to dist/web). Tests pass a temp dir. */
  webDir?: string;
  /** Per-user /api request limit per minute (defaults to API_REQUESTS_PER_MINUTE). Tests lower it. */
  rateLimitPerMinute?: number;
  /** Per-user vote changes per minute (defaults to VOTES_PER_MINUTE). Tests raise it. */
  voteRateLimitPerMinute?: number;
};

const CLIENT_ERROR_MESSAGES: Record<string, string> = {
  'entity.parse.failed': 'The request body is not valid JSON',
  'entity.too.large': 'The request body is too large',
};

/**
 * Express app factory (tests build it with a test database; src/server.ts listens).
 * Order: security headers -> request log -> health (no identity) -> /api (identity required)
 * -> built SPA + client-side routing fallback -> JSON error handler.
 */
export function createApp({
  env,
  prisma,
  logger,
  aiJobs,
  webDir: webDirOption,
  rateLimitPerMinute,
  voteRateLimitPerMinute,
}: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());

  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      logger.info(
        {
          method: req.method,
          path: req.originalUrl.split('?')[0],
          status: res.statusCode,
          ms: Number((process.hrtime.bigint() - start) / 1_000_000n),
          userId: req.user?.id,
        },
        'request',
      );
    });
    next();
  });

  app.use(healthRouter(prisma));

  const api = express.Router();
  // Identity first: unauthenticated callers get 401 before any body is parsed.
  api.use(identify(env, prisma));
  // Per-user rate limit before any body parsing or database work in the routes.
  api.use(apiRateLimit(rateLimitPerMinute));
  // Writes must come from our own pages (cross-site request forgery guard).
  api.use(sameOriginWrites());
  // Admin routes carry their own larger body parser for the legacy import file (admin check first).
  api.use(adminRouter(prisma));
  api.use(express.json({ limit: '100kb' }));
  api.use(adminConsoleRouter(prisma, env, aiJobs));
  api.use(meRouter(env));
  // Before requestsRouter: /requests/submit must not be read as /requests/:ref.
  api.use(submitRouter(prisma, aiJobs));
  api.use(aiAssistRouter(aiJobs, env.AI_SUGGESTIONS_PER_HOUR));
  api.use(boardRouter(prisma, { votesPerMinute: voteRateLimitPerMinute }));
  api.use(requestsRouter(prisma));
  api.use(triageRouter(prisma, aiJobs));
  api.use(dashboardRouter(prisma));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use('/api', api);

  // Production: serve the Vite build. In development Vite serves the UI on its own port.
  const webDir = webDirOption ?? path.resolve(process.cwd(), 'dist/web');
  const indexHtml = path.join(webDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    // The build is immutable inside the container: read index.html once, never per request.
    const indexHtmlContent = fs.readFileSync(indexHtml, 'utf8');
    app.use(express.static(webDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(indexHtmlContent);
    });
  }

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    const path = req.originalUrl.split('?')[0];
    const status = Number(err?.status ?? err?.statusCode);
    // Client errors (bad JSON, body too large): answer 4xx and never log the body (it may hold private answers).
    if (err?.expose && status >= 400 && status < 500) {
      logger.warn({ path, status, type: err.type }, 'client error');
      if (!res.headersSent) {
        res
          .status(status)
          .json({ error: CLIENT_ERROR_MESSAGES[err.type] ?? 'The request could not be processed' });
      }
      return;
    }
    logger.error(
      { path, err: { name: err?.name, message: err?.message, stack: err?.stack } },
      'unhandled error',
    );
    if (res.headersSent) return;
    res.status(500).json({ error: 'Something went wrong' });
  };
  app.use(onError);

  return app;
}
