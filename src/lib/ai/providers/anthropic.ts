import {
  AiUnavailableError,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiProvider,
} from '../types';

export const ANTHROPIC_EFFORTS = ['low', 'medium', 'high'] as const;
export type AnthropicEffort = (typeof ANTHROPIC_EFFORTS)[number];

export interface AnthropicConfig {
  /** Claude API model ID, e.g. claude-haiku-5-5. */
  model: string;
  /** Anthropic API key (sent as x-api-key). A secret: set it in the deployment platform, never in the repo. */
  apiKey: string;
  /** How much the model thinks before answering. Unset: the model's own default (medium for Haiku 5.5). */
  effort?: AnthropicEffort;
  baseUrl?: string;
  timeoutMs?: number;
}

/** Latest API version at the time of writing. It removed temperature, top_p and top_k, so none are sent. */
const API_VERSION = '2026-10-21';
/**
 * Current Claude models think before they answer, and thinking tokens count toward max_tokens. Our answers are short,
 * but a small limit could be used up by thinking and leave no text, so never ask for less than this.
 */
const MIN_OUTPUT_TOKENS = 4096;

type ContentBlock = { type: string; text?: string };

/**
 * Anthropic's Messages API, called directly with fetch (no SDK). Claude Haiku 5.5 does not accept `temperature`, so the
 * request's temperature is deliberately ignored; the prompts and the checks in code keep the output in line.
 */
export class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  readonly model: string;

  constructor(
    private readonly config: AnthropicConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.model = config.model;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const url = `${(this.config.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.config.apiKey,
          'anthropic-version': API_VERSION,
        },
        body: JSON.stringify({
          model: this.config.model,
          max_tokens: Math.max(request.maxTokens ?? 1024, MIN_OUTPUT_TOKENS),
          system: request.system,
          messages: [{ role: 'user', content: request.user }],
          ...(this.config.effort ? { output_config: { effort: this.config.effort } } : {}),
        }),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 60_000),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError')
        throw new Error('Anthropic request timed out', { cause: err });
      throw new AiUnavailableError('Anthropic is not reachable', { cause: err });
    }
    // Rate limits, overload (529) and server errors are worth retrying later.
    if (response.status === 429 || response.status >= 500) {
      throw new AiUnavailableError(`Anthropic unavailable (status ${response.status})`);
    }
    if (!response.ok) {
      // Status and Anthropic's error type only: the message can echo request content.
      const type = await response
        .json()
        .then((b: { error?: { type?: unknown } }) =>
          typeof b.error?.type === 'string' ? b.error.type : null,
        )
        .catch(() => null);
      throw new Error(`Anthropic request failed with status ${response.status}${type ? ` (${type})` : ''}`);
    }
    const body = (await response.json()) as { content?: ContentBlock[]; stop_reason?: string };
    if (body.stop_reason === 'refusal') throw new Error('Anthropic declined the request');
    // Select blocks by type: thinking blocks can come first.
    const text = (body.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('');
    if (!text) {
      throw new Error(
        body.stop_reason === 'max_tokens'
          ? 'Anthropic ran out of output tokens before it wrote an answer'
          : 'Anthropic returned no text',
      );
    }
    return { text };
  }
}
