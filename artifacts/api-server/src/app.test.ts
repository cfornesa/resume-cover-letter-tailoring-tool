import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import test from "node:test";
import { PassThrough } from "node:stream";
import { GenerationTypeSchema } from "@workspace/api-zod";
import { Router } from "express";
import pino from "pino";
import { createApp } from "./app";
import { createApiRouter } from "./routes";
import { createProductRouter } from "./routes/product";
import {
  createProviderFixtureRouter,
  PROVIDER_FIXTURE_OPERATIONS,
  type ProviderFixtureOperation,
} from "./routes/provider-fixture";
import {
  createAnthropicAdapter,
  createConfiguredProviderAdapters,
  createDeterministicTestAdapter,
  createGeminiAdapter,
  createMistralAdapter,
  createOpenAIAdapter,
  createOpenCodeGoAdapter,
  createProviderFixtureAdapter,
  providerErrorResponseBody,
  providerResponseBody,
  type ConfiguredProvider,
  ProviderAdapterRegistry,
  providerError,
} from "./adapters";
import {
  createLogger,
  errorLogSerializer,
  logProviderFailure,
  providerFailureDiagnostic,
  requestLogSerializer,
  responseLogSerializer,
} from "./lib/logger";

type ResponseData = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

async function withServer<T>(
  server: Server,
  callback: (baseUrl: string) => Promise<T>,
): Promise<T> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not expose an address.");
  }

  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

function post(
  baseUrl: string,
  path: string,
  body: string,
  headers: Record<string, string> = {},
): Promise<ResponseData> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const request = fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    });

    void request.then(async (response) => {
      resolve({
        status: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        body: await response.text(),
      });
    }, reject);
  });
}

function withEnvironment<T>(
  values: { NODE_ENV: string; DRAFTLINE_PROVIDER_FIXTURE: string },
  callback: () => T,
): T {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    DRAFTLINE_PROVIDER_FIXTURE: process.env.DRAFTLINE_PROVIDER_FIXTURE,
  };

  process.env.NODE_ENV = values.NODE_ENV;
  process.env.DRAFTLINE_PROVIDER_FIXTURE = values.DRAFTLINE_PROVIDER_FIXTURE;
  try {
    return callback();
  } finally {
    if (previous.NODE_ENV === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previous.NODE_ENV;
    }
    if (previous.DRAFTLINE_PROVIDER_FIXTURE === undefined) {
      delete process.env.DRAFTLINE_PROVIDER_FIXTURE;
    } else {
      process.env.DRAFTLINE_PROVIDER_FIXTURE =
        previous.DRAFTLINE_PROVIDER_FIXTURE;
    }
  }
}

test("keeps health behavior and correlates requests", async () => {
  await withServer(createServer(createApp()), async (baseUrl) => {
    const response = await fetch(new URL("/api/healthz", baseUrl), {
      headers: { "x-request-id": "health-check-1" },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-request-id"), "health-check-1");
    assert.deepEqual(await response.json(), { status: "ok" });
  });
});

test("does not mount provider fixtures in production even when enabled", async () => {
  const app = withEnvironment(
    { NODE_ENV: "production", DRAFTLINE_PROVIDER_FIXTURE: "1" },
    () => createApp(createApiRouter()),
  );

  await withServer(createServer(app), async (baseUrl) => {
    for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
      const response = await post(
        baseUrl,
        `/api/provider-fixture/${operation}`,
        "{}",
      );
      assert.equal(response.status, 404);
    }
  });
});

for (const nodeEnv of ["development", "test"] as const) {
  test(`mounts provider fixtures when explicitly enabled in ${nodeEnv}`, async () => {
    const app = withEnvironment(
      { NODE_ENV: nodeEnv, DRAFTLINE_PROVIDER_FIXTURE: "1" },
      () => createApp(createApiRouter()),
    );

    await withServer(createServer(app), async (baseUrl) => {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        const response = await post(
          baseUrl,
          `/api/provider-fixture/${operation}`,
          "{}",
        );
        assert.equal(response.status, 400);
      }
    });
  });
}

type ProviderFixtureTestCase = {
  request: Record<string, unknown>;
  expectedResponse: Record<string, unknown>;
};

const fixtureProfile = {
  id: "fixture-profile",
  name: "Fixture Candidate",
  skills: ["TypeScript"],
  workHistory: [],
  achievements: [],
  education: [],
  createdAt: "2026-09-05T12:00:00.000Z",
  updatedAt: "2026-09-05T12:00:00.000Z",
};

const fixtureParsedJobDescription = {
  requiredKeywords: ["TypeScript", "React", "Kubernetes"],
  preferredKeywords: ["GraphQL"],
  industry: "Technology",
  seniorityLevel: "Senior",
};

const providerFixtureTestCases: Record<
  ProviderFixtureOperation,
  ProviderFixtureTestCase
> = {
  "parse-jd": {
    request: {
      jdText: "Private fixture job description.",
    },
    expectedResponse: fixtureParsedJobDescription,
  },
  generate: {
    request: {
      type: "resume",
      profile: fixtureProfile,
      resumeText: "Private fixture resume source.",
      parsedJD: fixtureParsedJobDescription,
    },
    expectedResponse: {
      type: "resume",
      content: "Fixture tailored resume for Alex Candidate",
    },
  },
  "ats-check": {
    request: {
      generatedContent: "Private fixture generated content.",
      parsedJD: fixtureParsedJobDescription,
    },
    expectedResponse: {
      matchScore: 87,
      missingCritical: ["Kubernetes"],
      missingPreferred: ["GraphQL"],
      inferredIndustryGaps: ["Fintech"],
    },
  },
};

test("runs every opt-in provider fixture operation without credentials and keeps failures safe", async () => {
  const adapter = createProviderFixtureAdapter();
  await withServer(
    createServer(createApp(createProviderFixtureRouter(adapter))),
    async (baseUrl) => {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        const testCase = providerFixtureTestCases[operation];
        const success = await post(
          baseUrl,
          `/api/provider-fixture/${operation}`,
          JSON.stringify({ ...testCase.request, fixtureMode: "success" }),
        );
        assert.equal(success.status, 200);
        assert.deepEqual(JSON.parse(success.body), testCase.expectedResponse);
        assert.doesNotMatch(success.body, /apiKey|credential/);

        for (const fixtureMode of [
          "retryable-error",
          "configuration-error",
          "refused",
          "timeout",
          "rate-limited",
          "malformed-response",
        ] as const) {
          const failure = await post(
            baseUrl,
            `/api/provider-fixture/${operation}`,
            JSON.stringify({ ...testCase.request, fixtureMode }),
          );
          assert.equal(
            failure.status,
            fixtureMode === "configuration-error"
              ? 400
              : fixtureMode === "timeout"
              ? 504
              : fixtureMode === "rate-limited"
                ? 429
                : 502,
          );
          const failureError = JSON.parse(failure.body).error;
          assert.equal(failureError.code, "provider_error");
          assert.equal(
            failureError.message,
            fixtureMode === "configuration-error"
              ? "Provider configuration is invalid."
              : fixtureMode === "timeout"
              ? "The provider request timed out."
              : fixtureMode === "rate-limited"
                ? "The provider is rate limited."
                : fixtureMode === "malformed-response"
                  ? "The provider returned an invalid response."
                  : fixtureMode === "refused"
                    ? "The provider refused the request."
                  : "The provider request failed.",
          );
          assert.doesNotMatch(
            failure.body,
            /Private fixture job description|Private fixture resume|Private fixture generated|apiKey|credential/,
          );
        }
      }

      const credentialAttempt = await post(
        baseUrl,
        "/api/provider-fixture/parse-jd",
        JSON.stringify({
          jdText: "Build reliable systems.",
          fixtureMode: "success",
          apiKey: "must-never-be-accepted",
        }),
      );
      assert.equal(credentialAttempt.status, 400);
      assert.doesNotMatch(credentialAttempt.body, /must-never-be-accepted/);
    },
  );
});

test("keeps malformed fixture adapter responses out of the browser workflow", async () => {
  const invalidResponseContents: Record<ProviderFixtureOperation, string> = {
    "parse-jd": "private-invalid-parse-response",
    generate: "private-invalid-generate-response",
    "ats-check": "private-invalid-ats-response",
  };
  const adapter = {
    parseJobDescription: async () => ({
      invalidResponse: invalidResponseContents["parse-jd"],
    }),
    generate: async () => ({
      invalidResponse: invalidResponseContents.generate,
    }),
    checkAts: async () => ({
      invalidResponse: invalidResponseContents["ats-check"],
    }),
  };

  await withServer(
    createServer(createApp(createProviderFixtureRouter(adapter))),
    async (baseUrl) => {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        const testCase = providerFixtureTestCases[operation];
        const requestId = `fixture-invalid-response-${operation}`;
        const response = await post(
          baseUrl,
          `/api/provider-fixture/${operation}`,
          JSON.stringify({ ...testCase.request, fixtureMode: "success" }),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: "The provider returned an invalid response.",
            requestId,
          },
        });
        assert.equal(
          response.body.includes(invalidResponseContents[operation]),
          false,
        );
        for (const value of Object.values(testCase.request)) {
          if (typeof value === "string") {
            assert.equal(response.body.includes(value), false);
          }
        }
      }
    },
  );
});

