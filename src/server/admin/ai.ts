import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../lib/env';
import {
  AI_CALL_KINDS,
  type AiAdminState,
  type AiSettings,
  type UpdateAiSettingsBody,
} from '../../lib/schema/admin';
import type { AiJobs } from '../ai/jobs';
import { loadAiSettings, loadUsage, saveAiSettings } from '../ai/gate';
import { writeAudit } from './audit';

type Actor = { id: string };

export async function loadAiAdminState(prisma: PrismaClient, env: Env, jobs: AiJobs): Promise<AiAdminState> {
  const settings = await loadAiSettings(prisma, env);
  const usage = await loadUsage(prisma, settings.monthlyBudget);
  let reason: string | null = null;
  if (!env.AI_ENABLED) reason = 'AI is switched off for this deployment (AI_ENABLED).';
  else if (!settings.enabled) reason = 'An admin has switched AI off.';
  else if (usage.level === 'exhausted')
    reason = `This month's budget of ${usage.budget} calls is used up. AI resumes next month, or raise the budget.`;
  return {
    env: { enabled: env.AI_ENABLED, provider: env.AI_PROVIDER || 'none', model: env.AI_MODEL || 'none' },
    settings,
    usage,
    running: env.AI_ENABLED && jobs.enabled,
    reason,
  };
}

/** Admins can only turn AI down: the deployment's AI_ENABLED decides whether it exists at all. */
export async function updateAiSettings(
  prisma: PrismaClient,
  env: Env,
  jobs: AiJobs,
  body: UpdateAiSettingsBody,
  actor: Actor,
): Promise<AiAdminState> {
  const before = await loadAiSettings(prisma, env);
  const after: AiSettings = {
    enabled: body.enabled ?? before.enabled,
    calls: {
      ...before.calls,
      ...Object.fromEntries(Object.entries(body.calls ?? {}).filter(([, v]) => v !== undefined)),
    },
    monthlyBudget: body.monthlyBudget ?? before.monthlyBudget,
  };

  const diff: Record<string, { from: boolean | number; to: boolean | number }> = {};
  if (after.enabled !== before.enabled) diff.enabled = { from: before.enabled, to: after.enabled };
  for (const k of AI_CALL_KINDS) {
    if (after.calls[k] !== before.calls[k]) diff[k] = { from: before.calls[k], to: after.calls[k] };
  }
  if (after.monthlyBudget !== before.monthlyBudget) {
    diff.monthlyBudget = { from: before.monthlyBudget, to: after.monthlyBudget };
  }

  if (Object.keys(diff).length > 0) {
    await prisma.$transaction(async (tx) => {
      await saveAiSettings(tx, after, actor.id);
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'ai.settings',
        entity: 'app_setting',
        entityId: null,
        diff,
      });
    });
    await jobs.refreshSettings();
  }
  return loadAiAdminState(prisma, env, jobs);
}
