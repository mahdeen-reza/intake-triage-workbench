/**
 * Legacy import (BUILD_SPEC "Legacy data migration", CLAUDE.md "Legacy migration").
 * Dry run first (reads only, returns a report), then commit (one transaction).
 *   - Upsert by legacy_id: reruns update rows instead of duplicating them.
 *   - Once a PM has worked on a row (edits, a decision, publishing, assignment), a rerun keeps the PM's
 *     version and only refreshes legacy_payload (DECISIONS D16).
 *   - Every legacy record imports UNPUBLISHED; ticket-key rows import approved and unassigned;
 *     archive = TRUE imports archived.
 *   - Labels outside the picklists become inactive picklist items (D11).
 *   - Duplicate groups become *suggested* relations; PMs confirm or dismiss them.
 * The report and the audit entry hold counts and legacy IDs only, never names, emails or answers.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import type { RequestStatus } from '../../../lib/schema/request';
import type { ImportReport } from '../../../lib/schema/admin';

export type { ImportReport };
import { legacyReviewReasons } from '../../requests/legacyReview';
import { LegacyFileSchema, type LegacyRecord } from './schema';
import {
  mapLegacyRecord,
  picklistKeys,
  UNKNOWN_REQUESTER_EMAIL,
  type MappedLegacy,
  type PicklistKey,
} from './mapper';

export const IMPORT_REASON = 'Legacy import';

export type ParseResult =
  { ok: true; records: LegacyRecord[] } | { ok: false; issues: Array<{ path: string; message: string }> };

/** Validates the uploaded JSON. Issues carry paths and messages only (no row content is echoed). */
export function parseLegacyFile(input: unknown): ParseResult {
  const result = LegacyFileSchema.safeParse(input);
  if (result.success) {
    const records = [...result.data].sort((a, b) => a.legacy_id.localeCompare(b.legacy_id));
    return { ok: true, records };
  }
  return {
    ok: false,
    issues: result.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}

const pickKey = (k: PicklistKey) => `${k.list}\u0000${k.label}`;

type Existing = {
  id: string;
  legacyId: string | null;
  status: RequestStatus;
  pmTouched: boolean;
  /** Stored values, used to report PM-kept rows as they are (not as the file says). */
  stored: {
    title: string | null;
    businessUnitIds: string[];
    regionIds: string[];
    functionId: string | null;
    confirmedFunctionId: string | null;
  };
};

type Plan = {
  mapped: Array<{ record: LegacyRecord; m: MappedLegacy; existing: Existing | undefined }>;
  missingPicklist: Map<string, { key: PicklistKey; rows: number }>;
  newRequesterEmails: Map<string, string | null>;
  relations: Array<{ from: string; to: string; method: 'ticket_link' | 'legacy'; reason: string }>;
  report: ImportReport;
};

type Db = PrismaClient | Prisma.TransactionClient;

async function loadExisting(db: Db, legacyIds: string[]): Promise<Map<string, Existing>> {
  const rows = await db.request.findMany({
    where: { legacyId: { in: legacyIds } },
    select: {
      id: true,
      legacyId: true,
      status: true,
      title: true,
      businessUnitIds: true,
      regionIds: true,
      functionId: true,
      isPublished: true,
      publicSummary: true,
      assignedPmId: true,
      confirmedFunctionId: true,
      decisionReason: true,
      duplicateOfId: true,
      plannedCycleId: true,
      legacyReviewedAt: true,
      _count: {
        select: {
          fieldChanges: true,
          comments: true,
          // NULL-safe: most PM status changes carry no reason, and NOT (NULL = x) is NULL in SQL.
          statusEvents: { where: { OR: [{ reason: null }, { reason: { not: IMPORT_REASON } }] } },
        },
      },
    },
  });
  return new Map(
    rows.map((r) => [
      r.legacyId!,
      {
        id: r.id,
        legacyId: r.legacyId,
        status: r.status as RequestStatus,
        pmTouched:
          r._count.fieldChanges > 0 ||
          r._count.statusEvents > 0 ||
          r._count.comments > 0 ||
          r.isPublished ||
          r.publicSummary !== null ||
          r.assignedPmId !== null ||
          r.confirmedFunctionId !== null ||
          r.decisionReason !== null ||
          r.duplicateOfId !== null ||
          r.plannedCycleId !== null ||
          r.legacyReviewedAt !== null,
        stored: {
          title: r.title,
          businessUnitIds: r.businessUnitIds,
          regionIds: r.regionIds,
          functionId: r.functionId,
          confirmedFunctionId: r.confirmedFunctionId,
        },
      },
    ]),
  );
}

async function buildPlan(db: Db, records: LegacyRecord[]): Promise<Plan> {
  const picklist = await db.picklistItem.findMany({
    where: { list: { in: ['business_unit', 'region', 'system', 'function'] } },
    select: { id: true, list: true, label: true },
  });
  const ids = new Map(
    picklist.map((p) => [pickKey({ list: p.list as PicklistKey['list'], label: p.label }), p.id]),
  );

  const missingPicklist = new Map<string, { key: PicklistKey; rows: number }>();
  for (const r of records) {
    for (const key of picklistKeys(r)) {
      const k = pickKey(key);
      if (ids.has(k)) continue;
      const entry = missingPicklist.get(k) ?? { key, rows: 0 };
      entry.rows += 1;
      missingPicklist.set(k, entry);
    }
  }
  // Dry run: placeholder ids for not-yet-created items (only their presence matters for the report).
  const resolve = (key: PicklistKey) => ids.get(pickKey(key)) ?? `pending:${pickKey(key)}`;

  const existingByLegacyId = await loadExisting(
    db,
    records.map((r) => r.legacy_id),
  );

  const mapped = records.map((record) => ({
    record,
    m: mapLegacyRecord(record, resolve),
    existing: existingByLegacyId.get(record.legacy_id),
  }));

  const requesterEmails = new Map<string, string | null>();
  for (const { m } of mapped) {
    if (!requesterEmails.has(m.requesterEmail)) requesterEmails.set(m.requesterEmail, m.requesterName);
  }
  const knownUsers = await db.user.findMany({
    where: { email: { in: [...requesterEmails.keys()] } },
    select: { email: true },
  });
  const known = new Set(knownUsers.map((u) => u.email));
  const newRequesterEmails = new Map([...requesterEmails].filter(([email]) => !known.has(email)));

  // Duplicate groups -> suggested relations between every pair (lower legacy id -> higher).
  const groups = new Map<string, LegacyRecord[]>();
  for (const r of records) {
    const g = r.duplicate_group?.trim();
    if (!g) continue;
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  const relations: Plan['relations'] = [];
  for (const [group, members] of groups) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i]!;
        const b = members[j]!;
        const shared = (a.ticket_keys ?? []).filter((k) => (b.ticket_keys ?? []).includes(k));
        relations.push({
          from: a.legacy_id,
          to: b.legacy_id,
          method: shared.length > 0 ? 'ticket_link' : 'legacy',
          reason:
            shared.length > 0
              ? `Legacy duplicate group ${group}: same ticket key ${shared.join(', ')}`
              : `Legacy duplicate group ${group}: identical key objective`,
        });
      }
    }
  }

  const byStatus: ImportReport['byStatus'] = {};
  let needsReview = 0;
  let untitled = 0;
  for (const { m, record, existing } of mapped) {
    // Rows a PM has worked on are kept as stored, so report them as stored.
    const kept = existing?.pmTouched ? existing : null;
    const status = kept ? kept.status : m.request.status;
    const row = kept ? kept.stored : { ...m.request, confirmedFunctionId: null };
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    if (row.title === null) untitled += 1;
    const reasons = legacyReviewReasons({
      status,
      businessUnitIds: row.businessUnitIds,
      regionIds: row.regionIds,
      functionId: row.functionId,
      confirmedFunctionId: row.confirmedFunctionId,
      legacyPayload: record as unknown as Prisma.JsonValue,
    });
    if (reasons.length > 0) needsReview += 1;
  }

  const report: ImportReport = {
    total: records.length,
    toCreate: mapped.filter((x) => !x.existing).length,
    toUpdate: mapped.filter((x) => x.existing && !x.existing.pmTouched).length,
    keptPmEdited: mapped.filter((x) => x.existing?.pmTouched).map((x) => x.record.legacy_id),
    byStatus,
    needsReview,
    untitled,
    newInactivePicklistItems: [...missingPicklist.values()].map(({ key, rows }) => ({
      list: key.list,
      label: key.label,
      rows,
    })),
    newRequesters: newRequesterEmails.size,
    unknownRequesterRows: mapped.filter((x) => !x.m.requesterValid).map((x) => x.record.legacy_id),
    suggestedRelations: relations.length,
  };
  return { mapped, missingPicklist, newRequesterEmails, relations, report };
}

