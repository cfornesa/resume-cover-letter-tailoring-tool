import { PROVIDER_ERROR_MESSAGES } from "@workspace/api-zod";

const PUBLIC_PROVIDER_ERROR_MESSAGES = new Set<string>(
  Object.values(PROVIDER_ERROR_MESSAGES),
);

export function safeProviderErrorMessage(
  error: unknown,
  fallback = "The provider request could not be completed. Check your settings and try again.",
): string {
  if (typeof error !== "object" || error === null || !("data" in error)) {
    return fallback;
  }

  const data = (error as { data?: unknown }).data;
  if (
    typeof data !== "object" ||
    data === null ||
    !("error" in data) ||
    typeof (data as { error?: unknown }).error !== "object" ||
    (data as { error?: unknown }).error === null
  ) {
    return fallback;
  }

  const message = (data as { error: { message?: unknown } }).error.message;
  return typeof message === "string" &&
    PUBLIC_PROVIDER_ERROR_MESSAGES.has(message)
    ? message
    : fallback;
}