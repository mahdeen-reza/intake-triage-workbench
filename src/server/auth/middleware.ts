import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../lib/env';
import { resolveIdentity } from './identity';
import { ensureUser } from './users';
import { authorize, type Action, type Role } from './authorize';

export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
  department: string | null;
  role: Role;
  isActive: boolean;
  identitySource: 'sso' | 'dev';
};

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

function header(req: Request, name: string): string | null {
  const value = req.headers[name.toLowerCase()];
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/** Resolves the caller from the platform SSO headers (or dev identity locally) and loads req.user. */
export function identify(env: Env, prisma: PrismaClient): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identity = resolveIdentity(
        {
          ssoEmail: header(req, 'x-auth-request-email'),
          ssoUser: header(req, 'x-auth-request-user'),
          devUser: env.devAuth ? header(req, 'x-dev-user') : null,
        },
        {
          allowedDomain: env.ALLOWED_EMAIL_DOMAIN,
          devAuth: env.devAuth,
          devDefaultEmail: env.DEV_USER_EMAIL,
        },
      );
      if (!identity.ok) {
        res.status(identity.status).json({ error: identity.error });
        return;
      }

      const user = await ensureUser(prisma, identity.email, {
        externalId: identity.externalId,
        source: identity.source,
        bootstrapAdmins: env.bootstrapAdmins,
        extraAdmins: env.extraAdmins,
      });
      if (!user.isActive) {
        res.status(403).json({ error: 'This account is deactivated' });
        return;
      }

      req.user = {
        id: user.id,
        email: user.email,
        name: user.name,
        department: user.department,
        role: user.role,
        isActive: user.isActive,
        identitySource: identity.source,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Route guard: 403 unless the signed-in user may perform the action. */
export function requireAction(action: Action): RequestHandler {
  return (req, res, next) => {
    if (!req.user || !authorize(req.user, action)) {
      res.status(403).json({ error: 'You do not have access to this' });
      return;
    }
    next();
  };
}
