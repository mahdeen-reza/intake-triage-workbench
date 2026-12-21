import { Prisma, type PrismaClient } from '@prisma/client';
import {
  AUDIT_CATEGORIES,
  AUDIT_EXPORT_MAX,
  AUDIT_PAGE_SIZE,
  type AuditEntry,
  type AuditList,
  type AuditQuery,
} from '../../lib/schema/admin';
import { STATUS_LABELS, type RequestStatus } from '../../lib/schema/request';
import { AdminError } from './errors';

type Db = Prisma.TransactionClient;

/**
 * Every admin action writes one audit_log row, in the same transaction as the change it records (BUILD_SPEC security
 * baseline 5). `diff` holds what changed; keep it small and free of private request answers.
 */
export async function writeAudit(
  tx: Db,
  entry: {
    actorId: string;
    action: string;
    entity: string;
    entityId?: string | null;
    diff?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      diff: entry.diff ?? undefined,
    },
  });
}

// ------------------------------------------------------------------------------------------------
// Reading the log: one list over audit_log (admin and role actions, vote removals) and status_events
// ------------------------------------------------------------------------------------------------

type Row = {
  id: string;
  at: Date;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  target: string | null;
  diff: unknown;
};

/** Both sources as one set of columns. status_events become "status.change" entries on a request. */
const entries = Prisma.sql`
  SELECT a.id::text AS id, a.created_at AS at, a.actor_id, a.action, a.entity, a.entity_id, a.diff::jsonb AS diff
  FROM audit_log a
  UNION ALL
  SELECT s.id::text, s.created_at, s.actor_id, 'status.change', 'request', s.request_id::text,
         jsonb_strip_nulls(jsonb_build_object('from', s.from_status::text, 'to', s.to_status::text, 'reason', s.reason))
  FROM status_events s`;

