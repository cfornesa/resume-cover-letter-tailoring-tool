import {
  ProviderSettingsSchema,
  ProviderSchema,
  type Provider,
  type ProviderSettings,
} from "@workspace/api-zod";

export const PROVIDER_SETTINGS_STORAGE_KEY = "draftline-provider-settings";
export const PROVIDER_KEY_STORAGE_KEY = `${PROVIDER_SETTINGS_STORAGE_KEY}:keys`;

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
export type ProviderProfile = ProviderSettings & { id: string; name: string };
export type ProviderProfileInput = Omit<ProviderProfile, "id" | "name"> & {
  name?: string;
};
export type ProviderProfileSnapshot = Omit<ProviderProfile, "apiKey"> & {
  hasApiKey: boolean;
};

export interface RemoteProviderProfile {
  id: string;
  name: string;
  provider: Provider;
  baseUrl?: string;
  model?: string;
  organization?: string;
  hasApiKey: boolean;
}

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
  saveProfile(input: ProviderProfileInput, profileId?: string): ProviderSettingsSnapshot;
  select(profileId: string): ProviderSettingsSnapshot;
  deleteProfile(profileId: string): ProviderSettingsSnapshot;
  reset(): ProviderSettingsSnapshot;
  replaceRemoteProfiles(profiles: RemoteProviderProfile[], activeProfileId?: string): ProviderSettingsSnapshot;
  setRemoteApiKey(profileId: string, apiKey: string): ProviderSettingsSnapshot;
  getTransientProviderRequestSettings(): ProviderSettings | undefined;
  hasTransientProviderRequestAccess(profileId: string | undefined): boolean;
  hasRejectedLegacyCredential(): boolean;
  subscribe(listener: (snapshot: ProviderSettingsSnapshot) => void): () => void;
}

const DEFAULT_PROVIDER: Provider = "openai";

export function providerProfileToForm(profile?: ProviderProfileSnapshot): ProviderSettingsForm {
  return {
    provider: profile?.provider ?? DEFAULT_PROVIDER,
    apiKey: "",
    name: profile?.name ?? "",
    ...(profile?.baseUrl ? { baseUrl: profile.baseUrl } : {}),
    ...(profile?.model ? { model: profile.model } : {}),
    ...(profile?.organization ? { organization: profile.organization } : {}),
  };
}

type StoredProfile = ProviderProfile & { remoteHasApiKey?: boolean };
type PersistedProfile = Omit<ProviderProfileSnapshot, "hasApiKey"> & {
  hasApiKey?: boolean;
};
type PersistedSettings = { profiles: PersistedProfile[]; activeProfileId?: string };

