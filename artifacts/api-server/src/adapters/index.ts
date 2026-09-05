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

const SAFE_PROVIDER_MESSAGES: Record<ProviderError["code"], string> = {
  configuration_error: "Provider configuration is invalid.",
  timeout: "The provider request timed out.",
  rate_limited: "The provider is rate limited.",
  upstream_error: "The provider request failed.",
  malformed_response: "The provider returned an invalid response.",
  refused: "The provider refused the request.",
};

export function providerError(
  provider: Provider,
  code: ProviderError["code"],
  retryable: boolean,
): ProviderError {
  return {
    code,
    message: SAFE_PROVIDER_MESSAGES[code],
    provider,
    retryable,
  };
}

function restrictProviderError(
  error: unknown,
  provider: Provider,
): ProviderError {
  const parsed = ProviderErrorSchema.safeParse(error);

  if (parsed.success && parsed.data.provider === provider) {
    return {
      ...parsed.data,
      message: SAFE_PROVIDER_MESSAGES[parsed.data.code],
    };
  }

  return providerError(provider, "upstream_error", true);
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
} from "./openai";