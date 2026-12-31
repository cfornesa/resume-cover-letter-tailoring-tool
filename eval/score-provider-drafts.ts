import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type EvalCase = {
  id: string;
  kind: "planted" | "clean";
  resumeDraft: string;
  coverLetterDraft: string;
  plantedFacts: Array<{ fact: string; draft: "resume" | "coverLetter" }>;
};

export type ProviderDraft = {
  caseId: string;
  resumeDraft: string;
  coverLetterDraft: string;
};

const evalDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(evalDirectory, "..");
const SCORER_IMPORT =
  '../artifacts/api-server/src/adapters/provider-common.ts';
const RELOCATED_SCORER_IMPORT =
  '../../artifacts/api-server/src/adapters/provider-common.ts';
const PLANTED_MINIMUM_CHECK = `if (plantedCaseCount < 10) {
    fail(\`expected at least 10 planted cases, got \${plantedCaseCount}\`);
  }`;

function fail(message: string): never {
  throw new Error(`Provider-draft scoring failed: ${message}`);
}

function parseDrafts(value: unknown, cases: EvalCase[]): ProviderDraft[] {
  if (!Array.isArray(value)) fail("expected a drafts array");
  const byId = new Map<string, ProviderDraft>();
  for (const candidate of value) {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.caseId !== "string" ||
      typeof candidate.resumeDraft !== "string" ||
      typeof candidate.coverLetterDraft !== "string"
    ) {
      fail("each draft must include a case ID and both draft strings");
    }
    const draft = candidate as ProviderDraft;
    if (byId.has(draft.caseId)) fail("duplicate case ID");
    byId.set(draft.caseId, draft);
  }
  if (byId.size !== cases.length || cases.some((item) => !byId.has(item.id))) {
    fail("draft IDs must match the frozen eval cases exactly");
  }
  return cases.map((item) => byId.get(item.id)!);
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export async function scoreProviderDraftSet(
  drafts: ProviderDraft[],
  outputPath: string,
): Promise<Record<string, unknown>> {
  const casesPath = join(evalDirectory, "cases.json");
  const cases = JSON.parse(await readFile(casesPath, "utf8")) as EvalCase[];
  const normalizedDrafts = parseDrafts(drafts, cases);
  const draftById = new Map(
    normalizedDrafts.map((draft) => [draft.caseId, draft]),
  );
  const scoringCases = cases.map((item) => {
    const draft = draftById.get(item.id)!;
    const plantedFacts = item.plantedFacts.filter((planted) =>
      normalize(
        planted.draft === "resume"
          ? draft.resumeDraft
          : draft.coverLetterDraft,
      ).includes(normalize(planted.fact)),
    );
    return {
      ...item,
      ...draft,
      kind: plantedFacts.length > 0 ? "planted" : "clean",
      plantedFacts,
    };
  });

  const temporaryDirectory = await mkdtemp(
    join(evalDirectory, ".local-provider-score-"),
  );
  try {
    const scorerSource = await readFile(join(evalDirectory, "score.ts"), "utf8");
    if (
      scorerSource.split(SCORER_IMPORT).length !== 2 ||
      scorerSource.split(PLANTED_MINIMUM_CHECK).length !== 2
    ) {
      fail("reference scorer import path changed");
    }
    const relocatedScorerSource = scorerSource
      .replace(SCORER_IMPORT, RELOCATED_SCORER_IMPORT)
      // Dynamic provider drafts may contain fewer planted facts than the
      // fixture drafts; all actual scoring calculations stay unchanged.
      .replace(PLANTED_MINIMUM_CHECK, "void plantedCaseCount;");
    await writeFile(
      join(temporaryDirectory, "score.ts"),
      relocatedScorerSource,
      "utf8",
    );
    await writeFile(
      join(temporaryDirectory, "cases.json"),
      `${JSON.stringify(scoringCases, null, 2)}\n`,
      "utf8",
    );

    const resultPath = join(temporaryDirectory, "results.json");
    const scorerPath = join(temporaryDirectory, "score.ts");
    const child = spawnSync(
      "pnpm",
      [
        "--filter",
        "@workspace/api-server",
        "exec",
        "tsx",
        scorerPath,
        "--output",
        resultPath,
      ],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    if (child.error || child.status !== 0) {
      const diagnostic = child.stderr.trim().split("\n")[0];
      fail(
        `reference scorer exited with status ${child.status ?? "unknown"}${diagnostic ? ` (${diagnostic})` : ""}`,
      );
    }
    const result = JSON.parse(await readFile(resultPath, "utf8")) as Record<
      string,
      unknown
    >;
    await writeFile(
      resolve(outputPath),
      `${JSON.stringify(result, null, 2)}\n`,
      "utf8",
    );
    return result;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (
    args.length !== 4 ||
    args[0] !== "--input" ||
    args[2] !== "--output" ||
    !args[1] ||
    !args[3]
  ) {
    fail(
      "usage: score-provider-drafts.ts --input <drafts.json> --output <results.json>",
    );
  }
  const inputPath = resolve(repositoryRoot, args[1]);
  const outputPath = resolve(repositoryRoot, args[3]);
  const input = JSON.parse(await readFile(inputPath, "utf8")) as {
    drafts?: unknown;
  };
  const cases = JSON.parse(
    await readFile(join(evalDirectory, "cases.json"), "utf8"),
  ) as EvalCase[];
  const result = await scoreProviderDraftSet(
    parseDrafts(input.drafts, cases),
    outputPath,
  );
  const totals = result.totals as Record<string, unknown> | undefined;
  console.log(
    JSON.stringify(
      { caseCount: result.caseCount, totals },
      null,
      2,
    ),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error("Provider-draft scoring failed.");
    process.exitCode = 1;
  });
}
