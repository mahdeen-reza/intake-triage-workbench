import { Router } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { requireAction } from '../auth/middleware';
import { requestProjectionFor } from './access';
import { loadLookups } from './lookups';
import { ownerSelect, pmCardSelect, toOwnerRequest, toPmCard } from './projections';
import { loadBoardIdea } from '../board/ideas';
import { REF_CODE, type RequestStatus } from '../../lib/schema/request';
import { AnswerBodySchema } from '../../lib/schema/triage';
import { checkTransition } from './status';

/** Employee-facing request routes. Every response goes through a projection (projections.ts). */
export function requestsRouter(prisma: PrismaClient): Router {
  const router = Router();

  // My requests: the signed-in user's own requests, owner projection.
  router.get('/requests/mine', requireAction('request.view_own'), async (req, res, next) => {
    try {
      const [rows, lookups] = await Promise.all([
        prisma.request.findMany({
          where: { requesterId: req.user!.id, deletedAt: null },
          select: ownerSelect,
          orderBy: { createdAt: 'desc' },
        }),
        loadLookups(prisma),
      ]);
      res.json({ requests: rows.map((r) => toOwnerRequest(r, lookups)) });
    } catch (err) {
      next(err);
    }
  });

  // One request, in the projection this viewer is allowed (access.ts). 404 when none.
  router.get('/requests/:ref', async (req, res, next) => {
    try {
      const ref = String(req.params.ref).toUpperCase();
      const notFound = () => res.status(404).json({ error: 'Request not found' });
      if (!REF_CODE.test(ref)) return void notFound();

      const access = await prisma.request.findUnique({
        where: { refCode: ref },
        select: { id: true, requesterId: true, isPublished: true, deletedAt: true, status: true },
      });
      const kind = access ? requestProjectionFor(req.user!, access) : null;
      if (!access || !kind) return void notFound();

      const lookups = await loadLookups(prisma);
      if (kind === 'pm') {
        const row = await prisma.request.findUniqueOrThrow({
          where: { id: access.id },
          select: pmCardSelect,
        });
        res.json({ view: 'pm', request: toPmCard(row, lookups, req.user!.id) });
      } else if (kind === 'owner') {
        const row = await prisma.request.findUniqueOrThrow({ where: { id: access.id }, select: ownerSelect });
        res.json({ view: 'owner', request: toOwnerRequest(row, lookups) });
      } else {
        const idea = await loadBoardIdea(prisma, req.user!.id, ref);
        if (!idea) return void notFound();
        res.json({ view: 'board', request: idea });
      }
    } catch (err) {
      next(err);
    }
  });

  // The requester answers the open needs-info question: their answer joins the thread and the request
  // goes back to In triage (BUILD_SPEC "needs-info loops with the requester").
  router.post('/requests/:ref/answer', requireAction('request.view_own'), async (req, res, next) => {
    try {
      const user = req.user!;
      const ref = String(req.params.ref).toUpperCase();
      const notFound = () => res.status(404).json({ error: 'Request not found' });
      if (!REF_CODE.test(ref)) return void notFound();
      const body = AnswerBodySchema.safeParse(req.body);
      if (!body.success) {
        return void res.status(400).json({ error: body.error.issues[0]?.message ?? 'Write your answer.' });
      }

      const outcome = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM requests
          WHERE ref_code = ${ref} AND requester_id = ${user.id}::uuid AND deleted_at IS NULL
          FOR UPDATE
        `);
        const id = locked[0]?.id;
        if (!id) return { status: 404 as const };
        const row = await tx.request.findUniqueOrThrow({
          where: { id },
          select: { status: true, functionId: true, confirmedFunctionId: true, isPublished: true },
        });
        if (row.status !== 'needs_info') return { status: 409 as const };
        // Only an open PM question can be answered (legacy rows can sit in needs_info without one).
        const question = await tx.comment.findFirst({
          where: { requestId: id, visibility: 'requester' },
          orderBy: { createdAt: 'desc' },
          select: { authorId: true },
        });
        if (!question || question.authorId === user.id) return { status: 409 as const };
        const check = checkTransition(
          { ...row, status: row.status as RequestStatus },
          'in_triage',
          { role: user.role, isRequester: true, userId: user.id },
          { answer: body.data.answer },
        );
        if (!check.ok) return { status: 400 as const, error: check.error };
        await tx.comment.create({
          data: { requestId: id, authorId: user.id, body: body.data.answer.trim(), visibility: 'requester' },
        });
        await tx.request.update({ where: { id }, data: check.updates });
        await tx.statusEvent.create({
          data: { requestId: id, fromStatus: 'needs_info', toStatus: 'in_triage', actorId: user.id },
        });
        return { status: 200 as const, id };
      });

      if (outcome.status === 404) return void notFound();
      if (outcome.status === 409) {
        return void res.status(409).json({ error: 'This request is no longer waiting for an answer.' });
      }
      if (outcome.status === 400) return void res.status(400).json({ error: outcome.error });
      const [row, lookups] = await Promise.all([
        prisma.request.findUniqueOrThrow({ where: { id: outcome.id }, select: ownerSelect }),
        loadLookups(prisma),
      ]);
      res.json({ request: toOwnerRequest(row, lookups) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
