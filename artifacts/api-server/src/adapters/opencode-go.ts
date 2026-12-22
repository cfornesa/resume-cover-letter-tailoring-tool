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
import type { ProviderAdapter } from "./index";
import {
  CompatibleMessage,
  OpenAICompatibleTransport,
  type OpenAICompatibleTransportOptions,
} from "./openai-compatible";
import {
  generateWithGuardRetry,
  ParsedJobDescriptionProviderResponseSchema,
  parseStructured,
  operationInstruction,
  type ProviderTransportOptions,
} from "./provider-common";

// OpenCode Go intentionally uses its OpenAI-compatible chat endpoint. Keep
// this URL separate from the OpenAI adapter so provider selection cannot
// silently send an OpenCode key to OpenAI.
const DEFAULT_BASE_URL = "https://opencode.ai/zen/go/v1";
const DEFAULT_MODEL = "big-pickle";

export interface OpenCodeGoCompletionRequest extends ProviderRequestOptions {
  apiKey: string;
  messages: CompatibleMessage[];
}

export interface OpenCodeGoTransportOptions extends ProviderTransportOptions {}

export class OpenCodeGoTransport {
  private readonly transport: OpenAICompatibleTransport;

  constructor(options: OpenCodeGoTransportOptions = {}) {
    const compatibleOptions: OpenAICompatibleTransportOptions = {
      ...options,
      provider: "opencode-go",
      defaultBaseUrl: DEFAULT_BASE_URL,
      defaultModel: DEFAULT_MODEL,
      environmentPrefix: "OPENCODE",
    };
    this.transport = new OpenAICompatibleTransport(compatibleOptions);
  }

  complete(request: OpenCodeGoCompletionRequest): Promise<string> {
    return this.transport.complete(request);
  }
}

export interface OpenCodeGoAdapterOptions extends OpenCodeGoTransportOptions {
  transport?: OpenCodeGoTransport;
}

function messages(
  operation: string,
  input: unknown,
  generationType?: GenerateRequest["type"],
  retryFeedback?: string,
): CompatibleMessage[] {
  return [
    {
      role: "system",
      content: operationInstruction(operation, generationType, retryFeedback),
    },
    { role: "user", content: JSON.stringify(input) },
  ];
}

export class OpenCodeGoAdapter implements ProviderAdapter {
  readonly provider = "opencode-go" as const;
  private readonly transport: OpenCodeGoTransport;

  constructor(options: OpenCodeGoAdapterOptions = {}) {
    this.transport = options.transport ?? new OpenCodeGoTransport(options);
  }

  async parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<ParseJobDescriptionResponse> {
    const content = await this.transport.complete({
      apiKey: request.apiKey,
      baseUrl: request.baseUrl,
      model: request.model,
      organization: request.organization,
      messages: messages("job description parser", {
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
      "opencode-go",
      content,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd" },
    );
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return generateWithGuardRetry(
      "opencode-go",
      request,
      (retryFeedback) =>
        this.transport.complete({
          apiKey: request.apiKey,
          baseUrl: request.baseUrl,
          model: request.model,
          organization: request.organization,
          messages: messages(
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
      messages: messages("ATS analysis operation", {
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
    return parseStructured("opencode-go", content, AtsCheckResponseSchema);
  }
}

export function createOpenCodeGoAdapter(
  options: OpenCodeGoAdapterOptions = {},
): OpenCodeGoAdapter {
  return new OpenCodeGoAdapter(options);
}

export function createOpenCodeGoTransport(
  options: OpenCodeGoTransportOptions = {},
): OpenCodeGoTransport {
  return new OpenCodeGoTransport(options);
}