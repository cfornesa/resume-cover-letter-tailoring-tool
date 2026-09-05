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

  return providerError(provider, "upstream_error", true);
}

export { SAFE_PROVIDER_MESSAGES };