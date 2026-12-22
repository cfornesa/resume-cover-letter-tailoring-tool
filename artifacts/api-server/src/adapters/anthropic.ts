import {
  AtsCheckResponseSchema,
  GenerateResponseSchema,
  type AtsCheckRequest,
  type AtsCheckResponse,
  type GenerateRequest,
  type GenerateResponse,
  type ParseJobDescriptionRequest,
  type ParseJobDescriptionResponse,
  type ProviderRequestOptions,
} from "@workspace/api-zod";
import { providerError } from "./errors";
import {
  configuredNumber,
  endpointFor,
  MAX_PROVIDER_RETRIES,
  generateWithGuardRetry,
  operationInstruction,
  ParsedJobDescriptionProviderResponseSchema,
  parseStructured,
  requestJson,
  safePositiveInteger,
  type ProviderTransportOptions,
} from "./provider-common";
import type { ProviderAdapter } from "./index";

const DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
const DEFAULT_MODEL = "claude-3-5-haiku-latest";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;

type AnthropicMessage = { role: "user"; content: string };

export interface AnthropicMessagesRequest extends ProviderRequestOptions {
  apiKey: string;
  system: string;
  messages: AnthropicMessage[];
}

export interface AnthropicTransportOptions extends ProviderTransportOptions {}

function extractContent(body: unknown): string {
  if (typeof body !== "object" || body === null) {
    throw providerError("anthropic", "malformed_response", false);
  }
  const response = body as {
    content?: unknown;
    stop_reason?: unknown;
  };
  if (response.stop_reason === "refusal") {
    throw providerError("anthropic", "refused", false);
  }
  if (!Array.isArray(response.content)) {
    throw providerError("anthropic", "malformed_response", false);
  }

  const text = response.content
    .map((block) => {
      if (typeof block !== "object" || block === null) return "";
      const typed = block as { type?: unknown; text?: unknown };
      if (typed.type === "refusal") {
        throw providerError("anthropic", "refused", false);
      }
      return typed.type === "text" && typeof typed.text === "string"
        ? typed.text
        : "";
    })
    .join("");

  if (!text.trim()) {
    throw providerError("anthropic", "malformed_response", false);
  }
  return text;
}

export class AnthropicTransport {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly requestFetch: typeof fetch | undefined;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: AnthropicTransportOptions = {}) {
    this.baseUrl =
      options.baseUrl ??
      process.env["ANTHROPIC_BASE_URL"] ??
      DEFAULT_BASE_URL;
    this.model =
      options.model ?? process.env["ANTHROPIC_MODEL"] ?? DEFAULT_MODEL;
    this.timeoutMs =
      safePositiveInteger(
        options.timeoutMs ??
          configuredNumber("ANTHROPIC_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 120_000),
        DEFAULT_TIMEOUT_MS,
        120_000,
      ) || DEFAULT_TIMEOUT_MS;
    this.maxRetries = safePositiveInteger(
      options.maxRetries ??
        configuredNumber(
          "ANTHROPIC_MAX_RETRIES",
          DEFAULT_MAX_RETRIES,
          MAX_PROVIDER_RETRIES,
        ),
      DEFAULT_MAX_RETRIES,
      MAX_PROVIDER_RETRIES,
    );
    this.requestFetch = options.fetch;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  }

  async complete(request: AnthropicMessagesRequest): Promise<string> {
    let url: string;
    try {
      url = endpointFor(request.baseUrl ?? this.baseUrl, "messages");
    } catch {
      throw providerError("anthropic", "configuration_error", false);
    }

    const model = request.model ?? this.model;
    if (!model.trim()) {
      throw providerError("anthropic", "configuration_error", false);
    }

    const body = await requestJson({
      provider: "anthropic",
      url,
      apiKey: request.apiKey,
      fetch: this.requestFetch,
      sleep: this.sleep,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      headers: {
        "anthropic-version": "2023-06-01",
        "x-api-key": request.apiKey,
      },
      body: {
        model,
        max_tokens: 4096,
        system: request.system,
        messages: request.messages,
      },
    });
    return extractContent(body);
  }
}

function parseOperation(
  operation: string,
  input: unknown,
  generationType?: GenerateRequest["type"],
  retryFeedback?: string,
): { system: string; messages: AnthropicMessage[] } {
  return {
    system: operationInstruction(operation, generationType, retryFeedback),
    messages: [{ role: "user", content: JSON.stringify(input) }],
  };
}

export interface AnthropicAdapterOptions extends AnthropicTransportOptions {
  transport?: AnthropicTransport;
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly provider = "anthropic" as const;
  private readonly transport: AnthropicTransport;

  constructor(options: AnthropicAdapterOptions = {}) {
    this.transport = options.transport ?? new AnthropicTransport(options);
  }

  async parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      organization: request.organization,
      ...parseOperation("job description parser", {
        task: "Extract required and preferred keywords, industry, and seniority level.",
        schema: {
          company: "string",
          roleTitle: "string",
          requiredKeywords: "string[]",
          preferredKeywords: "string[]",
          industry: "string",
          seniorityLevel: "string",
        },
        jobDescription: request.jdText,
      }),
    });
    return parseStructured(
      "anthropic",
      content,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd" },
    );
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return generateWithGuardRetry(
      "anthropic",
      request,
      (retryFeedback) =>
        this.transport.complete({
          apiKey: request.apiKey,
          baseUrl: request.baseUrl,
          model: request.model,
          organization: request.organization,
          ...parseOperation(
            "tailored content generator",
            {
              task:
                request.type === "resume"
                  ? "Write a tailored resume."
                  : "Write a tailored cover letter.",
              schema: { type: request.type, content: "string" },
              profile: request.profile ?? null,
              resumeText: request.resumeText,
              parsedJobDescription: request.parsedJD,
              options: request.options,
            },
            request.type,
            retryFeedback,
          ),
        }),
    );
  }

  async checkAts(request: AtsCheckRequest): Promise<AtsCheckResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      organization: request.organization,
      ...parseOperation("ATS analysis operation", {
        task:
          "Compare the generated content with the job description keywords and report gaps.",
        schema: {
          matchScore: "integer from 0 to 100",
          missingCritical: "string[]",
          missingPreferred: "string[]",
          inferredIndustryGaps: "string[]",
        },
        generatedContent: request.generatedContent,
        parsedJobDescription: request.parsedJD,
      }),
    });
    return parseStructured("anthropic", content, AtsCheckResponseSchema);
  }
}

export function createAnthropicAdapter(
  options: AnthropicAdapterOptions = {},
): AnthropicAdapter {
  return new AnthropicAdapter(options);
}

export function createAnthropicTransport(
  options: AnthropicTransportOptions = {},
): AnthropicTransport {
  return new AnthropicTransport(options);
}