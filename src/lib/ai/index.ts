import type { Env } from '../env';
import { AnthropicProvider } from './providers/anthropic';
import { BedrockProvider } from './providers/bedrock';
import { MockProvider } from './providers/mock';
import type { AiProvider } from './types';

export * from './guardrails';
export * from './phrases';
export * from './runner';
export * from './schemas';
export * from './types';
export { MockProvider } from './providers/mock';
export { AnthropicProvider, ANTHROPIC_EFFORTS } from './providers/anthropic';
export { BedrockProvider } from './providers/bedrock';
export { CountingProvider } from './providers/counting';
export { SUMMARY_PROMPT_VERSION, SUMMARY_SYSTEM_PROMPT } from './prompts/summary.v2';
export { FUNCTION_PROMPT_VERSION, FUNCTION_SYSTEM_PROMPT } from './prompts/function.v1';
export { RELATED_PROMPT_VERSION, RELATED_SYSTEM_PROMPT } from './prompts/related.v3';

type AiEnv = Pick<
  Env,
  | 'AI_ENABLED'
  | 'AI_PROVIDER'
  | 'AI_MODEL'
  | 'AWS_REGION'
  | 'AWS_BEARER_TOKEN_BEDROCK'
  | 'ANTHROPIC_API_KEY'
  | 'ANTHROPIC_EFFORT'
  | 'ANTHROPIC_TIMEOUT_SECONDS'
>;

/** Returns null when AI is off, so callers skip AI work and the app runs on original answers and rules. */
export function createAiProvider(env: AiEnv): AiProvider | null {
  if (!env.AI_ENABLED) return null;
  switch (env.AI_PROVIDER) {
    case 'mock':
      return new MockProvider();
    case 'bedrock':
      if (!env.AI_MODEL) throw new Error('AI_MODEL is required when AI_PROVIDER=bedrock');
      if (!env.AWS_BEARER_TOKEN_BEDROCK) {
        throw new Error('AWS_BEARER_TOKEN_BEDROCK is required when AI_PROVIDER=bedrock');
      }
      return new BedrockProvider({
        region: env.AWS_REGION,
        model: env.AI_MODEL,
        apiKey: env.AWS_BEARER_TOKEN_BEDROCK,
      });
    case 'anthropic':
      if (!env.AI_MODEL) throw new Error('AI_MODEL is required when AI_PROVIDER=anthropic');
      if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic');
      return new AnthropicProvider({
        model: env.AI_MODEL,
        apiKey: env.ANTHROPIC_API_KEY,
        effort: env.ANTHROPIC_EFFORT || undefined,
        timeoutMs: env.ANTHROPIC_TIMEOUT_SECONDS * 1000,
      });
    default:
      throw new Error(
        `AI_ENABLED=true needs AI_PROVIDER set to "mock", "anthropic" or "bedrock" (got "${env.AI_PROVIDER}")`,
      );
  }
}
