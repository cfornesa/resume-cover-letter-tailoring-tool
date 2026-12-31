import { Router, type IRouter, type Request, type Response } from "express";
import {
  AtsCheckRequestSchema,
  AtsCheckResponseSchema,
  GenerateRequestSchema,
  GenerateResponseSchema,
  LocalGeneratePrepareRequestSchema,
  LocalGeneratePrepareResponseSchema,
  LocalGenerateValidateRequestSchema,
  ParseJobDescriptionRequestSchema,
  ParseJobDescriptionResponseSchema,
  PROVIDER_ERROR_MESSAGES,
  ProviderErrorSchema,
  type AtsCheckRequest,
  type GenerateRequest,
  type ParseJobDescriptionRequest,
} from "@workspace/api-zod";
import {
  ProviderAdapterRegistry,
  type ProviderAdapters,
} from "../adapters";
import {
  buildOpenAIGenerationMessages,
  extractOpenAICompatibleCompletionContent,
} from "../adapters/openai";
import { parseGeneratedContent } from "../adapters/provider-common";
import {
  logProviderFailure,
  type ProviderFailureClassification,
  type ProviderFailureOperation,
} from "../lib/logger";
import { SAFE_MESSAGES, requestIdFor, sendSafeError } from "./errors";

export type { ProviderAdapters } from "../adapters";

function providerErrorResponse(error: unknown): {
  status: number;
  code: "provider_error" | "configuration_error";
  message: string;
  classification: ProviderFailureClassification;
} {
  const parsedError = ProviderErrorSchema.safeParse(error);

  if (!parsedError.success) {
    return {
      status: 502,
      code: "provider_error",
      message: PROVIDER_ERROR_MESSAGES.upstream_error,
      classification: "unknown",
    };
  }

  switch (parsedError.data.code) {
    case "configuration_error":
      return {
        status: 400,
        code: "configuration_error",
        message: PROVIDER_ERROR_MESSAGES.configuration_error,
        classification: "configuration_error",
      };
    case "timeout":
      return {
        status: 504,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.timeout,
        classification: "timeout",
      };
    case "rate_limited":
      return {
        status: 429,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.rate_limited,
        classification: "rate_limited",
      };
    case "malformed_response":
      return {
        status: 502,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.malformed_response,
        classification: "malformed_response",
      };
    case "refused":
      return {
        status: 502,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.refused,
        classification: "refused",
      };
    case "upstream_error":
      return {
        status: 502,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.upstream_error,
        classification: "upstream_error",
      };
    default:
      return {
        status: 502,
        code: "provider_error",
        message: PROVIDER_ERROR_MESSAGES.upstream_error,
        classification: "unknown",
      };
  }
}

function sendProviderError(
  operation: ProviderFailureOperation,
  request: Request,
  response: Response,
  error: unknown,
  requestId: string | undefined,
): void {
  const failure = providerErrorResponse(error);
  logProviderFailure(request.log, {
    operation,
    classification: failure.classification,
    statusCode: failure.status,
    requestId,
  });
  sendSafeError(
    response,
    failure.status,
    failure.code,
    failure.message,
    requestId,
  );
}

function sendInvalidProviderResponse(
  operation: ProviderFailureOperation,
  request: Request,
  response: Response,
  requestId: string | undefined,
): void {
  logProviderFailure(request.log, {
    operation,
    classification: "malformed_response",
    statusCode: 502,
    requestId,
  });
  sendSafeError(
    response,
    502,
    "provider_error",
    PROVIDER_ERROR_MESSAGES.malformed_response,
    requestId,
  );
}

