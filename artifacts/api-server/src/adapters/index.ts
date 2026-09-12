import {
  AtsCheckResponseSchema,
  GenerateResponseSchema,
  ParseJobDescriptionResponseSchema,
  ProviderErrorSchema,
  ProviderSchema,
  type AtsCheckRequest,
  type AtsCheckResponse,
  type GenerateRequest,
  type GenerateResponse,
  type ParseJobDescriptionRequest,
  type ParseJobDescriptionResponse,
  type Provider,
  type ProviderError,
} from "@workspace/api-zod";
import { providerError, restrictProviderError } from "./errors";
import {
  AnthropicAdapter,
  AnthropicTransport,
  createAnthropicAdapter,
  createAnthropicTransport,
  type AnthropicAdapterOptions,
  type AnthropicMessagesRequest,
  type AnthropicTransportOptions,
} from "./anthropic";
import {
  createGeminiAdapter,
  createGeminiTransport,
  GeminiAdapter,
  GeminiTransport,
  type GeminiAdapterOptions,
  type GeminiGenerateRequest,
  type GeminiTransportOptions,
} from "./gemini";
import {
  createMistralAdapter,
  createMistralTransport,
  MistralAdapter,
  MistralTransport,
  type MistralAdapterOptions,
  type MistralCompletionRequest,
  type MistralTransportOptions,
} from "./mistral";
import {
  createOpenAIAdapter,
  createOpenAITransport,
  OpenAIAdapter,
  OpenAITransport,
  type OpenAIAdapterOptions,
  type OpenAICompletionRequest,
  type OpenAITransportOptions,
} from "./openai";
import {
  createOpenCodeGoAdapter,
  createOpenCodeGoTransport,
  OpenCodeGoAdapter,
  OpenCodeGoTransport,
  type OpenCodeGoAdapterOptions,
  type OpenCodeGoCompletionRequest,
  type OpenCodeGoTransportOptions,
} from "./opencode-go";

/**
 * A provider adapter is intentionally independent of HTTP and persistence.
 * The request is already validated by the route and is used only for the
 * duration of the provider operation.
 */
export interface ProviderAdapter {
  readonly provider: Provider;
  parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<unknown> | unknown;
  generate(request: GenerateRequest): Promise<unknown> | unknown;
  checkAts(request: AtsCheckRequest): Promise<unknown> | unknown;
}

export interface ProviderAdapters {
  parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse>;
  generate(request: GenerateRequest): Promise<GenerateResponse>;
  checkAts(request: AtsCheckRequest): Promise<AtsCheckResponse>;
}

/**
 * Keep the configured provider inventory beside the factory that registers it.
 * Tests can derive their provider matrices from this inventory instead of
 * silently becoming stale when a provider is added.
 */
export const CONFIGURED_PROVIDERS = [
  "openai",
  "anthropic",
  "gemini",
  "mistral",
  "opencode-go",
] as const satisfies readonly Provider[];

export type ConfiguredProvider = (typeof CONFIGURED_PROVIDERS)[number];

export type ConfiguredProviderAdapterOptions = {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
};

export function createConfiguredProviderAdapters(
  options: ConfiguredProviderAdapterOptions = {},
): ProviderAdapter[] {
  return [
    createOpenAIAdapter(options),
    createAnthropicAdapter(options),
    createGeminiAdapter(options),
    createMistralAdapter(options),
    createOpenCodeGoAdapter(options),
  ];
}

export class ProviderAdapterRegistry implements ProviderAdapters {
  private readonly adapters = new Map<Provider, ProviderAdapter>();

  constructor(adapters: Iterable<ProviderAdapter> = []) {
    for (const adapter of adapters) {
      if (this.adapters.has(adapter.provider)) {
        throw providerError(adapter.provider, "configuration_error", false);
      }
      this.adapters.set(adapter.provider, adapter);
    }
  }

