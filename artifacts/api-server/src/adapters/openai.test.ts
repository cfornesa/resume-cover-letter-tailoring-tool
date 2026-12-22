import assert from "node:assert/strict";
import test from "node:test";
import {
  OpenAIAdapter,
  OpenAITransport,
  type OpenAICompletionRequest,
} from "./openai";
import { MAX_PROVIDER_RETRIES } from "./provider-common";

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

function completion(content: string, status = 200): Response {
  return new Response(
    JSON.stringify(
      status >= 200 && status < 300
        ? { choices: [{ message: { role: "assistant", content } }] }
        : {
            error: { message: "private upstream details", code: "bad_request" },
          },
    ),
    { status, headers: { "content-type": "application/json" } },
  );
}

function fakeFetch(
  response: Response | ((init?: RequestInit) => Response | Promise<Response>),
  requests: RequestInit[] = [],
): typeof fetch {
  return async (_input, init) => {
    requests.push(init ?? {});
    return typeof response === "function" ? response(init) : response;
  };
}

function transportFor(
  response: Response | ((init?: RequestInit) => Response | Promise<Response>),
  requests: RequestInit[] = [],
  options: Partial<ConstructorParameters<typeof OpenAITransport>[0]> = {},
): OpenAITransport {
  return new OpenAITransport({
    baseUrl: "https://configured.example/v1",
    model: "configured-model",
    maxRetries: 0,
    fetch: fakeFetch(response, requests),
    sleep: async () => {},
    ...options,
  });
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

test("constructs an OpenAI-compatible request from configured settings", async () => {
  const requests: RequestInit[] = [];
  const transport = transportFor(completion('{"ok":true}'), requests);

  await transport.complete({
    apiKey: "secret-key-that-must-not-be-in-errors",
    organization: "org-team",
    messages: [{ role: "user", content: "private prompt" }],
  });

  assert.equal(requests.length, 1);
  assert.equal(
    requests[0]?.headers &&
      new Headers(requests[0].headers).get("authorization"),
    "Bearer secret-key-that-must-not-be-in-errors",
  );
  assert.equal(
    new Headers(requests[0]?.headers).get("OpenAI-Organization"),
    "org-team",
  );
  assert.deepEqual(JSON.parse(String(requests[0]?.body)), {
    model: "configured-model",
    messages: [{ role: "user", content: "private prompt" }],
    response_format: { type: "json_object" },
  });
});

test("normalizes parse, generation, and ATS operations", async () => {
  const requests: RequestInit[] = [];
  const responses = [
    '{"requiredKeywords":["TypeScript"],"preferredKeywords":["React"],"industry":"Technology","seniorityLevel":"Senior"}',
    '{"type":"resume","content":"A tailored resume"}',
    '{"matchScore":82,"missingCritical":["Docker"],"missingPreferred":[],"inferredIndustryGaps":[]}',
  ];
  const transport = new OpenAITransport({
    maxRetries: 0,
    fetch: fakeFetch(() => completion(responses.shift() ?? "{}"), requests),
    sleep: async () => {},
  });
  const adapter = new OpenAIAdapter({ transport });

  assert.deepEqual(
    await adapter.parseJobDescription({
      jdText: "Build reliable systems.",
      provider: "openai",
      apiKey: "secret",
    }),
    parsedJD,
  );
  const parseBody = JSON.parse(String(requests[0]?.body)) as {
    messages: Array<{ content: string }>;
  };
  assert.deepEqual(
    JSON.parse(parseBody.messages[1]?.content ?? "{}"),
    {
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
    },
  );
  assert.deepEqual(
    await adapter.generate({
      type: "resume",
      profile,
      resumeText: "Candidate resume source material.",
      parsedJD,
      provider: "openai",
      apiKey: "secret",
    }),
    { type: "resume", content: "A tailored resume" },
  );
  const generationBody = JSON.parse(String(requests[1]?.body)) as {
    messages: Array<{ content: string }>;
  };
  assert.deepEqual(
    JSON.parse(generationBody.messages[1]?.content ?? "{}").profile,
    profile,
  );
  assert.deepEqual(
    await adapter.checkAts({
      generatedContent: "A tailored resume",
      parsedJD,
      provider: "openai",
      apiKey: "secret",
    }),
    {
      matchScore: 82,
      missingCritical: ["Docker"],
      missingPreferred: [],
      inferredIndustryGaps: [],
    },
  );
});

test("OpenAI retries a guard rejection once with reason feedback", async () => {
  const requests: RequestInit[] = [];
  const responses = [
    completion('{"type":"resume","content":"Candidate"}'),
    completion(
      '{"type":"resume","content":"Candidate\\nEmail: candidate@example.com"}',
    ),
  ];
  const adapter = new OpenAIAdapter({
    transport: transportFor(() => responses.shift()!, requests),
  });

  assert.deepEqual(
    await adapter.generate({
      type: "resume",
      resumeText: "Candidate\nEmail: candidate@example.com",
      parsedJD,
      provider: "openai",
      apiKey: "private-provider-key",
    }),
    {
      type: "resume",
      content: "Candidate\nEmail: candidate@example.com",
    },
  );
  assert.equal(requests.length, 2);
  const retryBody = JSON.parse(String(requests[1]?.body)) as {
    messages: Array<{ content: string }>;
  };
  assert.match(
    retryBody.messages[0]?.content ?? "",
    /previous resume was rejected because it omitted the source email/,
  );
  assert.match(
    retryBody.messages[1]?.content ?? "",
    /candidate@example\.com/,
  );
});

test("normalizes null and omitted profiles in generation prompts", async () => {
  for (const profileValue of [null, undefined] as const) {
    const requests: RequestInit[] = [];
    const transport = new OpenAITransport({
      maxRetries: 0,
      fetch: fakeFetch(
        completion('{"type":"resume","content":"A tailored resume"}'),
        requests,
      ),
      sleep: async () => {},
    });
    const adapter = new OpenAIAdapter({ transport });
    const request = {
      type: "resume" as const,
      ...(profileValue === undefined ? {} : { profile: profileValue }),
      resumeText: "Candidate resume source material.",
      parsedJD,
      provider: "openai" as const,
      apiKey: "private-provider-key",
    };

    assert.deepEqual(await adapter.generate(request), {
      type: "resume",
      content: "A tailored resume",
    });
    const body = JSON.parse(String(requests[0]?.body)) as {
      messages: Array<{ content: string }>;
    };
    const prompt = JSON.parse(body.messages[1]?.content ?? "{}") as {
      profile?: unknown;
      apiKey?: unknown;
    };
    assert.equal(prompt.profile, null);
    assert.equal("apiKey" in prompt, false);
    assert.doesNotMatch(JSON.stringify(prompt), /private-provider-key/);
  }
});

test("sends direct cover-letter prompts for null and omitted profiles", async () => {
  for (const profileValue of [null, undefined] as const) {
    const requests: RequestInit[] = [];
    const transport = new OpenAITransport({
      maxRetries: 0,
      fetch: fakeFetch(
        completion(
          '{"type":"coverLetter","content":"A tailored cover letter"}',
        ),
        requests,
      ),
      sleep: async () => {},
    });
    const adapter = new OpenAIAdapter({ transport });
    const request = {
      type: "coverLetter" as const,
      ...(profileValue === undefined ? {} : { profile: profileValue }),
      resumeText: "Candidate resume source material.",
      parsedJD,
      options: { format: "markdown" as const },
      provider: "openai" as const,
      apiKey: "private-provider-key",
    };

    assert.deepEqual(await adapter.generate(request), {
      type: "coverLetter",
      content: "A tailored cover letter",
    });
    assert.equal(requests.length, 1);
    const body = JSON.parse(String(requests[0]?.body)) as {
      messages: Array<{ content: string }>;
    };
    assert.deepEqual(JSON.parse(body.messages[1]?.content ?? "{}"), {
      task: "Write a tailored cover letter.",
      schema: { type: "coverLetter", content: "string" },
      profile: null,
      resumeText: "Candidate resume source material.",
      parsedJobDescription: parsedJD,
      options: { format: "markdown" },
    });
  }
});

test("keeps direct generated-format failures safe and actionable", async () => {
  const requests = {
    resume: {
      type: "resume" as const,
      profile,
      resumeText: "Candidate resume source material.",
      parsedJD,
      provider: "openai" as const,
      apiKey: "private-provider-key",
    },
    coverLetter: {
      type: "coverLetter" as const,
      profile,
      resumeText: "Candidate resume source material.",
      parsedJD,
      options: { format: "markdown" as const },
      provider: "openai" as const,
      apiKey: "private-provider-key",
    },
  };

  for (const type of ["resume", "coverLetter"] as const) {
    const plainText = new OpenAIAdapter({
      transport: transportFor(
        completion("Private generated prose that is still a usable draft."),
      ),
    });
    assert.deepEqual(await plainText.generate(requests[type]), {
      type,
      content: "Private generated prose that is still a usable draft.",
    });

    const malformed = new OpenAIAdapter({
      transport: transportFor(
        completion('{"type":"resume","content":"private incomplete"'),
      ),
    });
    await assert.rejects(
      malformed.generate(requests[type]),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "malformed_response",
          message: "The provider returned an invalid response.",
          provider: "openai",
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private response|private generated text/,
        );
        return true;
      },
    );

    const brokenWrapper = new OpenAIAdapter({
      transport: transportFor(
        completion(
          ' \n ```JSON\n{"type":"resume","content":"private incomplete"\n``` \n ',
        ),
      ),
    });
    await assert.rejects(
      brokenWrapper.generate(requests[type]),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "malformed_response",
          message: "The provider returned an invalid response.",
          provider: "openai",
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private incomplete/,
        );
        return true;
      },
    );

    const unclosedFence = new OpenAIAdapter({
      transport: transportFor(
        completion(
          ' \n ```json\n{"type":"resume","content":"private unclosed fence"}\nprivate-provider-response-marker',
        ),
      ),
    });
    await assert.rejects(
      unclosedFence.generate(requests[type]),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "malformed_response",
          message: "The provider returned an invalid response.",
          provider: "openai",
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private unclosed fence|private-provider-response-marker/,
        );
        return true;
      },
    );

    const refused = new OpenAIAdapter({
      transport: transportFor(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  refusal: "private refusal details",
                  content: null,
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    });
    await assert.rejects(refused.generate(requests[type]), (error: unknown) => {
      assert.deepEqual(error, {
        code: "refused",
        message: "The provider refused the request.",
        provider: "openai",
        retryable: false,
      });
      assert.doesNotMatch(
        JSON.stringify(error),
        /private-provider-key|private refusal details/,
      );
      return true;
    });

    const authentication = new OpenAIAdapter({
      transport: transportFor(
        completion(
          "private authentication response private generated text",
          401,
        ),
      ),
    });
    await assert.rejects(
      authentication.generate(requests[type]),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "configuration_error",
          message: "Provider configuration is invalid.",
          provider: "openai",
          retryable: false,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private authentication response|private generated text|private upstream details/,
        );
        return true;
      },
    );
  }
});

