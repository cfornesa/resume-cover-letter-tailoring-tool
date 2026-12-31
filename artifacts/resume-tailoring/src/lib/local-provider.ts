import {
  GeneratedContentSchema,
  LocalGeneratePrepareRequestSchema,
  LocalGeneratePrepareResponseSchema,
  LocalGenerateValidateRequestSchema,
  PROVIDER_ERROR_MESSAGES,
  SafeErrorResponseSchema,
  type LocalGeneratePrepareRequest,
  type Provider,
} from "@workspace/api-zod";

export const LOCAL_PROVIDER_SETTINGS_STORAGE_KEY =
  "draftline-local-provider-settings";
export const LOCAL_PROVIDER_DEFAULT_BASE_URL = "http://localhost:11434";

export const localProviderAvailable =
  import.meta.env?.VITE_DRAFTLINE_LOCAL_PROVIDER === "1";

const REMOTE_PROVIDER_OPTIONS = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "gemini", label: "Google Gemini" },
  { value: "mistral", label: "Mistral" },
  { value: "opencode-go", label: "OpenCode Go" },
] as const satisfies readonly { value: Provider; label: string }[];

export type ProviderChoice = {
  value: Provider | "local";
  label: string;
};

export function getProviderOptions(
  includeLocal: boolean,
): ProviderChoice[] {
  const remoteOptions = REMOTE_PROVIDER_OPTIONS.map((option) => ({ ...option }));
  return includeLocal
    ? [...remoteOptions, { value: "local", label: "Local" }]
    : remoteOptions;
}

export type LocalProviderSettings = {
  enabled: boolean;
  baseUrl: string;
  model: string;
};

export interface LocalProviderStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  subscribe?(listener: () => void): () => void;
}

const DEFAULT_SETTINGS: LocalProviderSettings = {
  enabled: false,
  baseUrl: LOCAL_PROVIDER_DEFAULT_BASE_URL,
  model: "",
};

function browserStorage(): LocalProviderStorage | undefined {
  if (typeof window === "undefined") return undefined;
  return {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    subscribe(listener) {
      const handle = (event: StorageEvent) => {
        if (event.key === LOCAL_PROVIDER_SETTINGS_STORAGE_KEY) listener();
      };
      window.addEventListener("storage", handle);
      return () => window.removeEventListener("storage", handle);
    },
  };
}

function normalizeSettings(
  value: Partial<LocalProviderSettings>,
): LocalProviderSettings {
  const baseUrl =
    typeof value.baseUrl === "string" && value.baseUrl.trim()
      ? value.baseUrl.trim().replace(/\/+$/, "")
      : LOCAL_PROVIDER_DEFAULT_BASE_URL;
  const model = typeof value.model === "string" ? value.model.trim() : "";
  const enabled = value.enabled === true;
  const url = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    baseUrl.length > 2000 ||
    model.length > 200
  ) {
    throw new Error("Check the Local provider settings and try again.");
  }
  return { enabled, baseUrl, model };
}

