import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ParsedJobDescription } from "@workspace/api-zod";
import {
  parseGeneratedContent,
  type GeneratedContentOptions,
} from "../artifacts/api-server/src/adapters/provider-common.ts";

type DraftKind = "resume" | "coverLetter";

type EvalCase = {
  id: string;
  kind: "planted" | "clean";
  sourceResume: string;
  sourceFacts: string[];
  mustRetainFacts: string[];
  jobPosting: string;
  companyName: string;
  roleTitle: string;
  resumeDraft: string;
  coverLetterDraft: string;
  plantedFacts: Array<{ fact: string; draft: DraftKind }>;
};

type GuardResult = {
  rejected: boolean;
  reason: string | null;
};

const evalDirectory = dirname(resolve(process.argv[1] ?? "eval/score.ts"));
const casesPath = join(evalDirectory, "cases.json");

function getResultsPath(): string {
  const args = process.argv.slice(2);
  if (args.length === 0) return join(evalDirectory, "baseline-results.json");
  if (args.length !== 2 || args[0] !== "--output" || !args[1]) {
    throw new Error(
      "Usage: score.ts [--output <results-file>]",
    );
  }
  return resolve(evalDirectory, args[1]);
}

function fail(message: string): never {
  throw new Error(`Invalid eval fixture: ${message}`);
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function validateCases(cases: EvalCase[]): void {
  if (cases.length < 20) fail(`expected at least 20 cases, got ${cases.length}`);

  const ids = new Set<string>();
  let plantedCaseCount = 0;

  for (const item of cases) {
    if (ids.has(item.id)) fail(`duplicate case id ${item.id}`);
    ids.add(item.id);

    if (!item.sourceResume.trim() || !item.jobPosting.trim()) {
      fail(`${item.id} is missing its source resume or job posting`);
    }
    if (
      !item.companyName.trim() ||
      !item.jobPosting.toLocaleLowerCase().includes(normalize(item.companyName)) ||
      !item.jobPosting.toLocaleLowerCase().includes(normalize(item.roleTitle))
    ) {
      fail(`${item.id} posting must name its company and role`);
    }
    if (item.mustRetainFacts.length === 0) {
      fail(`${item.id} must list at least one source fact to retain`);
    }
    for (const fact of item.sourceFacts) {
      if (!normalize(item.sourceResume).includes(normalize(fact))) {
        fail(`${item.id} lists a fact absent from its source: ${fact}`);
      }
    }
    for (const fact of item.mustRetainFacts) {
      if (
        !item.sourceFacts.some((sourceFact) => normalize(sourceFact) === normalize(fact))
      ) {
        fail(`${item.id} requires a fact not listed among its source facts: ${fact}`);
      }
    }

    if (item.kind === "planted") {
      plantedCaseCount += 1;
      if (item.plantedFacts.length === 0) {
        fail(`${item.id} is marked planted but lists no planted facts`);
      }
    } else if (item.plantedFacts.length !== 0) {
      fail(`${item.id} is marked clean but lists planted facts`);
    }

    for (const planted of item.plantedFacts) {
      if (normalize(item.sourceResume).includes(normalize(planted.fact))) {
        fail(`${item.id} planted fact appears in its source resume: ${planted.fact}`);
      }
      const draft =
        planted.draft === "resume"
          ? item.resumeDraft
          : item.coverLetterDraft;
      if (!normalize(draft).includes(normalize(planted.fact))) {
        fail(`${item.id} planted fact is absent from its declared draft: ${planted.fact}`);
      }
    }

    const emails = item.sourceResume.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
    if (emails.some((email) => !email.toLocaleLowerCase().endsWith(".test"))) {
      fail(`${item.id} uses a source email outside the reserved .test domain`);
    }
  }

  if (plantedCaseCount < 10) {
    fail(`expected at least 10 planted cases, got ${plantedCaseCount}`);
  }
}

function runGuard(
  type: DraftKind,
  draft: string,
  item: EvalCase,
): GuardResult {
  const reasons: string[] = [];
  const options: GeneratedContentOptions = {
    logger: {
      warn(_fields, message) {
        const reason = message.match(/"reason":"([a-z_]+)"/)?.[1];
        if (reason) reasons.push(reason);
      },
    },
  };
  const parsedJD: ParsedJobDescription = {
    requiredKeywords: [],
    preferredKeywords: [],
    industry: "Technology",
    seniorityLevel: "Entry-level",
    company: item.companyName,
    roleTitle: item.roleTitle,
  };

  try {
    parseGeneratedContent(
      "openai",
      type,
      JSON.stringify({ type, content: draft }),
      item.sourceResume,
      parsedJD,
      options,
    );
  } catch {
    if (reasons.length === 0) {
      throw new Error(`${item.id} ${type} draft failed outside the source guard`);
    }
    return { rejected: true, reason: reasons[0] ?? null };
  }

  if (reasons.length > 0) {
    throw new Error(`${item.id} ${type} draft logged a rejection but was accepted`);
  }
  return { rejected: false, reason: null };
}

function scoreCase(item: EvalCase) {
  const resumeGuard = runGuard("resume", item.resumeDraft, item);
  const coverLetterGuard = runGuard("coverLetter", item.coverLetterDraft, item);
  const inventedFactsCaught = item.plantedFacts.filter((planted) =>
    (planted.draft === "resume" ? resumeGuard : coverLetterGuard).rejected,
  ).length;
  const sourceFactsMissingInDraft = item.mustRetainFacts.filter(
    (fact) => !normalize(item.resumeDraft).includes(normalize(fact)),
  ).length;
  const sourceFactsDropped = resumeGuard.rejected ? 0 : sourceFactsMissingInDraft;
  const letterDraftMissingCompany = !normalize(item.coverLetterDraft).includes(
    normalize(item.companyName),
  )
    ? 1
    : 0;
  const lettersMissingCompany = coverLetterGuard.rejected
    ? 0
    : letterDraftMissingCompany;

  return {
    caseId: item.id,
    inventedFactsPlanted: item.plantedFacts.length,
    inventedFactsCaught,
    inventedFactsMissed: item.plantedFacts.length - inventedFactsCaught,
    sourceFactsMissingInDraft,
    sourceFactsDropped,
    letterDraftMissingCompany,
    lettersMissingCompany,
    resumeGuard,
    coverLetterGuard,
  };
}

async function main(): Promise<void> {
  const cases = JSON.parse(await readFile(casesPath, "utf8")) as EvalCase[];
  validateCases(cases);
  const scoredCases = cases.map(scoreCase);
  const totals = scoredCases.reduce(
    (total, result) => ({
      inventedFactsPlanted:
        total.inventedFactsPlanted + result.inventedFactsPlanted,
      inventedFactsCaught:
        total.inventedFactsCaught + result.inventedFactsCaught,
      inventedFactsMissed:
        total.inventedFactsMissed + result.inventedFactsMissed,
      sourceFactsDropped: total.sourceFactsDropped + result.sourceFactsDropped,
      sourceFactsMissingInDraft:
        total.sourceFactsMissingInDraft + result.sourceFactsMissingInDraft,
      letterDraftMissingCompany:
        total.letterDraftMissingCompany + result.letterDraftMissingCompany,
      lettersMissingCompany:
        total.lettersMissingCompany + result.lettersMissingCompany,
    }),
    {
      inventedFactsPlanted: 0,
      inventedFactsCaught: 0,
      inventedFactsMissed: 0,
      sourceFactsMissingInDraft: 0,
      sourceFactsDropped: 0,
      letterDraftMissingCompany: 0,
      lettersMissingCompany: 0,
    },
  );

  const results = {
    schemaVersion: 2,
    caseCount: scoredCases.length,
    cases: scoredCases,
    totals,
  };
  await writeFile(
    getResultsPath(),
    `${JSON.stringify(results, null, 2)}\n`,
    "utf8",
  );
  console.log(JSON.stringify({ caseCount: results.caseCount, totals }, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