test("normalizes fenced and surrounding generated responses for each type", async () => {
  for (const type of ["resume", "coverLetter"] as const) {
    for (const shape of ["fenced", "surrounding", "whitespace"] as const) {
      const adapter = new OpenAIAdapter({
        transport: transportFor(
          completion(generationResponseContent(type, shape)),
        ),
      });

      assert.deepEqual(
        await adapter.generate({
          type,
          profile,
          resumeText: "Candidate resume source material.",
          parsedJD,
          ...(type === "coverLetter"
            ? { options: { format: "markdown" as const } }
            : {}),
          provider: "openai",
          apiKey: "private-provider-key",
        }),
        {
          type,
          content:
            type === "resume"
              ? "A tailored resume"
              : "A tailored cover letter",
        },
      );
    }
  }
});

test("normalizes brace-heavy plain prose for each generation type", async () => {
  for (const type of ["resume", "coverLetter"] as const) {
    const draft =
      type === "resume"
        ? "Summary for {candidate_name}: Built {years_experience}+ years of {top_skill} experience across {company_name}."
        : "Dear {hiring_manager}, I am excited to bring my {top_skill} experience to {company_name} for the {role_title} role.";
    const adapter = new OpenAIAdapter({
      transport: transportFor(completion(` \n${draft}\n `)),
    });

    assert.deepEqual(
      await adapter.generate({
        type,
        profile,
        resumeText: "Candidate resume source material.",
        parsedJD,
        ...(type === "coverLetter"
          ? { options: { format: "markdown" as const } }
          : {}),
        provider: "openai",
        apiKey: "private-provider-key",
      }),
      { type, content: draft },
    );
  }
});

