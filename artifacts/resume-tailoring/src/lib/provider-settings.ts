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
  subscribe?(listener: () => void): () => void;
}

export type ProviderSettingsForm = Omit<ProviderSettings, "apiKey"> & {
  apiKey: string;
  name?: string;
};

export type ProviderProfile = ProviderSettings & {
  id: string;
  name: string;
};

export type ProviderProfileInput = Omit<ProviderProfile, "id" | "name"> & {
  name?: string;
};

export type ProviderProfileSnapshot = Omit<ProviderProfile, "apiKey"> & {
  hasApiKey: boolean;
};

export interface ProviderSettingsSnapshot {
  activeProfileId?: string;
  profiles: ProviderProfileSnapshot[];
  provider: Provider;
  baseUrl?: string;
  model?: string;
  organization?: string;
  hasApiKey: boolean;
}

export interface ProviderSettingsStore {
  load(): ProviderSettingsSnapshot;
  listProfiles(): ProviderProfileSnapshot[];
  getActiveProfileId(): string | undefined;
  rehydrate(): ProviderSettingsSnapshot;
  save(input: ProviderSettingsForm): ProviderSettingsSnapshot;
  saveProfile(
    input: ProviderProfileInput,
    profileId?: string,
  ): ProviderSettingsSnapshot;
  select(profileId: string): ProviderSettingsSnapshot;
  deleteProfile(profileId: string): ProviderSettingsSnapshot;
  reset(): ProviderSettingsSnapshot;
  getTransientProviderRequestSettings(): ProviderSettings | undefined;
  hasTransientProviderRequestAccess(profileId: string | undefined): boolean;
  subscribe(listener: (snapshot: ProviderSettingsSnapshot) => void): () => void;
}

const DEFAULT_PROVIDER: Provider = "openai";

export function providerProfileToForm(
  profile?: ProviderProfileSnapshot,
): ProviderSettingsForm {
  return {
    provider: profile?.provider ?? DEFAULT_PROVIDER,
    apiKey: "",
    name: profile?.name ?? "",
    ...(profile?.baseUrl ? { baseUrl: profile.baseUrl } : {}),
    ...(profile?.model ? { model: profile.model } : {}),
    ...(profile?.organization ? { organization: profile.organization } : {}),
  };
}

const LEGACY_PROFILE_ID = "legacy-provider-profile";

type PersistedProviderProfile = ProviderProfile;
type PersistedProviderSettings = {
  profiles: PersistedProviderProfile[];
  activeProfileId?: string;
};

