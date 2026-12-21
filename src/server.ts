import { createApp } from './app';
import { loadEnv } from './lib/env';
import { createLogger } from './lib/logger';
import { prisma } from './lib/db';
import { runStartupSeed } from './server/seed';
import { createAiProvider } from './lib/ai';
import { enqueueMissingInsights, noAiJobs, startAiJobs, type AiJobs } from './server/ai/jobs';

const PORT = 8000; // Container contract: EXPOSE 8000, compose ports ["8000"].

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);

async function main() {
  // Reference data (picklists, planning cycles) must exist before the first request.
  await runStartupSeed(prisma, env, logger);

  // AI is optional: a bad AI setting or queue failure is logged and the app runs with AI off.
  let aiJobs: AiJobs = noAiJobs;
  let aiModel = '';
  try {
    const provider = createAiProvider(env);
    if (provider) {
      aiModel = provider.model;
      aiJobs = await startAiJobs({ env, prisma, provider, logger });
      logger.info({ provider: provider.name, model: provider.model }, 'ai jobs started');
    }
  } catch (err) {
    logger.error({ err: { message: (err as Error).message } }, 'AI could not start; continuing with AI off');
  }

  const app = createApp({ env, prisma, logger, aiJobs });
  const server = app.listen(PORT, '0.0.0.0', (err?: Error) => {
    if (err) {
      logger.fatal({ err: { message: err.message } }, 'could not start the server');
      process.exit(1);
    }
    logger.info(
      {
        port: PORT,
        nodeEnv: env.NODE_ENV,
        devAuth: env.devAuth,
        aiEnabled: env.AI_ENABLED,
        // Counts only (never the emails): confirm BOOTSTRAP_ADMINS and EXTRA_ADMINS reached the container.
        bootstrapAdmins: env.bootstrapAdmins.length,
        extraAdmins: env.extraAdmins.length,
        // Entries that are not an email in ALLOWED_EMAIL_DOMAIN can never sign in: a typo shows up here.
        invalidAdminEntries: env.invalidAdminEntries,
        seedDemoData: env.SEED_DEMO_DATA,
      },
      'server listening',
    );
    if (env.devAuth)
      logger.warn('Dev identity is ON (NODE_ENV=%s). Never run like this in production.', env.NODE_ENV);
  });

  if (aiJobs.enabled) {
    void enqueueMissingInsights(prisma, aiJobs, { model: aiModel, limit: env.AI_BACKFILL_LIMIT })
      .then((queued) => logger.info({ queued }, 'queued AI insights for requests without them'))
      .catch((err: Error) => logger.error({ err: { message: err.message } }, 'AI backfill failed'));
  }

  function shutdown(signal: string) {
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      void aiJobs
        .stop()
        .catch(() => undefined)
        .then(() => prisma.$disconnect())
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: Error) => {
  logger.fatal({ err: { name: err.name, message: err.message } }, 'startup failed');
  process.exit(1);
});
