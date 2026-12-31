import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { unlink, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { LocalGeneratePrepareRequest } from "../lib/api-zod/src/domain.ts";
import { createApp } from "../artifacts/api-server/src/app.ts";
import { createProductRouter } from "../artifacts/api-server/src/routes/product.ts";
import {
  requestLocalProviderGeneration,
  type LocalProviderSettings,
} from "../artifacts/resume-tailoring/src/lib/local-provider.ts";
import {
  scoreProviderDraftSet,
  type ProviderDraft,
} from "./score-provider-drafts.ts";

type EvalCase = {
  id: string;
  sourceResume: string;
  jobPosting: string;
  companyName: string;
  roleTitle: string;
};

const evalDirectory = dirname(fileURLToPath(import.meta.url));
const fixedCompletionText = "Mock local provider sample draft.";
const fixedCompletion = {
  choices: [{ message: { content: fixedCompletionText } }],
};

async function withServer<T>(
  server: Server,
  callback: (baseUrl: string) => Promise<T>,
): Promise<T> {
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Smoke-test server did not expose an address.");
  }
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolveClose, reject) =>
      server.close((error) => (error ? reject(error) : resolveClose())),
    );
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function writeResults(
  mockScore: Record<string, unknown>,
  pipeline: {
    flowCount: number;
    prepareRequests: number;
    localCompletionRequests: number;
    validationRequests: number;
    acceptedResponses: number;
    rejectedResponses: number;
  },
): Promise<void> {
  const guardFixPath = join(evalDirectory, "results-guard-fix-2026-12-30.json");
  const guardFix = JSON.parse(await readFile(guardFixPath, "utf8")) as {
    totals: Record<string, number>;
  };
  const result = {
    schemaVersion: 1,
    provider: "Local",
    liveModelScore: {
      status: "NOT_CHECKED",
      reason:
        "No live Local endpoint was available in this environment; the localhost:11434 preflight could not connect.",
    },
    guardFixReferenceTotals: {
      inventedFactsPlanted: guardFix.totals.inventedFactsPlanted,
      inventedFactsCaught: guardFix.totals.inventedFactsCaught,
      inventedFactsMissed: guardFix.totals.inventedFactsMissed,
      sourceFactsDropped: guardFix.totals.sourceFactsDropped,
      lettersMissingCompany: guardFix.totals.lettersMissingCompany,
    },
    mockPipeline: {
      endpoint: "ephemeral OpenAI-compatible mock server",
      response: "fixed sample text; not a model response",
      evalCaseCount: 20,
      ...pipeline,
    },
    mockScore: {
      label: "mock-only score; not a live-model evaluation",
      caseCount: mockScore.caseCount,
      totals: mockScore.totals,
    },
  };
  await writeFile(
    join(evalDirectory, "results-local-provider-2026-12-31.json"),
    `${JSON.stringify(result, null, 2)}\n`,
    "utf8",
  );
}

