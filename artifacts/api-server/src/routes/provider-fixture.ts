import { Router, type IRouter, type Request, type Response } from "express";
import {
  AtsCheckResponseSchema,
  ProviderFixtureAtsCheckRequestSchema,
  ProviderFixtureGenerateRequestSchema,
  ProviderFixtureParseRequestSchema,
  GenerateResponseSchema,
  ParseJobDescriptionResponseSchema,
  ProviderErrorSchema,
  type ProviderFixtureOperation,
} from "@workspace/api-zod";
import {
  createProviderFixtureAdapter,
  type ProviderFixtureAdapter,
} from "../adapters";
import { requestIdFor, SAFE_MESSAGES, sendSafeError } from "./errors";

function sendFixtureError(
  response: Response,
  error: unknown,
  requestId: string | undefined,
): void {
  const parsed = ProviderErrorSchema.safeParse(error);
  if (!parsed.success) {
    sendSafeError(
      response,
      502,
      "provider_error",
      SAFE_MESSAGES.providerRequestFailed,
      requestId,
    );
    return;
  }

  const status =
    parsed.data.code === "timeout"
      ? 504
      : parsed.data.code === "rate_limited"
        ? 429
        : parsed.data.code === "configuration_error"
          ? 400
          : 502;
  const message =
    parsed.data.code === "timeout"
      ? SAFE_MESSAGES.providerTimeout
      : parsed.data.code === "rate_limited"
        ? SAFE_MESSAGES.providerRateLimited
        : parsed.data.code === "malformed_response"
          ? SAFE_MESSAGES.invalidProviderResponse
          : SAFE_MESSAGES.providerRequestFailed;
  sendSafeError(response, status, "provider_error", message, requestId);
}

async function handleParse(
  request: Request,
  response: Response,
  adapter: ProviderFixtureAdapter,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = ProviderFixtureParseRequestSchema.safeParse(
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
    const result = await adapter.parseJobDescription(parsedRequest.data);
    const parsedResponse = ParseJobDescriptionResponseSchema.safeParse(result);
    if (!parsedResponse.success) {
      sendSafeError(
        response,
        502,
        "provider_error",
        SAFE_MESSAGES.invalidProviderResponse,
        requestId,
      );
      return;
    }
    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendFixtureError(response, error, requestId);
  }
}

async function handleGenerate(
  request: Request,
  response: Response,
  adapter: ProviderFixtureAdapter,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = ProviderFixtureGenerateRequestSchema.safeParse(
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
    const result = await adapter.generate(parsedRequest.data);
    const parsedResponse = GenerateResponseSchema.safeParse(result);
    if (!parsedResponse.success) {
      sendSafeError(
        response,
        502,
        "provider_error",
        SAFE_MESSAGES.invalidProviderResponse,
        requestId,
      );
      return;
    }
    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendFixtureError(response, error, requestId);
  }
}

async function handleAts(
  request: Request,
  response: Response,
  adapter: ProviderFixtureAdapter,
): Promise<void> {
  const requestId = requestIdFor(request);
  const parsedRequest = ProviderFixtureAtsCheckRequestSchema.safeParse(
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
    const result = await adapter.checkAts(parsedRequest.data);
    const parsedResponse = AtsCheckResponseSchema.safeParse(result);
    if (!parsedResponse.success) {
      sendSafeError(
        response,
        502,
        "provider_error",
        SAFE_MESSAGES.invalidProviderResponse,
        requestId,
      );
      return;
    }
    response.json(parsedResponse.data);
  } catch (error: unknown) {
    sendFixtureError(response, error, requestId);
  }
}

export function createProviderFixtureRouter(
  adapter: ProviderFixtureAdapter = createProviderFixtureAdapter(),
): IRouter {
  const router: IRouter = Router();
  for (const { operation, handler } of PROVIDER_FIXTURE_ROUTES) {
    router.post(`/provider-fixture/${operation}`, (request, response, next) => {
      void handler(request, response, adapter).catch(next);
    });
  }
  return router;
}

const PROVIDER_FIXTURE_ROUTES = [
  { operation: "parse-jd", handler: handleParse },
  { operation: "generate", handler: handleGenerate },
  { operation: "ats-check", handler: handleAts },
] as const satisfies ReadonlyArray<{
  operation: ProviderFixtureOperation;
  handler: (
    request: Request,
    response: Response,
    adapter: ProviderFixtureAdapter,
  ) => Promise<void>;
}>;

export type { ProviderFixtureOperation };

export const PROVIDER_FIXTURE_OPERATIONS: ProviderFixtureOperation[] =
  PROVIDER_FIXTURE_ROUTES.map(({ operation }) => operation);