test("redacts arbitrary fixture adapter failures and preserves request IDs", async () => {
  const thrownDetails: Record<ProviderFixtureOperation, string> = {
    "parse-jd": "private-unexpected-parse-adapter-detail",
    generate: "private-unexpected-generate-adapter-detail",
    "ats-check": "private-unexpected-ats-adapter-detail",
  };
  const adapter = {
    parseJobDescription: async () => {
      throw {
        providerCode: "unexpected_parse_failure",
        detail: thrownDetails["parse-jd"],
      };
    },
    generate: async () => {
      throw {
        providerCode: "unexpected_generate_failure",
        detail: thrownDetails.generate,
      };
    },
    checkAts: async () => {
      throw {
        providerCode: "unexpected_ats_failure",
        detail: thrownDetails["ats-check"],
      };
    },
  };

  await withServer(
    createServer(createApp(createProviderFixtureRouter(adapter))),
    async (baseUrl) => {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        const testCase = providerFixtureTestCases[operation];
        const requestId = `fixture-unexpected-failure-${operation}`;
        const response = await post(
          baseUrl,
          `/api/provider-fixture/${operation}`,
          JSON.stringify({ ...testCase.request, fixtureMode: "success" }),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: "The provider request failed.",
            requestId,
          },
        });
        assert.doesNotMatch(response.body, new RegExp(thrownDetails[operation]));
        assert.doesNotMatch(
          response.body,
          /unexpected_(?:parse|generate|ats)_failure|providerCode|detail/,
        );
      }
    },
  );
});

test("rejects malformed fixture requests before dispatching to the adapter", async () => {
  const dispatched: string[] = [];
  const adapter = {
    parseJobDescription: async () => {
      dispatched.push("parse-jd");
      throw new Error("fixture adapter should not receive invalid input");
    },
    generate: async () => {
      dispatched.push("generate");
      throw new Error("fixture adapter should not receive invalid input");
    },
    checkAts: async () => {
      dispatched.push("ats-check");
      throw new Error("fixture adapter should not receive invalid input");
    },
  };

  const malformedRequests: Record<
    ProviderFixtureOperation,
    Array<{ body: Record<string, unknown>; privateValue: string }>
  > = {
    "parse-jd": [
      {
        body: {
          fixtureMode: "success",
          privateValue: "private-missing-parse-input",
        },
        privateValue: "private-missing-parse-input",
      },
      {
        body: {
          jdText: "Private fixture job description.",
          fixtureMode: "success",
          apiKey: "private-unexpected-parse-field",
        },
        privateValue: "private-unexpected-parse-field",
      },
    ],
    generate: [
      {
        body: {
          type: "resume",
          profile: fixtureProfile,
          parsedJD: fixtureParsedJobDescription,
          fixtureMode: "success",
          privateValue: "private-missing-generate-input",
        },
        privateValue: "private-missing-generate-input",
      },
      {
        body: {
          ...providerFixtureTestCases.generate.request,
          fixtureMode: "success",
          apiKey: "private-unexpected-generate-field",
        },
        privateValue: "private-unexpected-generate-field",
      },
    ],
    "ats-check": [
      {
        body: {
          parsedJD: fixtureParsedJobDescription,
          fixtureMode: "success",
          privateValue: "private-missing-ats-input",
        },
        privateValue: "private-missing-ats-input",
      },
      {
        body: {
          ...providerFixtureTestCases["ats-check"].request,
          fixtureMode: "success",
          apiKey: "private-unexpected-ats-field",
        },
        privateValue: "private-unexpected-ats-field",
      },
    ],
  };

  await withServer(
    createServer(
      createApp(
        createProviderFixtureRouter(adapter),
      ),
    ),
    async (baseUrl) => {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        for (const [index, malformed] of malformedRequests[operation].entries()) {
          const requestId = `fixture-invalid-${operation}-${index}`;
          const response = await post(
            baseUrl,
            `/api/provider-fixture/${operation}`,
            JSON.stringify(malformed.body),
            { "x-request-id": requestId },
          );

          assert.equal(response.status, 400);
          assert.deepEqual(JSON.parse(response.body), {
            error: {
              code: "validation_error",
              message: "The request was invalid.",
              requestId,
            },
          });
          assert.doesNotMatch(response.body, new RegExp(malformed.privateValue));
        }
      }
    },
  );

  assert.deepEqual(dispatched, []);
});

test("dispatches only validated transient input and does not echo credentials", async () => {
  const registry = new ProviderAdapterRegistry([
    createDeterministicTestAdapter("openai"),
  ]);

  await withServer(
    createServer(createApp(createProductRouter(registry))),
    async (baseUrl) => {
      const response = await post(
        baseUrl,
        "/api/parse-jd",
        JSON.stringify({
          jdText: "Build reliable systems.",
          provider: "openai",
          apiKey: "secret-request-credential",
          unexpected: "rejected",
        }),
      );

      assert.equal(response.status, 400);
      assert.doesNotMatch(response.body, /secret-request-credential/);

      const validResponse = await post(
        baseUrl,
        "/api/parse-jd",
        JSON.stringify({
          jdText: "Build reliable systems.",
          provider: "openai",
          apiKey: "secret-request-credential",
        }),
        { "x-request-id": "adapter-dispatch-1" },
      );

      assert.equal(validResponse.status, 200);
      assert.equal(validResponse.headers["x-request-id"], "adapter-dispatch-1");
      assert.doesNotMatch(validResponse.body, /secret-request-credential/);
    },
  );
});

test("validates and dispatches tailored generation requests", async () => {
  const calls: string[] = [];
  const baseAdapter = createDeterministicTestAdapter("openai");
  const registry = new ProviderAdapterRegistry([
    {
      ...baseAdapter,
      generate(request) {
        calls.push(request.resumeText);
        return baseAdapter.generate(request);
      },
    },
  ]);
  const profile = {
    id: "profile-1",
    name: "Alex Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  const request = {
    type: "coverLetter",
    profile,
    resumeText: "Candidate resume source material.",
    parsedJD: {
      requiredKeywords: ["TypeScript"],
      preferredKeywords: ["React"],
      industry: "Technology",
      seniorityLevel: "Senior",
    },
    provider: "openai",
    apiKey: "secret-request-credential",
    options: { format: "markdown" },
  } as const;

  await withServer(
    createServer(createApp(createProductRouter(registry))),
    async (baseUrl) => {
      const invalid = await post(
        baseUrl,
        "/api/generate",
        JSON.stringify({ ...request, resumeText: " " }),
      );
      assert.equal(invalid.status, 400);

      const response = await post(
        baseUrl,
        "/api/generate",
        JSON.stringify(request),
      );
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), {
        type: "coverLetter",
        content: "Deterministic coverLetter draft.",
      });
      assert.deepEqual(calls, [request.resumeText]);
      assert.doesNotMatch(response.body, /secret-request-credential/);
    },
  );
});

test("Local generation uses the OpenAI prompt builder and existing source guard", async () => {
  const request = {
    type: "resume",
    resumeText: "Alex Rivera\nalex@example.test",
    parsedJD: {
      company: "Lumen Harbor",
      roleTitle: "Data Coordinator",
      requiredKeywords: ["organization"],
      preferredKeywords: [],
      industry: "Technology",
      seniorityLevel: "Entry-level",
    },
  };

  await withServer(
    createServer(createApp(createProductRouter())),
    async (baseUrl) => {
      const prepared = await post(
        baseUrl,
        "/api/local-provider/prepare",
        JSON.stringify(request),
      );
      assert.equal(prepared.status, 200);
      const messages = JSON.parse(prepared.body).messages;
      assert.equal(messages[0].role, "system");
      assert.match(messages[0].content, /Use only facts present in the source resume/);
      assert.equal(messages[1].role, "user");
      assert.equal(JSON.parse(messages[1].content).resumeText, request.resumeText);

      const validCompletion = {
        choices: [
          {
            message: {
              content: "Alex Rivera\nalex@example.test",
            },
          },
        ],
      };
      const accepted = await post(
        baseUrl,
        "/api/local-provider/validate",
        JSON.stringify({ ...request, completion: validCompletion }),
      );
      assert.equal(accepted.status, 200);
      assert.deepEqual(JSON.parse(accepted.body), {
        type: "resume",
        content: "Alex Rivera\nalex@example.test",
      });

      const fabricatedCompletion = {
        choices: [
          {
            message: {
              content:
                "Alex Rivera\nalex@example.test\nnew@example.test",
            },
          },
        ],
      };
      const rejected = await post(
        baseUrl,
        "/api/local-provider/validate",
        JSON.stringify({ ...request, completion: fabricatedCompletion }),
      );
      assert.equal(rejected.status, 502);
      assert.doesNotMatch(rejected.body, /new@example\.test/);
      assert.match(rejected.body, /invalid response/i);
    },
  );
});

