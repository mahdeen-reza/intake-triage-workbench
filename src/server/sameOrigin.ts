import type { RequestHandler } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request forgery guard for every state-changing /api call. Identity comes from the SSO proxy's
 * cookie, which a browser may also send when another site submits a form to us. JSON bodies already stop
 * most of that, but some writes read no body (an upvote), so we check where the request came from:
 *   - Sec-Fetch-Site (every current browser): only same-origin, or none (typed or bookmarked), is allowed.
 *   - Older browsers without it: the Origin header, when present, must be this host.
 * Requests with neither header do not come from a web page (curl, server tests) and cannot be forged by one.
 */
export function sameOriginWrites(): RequestHandler {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const site = req.get('sec-fetch-site');
    if (site !== undefined) {
      if (site === 'same-origin' || site === 'none') return next();
      return void res.status(403).json({ error: 'Cross-site requests are not allowed' });
    }
    const origin = req.get('origin');
    if (origin === undefined) return next();
    let originHost: string | null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() ?? req.get('host');
    if (originHost && host && originHost === host) return next();
    res.status(403).json({ error: 'Cross-site requests are not allowed' });
  };
}