test("normalizes closed markdown fences as generated prose", async () => {
  for (const type of ["resume", "coverLetter"] as const) {
    const draft =
      type === "resume"
        ? "# Tailored resume\n\n- Built platform tooling"
        : "# Cover letter\n\nDear hiring team,\n\nI am excited to apply.";
    const adapter = new OpenAIAdapter({
      transport: transportFor(
        completion(` \n\`\`\`markdown\n${draft}\n\`\`\` \n`),
      ),
    });

    assert.deepEqual(
      await adapter.generate({
        type,
        profile,
        resumeText: "Candidate resume source material.",
        parsedJD,
        ...(type === "coverLetter"
          ? { options: { format: "markdown" as const } }
          : {}),
        provider: "openai",
        apiKey: "private-provider-key",
      }),
      { type, content: draft },
    );
  }
});

test("normalizes usable text from common structured generation shapes", async () => {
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
      { content: [draft, "Additional evidence."] },
    ];

    for (const shape of shapes) {
      const adapter = new OpenAIAdapter({
        transport: transportFor(completion(JSON.stringify(shape))),
      });
      const expectedContent =
        "content" in shape && Array.isArray(shape.content)
          ? shape.content.join("\n\n")
          : draft;

      assert.deepEqual(
        await adapter.generate({
          type,
          profile,
          resumeText: "Candidate resume source material.",
          parsedJD,
          ...(type === "coverLetter"
            ? { options: { format: "markdown" as const } }
            : {}),
          provider: "openai",
          apiKey: "private-provider-key",
        }),
        { type, content: expectedContent },
      );
    }
  }
});

