import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiError,
  ResponseParseError,
  customFetch,
} from "./custom-fetch";

async function withFetch(
  implementation: typeof fetch,
  callback: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try {
    await callback();
  } finally {
    globalThis.fetch = original;
  }
}

test("keeps only the documented safe error envelope", async () => {
  const secret = "private-api-key";
  const prompt = "private resume and job description";

  await withFetch(
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "provider_error",
            message: "The provider request failed.",
            requestId: "request-1",
            secret,
            prompt,
          },
          upstreamBody: `raw provider response ${secret} ${prompt}`,
        }),
        {
          status: 502,
          statusText: "Bad Gateway",
          headers: { "content-type": "application/json" },
        },
      ),
    async () => {
      await assert.rejects(
        customFetch("/api/generate?apiKey=private-api-key"),
        (error: unknown) => {
          if (!(error instanceof ApiError)) return false;
          assert.deepEqual(error.data, {
            error: {
              code: "provider_error",
              message: "The provider request failed.",
              requestId: "request-1",
            },
          });
          assert.match(error.message, /The provider request failed\./);
          assert.equal(error.url, "/api/generate");
          assert.doesNotMatch(
            JSON.stringify(error),
            /private-api-key|private resume|raw provider response/,
          );
          return true;
        },
      );
    },
  );
});

test("does not retain malformed upstream response bodies", async () => {
  const secret = "raw-provider-secret";

  await withFetch(
    async () =>
      new Response(`not-json ${secret}`, {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      await assert.rejects(
        customFetch("/api/parse-jd", { responseType: "json" }),
        (error: unknown) => {
          if (!(error instanceof ResponseParseError)) return false;
          assert.doesNotMatch(error.message, /raw-provider-secret|not-json/);
          assert.equal("rawBody" in error, false);
          assert.equal("cause" in error, false);
          return true;
        },
      );
    },
  );
});