  get(provider: Provider): ProviderAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) {
      throw providerError(provider, "configuration_error", false);
    }
    return adapter;
  }

  get providers(): readonly Provider[] {
    return [...this.adapters.keys()];
  }

  async parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse> {
    const adapter = this.get(request.provider);

    try {
      const result = await adapter.parseJobDescription(request);
      const parsed = ParseJobDescriptionResponseSchema.safeParse(result);
      if (!parsed.success) {
        throw providerError(request.provider, "malformed_response", false);
      }
      return parsed.data;
    } catch (error: unknown) {
      throw restrictProviderError(error, request.provider);
    }
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    const adapter = this.get(request.provider);

    try {
      const result = await adapter.generate(request);
      const parsed = GenerateResponseSchema.safeParse(result);
      if (!parsed.success) {
        throw providerError(request.provider, "malformed_response", false);
      }
      return parsed.data;
    } catch (error: unknown) {
      throw restrictProviderError(error, request.provider);
    }
  }

  async checkAts(request: AtsCheckRequest): Promise<AtsCheckResponse> {
    const adapter = this.get(request.provider);

    try {
      const result = await adapter.checkAts(request);
      const parsed = AtsCheckResponseSchema.safeParse(result);
      if (!parsed.success) {
        throw providerError(request.provider, "malformed_response", false);
      }
      return parsed.data;
    } catch (error: unknown) {
      throw restrictProviderError(error, request.provider);
    }
  }
}

/**
 * A deterministic adapter for contract and boundary tests. It deliberately
 * does not echo request text or credentials into either result.
 */
export function createDeterministicTestAdapter(
  provider: Provider = "openai",
): ProviderAdapter {
  return {
    provider,
    parseJobDescription: () => ({
      requiredKeywords: ["communication"],
      preferredKeywords: ["collaboration"],
      industry: "General",
      seniorityLevel: "Professional",
    }),
    generate: (request) => ({
      type: request.type,
      content: `Deterministic ${request.type} draft.`,
    }),
    checkAts: () => ({
      matchScore: 75,
      missingCritical: [],
      missingPreferred: [],
      inferredIndustryGaps: [],
    }),
  };
}

export const deterministicTestAdapter = createDeterministicTestAdapter();

export function createProviderAdapterRegistry(
  adapters: Iterable<ProviderAdapter> = [],
): ProviderAdapterRegistry {
  return new ProviderAdapterRegistry(adapters);
}

export { ProviderSchema };
export {
  createOpenAIAdapter,
  createOpenAITransport,
  OpenAIAdapter,
  OpenAITransport,
  type OpenAIAdapterOptions,
  type OpenAICompletionRequest,
  type OpenAITransportOptions,
};
export { providerError, restrictProviderError } from "./errors";
export {
  createProviderFixtureAdapter,
  type ProviderFixtureAdapter,
} from "./provider-fixture";
export {
  PROVIDER_RESPONSE_FIXTURES,
  providerErrorResponseBody,
  providerResponseBody,
  type ProviderResponseFixture,
  type ProviderTestResponse,
} from "./provider-test-fixtures";
export {
  createAnthropicAdapter,
  createAnthropicTransport,
  AnthropicAdapter,
  AnthropicTransport,
  type AnthropicAdapterOptions,
  type AnthropicMessagesRequest,
  type AnthropicTransportOptions,
};
export {
  createGeminiAdapter,
  createGeminiTransport,
  GeminiAdapter,
  GeminiTransport,
  type GeminiAdapterOptions,
  type GeminiGenerateRequest,
  type GeminiTransportOptions,
};
export {
  createMistralAdapter,
  createMistralTransport,
  MistralAdapter,
  MistralTransport,
  type MistralAdapterOptions,
  type MistralCompletionRequest,
  type MistralTransportOptions,
};
export {
  createOpenCodeGoAdapter,
  createOpenCodeGoTransport,
  OpenCodeGoAdapter,
  OpenCodeGoTransport,
  type OpenCodeGoAdapterOptions,
  type OpenCodeGoCompletionRequest,
  type OpenCodeGoTransportOptions,
};
