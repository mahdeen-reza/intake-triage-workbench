import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';

/** Default: generous for a person clicking around, tight enough to stop a runaway script. */
export const API_REQUESTS_PER_MINUTE = 300;

/**
 * One shared limit per signed-in user on every /api route. Runs after identify(), so the key is the user id
 * (people behind the same office or VPN address do not share a budget). In-memory store: the app is a
 * single container, so counts are per process and reset on restart.
 */
export function apiRateLimit(perMinute: number = API_REQUESTS_PER_MINUTE): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // identify() runs first and rejects anyone without a user, so req.user is always set here.
    keyGenerator: (req) => `user:${req.user!.id}`,
    handler: (_req, res) => {
      res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
    },
  });
}