test("normalizes provider generation response shapes through the public API", async () => {
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: ["React"],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const profile = {
    id: "profile-public-generation",
    name: "Public API Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  const privateCredential = "private-public-generation-credential";
  const privateProviderBody = "private-unclosed-fence-provider-body";
  const privateProviderMarker = "private-unclosed-fence-provider-marker";
  let providerContent = "";
  const adapter = createOpenAIAdapter({
    maxRetries: 0,
    fetch: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: providerContent,
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    sleep: async () => {},
  });
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });
  const diagnosticLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });

  await withServer(
    createServer(
      createApp(createProductRouter(new ProviderAdapterRegistry([adapter])), {
        logger: diagnosticLogger,
      }),
    ),
    async (baseUrl) => {
      for (const shape of [
        "fenced",
        "surrounding",
        "markdown",
        "content-only",
      ] as const) {
        for (const type of ["resume", "coverLetter"] as const) {
          const content =
            type === "resume"
              ? "Public API tailored resume."
              : "Public API tailored cover letter.";
          const structured = JSON.stringify({ type, content });
          providerContent =
            shape === "fenced"
              ? `\`\`\`json\n${structured}\n\`\`\``
              : shape === "markdown"
                ? `\`\`\`markdown\n${content}\n\`\`\``
                : shape === "content-only"
                  ? JSON.stringify({ content })
                  : `Here is the requested draft:\n${structured}\n`;

          const response = await post(
            baseUrl,
            "/api/generate",
            JSON.stringify({
              type,
              ...(type === "resume" ? { profile } : {}),
              resumeText: "Candidate resume source material.",
              parsedJD,
              provider: "openai",
              apiKey: privateCredential,
              options: { format: "markdown" },
            }),
          );

          assert.equal(response.status, 200);
          assert.deepEqual(JSON.parse(response.body), { type, content });
          assert.doesNotMatch(
            response.body,
            /private-public-generation-credential/,
          );
        }
      }

      for (const type of ["resume", "coverLetter"] as const) {
        providerContent = [
          "```json",
          JSON.stringify({ type, content: privateProviderBody }),
          privateProviderMarker,
        ].join("\n");
        const requestId = `public-generation-malformed-${type}`;
        const response = await post(
          baseUrl,
          "/api/generate",
          JSON.stringify({
            type,
            ...(type === "resume" ? { profile } : {}),
            resumeText: "Candidate resume source material.",
            parsedJD,
            provider: "openai",
            apiKey: privateCredential,
            options: { format: "markdown" },
          }),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: "The provider returned an invalid response.",
            requestId,
          },
        });
        assert.doesNotMatch(
          response.body,
          /private-unclosed-fence-provider-body|private-unclosed-fence-provider-marker|private-public-generation-credential/,
        );
      }
    },
  );

  diagnosticLogger.flush();
  const serializedLogs = logLines.join("");
  assert.doesNotMatch(
    serializedLogs,
    /private-unclosed-fence-provider-body|private-unclosed-fence-provider-marker|private-public-generation-credential/,
  );
  assert.match(serializedLogs, /"operation":"generate"/);
  assert.match(serializedLogs, /"classification":"malformed_response"/);
});

test("keeps ambiguous generation provider output safe through the API", async () => {
  const privateValues = {
    resume: "private ambiguous resume source",
    credential: "private ambiguous provider credential",
    prompt: "private ambiguous provider prompt",
    firstPayload: "private first ambiguous provider payload",
    secondPayload: "private second ambiguous provider payload",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: ["React"],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const profile = {
    id: "profile-ambiguous-generation",
    name: "Ambiguous Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  let providerContent = "";
  const adapter = createOpenAIAdapter({
    maxRetries: 0,
    fetch: async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: providerContent,
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    sleep: async () => {},
  });

  await withServer(
    createServer(
      createApp(createProductRouter(new ProviderAdapterRegistry([adapter]))),
    ),
    async (baseUrl) => {
      for (const type of ["resume", "coverLetter"] as const) {
        providerContent = [
          privateValues.prompt,
          JSON.stringify({ type, content: privateValues.firstPayload }),
          JSON.stringify({ type, content: privateValues.secondPayload }),
        ].join("\n");
        const requestId = `ambiguous-generation-${type}`;
        const response = await post(
          baseUrl,
          "/api/generate",
          JSON.stringify({
            type,
            ...(type === "resume" ? { profile } : {}),
            resumeText: privateValues.resume,
            parsedJD,
            provider: "openai",
            apiKey: privateValues.credential,
            options: { format: "markdown" },
          }),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: "The provider returned an invalid response.",
            requestId,
          },
        });
        assert.equal(response.headers["x-request-id"], requestId);
        for (const privateValue of Object.values(privateValues)) {
          assert.equal(
            response.body.includes(privateValue),
            false,
            `${type} ambiguous response must not expose ${privateValue}`,
          );
        }
      }
    },
  );
});

test("keeps malformed and refused cover-letter provider failures safe through the API", async () => {
  const privateValues = {
    resume: "Private cover-letter resume source.",
    credential: "private-cover-letter-provider-credential",
    providerPayload: "private-cover-letter-provider-payload",
    refusalDetails: "private cover-letter refusal details",
    refusalMetadata: "private cover-letter refusal metadata",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const request = {
    type: "coverLetter" as const,
    resumeText: privateValues.resume,
    parsedJD,
    provider: "openai" as const,
    apiKey: privateValues.credential,
    options: { format: "markdown" as const },
  };
  let failureMode: "malformed" | "refused" = "malformed";
  const registry = new ProviderAdapterRegistry([
    {
      provider: "openai",
      parseJobDescription: () => parsedJD,
      generate: () => {
        if (failureMode === "malformed") {
          return {
            invalidResponse: privateValues.providerPayload,
            providerPayload: privateValues.providerPayload,
          };
        }
        throw {
          code: "refused",
          message: `${privateValues.refusalDetails} (${privateValues.providerPayload})`,
          provider: "openai",
          retryable: false,
          metadata: {
            detail: privateValues.refusalMetadata,
          },
        };
      },
      checkAts: () => ({
        matchScore: 90,
        missingCritical: [],
        missingPreferred: [],
        inferredIndustryGaps: [],
      }),
    },
  ]);
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });
  const diagnosticLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });

  await withServer(
    createServer(
      createApp(createProductRouter(registry), { logger: diagnosticLogger }),
    ),
    async (baseUrl) => {
      for (const failure of [
        {
          mode: "malformed" as const,
          message: "The provider returned an invalid response.",
        },
        {
          mode: "refused" as const,
          message: "The provider refused the request.",
        },
      ]) {
        failureMode = failure.mode;
        const requestId = `cover-letter-provider-failure-${failure.mode}`;
        const response = await post(
          baseUrl,
          "/api/generate",
          JSON.stringify(request),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: failure.message,
            requestId,
          },
        });
        assert.equal(response.headers["x-request-id"], requestId);
        for (const privateValue of Object.values(privateValues)) {
          assert.equal(
            response.body.includes(privateValue),
            false,
            `${failure.mode} cover-letter response must not expose ${privateValue}`,
          );
        }
      }
    },
  );

  diagnosticLogger.flush();
  const serializedLogs = logLines.join("");
  for (const privateValue of Object.values(privateValues)) {
    assert.equal(
      serializedLogs.includes(privateValue),
      false,
      `cover-letter diagnostics must not expose ${privateValue}`,
    );
  }
  assert.match(serializedLogs, /"operation":"generate"/);
  assert.match(serializedLogs, /"classification":"malformed_response"/);
  assert.match(serializedLogs, /"classification":"refused"/);
});

test("keeps retryable cover-letter provider failures safe at the API boundary", async () => {
  const privateValues = {
    resume: "private cover-letter resume source",
    credential: "private cover-letter provider credential",
    upstreamBody: "private cover-letter upstream response body",
    timeoutDetails: "private cover-letter timeout details",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const request = {
    type: "coverLetter" as const,
    resumeText: privateValues.resume,
    parsedJD,
    provider: "openai" as const,
    apiKey: privateValues.credential,
    options: { format: "markdown" as const },
  };
  const failures = [
    {
      code: "rate_limited" as const,
      status: 429,
      message: "The provider is rate limited.",
      privateDetails: privateValues.upstreamBody,
    },
    {
      code: "upstream_error" as const,
      status: 502,
      message: "The provider request failed.",
      privateDetails: privateValues.upstreamBody,
    },
    {
      code: "timeout" as const,
      status: 504,
      message: "The provider request timed out.",
      privateDetails: privateValues.timeoutDetails,
    },
  ] as const;
  let failureCode: (typeof failures)[number]["code"] = failures[0].code;
  const registry = new ProviderAdapterRegistry([
    {
      provider: "openai",
      parseJobDescription: () => parsedJD,
      generate: () => {
        const failure = failures.find(({ code }) => code === failureCode);
        if (!failure) {
          throw new Error("Test failure case was not configured.");
        }
        throw {
          ...providerError("openai", failure.code, true),
          message: `${failure.privateDetails} ${privateValues.credential}`,
        };
      },
      checkAts: () => ({
        matchScore: 90,
        missingCritical: [],
        missingPreferred: [],
        inferredIndustryGaps: [],
      }),
    },
  ]);

  await withServer(
    createServer(createApp(createProductRouter(registry))),
    async (baseUrl) => {
      for (const failure of failures) {
        failureCode = failure.code;
        const requestId = `cover-letter-retry-${failure.code}`;
        const response = await post(
          baseUrl,
          "/api/generate",
          JSON.stringify(request),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, failure.status);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: failure.message,
            requestId,
          },
        });
        assert.equal(response.headers["x-request-id"], requestId);
        for (const privateValue of Object.values(privateValues)) {
          assert.equal(
            response.body.includes(privateValue),
            false,
            `${failure.code} cover-letter response must not expose ${privateValue}`,
          );
        }
      }
    },
  );
});

