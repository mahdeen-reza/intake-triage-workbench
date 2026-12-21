import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  FUNCTION_SUGGESTIONS_PER_HOUR,
  FunctionSuggestionBodySchema,
  type FunctionSuggestionResponse,
} from '../../lib/schema/submit';
import { requireAction } from '../auth/middleware';
import { noAiJobs, type AiJobs } from './jobs';

/**
 * AI help for the person filling in the form. Advisory only: it returns a suggestion to that person and nothing else.
 * Nothing is stored, no request is touched, and the Function they choose stays their own selection.
 */
export function aiAssistRouter(
  aiJobs: AiJobs = noAiJobs,
  perHour: number = FUNCTION_SUGGESTIONS_PER_HOUR,
): Router {
  const router = Router();
  const hourly = rateLimit({
    windowMs: 60 * 60_000,
    limit: perHour,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `fn-suggest:${req.user!.id}`,
    handler: (_req, res) => {
      res.status(429).json({
        error:
          'You have used all of your AI suggestions for this hour. Choose a Function yourself, or try later.',
      });
    },
  });

  router.post(
    '/ai/function-suggestion',
    requireAction('request.submit'),
    // AI not running: answer without counting against the person's hourly allowance.
    (_req, res, next) => {
      if (!aiJobs.enabled || aiJobs.disabledKinds.includes('function')) {
        return void res.json({ status: 'off' } satisfies FunctionSuggestionResponse);
      }
      next();
    },
    (req, res, next) => {
      const parsed = FunctionSuggestionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({
          error: 'Fill in the title, problem, desired outcome and expected benefit first.',
          issues: parsed.error.issues
            .slice(0, 10)
            .map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      req.body = parsed.data;
      next();
    },
    hourly,
    async (req, res, next) => {
      try {
        const { title, type, problem, desiredOutcome, expectedBenefit } = req.body as ReturnType<
          typeof FunctionSuggestionBodySchema.parse
        >;
        const result = await aiJobs.suggestFunction({
          title,
          type: type ?? null,
          problem,
          desiredOutcome,
          expectedBenefit,
        });
        res.json(result satisfies FunctionSuggestionResponse);
      } catch (err) {
        next(err);
      }
    },
  );
  return router;
}
