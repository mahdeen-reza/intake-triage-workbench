import { Router } from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { rateLimit } from 'express-rate-limit';
import { BOARD_CLOSED_STATUSES } from '../../lib/schema/request';
import { BoardQuerySchema, NOT_SURE_FILTER } from '../../lib/schema/board';
import { requireAction } from '../auth/middleware';
import {
  BOARD_SEARCH_LIMIT,
  isSearchable,
  searchPublishedIdeaIds,
  SEARCH_LIMIT,
  SEARCH_MAX_CHARS,
} from '../search/ideas';
import { loadBoardIdea, loadBoardIdeas, withoutId } from './ideas';
import { setVote } from './votes';

const REF_CODE = /^IS-REQ-\d{4,}$/;

/** Votes: tighter than the shared /api limit (DECISIONS D17), per signed-in user. */
export const VOTES_PER_MINUTE = 30;

function voteRateLimit(perMinute: number) {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `vote:${req.user!.id}`,
    handler: (_req, res) => {
      res.status(429).json({ error: 'Too many vote changes. Wait a minute and try again.' });
    },
  });
}

/**
 * Idea board (published ideas only, board projection for everyone, PMs included), search-first, the public
 * idea view and votes. Newest first; votes never sort the board.
 */
export function boardRouter(prisma: PrismaClient, opts: { votesPerMinute?: number } = {}): Router {
  const router = Router();
  const limitVotes = voteRateLimit(opts.votesPerMinute ?? VOTES_PER_MINUTE);

  router.get('/board', requireAction('board.view'), async (req, res, next) => {
    try {
      const parsed = BoardQuerySchema.safeParse(req.query);
      if (!parsed.success) return void res.status(400).json({ error: 'Unknown board filter.' });
      const { q, type, functionId, businessUnitId, regionId, timing, closed } = parsed.data;

      const where: Prisma.RequestWhereInput[] = [];
      if (closed !== 'true') where.push({ status: { notIn: [...BOARD_CLOSED_STATUSES] } });
      if (type) where.push({ type });
      if (timing) where.push({ timingKind: timing });
      if (businessUnitId) where.push({ businessUnitIds: { has: businessUnitId } });
      if (regionId) where.push({ regionIds: { has: regionId } });
      // The Function shown on a card: the PM-confirmed one, else the submitter's, else "Not sure".
      if (functionId === NOT_SURE_FILTER) where.push({ confirmedFunctionId: null, functionId: null });
      else if (functionId) {
        where.push({ OR: [{ confirmedFunctionId: functionId }, { confirmedFunctionId: null, functionId }] });
      }
      if (q && isSearchable(q)) {
        where.push({ id: { in: await searchPublishedIdeaIds(prisma, q, BOARD_SEARCH_LIMIT) } });
      }

      const ideas = await loadBoardIdeas(prisma, req.user!.id, { AND: where }, [
        { publishedAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ]);
      res.json({ ideas: ideas.map(withoutId) });
    } catch (err) {
      next(err);
    }
  });

  // Submit step 0: a short list of published ideas, most relevant first (never by votes).
  router.get('/search/ideas', requireAction('board.view'), async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, SEARCH_MAX_CHARS) : '';
      const ids = await searchPublishedIdeaIds(prisma, q, SEARCH_LIMIT);
      if (ids.length === 0) return void res.json({ ideas: [] });
      const byId = new Map(
        (await loadBoardIdeas(prisma, req.user!.id, { id: { in: ids } })).map((i) => [i.id, i]),
      );
      const ideas = ids.map((id) => byId.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i));
      res.json({ ideas: ideas.map(withoutId) });
    } catch (err) {
      next(err);
    }
  });

  // Public idea view. 404 for anything not on the board.
  router.get('/ideas/:ref', requireAction('board.view'), async (req, res, next) => {
    try {
      const ref = String(req.params.ref).toUpperCase();
      const idea = REF_CODE.test(ref) ? await loadBoardIdea(prisma, req.user!.id, ref) : null;
      if (!idea) return void res.status(404).json({ error: 'Request not found' });
      res.json({ idea });
    } catch (err) {
      next(err);
    }
  });

  // Upvote / remove your vote. The voter is always the signed-in user; no body is read.
  const vote = (on: boolean) =>
    async function voteHandler(
      req: import('express').Request,
      res: import('express').Response,
      next: (err: unknown) => void,
    ) {
      try {
        const ref = String(req.params.ref).toUpperCase();
        const result = REF_CODE.test(ref) ? await setVote(prisma, req.user!, ref, on) : null;
        if (!result) return void res.status(404).json({ error: 'Request not found' });
        if (result === 'closed')
          return void res.status(409).json({ error: 'Voting is closed on this request.' });
        res.json(result);
      } catch (err) {
        next(err);
      }
    };
  router.post('/ideas/:ref/vote', requireAction('vote.cast'), limitVotes, vote(true));
  router.delete('/ideas/:ref/vote', requireAction('vote.cast'), limitVotes, vote(false));

  return router;
}
