import {
  AtsCheckResponseSchema,
  GenerateResponseSchema,
  type AtsCheckRequest,
  type AtsCheckResponse,
  type GenerateRequest,
  type GenerateResponse,
  type ParseJobDescriptionRequest,
  type ParseJobDescriptionResponse,
} from "@workspace/api-zod";
import { providerError } from "./errors";
import {
  configuredNumber,
  endpointFor,
  MAX_PROVIDER_RETRIES,
  generateWithGuardRetry,
  operationPrompt,
  ParsedJobDescriptionProviderResponseSchema,
  parseStructured,
  requestJson,
  safePositiveInteger,
  type ProviderTransportOptions,
} from "./provider-common";
import type { ProviderAdapter } from "./index";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;

export interface GeminiGenerateRequest extends ProviderTransportOptions {
  apiKey: string;
  prompt: string;
}

export interface GeminiTransportOptions extends ProviderTransportOptions {}

function isRefusalFinishReason(value: unknown): boolean {
  return [
    "SAFETY",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
  ].includes(String(value));
}

function extractContent(body: unknown): string {
  if (typeof body !== "object" || body === null) {
    throw providerError("gemini", "malformed_response", false);
  }
  const response = body as {
    promptFeedback?: { blockReason?: unknown };
    candidates?: unknown;
  };
  if (response.promptFeedback?.blockReason) {
    throw providerError("gemini", "refused", false);
  }
  if (!Array.isArray(response.candidates) || response.candidates.length === 0) {
    throw providerError("gemini", "malformed_response", false);
  }

  const candidate = response.candidates[0];
  if (typeof candidate !== "object" || candidate === null) {
    throw providerError("gemini", "malformed_response", false);
  }
  const typedCandidate = candidate as {
    finishReason?: unknown;
    content?: { parts?: unknown };
  };
  if (isRefusalFinishReason(typedCandidate.finishReason)) {
    throw providerError("gemini", "refused", false);
  }
  if (!Array.isArray(typedCandidate.content?.parts)) {
    throw providerError("gemini", "malformed_response", false);
  }
  const text = typedCandidate.content.parts
    .map((part) =>
      typeof part === "object" &&
      part !== null &&
      typeof (part as { text?: unknown }).text === "string"
        ? (part as { text: string }).text
        : "",
    )
    .join("");
  if (!text.trim()) {
    throw providerError("gemini", "malformed_response", false);
  }
  return text;
}

export class GeminiTransport {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly requestFetch: typeof fetch | undefined;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: GeminiTransportOptions = {}) {
    this.baseUrl =
      options.baseUrl ?? process.env["GEMINI_BASE_URL"] ?? DEFAULT_BASE_URL;
    this.model = options.model ?? process.env["GEMINI_MODEL"] ?? DEFAULT_MODEL;
    this.timeoutMs =
      safePositiveInteger(
        options.timeoutMs ??
          configuredNumber("GEMINI_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 120_000),
        DEFAULT_TIMEOUT_MS,
        120_000,
      ) || DEFAULT_TIMEOUT_MS;
    this.maxRetries = safePositiveInteger(
      options.maxRetries ??
        configuredNumber(
          "GEMINI_MAX_RETRIES",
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

  async complete(request: GeminiGenerateRequest): Promise<string> {
    let url: URL;
    const model = request.model ?? this.model;
    try {
      url = new URL(
        endpointFor(request.baseUrl ?? this.baseUrl, `models/${encodeURIComponent(model)}:generateContent`),
      );
    } catch {
      throw providerError("gemini", "configuration_error", false);
    }
    if (!request.apiKey.trim() || !model.trim()) {
      throw providerError("gemini", "configuration_error", false);
    }
    url.searchParams.set("key", request.apiKey);

    const body = await requestJson({
      provider: "gemini",
      url: url.toString(),
      apiKey: request.apiKey,
      fetch: this.requestFetch,
      sleep: this.sleep,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      headers: {},
      body: {
        contents: [{ role: "user", parts: [{ text: request.prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      },
    });
    return extractContent(body);
  }
}

export interface GeminiAdapterOptions extends GeminiTransportOptions {
  transport?: GeminiTransport;
}

export class GeminiAdapter implements ProviderAdapter {
  readonly provider = "gemini" as const;
  private readonly transport: GeminiTransport;

  constructor(options: GeminiAdapterOptions = {}) {
    this.transport = options.transport ?? new GeminiTransport(options);
  }

  async parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      prompt: operationPrompt("job description parser", {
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
      "gemini",
      content,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd" },
    );
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return generateWithGuardRetry(
      "gemini",
      request,
      (retryFeedback) =>
        this.transport.complete({
          apiKey: request.apiKey,
          baseUrl: request.baseUrl,
          model: request.model,
          prompt: operationPrompt(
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
      prompt: operationPrompt("ATS analysis operation", {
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
    return parseStructured("gemini", content, AtsCheckResponseSchema);
  }
}

export function createGeminiAdapter(
  options: GeminiAdapterOptions = {},
): GeminiAdapter {
  return new GeminiAdapter(options);
}

export function createGeminiTransport(
  options: GeminiTransportOptions = {},
): GeminiTransport {
  return new GeminiTransport(options);
}