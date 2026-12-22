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

const DEFAULT_BASE_URL = "https://api.mistral.ai/v1";
const DEFAULT_MODEL = "mistral-small-latest";

export interface MistralCompletionRequest extends ProviderRequestOptions {
  apiKey: string;
  messages: CompatibleMessage[];
}

export interface MistralTransportOptions extends ProviderTransportOptions {}

export class MistralTransport {
  private readonly transport: OpenAICompatibleTransport;

  constructor(options: MistralTransportOptions = {}) {
    const compatibleOptions: OpenAICompatibleTransportOptions = {
      ...options,
      provider: "mistral",
      defaultBaseUrl: DEFAULT_BASE_URL,
      defaultModel: DEFAULT_MODEL,
      environmentPrefix: "MISTRAL",
    };
    this.transport = new OpenAICompatibleTransport(compatibleOptions);
  }

  complete(request: MistralCompletionRequest): Promise<string> {
    return this.transport.complete(request);
  }
}

export interface MistralAdapterOptions extends MistralTransportOptions {
  transport?: MistralTransport;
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

export class MistralAdapter implements ProviderAdapter {
  readonly provider = "mistral" as const;
  private readonly transport: MistralTransport;

  constructor(options: MistralAdapterOptions = {}) {
    this.transport = options.transport ?? new MistralTransport(options);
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
      "mistral",
      content,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd" },
    );
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return generateWithGuardRetry(
      "mistral",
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
    return parseStructured("mistral", content, AtsCheckResponseSchema);
  }
}

export function createMistralAdapter(
  options: MistralAdapterOptions = {},
): MistralAdapter {
  return new MistralAdapter(options);
}

export function createMistralTransport(
  options: MistralTransportOptions = {},
): MistralTransport {
  return new MistralTransport(options);
}