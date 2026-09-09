import {
  ProviderSettingsSchema,
  ProviderSchema,
  type Provider,
  type ProviderSettings,
} from "@workspace/api-zod";

export const PROVIDER_SETTINGS_STORAGE_KEY = "draftline-provider-settings";

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ProviderSettingsForm = Omit<ProviderSettings, "apiKey"> & {
  apiKey: string;
};

export type PersistedProviderSettings = Omit<ProviderSettings, "apiKey">;

export interface ProviderSettingsSnapshot extends PersistedProviderSettings {
  hasApiKey: boolean;
}

export interface ProviderSettingsStore {
  load(): ProviderSettingsSnapshot;
  save(input: ProviderSettingsForm): ProviderSettingsSnapshot;
  reset(): ProviderSettingsSnapshot;
  getTransientProviderRequestSettings(): ProviderSettings | undefined;
  subscribe(listener: (snapshot: ProviderSettingsSnapshot) => void): () => void;
}

const DEFAULT_PROVIDER: Provider = "openai";

function browserStorage(): SettingsStorage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function optionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeProviderSettingsInput(
  input: ProviderSettingsForm,
): ProviderSettingsForm {
  const baseUrl = optionalText(input.baseUrl);
  const model = optionalText(input.model);
  const organization = optionalText(input.organization);
  return {
    provider: input.provider,
    apiKey: input.apiKey.trim(),
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(organization ? { organization } : {}),
  };
}

function readPersistedSettings(storage: SettingsStorage | undefined): PersistedProviderSettings {
  if (!storage) return { provider: DEFAULT_PROVIDER };

  try {
    const raw = storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY);
    if (!raw) return { provider: DEFAULT_PROVIDER };

    const parsed: unknown = JSON.parse(raw);
    const result = ProviderSettingsSchema.omit({ apiKey: true }).safeParse(parsed);
    return result.success ? result.data : { provider: DEFAULT_PROVIDER };
  } catch {
    return { provider: DEFAULT_PROVIDER };
  }
}

function toSnapshot(
  settings: PersistedProviderSettings,
  apiKey: string,
): ProviderSettingsSnapshot {
  return { ...settings, hasApiKey: apiKey.length > 0 };
}

export function maskApiKey(apiKey: string): string {
  return apiKey ? "••••••••" : "";
}

export function createProviderSettingsStore(
  storage: SettingsStorage | undefined = browserStorage(),
): ProviderSettingsStore {
  let persisted = readPersistedSettings(storage);
  let transientApiKey = "";
  let transientProvider: Provider | undefined;
  const listeners = new Set<(snapshot: ProviderSettingsSnapshot) => void>();

  const load = (): ProviderSettingsSnapshot =>
    toSnapshot(persisted, transientApiKey);
  const notify = () => {
    const snapshot = load();
    for (const listener of listeners) listener(snapshot);
  };

  const save = (input: ProviderSettingsForm): ProviderSettingsSnapshot => {
    const normalized = normalizeProviderSettingsInput(input);
    const existingKey =
      normalized.apiKey ||
      (transientProvider === normalized.provider ? transientApiKey : "");
    const parsed = ProviderSettingsSchema.safeParse({
      ...normalized,
      apiKey: existingKey,
    });

    if (!parsed.success) {
      throw parsed.error;
    }

    const { apiKey, ...nonSecretSettings } = parsed.data;
    persisted = nonSecretSettings;
    transientApiKey = apiKey;
    transientProvider = parsed.data.provider;

    try {
      storage?.setItem(
        PROVIDER_SETTINGS_STORAGE_KEY,
        JSON.stringify(nonSecretSettings),
      );
    } catch {
      // A browser can reject storage (private mode, quota, or policy). The
      // current tab still keeps the non-secret settings and transient key.
    }

    const snapshot = toSnapshot(persisted, transientApiKey);
    notify();
    return snapshot;
  };

  const reset = (): ProviderSettingsSnapshot => {
    persisted = { provider: DEFAULT_PROVIDER };
    transientApiKey = "";
    transientProvider = undefined;
    try {
      storage?.removeItem(PROVIDER_SETTINGS_STORAGE_KEY);
    } catch {
      // Resetting the in-memory state remains useful when storage is blocked.
    }
    const snapshot = toSnapshot(persisted, transientApiKey);
    notify();
    return snapshot;
  };

  const getTransientProviderRequestSettings = () => {
    if (!transientApiKey || !transientProvider) return undefined;
    return {
      provider: persisted.provider,
      apiKey: transientApiKey,
      ...(persisted.baseUrl ? { baseUrl: persisted.baseUrl } : {}),
      ...(persisted.model ? { model: persisted.model } : {}),
      ...(persisted.organization
        ? { organization: persisted.organization }
        : {}),
    };
  };

  return {
    load,
    save,
    reset,
    getTransientProviderRequestSettings,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const providerSettingsStore = createProviderSettingsStore();

export { ProviderSchema };