test("rejects ambiguous generated objects for each type", async () => {
  for (const type of ["resume", "coverLetter"] as const) {
    const validResponse = JSON.stringify({
      type,
      content: type === "resume" ? "A tailored resume" : "A tailored cover letter",
    });
    const ambiguousResponses = [
      `Here is the requested draft:\n${validResponse}\n${validResponse}`,
      `Here is the requested draft:\n${validResponse}\n{not-valid-json}`,
    ];

    for (const response of ambiguousResponses) {
      const adapter = new OpenAIAdapter({
        transport: transportFor(completion(response)),
      });

      await assert.rejects(
        adapter.generate({
          type,
          profile,
          resumeText: "Candidate resume source material.",
          parsedJD,
          ...(type === "coverLetter"
            ? { options: { format: "markdown" as const } }
            : {}),
          provider: "openai",
          apiKey: "private-provider-key",
        }),
        (error: unknown) => {
          assert.deepEqual(error, {
            code: "malformed_response",
            message: "The provider returned an invalid response.",
            provider: "openai",
            retryable: false,
          });
          assert.doesNotMatch(JSON.stringify(error), /private-provider-key/);
          return true;
        },
      );
    }
  }
});

test("maps retryable direct generated-format failures safely", async () => {
  const requests = {
    resume: {
      type: "resume" as const,
      profile,
      resumeText: "Candidate resume source material.",
      parsedJD,
      provider: "openai" as const,
      apiKey: "private-provider-key",
    },
    coverLetter: {
      type: "coverLetter" as const,
      profile,
      resumeText: "Candidate resume source material.",
      parsedJD,
      options: { format: "markdown" as const },
      provider: "openai" as const,
      apiKey: "private-provider-key",
    },
  };

  for (const type of ["resume", "coverLetter"] as const) {
    for (const [status, code, message] of [
      [429, "rate_limited", "The provider is rate limited."],
      [500, "upstream_error", "The provider request failed."],
    ] as const) {
      const adapter = new OpenAIAdapter({
        transport: transportFor(
          completion(
            "private response body with private generated text",
            status,
          ),
        ),
      });
      await assert.rejects(
        adapter.generate(requests[type]),
        (error: unknown) => {
          assert.deepEqual(error, {
            code,
            message,
            provider: "openai",
            retryable: true,
          });
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-provider-key|private response body|private generated text|private upstream details/,
          );
          return true;
        },
      );
    }

    const timeoutAdapter = new OpenAIAdapter({
      transport: new OpenAITransport({
        timeoutMs: 1,
        maxRetries: 0,
        fetch: async (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const error = new Error("private timeout details");
              error.name = "AbortError";
              reject(error);
            });
          }),
        sleep: async () => {},
      }),
    });
    await assert.rejects(
      timeoutAdapter.generate(requests[type]),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "timeout",
          message: "The provider request timed out.",
          provider: "openai",
          retryable: true,
        });
        assert.doesNotMatch(
          JSON.stringify(error),
          /private-provider-key|private timeout details/,
        );
        return true;
      },
    );
  }
});

