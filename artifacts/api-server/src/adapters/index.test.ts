import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnthropicAdapter,
  createGeminiAdapter,
  createDeterministicTestAdapter,
  createMistralAdapter,
  createOpenCodeGoAdapter,
  ProviderAdapterRegistry,
  providerError,
} from "./index";

const parseRequest = {
  jdText: "Build accessible web applications.",
  provider: "openai" as const,
  apiKey: "credential-that-must-not-escape",
};

test("dispatches validated operations through the provider registry", async () => {
  const calls: string[] = [];
  const adapter = createDeterministicTestAdapter("openai");
  const registry = new ProviderAdapterRegistry([
    {
      ...adapter,
      parseJobDescription(request) {
        calls.push(request.jdText);
        return adapter.parseJobDescription(request);
      },
    },
  ]);

  assert.deepEqual(await registry.parseJobDescription(parseRequest), {
    requiredKeywords: ["communication"],
    preferredKeywords: ["collaboration"],
    industry: "General",
    seniorityLevel: "Professional",
  });
  assert.deepEqual(calls, [parseRequest.jdText]);
});

test("returns a restricted configuration error for an unknown provider", async () => {
  const registry = new ProviderAdapterRegistry();

  await assert.rejects(
    registry.parseJobDescription(parseRequest),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "configuration_error",
        message: "Provider configuration is invalid.",
        provider: "openai",
        retryable: false,
      });
      return true;
    },
  );
});

test("normalizes invalid adapter output and thrown provider errors", async () => {
  const registry = new ProviderAdapterRegistry([
    {
      provider: "openai",
      parseJobDescription: () => ({ credential: parseRequest.apiKey }),
      generate: () => {
        throw new Error(`upstream leaked ${parseRequest.apiKey}`);
      },
      checkAts: () => ({}),
    },
  ]);

  await assert.rejects(
    registry.parseJobDescription(parseRequest),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "malformed_response",
        message: "The provider returned an invalid response.",
        provider: "openai",
        retryable: false,
      });
      return true;
    },
  );

  await assert.rejects(
    registry.generate({
      type: "resume",
      profile: {
        id: "profile-1",
        name: "Candidate",
        skills: [],
        workHistory: [],
        achievements: [],
        education: [],
        createdAt: "2026-09-05T12:00:00.000Z",
        updatedAt: "2026-09-05T12:00:00.000Z",
      },
      resumeText: "Candidate resume source material.",
      parsedJD: {
        requiredKeywords: ["TypeScript"],
        preferredKeywords: [],
        industry: "Technology",
        seniorityLevel: "Senior",
      },
      provider: "openai",
      apiKey: parseRequest.apiKey,
    }),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "upstream_error",
        message: "The provider request failed.",
        provider: "openai",
        retryable: true,
      });
      return true;
    },
  );
});

test("provider errors are canonical and do not retain upstream text", () => {
  assert.deepEqual(providerError("openai", "timeout", true), {
    code: "timeout",
    message: "The provider request timed out.",
    provider: "openai",
    retryable: true,
  });
});

test("registers every documented provider behind the shared adapter interface", () => {
  const registry = new ProviderAdapterRegistry([
    createDeterministicTestAdapter("openai"),
    createAnthropicAdapter(),
    createGeminiAdapter(),
    createMistralAdapter(),
    createOpenCodeGoAdapter(),
  ]);

  for (const provider of [
    "openai",
    "anthropic",
    "gemini",
    "mistral",
    "opencode-go",
  ] as const) {
    assert.equal(registry.get(provider).provider, provider);
  }
});