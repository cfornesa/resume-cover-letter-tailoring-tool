import assert from "node:assert/strict";
import test from "node:test";
import {
  createProviderSettingsStore,
  maskApiKey,
  normalizeProviderSettingsInput,
  PROVIDER_KEY_STORAGE_KEY,
  PROVIDER_SETTINGS_STORAGE_KEY,
  type SettingsStorage,
} from "./provider-settings";

class MemoryStorage implements SettingsStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

test("normalizes blank optional provider settings", () => {
  assert.deepEqual(
    normalizeProviderSettingsInput({
      provider: "openai",
      apiKey: "  secret  ",
      baseUrl: "  ",
      model: "  gpt-4.1  ",
      organization: "",
    }),
    { provider: "openai", apiKey: "secret", model: "gpt-4.1" },
  );
});

test("persists profile metadata without persisting the provider key", () => {
  const storage = new MemoryStorage();
  const store = createProviderSettingsStore(storage);
  const saved = store.save({
    provider: "anthropic",
    apiKey: "sk-ant-private",
    baseUrl: "https://api.example.test/v1",
    model: "claude-sonnet",
    organization: "team-a",
  });

  const raw = JSON.parse(storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY)!);
  assert.equal(raw.profiles[0].apiKey, undefined);
  assert.equal(raw.profiles[0].hasApiKey, true);
  assert.equal(saved.hasApiKey, true);

  const reloaded = createProviderSettingsStore(storage);
  assert.equal(reloaded.load().profiles.length, 1);
  assert.equal(reloaded.load().hasApiKey, false);
  assert.equal(reloaded.getTransientProviderRequestSettings(), undefined);

  reloaded.replaceRemoteProfiles([
    {
      id: saved.activeProfileId!,
      name: "Anthropic profile",
      provider: "anthropic",
      baseUrl: "https://api.example.test/v1",
      model: "claude-sonnet",
      organization: "team-a",
      hasApiKey: true,
    },
  ]);
  reloaded.setRemoteApiKey(saved.activeProfileId!, "restored-key");
  assert.equal(reloaded.getTransientProviderRequestSettings()?.apiKey, "restored-key");
});

test("rejects invalid settings before writing and supports reset", () => {
  const storage = new MemoryStorage();
  const store = createProviderSettingsStore(storage);
  assert.throws(() =>
    store.save({ provider: "openai", apiKey: "secret", baseUrl: "not-a-url" }),
  );
  assert.equal(storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY), null);

  store.save({ provider: "gemini", apiKey: "secret" });
  assert.equal(store.load().hasApiKey, true);
  assert.deepEqual(store.reset(), {
    profiles: [],
    provider: "openai",
    hasApiKey: false,
  });
  assert.equal(store.getTransientProviderRequestSettings(), undefined);
});

test("does not restore legacy browser key storage", () => {
  const storage = new MemoryStorage();
  storage.setItem(PROVIDER_KEY_STORAGE_KEY, JSON.stringify({ old: "secret" }));
  // Custom storage cannot be inspected by the browser-only migration, so the
  // persisted metadata path remains safe and key-free.
  const store = createProviderSettingsStore(storage);
  assert.equal(store.getTransientProviderRequestSettings(), undefined);
  assert.equal(store.load().profiles.length, 0);
});

test("supports independent remote profiles and active-key access", () => {
  const store = createProviderSettingsStore(new MemoryStorage());
  store.replaceRemoteProfiles([
    { id: "profile-a", name: "Work", provider: "openai", hasApiKey: true },
    { id: "profile-b", name: "Personal", provider: "openai", hasApiKey: true },
  ]);
  store.setRemoteApiKey("profile-a", "work-key");
  store.select("profile-b");
  assert.equal(store.hasTransientProviderRequestAccess("profile-a"), false);
  assert.equal(store.hasTransientProviderRequestAccess("profile-b"), false);
  store.setRemoteApiKey("profile-b", "personal-key");
  assert.equal(store.hasTransientProviderRequestAccess("profile-b"), true);
  assert.equal(store.getTransientProviderRequestSettings()?.apiKey, "personal-key");
});

test("notifies subscribers when provider access changes", () => {
  const store = createProviderSettingsStore(new MemoryStorage());
  const snapshots: Array<{ hasApiKey: boolean; provider: string }> = [];
  const unsubscribe = store.subscribe((value) =>
    snapshots.push({ hasApiKey: value.hasApiKey, provider: value.provider }),
  );
  store.save({ provider: "gemini", apiKey: "transient-key" });
  store.reset();
  unsubscribe();
  assert.deepEqual(snapshots, [
    { hasApiKey: true, provider: "gemini" },
    { hasApiKey: false, provider: "openai" },
  ]);
});

test("masks keys without exposing key characters", () => {
  assert.equal(maskApiKey("sk-live-123456"), "sk-••••••••456");
  assert.equal(maskApiKey(""), "••••••••");
  assert.doesNotMatch(maskApiKey("sk-live-123456"), /123456/);
});