test("rejects malformed structured output without exposing response text", async () => {
  const secret = "private-provider-response";
  const transport = transportFor(completion(`not-json ${secret}`));
  const adapter = new OpenAIAdapter({ transport });

  await assert.rejects(
    adapter.parseJobDescription({
      jdText: "private prompt",
      provider: "openai",
      apiKey: "private-key",
    }),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "malformed_response",
        message: "The provider returned an invalid response.",
        provider: "openai",
        retryable: false,
      });
      assert.doesNotMatch(
        JSON.stringify(error),
        /private-key|private-provider-response/,
      );
      return true;
    },
  );

  const unclosedFence = new OpenAIAdapter({
    transport: transportFor(
      completion(
        ' \n ```json\n{"requiredKeywords":["private keyword"],"preferredKeywords":[],"industry":"private industry","seniorityLevel":"private level"}\nprivate-provider-response-marker',
      ),
    ),
  });
  await assert.rejects(
    unclosedFence.parseJobDescription({
      jdText: "private prompt",
      provider: "openai",
      apiKey: "private-key",
    }),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "malformed_response",
        message: "The provider returned an invalid response.",
        provider: "openai",
        retryable: false,
      });
      assert.doesNotMatch(
        JSON.stringify(error),
        /private-key|private keyword|private industry|private level|private-provider-response-marker/,
      );
      return true;
    },
  );

  const unclosedAtsFence = new OpenAIAdapter({
    transport: transportFor(
      completion(
        ' \n ```json\n{"matchScore":82,"missingCritical":["private ATS gap"],"missingPreferred":[],"inferredIndustryGaps":[]}\nprivate-ats-provider-response-marker',
      ),
    ),
  });
  await assert.rejects(
    unclosedAtsFence.checkAts({
      generatedContent: "private generated content",
      parsedJD,
      provider: "openai",
      apiKey: "private-key",
    }),
    (error: unknown) => {
      assert.deepEqual(error, {
        code: "malformed_response",
        message: "The provider returned an invalid response.",
        provider: "openai",
        retryable: false,
      });
      assert.doesNotMatch(
        JSON.stringify(error),
        /private-key|private ATS gap|private generated content|private-ats-provider-response-marker/,
      );
      return true;
    },
  );
});

test("maps authentication, refusal, rate-limit, upstream, and timeout failures", async () => {
  for (const [status, code, retryable] of [
    [401, "configuration_error", false],
    [429, "rate_limited", true],
    [500, "upstream_error", true],
  ] as const) {
    const transport = transportFor(completion("private", status));
    await assert.rejects(
      transport.complete({ apiKey: "private-key", messages: [] }),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, code);
        assert.equal((error as { retryable: boolean }).retryable, retryable);
        assert.doesNotMatch(JSON.stringify(error), /private-key|private/);
        return true;
      },
    );
  }

  const refusal = new Response(
    JSON.stringify({
      choices: [
        { message: { refusal: "private refusal details", content: null } },
      ],
    }),
    { status: 200 },
  );
  await assert.rejects(
    transportFor(refusal).complete({ apiKey: "private-key", messages: [] }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, "refused");
      assert.doesNotMatch(JSON.stringify(error), /private-key|private refusal/);
      return true;
    },
  );

  const timeoutTransport = new OpenAITransport({
    timeoutMs: 1,
    maxRetries: 0,
    fetch: async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("private timeout details");
          error.name = "AbortError";
          reject(error);
        });
      }),
    sleep: async () => {},
  });
  await assert.rejects(
    timeoutTransport.complete({ apiKey: "private-key", messages: [] }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, "timeout");
      assert.doesNotMatch(JSON.stringify(error), /private-key|private timeout/);
      return true;
    },
  );
});

