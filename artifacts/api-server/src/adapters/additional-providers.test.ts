import assert from "node:assert/strict";
import test from "node:test";
import { AnthropicAdapter, AnthropicTransport } from "./anthropic";
import { GeminiAdapter, GeminiTransport } from "./gemini";
import { MistralAdapter, MistralTransport } from "./mistral";
import { OpenCodeGoAdapter, OpenCodeGoTransport } from "./opencode-go";
import {
  CONFIGURED_PROVIDERS,
  providerErrorResponseBody,
  providerResponseBody,
  type ConfiguredProvider,
  type ProviderAdapter,
} from "./index";
import { MAX_PROVIDER_RETRIES, requestJson } from "./provider-common";

const timestamp = "2026-09-05T12:00:00.000Z";
const parsedJD = {
  requiredKeywords: ["TypeScript"],
  preferredKeywords: ["React"],
  industry: "Technology",
  seniorityLevel: "Senior",
};
const profile = {
  id: "profile-1",
  name: "Candidate",
  skills: ["TypeScript"],
  workHistory: [],
  achievements: [],
  education: [],
  createdAt: timestamp,
  updatedAt: timestamp,
};

type AdapterFactory = (
  response: (init?: RequestInit) => Response | Promise<Response>,
  timeoutMs?: number,
  requests?: RequestInit[],
  sleep?: (milliseconds: number) => Promise<void>,
  maxRetries?: number,
) => ProviderAdapter;

