/**
 * The runtime switches in front of every AI job: the admin's on/off switches (global and per call) and the monthly call
 * budget. The deployment's AI_ENABLED is the master switch and is checked before this exists at all; these can only turn
 * AI down. Settings and the month's count are cached and refreshed after an admin saves and once a minute, so a change
 * takes effect without a redeploy.
 */
import type { PrismaClient } from '@prisma/client';
import {
  AI_CALL_KINDS,
  UpdateAiSettingsBodySchema,
  type AiCallKind,
  type AiSettings,
  type AiUsageState,
} from '../../lib/schema/admin';
import type { Env } from '../../lib/env';
import type { Logger } from '../../lib/logger';

const KEY = 'ai';
const WARN_AT = 0.8;

export const monthOf = (d: Date) => d.toISOString().slice(0, 7);

export const defaultAiSettings = (env: Pick<Env, 'AI_MONTHLY_CALL_BUDGET'>): AiSettings => ({
  enabled: true,
  calls: { summary: true, related: true, function: true },
  monthlyBudget: Math.max(1, env.AI_MONTHLY_CALL_BUDGET),
});

/** The stored settings over the defaults. A damaged or missing row falls back to the defaults, never to "off". */
export async function loadAiSettings(
  prisma: PrismaClient,
  env: Pick<Env, 'AI_MONTHLY_CALL_BUDGET'>,
): Promise<AiSettings> {
  const defaults = defaultAiSettings(env);
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const parsed = UpdateAiSettingsBodySchema.safeParse(row?.value);
  if (!parsed.success) return defaults;
  const v = parsed.data;
  return {
    enabled: v.enabled ?? defaults.enabled,
    calls: {
      ...defaults.calls,
      ...Object.fromEntries(Object.entries(v.calls ?? {}).filter(([, on]) => on !== undefined)),
    },
    monthlyBudget: v.monthlyBudget ?? defaults.monthlyBudget,
  };
}

export async function saveAiSettings(
  tx: Pick<PrismaClient, 'appSetting'>,
  settings: AiSettings,
  actorId: string,
): Promise<void> {
  await tx.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: settings, updatedBy: actorId },
    update: { value: settings, updatedBy: actorId },
  });
}

export function usageState(calls: number, budget: number, month: string): AiUsageState {
  const percent = budget > 0 ? Math.floor((calls / budget) * 100) : 100;
  return {
    month,
    calls,
    budget,
    percent,
    level: calls >= budget ? 'exhausted' : calls >= budget * WARN_AT ? 'warning' : 'ok',
  };
}

export async function loadUsage(
  prisma: PrismaClient,
  budget: number,
  now = new Date(),
): Promise<AiUsageState> {
  const month = monthOf(now);
  const row = await prisma.aiUsage.findUnique({ where: { month } });
  return usageState(row?.calls ?? 0, budget, month);
}

export class AiGate {
  private settings: AiSettings;
  private usage: { month: string; calls: number };
  private warned = new Set<string>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Pick<Env, 'AI_MONTHLY_CALL_BUDGET'>,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.settings = defaultAiSettings(env);
    this.usage = { month: monthOf(now()), calls: 0 };
  }

  /** Load the settings and this month's count, then keep them fresh. */
  async start(refreshMs = 60_000): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), refreshMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    this.settings = await loadAiSettings(this.prisma, this.env);
    const month = monthOf(this.now());
    const row = await this.prisma.aiUsage.findUnique({ where: { month } });
    this.usage = { month, calls: row?.calls ?? 0 };
  }

  /** AI may run at all: switched on, and this month's budget is not used up. */
  get enabled(): boolean {
    return this.settings.enabled && this.state.level !== 'exhausted';
  }

  get state(): AiUsageState {
    const month = monthOf(this.now());
    return usageState(this.usage.month === month ? this.usage.calls : 0, this.settings.monthlyBudget, month);
  }

  /** The calls an admin has switched off (all of them while AI as a whole is off). */
  get disabledKinds(): AiCallKind[] {
    return AI_CALL_KINDS.filter((k) => !this.settings.calls[k]);
  }

  allows(kind: AiCallKind): boolean {
    return this.enabled && this.settings.calls[kind];
  }

  /** Count one model call, and say so in the log when the budget reaches 80% and 100%. */
  async recordCall(): Promise<void> {
    const month = monthOf(this.now());
    if (this.usage.month !== month) this.usage = { month, calls: 0 };
    this.usage.calls += 1;
    await this.prisma.$executeRaw`
      INSERT INTO ai_usage (month, calls, updated_at) VALUES (${month}, 1, now())
      ON CONFLICT (month) DO UPDATE SET calls = ai_usage.calls + 1, updated_at = now()`;
    const { level, calls, budget } = this.state;
    for (const [lvl, text] of [
      ['warning', 'AI monthly budget is at 80%'],
      ['exhausted', 'AI monthly budget is used up: AI jobs are paused until next month or a higher budget'],
    ] as const) {
      const reached = lvl === 'warning' ? level !== 'ok' : level === 'exhausted';
      const key = `${month}:${lvl}`;
      if (reached && !this.warned.has(key)) {
        this.warned.add(key);
        this.logger.warn({ month, calls, budget }, text);
      }
    }
  }
}