test("retries transient failures with bounded backoff", async () => {
  let attempts = 0;
  const delays: number[] = [];
  const transport = new OpenAITransport({
    maxRetries: 2,
    fetch: async () => {
      attempts += 1;
      return attempts < 3
        ? completion("private", 503)
        : completion('{"ok":true}');
    },
    sleep: async (milliseconds) => {
      delays.push(milliseconds);
    },
  });

  assert.equal(
    await transport.complete({ apiKey: "private-key", messages: [] }),
    '{"ok":true}',
  );
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [100, 200]);
});

test("honors OPENAI_MAX_RETRIES environment settings within its safe bounds", async () => {
  const previousValue = process.env.OPENAI_MAX_RETRIES;
  const settings = [
    ["0", 1],
    ["5", 6],
    ["6", 6],
    ["invalid", 3],
    ["2.9", 3],
  ] as const;

  try {
    for (const [rawValue, expectedRequests] of settings) {
      process.env.OPENAI_MAX_RETRIES = rawValue;
      const requests: RequestInit[] = [];
      const delays: number[] = [];
      const transport = new OpenAITransport({
        fetch: fakeFetch(
          () => completion("private transient failure", 503),
          requests,
        ),
        sleep: async (milliseconds) => {
          delays.push(milliseconds);
        },
      });

      await assert.rejects(
        transport.complete({ apiKey: "private-key", messages: [] }),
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
  } finally {
    if (previousValue === undefined) {
      delete process.env.OPENAI_MAX_RETRIES;
    } else {
      process.env.OPENAI_MAX_RETRIES = previousValue;
    }
  }
});

test("bounds thrown connection failures through the OpenAI adapter", async () => {
  const request = {
    type: "resume" as const,
    profile,
    resumeText: "Candidate resume source material.",
    parsedJD,
    provider: "openai" as const,
    apiKey: "private-provider-key",
  };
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
    const adapter = new OpenAIAdapter({
      transport: transportFor(
        () => {
          throw new Error("private connection failure");
        },
        requests,
        {
          maxRetries,
          sleep: async (milliseconds) => {
            delays.push(milliseconds);
          },
        },
      ),
    });

    await assert.rejects(
      adapter.generate(request),
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "upstream_error",
          message: "The provider request failed.",
          provider: "openai",
          retryable: true,
        });
        assert.doesNotMatch(JSON.stringify(error), /private connection failure/);
        return true;
      },
    );
    assert.equal(requests.length, expectedRequests);
    assert.deepEqual(delays, expectedDelays);
  }
});

