/**
 * Invented demo requests (DECISIONS D8), loaded only when SEED_DEMO_DATA=true (local dev).
 * Idempotent: skipped entirely once any demo request exists.
 */
import fs from 'node:fs';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@prisma/client';
import { DEMO_USERS } from '../auth/demoUsers';
import { PRIVATE_FIELD_NAMES, REQUEST_STATUSES, REQUEST_TYPES, TIMING_KINDS } from '../../lib/schema/request';

const DemoRequestSchema = z.object({
  key: z.string(),
  title: z.string(),
  type: z.enum(REQUEST_TYPES),
  existing_work_ref: z.string().nullable(),
  existing_work_unknown: z.boolean(),
  business_units: z.array(z.string()),
  regions: z.array(z.string()),
  department: z.string().nullable(),
  problem: z.string(),
  desired_outcome: z.string(),
  expected_benefit: z.string(),
  private_fields: z.array(z.enum(PRIVATE_FIELD_NAMES)),
  function: z.string().nullable(),
  timing_kind: z.enum(TIMING_KINDS),
  target_cycle: z.string().nullable(),
  target_date: z.iso.date().nullable(),
  timing_reason: z.string().nullable(),
  requester_email: z.string(),
  status: z.enum(REQUEST_STATUSES),
  confirmed_function: z.string().nullable(),
  assigned_pm_email: z.string().nullable(),
  public_summary: z.string().nullable(),
  is_published: z.boolean(),
  votes_from: z.array(z.string()),
  needs_info_question: z.string().nullable(),
});
const DemoFileSchema = z.object({ requests: z.array(DemoRequestSchema) });

export async function seedDemoData(prisma: PrismaClient, file: string): Promise<{ requestsCreated: number }> {
  const { requests } = DemoFileSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));

  const users = new Map<string, string>();
  for (const demo of DEMO_USERS) {
    const user = await prisma.user.upsert({
      where: { email: demo.email },
      create: { email: demo.email, name: demo.name, department: demo.department, role: demo.role },
      update: {},
    });
    users.set(demo.email, user.id);
  }
  const demoUserIds = [...users.values()];
  if ((await prisma.request.count({ where: { requesterId: { in: demoUserIds }, source: 'portal' } })) > 0) {
    return { requestsCreated: 0 };
  }

  const picklists = await prisma.picklistItem.findMany({ select: { id: true, list: true, label: true } });
  const pick = (list: string, label: string) => {
    const item = picklists.find((p) => p.list === list && p.label === label);
    if (!item) throw new Error(`Demo seed: unknown ${list} "${label}"`);
    return item.id;
  };
  const cycles = await prisma.planningCycle.findMany({ select: { id: true, label: true } });
  const cycle = (label: string) => {
    const c = cycles.find((x) => x.label === label);
    if (!c) throw new Error(`Demo seed: unknown planning cycle "${label}"`);
    return c.id;
  };
  const user = (email: string) => {
    const id = users.get(email);
    if (!id) throw new Error(`Demo seed: ${email} is not a demo user`);
    return id;
  };

  const refByKey = new Map<string, string>();
  const pmId = user('demo.pm@example.com');

  await prisma.$transaction(async (tx) => {
    for (const d of requests) {
      const requesterId = user(d.requester_email);
      const submittedAt = new Date();
      const answers = {
        title: d.title,
        type: d.type,
        existing_work_ref: d.existing_work_ref ? (refByKey.get(d.existing_work_ref) ?? d.existing_work_ref) : null,
        existing_work_unknown: d.existing_work_unknown,
        business_units: d.business_units,
        regions: d.regions,
        department: d.department,
        problem: d.problem,
        desired_outcome: d.desired_outcome,
        expected_benefit: d.expected_benefit,
        private_fields: d.private_fields,
        function: d.function ?? 'Not sure',
        timing_kind: d.timing_kind,
        target_cycle: d.target_cycle,
        target_date: d.target_date,
        timing_reason: d.timing_reason,
      };
      const data: Prisma.RequestUncheckedCreateInput = {
        title: d.title,
        type: d.type,
        existingWorkRef: answers.existing_work_ref,
        existingWorkUnknown: d.existing_work_unknown,
        businessUnitIds: d.business_units.map((l) => pick('business_unit', l)),
        regionIds: d.regions.map((l) => pick('region', l)),
        departmentId: d.department ? pick('department', d.department) : null,
        problem: d.problem,
        desiredOutcome: d.desired_outcome,
        expectedBenefit: d.expected_benefit,
        privateFields: d.private_fields,
        functionId: d.function ? pick('function', d.function) : null,
        timingKind: d.timing_kind,
        targetCycleId: d.target_cycle ? cycle(d.target_cycle) : null,
        targetDate: d.target_date ? new Date(d.target_date) : null,
        timingReason: d.timing_reason,
        requesterId,
        submittedAt,
        status: d.status,
        confirmedFunctionId: d.confirmed_function ? pick('function', d.confirmed_function) : null,
        assignedPmId: d.assigned_pm_email ? user(d.assigned_pm_email) : null,
        publicSummary: d.public_summary,
        isPublished: d.is_published,
        publishedAt: d.is_published ? submittedAt : null,
        publishedById: d.is_published ? pmId : null,
        source: 'portal',
      };
      const created = await tx.request.create({ data, select: { id: true, refCode: true } });
      refByKey.set(d.key, created.refCode);

      await tx.requestOriginal.create({ data: { requestId: created.id, answers, submittedAt } });
      await tx.statusEvent.create({
        data: { requestId: created.id, fromStatus: 'draft', toStatus: 'submitted', actorId: requesterId },
      });
      if (d.status !== 'submitted') {
        await tx.statusEvent.create({
          data: { requestId: created.id, fromStatus: 'submitted', toStatus: d.status, actorId: pmId },
        });
      }
      if (d.needs_info_question) {
        await tx.comment.create({
          data: { requestId: created.id, authorId: pmId, body: d.needs_info_question, visibility: 'requester' },
        });
      }
      if (d.votes_from.length > 0) {
        await tx.vote.createMany({ data: d.votes_from.map((email) => ({ requestId: created.id, userId: user(email) })) });
      }
    }
  });
  return { requestsCreated: requests.length };
}
