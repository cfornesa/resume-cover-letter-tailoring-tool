import { providerError } from "./errors";
import {
  configuredNumber,
  endpointFor,
  MAX_PROVIDER_RETRIES,
  requestJson,
  safePositiveInteger,
  type ProviderTransportOptions,
} from "./provider-common";
import type { Provider, ProviderError } from "@workspace/api-zod";

export type CompatibleMessage = {
  role: "system" | "user";
  content: string;
};

export interface CompatibleCompletionRequest extends ProviderTransportOptions {
  apiKey: string;
  messages: CompatibleMessage[];
  organization?: string;
}

export interface OpenAICompatibleTransportOptions
  extends ProviderTransportOptions {
  provider: Provider;
  defaultBaseUrl: string;
  defaultModel: string;
  environmentPrefix: string;
}

function extractContent(provider: Provider, body: unknown): string {
  if (typeof body !== "object" || body === null) {
    throw providerError(provider, "malformed_response", false);
  }
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw providerError(provider, "malformed_response", false);
  }
  const first = choices[0];
  if (typeof first !== "object" || first === null) {
    throw providerError(provider, "malformed_response", false);
  }
  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) {
    throw providerError(provider, "malformed_response", false);
  }
  const typedMessage = message as { refusal?: unknown; content?: unknown };
  if (typeof typedMessage.refusal === "string" && typedMessage.refusal.trim()) {
    throw providerError(provider, "refused", false);
  }
  if (
    typeof typedMessage.content !== "string" ||
    !typedMessage.content.trim()
  ) {
    throw providerError(provider, "malformed_response", false);
  }
  return typedMessage.content;
}

export class OpenAICompatibleTransport {
  private readonly provider: Provider;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly requestFetch: typeof fetch | undefined;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: OpenAICompatibleTransportOptions) {
    this.provider = options.provider;
    this.baseUrl =
      options.baseUrl ??
      process.env[`${options.environmentPrefix}_BASE_URL`] ??
      options.defaultBaseUrl;
    this.model =
      options.model ??
      process.env[`${options.environmentPrefix}_MODEL`] ??
      options.defaultModel;
    this.timeoutMs =
      safePositiveInteger(
        options.timeoutMs ??
          configuredNumber(
            `${options.environmentPrefix}_TIMEOUT_MS`,
            30_000,
            120_000,
          ),
        30_000,
        120_000,
      ) || 30_000;
    this.maxRetries = safePositiveInteger(
      options.maxRetries ??
        configuredNumber(
          `${options.environmentPrefix}_MAX_RETRIES`,
          2,
          MAX_PROVIDER_RETRIES,
        ),
      2,
      MAX_PROVIDER_RETRIES,
    );
    this.requestFetch = options.fetch;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  }

  async complete(request: CompatibleCompletionRequest): Promise<string> {
    let url: string;
    try {
      url = endpointFor(request.baseUrl ?? this.baseUrl, "chat/completions");
    } catch {
      throw providerError(this.provider, "configuration_error", false);
    }
    const model = request.model ?? this.model;
    if (!model.trim()) {
      throw providerError(this.provider, "configuration_error", false);
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${request.apiKey}`,
    };
    if (request.organization) {
      headers["OpenAI-Organization"] = request.organization;
    }

    const body = await requestJson({
      provider: this.provider,
      url,
      apiKey: request.apiKey,
      fetch: this.requestFetch,
      sleep: this.sleep,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      headers,
      body: {
        model,
        messages: request.messages,
        response_format: { type: "json_object" },
      },
    });
    return extractContent(this.provider, body);
  }
}

export type CompatibleProviderError = ProviderError;