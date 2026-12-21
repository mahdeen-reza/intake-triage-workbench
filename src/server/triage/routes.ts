import { Router, type NextFunction, type Request, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import { requireAction } from '../auth/middleware';
import { AI_JOB_KINDS, noAiJobs, type AiJobs } from '../ai/jobs';
import { REF_CODE } from '../../lib/schema/request';
import {
  EditBodySchema,
  NoteBodySchema,
  PublishBodySchema,
  RelationBodySchema,
  TransitionBodySchema,
  TriageQuerySchema,
  VersionBodySchema,
} from '../../lib/schema/triage';
import {
  TriageError,
  addNote,
  claimRequest,
  decideMatch,
  editRequest,
  findVisibleId,
  listTriage,
  loadTriageDetail,
  loadTriageOptions,
  markReviewed,
  pickRequests,
  publishRequest,
  transitionRequest,
  unpublishRequest,
} from './service';
import { countAwaitingReview } from './badge';

class InvalidBody extends Error {
  constructor(public readonly issues: z.core.$ZodIssue[]) {
    super(issues[0]?.message ?? 'Check the request and try again.');
  }
}

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidBody(parsed.error.issues);
  return parsed.data;
}

/**
 * PM triage workbench API. Reads need triage.view, every write needs triage.decide (PMs and admins).
 * Writes are JSON bodies, so the same-origin guard and Zod apply; every write answers with the fresh detail.
 * Default sort is newest first; votes never sort the triage queue by default (CLAUDE.md).
 */
export function triageRouter(prisma: PrismaClient, aiJobs: AiJobs = noAiJobs): Router {
  const router = Router();

  const refOf = (req: Request) => {
    const ref = String(req.params.ref).toUpperCase();
    return REF_CODE.test(ref) ? ref : null;
  };

  const fail = (res: Response, next: NextFunction, err: unknown) => {
    if (err instanceof TriageError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof InvalidBody) {
      return void res.status(400).json({
        error: err.message,
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    next(err);
  };

  /** Runs a write, then answers with the request as the PM now sees it. */
  const write =
    (run: (req: Request, ref: string) => Promise<string>, after?: (id: string) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ref = refOf(req);
        if (!ref) return void res.status(404).json({ error: 'Request not found' });
        const id = await run(req, ref);
        await after?.(id);
        const detail = await loadTriageDetail(prisma, id, req.user!, aiJobs.enabled, aiJobs.disabledKinds);
        if (!detail) return void res.status(404).json({ error: 'Request not found' });
        res.json(detail);
      } catch (err) {
        fail(res, next, err);
      }
    };

  router.get('/triage/requests', requireAction('triage.view'), async (req, res, next) => {
    try {
      res.json(await listTriage(prisma, parse(TriageQuerySchema, req.query), req.user!, aiJobs.enabled));
    } catch (err) {
      fail(res, next, err);
    }
  });

  router.get('/triage/badge', requireAction('triage.view'), async (_req, res, next) => {
    try {
      res.json({ awaitingReview: await countAwaitingReview(prisma) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/triage/options', requireAction('triage.view'), async (_req, res, next) => {
    try {
      res.json(await loadTriageOptions(prisma));
    } catch (err) {
      next(err);
    }
  });

  // Pick an original or a related request (any submitted request; PMs only).
  router.get('/triage/search', requireAction('triage.view'), async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      res.json({ requests: await pickRequests(prisma, q) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/triage/requests/:ref', requireAction('triage.view'), async (req, res, next) => {
    try {
      const ref = refOf(req);
      const id = ref ? await findVisibleId(prisma, ref) : null;
      const detail = id
        ? await loadTriageDetail(prisma, id, req.user!, aiJobs.enabled, aiJobs.disabledKinds)
        : null;
      if (!detail) return void res.status(404).json({ error: 'Request not found' });
      res.json(detail);
      // A PM opened it: fill in any AI this request is missing (older, legacy or after a model change).
      if (id && aiJobs.enabled) void aiJobs.ensure(id);
    } catch (err) {
      next(err);
    }
  });

  const decide = requireAction('triage.decide');

  router.post(
    '/triage/requests/:ref/transition',
    decide,
    write((req, ref) => transitionRequest(prisma, ref, parse(TransitionBodySchema, req.body), req.user!)),
  );
  router.patch(
    '/triage/requests/:ref',
    decide,
    // A PM edit can change what the model reads (title, units, regions); unchanged input is skipped by hash.
    write(
      (req, ref) => editRequest(prisma, ref, parse(EditBodySchema, req.body), req.user!),
      (id) => aiJobs.enqueue(AI_JOB_KINDS, id),
    ),
  );
  // Re-run both AI calls for this request, ignoring the cache. The answer shows "pending" until they finish.
  router.post('/triage/requests/:ref/ai/refresh', decide, async (req, res, next) => {
    try {
      const ref = refOf(req);
      const id = ref ? await findVisibleId(prisma, ref) : null;
      if (!id) return void res.status(404).json({ error: 'Request not found' });
      if (!aiJobs.enabled) return void res.status(409).json({ error: 'AI is switched off.' });
      await aiJobs.enqueue(AI_JOB_KINDS, id, { force: true });
      const detail = await loadTriageDetail(prisma, id, req.user!, true, aiJobs.disabledKinds);
      if (!detail) return void res.status(404).json({ error: 'Request not found' });
      res.status(202).json(detail);
    } catch (err) {
      fail(res, next, err);
    }
  });
  router.post(
    '/triage/requests/:ref/publish',
    decide,
    write((req, ref) => publishRequest(prisma, ref, parse(PublishBodySchema, req.body), req.user!)),
  );
  router.post(
    '/triage/requests/:ref/unpublish',
    decide,
    write((req, ref) => unpublishRequest(prisma, ref, parse(VersionBodySchema, req.body).version, req.user!)),
  );
  router.post(
    '/triage/requests/:ref/relations',
    decide,
    write((req, ref) => decideMatch(prisma, ref, parse(RelationBodySchema, req.body), req.user!)),
  );
  router.post(
    '/triage/requests/:ref/notes',
    decide,
    write((req, ref) => addNote(prisma, ref, parse(NoteBodySchema, req.body).body, req.user!)),
  );
  router.post(
    '/triage/requests/:ref/claim',
    decide,
    write((req, ref) => claimRequest(prisma, ref, parse(VersionBodySchema, req.body).version, req.user!)),
  );
  router.post(
    '/triage/requests/:ref/review',
    decide,
    write((req, ref) => markReviewed(prisma, ref, parse(VersionBodySchema, req.body).version, req.user!)),
  );

  return router;
}
