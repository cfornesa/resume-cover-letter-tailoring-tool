import assert from "node:assert/strict";
import test from "node:test";
import {
  parseProviderCredentialList,
  parseProviderCredentialMetadata,
} from "./provider-credentials";

const metadata = {
  id: "credential-1",
  provider: "mistral",
  options: {
    model: "mistral-large",
    internalCacheField: "discarded",
  },
  label: "Mistral",
  createdAt: "2026-09-14T03:00:00.000Z",
  updatedAt: "2026-09-14T03:00:00.000Z",
  ownerId: "client-owner-123456",
  metadata: { label: "Mistral" },
  ciphertext: "must-not-reach-the-browser",
  iv: "must-not-reach-the-browser",
  tag: "must-not-reach-the-browser",
};

test("credential metadata parsing ignores storage-only response fields", () => {
  assert.deepEqual(parseProviderCredentialMetadata(metadata), {
    id: "credential-1",
    provider: "mistral",
    options: { model: "mistral-large" },
    label: "Mistral",
    createdAt: "2026-09-14T03:00:00.000Z",
    updatedAt: "2026-09-14T03:00:00.000Z",
  });
});

test("credential list parsing ignores storage-only response fields", () => {
  assert.deepEqual(parseProviderCredentialList([metadata]), [
    {
      id: "credential-1",
      provider: "mistral",
      options: { model: "mistral-large" },
      label: "Mistral",
      createdAt: "2026-09-14T03:00:00.000Z",
      updatedAt: "2026-09-14T03:00:00.000Z",
    },
  ]);
});