test("forwards null and omitted generation profiles as explicit null to every provider", async () => {
  const normalizedPrompts: Array<{
    provider: string;
    prompt: Record<string, unknown>;
  }> = [];
  const upstreamServer = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const provider = new URL(
        request.url ?? "/",
        "http://provider-fixture",
      ).pathname.split("/")[1] as ConfiguredProvider;
      const body = JSON.parse(
        Buffer.concat(chunks).toString("utf8"),
      ) as Record<string, any>;
      let promptText: string;

      if (provider === "anthropic") {
        promptText = String(
          (body.messages as Array<{ content: string }>)[0]?.content,
        );
      } else if (provider === "gemini") {
        const rawPrompt = String(
          (
            (body.contents as Array<{
              parts: Array<{ text: string }>;
            }>)[0]?.parts ?? []
          )[0]?.text,
        );
        promptText = rawPrompt.slice(rawPrompt.indexOf("\n") + 1);
      } else {
        promptText = String(
          (body.messages as Array<{ content: string }>)[1]?.content,
        );
      }

      const prompt = JSON.parse(promptText) as Record<string, unknown>;
      normalizedPrompts.push({
        provider: provider ?? "unknown",
        prompt,
      });

      const generatedType =
        (prompt.schema as { type?: unknown } | undefined)?.type ===
        "coverLetter"
          ? "coverLetter"
          : "resume";
      const content = JSON.stringify({
        type: generatedType,
        content:
          generatedType === "coverLetter"
            ? "Fixture tailored cover letter."
            : "Fixture tailored resume.",
      });
      response.statusCode = 200;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify(
          providerResponseBody(provider, { kind: "content", content }),
        ),
      );
    });
  });

  await withServer(upstreamServer, async (upstreamBaseUrl) => {
    const providers = [
      {
        name: "openai",
        adapter: createOpenAIAdapter({
          baseUrl: `${upstreamBaseUrl}/openai/v1`,
          model: "fixture-openai",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "anthropic",
        adapter: createAnthropicAdapter({
          baseUrl: `${upstreamBaseUrl}/anthropic/v1`,
          model: "fixture-anthropic",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "gemini",
        adapter: createGeminiAdapter({
          baseUrl: `${upstreamBaseUrl}/gemini/v1`,
          model: "fixture-gemini",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "mistral",
        adapter: createMistralAdapter({
          baseUrl: `${upstreamBaseUrl}/mistral/v1`,
          model: "fixture-mistral",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "opencode-go",
        adapter: createOpenCodeGoAdapter({
          baseUrl: `${upstreamBaseUrl}/opencode-go/v1`,
          model: "fixture-opencode-go",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
    ] as const;
    const adapters = new ProviderAdapterRegistry(
      providers.map(({ adapter }) => adapter),
    );
    const parsedJD = {
      requiredKeywords: ["TypeScript"],
      preferredKeywords: [],
      industry: "Technology",
      seniorityLevel: "Senior",
    };

    await withServer(
      createServer(createApp(createProductRouter(adapters))),
      async (productBaseUrl) => {
        for (const provider of providers) {
          for (const profileField of ["null", "omitted"] as const) {
            const body = {
              type: "resume",
              ...(profileField === "null" ? { profile: null } : {}),
              resumeText: "Candidate resume source material.",
              parsedJD,
              provider: provider.name,
              apiKey: "private-provider-key",
            };
            const response = await post(
              productBaseUrl,
              "/api/generate",
              JSON.stringify(body),
            );

            assert.equal(
              response.status,
              200,
              `${provider.name} should accept a ${profileField} profile`,
            );
            assert.deepEqual(JSON.parse(response.body), {
              type: "resume",
              content: "Fixture tailored resume.",
            });

            const prompt = normalizedPrompts.at(-1);
            assert.equal(prompt?.provider, provider.name);
            assert.equal(prompt?.prompt.profile, null);
          }
        }

        for (const provider of providers) {
          for (const profileField of ["null", "omitted"] as const) {
            const body = {
              type: "coverLetter",
              ...(profileField === "null" ? { profile: null } : {}),
              resumeText: "Candidate resume source material.",
              parsedJD,
              provider: provider.name,
              apiKey: "private-provider-key",
              options: { format: "markdown" },
            };
            const response = await post(
              productBaseUrl,
              "/api/generate",
              JSON.stringify(body),
            );

            assert.equal(
              response.status,
              200,
              `${provider.name} should accept a ${profileField} profile for cover-letter generation`,
            );
            assert.deepEqual(JSON.parse(response.body), {
              type: "coverLetter",
              content: "Fixture tailored cover letter.",
            });

            const prompt = normalizedPrompts.at(-1);
            assert.equal(prompt?.provider, provider.name);
            assert.deepEqual(prompt?.prompt, {
              task: "Write a tailored cover letter.",
              schema: { type: "coverLetter", content: "string" },
              profile: null,
              resumeText: "Candidate resume source material.",
              parsedJobDescription: parsedJD,
              options: { format: "markdown" },
            });
          }
        }
      },
    );
  });

  assert.deepEqual(
    normalizedPrompts.slice(0, 10).map(({ provider, prompt }) => ({
      provider,
      profile: prompt.profile,
    })),
    [
      { provider: "openai", profile: null },
      { provider: "openai", profile: null },
      { provider: "anthropic", profile: null },
      { provider: "anthropic", profile: null },
      { provider: "gemini", profile: null },
      { provider: "gemini", profile: null },
      { provider: "mistral", profile: null },
      { provider: "mistral", profile: null },
      { provider: "opencode-go", profile: null },
      { provider: "opencode-go", profile: null },
    ],
  );

  assert.deepEqual(
    normalizedPrompts.slice(10).map(({ provider, prompt }) => ({
      provider,
      type: (prompt.schema as { type?: unknown } | undefined)?.type,
      profile: prompt.profile,
    })),
    [
      { provider: "openai", type: "coverLetter", profile: null },
      { provider: "openai", type: "coverLetter", profile: null },
      { provider: "anthropic", type: "coverLetter", profile: null },
      { provider: "anthropic", type: "coverLetter", profile: null },
      { provider: "gemini", type: "coverLetter", profile: null },
      { provider: "gemini", type: "coverLetter", profile: null },
      { provider: "mistral", type: "coverLetter", profile: null },
      { provider: "mistral", type: "coverLetter", profile: null },
      { provider: "opencode-go", type: "coverLetter", profile: null },
      { provider: "opencode-go", type: "coverLetter", profile: null },
    ],
  );
});

test("rejects malformed generation profiles before reaching every provider", async () => {
  const providerCalls: string[] = [];
  const upstreamServer = createServer((request, response) => {
    providerCalls.push(
      new URL(request.url ?? "/", "http://provider-fixture").pathname,
    );
    response.statusCode = 500;
    response.end();
  });

  await withServer(upstreamServer, async (upstreamBaseUrl) => {
    const providers = [
      {
        name: "openai",
        adapter: createOpenAIAdapter({
          baseUrl: `${upstreamBaseUrl}/openai/v1`,
          model: "fixture-openai",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "anthropic",
        adapter: createAnthropicAdapter({
          baseUrl: `${upstreamBaseUrl}/anthropic/v1`,
          model: "fixture-anthropic",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "gemini",
        adapter: createGeminiAdapter({
          baseUrl: `${upstreamBaseUrl}/gemini/v1`,
          model: "fixture-gemini",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "mistral",
        adapter: createMistralAdapter({
          baseUrl: `${upstreamBaseUrl}/mistral/v1`,
          model: "fixture-mistral",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
      {
        name: "opencode-go",
        adapter: createOpenCodeGoAdapter({
          baseUrl: `${upstreamBaseUrl}/opencode-go/v1`,
          model: "fixture-opencode-go",
          timeoutMs: 1_000,
          maxRetries: 0,
        }),
      },
    ] as const;
    const adapters = new ProviderAdapterRegistry(
      providers.map(({ adapter }) => adapter),
    );
    const baseRequest = {
      type: "resume",
      resumeText: "Candidate resume source material.",
      parsedJD: {
        requiredKeywords: ["TypeScript"],
        preferredKeywords: [],
        industry: "Technology",
        seniorityLevel: "Senior",
      },
      apiKey: "private-provider-key",
    };

    await withServer(
      createServer(createApp(createProductRouter(adapters))),
      async (productBaseUrl) => {
        for (const provider of providers) {
          const response = await post(
            productBaseUrl,
            "/api/generate",
            JSON.stringify({
              ...baseRequest,
              provider: provider.name,
              profile: {
                id: "profile-1",
                skills: ["TypeScript"],
                workHistory: [],
                achievements: [],
                education: [],
                createdAt: "2026-09-05T12:00:00.000Z",
                updatedAt: "2026-09-05T12:00:00.000Z",
              },
            }),
            { "x-request-id": `malformed-profile-${provider.name}` },
          );

          assert.equal(
            response.status,
            400,
            `${provider.name} should reject a malformed profile`,
          );
          assert.deepEqual(JSON.parse(response.body), {
            error: {
              code: "validation_error",
              message: "The request was invalid.",
              requestId: `malformed-profile-${provider.name}`,
            },
          });
        }
      },
    );
  });

  assert.deepEqual(providerCalls, []);
});

const generatedContentTypes = GenerationTypeSchema.options;

const generationFailureCases = [
  {
    code: "malformed_response" as const,
    status: 502,
    safeCode: "provider_error",
    message: "The provider returned an invalid response.",
  },
  {
    code: "refused" as const,
    status: 502,
    safeCode: "provider_error",
    message: "The provider refused the request.",
  },
  {
    code: "timeout" as const,
    status: 504,
    safeCode: "provider_error",
    message: "The provider request timed out.",
  },
  {
    code: "rate_limited" as const,
    status: 429,
    safeCode: "provider_error",
    message: "The provider is rate limited.",
  },
  {
    code: "upstream_error" as const,
    status: 502,
    safeCode: "provider_error",
    message: "The provider request failed.",
  },
] as const;

test("keeps every generated content type's provider failures safe and normalized", async () => {
  const privateValues = {
    prompt: "private-generation-prompt",
    generatedText: "private-generated-text",
    providerPayload: "private-provider-payload",
    credential: "private-generation-credential",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const profile = {
    id: "profile-generation-failures",
    name: "Private Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  let failureCode: (typeof generationFailureCases)[number]["code"] =
    generationFailureCases[0].code;
  const baseAdapter = createDeterministicTestAdapter("openai");
  const registry = new ProviderAdapterRegistry([
    {
      ...baseAdapter,
      generate(request) {
        if (failureCode === "malformed_response") {
          return {
            invalidResponse: privateValues.generatedText,
            providerPayload: privateValues.providerPayload,
          };
        }

        throw {
          ...providerError("openai", failureCode, true),
          message: privateValues.providerPayload,
        };
      },
    },
  ]);

  await withServer(
    createServer(createApp(createProductRouter(registry))),
    async (baseUrl) => {
      for (const type of generatedContentTypes) {
        const request = {
          type,
          ...(type === "resume" ? { profile } : {}),
          resumeText: privateValues.prompt,
          parsedJD,
          provider: "openai",
          apiKey: privateValues.credential,
          options: { format: "markdown" as const },
        };

        for (const failure of generationFailureCases) {
          failureCode = failure.code;
          const requestId = `generation-${type}-${failure.code}`;
          const response = await post(
            baseUrl,
            "/api/generate",
            JSON.stringify(request),
            { "x-request-id": requestId },
          );

          assert.equal(
            response.status,
            failure.status,
            `${type} ${failure.code} should keep its documented status`,
          );
          assert.deepEqual(JSON.parse(response.body), {
            error: {
              code: failure.safeCode,
              message: failure.message,
              requestId,
            },
          });
          for (const privateValue of Object.values(privateValues)) {
            assert.equal(
              response.body.includes(privateValue),
              false,
              `${type} ${failure.code} must not expose private generation or provider data`,
            );
          }
        }
      }
    },
  );
});

test("keeps Unicode request text and raw provider payloads out of direct API failures", async () => {
  const privateValues = {
    jobDescription: "岗位描述 приватный النص الوظيفي",
    resume: "履歴書 résumé приватное резюме",
    generatedDraft: "生成された下書き مسودة خاصة",
    credential: "private-direct-provider-credential",
    providerPayload: "raw-provider-payload-private-details",
  };
  const profile = {
    id: "profile-unicode",
    name: "Private Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const rawProviderError = {
    provider: "openai",
    code: "upstream_error",
    message: privateValues.providerPayload,
    payload: {
      credential: privateValues.credential,
      requestText: privateValues.resume,
    },
  };
  const adapter = {
    provider: "openai" as const,
    parseJobDescription: async () => {
      throw rawProviderError;
    },
    generate: async () => {
      throw rawProviderError;
    },
    checkAts: async () => {
      throw rawProviderError;
    },
  };

  await withServer(
    createServer(
      createApp(createProductRouter(new ProviderAdapterRegistry([adapter]))),
    ),
    async (baseUrl) => {
      const requests = [
        {
          operation: "parse-jd",
          body: {
            jdText: privateValues.jobDescription,
            provider: "openai",
            apiKey: privateValues.credential,
          },
        },
        {
          operation: "generate",
          body: {
            type: "resume",
            profile,
            resumeText: privateValues.resume,
            parsedJD,
            provider: "openai",
            apiKey: privateValues.credential,
          },
        },
        {
          operation: "generate-cover-letter",
          body: {
            type: "coverLetter",
            resumeText: privateValues.resume,
            parsedJD,
            provider: "openai",
            apiKey: privateValues.credential,
            options: { format: "markdown" },
          },
        },
        {
          operation: "ats-check",
          body: {
            generatedContent: privateValues.generatedDraft,
            parsedJD,
            provider: "openai",
            apiKey: privateValues.credential,
          },
        },
      ] as const;

      for (const request of requests) {
        const requestId = `unicode-direct-${request.operation}`;
        const response = await post(
          baseUrl,
          request.operation === "parse-jd"
            ? "/api/parse-jd"
            : request.operation === "ats-check"
              ? "/api/ats-check"
              : "/api/generate",
          JSON.stringify(request.body),
          { "x-request-id": requestId },
        );

        assert.equal(response.status, 502);
        assert.deepEqual(JSON.parse(response.body), {
          error: {
            code: "provider_error",
            message: "The provider request failed.",
            requestId,
          },
        });
        assert.doesNotMatch(
          response.body,
          new RegExp(
            [
              privateValues.jobDescription,
              privateValues.resume,
              privateValues.generatedDraft,
              privateValues.credential,
              privateValues.providerPayload,
              "payload",
              "requestText",
            ].join("|"),
          ),
        );
      }
    },
  );
});

test("keeps every direct multilingual provider failure private and normalized across providers", async () => {
  const privateValues = {
    jobDescription: "岗位描述 приватный النص الوظيفي",
    resume: "履歴書 résumé приватное резюме",
    generatedDraft: "生成された下書き مسودة خاصة",
    credential: "private-multilingual-provider-credential",
    providerPayload: "raw-provider-payload-private-marker",
  };
  const profile = {
    id: "profile-multilingual-failures",
    name: "Private Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  const failures = [
    {
      code: "timeout" as const,
      status: 504,
      safeCode: "provider_error",
      message: "The provider request timed out.",
    },
    {
      code: "rate_limited" as const,
      status: 429,
      safeCode: "provider_error",
      message: "The provider is rate limited.",
    },
    {
      code: "refused" as const,
      status: 502,
      safeCode: "provider_error",
      message: "The provider refused the request.",
    },
    {
      code: "configuration_error" as const,
      status: 400,
      safeCode: "configuration_error",
      message: "Provider configuration is invalid.",
    },
    {
      code: "malformed_response" as const,
      status: 502,
      safeCode: "provider_error",
      message: "The provider returned an invalid response.",
    },
  ];
  type FailureCode = (typeof failures)[number]["code"];
  const providers = [
    "openai",
    "anthropic",
    "gemini",
    "mistral",
    "opencode-go",
  ] as const;
  type SupportedProvider = (typeof providers)[number];
  let failureCode: FailureCode = failures[0].code;

  function runFailure(provider: SupportedProvider): unknown {
    if (failureCode === "malformed_response") {
      return {
        invalidResponse: `${provider}-${privateValues.providerPayload}`,
      };
    }

    throw {
      ...providerError(
        provider,
        failureCode,
        failureCode === "timeout" || failureCode === "rate_limited",
      ),
      message: privateValues.providerPayload,
    };
  }

  const adapters = providers.map((provider) => ({
    provider,
    parseJobDescription: () => runFailure(provider),
    generate: () => runFailure(provider),
    checkAts: () => runFailure(provider),
  }));

  await withServer(
    createServer(
      createApp(createProductRouter(new ProviderAdapterRegistry(adapters))),
    ),
    async (baseUrl) => {
      for (const provider of providers) {
        const requests = [
          {
            operation: "parse-jd",
            body: {
              jdText: privateValues.jobDescription,
              provider,
              apiKey: privateValues.credential,
            },
          },
          {
            operation: "generate",
            body: {
              type: "resume",
              profile,
              resumeText: privateValues.resume,
              parsedJD,
              provider,
              apiKey: privateValues.credential,
            },
          },
          {
            operation: "generate-cover-letter",
            body: {
              type: "coverLetter",
              resumeText: privateValues.resume,
              parsedJD,
              provider,
              apiKey: privateValues.credential,
              options: { format: "markdown" },
            },
          },
          {
            operation: "ats-check",
            body: {
              generatedContent: privateValues.generatedDraft,
              parsedJD,
              provider,
              apiKey: privateValues.credential,
            },
          },
        ] as const;

        for (const failure of failures) {
          failureCode = failure.code;

          for (const request of requests) {
            const requestId = `multilingual-${provider}-${failure.code}-${request.operation}`;
            const response = await post(
              baseUrl,
              request.operation === "parse-jd"
                ? "/api/parse-jd"
                : request.operation === "ats-check"
                  ? "/api/ats-check"
                  : "/api/generate",
              JSON.stringify(request.body),
              { "x-request-id": requestId },
            );

            assert.equal(
              response.status,
              failure.status,
              `${provider} ${request.operation} ${failure.code} should keep its documented status`,
            );
            assert.deepEqual(JSON.parse(response.body), {
              error: {
                code: failure.safeCode,
                message: failure.message,
                requestId,
              },
            });
            for (const privateValue of Object.values(privateValues)) {
              assert.equal(
                response.body.includes(privateValue),
                false,
                `${provider} ${request.operation} ${failure.code} must not expose private provider or request data`,
              );
            }
          }
        }
      }
    },
  );
});

test("keeps every provider's generated formats safe across transport failures", async () => {
  const upstreamRequests: Array<{ mode: string; body: string }> = [];
  let upstreamMode:
    | "malformed"
    | "unclosed-fence"
    | "refused"
    | "authentication"
    | "timeout"
    | "rate-limited"
    | "upstream" = "rate-limited";
  let upstreamProvider: ConfiguredProvider = "openai";
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });
  const diagnosticLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });
  const upstreamServer = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const responseMode = upstreamMode;
      const responseProvider = upstreamProvider;
      upstreamRequests.push({
        mode: responseMode,
        body: Buffer.concat(chunks).toString("utf8"),
      });

      const sendResponse = () => {
        const upstreamMode = responseMode;
        const upstreamProvider = responseProvider;
        response.statusCode =
          upstreamMode === "authentication"
            ? 401
            : upstreamMode === "timeout"
              ? 504
              : upstreamMode === "rate-limited"
                ? 429
                : upstreamMode === "malformed" ||
                    upstreamMode === "unclosed-fence" ||
                    upstreamMode === "refused"
                  ? 200
                  : 500;
        response.setHeader("content-type", "application/json");
        if (
          upstreamMode === "malformed" ||
          upstreamMode === "unclosed-fence"
        ) {
          const generatedContent =
            upstreamMode === "unclosed-fence"
              ? ' \n ```json\n{"type":"resume","content":"private unclosed fence"}\nprivate-provider-response-marker'
              : '{"type":"resume","content":"private incomplete"';
          response.end(
            JSON.stringify(
              providerResponseBody(upstreamProvider, {
                kind: "content",
                content: generatedContent,
              }),
            ),
          );
        } else if (upstreamMode === "refused") {
          response.end(
            JSON.stringify(
              providerResponseBody(upstreamProvider, {
                kind: "refusal",
                text: "private refusal details private generated text",
              }),
            ),
          );
        } else {
          response.end(
            JSON.stringify(
              providerErrorResponseBody(
                upstreamMode === "timeout"
                  ? "request_timeout"
                  : upstreamMode === "rate-limited"
                    ? "rate_limit_exceeded"
                    : "internal_failure",
                "private upstream detail with private-provider-key and private request text private generated text",
              ),
            ),
          );
        }
      };

      if (responseMode === "timeout") {
        setTimeout(sendResponse, 50);
      } else {
        sendResponse();
      }
    });
  });

  await withServer(upstreamServer, async (upstreamBaseUrl) => {
    const baseUrl = `${upstreamBaseUrl}/v1`;
    const adapters = new ProviderAdapterRegistry(
      createConfiguredProviderAdapters({
        baseUrl,
        model: "fixture-configured-provider",
        timeoutMs: 25,
        maxRetries: 0,
      }),
    );

    await withServer(
      createServer(
        createApp(createProductRouter(adapters), {
          logger: diagnosticLogger,
        }),
      ),
      async (productBaseUrl) => {
        for (const provider of adapters.providers) {
          upstreamProvider = provider;
          for (const mode of [
            "malformed",
            "unclosed-fence",
            "refused",
            "authentication",
            "timeout",
            "rate-limited",
            "upstream",
          ] as const) {
            upstreamMode = mode;
            const privateRequestText = `private-${provider}-request`;
            const requests = [
              {
                operation: "resume",
                body: {
                  type: "resume",
                  profile: {
                    id: `profile-${provider}`,
                    name: "Private Candidate",
                    skills: ["TypeScript"],
                    workHistory: [],
                    achievements: [],
                    education: [],
                    createdAt: "2026-09-05T12:00:00.000Z",
                    updatedAt: "2026-09-05T12:00:00.000Z",
                  },
                  resumeText: privateRequestText,
                  parsedJD: {
                    requiredKeywords: ["TypeScript"],
                    preferredKeywords: [],
                    industry: "Technology",
                    seniorityLevel: "Senior",
                  },
                  provider,
                  apiKey: "private-provider-key",
                  baseUrl,
                  model: `fixture-${provider}`,
                },
              },
              {
                operation: "coverLetter",
                body: {
                  type: "coverLetter",
                  resumeText: privateRequestText,
                  parsedJD: {
                    requiredKeywords: ["TypeScript"],
                    preferredKeywords: [],
                    industry: "Technology",
                    seniorityLevel: "Senior",
                  },
                  provider,
                  apiKey: "private-provider-key",
                  baseUrl,
                  model: `fixture-${provider}`,
                  options: { format: "markdown" },
                },
              },
            ] as const;

            for (const request of requests) {
              const response = await post(
                productBaseUrl,
                "/api/generate",
                JSON.stringify(request.body),
              );

              const expectedFailure =
                mode === "authentication"
                  ? {
                      status: 400,
                      code: "configuration_error",
                      message: "Provider configuration is invalid.",
                    }
                  : mode === "malformed" || mode === "unclosed-fence"
                    ? {
                        status: 502,
                        code: "provider_error",
                        message: "The provider returned an invalid response.",
                      }
                    : mode === "refused"
                        ? {
                            status: 502,
                            code: "provider_error",
                            message: "The provider refused the request.",
                          }
                        : mode === "timeout"
                          ? {
                              status: 504,
                              code: "provider_error",
                              message: "The provider request timed out.",
                            }
                          : mode === "rate-limited"
                            ? {
                                status: 429,
                                code: "provider_error",
                                message: "The provider is rate limited.",
                              }
                            : {
                                status: 502,
                                code: "provider_error",
                                message: "The provider request failed.",
                              };
              assert.equal(
                response.status,
                expectedFailure.status,
                `${provider} ${mode} ${request.operation} should map to the documented HTTP status`,
              );
              const error = JSON.parse(response.body).error;
              assert.equal(error.code, expectedFailure.code);
              assert.equal(
                error.message,
                expectedFailure.message,
                `${provider} ${mode} ${request.operation} returned an unexpected provider message`,
              );
              assert.match(String(error.requestId), /.+/);
              assert.doesNotMatch(
                response.body,
                new RegExp(
                  [
                    "private-provider-key",
                    "private request text",
                    privateRequestText,
                    "private malformed provider payload",
                    "private unclosed fence",
                    "private-provider-response-marker",
                    "private refusal details",
                    "private upstream detail",
                    "private generated text",
                    "rate_limit_exceeded",
                    "request_timeout",
                  ].join("|"),
                ),
                `${provider} ${mode} ${request.operation} must not expose upstream or request details`,
              );
            }
          }
        }
      },
    );
  });

  diagnosticLogger.flush();
  const serializedLogs = logLines.join("");
  assert.doesNotMatch(
    serializedLogs,
    /private-provider-key|private-[a-z-]+-request|private unclosed fence|private-provider-response-marker|private incomplete|private refusal details|private upstream detail|private generated text|rate_limit_exceeded|request_timeout/,
    "provider diagnostics must not expose upstream, response, or request details",
  );
  assert.equal(
    upstreamRequests.length,
    70,
    "each provider should reach the local upstream fixture for every failure and generated format",
  );
});

test("validates ATS requests before provider calls and persists only normalized reports", async () => {
  const calls: string[] = [];
  const baseAdapter = createDeterministicTestAdapter("openai");
  const registry = new ProviderAdapterRegistry([
    {
      ...baseAdapter,
      checkAts(request) {
        calls.push(request.generatedContent);
        return {
          matchScore: 86,
          missingCritical: ["Docker"],
          missingPreferred: ["GraphQL"],
          inferredIndustryGaps: ["Platform engineering"],
        };
      },
    },
  ]);
  const request = {
    generatedContent: "Tailored resume content.",
    parsedJD: {
      requiredKeywords: ["TypeScript", "Docker"],
      preferredKeywords: ["GraphQL"],
      industry: "Technology",
      seniorityLevel: "Senior",
    },
    provider: "openai",
    apiKey: "secret-request-credential",
  } as const;

  await withServer(
    createServer(createApp(createProductRouter(registry))),
    async (baseUrl) => {
      const invalid = await post(
        baseUrl,
        "/api/ats-check",
        JSON.stringify({ ...request, unexpected: true }),
      );
      assert.equal(invalid.status, 400);
      assert.deepEqual(calls, []);
      assert.doesNotMatch(invalid.body, /secret-request-credential/);

      const response = await post(
        baseUrl,
        "/api/ats-check",
        JSON.stringify(request),
      );
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), {
        matchScore: 86,
        missingCritical: ["Docker"],
        missingPreferred: ["GraphQL"],
        inferredIndustryGaps: ["Platform engineering"],
      });
      assert.deepEqual(calls, [request.generatedContent]);
      assert.doesNotMatch(response.body, /secret-request-credential/);
    },
  );
});

test("maps invalid ATS provider output and provider failures to safe errors", async () => {
  const baseAdapter = createDeterministicTestAdapter("openai");
  const invalidResponseRegistry = new ProviderAdapterRegistry([
    {
      ...baseAdapter,
      checkAts: () => ({
        matchScore: 101,
        missingCritical: [],
        missingPreferred: [],
        inferredIndustryGaps: [],
      }),
    },
  ]);
  const request = {
    generatedContent: "Tailored resume content.",
    parsedJD: {
      requiredKeywords: ["TypeScript"],
      preferredKeywords: [],
      industry: "Technology",
      seniorityLevel: "Senior",
    },
    provider: "openai",
    apiKey: "secret-request-credential",
  };

  await withServer(
    createServer(createApp(createProductRouter(invalidResponseRegistry))),
    async (baseUrl) => {
      const invalidResponse = await post(
        baseUrl,
        "/api/ats-check",
        JSON.stringify(request),
        { "x-request-id": "invalid-ats-response" },
      );
      assert.equal(invalidResponse.status, 502);
      assert.deepEqual(JSON.parse(invalidResponse.body).error, {
        code: "provider_error",
        message: "The provider returned an invalid response.",
        requestId: "invalid-ats-response",
      });
      assert.doesNotMatch(
        invalidResponse.body,
        /secret-request-credential/,
      );
    },
  );

  const failingRegistry = new ProviderAdapterRegistry([
    {
      ...baseAdapter,
      checkAts: () => {
        throw providerError("openai", "timeout", true);
      },
    },
  ]);

  await withServer(
    createServer(createApp(createProductRouter(failingRegistry))),
    async (baseUrl) => {
      const failure = await post(
        baseUrl,
        "/api/ats-check",
        JSON.stringify(request),
      );
      assert.equal(failure.status, 504);
      assert.equal(JSON.parse(failure.body).error.code, "provider_error");
      assert.doesNotMatch(failure.body, /secret-request-credential/);
    },
  );
});

test("keeps an unclosed ATS JSON fence safe through the public API without retrying", async () => {
  const privateValues = {
    generatedContent: "private ATS generated content",
    credential: "private-ats-provider-credential",
    gap: "private ATS gap",
    marker: "private-ats-provider-response-marker",
  };
  const parsedJD = {
    requiredKeywords: ["TypeScript"],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Senior",
  };
  let upstreamCalls = 0;
  let sleepCalls = 0;
  const adapter = createOpenAIAdapter({
    maxRetries: 2,
    fetch: async () => {
      upstreamCalls += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: [
                  " ",
                  "```json",
                  JSON.stringify({
                    matchScore: 82,
                    missingCritical: [privateValues.gap],
                    missingPreferred: [],
                    inferredIndustryGaps: [],
                  }),
                  privateValues.marker,
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
    sleep: async () => {
      sleepCalls += 1;
    },
  });
  const request = {
    generatedContent: privateValues.generatedContent,
    parsedJD,
    provider: "openai",
    apiKey: privateValues.credential,
  };
  const requestId = "ats-unclosed-fence-boundary";

  await withServer(
    createServer(
      createApp(createProductRouter(new ProviderAdapterRegistry([adapter]))),
    ),
    async (baseUrl) => {
      const response = await post(
        baseUrl,
        "/api/ats-check",
        JSON.stringify(request),
        { "x-request-id": requestId },
      );

      assert.equal(response.status, 502);
      assert.deepEqual(JSON.parse(response.body), {
        error: {
          code: "provider_error",
          message: "The provider returned an invalid response.",
          requestId,
        },
      });
      assert.equal(response.headers["x-request-id"], requestId);
      assert.equal(upstreamCalls, 1);
      assert.equal(sleepCalls, 0);
      for (const privateValue of Object.values(privateValues)) {
        assert.equal(
          response.body.includes(privateValue),
          false,
          `ATS boundary response must not expose ${privateValue}`,
        );
      }
      assert.doesNotMatch(
        response.body,
        /retryable|malformed_response|providerCode|rawProviderPayload/,
        "ATS boundary response must contain only public error fields",
      );
    },
  );
});

test("maps malformed JSON and oversized fixture bodies to safe errors", async () => {
  await withServer(createServer(createApp()), async (baseUrl) => {
    for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
      const path = `/api/provider-fixture/${operation}`;
      const malformedRequestId = `fixture-parser-malformed-${operation}`;
      const malformed = await post(baseUrl, path, '{"privateBody":', {
        "x-request-id": malformedRequestId,
      });
      assert.equal(malformed.status, 400);
      assert.deepEqual(JSON.parse(malformed.body), {
        error: {
          code: "validation_error",
          message: "The request was invalid.",
          requestId: malformedRequestId,
        },
      });
      assert.doesNotMatch(
        malformed.body,
        /privateBody|SyntaxError|Unexpected|JSON/i,
      );

      const privateBodyMarker = `private-oversized-${operation}`;
      const oversizedRequestId = `fixture-parser-oversized-${operation}`;
      const oversized = await post(
        baseUrl,
        path,
        JSON.stringify({
          privateBodyMarker,
          body: "x".repeat(300_000),
        }),
        { "x-request-id": oversizedRequestId },
      );
      assert.equal(oversized.status, 413);
      assert.deepEqual(JSON.parse(oversized.body), {
        error: {
          code: "validation_error",
          message: "The request body is too large.",
          requestId: oversizedRequestId,
        },
      });
      assert.doesNotMatch(
        oversized.body,
        new RegExp(`${privateBodyMarker}|entity\\.too\\.large|PayloadTooLarge`),
      );
    }
  });
});

test("provider-failure logging keeps multilingual private data out of every serializer", () => {
  const privateValues = [
    "岗位描述 приватный النص الوظيفي",
    "履歴書 résumé приватное резюме",
    "生成された下書き مسودة خاصة",
    "private-provider-credential",
    "raw-provider-payload-private-marker",
  ];
  const rawRequest = {
    id: "provider-log-correlation-1",
    method: "POST",
    url: "/api/generate?apiKey=private-provider-credential",
    body: {
      jobDescription: privateValues[0],
      resume: privateValues[1],
      generatedDraft: privateValues[2],
    },
    headers: {
      authorization: "Bearer private-provider-credential",
    },
  };
  const rawResponse = {
    statusCode: 502,
    body: { providerPayload: privateValues[4] },
    headers: { "set-cookie": "private-provider-credential" },
  };
  const rawError = {
    message: privateValues[4],
    payload: {
      credential: privateValues[3],
      requestText: privateValues[1],
    },
  };

  const serializedRequest = requestLogSerializer(
    rawRequest as unknown as IncomingMessage,
  );
  const serializedResponse = responseLogSerializer(
    rawResponse as unknown as never,
  );
  const serializedError = errorLogSerializer(rawError);

  assert.deepEqual(serializedRequest, {
    id: rawRequest.id,
    method: rawRequest.method,
    url: "/api/generate",
  });
  assert.deepEqual(serializedResponse, { statusCode: rawResponse.statusCode });
  assert.deepEqual(serializedError, { type: "request_error" });

  const serialized = JSON.stringify({
    req: serializedRequest,
    res: serializedResponse,
    err: serializedError,
  });
  for (const privateValue of privateValues) {
    assert.equal(
      serialized.includes(privateValue),
      false,
      "provider failure logs must not include request, response, or error details",
    );
  }
  assert.match(serialized, /provider-log-correlation-1/);
  assert.match(serialized, /POST/);
  assert.match(serialized, /\/api\/generate/);
});

test("request logging excludes body, query, and credentials", () => {
  const serialized = requestLogSerializer({
    method: "POST",
    url: "/api/parse-jd?apiKey=secret",
    headers: { authorization: "Bearer secret" },
  } as unknown as IncomingMessage);

  assert.deepEqual(serialized, {
    id: undefined,
    method: "POST",
    url: "/api/parse-jd",
  });
  assert.doesNotMatch(JSON.stringify(serialized), /secret|authorization/);
  assert.deepEqual(responseLogSerializer({ statusCode: 502 } as never), {
    statusCode: 502,
  });
});

test("provider failure diagnostics reject raw payload and credential fields", () => {
  const privatePayload = "raw-provider-payload-private-marker";
  const privateCredential = "private-provider-credential";
  const diagnostic = providerFailureDiagnostic({
    operation: "generate",
    classification: "upstream_error",
    statusCode: 502,
    requestId: "provider-diagnostic-correlation-1",
    rawPayload: privatePayload,
    credential: privateCredential,
  } as unknown as {
    operation: "generate";
    classification: "upstream_error";
    statusCode: number;
    requestId: string;
  });

  assert.deepEqual(diagnostic, {
    event: "provider_failure",
    operation: "generate",
    classification: "upstream_error",
    statusCode: 502,
    requestId: "provider-diagnostic-correlation-1",
  });
  assert.doesNotMatch(
    JSON.stringify(diagnostic),
    /raw-provider-payload-private-marker|private-provider-credential/,
  );
});

test("provider failure logs contain only safe diagnostic fields", () => {
  const messages: Array<Record<string, unknown>> = [];
  const target = {
    warn(fields: Record<string, unknown>, _message: string) {
      messages.push(fields);
    },
  };

  logProviderFailure(target, {
    operation: "parse-jd",
    classification: "malformed_response",
    statusCode: 502,
    requestId: "provider-log-correlation-2",
  });

  assert.deepEqual(messages, [
    {
      event: "provider_failure",
      operation: "parse-jd",
      classification: "malformed_response",
      statusCode: 502,
      requestId: "provider-log-correlation-2",
    },
  ]);
});

test("production JSON logs keep provider, parser, and non-Error failures private", async () => {
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });

  const productionLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });
  const failureRouter = Router();
  const privateValues = {
    jobDescription: "岗位描述 приватный النص الوظيفي",
    resume: "履歴書 résumé приватное резюме",
    generatedDraft: "生成された下書き مسودة خاصة",
    providerPayload: "raw-provider-payload-private-marker",
    credential: "private-provider-credential",
  };

  failureRouter.post("/:failure", (request, response) => {
    const failure = request.params.failure;
    const status =
      failure === "parser" ? 400 : failure === "provider" ? 502 : 500;
    const error =
      failure === "provider"
        ? {
            name: "ProviderError",
            message: privateValues.providerPayload,
            credential: privateValues.credential,
            requestText: privateValues.resume,
          }
        : failure === "parser"
          ? new SyntaxError(
              `${privateValues.jobDescription} ${privateValues.generatedDraft}`,
            )
          : {
              message: privateValues.generatedDraft,
              rawPayload: privateValues.providerPayload,
              credential: privateValues.credential,
            };

    request.log.error({ err: error }, `${failure} failure`);
    response.status(status).json({
      error: {
        code: "request_failed",
        requestId: request.id,
      },
    });
  });

  await withServer(
    createServer(
      createApp(failureRouter, {
        logger: productionLogger,
      }),
    ),
    async (baseUrl) => {
      for (const failure of ["provider", "parser", "non-error"] as const) {
        const requestId = `production-log-${failure}`;
        const response = await post(
          baseUrl,
          `/api/${failure}?apiKey=${privateValues.credential}`,
          JSON.stringify({
            jobDescription: privateValues.jobDescription,
            resume: privateValues.resume,
            generatedDraft: privateValues.generatedDraft,
          }),
          {
            "x-request-id": requestId,
            authorization: `Bearer ${privateValues.credential}`,
          },
        );

        assert.equal(
          response.status,
          failure === "parser" ? 400 : failure === "provider" ? 502 : 500,
        );
      }
    },
  );

  productionLogger.flush();
  const serializedLogs = logLines.join("");
  for (const privateValue of Object.values(privateValues)) {
    assert.equal(
      serializedLogs.includes(privateValue),
      false,
      `production logs must not include ${privateValue}`,
    );
  }

  const entries = serializedLogs
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(entries.length, 6);
  const completedRequests = entries.filter(
    (entry) =>
      entry.res && typeof entry.res === "object" && "statusCode" in entry.res,
  );
  assert.deepEqual(
    completedRequests.map((entry) => ({
      requestId: entry.req && (entry.req as Record<string, unknown>).id,
      statusCode:
        entry.res && (entry.res as Record<string, unknown>).statusCode,
    })),
    [
      {
        requestId: "production-log-provider",
        statusCode: 502,
      },
      {
        requestId: "production-log-parser",
        statusCode: 400,
      },
      {
        requestId: "production-log-non-error",
        statusCode: 500,
      },
    ],
  );
});

test("production JSON logs keep startup listen failures private", () => {
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });

  const productionLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });
  const providerCredential = "startup-private-provider-credential";
  const listenFailure = new Error(
    `listen EADDRINUSE: provider=${providerCredential}`,
  );

  productionLogger.error(
    {
      err: listenFailure,
      port: 43127,
      providerCredential,
    },
    "Error listening on port",
  );
  productionLogger.flush();

  const serializedLog = logLines.join("");
  assert.doesNotMatch(
    serializedLog,
    /EADDRINUSE|startup-private-provider-credential/,
  );

  const entry = JSON.parse(serializedLog.trim()) as Record<string, unknown>;
  assert.equal(entry.msg, "Error listening on port");
  assert.equal(entry.port, 43127);
  assert.deepEqual(entry.err, { type: "request_error" });
  assert.equal("providerCredential" in entry, false);
});

test("production logger keeps top-level diagnostics private", () => {
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });

  const productionLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });
  const privateValues = [
    "岗位描述 приватный النص الوظيفي",
    "履歴書 résumé приватное резюме",
    "生成された下書き مسودة خاصة",
    "raw-provider-payload-private-marker",
    "private-provider-credential",
  ];

  productionLogger.warn(
    {
      event: "provider_failure",
      operation: "generate",
      classification: "upstream_error",
      statusCode: 502,
      requestId: "top-level-diagnostic-correlation",
      jobDescription: privateValues[0],
      resume: privateValues[1],
      generatedDraft: privateValues[2],
      providerPayload: privateValues[3],
      credential: privateValues[4],
    },
    "Provider request failed",
  );
  productionLogger.flush();

  const serializedLogs = logLines.join("");
  for (const privateValue of privateValues) {
    assert.equal(
      serializedLogs.includes(privateValue),
      false,
      `production diagnostics must not include ${privateValue}`,
    );
  }

  const entry = JSON.parse(serializedLogs.trim()) as Record<string, unknown>;
  assert.deepEqual(
    {
      event: entry.event,
      operation: entry.operation,
      classification: entry.classification,
      statusCode: entry.statusCode,
      requestId: entry.requestId,
    },
    {
      event: "provider_failure",
      operation: "generate",
      classification: "upstream_error",
      statusCode: 502,
      requestId: "top-level-diagnostic-correlation",
    },
  );
  assert.equal("jobDescription" in entry, false);
  assert.equal("resume" in entry, false);
  assert.equal("generatedDraft" in entry, false);
  assert.equal("providerPayload" in entry, false);
  assert.equal("credential" in entry, false);
});

