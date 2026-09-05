import {
  ProviderFixtureAtsCheckRequestSchema,
  ProviderFixtureGenerateRequestSchema,
  ProviderFixtureModeSchema,
  ProviderFixtureParseRequestSchema,
  type ProviderFixtureMode,
} from "@workspace/api-zod";

/**
 * The fixture is compiled into the browser only as a development affordance.
 * Vite replaces DEV at build time, so a production bundle cannot turn this
 * mode on through a query string or persisted browser setting.
 */
export const providerFixtureAvailable =
  import.meta.env.DEV &&
  import.meta.env.VITE_DRAFTLINE_PROVIDER_FIXTURE === "1";

let enabled = false;
let mode: ProviderFixtureMode = "success";

export function getProviderFixtureSettings():
  | { fixtureMode: ProviderFixtureMode }
  | undefined {
  return providerFixtureAvailable && enabled ? { fixtureMode: mode } : undefined;
}

export function setProviderFixtureEnabled(next: boolean): void {
  enabled = providerFixtureAvailable && next;
}

export function setProviderFixtureMode(next: ProviderFixtureMode): void {
  mode = ProviderFixtureModeSchema.parse(next);
}

export function getProviderFixtureMode(): ProviderFixtureMode {
  return mode;
}

type FixtureOperation = "parse-jd" | "generate" | "ats-check";

export async function requestProviderFixture(
  operation: FixtureOperation,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const schema =
    operation === "parse-jd"
      ? ProviderFixtureParseRequestSchema
      : operation === "generate"
        ? ProviderFixtureGenerateRequestSchema
        : ProviderFixtureAtsCheckRequestSchema;
  const parsed = schema.parse(body);
  const response = await fetch(`/api/provider-fixture/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(parsed),
    signal,
  });
  const responseBody: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw { data: responseBody };
  }
  return responseBody;
}