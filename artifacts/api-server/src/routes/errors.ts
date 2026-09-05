import type { Request, Response } from "express";
import {
  SafeErrorResponseSchema,
  type SafeErrorCode,
} from "@workspace/api-zod";

type RequestWithId = Request & { id?: unknown };

export function requestIdFor(request: Request): string | undefined {
  const requestId = (request as RequestWithId).id;

  if (typeof requestId !== "string" && typeof requestId !== "number") {
    return undefined;
  }

  if (typeof requestId === "number" && !Number.isFinite(requestId)) {
    return undefined;
  }

  const requestIdText = String(requestId);
  return requestIdText.trim().length > 0 && requestIdText.length <= 200
    ? requestIdText
    : undefined;
}

export function sendSafeError(
  response: Response,
  status: number,
  code: SafeErrorCode,
  message: string,
  requestId?: string,
): void {
  const safeResponse = SafeErrorResponseSchema.parse({
    error: {
      code,
      message,
      ...(requestId ? { requestId } : {}),
    },
  });

  response.status(status).json(safeResponse);
}

export const SAFE_MESSAGES = {
  invalidRequest: "The request was invalid.",
  requestTooLarge: "The request body is too large.",
  unsupportedEncoding: "The request encoding is not supported.",
  invalidProviderResponse: "The provider returned an invalid response.",
  providerRequestFailed: "The provider request failed.",
  providerConfiguration: "Provider configuration is invalid.",
  providerTimeout: "The provider request timed out.",
  providerRateLimited: "The provider is rate limited.",
  providerUpstreamFailure: "The provider request failed.",
  providerRefused: "The provider refused the request.",
  internal: "An internal error occurred.",
} as const;
