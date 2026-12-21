import { Prisma, type PrismaClient, type User } from '@prisma/client';
import { nameFromEmail } from './identity';
import { DEMO_USERS } from './demoUsers';

const LAST_SEEN_REFRESH_MS = 5 * 60 * 1000;

export type EnsureUserOptions = {
  externalId: string | null;
  source: 'sso' | 'dev';
  bootstrapAdmins: readonly string[];
  /** EXTRA_ADMINS: promoted exactly like bootstrapAdmins, recorded under its own name in the audit log. */
  extraAdmins?: readonly string[];
};

/**
 * Find or create the signed-in user (identity already validated by resolveIdentity).
 * - First sign-in creates an employee; a dev identity matching a demo user gets that demo role.
 * - BOOTSTRAP_ADMINS and EXTRA_ADMINS emails are promoted to admin (and audited) unless an admin has since
 *   changed their role (an audit_log "role.change" entry exists), so admins stay in control.
 * - last_seen_at is refreshed at most every 5 minutes to avoid a write per request.
 */
export async function ensureUser(
  prisma: PrismaClient,
  email: string,
  opts: EnsureUserOptions,
): Promise<User> {
  let user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    const demo = opts.source === 'dev' ? DEMO_USERS.find((d) => d.email === email) : undefined;
    try {
      user = await prisma.user.create({
        data: {
          email,
          externalId: opts.externalId,
          name: demo?.name ?? nameFromEmail(email),
          department: demo?.department ?? null,
          role: demo?.role ?? 'employee',
          lastSeenAt: new Date(),
        },
      });
    } catch (err) {
      // Concurrent first requests: another request created the row first.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        user = await prisma.user.findUniqueOrThrow({ where: { email } });
      } else {
        throw err;
      }
    }
  }

  const listedIn = opts.bootstrapAdmins.includes(email)
    ? 'BOOTSTRAP_ADMINS'
    : opts.extraAdmins?.includes(email)
      ? 'EXTRA_ADMINS'
      : null;
  if (listedIn && user.role !== 'admin') {
    const changedByAdmin = await prisma.auditLog.findFirst({
      where: { action: 'role.change', entity: 'user', entityId: user.id },
      select: { id: true },
    });
    if (!changedByAdmin) {
      const from = user.role;
      const userId = user.id;
      user = await prisma.$transaction(async (tx) => {
        // Conditional update: under concurrent first requests only one promotion (and one audit row) wins.
        const { count } = await tx.user.updateMany({
          where: { id: userId, role: { not: 'admin' } },
          data: { role: 'admin' },
        });
        if (count === 1) {
          await tx.auditLog.create({
            data: {
              actorId: null,
              action: 'role.bootstrap',
              entity: 'user',
              entityId: userId,
              diff: { role: { from, to: 'admin' }, reason: listedIn },
            },
          });
        }
        return tx.user.findUniqueOrThrow({ where: { id: userId } });
      });
    }
  }

  const stale = !user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS;
  const newExternalId = opts.externalId && opts.externalId !== user.externalId;
  if (stale || newExternalId) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { lastSeenAt: new Date(), ...(newExternalId ? { externalId: opts.externalId } : {}) },
    });
  }

  return user;
}