async function main(): Promise<void> {
  const cases = JSON.parse(
    await readFile(join(evalDirectory, "cases.json"), "utf8"),
  ) as EvalCase[];
  assert.equal(cases.length, 20, "the frozen eval set should contain 20 cases");

  const sourceInputsSeen = new Set<string>();
  let localCompletionRequests = 0;
  let prepareRequests = 0;
  let validationRequests = 0;
  let acceptedResponses = 0;
  let rejectedResponses = 0;
  let currentSource: string | undefined;
  let currentCompany: string | undefined;
  let currentRoleTitle: string | undefined;

  const mockLocalServer = createServer(async (request, response) => {
    try {
      const body = JSON.parse(await readBody(request)) as {
        model?: unknown;
        messages?: Array<{ role?: unknown; content?: unknown }>;
      };
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/v1/chat/completions");
      assert.equal(body.model, "draftline-mock-model");
      assert.ok(Array.isArray(body.messages));
      const userMessage = body.messages.find(
        (message) => message.role === "user",
      );
      assert.equal(typeof userMessage?.content, "string");
      const input = JSON.parse(userMessage!.content as string) as {
        resumeText?: unknown;
        parsedJobDescription?: { company?: unknown; roleTitle?: unknown };
      };
      assert.equal(input.resumeText, currentSource);
      assert.equal(input.parsedJobDescription?.company, currentCompany);
      assert.equal(input.parsedJobDescription?.roleTitle, currentRoleTitle);
      sourceInputsSeen.add(input.resumeText as string);
      localCompletionRequests += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(fixedCompletion));
    } catch {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "invalid mock request" }));
    }
  });

  const apiApp = createApp(createProductRouter());
  const apiServer = createServer(apiApp);

  const mockDrafts: ProviderDraft[] = [];
  const settings: LocalProviderSettings = {
    enabled: true,
    baseUrl: "",
    model: "draftline-mock-model",
  };

  await withServer(apiServer, async (apiBaseUrl) => {
    await withServer(mockLocalServer, async (mockBaseUrl) => {
      settings.baseUrl = mockBaseUrl;
      const apiFetch: typeof fetch = async (input, init) => {
        const url = new URL(String(input), apiBaseUrl);
        if (url.pathname.endsWith("/prepare")) prepareRequests += 1;
        if (url.pathname.endsWith("/validate")) validationRequests += 1;
        const response = await fetch(url, init);
        if (url.pathname.endsWith("/validate")) {
          if (response.ok) acceptedResponses += 1;
          else rejectedResponses += 1;
        }
        return response;
      };

      for (const item of cases) {
        const request: LocalGeneratePrepareRequest = {
          type: "resume",
          resumeText: item.sourceResume,
          parsedJD: {
            company: item.companyName,
            roleTitle: item.roleTitle,
            requiredKeywords: [],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Entry-level",
          },
        };
        currentSource = item.sourceResume;
        currentCompany = item.companyName;
        currentRoleTitle = item.roleTitle;
        try {
          await requestLocalProviderGeneration(
            settings,
            request,
            undefined,
            { apiFetch, localFetch: fetch },
          );
        } catch {
          // A rejected mock draft still enters the scorer as the fixed response.
        }
        mockDrafts.push({
          caseId: item.id,
          resumeDraft: fixedCompletionText,
          coverLetterDraft: fixedCompletionText,
        });

        const coverLetterRequest: LocalGeneratePrepareRequest = {
          ...request,
          type: "coverLetter",
        };
        try {
          await requestLocalProviderGeneration(
            settings,
            coverLetterRequest,
            undefined,
            { apiFetch, localFetch: fetch },
          );
        } catch {
          // Guard rejection is expected for fixed text that omits source facts.
        }
      }
    });
  });

  assert.equal(prepareRequests, 40);
  assert.equal(localCompletionRequests, 40);
  assert.equal(validationRequests, 40);
  assert.equal(acceptedResponses + rejectedResponses, 40);
  assert.equal(sourceInputsSeen.size, cases.length);
  assert.ok(cases.every((item) => sourceInputsSeen.has(item.sourceResume)));

  const temporaryScorePath = join(
    tmpdir(),
    `draftline-local-provider-mock-score-${process.pid}.json`,
  );
  let mockScore: Record<string, unknown>;
  try {
    mockScore = await scoreProviderDraftSet(mockDrafts, temporaryScorePath);
  } finally {
    await unlink(temporaryScorePath).catch(() => undefined);
  }
  await writeResults(mockScore, {
    flowCount: 40,
    prepareRequests,
    localCompletionRequests,
    validationRequests,
    acceptedResponses,
    rejectedResponses,
  });

  console.log(
    JSON.stringify(
      {
        liveModelScore: "NOT_CHECKED",
        evalCases: cases.length,
        localFlows: 40,
        requests: {
          prepare: prepareRequests,
          mockCompletion: localCompletionRequests,
          validation: validationRequests,
        },
        guardResults: { acceptedResponses, rejectedResponses },
        mockScoreTotals: mockScore.totals,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  const location =
    error instanceof Error
      ? error.stack
          ?.split("\n")
          .find((line) => line.includes("local-provider-smoke.ts"))
          ?.trim()
      : undefined;
  const diagnostic =
    error instanceof Error ? error.message.split("\n")[0] : undefined;
  console.error(
    `Local provider mock smoke test failed${diagnostic ? `: ${diagnostic}` : ""}${location ? ` (${location})` : ""}.`,
  );
  process.exitCode = 1;
});