function fakeFetch(
  response: (init?: RequestInit) => Response | Promise<Response>,
  requests: RequestInit[] = [],
): typeof fetch {
  return async (_input, init) => {
    requests.push(init ?? {});
    return response(init);
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function providerResponse(
  provider: Exclude<ConfiguredProvider, "openai">,
  content: string,
  status = 200,
): Response {
  if (status >= 300) {
    return jsonResponse(
      providerErrorResponseBody("private_upstream_detail"),
      status,
    );
  }
  return jsonResponse(
    providerResponseBody(provider, { kind: "content", content }),
  );
}

const cases: Array<{
  provider: Exclude<ConfiguredProvider, "openai">;
  createAdapter: AdapterFactory;
  refusal: Response;
}> = [
  {
    provider: "anthropic",
    createAdapter: (response, timeoutMs, requests, sleep, maxRetries) =>
      new AnthropicAdapter({
        transport: new AnthropicTransport({
          baseUrl: "https://configured.example/v1",
          model: "configured-model",
          maxRetries: maxRetries ?? 0,
          timeoutMs,
          fetch: fakeFetch(response, requests),
          sleep: sleep ?? (async () => {}),
        }),
      }),
    refusal: jsonResponse(
      providerResponseBody("anthropic", {
        kind: "refusal",
        text: "private refusal",
      }),
    ),
  },
  {
    provider: "gemini",
    createAdapter: (response, timeoutMs, requests, sleep, maxRetries) =>
      new GeminiAdapter({
        transport: new GeminiTransport({
          baseUrl: "https://configured.example/v1beta",
          model: "configured-model",
          maxRetries: maxRetries ?? 0,
          timeoutMs,
          fetch: fakeFetch(response, requests),
          sleep: sleep ?? (async () => {}),
        }),
      }),
    refusal: jsonResponse(
      providerResponseBody("gemini", {
        kind: "refusal",
        text: "private refusal",
      }),
    ),
  },
  {
    provider: "mistral",
    createAdapter: (response, timeoutMs, requests, sleep, maxRetries) =>
      new MistralAdapter({
        transport: new MistralTransport({
          baseUrl: "https://configured.example/v1",
          model: "configured-model",
          maxRetries: maxRetries ?? 0,
          timeoutMs,
          fetch: fakeFetch(response, requests),
          sleep: sleep ?? (async () => {}),
        }),
      }),
    refusal: jsonResponse(
      providerResponseBody("mistral", {
        kind: "refusal",
        text: "private refusal",
      }),
    ),
  },
  {
    provider: "opencode-go",
    createAdapter: (response, timeoutMs, requests, sleep, maxRetries) =>
      new OpenCodeGoAdapter({
        transport: new OpenCodeGoTransport({
          baseUrl: "https://configured.example/v1",
          model: "configured-model",
          maxRetries: maxRetries ?? 0,
          timeoutMs,
          fetch: fakeFetch(response, requests),
          sleep: sleep ?? (async () => {}),
        }),
      }),
    refusal: jsonResponse(
      providerResponseBody("opencode-go", {
        kind: "refusal",
        text: "private refusal",
      }),
    ),
  },
];

type RetryTransportTestOptions = {
  fetch: typeof fetch;
  sleep: (milliseconds: number) => Promise<void>;
};

const retryTransportCases: Array<{
  provider: Exclude<ConfiguredProvider, "openai">;
  environmentVariable: string;
  complete: (options: RetryTransportTestOptions) => Promise<string>;
}> = [
  {
    provider: "anthropic",
    environmentVariable: "ANTHROPIC_MAX_RETRIES",
    complete: ({ fetch, sleep }) =>
      new AnthropicTransport({
        baseUrl: "https://configured.example/v1",
        model: "configured-model",
        fetch,
        sleep,
      }).complete({
        apiKey: "private-provider-key",
        system: "system instruction",
        messages: [{ role: "user", content: "prompt" }],
      }),
  },
  {
    provider: "gemini",
    environmentVariable: "GEMINI_MAX_RETRIES",
    complete: ({ fetch, sleep }) =>
      new GeminiTransport({
        baseUrl: "https://configured.example/v1beta",
        model: "configured-model",
        fetch,
        sleep,
      }).complete({
        apiKey: "private-provider-key",
        prompt: "prompt",
      }),
  },
  {
    provider: "mistral",
    environmentVariable: "MISTRAL_MAX_RETRIES",
    complete: ({ fetch, sleep }) =>
      new MistralTransport({
        baseUrl: "https://configured.example/v1",
        model: "configured-model",
        fetch,
        sleep,
      }).complete({
        apiKey: "private-provider-key",
        messages: [{ role: "user", content: "prompt" }],
      }),
  },
  {
    provider: "opencode-go",
    environmentVariable: "OPENCODE_MAX_RETRIES",
    complete: ({ fetch, sleep }) =>
      new OpenCodeGoTransport({
        baseUrl: "https://configured.example/v1",
        model: "configured-model",
        fetch,
        sleep,
      }).complete({
        apiKey: "private-provider-key",
        messages: [{ role: "user", content: "prompt" }],
      }),
  },
];

test("covers every configured non-OpenAI provider with an adapter fixture", () => {
  assert.deepEqual(
    new Set(cases.map(({ provider }) => provider)),
    new Set(CONFIGURED_PROVIDERS.filter((provider) => provider !== "openai")),
  );
});

test("honors each provider MAX_RETRIES environment setting within its safe bounds", async () => {
  const environmentVariables = retryTransportCases.map(
    ({ environmentVariable }) => environmentVariable,
  );
  const previousValues = new Map(
    environmentVariables.map((name) => [name, process.env[name]]),
  );
  const settings = [
    ["0", 1],
    ["5", 6],
    ["6", 6],
    ["invalid", 3],
    ["2.9", 3],
  ] as const;

  try {
    for (const providerCase of retryTransportCases) {
      for (const [rawValue, expectedRequests] of settings) {
        for (const name of environmentVariables) {
          delete process.env[name];
        }
        process.env[providerCase.environmentVariable] = rawValue;

        const requests: RequestInit[] = [];
        const delays: number[] = [];
        await assert.rejects(
          providerCase.complete({
            fetch: fakeFetch(
              () =>
                providerResponse(
                  providerCase.provider,
                  "private transient failure",
                  503,
                ),
              requests,
            ),
            sleep: async (milliseconds) => {
              delays.push(milliseconds);
            },
          }),
        );

        assert.equal(requests.length, expectedRequests);
        assert.deepEqual(
          delays,
          Array.from(
            { length: expectedRequests - 1 },
            (_, index) => 2 ** index * 100,
          ),
        );
      }
    }
  } finally {
    for (const [name, value] of previousValues) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test("bounds thrown fetch failures in the shared JSON transport", async () => {
  const settings = [
    [0, 1, []],
    [
      MAX_PROVIDER_RETRIES + 1,
      MAX_PROVIDER_RETRIES + 1,
      Array.from(
        { length: MAX_PROVIDER_RETRIES },
        (_, index) => 2 ** index * 100,
      ),
    ],
  ] as const;

  for (const [maxRetries, expectedRequests, expectedDelays] of settings) {
    const requests: RequestInit[] = [];
    const delays: number[] = [];

    await assert.rejects(
      requestJson({
        provider: "anthropic",
        url: "https://configured.example/v1/messages",
        apiKey: "private-provider-key",
        headers: {},
        body: { prompt: "private prompt" },
        maxRetries,
        fetch: async (_input, init) => {
          requests.push(init ?? {});
          throw new Error("private network failure");
        },
        sleep: async (milliseconds) => {
          delays.push(milliseconds);
        },
      }),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "upstream_error",
          message: "The provider request failed.",
          provider: "anthropic",
          retryable: true,
        });
        assert.doesNotMatch(JSON.stringify(error), /private network failure/);
        return true;
      },
    );

    assert.equal(requests.length, expectedRequests);
    assert.deepEqual(delays, expectedDelays);
  }
});

function parseRequest(provider: (typeof cases)[number]["provider"]) {
  return {
    jdText: "Build reliable systems.",
    provider,
    apiKey: "private-provider-key",
  };
}

function generateRequest(provider: (typeof cases)[number]["provider"]) {
  return {
    type: "resume" as const,
    profile,
    resumeText: "Candidate resume source material.",
    parsedJD,
    provider,
    apiKey: "private-provider-key",
  };
}

function coverLetterRequest(provider: (typeof cases)[number]["provider"]) {
  return {
    type: "coverLetter" as const,
    profile,
    resumeText: "Candidate resume source material.",
    parsedJD,
    options: { format: "markdown" as const },
    provider,
    apiKey: "private-provider-key",
  };
}

function generationRequest(
  provider: (typeof cases)[number]["provider"],
  type: "resume" | "coverLetter",
) {
  return type === "resume"
    ? generateRequest(provider)
    : coverLetterRequest(provider);
}

function atsRequest(provider: (typeof cases)[number]["provider"]) {
  return {
    generatedContent: "A tailored resume",
    parsedJD,
    provider,
    apiKey: "private-provider-key",
  };
}

function generationPrompt(
  provider: (typeof cases)[number]["provider"],
  request: RequestInit,
): Record<string, unknown> {
  const body = JSON.parse(String(request.body)) as Record<string, unknown>;
  let prompt = "";
  if (provider === "anthropic") {
    const messages = body.messages as Array<{ content: string }>;
    prompt = messages[0]?.content ?? "";
  } else if (provider === "gemini") {
    const contents = body.contents as Array<{
      parts: Array<{ text: string }>;
    }>;
    prompt = contents[0]?.parts[0]?.text ?? "";
    prompt = prompt.slice(prompt.indexOf("\n") + 1);
  } else {
    const messages = body.messages as Array<{ content: string }>;
    prompt = messages[1]?.content ?? "";
  }
  return JSON.parse(prompt) as Record<string, unknown>;
}

function generationInstruction(
  provider: (typeof cases)[number]["provider"],
  request: RequestInit,
): string {
  const body = JSON.parse(String(request.body)) as Record<string, unknown>;
  if (provider === "anthropic") return String(body.system ?? "");
  if (provider === "gemini") {
    const contents = body.contents as Array<{
      parts: Array<{ text: string }>;
    }>;
    const prompt = contents[0]?.parts[0]?.text ?? "";
    return prompt.slice(0, prompt.indexOf("\n"));
  }
  const messages = body.messages as Array<{ content: string }>;
  return messages[0]?.content ?? "";
}

function generationResponseContent(
  type: "resume" | "coverLetter",
  shape: "fenced" | "surrounding" | "whitespace",
): string {
  const response = JSON.stringify({
    type,
    content:
      type === "resume"
        ? "A tailored resume"
        : "A tailored cover letter",
  });
  if (shape === "fenced") {
    return ` \n \`\`\`JSON\n${response}\n\`\`\` \n `;
  }
  if (shape === "whitespace") {
    return ` \n\t${response}\n \t`;
  }
  return `Here is the requested draft:\n${response}\n`;
}

test("additional providers retry a guard rejection once with reason feedback", async () => {
  for (const providerCase of cases) {
    const requests: RequestInit[] = [];
    const responses = [
      providerResponse(
        providerCase.provider,
        JSON.stringify({ type: "resume", content: "Candidate" }),
      ),
      providerResponse(
        providerCase.provider,
        JSON.stringify({
          type: "resume",
          content: "Candidate\nEmail: candidate@example.com",
        }),
      ),
    ];
    const adapter = providerCase.createAdapter(
      () => responses.shift()!,
      undefined,
      requests,
    );

    const result = await adapter.generate({
      ...generateRequest(providerCase.provider),
      resumeText: "Candidate\nEmail: candidate@example.com",
    });

    assert.deepEqual(result, {
      type: "resume",
      content: "Candidate\nEmail: candidate@example.com",
    });
    assert.equal(requests.length, 2, providerCase.provider);
    assert.match(
      generationInstruction(providerCase.provider, requests[1]!),
      /previous resume was rejected because it omitted the source email/,
      providerCase.provider,
    );
    assert.match(
      JSON.stringify(generationPrompt(providerCase.provider, requests[1]!)),
      /candidate@example\.com/,
      providerCase.provider,
    );
  }
});

for (const providerCase of cases) {
  test(`${providerCase.provider} normalizes parse, generation, and ATS results`, async () => {
    const content = [
      JSON.stringify(parsedJD),
      JSON.stringify({ type: "resume", content: "A tailored resume" }),
      JSON.stringify({
        matchScore: 82,
        missingCritical: ["Docker"],
        missingPreferred: [],
        inferredIndustryGaps: [],
      }),
    ];
    const requests: RequestInit[] = [];
    const adapter = providerCase.createAdapter(
      () => providerResponse(providerCase.provider, content.shift() ?? "{}"),
      undefined,
      requests,
    );

    assert.deepEqual(
      await adapter.parseJobDescription(parseRequest(providerCase.provider)),
      parsedJD,
    );
    assert.deepEqual(generationPrompt(providerCase.provider, requests[0]!), {
      task: "Extract required and preferred keywords, industry, and seniority level.",
      schema: {
        company: "string",
        roleTitle: "string",
        requiredKeywords: "string[]",
        preferredKeywords: "string[]",
        industry: "string",
        seniorityLevel: "string",
      },
      jobDescription: "Build reliable systems.",
    });
    assert.deepEqual(
      await adapter.generate(generateRequest(providerCase.provider)),
      { type: "resume", content: "A tailored resume" },
    );
    assert.deepEqual(generationPrompt(providerCase.provider, requests[1]!), {
      task: "Write a tailored resume.",
      schema: { type: "resume", content: "string" },
      profile,
      resumeText: "Candidate resume source material.",
      parsedJobDescription: parsedJD,
    });
    assert.deepEqual(
      await adapter.checkAts(atsRequest(providerCase.provider)),
      {
        matchScore: 82,
        missingCritical: ["Docker"],
        missingPreferred: [],
        inferredIndustryGaps: [],
      },
    );
  });

  test(`${providerCase.provider} normalizes null and omitted profiles in generation prompts`, async () => {
    for (const profileValue of [null, undefined] as const) {
      const requests: RequestInit[] = [];
      const adapter = providerCase.createAdapter(
        () =>
          providerResponse(
            providerCase.provider,
            JSON.stringify({ type: "resume", content: "A tailored resume" }),
          ),
        undefined,
        requests,
      );
      const request = {
        type: "resume" as const,
        ...(profileValue === undefined ? {} : { profile: profileValue }),
        resumeText: "Candidate resume source material.",
        parsedJD,
        provider: providerCase.provider,
        apiKey: "private-provider-key",
      };

      assert.deepEqual(await adapter.generate(request), {
        type: "resume",
        content: "A tailored resume",
      });
      assert.equal(requests.length, 1);

      const parsedPrompt = generationPrompt(
        providerCase.provider,
        requests[0]!,
      );
      assert.equal(parsedPrompt.profile, null);
      assert.equal("apiKey" in parsedPrompt, false);
      assert.doesNotMatch(JSON.stringify(parsedPrompt), /private-provider-key/);
    }
  });

  test(`${providerCase.provider} normalizes brace-heavy plain prose for each generation type`, async () => {
    for (const type of ["resume", "coverLetter"] as const) {
      const draft =
        type === "resume"
          ? "Summary for {candidate_name}: Built {years_experience}+ years of {top_skill} experience across {company_name}."
          : "Dear {hiring_manager}, I am excited to bring my {top_skill} experience to {company_name} for the {role_title} role.";
      const adapter = providerCase.createAdapter(() =>
        providerResponse(providerCase.provider, ` \n${draft}\n `),
      );

      assert.deepEqual(
        await adapter.generate(
          generationRequest(providerCase.provider, type),
        ),
        { type, content: draft },
      );
    }
  });

  test(`${providerCase.provider} normalizes closed markdown fences as generated prose`, async () => {
    for (const type of ["resume", "coverLetter"] as const) {
      const draft =
        type === "resume"
          ? "# Tailored resume\n\n- Built platform tooling"
          : "# Cover letter\n\nDear hiring team,\n\nI am excited to apply.";
      const adapter = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          ` \n\`\`\`markdown\n${draft}\n\`\`\` \n`,
        ),
      );

      assert.deepEqual(
        await adapter.generate(
          generationRequest(providerCase.provider, type),
        ),
        { type, content: draft },
      );
    }
  });

  test(`${providerCase.provider} normalizes common structured generation shapes`, async () => {
    for (const type of ["resume", "coverLetter"] as const) {
      const draft =
        type === "resume"
          ? "Summary\n\nBuilt reliable platform tooling."
          : "Dear hiring team,\n\nI am excited to apply.";
      const shapes = [
        { content: draft },
        { text: draft },
        { output: draft },
        { response: draft },
        { draft },
        type === "resume" ? { resume: draft } : { cover_letter: draft },
      ];

      for (const shape of shapes) {
        const adapter = providerCase.createAdapter(() =>
          providerResponse(
            providerCase.provider,
            JSON.stringify(shape),
          ),
        );

        assert.deepEqual(
          await adapter.generate(
            generationRequest(providerCase.provider, type),
          ),
          { type, content: draft },
        );
      }
    }
  });

  test(`${providerCase.provider} sends direct cover-letter prompts for null and omitted profiles`, async () => {
    for (const profileValue of [null, undefined] as const) {
      const requests: RequestInit[] = [];
      const adapter = providerCase.createAdapter(
        () =>
          providerResponse(
            providerCase.provider,
            JSON.stringify({
              type: "coverLetter",
              content: "A tailored cover letter",
            }),
          ),
        undefined,
        requests,
      );
      const request = {
        type: "coverLetter" as const,
        ...(profileValue === undefined ? {} : { profile: profileValue }),
        resumeText: "Candidate resume source material.",
        parsedJD,
        options: { format: "markdown" as const },
        provider: providerCase.provider,
        apiKey: "private-provider-key",
      };

      assert.deepEqual(await adapter.generate(request), {
        type: "coverLetter",
        content: "A tailored cover letter",
      });
      assert.equal(requests.length, 1);
      assert.deepEqual(generationPrompt(providerCase.provider, requests[0]!), {
        task: "Write a tailored cover letter.",
        schema: { type: "coverLetter", content: "string" },
        profile: null,
        resumeText: "Candidate resume source material.",
        parsedJobDescription: parsedJD,
        options: { format: "markdown" },
      });
    }
  });

  test(`${providerCase.provider} rejects malformed output and refusal safely`, async () => {
    const malformed = providerCase.createAdapter(() =>
      providerResponse(providerCase.provider, "not-json private response"),
    );
    await assert.rejects(
      async () => {
        await malformed.parseJobDescription(
          parseRequest(providerCase.provider),
        );
      },
      (error: unknown) => {
        assert.equal((error as { code: string }).code, "malformed_response");
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private response/,
        );
        return true;
      },
    );

    const unclosedFence = providerCase.createAdapter(() =>
      providerResponse(
        providerCase.provider,
        ' \n ```json\n{"requiredKeywords":["private keyword"],"preferredKeywords":[],"industry":"private industry","seniorityLevel":"private level"}\nprivate-provider-response-marker',
      ),
    );
    await assert.rejects(
      async () => {
        await unclosedFence.parseJobDescription(
          parseRequest(providerCase.provider),
        );
      },
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "malformed_response",
          message: "The provider returned an invalid response.",
          provider: providerCase.provider,
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private keyword|private industry|private level|private-provider-response-marker/,
        );
        return true;
      },
    );

    const unclosedAtsFence = providerCase.createAdapter(() =>
      providerResponse(
        providerCase.provider,
        ' \n ```json\n{"matchScore":82,"missingCritical":["private ATS gap"],"missingPreferred":[],"inferredIndustryGaps":[]}\nprivate-ats-provider-response-marker',
      ),
    );
    await assert.rejects(
      async () => {
        await unclosedAtsFence.checkAts(atsRequest(providerCase.provider));
      },
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "malformed_response",
          message: "The provider returned an invalid response.",
          provider: providerCase.provider,
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private ATS gap|private generated content|private-ats-provider-response-marker/,
        );
        return true;
      },
    );

    const refusalTemplate = providerCase.refusal.clone();
    const refused = providerCase.createAdapter(() => refusalTemplate.clone());
    await assert.rejects(
      async () => {
        await refused.parseJobDescription(parseRequest(providerCase.provider));
      },
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "refused",
          message: "The provider refused the request.",
          provider: providerCase.provider,
          retryable: false,
        });
        return true;
      },
    );

    for (const type of ["resume", "coverLetter"] as const) {
      const plainGeneration = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          "Private generated prose that is still a usable draft.",
        ),
      );
      assert.deepEqual(
        await plainGeneration.generate(
          generationRequest(providerCase.provider, type),
        ),
        {
          type,
          content: "Private generated prose that is still a usable draft.",
        },
      );

      for (const shape of ["fenced", "surrounding", "whitespace"] as const) {
        const shapedGeneration = providerCase.createAdapter(() =>
          providerResponse(
            providerCase.provider,
            generationResponseContent(type, shape),
          ),
        );
        assert.deepEqual(
          await shapedGeneration.generate(
            generationRequest(providerCase.provider, type),
          ),
          {
            type,
            content:
              type === "resume"
                ? "A tailored resume"
                : "A tailored cover letter",
          },
        );
      }

      const validResponse = JSON.stringify({
        type,
        content:
          type === "resume" ? "A tailored resume" : "A tailored cover letter",
      });
      for (const response of [
        `Here is the requested draft:\n${validResponse}\n${validResponse}`,
        `Here is the requested draft:\n${validResponse}\n{not-valid-json}`,
      ]) {
        const ambiguousGeneration = providerCase.createAdapter(() =>
          providerResponse(providerCase.provider, response),
        );
        await assert.rejects(
          async () => {
            await ambiguousGeneration.generate(
              generationRequest(providerCase.provider, type),
            );
          },
          (error: unknown) => {
            assert.deepEqual(error, {
              code: "malformed_response",
              message: "The provider returned an invalid response.",
              provider: providerCase.provider,
              retryable: false,
            });
            assert.doesNotMatch(JSON.stringify(error), /private-provider-key/);
            return true;
          },
        );
      }

      const malformedGeneration = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          '{"type":"resume","content":"private incomplete"',
        ),
      );
      await assert.rejects(
        async () => {
          await malformedGeneration.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "malformed_response",
            message: "The provider returned an invalid response.",
            provider: providerCase.provider,
            retryable: false,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private response|private generated text/,
          );
          return true;
        },
      );

      const brokenWrapperGeneration = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          ' \n ```JSON\n{"type":"resume","content":"private incomplete"\n``` \n ',
        ),
      );
      await assert.rejects(
        async () => {
          await brokenWrapperGeneration.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "malformed_response",
            message: "The provider returned an invalid response.",
            provider: providerCase.provider,
            retryable: false,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private incomplete/,
          );
          return true;
        },
      );

      const unclosedFenceGeneration = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          ' \n ```json\n{"type":"resume","content":"private unclosed fence"}\nprivate-provider-response-marker',
        ),
      );
      await assert.rejects(
        async () => {
          await unclosedFenceGeneration.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "malformed_response",
            message: "The provider returned an invalid response.",
            provider: providerCase.provider,
            retryable: false,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private unclosed fence|private-provider-response-marker/,
          );
          return true;
        },
      );

      const refusedGeneration = providerCase.createAdapter(() =>
        refusalTemplate.clone(),
      );
      await assert.rejects(
        async () => {
          await refusedGeneration.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "refused",
            message: "The provider refused the request.",
            provider: providerCase.provider,
            retryable: false,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private refusal/,
          );
          return true;
        },
      );
    }
  });

  test(`${providerCase.provider} maps auth, timeout, rate-limit, and upstream failures`, async () => {
    for (const [status, code, retryable] of [
      [401, "configuration_error", false],
      [429, "rate_limited", true],
      [500, "upstream_error", true],
    ] as const) {
      const adapter = providerCase.createAdapter(() =>
        providerResponse(providerCase.provider, "private", status),
      );
      await assert.rejects(
        async () => {
          await adapter.parseJobDescription(
            parseRequest(providerCase.provider),
          );
        },
        (error: unknown) => {
          assert.equal((error as { code: string }).code, code);
          assert.equal((error as { retryable: boolean }).retryable, retryable);
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private/,
          );
          return true;
        },
      );
    }

    const timeoutAdapter = providerCase.createAdapter(
      () =>
        new Promise<Response>((_resolve, reject) => {
          const error = new Error("private timeout detail");
          error.name = "AbortError";
          setTimeout(() => reject(error), 10);
        }),
      1,
    );
    await assert.rejects(
      async () => {
        await timeoutAdapter.parseJobDescription(
          parseRequest(providerCase.provider),
        );
      },
      (error: unknown) => {
        assert.equal((error as { code: string }).code, "timeout");
        assert.doesNotMatch(
          JSON.stringify(error),
          /private timeout|private-provider-key/,
        );
        return true;
      },
    );

    for (const type of ["resume", "coverLetter"] as const) {
      const authentication = providerCase.createAdapter(() =>
        providerResponse(
          providerCase.provider,
          "private authentication response with private generated text",
          401,
        ),
      );
      await assert.rejects(
        async () => {
          await authentication.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "configuration_error",
            message: "Provider configuration is invalid.",
            provider: providerCase.provider,
            retryable: false,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private authentication response|private generated text|private_upstream_detail/,
          );
          return true;
        },
      );
    }
  });

  test(`${providerCase.provider} keeps every generated format private across retryable failures`, async () => {
    for (const type of ["resume", "coverLetter"] as const) {
      for (const [status, code, message] of [
        [429, "rate_limited", "The provider is rate limited."],
        [500, "upstream_error", "The provider request failed."],
      ] as const) {
        const adapter = providerCase.createAdapter(() =>
          providerResponse(
            providerCase.provider,
            "private response body with private generated text",
            status,
          ),
        );
        await assert.rejects(
          async () => {
            await adapter.generate(
              generationRequest(providerCase.provider, type),
            );
          },
          (error: unknown) => {
            assert.deepEqual(error, {
              code,
              message,
              provider: providerCase.provider,
              retryable: true,
            });
            assert.doesNotMatch(
              JSON.stringify(error),
              /private-provider-key|private response body|private generated text|private_upstream_detail/,
            );
            return true;
          },
        );
      }

      const timeoutAdapter = providerCase.createAdapter(
        () =>
          new Promise<Response>((_resolve, reject) => {
            const error = new Error("private timeout detail");
            error.name = "AbortError";
            setTimeout(() => reject(error), 10);
          }),
        1,
      );
      await assert.rejects(
        async () => {
          await timeoutAdapter.generate(
            generationRequest(providerCase.provider, type),
          );
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "timeout",
            message: "The provider request timed out.",
            provider: providerCase.provider,
            retryable: true,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private timeout detail/,
          );
          return true;
        },
      );
    }
  });

  test(`${providerCase.provider} bounds cover-letter retries and preserves recovery`, async () => {
    const maxRetries = 2;

    for (const [status, code, message] of [
      [429, "rate_limited", "The provider is rate limited."],
      [503, "upstream_error", "The provider request failed."],
    ] as const) {
      const requests: RequestInit[] = [];
      const delays: number[] = [];
      const adapter = providerCase.createAdapter(
        () =>
          providerResponse(
            providerCase.provider,
            "private transient failure",
            status,
          ),
        undefined,
        requests,
        async (milliseconds) => {
          delays.push(milliseconds);
        },
        maxRetries,
      );

      await assert.rejects(
        async () => {
          await adapter.generate(coverLetterRequest(providerCase.provider));
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code,
            message,
            provider: providerCase.provider,
            retryable: true,
          });
          return true;
        },
      );
      assert.equal(requests.length, maxRetries + 1);
      assert.deepEqual(delays, [100, 200]);
    }

    const timeoutRequests: RequestInit[] = [];
    const timeoutDelays: number[] = [];
    const timeoutAdapter = providerCase.createAdapter(
      (init) =>
        new Promise<Response>((_resolve, reject) => {
          const error = new Error("private timeout detail");
          error.name = "AbortError";
          init?.signal?.addEventListener("abort", () => reject(error), {
            once: true,
          });
        }),
      1,
      timeoutRequests,
      async (milliseconds) => {
        timeoutDelays.push(milliseconds);
      },
      maxRetries,
    );

    await assert.rejects(
      async () => {
        await timeoutAdapter.generate(
          coverLetterRequest(providerCase.provider),
        );
      },
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "timeout",
          message: "The provider request timed out.",
          provider: providerCase.provider,
          retryable: true,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private timeout detail/,
        );
        return true;
      },
    );
    assert.equal(timeoutRequests.length, maxRetries + 1);
    assert.deepEqual(timeoutDelays, [100, 200]);

    let attempts = 0;
    const recoveryDelays: number[] = [];
    const recovered = providerCase.createAdapter(
      () => {
        attempts += 1;
        return attempts === 1
          ? providerResponse(
              providerCase.provider,
              "private upstream outage",
              503,
            )
          : providerResponse(
              providerCase.provider,
              JSON.stringify({
                type: "coverLetter",
                content: "Recovered cover letter",
              }),
            );
      },
      undefined,
      [],
      async (milliseconds) => {
        recoveryDelays.push(milliseconds);
      },
      maxRetries,
    );

    assert.deepEqual(
      await recovered.generate(coverLetterRequest(providerCase.provider)),
      { type: "coverLetter", content: "Recovered cover letter" },
    );
    assert.equal(attempts, 2);
    assert.deepEqual(recoveryDelays, [100]);
  });

  test(`${providerCase.provider} bounds parse and ATS timeout retries`, async () => {
    const maxRetries = 2;

    for (const operation of ["parse", "ats"] as const) {
      const timeoutRequests: RequestInit[] = [];
      const timeoutDelays: number[] = [];
      const timeoutAdapter = providerCase.createAdapter(
        (init) =>
          new Promise<Response>((_resolve, reject) => {
            const error = new Error("private timeout details");
            error.name = "AbortError";
            init?.signal?.addEventListener("abort", () => reject(error), {
              once: true,
            });
          }),
        1,
        timeoutRequests,
        async (milliseconds) => {
          timeoutDelays.push(milliseconds);
        },
        maxRetries,
      );

      await assert.rejects(
        async () => {
          if (operation === "parse") {
            await timeoutAdapter.parseJobDescription(
              parseRequest(providerCase.provider),
            );
          } else {
            await timeoutAdapter.checkAts(atsRequest(providerCase.provider));
          }
        },
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "timeout",
            message: "The provider request timed out.",
            provider: providerCase.provider,
            retryable: true,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private timeout details/,
          );
          return true;
        },
      );
      assert.equal(timeoutRequests.length, maxRetries + 1);
      assert.deepEqual(timeoutDelays, [100, 200]);
    }
  });
}

