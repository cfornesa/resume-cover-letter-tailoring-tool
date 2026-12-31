import {
  AtsCheckResponseSchema,
  GenerateResponseSchema,
  type AtsCheckRequest,
  type AtsCheckResponse,
  type GenerateRequest,
  type GenerateResponse,
  type ParseJobDescriptionRequest,
  type ParseJobDescriptionResponse,
  type ProviderError,
  type ProviderRequestOptions,
} from "@workspace/api-zod";
import {
  providerError,
  type ProviderAdapter,
} from "./index";
import {
  MAX_PROVIDER_RETRIES,
  generateWithGuardRetry,
  operationInstruction,
  ParsedJobDescriptionProviderResponseSchema,
  parseStructured,
} from "./provider-common";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const MAX_TIMEOUT_MS = 120_000;

type OpenAIMessage = {
  role: "system" | "user";
  content: string;
};

export interface OpenAICompletionRequest extends ProviderRequestOptions {
  apiKey: string;
  messages: OpenAIMessage[];
}

export interface OpenAITransportOptions {
  baseUrl?: string;
  model?: string;
  organization?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

function safePositiveInteger(value: number | undefined, fallback: number, max: number): number {
  if (!Number.isFinite(value) || value === undefined) return fallback;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

function configuredNumber(name: string, fallback: number, max: number): number {
  const value = Number(process.env[name]);
  return safePositiveInteger(value, fallback, max);
}

function cleanBaseUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("invalid provider endpoint");
  }
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

function endpointFor(baseUrl: string): string {
  return `${cleanBaseUrl(baseUrl)}/chat/completions`;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException && error.name === "AbortError"
  ) || (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function errorCodeFromBody(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code.toLowerCase() : undefined;
}

function isRefusalStatus(status: number, body: unknown): boolean {
  const code = errorCodeFromBody(body);
  return (
    code === "content_filter" ||
    code === "safety" ||
    code === "refusal" ||
    status === 451
  );
}

function classifyHttpFailure(
  status: number,
  body: unknown,
): { code: ProviderError["code"]; retryable: boolean } {
  if (status === 401 || status === 403) {
    return { code: "configuration_error", retryable: false };
  }
  if (status === 408 || status === 504) {
    return { code: "timeout", retryable: true };
  }
  if (status === 429) {
    return { code: "rate_limited", retryable: true };
  }
  if (isRefusalStatus(status, body)) {
    return { code: "refused", retryable: false };
  }
  if (status >= 500 && status <= 599) {
    return { code: "upstream_error", retryable: true };
  }
  return { code: "upstream_error", retryable: false };
}

function timeoutError(provider: "openai"): ProviderError {
  return providerError(provider, "timeout", true);
}

export class OpenAITransport {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly organization: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly requestFetch: typeof fetch;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: OpenAITransportOptions = {}) {
    this.baseUrl =
      options.baseUrl ??
      process.env["OPENAI_BASE_URL"] ??
      DEFAULT_BASE_URL;
    this.model =
      options.model ?? process.env["OPENAI_MODEL"] ?? DEFAULT_MODEL;
    this.organization = options.organization;
    this.timeoutMs =
      safePositiveInteger(
        options.timeoutMs ?? configuredNumber(
          "OPENAI_TIMEOUT_MS",
          DEFAULT_TIMEOUT_MS,
          MAX_TIMEOUT_MS,
        ),
        DEFAULT_TIMEOUT_MS,
        MAX_TIMEOUT_MS,
      ) || DEFAULT_TIMEOUT_MS;
    this.maxRetries = safePositiveInteger(
      options.maxRetries ?? configuredNumber(
        "OPENAI_MAX_RETRIES",
        DEFAULT_MAX_RETRIES,
        MAX_PROVIDER_RETRIES,
      ),
      DEFAULT_MAX_RETRIES,
      MAX_PROVIDER_RETRIES,
    );
    this.requestFetch = options.fetch ?? globalThis.fetch;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  }

  async complete(request: OpenAICompletionRequest): Promise<string> {
    let url: string;
    try {
      url = endpointFor(request.baseUrl ?? this.baseUrl);
    } catch {
      throw providerError("openai", "configuration_error", false);
    }

    const model = request.model ?? this.model;
    if (!request.apiKey.trim() || !model.trim() || !this.requestFetch) {
      throw providerError("openai", "configuration_error", false);
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${request.apiKey}`,
      "Content-Type": "application/json",
    };
    const organization = request.organization ?? this.organization;
    if (organization) headers["OpenAI-Organization"] = organization;

    const body = JSON.stringify({
      model,
      messages: request.messages,
      response_format: { type: "json_object" },
    });

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.requestFetch(url, {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
        });

        let responseBody: unknown;
        if (response.ok) {
          try {
            responseBody = await response.json();
          } catch {
            throw providerError("openai", "malformed_response", false);
          }
          return extractOpenAICompatibleCompletionContent(responseBody);
        }

        try {
          responseBody = await response.json();
        } catch {
          responseBody = undefined;
        }
        const failure = classifyHttpFailure(response.status, responseBody);
        if (failure.retryable && attempt < this.maxRetries) {
          await this.sleep(2 ** attempt * 100);
          continue;
        }
        throw providerError("openai", failure.code, failure.retryable);
      } catch (error: unknown) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          (error as { code?: unknown }).code === "malformed_response"
        ) {
          throw error;
        }
        if (
          error &&
          typeof error === "object" &&
          "provider" in error &&
          (error as { provider?: unknown }).provider === "openai"
        ) {
          throw error;
        }
        if (isAbortError(error)) {
          if (attempt < this.maxRetries) {
            await this.sleep(2 ** attempt * 100);
            continue;
          }
          throw timeoutError("openai");
        }
        if (attempt < this.maxRetries) {
          await this.sleep(2 ** attempt * 100);
          continue;
        }
        throw providerError("openai", "upstream_error", true);
      } finally {
        clearTimeout(timer);
      }
    }

    throw providerError("openai", "upstream_error", true);
  }
}

export function extractOpenAICompatibleCompletionContent(
  body: unknown,
): string {
  if (typeof body !== "object" || body === null) {
    throw providerError("openai", "malformed_response", false);
  }
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw providerError("openai", "malformed_response", false);
  }
  const message = (choices[0] as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) {
    throw providerError("openai", "malformed_response", false);
  }
  const refusal = (message as { refusal?: unknown }).refusal;
  if (typeof refusal === "string" && refusal.trim()) {
    throw providerError("openai", "refused", false);
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content !== "string" || !content.trim()) {
    throw providerError("openai", "malformed_response", false);
  }
  return content;
}

function operationMessages(
  operation: string,
  input: string,
  generationType?: GenerateRequest["type"],
  retryFeedback?: string,
): OpenAIMessage[] {
  return [
    {
      role: "system",
      content: operationInstruction(operation, generationType, retryFeedback),
    },
    { role: "user", content: input },
  ];
}

export function buildOpenAIGenerationMessages(
  request: Pick<
    GenerateRequest,
    "type" | "profile" | "resumeText" | "parsedJD" | "options"
  >,
  retryFeedback?: string,
): OpenAIMessage[] {
  return operationMessages(
    "tailored content generator",
    JSON.stringify({
      task:
        request.type === "resume"
          ? "Write a tailored resume."
          : "Write a tailored cover letter.",
      schema: { type: request.type, content: "string" },
      profile: request.profile ?? null,
      resumeText: request.resumeText,
      parsedJobDescription: request.parsedJD,
      options: request.options,
    }),
    request.type,
    retryFeedback,
  );
}

export interface OpenAIAdapterOptions extends OpenAITransportOptions {
  transport?: OpenAITransport;
}

export class OpenAIAdapter implements ProviderAdapter {
  readonly provider = "openai" as const;
  private readonly transport: OpenAITransport;

  constructor(options: OpenAIAdapterOptions = {}) {
    this.transport = options.transport ?? new OpenAITransport(options);
  }

  async parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      organization: request.organization,
      messages: operationMessages(
        "job description parser",
        JSON.stringify({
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
      ),
    });
    return parseStructured(
      "openai",
      content,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd" },
    );
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return generateWithGuardRetry(
      "openai",
      request,
      (retryFeedback) =>
        this.transport.complete({
          apiKey: request.apiKey,
          baseUrl: request.baseUrl,
          model: request.model,
          organization: request.organization,
          messages: buildOpenAIGenerationMessages(request, retryFeedback),
        }),
    );
  }

  async checkAts(request: AtsCheckRequest): Promise<AtsCheckResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      organization: request.organization,
      messages: operationMessages(
        "ATS analysis operation",
        JSON.stringify({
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
      ),
    });
    return parseStructured("openai", content, AtsCheckResponseSchema);
  }
}

export function createOpenAIAdapter(
  options: OpenAIAdapterOptions = {},
): OpenAIAdapter {
  return new OpenAIAdapter(options);
}

export function createOpenAITransport(
  options: OpenAITransportOptions = {},
): OpenAITransport {
  return new OpenAITransport(options);
}