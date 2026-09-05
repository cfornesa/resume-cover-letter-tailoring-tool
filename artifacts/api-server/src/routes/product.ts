import { Router, type IRouter, type Request, type Response } from "express";
import {
  AtsCheckRequestSchema,
  AtsCheckResponseSchema,
  GenerateRequestSchema,
  GenerateResponseSchema,
  ParseJobDescriptionRequestSchema,
  ParseJobDescriptionResponseSchema,
  ProviderErrorSchema,
  type AtsCheckRequest,
  type GenerateRequest,
  type ParseJobDescriptionRequest,
  type ProviderError,
} from "@workspace/api-zod";
import { SAFE_MESSAGES, requestIdFor, sendSafeError } from "./errors";

/**
 * Provider adapters are deliberately injected at the route boundary. Provider
 * implementations can normalize their upstream response and throw a
 * ProviderError without making the route depend on a provider SDK.
 */
export interface ProviderAdapters {
  parseJobDescription(
    request: ParseJobDescriptionRequest,
  ): Promise<unknown> | unknown;
  generate(request: GenerateRequest): Promise<unknown> | unknown;
  checkAts(request: AtsCheckRequest): Promise<unknown> | unknown;
}

const unavailableAdapters: ProviderAdapters = {
  parseJobDescription: (request) => {
    throw unavailableProviderError(request.provider);
  },
  generate: (request) => {
    throw unavailableProviderError(request.provider);
  },
  checkAts: (request) => {
    throw unavailableProviderError(request.provider);
  },
};

function unavailableProviderError(
  provider: ProviderError["provider"],
): ProviderError {
  return {
    code: "configuration_error",
    message: "No provider adapter is configured.",
    provider,
    retryable: false,
  };
}

function providerErrorResponse(error: unknown): {
  status: number;
  code: "provider_error" | "configuration_error";
  message: string;
} {
  const parsedError = ProviderErrorSchema.safeParse(error);

  if (!parsedError.success) {
    return {
      status: 502,
      code: "provider_error",
      message: SAFE_MESSAGES.providerRequestFailed,
    };
  }

  switch (parsedError.data.code) {
    case "configuration_error":
      return {
        status: 400,
        code: "configuration_error",
        message: SAFE_MESSAGES.providerConfiguration,
      };
    case "timeout":
      return {
        status: 504,
        code: "provider_error",
        message: SAFE_MESSAGES.providerTimeout,
      };
    case "rate_limited":
      return {
        status: 429,
        code: "provider_error",
        message: SAFE_MESSAGES.providerRateLimited,
      };
    case "malformed_response":
      return {
        status: 502,
        code: "provider_error",
        message: SAFE_MESSAGES.invalidProviderResponse,
      };
    case "refused":
      return {
        status: 502,
        code: "provider_error",
        message: SAFE_MESSAGES.providerRefused,
      };
    case "upstream_error":
      return {
        status: 502,
        code: "provider_error",
        message: SAFE_MESSAGES.providerUpstreamFailure,
      };
  }
}

function sendProviderError(
  response: Response,
  error: unknown,
  requestId: string | undefined,
): void {
  const failure = providerErrorResponse(error);
  sendSafeError(
    response,
    failure.status,
    failure.code,
    failure.message,
    requestId,
  );
}

function sendInvalidProviderResponse(
  response: Response,
  requestId: string | undefined,
): void {
  sendSafeError(
    response,
    502,
    "provider_error",
    SAFE_MESSAGES.invalidProviderResponse,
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
      sendInvalidProviderResponse(response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError(response, error, requestId);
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
      sendInvalidProviderResponse(response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError(response, error, requestId);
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
      sendInvalidProviderResponse(response, requestId);
      return;
    }

    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendProviderError(response, error, requestId);
  }
}

export function createProductRouter(
  adapters: ProviderAdapters = unavailableAdapters,
): IRouter {
  const router: IRouter = Router();

  router.post("/parse-jd", (request, response) => {
    void handleParseJobDescription(request, response, adapters);
  });
  router.post("/generate", (request, response) => {
    void handleGenerate(request, response, adapters);
  });
  router.post("/ats-check", (request, response) => {
    void handleAtsCheck(request, response, adapters);
  });

  return router;
}

export default createProductRouter();