function browserStorage(): SettingsStorage | undefined {
  if (typeof window === "undefined") return undefined;
  const secretsKey = `${PROVIDER_SETTINGS_STORAGE_KEY}:keys`;
  const getStorages = () => ({
    metadataStorage: window.localStorage,
    keyStorage: window.localStorage,
    legacyKeyStorage: window.sessionStorage,
  });
  const readSecrets = (storage: SettingsStorage): Record<string, string> => {
    try {
      const parsed = JSON.parse(storage.getItem(secretsKey) ?? "{}");
      if (typeof parsed !== "object" || parsed === null) return {};
      return Object.entries(parsed).reduce<Record<string, string>>(
        (secrets, [profileId, value]) => {
          if (typeof value === "string" && value.length > 0) {
            secrets[profileId] = value;
          }
          return secrets;
        },
        {},
      );
    } catch {
      return {};
    }
  };
  const readPersistentSecrets = () => {
    const { keyStorage, legacyKeyStorage } = getStorages();
    const persistentSecrets = readSecrets(keyStorage);
    const legacySecrets = readSecrets(legacyKeyStorage);
    const mergedSecrets = { ...legacySecrets, ...persistentSecrets };
    if (Object.keys(legacySecrets).some((id) => !(id in persistentSecrets))) {
      try {
        keyStorage.setItem(secretsKey, JSON.stringify(mergedSecrets));
      } catch {
        // Keep the migrated key available in this tab if persistent storage is
        // temporarily unavailable; the next successful write will retry it.
      }
    }
    return mergedSecrets;
  };
  return {
    getItem(key) {
      const { metadataStorage } = getStorages();
      const metadata = metadataStorage.getItem(key);
      if (!metadata) return null;
      if (key !== PROVIDER_SETTINGS_STORAGE_KEY) return metadata;
      try {
        const parsed = JSON.parse(metadata) as {
          profiles?: Array<Record<string, unknown>>;
          activeProfileId?: string;
        };
        const secrets = readPersistentSecrets();
        return JSON.stringify({
          ...parsed,
          profiles: (parsed.profiles ?? []).map((profile) => ({
            ...profile,
            apiKey:
              typeof secrets[String(profile.id)] === "string"
                ? secrets[String(profile.id)]
                : "",
          })),
        });
      } catch {
        return metadata;
      }
    },
    setItem(key, value) {
      const { metadataStorage, keyStorage, legacyKeyStorage } = getStorages();
      if (key !== PROVIDER_SETTINGS_STORAGE_KEY) {
        metadataStorage.setItem(key, value);
        return;
      }
      const parsed = JSON.parse(value) as {
        profiles?: Array<Record<string, unknown>>;
        activeProfileId?: string;
      };
      const secrets: Record<string, string> = {};
      Object.assign(secrets, readPersistentSecrets());
      const profiles = (parsed.profiles ?? []).map((profile) => {
        const { apiKey, ...metadata } = profile;
        if (typeof apiKey === "string" && apiKey) {
          secrets[String(profile.id)] = apiKey;
        }
        return metadata;
      });
      const profileIds = new Set(
        profiles
          .map((profile) => profile.id)
          .filter(
            (profileId): profileId is string => typeof profileId === "string",
          ),
      );
      for (const profileId of Object.keys(secrets)) {
        if (!profileIds.has(profileId)) delete secrets[profileId];
      }
      // Write the key vault first so another tab that receives the metadata
      // storage event can immediately rehydrate the matching credentials.
      keyStorage.setItem(secretsKey, JSON.stringify(secrets));
      metadataStorage.setItem(
        key,
        JSON.stringify({ profiles, activeProfileId: parsed.activeProfileId }),
      );
      try {
        legacyKeyStorage.removeItem(secretsKey);
      } catch {
        // Legacy session storage cleanup is best-effort after migration.
      }
    },
    removeItem(key) {
      const { metadataStorage, keyStorage, legacyKeyStorage } = getStorages();
      metadataStorage.removeItem(key);
      if (key === PROVIDER_SETTINGS_STORAGE_KEY) {
        keyStorage.removeItem(secretsKey);
        try {
          legacyKeyStorage.removeItem(secretsKey);
        } catch {
          // Legacy session storage cleanup is best-effort.
        }
      }
    },
    subscribe(listener) {
      const handleStorage = (event: StorageEvent) => {
        let metadataStorage: Storage;
        let keyStorage: Storage;
        try {
          ({ metadataStorage, keyStorage } = getStorages());
        } catch {
          // A temporary browser policy failure should not clear the in-memory
          // profile list. The settings page can retry once storage recovers.
          return;
        }
        if (
          event.storageArea !== metadataStorage ||
          (event.key !== null && event.key !== PROVIDER_SETTINGS_STORAGE_KEY)
        ) {
          return;
        }
        if (
          event.key === null ||
          event.key === PROVIDER_SETTINGS_STORAGE_KEY
        ) {
          try {
            if (event.key === null || event.newValue === null) {
              keyStorage.removeItem(secretsKey);
            } else {
              const parsed = JSON.parse(event.newValue) as {
                profiles?: Array<Record<string, unknown>>;
              };
              if (!Array.isArray(parsed.profiles)) {
                keyStorage.removeItem(secretsKey);
                listener();
                return;
              }
              const profileIds = new Set(
                parsed.profiles
                  .map((profile) => profile.id)
                  .filter(
                    (profileId): profileId is string =>
                      typeof profileId === "string",
                  ),
              );
              const secrets = JSON.parse(
                keyStorage.getItem(secretsKey) ?? "{}",
              ) as Record<string, unknown>;
              const retainedSecrets = Object.fromEntries(
                Object.entries(secrets).filter(([profileId]) =>
                  profileIds.has(profileId),
                ),
              );
              keyStorage.setItem(secretsKey, JSON.stringify(retainedSecrets));
            }
          } catch {
            // Keep an unreadable browser event from blocking settings recovery.
          }
        }
        listener();
      };
      window.addEventListener("storage", handleStorage);
      return () => window.removeEventListener("storage", handleStorage);
    },
  };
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
  const name = optionalText(input.name);
  return {
    provider: input.provider,
    apiKey: input.apiKey.trim(),
    ...(name ? { name } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(organization ? { organization } : {}),
  };
}

function createProfileId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `provider-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function profileName(provider: Provider, name?: string): string {
  return name?.trim() || `${provider[0].toUpperCase()}${provider.slice(1)} connection`;
}

function toSnapshot(
  profiles: PersistedProviderProfile[],
  activeProfileId: string | undefined,
): ProviderSettingsSnapshot {
  const summaries = profiles.map(({ apiKey, ...profile }) => ({
    ...profile,
    hasApiKey: apiKey.length > 0,
  }));
  const active = profiles.find((profile) => profile.id === activeProfileId);
  return {
    ...(active ? { activeProfileId: active.id } : {}),
    profiles: summaries,
    provider: active?.provider ?? DEFAULT_PROVIDER,
    ...(active?.baseUrl ? { baseUrl: active.baseUrl } : {}),
    ...(active?.model ? { model: active.model } : {}),
    ...(active?.organization ? { organization: active.organization } : {}),
    hasApiKey: Boolean(active?.apiKey),
  };
}

function validProfile(value: unknown): value is PersistedProviderProfile {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const settingsWithoutKey = {
    provider: candidate.provider,
    ...(candidate.baseUrl ? { baseUrl: candidate.baseUrl } : {}),
    ...(candidate.model ? { model: candidate.model } : {}),
    ...(candidate.organization ? { organization: candidate.organization } : {}),
  };
  const parsed =
    typeof candidate.apiKey === "string" && candidate.apiKey
      ? ProviderSettingsSchema.safeParse({
          ...settingsWithoutKey,
          apiKey: candidate.apiKey,
        })
      : ProviderSettingsSchema.omit({ apiKey: true }).safeParse(settingsWithoutKey);
  return (
    parsed.success &&
    typeof candidate.id === "string" &&
    Boolean(candidate.id.trim()) &&
    typeof candidate.name === "string" &&
    Boolean(candidate.name.trim())
  );
}

function readPersistedSettings(
  storage: SettingsStorage | undefined,
  options: { throwOnStorageError?: boolean } = {},
): PersistedProviderSettings {
  if (!storage) return { profiles: [] };

  let raw: string | null;
  try {
    raw = storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY);
  } catch (error) {
    if (options.throwOnStorageError) throw error;
    // Invalid or inaccessible settings should leave resume intake usable.
    return { profiles: [] };
  }
  if (!raw) return { profiles: [] };

  try {
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed === "object" && parsed !== null) {
      const candidate = parsed as Record<string, unknown>;
      if (Array.isArray(candidate.profiles)) {
        const profiles = candidate.profiles.filter(validProfile);
        const activeProfileId =
          typeof candidate.activeProfileId === "string" &&
          profiles.some((profile) => profile.id === candidate.activeProfileId)
            ? candidate.activeProfileId
            : profiles[0]?.id;
        return { profiles, ...(activeProfileId ? { activeProfileId } : {}) };
      }

      // The old format persisted only provider preferences. It had no key to
      // migrate because the key was intentionally held in tab memory.
      const legacy = ProviderSettingsSchema.omit({ apiKey: true }).safeParse(parsed);
      if (legacy.success) {
        const profile: PersistedProviderProfile = {
          id: LEGACY_PROFILE_ID,
          name: profileName(legacy.data.provider),
          provider: legacy.data.provider,
          apiKey: "",
          ...(legacy.data.baseUrl ? { baseUrl: legacy.data.baseUrl } : {}),
          ...(legacy.data.model ? { model: legacy.data.model } : {}),
          ...(legacy.data.organization
            ? { organization: legacy.data.organization }
            : {}),
        };
        return { profiles: [profile], activeProfileId: profile.id };
      }
    }
  } catch {
    // Invalid settings should leave resume intake usable.
  }
  return { profiles: [] };
}

export function maskApiKey(apiKey: string): string {
  return apiKey ? "••••••••" : "";
}

export function createProviderSettingsStore(
  storage: SettingsStorage | undefined = browserStorage(),
): ProviderSettingsStore {
  let settingsStorage = storage;
  const resolveStorage = () => {
    if (!settingsStorage) settingsStorage = browserStorage();
    return settingsStorage;
  };
  let persisted = readPersistedSettings(resolveStorage());
  let persistencePending = false;
  const listeners = new Set<(snapshot: ProviderSettingsSnapshot) => void>();

  const load = (): ProviderSettingsSnapshot =>
    toSnapshot(persisted.profiles, persisted.activeProfileId);
  const notify = () => {
    const snapshot = load();
    for (const listener of listeners) listener(snapshot);
  };
  resolveStorage()?.subscribe?.(() => {
    if (persistencePending) return;
    try {
      persisted = readPersistedSettings(resolveStorage(), {
        throwOnStorageError: true,
      });
    } catch {
      // Keep the last usable metadata until a later explicit rehydrate.
      return;
    }
    notify();
  });
  const persist = () => {
    const currentStorage = resolveStorage();
    if (!currentStorage) return;
    try {
      currentStorage.setItem(
        PROVIDER_SETTINGS_STORAGE_KEY,
        JSON.stringify(persisted),
      );
      persistencePending = false;
    } catch {
      persistencePending = true;
      // Keep the in-memory collection usable when browser storage is blocked.
    }
  };

  const rehydrate = (): ProviderSettingsSnapshot => {
    const currentStorage = resolveStorage();
    if (!currentStorage) return load();
    if (persistencePending) {
      persist();
      if (persistencePending) {
        throw new Error("Browser storage is not available. Try again.");
      }
    }
    persisted = readPersistedSettings(currentStorage, {
      throwOnStorageError: true,
    });
    notify();
    return load();
  };

  const saveProfile = (
    input: ProviderProfileInput,
    profileId?: string,
  ): ProviderSettingsSnapshot => {
    const normalized = normalizeProviderSettingsInput(input);
    const current = profileId
      ? persisted.profiles.find((profile) => profile.id === profileId)
      : undefined;
    const apiKey = normalized.apiKey || current?.apiKey || "";
    const { name, ...settings } = normalized;
    const parsed = ProviderSettingsSchema.safeParse({
      ...settings,
      apiKey,
    });
    if (!parsed.success) throw parsed.error;
    if (!apiKey) {
      throw new Error("Enter an API key before saving this AI profile.");
    }

    const profile: PersistedProviderProfile = {
      id: profileId ?? createProfileId(),
      name: profileName(parsed.data.provider, name),
      ...parsed.data,
    };
    const profiles = current
      ? persisted.profiles.map((candidate) =>
          candidate.id === profile.id ? profile : candidate,
        )
      : [...persisted.profiles, profile];
    persisted = {
      profiles,
      activeProfileId: profile.id,
    };
    persist();
    notify();
    return load();
  };

  const save = (input: ProviderSettingsForm): ProviderSettingsSnapshot =>
    saveProfile(input, persisted.activeProfileId);

  const select = (profileId: string): ProviderSettingsSnapshot => {
    if (!persisted.profiles.some((profile) => profile.id === profileId)) {
      throw new Error("That AI profile is no longer available.");
    }
    persisted = { ...persisted, activeProfileId: profileId };
    persist();
    notify();
    return load();
  };

  const deleteProfile = (profileId: string): ProviderSettingsSnapshot => {
    const profiles = persisted.profiles.filter(
      (profile) => profile.id !== profileId,
    );
    const activeProfileId =
      persisted.activeProfileId === profileId
        ? profiles[0]?.id
        : persisted.activeProfileId && profiles.some(
              (profile) => profile.id === persisted.activeProfileId,
            )
          ? persisted.activeProfileId
          : profiles[0]?.id;
    persisted = { profiles, ...(activeProfileId ? { activeProfileId } : {}) };
    persist();
    notify();
    return load();
  };

  const reset = (): ProviderSettingsSnapshot => {
    persisted = { profiles: [] };
    try {
      storage?.removeItem(PROVIDER_SETTINGS_STORAGE_KEY);
    } catch {
      // Resetting in-memory state remains useful when storage is blocked.
    }
    const snapshot = load();
    notify();
    return snapshot;
  };

  const getTransientProviderRequestSettings = () => {
    const active = persisted.profiles.find(
      (profile) => profile.id === persisted.activeProfileId,
    );
    if (!active?.apiKey) return undefined;
    return {
      provider: active.provider,
      apiKey: active.apiKey,
      ...(active.baseUrl ? { baseUrl: active.baseUrl } : {}),
      ...(active.model ? { model: active.model } : {}),
      ...(active.organization ? { organization: active.organization } : {}),
    };
  };
  const hasTransientProviderRequestAccess = (profileId: string | undefined) => {
    if (!profileId) return false;
    const active = persisted.profiles.find(
      (profile) => profile.id === profileId,
    );
    return Boolean(active?.apiKey && persisted.activeProfileId === profileId);
  };

  return {
    load,
    listProfiles: () => load().profiles,
    getActiveProfileId: () => persisted.activeProfileId,
    rehydrate,
    save,
    saveProfile,
    select,
    deleteProfile,
    reset,
    getTransientProviderRequestSettings,
    hasTransientProviderRequestAccess,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const providerSettingsStore = createProviderSettingsStore();

export { ProviderSchema };