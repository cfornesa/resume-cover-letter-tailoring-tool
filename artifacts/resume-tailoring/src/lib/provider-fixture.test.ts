import assert from "node:assert/strict";
import test from "node:test";
import type { ProviderFixtureOperation } from "@workspace/api-zod";
import { requestProviderFixture } from "./provider-fixture";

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
  requiredKeywords: ["TypeScript"],
  preferredKeywords: ["React"],
  industry: "Technology",
  seniorityLevel: "Senior",
};

const operationRequests: Record<ProviderFixtureOperation, object> = {
  "parse-jd": {
    jdText: "Build reliable systems.",
    fixtureMode: "success",
  },
  generate: {
    type: "resume",
    profile: fixtureProfile,
    resumeText: "Experienced software engineer.",
    parsedJD: fixtureParsedJobDescription,
    fixtureMode: "success",
  },
  "ats-check": {
    generatedContent: "Tailored resume content.",
    parsedJD: fixtureParsedJobDescription,
    fixtureMode: "success",
  },
};

test("maps every fixture operation to its request schema and endpoint", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ fixture: "response" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    for (const [operation, body] of Object.entries(operationRequests) as Array<
      [ProviderFixtureOperation, object]
    >) {
      const response = await requestProviderFixture(operation, body);

      assert.deepEqual(response, { fixture: "response" });
      const request = requests.at(-1);
      assert.ok(request);
      assert.equal(request.input, `/api/provider-fixture/${operation}`);
      assert.equal(request.init?.method, "POST");
      assert.deepEqual(request.init?.headers, {
        "content-type": "application/json",
      });
      assert.deepEqual(JSON.parse(String(request.init?.body)), body);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, Object.keys(operationRequests).length);
});

test("reports unreadable successful fixture responses without exposing their body", async () => {
  const originalFetch = globalThis.fetch;
  const privateResponse = "private malformed provider response";
  globalThis.fetch = async () => new Response(privateResponse, { status: 200 });

  try {
    await assert.rejects(
      () =>
        requestProviderFixture(
          "parse-jd",
          operationRequests["parse-jd"],
        ),
      (error: unknown) => {
        assert.deepEqual(error, {
          data: {
            error: {
              code: "provider_error",
              message: "The provider returned an invalid response.",
            },
          },
        });
        assert.doesNotMatch(JSON.stringify(error), /private malformed provider response/);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects unsupported fixture operations before attempting fetch", async () => {
  const originalFetch = globalThis.fetch;
  let fetchAttempts = 0;
  globalThis.fetch = async () => {
    fetchAttempts += 1;
    return new Response();
  };

  try {
    await assert.rejects(
      () =>
        requestProviderFixture(
          "unsupported" as ProviderFixtureOperation,
          {},
        ),
      /Unsupported provider fixture operation: unsupported/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(fetchAttempts, 0);
});

test("preserves safe error payloads from non-OK fixture responses", async () => {
  const originalFetch = globalThis.fetch;
  const safeError = {
    error: {
      code: "provider_error",
      message: "The provider request failed.",
      requestId: "fixture-request-1",
    },
  };
  globalThis.fetch = async () =>
    new Response(JSON.stringify(safeError), {
      status: 502,
      headers: { "content-type": "application/json" },
    });

  try {
    await assert.rejects(
      () =>
        requestProviderFixture(
          "parse-jd",
          operationRequests["parse-jd"],
        ),
      (error: unknown) => {
        assert.deepEqual(error, { data: safeError });
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not expose unexpected non-OK fixture response bodies", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          code: "provider_error",
          message: "The provider request failed.",
          privateDetails: "unexpected provider data",
        },
        privateBody: "unexpected response data",
      }),
      {
        status: 502,
        headers: { "content-type": "application/json" },
      },
    );

  try {
    await assert.rejects(
      () =>
        requestProviderFixture(
          "parse-jd",
          operationRequests["parse-jd"],
        ),
      (error: unknown) => {
        assert.deepEqual(error, { data: undefined });
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("handles unreadable non-OK fixture response bodies safely", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response("private unreadable provider response", { status: 502 });

  try {
    await assert.rejects(
      () =>
        requestProviderFixture(
          "parse-jd",
          operationRequests["parse-jd"],
        ),
      (error: unknown) => {
        assert.deepEqual(error, { data: undefined });
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("passes AbortSignal through fetch and rejects when the request is aborted", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let receivedSignal: AbortSignal | undefined;

  globalThis.fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      receivedSignal = init?.signal;
      init?.signal?.addEventListener(
        "abort",
        () => reject(new DOMException("The operation was aborted.", "AbortError")),
        { once: true },
      );
    });

  try {
    const request = requestProviderFixture(
      "parse-jd",
      operationRequests["parse-jd"],
      controller.signal,
    );

    assert.equal(receivedSignal, controller.signal);
    controller.abort();

    await assert.rejects(request, { name: "AbortError" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});