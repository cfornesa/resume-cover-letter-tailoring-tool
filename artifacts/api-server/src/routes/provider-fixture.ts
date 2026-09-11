import { Router, type IRouter, type Request, type Response } from "express";
import {
  AtsCheckResponseSchema,
  ProviderFixtureAtsCheckRequestSchema,
  ProviderFixtureGenerateRequestSchema,
  ProviderFixtureParseRequestSchema,
  GenerateResponseSchema,
  ParseJobDescriptionResponseSchema,
  PROVIDER_ERROR_MESSAGES,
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
      PROVIDER_ERROR_MESSAGES.upstream_error,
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
    parsed.data.code === "configuration_error"
      ? PROVIDER_ERROR_MESSAGES.configuration_error
      : parsed.data.code === "timeout"
        ? PROVIDER_ERROR_MESSAGES.timeout
        : parsed.data.code === "rate_limited"
          ? PROVIDER_ERROR_MESSAGES.rate_limited
          : parsed.data.code === "malformed_response"
            ? PROVIDER_ERROR_MESSAGES.malformed_response
            : parsed.data.code === "refused"
              ? PROVIDER_ERROR_MESSAGES.refused
              : PROVIDER_ERROR_MESSAGES.upstream_error;
  sendSafeError(response, status, "provider_error", message, requestId);
}

function sendFixtureValidationError(
  response: Response,
  requestId: string | undefined,
): void {
  sendSafeError(
    response,
    400,
    "validation_error",
    SAFE_MESSAGES.invalidRequest,
    requestId,
  );
}

type FixtureResponseSchema<T> = {
  safeParse: (
    value: unknown,
  ) =>
    | { success: true; data: T }
    | { success: false };
};

function sendFixtureResponse<T>(
  response: Response,
  result: unknown,
  schema: FixtureResponseSchema<T>,
  requestId: string | undefined,
): void {
  const parsedResponse = schema.safeParse(result);
  if (!parsedResponse.success) {
    sendSafeError(
      response,
      502,
      "provider_error",
      PROVIDER_ERROR_MESSAGES.malformed_response,
      requestId,
    );
    return;
  }
  response.json(parsedResponse.data);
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
    sendFixtureValidationError(response, requestId);
    return;
  }
  try {
    const result = await adapter.parseJobDescription(parsedRequest.data);
    sendFixtureResponse(
      response,
      result,
      ParseJobDescriptionResponseSchema,
      requestId,
    );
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
    sendFixtureValidationError(response, requestId);
    return;
  }
  try {
    const result = await adapter.generate(parsedRequest.data);
    sendFixtureResponse(response, result, GenerateResponseSchema, requestId);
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
    sendFixtureValidationError(response, requestId);
    return;
  }
  try {
    const result = await adapter.checkAts(parsedRequest.data);
    sendFixtureResponse(response, result, AtsCheckResponseSchema, requestId);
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
