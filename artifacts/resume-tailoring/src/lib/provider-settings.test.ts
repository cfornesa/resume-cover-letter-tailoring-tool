import assert from "node:assert/strict";
import test from "node:test";
import {
  createProviderSettingsStore,
  maskApiKey,
  normalizeProviderSettingsInput,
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

test("normalizes blank optional provider settings without persisting empty values", () => {
  assert.deepEqual(
    normalizeProviderSettingsInput({
      provider: "openai",
      apiKey: "  secret  ",
      baseUrl: "  ",
      model: "  gpt-4.1  ",
      organization: "",
    }),
    {
      provider: "openai",
      apiKey: "secret",
      model: "gpt-4.1",
    },
  );
});

test("persists multiple provider profiles and restores their keys", () => {
  const storage = new MemoryStorage();
  const store = createProviderSettingsStore(storage);

  const saved = store.save({
    provider: "anthropic",
    apiKey: "sk-ant-private",
    baseUrl: "https://api.example.test/v1",
    model: "claude-sonnet",
    organization: "team-a",
  });

  assert.equal(saved.hasApiKey, true);
  const raw = storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY);
  assert.ok(raw);
  const persisted = JSON.parse(raw) as { profiles: Array<Record<string, unknown>> };
  assert.equal(persisted.profiles.length, 1);
  assert.equal(persisted.profiles[0]?.apiKey, "sk-ant-private");
  assert.equal(persisted.profiles[0]?.provider, "anthropic");

  const reloadedStore = createProviderSettingsStore(storage);
  assert.equal(reloadedStore.load().hasApiKey, true);
  assert.equal(reloadedStore.load().profiles.length, 1);
  assert.deepEqual(reloadedStore.getTransientProviderRequestSettings(), {
    provider: "anthropic",
    apiKey: "sk-ant-private",
    baseUrl: "https://api.example.test/v1",
    model: "claude-sonnet",
    organization: "team-a",
  });
});

test("rejects invalid settings before writing and supports reset", () => {
  const storage = new MemoryStorage();
  const store = createProviderSettingsStore(storage);

  assert.throws(() =>
    store.save({
      provider: "openai",
      apiKey: "secret",
      baseUrl: "not-a-url",
    }),
  );
  assert.equal(storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY), null);

  store.save({ provider: "gemini", apiKey: "secret" });
  assert.equal(store.load().hasApiKey, true);
  assert.deepEqual(store.reset(), {
    profiles: [],
    provider: "openai",
    hasApiKey: false,
  });
  assert.equal(storage.getItem(PROVIDER_SETTINGS_STORAGE_KEY), null);
  assert.equal(store.getTransientProviderRequestSettings(), undefined);
});

test("supports independent keys for the same provider and ignores malformed profiles", () => {
  const storage = new MemoryStorage();
  const store = createProviderSettingsStore(storage);
  const first = store.save({
    name: "Work OpenAI",
    provider: "openai",
    apiKey: "work-key",
  });
  const second = store.saveProfile({
    name: "Personal OpenAI",
    provider: "openai",
    apiKey: "personal-key",
  });

  assert.equal(second.profiles.length, 2);
  assert.notEqual(first.activeProfileId, second.activeProfileId);
  assert.deepEqual(store.getTransientProviderRequestSettings(), {
    provider: "openai",
    apiKey: "personal-key",
  });
  store.select(first.activeProfileId!);
  assert.equal(store.getTransientProviderRequestSettings()?.apiKey, "work-key");

  storage.setItem(
    PROVIDER_SETTINGS_STORAGE_KEY,
    JSON.stringify({
      profiles: [{ id: "broken", name: "Broken", provider: "not-a-provider", apiKey: "x" }],
      activeProfileId: "broken",
    }),
  );
  const recovered = createProviderSettingsStore(storage);
  assert.equal(recovered.load().hasApiKey, false);
  assert.equal(recovered.load().profiles.length, 0);
});

test("notifies subscribers when transient provider access changes", () => {
  const store = createProviderSettingsStore(new MemoryStorage());
  const snapshots: Array<{ hasApiKey: boolean; provider: string }> = [];
  const unsubscribe = store.subscribe((snapshot) => {
    snapshots.push({
      hasApiKey: snapshot.hasApiKey,
      provider: snapshot.provider,
    });
  });

  store.save({ provider: "gemini", apiKey: "transient-key" });
  store.reset();
  unsubscribe();
  store.save({ provider: "anthropic", apiKey: "another-transient-key" });

  assert.deepEqual(snapshots, [
    { hasApiKey: true, provider: "gemini" },
    { hasApiKey: false, provider: "openai" },
  ]);
});

test("masks keys without exposing any key characters", () => {
  assert.equal(maskApiKey("sk-live-123456"), "••••••••");
  assert.equal(maskApiKey(""), "");
  assert.doesNotMatch(maskApiKey("sk-live-123456"), /123456/);
});