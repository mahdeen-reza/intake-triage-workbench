/** A model backend. Everything else in src/lib/ai is provider-agnostic; swap providers via AI_PROVIDER. */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
}

export interface AiCompletionRequest {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
}

export interface AiCompletionResult {
  text: string;
}

/**
 * The model could not be reached (service down, model still downloading, rate limited). Not the model's fault and
 * not the request's: the job queue retries later instead of recording a failed insight.
 */
export class AiUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AiUnavailableError';
  }
}

/** Only request content goes to the model: never names, emails or sponsor details (BUILD_SPEC guardrail 4). */
export interface SummaryInput {
  title: string | null;
  type: string | null;
  problem: string | null;
  desiredOutcome: string | null;
  expectedBenefit: string | null;
  timing: string | null;
  timingReason: string | null;
  existingWorkRef: string | null;
}

export interface RelatedCandidate {
  ref: string;
  title: string | null;
  problem: string | null;
  desiredOutcome: string | null;
  ticketKeys: string[];
}

export interface RelatedInput {
  subject: RelatedCandidate;
  candidates: RelatedCandidate[];
}

/** What the model sees for Function routing: the request's own words and the PM-owned Function definitions. */
export interface FunctionInput {
  request: Pick<SummaryInput, 'title' | 'type' | 'problem' | 'desiredOutcome' | 'expectedBenefit'>;
  functions: Array<{
    name: string;
    definition: string | null;
    examples: string[];
    confusedWith: string | null;
  }>;
}
