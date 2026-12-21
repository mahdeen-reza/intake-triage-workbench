/**
 * Admin › Users and PM access. Roles, deactivation and pre-assigned roles, all audited. Two guards keep the system
 * reachable: an admin cannot change their own access, and the last active admin cannot be removed.
 * Callers must have checked admin.manage.
 */
import { Prisma, type PrismaClient, type User } from '@prisma/client';
import type { Env } from '../../lib/env';
import {
  USER_PAGE_SIZE,
  type AdminUser,
  type AdminUserList,
  type CreateUserBody,
  type UpdateUserBody,
  type UserListQuery,
} from '../../lib/schema/admin';
import { nameFromEmail } from '../auth/identity';
import { writeAudit } from './audit';
import { AdminError } from './errors';

type Actor = { id: string };

export function toAdminUser(
  u: User,
  env: Pick<Env, 'bootstrapAdmins' | 'extraAdmins'>,
  actor: Actor,
): AdminUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    isActive: u.isActive,
    neverSignedIn: u.lastSeenAt === null,
    lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    listedInEnv: env.bootstrapAdmins.includes(u.email) || env.extraAdmins.includes(u.email),
    isYou: u.id === actor.id,
  };
}

export async function listUsers(
  prisma: PrismaClient,
  query: UserListQuery,
  env: Pick<Env, 'bootstrapAdmins' | 'extraAdmins'>,
  actor: Actor,
): Promise<AdminUserList> {
  const where: Prisma.UserWhereInput = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.status ? { isActive: query.status === 'active' } : {}),
    ...(query.q
      ? {
          OR: [
            { email: { contains: query.q, mode: 'insensitive' } },
            { name: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: [{ email: 'asc' }],
      skip: (query.page - 1) * USER_PAGE_SIZE,
      take: USER_PAGE_SIZE,
    }),
    prisma.user.count({ where }),
  ]);
  return {
    users: rows.map((u) => toAdminUser(u, env, actor)),
    total,
    page: query.page,
    pageSize: USER_PAGE_SIZE,
  };
}

export async function updateUser(
  prisma: PrismaClient,
  id: string,
  body: UpdateUserBody,
  actor: Actor,
  env: Pick<Env, 'bootstrapAdmins' | 'extraAdmins'>,
): Promise<AdminUser> {
  if (id === actor.id) {
    throw new AdminError(409, "You can't change your own access. Ask another admin to do it.");
  }
  return prisma.$transaction(async (tx) => {
    // Lock every active admin first, so two admins removing each other cannot both succeed.
    await tx.$queryRaw`SELECT id FROM users WHERE role = 'admin' AND is_active = true FOR UPDATE`;
    const target = await tx.user.findUnique({ where: { id } });
    if (!target) throw new AdminError(404, 'User not found');

    const roleChange = body.role !== undefined && body.role !== target.role ? body.role : null;
    const activeChange =
      body.isActive !== undefined && body.isActive !== target.isActive ? body.isActive : null;
    if (roleChange === null && activeChange === null) return toAdminUser(target, env, actor);

    const losesAdmin =
      target.role === 'admin' &&
      target.isActive &&
      ((roleChange !== null && roleChange !== 'admin') || activeChange === false);
    if (losesAdmin) {
      const admins = await tx.user.count({ where: { role: 'admin', isActive: true } });
      if (admins <= 1)
        throw new AdminError(409, 'This is the last active admin. Make someone else an admin first.');
    }

    const updated = await tx.user.update({
      where: { id },
      data: {
        ...(roleChange !== null ? { role: roleChange } : {}),
        ...(activeChange !== null ? { isActive: activeChange } : {}),
      },
    });
    // "role.change" is also what stops BOOTSTRAP_ADMINS / EXTRA_ADMINS from putting a demoted admin back.
    if (roleChange !== null) {
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'role.change',
        entity: 'user',
        entityId: id,
        diff: { email: target.email, role: { from: target.role, to: roleChange } },
      });
    }
    if (activeChange !== null) {
      await writeAudit(tx, {
        actorId: actor.id,
        action: activeChange ? 'user.reactivate' : 'user.deactivate',
        entity: 'user',
        entityId: id,
        diff: { email: target.email, isActive: { from: target.isActive, to: activeChange } },
      });
    }
    return toAdminUser(updated, env, actor);
  });
}

export async function createUser(
  prisma: PrismaClient,
  body: CreateUserBody & { email: string },
  actor: Actor,
  env: Pick<Env, 'bootstrapAdmins' | 'extraAdmins' | 'ALLOWED_EMAIL_DOMAIN'>,
): Promise<AdminUser> {
  const email = body.email.trim().toLowerCase();
  if (!email.endsWith(`@${env.ALLOWED_EMAIL_DOMAIN}`) || email.split('@').length !== 2) {
    throw new AdminError(400, `Use a ${env.ALLOWED_EMAIL_DOMAIN} email address.`);
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { email } });
      if (existing) {
        throw new AdminError(
          409,
          'This person already has an account. Change their access in the list instead.',
        );
      }
      const created = await tx.user.create({
        data: { email, name: nameFromEmail(email), role: body.role },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'user.preassign',
        entity: 'user',
        entityId: created.id,
        diff: { email, role: body.role },
      });
      return toAdminUser(created, env, actor);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AdminError(
        409,
        'This person already has an account. Change their access in the list instead.',
      );
    }
    throw err;
  }
}