test("production child logger bindings keep private diagnostics out of JSON logs", () => {
  const logOutput = new PassThrough();
  const logLines: string[] = [];
  logOutput.on("data", (chunk: Buffer) => {
    logLines.push(chunk.toString());
  });

  const productionLogger = createLogger({
    production: true,
    destination: logOutput as unknown as pino.DestinationStream,
  });
  const privateValues = {
    resume: "履歴書 résumé приватное резюме",
    generatedDraft: "生成された下書き مسودة خاصة",
    providerPayload: "raw-provider-payload-bound-private-marker",
    credential: "private-bound-provider-credential",
  };

  const diagnosticLogger = productionLogger.child({
    requestId: "bound-diagnostic-correlation",
    event: "provider_failure",
    operation: "generate",
    classification: "upstream_error",
    resume: privateValues.resume,
  });
  diagnosticLogger.setBindings({
    statusCode: 502,
    generatedDraft: privateValues.generatedDraft,
    providerPayload: privateValues.providerPayload,
    credential: privateValues.credential,
  });
  diagnosticLogger.warn("Provider request failed");
  productionLogger.flush();

  const serializedLogs = logLines.join("");
  for (const privateValue of Object.values(privateValues)) {
    assert.equal(
      serializedLogs.includes(privateValue),
      false,
      `production child logs must not include ${privateValue}`,
    );
  }

  const entry = JSON.parse(serializedLogs.trim()) as Record<string, unknown>;
  assert.deepEqual(
    {
      requestId: entry.requestId,
      event: entry.event,
      operation: entry.operation,
      classification: entry.classification,
      statusCode: entry.statusCode,
    },
    {
      requestId: "bound-diagnostic-correlation",
      event: "provider_failure",
      operation: "generate",
      classification: "upstream_error",
      statusCode: 502,
    },
  );
  assert.equal("resume" in entry, false);
  assert.equal("generatedDraft" in entry, false);
  assert.equal("providerPayload" in entry, false);
  assert.equal("credential" in entry, false);
});