test("maps each provider operation to its documented transport envelope", async () => {
  const captured: Array<{ url: string; init: RequestInit }> = [];
  const capture =
    (body: unknown) =>
    async (...args: Parameters<typeof fetch>): Promise<Response> => {
      const [input, init] = args;
      captured.push({ url: String(input), init: init ?? {} });
      return jsonResponse(body);
    };

  await new AnthropicTransport({
    baseUrl: "https://anthropic.example/v1",
    model: "claude-test",
    maxRetries: 0,
    fetch: capture({
      content: [{ type: "text", text: "{}" }],
      stop_reason: "end_turn",
    }),
  }).complete({
    apiKey: "anthropic-key",
    system: "system instruction",
    messages: [{ role: "user", content: "prompt" }],
  });
  assert.equal(captured[0]?.url, "https://anthropic.example/v1/messages");
  assert.equal(
    new Headers(captured[0]?.init.headers).get("anthropic-version"),
    "2023-06-01",
  );
  assert.equal(
    new Headers(captured[0]?.init.headers).get("x-api-key"),
    "anthropic-key",
  );
  assert.equal(JSON.parse(String(captured[0]?.init.body)).max_tokens, 4096);

  await new GeminiTransport({
    baseUrl: "https://gemini.example/v1beta",
    model: "gemini-test",
    maxRetries: 0,
    fetch: capture({
      candidates: [
        { content: { parts: [{ text: "{}" }] }, finishReason: "STOP" },
      ],
    }),
  }).complete({ apiKey: "gemini-key", prompt: "prompt" });
  assert.equal(
    captured[1]?.url,
    "https://gemini.example/v1beta/models/gemini-test:generateContent?key=gemini-key",
  );
  assert.deepEqual(JSON.parse(String(captured[1]?.init.body)), {
    contents: [{ role: "user", parts: [{ text: "prompt" }] }],
    generationConfig: { responseMimeType: "application/json" },
  });

  await new MistralTransport({
    baseUrl: "https://mistral.example/v1",
    model: "mistral-test",
    maxRetries: 0,
    fetch: capture({ choices: [{ message: { content: "{}" } }] }),
  }).complete({
    apiKey: "mistral-key",
    messages: [{ role: "user", content: "prompt" }],
  });
  assert.equal(captured[2]?.url, "https://mistral.example/v1/chat/completions");
  assert.equal(
    new Headers(captured[2]?.init.headers).get("authorization"),
    "Bearer mistral-key",
  );
  assert.deepEqual(JSON.parse(String(captured[2]?.init.body)), {
    model: "mistral-test",
    messages: [{ role: "user", content: "prompt" }],
    response_format: { type: "json_object" },
  });

  await new OpenCodeGoTransport({
    model: "opencode-test",
    maxRetries: 0,
    fetch: capture({ choices: [{ message: { content: "{}" } }] }),
  }).complete({
    apiKey: "opencode-key",
    messages: [{ role: "user", content: "prompt" }],
  });
  assert.equal(
    captured[3]?.url,
    "https://opencode.ai/zen/go/v1/chat/completions",
  );
  assert.deepEqual(JSON.parse(String(captured[3]?.init.body)), {
    model: "opencode-test",
    messages: [{ role: "user", content: "prompt" }],
    response_format: { type: "json_object" },
  });
});