test("bounds cover-letter retries and preserves recovery", async () => {
  const request = {
    type: "coverLetter" as const,
    profile,
    resumeText: "Candidate resume source material.",
    parsedJD,
    options: { format: "markdown" as const },
    provider: "openai" as const,
    apiKey: "private-provider-key",
  };
  const maxRetries = 2;

  for (const [status, code, message] of [
    [429, "rate_limited", "The provider is rate limited."],
    [503, "upstream_error", "The provider request failed."],
  ] as const) {
    let attempts = 0;
    const requests: RequestInit[] = [];
    const delays: number[] = [];
    const adapter = new OpenAIAdapter({
      transport: transportFor(
        () => {
          attempts += 1;
          return completion("private transient failure", status);
        },
        requests,
        {
          maxRetries,
          sleep: async (milliseconds) => {
            delays.push(milliseconds);
          },
        },
      ),
    });

    await assert.rejects(adapter.generate(request), (error: unknown) => {
      assert.deepEqual(error, {
        code,
        message,
        provider: "openai",
        retryable: true,
      });
      return true;
    });
    assert.equal(attempts, maxRetries + 1);
    assert.equal(requests.length, maxRetries + 1);
    assert.deepEqual(delays, [100, 200]);
  }

  let timeoutAttempts = 0;
  const timeoutDelays: number[] = [];
  const timeoutRequests: RequestInit[] = [];
  const timeoutAdapter = new OpenAIAdapter({
    transport: transportFor(
      (init) =>
        new Promise<Response>((_resolve, reject) => {
          timeoutAttempts += 1;
          const error = new Error("private timeout details");
          error.name = "AbortError";
          init?.signal?.addEventListener("abort", () => reject(error), {
            once: true,
          });
        }),
      timeoutRequests,
      {
        timeoutMs: 1,
        maxRetries,
        sleep: async (milliseconds) => {
          timeoutDelays.push(milliseconds);
        },
      },
    ),
  });

  await assert.rejects(timeoutAdapter.generate(request), (error: unknown) => {
    assert.deepEqual(error, {
      code: "timeout",
      message: "The provider request timed out.",
      provider: "openai",
      retryable: true,
    });
    assert.doesNotMatch(
      JSON.stringify(error),
      /private-provider-key|private timeout details/,
    );
    return true;
  });
  assert.equal(timeoutAttempts, maxRetries + 1);
  assert.equal(timeoutRequests.length, maxRetries + 1);
  assert.deepEqual(timeoutDelays, [100, 200]);

  let attempts = 0;
  const recoveryDelays: number[] = [];
  const recovered = new OpenAIAdapter({
    transport: transportFor(
      () => {
        attempts += 1;
        return attempts === 1
          ? completion("private upstream outage", 503)
          : completion(
              '{"type":"coverLetter","content":"Recovered cover letter"}',
            );
      },
      [],
      {
        maxRetries,
        sleep: async (milliseconds) => {
          recoveryDelays.push(milliseconds);
        },
      },
    ),
  });

  assert.deepEqual(await recovered.generate(request), {
    type: "coverLetter",
    content: "Recovered cover letter",
  });
  assert.equal(attempts, 2);
  assert.deepEqual(recoveryDelays, [100]);
});

test("bounds parse and ATS timeout retries", async () => {
  const maxRetries = 2;

  for (const operation of ["parse", "ats"] as const) {
    const timeoutRequests: RequestInit[] = [];
    const timeoutDelays: number[] = [];
    const timeoutAdapter = new OpenAIAdapter({
      transport: transportFor(
        (init) =>
          new Promise<Response>((_resolve, reject) => {
            const error = new Error("private timeout details");
            error.name = "AbortError";
            init?.signal?.addEventListener("abort", () => reject(error), {
              once: true,
            });
          }),
        timeoutRequests,
        {
          timeoutMs: 1,
          maxRetries,
          sleep: async (milliseconds) => {
            timeoutDelays.push(milliseconds);
          },
        },
      ),
    });

    await assert.rejects(
      async () => {
        if (operation === "parse") {
          await timeoutAdapter.parseJobDescription({
            jdText: "Build reliable systems.",
            provider: "openai",
            apiKey: "private-provider-key",
          });
        } else {
          await timeoutAdapter.checkAts({
            generatedContent: "A tailored resume",
            parsedJD,
            provider: "openai",
            apiKey: "private-provider-key",
          });
        }
      },
      (error: unknown) => {
        assert.deepEqual(error, {
          code: "timeout",
          message: "The provider request timed out.",
          provider: "openai",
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

test("rejects unsafe endpoints as configuration errors", async () => {
  const transport = transportFor(completion('{"ok":true}'));

  await assert.rejects(
    transport.complete({
      apiKey: "private-key",
      baseUrl: "https://user:password@example.com/v1",
      messages: [],
    }),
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

const requestTypeCheck: OpenAICompletionRequest = {
  apiKey: "key",
  messages: [],
};
void requestTypeCheck;
