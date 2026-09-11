import {
  ProviderFixtureAtsCheckRequestSchema,
  ProviderFixtureGenerateRequestSchema,
  ProviderFixtureModeSchema,
  ProviderFixtureOperationSchema,
  ProviderFixtureParseRequestSchema,
  PROVIDER_ERROR_MESSAGES,
  SafeErrorResponseSchema,
  type ProviderFixtureOperation,
  type ProviderFixtureMode,
} from "@workspace/api-zod";

/**
 * The fixture is compiled into the browser only as a development affordance.
 * Vite replaces DEV at build time, so a production bundle cannot turn this
 * mode on through a query string or persisted browser setting.
 */
export const providerFixtureAvailable =
  import.meta.env?.DEV &&
  import.meta.env?.VITE_DRAFTLINE_PROVIDER_FIXTURE === "1";

let enabled = false;
let mode: ProviderFixtureMode = "success";
const listeners = new Set<() => void>();

export function getProviderFixtureSettings():
  | { fixtureMode: ProviderFixtureMode }
  | undefined {
  return providerFixtureAvailable && enabled ? { fixtureMode: mode } : undefined;
}

export function setProviderFixtureEnabled(next: boolean): void {
  enabled = providerFixtureAvailable && next;
  for (const listener of listeners) listener();
}

export function setProviderFixtureMode(next: ProviderFixtureMode): void {
  mode = ProviderFixtureModeSchema.parse(next);
}

export function getProviderFixtureMode(): ProviderFixtureMode {
  return mode;
}

export function subscribeProviderFixture(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function requestProviderFixture(
  operation: ProviderFixtureOperation,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const schema = (() => {
    switch (operation) {
      case "parse-jd":
        return ProviderFixtureParseRequestSchema;
      case "generate":
        return ProviderFixtureGenerateRequestSchema;
      case "ats-check":
        return ProviderFixtureAtsCheckRequestSchema;
      default: {
        const unsupportedOperation: never = operation;
        throw new Error(
          `Unsupported provider fixture operation: ${unsupportedOperation}`,
        );
      }
    }
  })();
  ProviderFixtureOperationSchema.parse(operation);
  const parsed = schema.parse(body);
  const response = await fetch(`/api/provider-fixture/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(parsed),
    signal,
  });
  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    if (response.ok) {
      throw {
        data: SafeErrorResponseSchema.parse({
          error: {
            code: "provider_error",
            message: PROVIDER_ERROR_MESSAGES.malformed_response,
          },
        }),
      };
    }
    responseBody = undefined;
  }
  if (!response.ok) {
    const safeError = SafeErrorResponseSchema.safeParse(responseBody);
    throw { data: safeError.success ? safeError.data : undefined };
  }
  return responseBody;
}