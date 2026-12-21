import { Router, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { DraftSchema, SubmitSchema } from '../../lib/schema/submit';
import { requireAction } from '../auth/middleware';
import { AI_JOB_KINDS, noAiJobs, type AiJobs } from '../ai/jobs';
import { loadFormOptions, nextCutoff } from './options';
import { createDraft, discardDraft, loadOwnDraft, submitRequest, SubmitError, updateDraft } from './service';

const REF_CODE = /^IS-REQ-\d{4,}$/;

function sendIssues(res: Response, error: z.ZodError) {
  res.status(400).json({
    error: 'Some answers need another look.',
    issues: error.issues.slice(0, 50).map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

function handle(res: Response, err: unknown, next: (err: unknown) => void) {
  if (err instanceof SubmitError) {
    res.status(err.status).json({ error: err.message, ...(err.issues.length ? { issues: err.issues } : {}) });
    return;
  }
  next(err);
}

/** Submit flow: form options, cutoff banner, search-first, public idea view, drafts and submit. */
export function submitRouter(prisma: PrismaClient, aiJobs: AiJobs = noAiJobs): Router {
  const router = Router();

  router.get('/form-options', requireAction('request.submit'), async (req, res, next) => {
    try {
      res.json({
        ...(await loadFormOptions(prisma, req.user!.id)),
        aiFunctionSuggestions: aiJobs.enabled && !aiJobs.disabledKinds.includes('function'),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/planning/cutoff', requireAction('board.view'), async (_req, res, next) => {
    try {
      res.json({ cutoff: await nextCutoff(prisma) });
    } catch (err) {
      next(err);
    }
  });

  // Drafts ------------------------------------------------------------------------------------------

  router.post('/requests', requireAction('request.submit'), async (req, res, next) => {
    try {
      const parsed = DraftSchema.safeParse(req.body);
      if (!parsed.success) return void sendIssues(res, parsed.error);
      const refCode = await createDraft(prisma, req.user!, parsed.data);
      res.status(201).json({ refCode });
    } catch (err) {
      handle(res, err, next);
    }
  });

  router.get('/requests/:ref/draft', requireAction('request.submit'), async (req, res, next) => {
    try {
      const ref = String(req.params.ref).toUpperCase();
      if (!REF_CODE.test(ref)) return void res.status(404).json({ error: 'Draft not found' });
      res.json({ refCode: ref, values: await loadOwnDraft(prisma, req.user!, ref) });
    } catch (err) {
      handle(res, err, next);
    }
  });

  router.put('/requests/:ref/draft', requireAction('request.submit'), async (req, res, next) => {
    try {
      const ref = String(req.params.ref).toUpperCase();
      if (!REF_CODE.test(ref)) return void res.status(404).json({ error: 'Draft not found' });
      const parsed = DraftSchema.safeParse(req.body);
      if (!parsed.success) return void sendIssues(res, parsed.error);
      await updateDraft(prisma, req.user!, ref, parsed.data);
      res.json({ refCode: ref });
    } catch (err) {
      handle(res, err, next);
    }
  });

  router.delete('/requests/:ref/draft', requireAction('request.submit'), async (req, res, next) => {
    try {
      const ref = String(req.params.ref).toUpperCase();
      if (!REF_CODE.test(ref)) return void res.status(404).json({ error: 'Draft not found' });
      await discardDraft(prisma, req.user!, ref);
      res.status(204).end();
    } catch (err) {
      handle(res, err, next);
    }
  });

  // Submit: a brand-new request, or the caller's own draft. Full validation (shared SubmitSchema).
  const submit = (fromDraft: boolean) =>
    async function submitHandler(
      req: import('express').Request,
      res: Response,
      next: (err: unknown) => void,
    ) {
      try {
        const ref = fromDraft ? String(req.params.ref).toUpperCase() : null;
        if (ref !== null && !REF_CODE.test(ref))
          return void res.status(404).json({ error: 'Draft not found' });
        const parsed = SubmitSchema.safeParse(req.body);
        if (!parsed.success) return void sendIssues(res, parsed.error);
        const refCode = await submitRequest(prisma, req.user!, parsed.data, ref);
        if (aiJobs.enabled) {
          const created = await prisma.request.findUnique({ where: { refCode }, select: { id: true } });
          if (created) await aiJobs.enqueue(AI_JOB_KINDS, created.id);
        }
        res.status(fromDraft ? 200 : 201).json({ refCode, status: 'submitted' });
      } catch (err) {
        handle(res, err, next);
      }
    };
  router.post('/requests/submit', requireAction('request.submit'), submit(false));
  router.post('/requests/:ref/submit', requireAction('request.submit'), submit(true));

  return router;
}
