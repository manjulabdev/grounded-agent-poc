import Anthropic from '@anthropic-ai/sdk';

export type ModelMessage = Anthropic.Beta.BetaMessage;
export type MessageParam = Anthropic.Beta.BetaMessageParam;

export interface ModelRequest {
  system: string;
  messages: MessageParam[];
  tools: Anthropic.Beta.BetaTool[];
}

/** The one call the agent makes. Lets tests and CI swap in the offline model. */
export interface LlmClient {
  readonly name: string;
  create(req: ModelRequest): Promise<ModelMessage>;
}

/**
 * Claude through the official SDK. Credentials come from the environment
 * (ANTHROPIC_API_KEY, or a profile from `ant auth login`).
 *
 * Server-side fallbacks are on: if a safety classifier declines a request,
 * the API retries it on a fallback model inside the same call.
 */
export class ClaudeClient implements LlmClient {
  private readonly client = new Anthropic();

  constructor(readonly name: string) {}

  async create(req: ModelRequest): Promise<ModelMessage> {
    return this.client.beta.messages.create({
      model: this.name,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      // Tools and system prompt never change between calls, so they form a cacheable prefix.
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      tools: req.tools,
      messages: req.messages,
    });
  }
}
