import { z } from 'zod';
import { FUNCTION_SUGGESTIONS_PER_HOUR } from './schema/submit';

/**
 * Runtime configuration, validated once at boot. Names match .env.example and docker-compose.yaml.
 * Dev identity (DEV_USER_EMAIL / dev switcher) is ONLY possible when NODE_ENV is exactly
 * "development" or "test"; anything else (including blank) is treated as production.
 */
const boolString = z
  .enum(['true', 'false', ''])
  .default('false')
  .transform((v) => v === 'true');

const EnvSchema = z.object({
  NODE_ENV: z.string().default('production'),
  DATABASE_URL: z.string({ error: 'DATABASE_URL is required' }).min(1, 'DATABASE_URL is required'),
  ALLOWED_EMAIL_DOMAIN: z
    .string()
    .default('example.com')
    .transform((v) => v.trim().toLowerCase() || 'example.com'),
  /** A locked secret in production. */
  BOOTSTRAP_ADMINS: z.string().default(''),
  /** Same effect as BOOTSTRAP_ADMINS, in a separate variable so more people can be added without touching it. */
  EXTRA_ADMINS: z.string().default(''),
  DEV_USER_EMAIL: z.string().default(''),
  /** Local dev only: load the invented demo users and requests (seed/demo). Off in production. */
  SEED_DEMO_DATA: boolString,
  AI_ENABLED: boolString,
  AI_PROVIDER: z.string().default(''),
  AI_MODEL: z.string().default(''),
  /** At start, queue AI for at most this many of the newest active portal requests that lack current insights. */
  AI_BACKFILL_LIMIT: z.coerce.number().int().nonnegative().default(50),
  AI_MONTHLY_CALL_BUDGET: z.coerce.number().int().nonnegative().default(5000),
  /** How often one person may ask for a Function suggestion on the form. Raise it for a demo, then put it back. */
  AI_SUGGESTIONS_PER_HOUR: z.coerce.number().int().positive().default(FUNCTION_SUGGESTIONS_PER_HOUR),
  /** Anthropic only (AI_PROVIDER=anthropic). The key is a secret: set it in the deployment platform, never in the repo. */
  ANTHROPIC_API_KEY: z.string().default(''),
  /** How much Claude thinks before answering. Empty: the model's default. 'low' is faster and cheaper. */
  ANTHROPIC_EFFORT: z.enum(['', 'low', 'medium', 'high']).default(''),
  ANTHROPIC_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(60),
  /** Bedrock only (AI_PROVIDER=bedrock). The key is a secret: set it in the deployment platform, never in the repo. */
  AWS_REGION: z.string().default('us-east-1'),
  AWS_BEARER_TOKEN_BEDROCK: z.string().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof EnvSchema> & {
  devAuth: boolean;
  bootstrapAdmins: string[];
  extraAdmins: string[];
  /** Listed admin entries that are not an email in ALLOWED_EMAIL_DOMAIN (a typo never signs in). Count only. */
  invalidAdminEntries: number;
};

const emailList = (value: string) =>
  value
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = result.data;
  const bootstrapAdmins = emailList(env.BOOTSTRAP_ADMINS);
  const extraAdmins = emailList(env.EXTRA_ADMINS);
  const valid = new RegExp(`^[^@\\s]+@${env.ALLOWED_EMAIL_DOMAIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return {
    ...env,
    devAuth: env.NODE_ENV === 'development' || env.NODE_ENV === 'test',
    bootstrapAdmins,
    extraAdmins,
    invalidAdminEntries: [...bootstrapAdmins, ...extraAdmins].filter((e) => !valid.test(e)).length,
  };
}