export async function dryRunLegacyImport(
  prisma: PrismaClient,
  records: LegacyRecord[],
): Promise<ImportReport> {
  return (await buildPlan(prisma, records)).report;
}

export async function commitLegacyImport(
  prisma: PrismaClient,
  records: LegacyRecord[],
  actorId: string,
): Promise<ImportReport> {
  return prisma.$transaction(
    async (tx) => {
      // One import at a time: a second admin's commit waits instead of racing on legacy_id.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('legacy-import'))`;

      const plan = await buildPlan(tx, records);

      // 1. Labels outside the picklists -> inactive items (D11), then re-map with real ids.
      if (plan.missingPicklist.size > 0) {
        await tx.picklistItem.createMany({
          data: [...plan.missingPicklist.values()].map(({ key }) => ({
            list: key.list,
            label: key.label,
            isActive: false,
            sort: 1000,
            metadata: { source: 'legacy_import' },
          })),
          skipDuplicates: true,
        });
      }
      const picklist = await tx.picklistItem.findMany({
        where: { list: { in: ['business_unit', 'region', 'system', 'function'] } },
        select: { id: true, list: true, label: true },
      });
      const ids = new Map(
        picklist.map((p) => [pickKey({ list: p.list as PicklistKey['list'], label: p.label }), p.id]),
      );
      const resolve = (key: PicklistKey) => {
        const id = ids.get(pickKey(key));
        if (!id) throw new Error(`picklist item missing after creation: ${key.list}`);
        return id;
      };

      // 2. Requesters: created as employees (sign-in later finds them by email). The placeholder for
      //    unreadable requester values can never sign in (.invalid domain) and is inactive.
      if (plan.newRequesterEmails.size > 0) {
        await tx.user.createMany({
          data: [...plan.newRequesterEmails].map(([email, name]) => ({
            email,
            name,
            role: 'employee' as const,
            isActive: email !== UNKNOWN_REQUESTER_EMAIL,
          })),
          skipDuplicates: true,
        });
      }
      const users = await tx.user.findMany({
        where: { email: { in: [...new Set(plan.mapped.map((x) => x.m.requesterEmail))] } },
        select: { id: true, email: true },
      });
      const userIds = new Map(users.map((u) => [u.email, u.id]));

      // 3. Requests, in legacy_id order so IS-REQ numbers follow the sheet order on first import.
      const requestIds = new Map<string, string>();
      for (const { record, existing } of plan.mapped) {
        const m = mapLegacyRecord(record, resolve);
        const payload = record as unknown as Prisma.InputJsonValue;

        if (existing?.pmTouched) {
          await tx.request.update({ where: { id: existing.id }, data: { legacyPayload: payload } });
          requestIds.set(record.legacy_id, existing.id);
          continue;
        }

        const requesterId = userIds.get(m.requesterEmail);
        if (!requesterId) throw new Error(`requester missing for ${record.legacy_id}`);
        const fields = {
          ...m.request,
          requesterId,
          source: 'legacy' as const,
          isPublished: false,
          legacyPayload: payload,
        };
        const details = { currentState: m.details.currentState, systemIds: m.details.systemIds };

        if (existing) {
          await tx.request.update({
            where: { id: existing.id },
            data: { ...fields, details: { upsert: { create: details, update: details } } },
          });
          if (existing.status !== m.request.status) {
            await tx.statusEvent.create({
              data: {
                requestId: existing.id,
                fromStatus: existing.status,
                toStatus: m.request.status,
                actorId,
                reason: IMPORT_REASON,
              },
            });
          }
          requestIds.set(record.legacy_id, existing.id);
        } else {
          const created = await tx.request.create({
            data: { ...fields, details: { create: details } },
            select: { id: true },
          });
          await tx.statusEvent.create({
            data: {
              requestId: created.id,
              fromStatus: null,
              toStatus: m.request.status,
              actorId,
              reason: IMPORT_REASON,
            },
          });
          requestIds.set(record.legacy_id, created.id);
        }
      }

      // 4. Suggested relations. A PM decision (confirmed / dismissed) is never overwritten. PMs can store a pair
      // in either direction, so look both ways before creating one.
      for (const rel of plan.relations) {
        const requestId = requestIds.get(rel.from)!;
        const relatedId = requestIds.get(rel.to)!;
        const current = await tx.requestRelation.findMany({
          where: {
            OR: [
              { requestId, relatedId },
              { requestId: relatedId, relatedId: requestId },
            ],
          },
          select: { id: true, status: true },
        });
        if (current.length === 0) {
          await tx.requestRelation.create({
            data: { requestId, relatedId, method: rel.method, reason: rel.reason, status: 'suggested' },
          });
        } else if (current.every((c) => c.status === 'suggested')) {
          await tx.requestRelation.updateMany({
            where: { id: { in: current.map((c) => c.id) } },
            data: { method: rel.method, reason: rel.reason },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          actorId,
          action: 'legacy.import',
          entity: 'request',
          entityId: null,
          diff: plan.report as unknown as Prisma.InputJsonValue,
        },
      });
      return plan.report;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}
