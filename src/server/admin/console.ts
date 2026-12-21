import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import type { Env } from '../../lib/env';
import {
  CreateCycleBodySchema,
  CreateItemBodySchema,
  ReorderBodySchema,
  UpdateFunctionBodySchema,
  UpdateItemBodySchema,
  AuditQuerySchema,
  CreateUserBodySchema,
  UpdateAiSettingsBodySchema,
  UpdateCycleBodySchema,
  UpdateUserBodySchema,
  UserListQuerySchema,
} from '../../lib/schema/admin';
import { requireAction } from '../auth/middleware';
import { exportAudit, listAudit } from './audit';
import { loadAiAdminState, updateAiSettings } from './ai';
import { noAiJobs, type AiJobs } from '../ai/jobs';
import { createCycle, listCycles, updateCycle } from './cycles';
import {
  createItem,
  getPicklist,
  listPicklists,
  reorderItems,
  updateFunction,
  updateItem,
} from './picklists';
import { AdminError } from './errors';
import { createUser, listUsers, updateUser } from './users';

class InvalidInput extends Error {
  constructor(public readonly issues: z.core.$ZodIssue[]) {
    super(issues[0]?.message ?? 'Check what you entered and try again.');
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidInput(parsed.error.issues);
  return parsed.data;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idParam = (req: Request): string => {
  const id = String(req.params.id);
  if (!UUID.test(id)) throw new AdminError(404, 'Not found');
  return id;
};

/** Runs an admin handler and turns our own errors into JSON answers; anything else goes to the error handler. */
export const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof AdminError) return void res.status(err.status).json({ error: err.message });
      if (err instanceof InvalidInput) {
        return void res.status(400).json({
          error: err.message,
          issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      next(err);
    }
  };

/**
 * Admin console API. Mounted after the global JSON parser (the legacy import has its own, larger one in routes.ts).
 * Every route needs admin.manage, checked on the server before anything else.
 */
export function adminConsoleRouter(prisma: PrismaClient, env: Env, aiJobs: AiJobs = noAiJobs): Router {
  const router = Router();
  const admin = requireAction('admin.manage');

  router.get(
    '/admin/users',
    admin,
    handle(async (req, res) => {
      res.json(await listUsers(prisma, parse(UserListQuerySchema, req.query), env, req.user!));
    }),
  );
  router.post(
    '/admin/users',
    admin,
    handle(async (req, res) => {
      res.status(201).json(await createUser(prisma, parse(CreateUserBodySchema, req.body), req.user!, env));
    }),
  );
  router.patch(
    '/admin/users/:id',
    admin,
    handle(async (req, res) => {
      res.json(await updateUser(prisma, idParam(req), parse(UpdateUserBodySchema, req.body), req.user!, env));
    }),
  );

  router.get(
    '/admin/ai',
    admin,
    handle(async (_req, res) => {
      res.json(await loadAiAdminState(prisma, env, aiJobs));
    }),
  );
  router.patch(
    '/admin/ai',
    admin,
    handle(async (req, res) => {
      res.json(
        await updateAiSettings(prisma, env, aiJobs, parse(UpdateAiSettingsBodySchema, req.body), req.user!),
      );
    }),
  );

  router.get(
    '/admin/cycles',
    admin,
    handle(async (_req, res) => {
      res.json({ cycles: await listCycles(prisma) });
    }),
  );
  router.post(
    '/admin/cycles',
    admin,
    handle(async (req, res) => {
      res.status(201).json(await createCycle(prisma, parse(CreateCycleBodySchema, req.body), req.user!));
    }),
  );
  router.patch(
    '/admin/cycles/:id',
    admin,
    handle(async (req, res) => {
      res.json(await updateCycle(prisma, idParam(req), parse(UpdateCycleBodySchema, req.body), req.user!));
    }),
  );

  router.get(
    '/admin/picklists',
    admin,
    handle(async (_req, res) => {
      res.json({ lists: await listPicklists(prisma) });
    }),
  );
  router.get(
    '/admin/picklists/:list',
    admin,
    handle(async (req, res) => {
      res.json(await getPicklist(prisma, String(req.params.list)));
    }),
  );
  router.post(
    '/admin/picklists/:list',
    admin,
    handle(async (req, res) => {
      res
        .status(201)
        .json(
          await createItem(prisma, String(req.params.list), parse(CreateItemBodySchema, req.body), req.user!),
        );
    }),
  );
  // Declared before /:list/:id so "reorder" is never read as an item id.
  router.post(
    '/admin/picklists/:list/reorder',
    admin,
    handle(async (req, res) => {
      res.json(
        await reorderItems(
          prisma,
          String(req.params.list),
          parse(ReorderBodySchema, req.body).ids,
          req.user!,
        ),
      );
    }),
  );
  router.patch(
    '/admin/picklists/:list/:id',
    admin,
    handle(async (req, res) => {
      const list = String(req.params.list);
      const id = idParam(req);
      res.json(
        list === 'function'
          ? await updateFunction(prisma, id, parse(UpdateFunctionBodySchema, req.body), req.user!)
          : await updateItem(prisma, list, id, parse(UpdateItemBodySchema, req.body), req.user!),
      );
    }),
  );

  router.get(
    '/admin/audit',
    admin,
    handle(async (req, res) => {
      res.json(await listAudit(prisma, parse(AuditQuerySchema, req.query)));
    }),
  );
  router.get(
    '/admin/audit/export.csv',
    admin,
    handle(async (req, res) => {
      const { csv } = await exportAudit(prisma, parse(AuditQuerySchema, req.query), req.user!);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(csv);
    }),
  );

  return router;
}
