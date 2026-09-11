import {
  ProviderErrorSchema,
  type Provider,
  type ProviderError,
} from "@workspace/api-zod";

const SAFE_PROVIDER_MESSAGES: Record<ProviderError["code"], string> = {
  configuration_error: "Provider configuration is invalid.",
  timeout: "The provider request timed out.",
  rate_limited: "The provider is rate limited.",
  upstream_error: "The provider request failed.",
  malformed_response: "The provider returned an invalid response.",
  refused: "The provider refused the request.",
};

export function providerError(
  provider: Provider,
  code: ProviderError["code"],
  retryable: boolean,
): ProviderError {
  return {
    code,
    message: SAFE_PROVIDER_MESSAGES[code],
    provider,
    retryable,
  };
}

export function restrictProviderError(
  error: unknown,
  provider: Provider,
): ProviderError {
  const parsed = ProviderErrorSchema.safeParse(error);

  if (parsed.success && parsed.data.provider === provider) {
    return {
      ...parsed.data,
      message: SAFE_PROVIDER_MESSAGES[parsed.data.code],
    };
  }

  // Refusal metadata can come from an upstream provider and must not cross
  // this boundary. Preserve the refusal classification only when the safe
  // provider-error fields remain valid; all other malformed errors retain
  // the generic upstream classification below.
  if (typeof error === "object" && error !== null && !Array.isArray(error)) {
    const candidate = error as Record<string, unknown>;
    if (candidate.code === "refused") {
      const restricted = ProviderErrorSchema.safeParse({
        code: candidate.code,
        message: candidate.message,
        provider: candidate.provider,
        retryable: candidate.retryable,
      });

      if (
        restricted.success &&
        restricted.data.provider === provider &&
        restricted.data.code === "refused"
      ) {
        return {
          ...restricted.data,
          message: SAFE_PROVIDER_MESSAGES.refused,
        };
      }
    }
  }

  return providerError(provider, "upstream_error", true);
}

export { SAFE_PROVIDER_MESSAGES };