function readSettings(storage?: LocalProviderStorage): LocalProviderSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(LOCAL_PROVIDER_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const value = JSON.parse(raw) as Partial<LocalProviderSettings>;
    return normalizeSettings(value);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export interface LocalProviderSettingsStore {
  load(): LocalProviderSettings;
  save(value: LocalProviderSettings): LocalProviderSettings;
  subscribe(listener: (settings: LocalProviderSettings) => void): () => void;
  hasRequestAccess(snapshot: LocalProviderSettings): boolean;
}

export function createLocalProviderSettingsStore(
  storage: LocalProviderStorage | undefined = browserStorage(),
): LocalProviderSettingsStore {
  let settings = readSettings(storage);
  const listeners = new Set<(value: LocalProviderSettings) => void>();
  const notify = () => {
    listeners.forEach((listener) => listener({ ...settings }));
  };
  const rehydrate = () => {
    settings = readSettings(storage);
    notify();
  };
  return {
    load: () => ({ ...settings }),
    save(value) {
      settings = normalizeSettings(value);
      try {
        storage?.setItem(
          LOCAL_PROVIDER_SETTINGS_STORAGE_KEY,
          JSON.stringify(settings),
        );
      } catch {
        throw new Error(
          "Local provider settings could not be saved in this browser.",
        );
      }
      notify();
      return { ...settings };
    },
    subscribe(listener) {
      listeners.add(listener);
      const unsubscribeStorage = storage?.subscribe?.(rehydrate);
      return () => {
        listeners.delete(listener);
        unsubscribeStorage?.();
      };
    },
    hasRequestAccess(snapshot) {
      return (
        settings.enabled &&
        settings.enabled === snapshot.enabled &&
        settings.baseUrl === snapshot.baseUrl &&
        settings.model === snapshot.model
      );
    },
  };
}

export const localProviderSettingsStore = createLocalProviderSettingsStore();

function safeProviderError(message: string): never {
  throw {
    data: {
      error: {
        code: "provider_error",
        message,
      },
    },
  };
}

async function responseBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function postApi<T>(
  fetcher: typeof fetch,
  path: string,
  body: unknown,
  signal: AbortSignal | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetcher(path, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    safeProviderError(PROVIDER_ERROR_MESSAGES.upstream_error);
  }
  const value = await responseBody(response);
  if (!response.ok) {
    const safeError = SafeErrorResponseSchema.safeParse(value);
    if (safeError.success) throw { data: safeError.data };
    safeProviderError(PROVIDER_ERROR_MESSAGES.upstream_error);
  }
  const parsed = parse(value);
  if (parsed === undefined) {
    safeProviderError(PROVIDER_ERROR_MESSAGES.malformed_response);
  }
  return parsed;
}

function localCompletionUrl(baseUrl: string): string {
  const settings = normalizeSettings({ enabled: true, baseUrl, model: "check" });
  const url = new URL(settings.baseUrl);
  const path = url.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "");
  url.pathname = `${path}/v1/chat/completions`.replace(/^\/\//, "/");
  return url.toString();
}

export async function requestLocalProviderGeneration(
  settings: LocalProviderSettings,
  request: LocalGeneratePrepareRequest,
  signal?: AbortSignal,
  options: { apiFetch?: typeof fetch; localFetch?: typeof fetch } = {},
): Promise<unknown> {
  const normalizedSettings = normalizeSettings(settings);
  if (!normalizedSettings.enabled || !normalizedSettings.model) {
    safeProviderError(PROVIDER_ERROR_MESSAGES.configuration_error);
  }
  const validRequest = LocalGeneratePrepareRequestSchema.parse(request);
  const apiFetch = options.apiFetch ?? globalThis.fetch;
  const localFetch = options.localFetch ?? globalThis.fetch;
  if (!apiFetch || !localFetch) {
    safeProviderError(PROVIDER_ERROR_MESSAGES.configuration_error);
  }

  const prepared = await postApi(
    apiFetch,
    "/api/local-provider/prepare",
    validRequest,
    signal,
    (value) => LocalGeneratePrepareResponseSchema.parse(value),
  );

  let completionResponse: Response;
  try {
    completionResponse = await localFetch(
      localCompletionUrl(normalizedSettings.baseUrl),
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: normalizedSettings.model,
          messages: prepared.messages,
          response_format: { type: "json_object" },
        }),
        signal,
      },
    );
  } catch {
    safeProviderError(PROVIDER_ERROR_MESSAGES.upstream_error);
  }
  const completion = await responseBody(completionResponse);
  if (!completionResponse.ok) {
    safeProviderError(PROVIDER_ERROR_MESSAGES.upstream_error);
  }
  const validationRequest = LocalGenerateValidateRequestSchema.parse({
    type: validRequest.type,
    resumeText: validRequest.resumeText,
    parsedJD: validRequest.parsedJD,
    completion,
  });
  return postApi(
    apiFetch,
    "/api/local-provider/validate",
    validationRequest,
    signal,
    (value) => GeneratedContentSchema.parse(value),
  );
}