async function handleParseJobDescription(
  request: Request,
  response: Response,
  adapters: ProviderAdapters,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = ParseJobDescriptionRequestSchema.safeParse(
    request.body,
  );

  if (!parsedRequest.success) {
    sendSafeError(
      response,
      400,
      "validation_error",
      SAFE_MESSAGES.invalidRequest,
      requestId,
    );
    return;
  }

  try {
    const providerResponse = await adapters.parseJobDescription(
      parsedRequest.data,
    );
    const parsedResponse =
      ParseJobDescriptionResponseSchema.safeParse(providerResponse);

    if (!parsedResponse.success) {
      sendInvalidProviderResponse("parse-jd", request, response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError("parse-jd", request, response, error, requestId);
  }
}

async function handleGenerate(
  request: Request,
  response: Response,
  adapters: ProviderAdapters,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = GenerateRequestSchema.safeParse(request.body);

  if (!parsedRequest.success) {
    sendSafeError(
      response,
      400,
      "validation_error",
      SAFE_MESSAGES.invalidRequest,
      requestId,
    );
    return;
  }

  try {
    const providerResponse = await adapters.generate(parsedRequest.data);
    const parsedResponse = GenerateResponseSchema.safeParse(providerResponse);

    if (!parsedResponse.success) {
      sendInvalidProviderResponse("generate", request, response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError("generate", request, response, error, requestId);
  }
}

async function handleAtsCheck(
  request: Request,
  response: Response,
  adapters: ProviderAdapters,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = AtsCheckRequestSchema.safeParse(request.body);

  if (!parsedRequest.success) {
    sendSafeError(
      response,
      400,
      "validation_error",
      SAFE_MESSAGES.invalidRequest,
      requestId,
    );
    return;
  }

  try {
    const providerResponse = await adapters.checkAts(parsedRequest.data);
    const parsedResponse = AtsCheckResponseSchema.safeParse(providerResponse);

    if (!parsedResponse.success) {
      sendInvalidProviderResponse("ats-check", request, response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError("ats-check", request, response, error, requestId);
  }
}

function handleLocalGeneratePrepare(
  request: Request,
  response: Response,
): void {
  const requestId = requestIdFor(request);
  const parsedRequest = LocalGeneratePrepareRequestSchema.safeParse(
    request.body,
  );

  if (!parsedRequest.success) {
    sendSafeError(
      response,
      400,
      "validation_error",
      SAFE_MESSAGES.invalidRequest,
      requestId,
    );
    return;
  }

  const messages = buildOpenAIGenerationMessages(
    parsedRequest.data,
  );
  const parsedResponse = LocalGeneratePrepareResponseSchema.safeParse({
    messages,
  });
  if (!parsedResponse.success) {
    sendInvalidProviderResponse("generate", request, response, requestId);
    return;
  }

  response.json(parsedResponse.data);
}

function handleLocalGenerateValidate(
  request: Request,
  response: Response,
): void {
  const requestId = requestIdFor(request);
  const parsedRequest = LocalGenerateValidateRequestSchema.safeParse(
    request.body,
  );

  if (!parsedRequest.success) {
    sendSafeError(
      response,
      400,
      "validation_error",
      SAFE_MESSAGES.invalidRequest,
      requestId,
    );
    return;
  }

  const localRequest = parsedRequest.data;
  try {
    const content = extractOpenAICompatibleCompletionContent(
      localRequest.completion,
    );
    const guarded = parseGeneratedContent(
      "openai",
      localRequest.type,
      content,
      localRequest.resumeText,
      localRequest.parsedJD,
      { logger: request.log },
    );
    response.json(guarded);
  } catch (error: unknown) {
    sendProviderError("generate", request, response, error, requestId);
  }
}

export function createProductRouter(
  adapters: ProviderAdapters = new ProviderAdapterRegistry(),
): IRouter {
  const router: IRouter = Router();

  router.post("/parse-jd", (request, response, next) => {
    void handleParseJobDescription(request, response, adapters).catch(next);
  });
  router.post("/generate", (request, response, next) => {
    void handleGenerate(request, response, adapters).catch(next);
  });
  router.post("/ats-check", (request, response, next) => {
    void handleAtsCheck(request, response, adapters).catch(next);
  });
  router.post("/local-provider/prepare", (request, response, next) => {
    try {
      handleLocalGeneratePrepare(request, response);
    } catch (error: unknown) {
      next(error);
    }
  });
  router.post("/local-provider/validate", (request, response, next) => {
    try {
      handleLocalGenerateValidate(request, response);
    } catch (error: unknown) {
      next(error);
    }
  });

  return router;
}

export default createProductRouter();