const dayStart = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999Z`);

/** The filtered rows with who did it and what it was done to, ready to count, page or export. */
function filtered(q: AuditQuery) {
  const where: Prisma.Sql[] = [];
  if (q.category) {
    const patterns = AUDIT_CATEGORIES.find((c) => c.key === q.category)!.match as readonly string[];
    where.push(Prisma.sql`e.action LIKE ANY (${[...patterns]})`);
  }
  if (q.action) where.push(Prisma.sql`e.action = ${q.action}`);
  if (q.actor) {
    where.push(
      Prisma.sql`(position(lower(${q.actor}) in lower(u.email)) > 0 OR position(lower(${q.actor}) in lower(coalesce(u.name, ''))) > 0)`,
    );
  }
  if (q.from) where.push(Prisma.sql`e.at >= ${dayStart(q.from)}`);
  if (q.to) where.push(Prisma.sql`e.at <= ${dayEnd(q.to)}`);
  return Prisma.sql`
    SELECT e.id, e.at, e.action, e.diff, u.email AS actor_email, u.name AS actor_name,
           coalesce(rq.ref_code, tu.email, pi.label, pc.label, e.entity_id) AS target
    FROM (${entries}) e
    LEFT JOIN users u ON u.id = e.actor_id
    LEFT JOIN requests rq ON e.entity = 'request' AND rq.id::text = e.entity_id
    LEFT JOIN users tu ON e.entity = 'user' AND tu.id::text = e.entity_id
    LEFT JOIN picklist_items pi ON e.entity = 'picklist_item' AND pi.id::text = e.entity_id
    LEFT JOIN planning_cycles pc ON e.entity = 'planning_cycle' AND pc.id::text = e.entity_id
    ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty}`;
}

type Diff = Record<string, unknown> | null;

const ROLE_NAMES: Record<string, string> = { employee: 'Employee', pm: 'PM', admin: 'Admin' };
const roleName = (r: unknown) => ROLE_NAMES[String(r)] ?? String(r);
const statusName = (s: unknown) => STATUS_LABELS[s as RequestStatus] ?? String(s);
const from_to = (v: unknown) =>
  v && typeof v === 'object' && 'from' in v && 'to' in v
    ? `${String((v as { from: unknown }).from ?? 'none')} to ${String((v as { to: unknown }).to ?? 'none')}`
    : null;

/** A sentence for people. Unknown actions fall back to their name, so a new kind of entry is never hidden. */
export function describeEntry(action: string, target: string | null, diff: Diff): string {
  const d = diff ?? {};
  const email = typeof d.email === 'string' ? d.email : target;
  switch (action) {
    case 'role.change': {
      const r = d.role as { from?: unknown; to?: unknown } | undefined;
      return `Changed access for ${email}: ${r ? `${roleName(r.from)} to ${roleName(r.to)}` : 'role updated'}`;
    }
    case 'role.bootstrap':
      return `Made ${target} an Admin (listed in ${String(d.reason ?? 'an environment list')})`;
    case 'user.preassign':
      return `Gave ${email} ${roleName(d.role)} access before their first sign-in`;
    case 'user.deactivate':
      return `Deactivated ${email}`;
    case 'user.reactivate':
      return `Reactivated ${email}`;
    case 'user.cleanup':
      return typeof d.skipped === 'string'
        ? `Skipped deleting leftover legacy requester accounts: ${d.skipped}`
        : `Deleted ${String(d.deleted)} leftover legacy requester accounts that were never used`;
    case 'picklist.create':
      return `Added "${String(d.label)}" to ${String(d.list)}`;
    case 'picklist.update': {
      const changes = Object.entries(d)
        .filter(([k]) => k !== 'list')
        .map(([k, v]) => `${k} ${from_to(v) ?? ''}`.trim());
      return `Changed ${String(d.list)} item "${target}": ${changes.join('; ')}`;
    }
    case 'picklist.reorder':
      return `Reordered the ${target} list`;
    case 'function.update':
      return `Edited the ${String(d.function)} Function (${Object.keys(d)
        .filter((k) => k !== 'function')
        .join(', ')})`;
    case 'cycle.create':
      return `Added the quarter ${String(d.label)}`;
    case 'cycle.update':
      return `Changed the quarter ${target}: ${Object.entries(d)
        .map(([k, v]) => `${k} ${from_to(v) ?? ''}`.trim())
        .join('; ')}`;
    case 'status.change': {
      const reason = typeof d.reason === 'string' && d.reason ? ` (${d.reason})` : '';
      return `${target}: ${d.from ? statusName(d.from) : 'New'} to ${statusName(d.to)}${reason}`;
    }
    case 'vote.remove':
      return `Removed their vote on ${target}`;
    case 'legacy.import': {
      const created = typeof d.toCreate === 'number' ? d.toCreate : null;
      const updated = typeof d.toUpdate === 'number' ? d.toUpdate : null;
      return created !== null && updated !== null
        ? `Imported legacy requests (${created} new, ${updated} updated)`
        : 'Imported legacy requests';
    }
    case 'legacy.cleanup':
      return typeof d.skipped === 'string'
        ? `Skipped deleting the real legacy requests: ${d.skipped}`
        : `Deleted ${String(d.requestsDeleted)} real legacy requests`;
    case 'ai.settings':
      return `Changed AI settings: ${Object.entries(d)
        .map(([k, v]) => `${k} ${from_to(v) ?? ''}`.trim())
        .join('; ')}`;
    case 'audit.export':
      return `Exported the audit log (${String(d.rows)} rows)`;
    default:
      return action;
  }
}

const toEntry = (r: Row): AuditEntry => ({
  id: r.id,
  at: r.at.toISOString(),
  actor: r.actor_email ? { name: r.actor_name, email: r.actor_email } : null,
  action: r.action,
  summary: describeEntry(r.action, r.target, r.diff as Diff),
  target: r.target,
  details: r.diff,
});

export async function listAudit(prisma: PrismaClient, q: AuditQuery): Promise<AuditList> {
  const rows = filtered(q);
  const [page, count, actions] = await Promise.all([
    prisma.$queryRaw<Row[]>(
      Prisma.sql`SELECT * FROM (${rows}) f ORDER BY f.at DESC, f.id DESC LIMIT ${AUDIT_PAGE_SIZE} OFFSET ${(q.page - 1) * AUDIT_PAGE_SIZE}`,
    ),
    prisma.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`SELECT count(*) AS n FROM (${rows}) f`),
    prisma.$queryRaw<Array<{ action: string }>>(
      Prisma.sql`SELECT DISTINCT action FROM (${entries}) e ORDER BY action`,
    ),
  ]);
  return {
    entries: page.map(toEntry),
    total: Number(count[0]?.n ?? 0),
    page: q.page,
    pageSize: AUDIT_PAGE_SIZE,
    actions: actions.map((a) => a.action),
  };
}

/**
 * Spreadsheets run text that starts with = + - @ as a formula, and request text can be typed by anyone, so such cells
 * get a leading apostrophe. Fields with commas, quotes or line breaks are quoted.
 */
export function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function exportAudit(
  prisma: PrismaClient,
  q: AuditQuery,
  actor: { id: string },
): Promise<{ csv: string; rows: number }> {
  const rows = await prisma.$queryRaw<Row[]>(
    Prisma.sql`SELECT * FROM (${filtered(q)}) f ORDER BY f.at DESC, f.id DESC LIMIT ${AUDIT_EXPORT_MAX + 1}`,
  );
  if (rows.length > AUDIT_EXPORT_MAX) {
    throw new AdminError(
      413,
      `That is more than ${AUDIT_EXPORT_MAX.toLocaleString('en-US')} rows. Narrow the date range and export again.`,
    );
  }
  const lines = [['Time (UTC)', 'Who', 'Action', 'Target', 'What happened', 'Recorded change']].concat(
    rows.map((r) => {
      const e = toEntry(r);
      return [
        e.at,
        e.actor?.email ?? '',
        e.action,
        e.target ?? '',
        e.summary,
        e.details === null ? '' : JSON.stringify(e.details),
      ];
    }),
  );
  // The export is itself an admin action worth recording.
  await prisma.$transaction((tx) =>
    writeAudit(tx, {
      actorId: actor.id,
      action: 'audit.export',
      entity: 'audit_log',
      diff: { rows: rows.length, filters: JSON.parse(JSON.stringify(q)) as Prisma.InputJsonObject },
    }),
  );
  return { csv: `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`, rows: rows.length };
}
