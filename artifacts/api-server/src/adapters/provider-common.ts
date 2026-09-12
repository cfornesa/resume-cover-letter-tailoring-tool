import {
  GenerateResponseSchema,
  ProviderErrorSchema,
  type Provider,
  type ProviderError,
  type GenerationType,
  type GenerateResponse,
} from "@workspace/api-zod";
import { providerError } from "./errors";

export const MAX_PROVIDER_RETRIES = 5;

export interface ProviderTransportOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

export function safePositiveInteger(
  value: number | undefined,
  fallback: number,
  max: number,
): number {
  if (!Number.isFinite(value) || value === undefined) return fallback;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

export function configuredNumber(
  name: string,
  fallback: number,
  max: number,
): number {
  return safePositiveInteger(Number(process.env[name]), fallback, max);
}

export function cleanBaseUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("invalid provider endpoint");
  }
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

export function endpointFor(baseUrl: string, path: string): string {
  return `${cleanBaseUrl(baseUrl)}/${path.replace(/^\/+/, "")}`;
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError") ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError")
  );
}

function bodyContainsRefusal(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const text = JSON.stringify(body).toLowerCase();
  return [
    "content_filter",
    "safety",
    "refusal",
    "blocked",
    "block_reason",
    "prohibited_content",
    "spii",
  ].some((marker) => text.includes(marker));
}

export function classifyHttpFailure(
  status: number,
  body: unknown,
): { code: ProviderError["code"]; retryable: boolean } {
  if (status === 401 || status === 403) {
    return { code: "configuration_error", retryable: false };
  }
  if (status === 408 || status === 504) {
    return { code: "timeout", retryable: true };
  }
  if (status === 429) {
    return { code: "rate_limited", retryable: true };
  }
  if (status === 451 || bodyContainsRefusal(body)) {
    return { code: "refused", retryable: false };
  }
  if (status >= 500 && status <= 599) {
    return { code: "upstream_error", retryable: true };
  }
  return { code: "upstream_error", retryable: false };
}

function isProviderError(error: unknown, provider: Provider): boolean {
  const parsed = ProviderErrorSchema.safeParse(error);
  return parsed.success && parsed.data.provider === provider;
}

export interface JsonRequestOptions extends ProviderTransportOptions {
  provider: Provider;
  url: string;
  apiKey: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Executes a provider request without ever returning its raw error body.
 * Successful raw JSON is returned to the provider module, which owns the
 * provider-specific response extraction.
 */
export async function requestJson(
  options: JsonRequestOptions,
): Promise<unknown> {
  const timeoutMs =
    safePositiveInteger(options.timeoutMs, 30_000, 120_000) || 30_000;
  const maxRetries = safePositiveInteger(
    options.maxRetries,
    2,
    MAX_PROVIDER_RETRIES,
  );
  const requestFetch = options.fetch ?? globalThis.fetch;
  const sleep =
    options.sleep ??
    ((milliseconds) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  if (!options.apiKey.trim() || !requestFetch) {
    throw providerError(options.provider, "configuration_error", false);
  }

  const body = JSON.stringify(options.body);
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...options.headers,
  };

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await requestFetch(options.url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });

      let responseBody: unknown;
      try {
        responseBody = await response.json();
      } catch {
        if (response.ok) {
          throw providerError(options.provider, "malformed_response", false);
        }
        responseBody = undefined;
      }

      if (response.ok) return responseBody;

      const failure = classifyHttpFailure(response.status, responseBody);
      if (failure.retryable && attempt < maxRetries) {
        await sleep(2 ** attempt * 100);
        continue;
      }
      throw providerError(options.provider, failure.code, failure.retryable);
    } catch (error: unknown) {
      if (isProviderError(error, options.provider)) throw error;

      if (isAbortError(error)) {
        if (attempt < maxRetries) {
          await sleep(2 ** attempt * 100);
          continue;
        }
        throw providerError(options.provider, "timeout", true);
      }

      if (attempt < maxRetries) {
        await sleep(2 ** attempt * 100);
        continue;
      }
      throw providerError(options.provider, "upstream_error", true);
    } finally {
      clearTimeout(timer);
    }
  }

  throw providerError(options.provider, "upstream_error", true);
}

export function parseStructured<T>(
  provider: Provider,
  content: string,
  schema: {
    safeParse(
      value: unknown,
    ): { success: true; data: T } | { success: false };
  },
): T {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw providerError(provider, "malformed_response", false);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw providerError(provider, "malformed_response", false);
  }
  return parsed.data;
}

function parseJsonCandidate(content: string): unknown | undefined {
  const trimmed = content.trim();
  const isFenced = trimmed.startsWith("```");
  const candidates = [trimmed];
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());

  if (!isFenced) {
    const objectStart = trimmed.indexOf("{");
    const objectEnd = trimmed.lastIndexOf("}");
    if (objectStart >= 0 && objectEnd > objectStart) {
      candidates.push(trimmed.slice(objectStart, objectEnd + 1));
    }
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next safe candidate before treating the output as plain text.
    }
  }
  return undefined;
}

/**
 * Generated drafts are user-facing prose, so providers may return useful
 * content without honoring the requested JSON envelope. Prefer the envelope
 * when present, accept fenced or surrounding JSON, and otherwise normalize
 * non-JSON prose into the canonical response shape. Inputs that look like
 * broken JSON remain malformed instead of being silently saved as a draft.
 */
export function parseGeneratedContent(
  provider: Provider,
  type: GenerationType,
  content: string,
): GenerateResponse {
  const trimmed = content.trim();
  const structured = parseJsonCandidate(trimmed);
  if (structured !== undefined) {
    const parsed = GenerateResponseSchema.safeParse(structured);
    if (parsed.success) return parsed.data;
    throw providerError(provider, "malformed_response", false);
  }

  if (/^[\[{`]/.test(trimmed)) {
    throw providerError(provider, "malformed_response", false);
  }

  const parsed = GenerateResponseSchema.safeParse({
    type,
    content: trimmed,
  });
  if (!parsed.success) {
    throw providerError(provider, "malformed_response", false);
  }
  return parsed.data;
}

export function operationPrompt(operation: string, input: unknown): string {
  return (
    `You are the ${operation} operation for a resume tailoring tool. ` +
    "Return only a JSON object matching the requested schema. Do not include markdown.\n" +
    JSON.stringify(input)
  );
}