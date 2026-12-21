import pino from 'pino';

/** Structured JSON logs to stdout (the platform collects them). */
export function createLogger(level: string = process.env.LOG_LEVEL ?? 'info') {
  return pino({ level, base: { service: 'is-intake' } });
}

export type Logger = ReturnType<typeof createLogger>;
