import {
  AiUnavailableError,
  type AiCompletionRequest,
  type AiCompletionResult,
  type AiProvider,
} from '../types';

export interface BedrockConfig {
  region: string;
  /** Model ID or inference profile ID, e.g. an Anthropic Claude model enabled for the account. */
  model: string;
  /** Bedrock API key (sent as a bearer token). */
  apiKey: string;
  timeoutMs?: number;
}

/**
 * AWS Bedrock via the Converse API, which has one request shape for every model family.
 * Uses a Bedrock API key so no AWS SDK is needed. If SRE issues IAM credentials instead, replace `complete`
 * with the SDK's ConverseCommand; the AiProvider contract does not change.
 */
export class BedrockProvider implements AiProvider {
  readonly name = 'bedrock';
  readonly model: string;

  constructor(
    private readonly config: BedrockConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.model = config.model;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const url = `https://bedrock-runtime.${this.config.region}.amazonaws.com/model/${encodeURIComponent(this.config.model)}/converse`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.apiKey}` },
        body: JSON.stringify({
          system: [{ text: request.system }],
          messages: [{ role: 'user', content: [{ text: request.user }] }],
          inferenceConfig: { maxTokens: request.maxTokens ?? 1024, temperature: request.temperature ?? 0.1 },
        }),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 30_000),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError')
        throw new Error('Bedrock request timed out', { cause: err });
      throw new AiUnavailableError('Bedrock is not reachable', { cause: err });
    }
    // Status only in errors: the body can echo request content. Throttling and server errors are worth retrying.
    if (response.status === 429 || response.status >= 500) {
      throw new AiUnavailableError(`Bedrock unavailable (status ${response.status})`);
    }
    if (!response.ok) throw new Error(`Bedrock request failed with status ${response.status}`);
    const body = (await response.json()) as {
      output?: { message?: { content?: { text?: string }[] } };
    };
    const text = body.output?.message?.content?.map((c) => c.text ?? '').join('') ?? '';
    if (!text) throw new Error('Bedrock returned no text');
    return { text };
  }
}