function createProfileId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `profile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function profileName(provider: Provider, name?: string): string {
  return name?.trim() || `${provider[0].toUpperCase()}${provider.slice(1)} profile`;
}

export function normalizeProviderSettingsInput(input: ProviderProfileInput): ProviderProfileInput {
  const optional = (value: string | undefined) => {
    const result = value?.trim();
    return result || undefined;
  };
  return {
    provider: input.provider,
    apiKey: input.apiKey.trim(),
    ...(optional(input.name) ? { name: optional(input.name) } : {}),
    ...(optional(input.baseUrl) ? { baseUrl: optional(input.baseUrl) } : {}),
    ...(optional(input.model) ? { model: optional(input.model) } : {}),
    ...(optional(input.organization) ? { organization: optional(input.organization) } : {}),
  };
}

export function maskApiKey(value: string): string {
  if (!value) return "••••••••";
  return value.length <= 8
    ? "••••••••"
    : `${value.slice(0, 3)}${"•".repeat(Math.min(12, value.length - 6))}${value.slice(-3)}`;
}

function browserStorage(): SettingsStorage | undefined {
  if (typeof window === "undefined") return undefined;
  return {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
    removeItem: (key) => window.localStorage.removeItem(key),
    subscribe(listener) {
      const handle = (event: StorageEvent) => {
        if (event.key === PROVIDER_SETTINGS_STORAGE_KEY) listener();
      };
      window.addEventListener("storage", handle);
      return () => window.removeEventListener("storage", handle);
    },
  };
}

function rejectLegacyCredentials(): boolean {
  if (typeof window === "undefined") return false;
  let rejected = false;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      if (storage.getItem(PROVIDER_KEY_STORAGE_KEY)) rejected = true;
      storage.removeItem(PROVIDER_KEY_STORAGE_KEY);
    } catch {
      // Safe metadata recovery still works when browser storage is blocked.
    }
  }
  return rejected;
}

function readPersisted(storage?: SettingsStorage): PersistedSettings {
  if (!storage) return { profiles: [] };
  try {
    const raw = storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY);
    if (!raw) return { profiles: [] };
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    if (!Array.isArray(parsed.profiles)) return { profiles: [] };
    const profiles = parsed.profiles.flatMap((candidate) => {
      if (!candidate || typeof candidate !== "object") return [];
      const value = candidate as Record<string, unknown>;
      if (
        typeof value.id !== "string" ||
        typeof value.name !== "string" ||
        !ProviderSchema.safeParse(value.provider).success
      ) return [];
      const parsedSettings = ProviderSettingsSchema.safeParse({
        provider: value.provider,
        apiKey: "metadata-placeholder",
        ...(typeof value.baseUrl === "string" ? { baseUrl: value.baseUrl } : {}),
        ...(typeof value.model === "string" ? { model: value.model } : {}),
        ...(typeof value.organization === "string" ? { organization: value.organization } : {}),
      });
      if (!parsedSettings.success) return [];
      return [{
        id: value.id,
        name: value.name,
        provider: parsedSettings.data.provider,
        ...(parsedSettings.data.baseUrl ? { baseUrl: parsedSettings.data.baseUrl } : {}),
        ...(parsedSettings.data.model ? { model: parsedSettings.data.model } : {}),
        ...(parsedSettings.data.organization ? { organization: parsedSettings.data.organization } : {}),
        hasApiKey: value.hasApiKey === true,
      }];
    });
    const activeProfileId =
      typeof parsed.activeProfileId === "string" &&
      profiles.some((profile) => profile.id === parsed.activeProfileId)
        ? parsed.activeProfileId
        : profiles[0]?.id;
    return { profiles, ...(activeProfileId ? { activeProfileId } : {}) };
  } catch {
    return { profiles: [] };
  }
}

function snapshot(state: { profiles: StoredProfile[]; activeProfileId?: string }): ProviderSettingsSnapshot {
  const profiles = state.profiles.map(({ apiKey: _key, remoteHasApiKey, ...profile }) => ({
    ...profile,
    hasApiKey: Boolean(_key || remoteHasApiKey),
  }));
  const active = state.profiles.find((profile) => profile.id === state.activeProfileId);
  return {
    ...(state.activeProfileId ? { activeProfileId: state.activeProfileId } : {}),
    profiles,
    provider: active?.provider ?? DEFAULT_PROVIDER,
    ...(active?.baseUrl ? { baseUrl: active.baseUrl } : {}),
    ...(active?.model ? { model: active.model } : {}),
    ...(active?.organization ? { organization: active.organization } : {}),
    hasApiKey: Boolean(active?.apiKey || active?.remoteHasApiKey),
  };
}

export function createProviderSettingsStore(storage: SettingsStorage | undefined = browserStorage()): ProviderSettingsStore {
  let legacyCredentialRejected = rejectLegacyCredentials();
  const persisted = readPersisted(storage);
  let state: { profiles: StoredProfile[]; activeProfileId?: string } = {
    profiles: persisted.profiles.map((profile) => ({
      ...profile,
      apiKey: "",
      // Metadata survives refresh, but the credential itself must be restored
      // from the encrypted server cache before a provider request is allowed.
      remoteHasApiKey: false,
    })),
    ...(persisted.activeProfileId ? { activeProfileId: persisted.activeProfileId } : {}),
  };
  const listeners = new Set<(value: ProviderSettingsSnapshot) => void>();

  const persist = () => {
    if (!storage) return;
    try {
      storage.setItem(PROVIDER_SETTINGS_STORAGE_KEY, JSON.stringify({
        profiles: state.profiles.map(({ apiKey: _key, remoteHasApiKey, ...profile }) => ({
          ...profile,
          hasApiKey: Boolean(_key || remoteHasApiKey),
        })),
        ...(state.activeProfileId ? { activeProfileId: state.activeProfileId } : {}),
      } satisfies PersistedSettings));
    } catch {
      // Keep the active credential in memory; callers receive safe API errors.
    }
  };
  const notify = () => {
    const value = snapshot(state);
    listeners.forEach((listener) => listener(value));
  };
  const load = () => snapshot(state);
  const rehydrate = () => {
    legacyCredentialRejected ||= rejectLegacyCredentials();
    const next = readPersisted(storage);
    const keys = new Map(state.profiles.map((profile) => [profile.id, profile.apiKey]));
    state = {
      profiles: next.profiles.map((profile) => ({
        ...profile,
        apiKey: keys.get(profile.id) ?? "",
        remoteHasApiKey: false,
      })),
      ...(next.activeProfileId ? { activeProfileId: next.activeProfileId } : {}),
    };
    notify();
    return load();
  };
  const saveProfile = (input: ProviderProfileInput, profileId?: string) => {
    const normalized = normalizeProviderSettingsInput(input);
    const current = profileId ? state.profiles.find((profile) => profile.id === profileId) : undefined;
    const apiKey = normalized.apiKey || current?.apiKey || "";
    const parsed = ProviderSettingsSchema.safeParse({
      provider: normalized.provider,
      apiKey,
      ...(normalized.baseUrl ? { baseUrl: normalized.baseUrl } : {}),
      ...(normalized.model ? { model: normalized.model } : {}),
      ...(normalized.organization ? { organization: normalized.organization } : {}),
    });
    if (!parsed.success) throw parsed.error;
    if (!apiKey) throw new Error("Enter an API key before saving this AI profile.");
    const profile: StoredProfile = {
      id: profileId ?? createProfileId(),
      name: profileName(parsed.data.provider, normalized.name),
      ...parsed.data,
      remoteHasApiKey: true,
    };
    state = {
      profiles: current
        ? state.profiles.map((candidate) => candidate.id === profile.id ? profile : candidate)
        : [...state.profiles, profile],
      activeProfileId: profile.id,
    };
    persist();
    notify();
    return load();
  };
  const select = (profileId: string) => {
    if (!state.profiles.some((profile) => profile.id === profileId)) {
      throw new Error("That AI profile is no longer available.");
    }
    state = { ...state, activeProfileId: profileId };
    persist();
    notify();
    return load();
  };
  const deleteProfile = (profileId: string) => {
    const profiles = state.profiles.filter((profile) => profile.id !== profileId);
    const activeProfileId =
      state.activeProfileId === profileId
        ? profiles[0]?.id
        : state.activeProfileId && profiles.some((profile) => profile.id === state.activeProfileId)
          ? state.activeProfileId
          : profiles[0]?.id;
    state = { profiles, ...(activeProfileId ? { activeProfileId } : {}) };
    persist();
    notify();
    return load();
  };
  const reset = () => {
    state = { profiles: [] };
    try { storage?.removeItem(PROVIDER_SETTINGS_STORAGE_KEY); } catch { /* safe in-memory reset */ }
    notify();
    return load();
  };
  const replaceRemoteProfiles = (profiles: RemoteProviderProfile[], activeProfileId?: string) => {
    const keys = new Map(state.profiles.map((profile) => [profile.id, profile.apiKey]));
    const selectedId =
      activeProfileId && profiles.some((profile) => profile.id === activeProfileId)
        ? activeProfileId
        : state.activeProfileId && profiles.some((profile) => profile.id === state.activeProfileId)
          ? state.activeProfileId
          : profiles[0]?.id;
    state = {
      profiles: profiles.map((profile) => ({
        ...profile,
        apiKey: keys.get(profile.id) ?? "",
        remoteHasApiKey: profile.hasApiKey,
      })),
      ...(selectedId ? { activeProfileId: selectedId } : {}),
    };
    persist();
    notify();
    return load();
  };
  const setRemoteApiKey = (profileId: string, apiKey: string) => {
    if (!state.profiles.some((profile) => profile.id === profileId)) {
      throw new Error("That AI profile is no longer available.");
    }
    state = {
      ...state,
      profiles: state.profiles.map((profile) =>
        profile.id === profileId ? { ...profile, apiKey, remoteHasApiKey: Boolean(apiKey) } : profile,
      ),
    };
    persist();
    notify();
    return load();
  };
  return {
    load,
    listProfiles: () => load().profiles,
    getActiveProfileId: () => state.activeProfileId,
    rehydrate,
    save: (input) => saveProfile(input, state.activeProfileId),
    saveProfile,
    select,
    deleteProfile,
    reset,
    replaceRemoteProfiles,
    setRemoteApiKey,
    getTransientProviderRequestSettings: () => {
      const active = state.profiles.find((profile) => profile.id === state.activeProfileId);
      if (!active?.apiKey) return undefined;
      return {
        provider: active.provider,
        apiKey: active.apiKey,
        ...(active.baseUrl ? { baseUrl: active.baseUrl } : {}),
        ...(active.model ? { model: active.model } : {}),
        ...(active.organization ? { organization: active.organization } : {}),
      };
    },
    hasTransientProviderRequestAccess: (profileId) =>
      Boolean(profileId && profileId === state.activeProfileId && state.profiles.find((profile) => profile.id === profileId)?.apiKey),
    hasRejectedLegacyCredential: () => legacyCredentialRejected,
    subscribe(listener) {
      listeners.add(listener);
      const unsubscribeStorage = storage?.subscribe?.(() => rehydrate());
      return () => {
        listeners.delete(listener);
        unsubscribeStorage?.();
      };
    },
  };
}

export const providerSettingsStore = createProviderSettingsStore();
export { ProviderSchema };