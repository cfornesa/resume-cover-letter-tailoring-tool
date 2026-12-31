import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import test from "node:test";
import {
  ProviderSchema,
  type LocalGeneratePrepareRequest,
} from "@workspace/api-zod";
import {
  createLocalProviderSettingsStore,
  getProviderOptions,
  localProviderAvailable,
  LOCAL_PROVIDER_DEFAULT_BASE_URL,
  LOCAL_PROVIDER_SETTINGS_STORAGE_KEY,
  requestLocalProviderGeneration,
  type LocalProviderStorage,
} from "./local-provider";

class MemoryStorage implements LocalProviderStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

async function withServer<T>(
  server: Server,
  callback: (baseUrl: string) => Promise<T>,
): Promise<T> {
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock Local server did not expose an address.");
  }
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function readRequestBody(request: import("node:http").IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

test("Local stays out of the provider list when its flag is off", () => {
  const expectedRemoteOptions = [
    { value: "openai", label: "OpenAI" },
    { value: "anthropic", label: "Anthropic" },
    { value: "gemini", label: "Google Gemini" },
    { value: "mistral", label: "Mistral" },
    { value: "opencode-go", label: "OpenCode Go" },
  ];
  assert.equal(localProviderAvailable, false);
  assert.deepEqual(getProviderOptions(false), expectedRemoteOptions);
  assert.deepEqual(
    getProviderOptions(false).map((option) => option.value),
    ProviderSchema.options,
  );
  assert.deepEqual(
    getProviderOptions(true).map((option) => option.value),
    [...ProviderSchema.options, "local"],
  );
});

test("Local settings default to Ollama and persist only base URL and model", () => {
  const storage = new MemoryStorage();
  const store = createLocalProviderSettingsStore(storage);
  assert.deepEqual(store.load(), {
    enabled: false,
    baseUrl: LOCAL_PROVIDER_DEFAULT_BASE_URL,
    model: "",
  });

  store.save({
    enabled: true,
    baseUrl: "http://localhost:11434/",
    model: "qwen3:latest",
  });
  assert.deepEqual(JSON.parse(storage.getItem(LOCAL_PROVIDER_SETTINGS_STORAGE_KEY)!), {
    enabled: true,
    baseUrl: "http://localhost:11434",
    model: "qwen3:latest",
  });
});

test("Local builds and sends an OpenAI-compatible request to the mock server", async () => {
  const localRequests: Array<{
    url: string;
    headers: import("node:http").IncomingHttpHeaders;
    body: Record<string, unknown>;
  }> = [];
  const completion = {
    choices: [
      {
        message: {
          content: "Mock local resume content.",
        },
      },
    ],
  };
  const mockServer = createServer(async (request, response) => {
    const body = JSON.parse(await readRequestBody(request)) as Record<
      string,
      unknown
    >;
    localRequests.push({
      url: request.url ?? "",
      headers: request.headers,
      body,
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(completion));
  });

  await withServer(mockServer, async (baseUrl) => {
    const apiCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const apiFetch: typeof fetch = async (input, init) => {
      const path = String(input);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      apiCalls.push({ path, body });
      const value = path.endsWith("/prepare")
        ? {
            messages: [
              { role: "system", content: "Use only source facts." },
              {
                role: "user",
                content: JSON.stringify({ resumeText: body.resumeText }),
              },
            ],
          }
        : { type: "resume", content: "Mock local resume content." };
      return new Response(JSON.stringify(value), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const request: LocalGeneratePrepareRequest = {
      type: "resume",
      resumeText: "Alex Rivera\nalex@example.test",
      parsedJD: {
        company: "Lumen Harbor",
        roleTitle: "Data Coordinator",
        requiredKeywords: [],
        preferredKeywords: [],
        industry: "Technology",
        seniorityLevel: "Entry-level",
      },
    };

    const result = await requestLocalProviderGeneration(
      { enabled: true, baseUrl, model: "qwen3:latest" },
      request,
      undefined,
      { apiFetch },
    );

    assert.deepEqual(result, {
      type: "resume",
      content: "Mock local resume content.",
    });
    assert.deepEqual(
      apiCalls.map((call) => call.path),
      ["/api/local-provider/prepare", "/api/local-provider/validate"],
    );
    assert.equal(apiCalls[1]?.body.resumeText, request.resumeText);
    assert.deepEqual(apiCalls[1]?.body.completion, completion);
    assert.equal(localRequests.length, 1);
    assert.equal(localRequests[0]?.url, "/v1/chat/completions");
    assert.equal(localRequests[0]?.headers.authorization, undefined);
    assert.deepEqual(localRequests[0]?.body, {
      model: "qwen3:latest",
      messages: [
        { role: "system", content: "Use only source facts." },
        {
          role: "user",
          content: JSON.stringify({ resumeText: request.resumeText }),
        },
      ],
      response_format: { type: "json_object" },
    });
  });
});
