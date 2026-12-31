import {
  GenerateResponseSchema,
  ParsedJobDescriptionSchema,
  ProviderErrorSchema,
  type Provider,
  type ProviderError,
  type GenerationType,
  type GenerateResponse,
  type ParsedJobDescription,
} from "@workspace/api-zod";
import { providerError } from "./errors";
import {
  logProviderFailure,
  logger,
  type ProviderFailureDiagnosticEvent,
} from "../lib/logger";

export const MAX_PROVIDER_RETRIES = 5;

export type GeneratedResponseGuardReason =
  | "unmatched_email"
  | "unmatched_phone"
  | "unmatched_year"
  | "unmatched_address"
  | "unmatched_education"
  | "unmatched_certification"
  | "unmatched_skill"
  | "unmatched_employer"
  | "unmatched_job_title"
  | "unmatched_metric"
  | "unmatched_award"
  | "unmatched_language"
  | "cover_letter_placeholder"
  | "cover_letter_missing_company"
  | "resume_missing_year"
  | "resume_missing_email"
  | "resume_missing_phone"
  | "resume_missing_skill"
  | "resume_missing_address"
  | "resume_missing_education"
  | "resume_missing_certification"
  | "resume_missing_employer"
  | "resume_missing_job_title"
  | "resume_missing_metric"
  | "resume_missing_award"
  | "resume_missing_language";

type GuardLogTarget = {
  warn(fields: ProviderFailureDiagnosticEvent, message: string): void;
};

export type GeneratedContentOptions = {
  logger?: GuardLogTarget;
};

type GuardedGenerationRequest = {
  type: GenerationType;
  resumeText: string;
  parsedJD: ParsedJobDescription;
};

export interface ProviderTransportOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

export function safePositiveInteger(
  value: number | undefined,
  fallback: number,
  max: number,
): number {
  if (!Number.isFinite(value) || value === undefined) return fallback;
  return Math.min(max, Math.max(0, Math.floor(value)));
}

export function configuredNumber(
  name: string,
  fallback: number,
  max: number,
): number {
  return safePositiveInteger(Number(process.env[name]), fallback, max);
}

export function cleanBaseUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("invalid provider endpoint");
  }
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

export function endpointFor(baseUrl: string, path: string): string {
  return `${cleanBaseUrl(baseUrl)}/${path.replace(/^\/+/, "")}`;
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError") ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError")
  );
}

function bodyContainsRefusal(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const text = JSON.stringify(body).toLowerCase();
  return [
    "content_filter",
    "safety",
    "refusal",
    "blocked",
    "block_reason",
    "prohibited_content",
    "spii",
  ].some((marker) => text.includes(marker));
}

export function classifyHttpFailure(
  status: number,
  body: unknown,
): { code: ProviderError["code"]; retryable: boolean } {
  if (status === 401 || status === 403) {
    return { code: "configuration_error", retryable: false };
  }
  if (status === 408 || status === 504) {
    return { code: "timeout", retryable: true };
  }
  if (status === 429) {
    return { code: "rate_limited", retryable: true };
  }
  if (status === 451 || bodyContainsRefusal(body)) {
    return { code: "refused", retryable: false };
  }
  if (status >= 500 && status <= 599) {
    return { code: "upstream_error", retryable: true };
  }
  return { code: "upstream_error", retryable: false };
}

function isProviderError(error: unknown, provider: Provider): boolean {
  const parsed = ProviderErrorSchema.safeParse(error);
  return parsed.success && parsed.data.provider === provider;
}

export interface JsonRequestOptions extends ProviderTransportOptions {
  provider: Provider;
  url: string;
  apiKey: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Executes a provider request without ever returning its raw error body.
 * Successful raw JSON is returned to the provider module, which owns the
 * provider-specific response extraction.
 */
export async function requestJson(
  options: JsonRequestOptions,
): Promise<unknown> {
  const timeoutMs =
    safePositiveInteger(options.timeoutMs, 30_000, 120_000) || 30_000;
  const maxRetries = safePositiveInteger(
    options.maxRetries,
    2,
    MAX_PROVIDER_RETRIES,
  );
  const requestFetch = options.fetch ?? globalThis.fetch;
  const sleep =
    options.sleep ??
    ((milliseconds) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  if (!options.apiKey.trim() || !requestFetch) {
    throw providerError(options.provider, "configuration_error", false);
  }

  const body = JSON.stringify(options.body);
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...options.headers,
  };

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await requestFetch(options.url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
      });

      let responseBody: unknown;
      try {
        responseBody = await response.json();
      } catch {
        if (response.ok) {
          throw providerError(options.provider, "malformed_response", false);
        }
        responseBody = undefined;
      }

      if (response.ok) return responseBody;

      const failure = classifyHttpFailure(response.status, responseBody);
      if (failure.retryable && attempt < maxRetries) {
        await sleep(2 ** attempt * 100);
        continue;
      }
      throw providerError(options.provider, failure.code, failure.retryable);
    } catch (error: unknown) {
      if (isProviderError(error, options.provider)) throw error;

      if (isAbortError(error)) {
        if (attempt < maxRetries) {
          await sleep(2 ** attempt * 100);
          continue;
        }
        throw providerError(options.provider, "timeout", true);
      }

      if (attempt < maxRetries) {
        await sleep(2 ** attempt * 100);
        continue;
      }
      throw providerError(options.provider, "upstream_error", true);
    } finally {
      clearTimeout(timer);
    }
  }

  throw providerError(options.provider, "upstream_error", true);
}

export const ParsedJobDescriptionProviderResponseSchema = {
  safeParse(value: unknown) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return ParsedJobDescriptionSchema.safeParse(value);
    }

    const raw = value as Record<string, unknown>;
    return ParsedJobDescriptionSchema.safeParse({
      ...(raw.company == null ? {} : { company: raw.company }),
      ...(raw.roleTitle == null ? {} : { roleTitle: raw.roleTitle }),
      requiredKeywords: raw.requiredKeywords,
      preferredKeywords: raw.preferredKeywords,
      industry: raw.industry === "" ? "Not specified" : raw.industry,
      seniorityLevel:
        raw.seniorityLevel === "" ? "Not specified" : raw.seniorityLevel,
    });
  },
};

type StructuredParseLogger = {
  warn(fields: ProviderFailureDiagnosticEvent, message: string): void;
};

type StructuredParseOptions = {
  operation?: "parse-jd";
  logger?: StructuredParseLogger;
};

function logStructuredParseIssues(
  provider: Provider,
  issues: Array<{ path: PropertyKey[]; message: string; code: string }>,
  target: StructuredParseLogger,
): void {
  logProviderFailure(
    {
      warn(fields, message) {
        target.warn(
          fields,
          `${message} ${JSON.stringify({ provider, validationIssues: issues })}`,
        );
      },
    },
    {
      operation: "parse-jd",
      classification: "malformed_response",
      statusCode: 502,
    },
  );
}

export function parseStructured<T>(
  provider: Provider,
  content: string,
  schema: {
    safeParse(
      value: unknown,
    ):
      | { success: true; data: T }
      | {
          success: false;
          error: {
            issues: Array<{
              path: PropertyKey[];
              message: string;
              code: string;
            }>;
          };
        };
  },
  options: StructuredParseOptions = {},
): T {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw providerError(provider, "malformed_response", false);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    if (options.operation === "parse-jd") {
      const issues = parsed.error.issues.map(({ path, message, code }) => ({
        path,
        message,
        code,
      }));
      logStructuredParseIssues(
        provider,
        issues,
        options.logger ?? logger,
      );
    }
    throw providerError(provider, "malformed_response", false);
  }
  return parsed.data;
}

type JsonCandidateResult =
  | { kind: "none" }
  | { kind: "parsed"; value: unknown }
  | { kind: "plain"; content: string }
  | { kind: "invalid" }
  | { kind: "ambiguous" };

type JsonObjectCandidate = {
  content: string;
  complete: boolean;
};

function looksLikeJsonObject(candidate: string): boolean {
  const body = candidate.slice(1, candidate.endsWith("}") ? -1 : undefined).trim();
  return (
    body === "" ||
    body.startsWith('"') ||
    /^(?:[A-Za-z_$][\w$-]*|"[^"]+")\s*:/.test(body)
  );
}

function findJsonObjectCandidates(content: string): JsonObjectCandidate[] {
  const candidates: JsonObjectCandidate[] = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      continue;
    }

    if (character === "{" && depth === 0) {
      start = index;
      depth = 1;
      continue;
    }

    if (depth === 0) continue;

    if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const candidate = content.slice(start, index + 1);
        candidates.push({ content: candidate, complete: true });
        start = -1;
      }
    }
  }

  if (depth > 0 && start >= 0) {
    const candidate = content.slice(start);
    candidates.push({ content: candidate, complete: false });
  }

  return candidates;
}

function parseJsonCandidate(content: string): JsonCandidateResult {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```([^\r\n]*)\r?\n([\s\S]*?)\s*```$/i);
  if (trimmed.startsWith("```") && !fenced) {
    return { kind: "invalid" };
  }
  const fenceLanguage = fenced?.[1]?.trim().toLowerCase() ?? "";
  if (
    fenced &&
    fenceLanguage &&
    !["json", "jsonc", "md", "markdown", "text", "plaintext", "resume", "cover-letter", "coverletter"].includes(
      fenceLanguage,
    )
  ) {
    return { kind: "invalid" };
  }
  if (
    fenced &&
    !["", "json", "jsonc"].includes(fenceLanguage)
  ) {
    return { kind: "plain", content: (fenced[2] ?? "").trim() };
  }
  const sources = fenced ? [(fenced[2] ?? "").trim()] : [trimmed];

  for (const source of sources) {
    try {
      return { kind: "parsed", value: JSON.parse(source) };
    } catch {
      // Continue with object extraction so surrounding prose can be supported.
    }
  }

  const candidates = findJsonObjectCandidates(sources[0] ?? "");
  const jsonLikeCandidates = candidates.filter(({ content }) =>
    looksLikeJsonObject(content),
  );
  if (
    jsonLikeCandidates.length > 0 &&
    (candidates.length > 1 ||
      jsonLikeCandidates.some(({ complete }) => !complete))
  ) {
    return { kind: "ambiguous" };
  }
  const candidate = jsonLikeCandidates[0];
  if (!candidate) return { kind: "none" };

  try {
    return { kind: "parsed", value: JSON.parse(candidate.content) };
  } catch {
    return { kind: "invalid" };
  }
}

function generatedTextFromValue(
  value: unknown,
  type: GenerationType,
  depth = 0,
): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return text || undefined;
  }

  if (Array.isArray(value)) {
    const parts = value
      .map((item) => generatedTextFromValue(item, type, depth + 1))
      .filter((item): item is string => Boolean(item));
    return parts.length === value.length && parts.length > 0
      ? parts.join("\n\n")
      : undefined;
  }

  if (
    depth > 1 ||
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const keys = [
    "content",
    "text",
    "output_text",
    "output",
    "response",
    "draft",
    ...(type === "resume"
      ? ["resume", "cv"]
      : ["coverLetter", "cover_letter", "letter"]),
  ];

  for (const key of keys) {
    const candidate = generatedTextFromValue(record[key], type, depth + 1);
    if (candidate) return candidate;
  }

  return undefined;
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN =
  /(?<!\d)(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,4})[ .-]?\d{3,4}[ .-]?\d{3,4}(?!\d)|(?<!\d)\d{3}[ .-]?\d{4}(?!\d)/g;
const BRACKETED_PLACEHOLDER_PATTERN = /\[[^\]\r\n]+\]/;
const YEAR_PATTERN = /\b(?:19|20)\d{2}\b/g;
const SKILLS_HEADING_PATTERN = /^\s*#{0,6}\s*skills\s*:?\s*$/i;
const ADDRESS_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:home\s+|mailing\s+|street\s+)?address\s*:\s*(.+?)\s*$/i;
const EDUCATION_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:education|degree|school|university|college)\s*:\s*(.+?)\s*$/i;
const CERTIFICATION_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:certification|certifications|certificate|certificates|license|licence)\s*:\s*(.+?)\s*$/i;
const AWARD_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:award|awards|honou?r|honou?rs|recognition)\s*:\s*(.+?)\s*$/i;
const LANGUAGE_FACT_PATTERN =
  /^\s*(?:added\s+)?languages?\s*:\s*(.+?)\s*$/i;
const EMPLOYER_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:additional\s+)?employer\s*:\s*(.+?)\s*$/i;
const JOB_TITLE_FACT_PATTERN =
  /^\s*(?:added\s+)?(?:additional\s+)?(?:job\s+)?title\s*:\s*(.+?)\s*$/i;
const EXPERIENCE_ENTRY_PATTERN =
  /^\s*(?:19|20)\d{2}\s*(?:–|-)\s*(?:(?:19|20)\d{2}|present|current)\s+—\s*(.+)$/i;
const NUMBER_PATTERN = /\b\d[\d,.]*\b/g;
const RESUME_SECTION_HEADINGS = new Set([
  "experience",
  "work experience",
  "professional experience",
  "employment",
  "education",
  "projects",
  "certifications",
  "summary",
  "professional summary",
  "profile",
  "contact",
  "awards",
  "publications",
  "volunteer experience",
  "languages",
  "additional information",
]);

function extractMatches(value: string, pattern: RegExp): string[] {
  return Array.from(value.matchAll(pattern), ([match]) => match);
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeFact(value: string): string {
  return normalizeWhitespace(value).toLocaleLowerCase();
}

function extractLabeledFacts(value: string, pattern: RegExp): string[] {
  return value
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = line.match(pattern);
      return match?.[1]?.trim() ? [match[1].trim()] : [];
    });
}

function extractSectionFacts(value: string, headings: string[]): string[] {
  const targetHeadings = new Set(headings.map((heading) => heading.toLowerCase()));
  const facts: string[] = [];
  let inTargetSection = false;

  for (const line of value.split(/\r?\n/)) {
    const heading = line.trim().match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const headingName = heading[1]!.replace(/:$/, "").trim().toLowerCase();
      inTargetSection = targetHeadings.has(headingName);
      continue;
    }
    if (!inTargetSection) continue;

    const fact = line.trim().replace(/^[-*+•●▪◦]\s*/, "");
    if (fact) facts.push(fact);
  }

  return facts;
}

function extractCategoryFacts(
  value: string,
  labelPattern: RegExp,
  headings: string[],
): string[] {
  const facts = [
    ...extractLabeledFacts(value, labelPattern),
    ...extractSectionFacts(value, headings),
  ];
  const unique = new Map<string, string>();
  for (const fact of facts) {
    const normalized = normalizeFact(fact);
    if (normalized) unique.set(normalized, fact);
  }
  return [...unique.values()];
}

function extractSkillsFromText(value: string): string[] {
  const sectionSkills = extractSkills(value);
  const inlineSkills = value.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*(?:#{1,6}\s*)?skills\s*:\s*(.+?)\s*$/i);
    return match?.[1]
      ? match[1]
          .split(/[,\n]/)
          .map((skill) => normalizeWhitespace(skill))
          .filter((skill) => skill.length >= 2)
      : [];
  });
  const unique = new Map<string, string>();
  for (const skill of [...sectionSkills, ...inlineSkills]) {
    unique.set(normalizeFact(skill), skill);
  }
  return [...unique.values()];
}

function extractEmploymentFacts(value: string): {
  employers: string[];
  jobTitles: string[];
} {
  const employers: string[] = [];
  const jobTitles: string[] = [];

  for (const line of value.split(/\r?\n/)) {
    const employerLabel = line.match(EMPLOYER_FACT_PATTERN);
    if (employerLabel?.[1]) employers.push(employerLabel[1].trim());

    const jobTitleLabel = line.match(JOB_TITLE_FACT_PATTERN);
    if (jobTitleLabel?.[1]) jobTitles.push(jobTitleLabel[1].trim());

    const experience = line.match(EXPERIENCE_ENTRY_PATTERN);
    if (!experience?.[1]) continue;

    const [employer, remaining] = experience[1].split(/\s*,\s*/, 2);
    if (employer?.trim()) employers.push(employer.trim());
    const title = remaining?.split(/\s*[;|]\s*/, 1)[0]?.trim();
    if (title) jobTitles.push(title.replace(/[.,]$/, ""));
  }

  return { employers, jobTitles };
}

function extractNumberFacts(value: string): Set<string> {
  const withoutContacts = value
    .replace(EMAIL_PATTERN, " ")
    .replace(PHONE_PATTERN, " ")
    .replace(YEAR_PATTERN, " ");
  return new Set(
    extractMatches(withoutContacts, NUMBER_PATTERN).map((number) =>
      number.replace(/,/g, ""),
    ),
  );
}

function includesFact(text: string, fact: string): boolean {
  return normalizeFact(text).includes(normalizeFact(fact));
}

function hasUnmatchedFact(
  generatedFacts: string[],
  sourceResumeText: string,
): boolean {
  return generatedFacts.some((fact) => !includesFact(sourceResumeText, fact));
}

function extractSkills(sourceResumeText: string): string[] {
  const lines = sourceResumeText.split(/\r?\n/);
  const skillsHeadingIndex = lines.findIndex((line) =>
    SKILLS_HEADING_PATTERN.test(line),
  );
  if (skillsHeadingIndex === -1) return [];

  const skillsLines: string[] = [];
  for (const line of lines.slice(skillsHeadingIndex + 1)) {
    const heading = line
      .trim()
      .replace(/^#{1,6}\s*/, "")
      .replace(/:$/, "")
      .trim()
      .toLowerCase();
    if (
      /^#{1,6}\s+\S/.test(line) ||
      RESUME_SECTION_HEADINGS.has(heading)
    ) {
      break;
    }
    skillsLines.push(line);
  }

  return skillsLines
    .join("\n")
    .replace(/(^|\n)\s*[-*+•●▪◦]\s*/g, "$1")
    .replace(/\s+[-*+•●▪◦]\s+/g, "\n")
    .split(/[,\n]/)
    .map((skill) => normalizeWhitespace(skill))
    .filter((skill) => skill.length >= 2);
}

function guardGeneratedResponse(
  provider: Provider,
  type: GenerationType,
  response: GenerateResponse,
  sourceResumeText: string,
  parsedJD: ParsedJobDescription,
  target: GuardLogTarget,
): GenerateResponse {
  const sourceEmails = new Set(
    extractMatches(sourceResumeText, EMAIL_PATTERN).map((email) =>
      email.toLowerCase(),
    ),
  );
  const generatedEmails = new Set(
    extractMatches(response.content, EMAIL_PATTERN).map((email) =>
      email.toLowerCase(),
    ),
  );
  const sourcePhones = new Set(
    extractMatches(sourceResumeText, PHONE_PATTERN).map((phone) =>
      phone.replace(/\D/g, ""),
    ),
  );
  const generatedPhones = new Set(
    extractMatches(response.content, PHONE_PATTERN).map((phone) =>
      phone.replace(/\D/g, ""),
    ),
  );
  const hasUnmatchedEmail = extractMatches(
    response.content,
    EMAIL_PATTERN,
  ).some((email) => !sourceEmails.has(email.toLowerCase()));
  const hasUnmatchedPhone = extractMatches(
    response.content,
    PHONE_PATTERN,
  ).some((phone) => !sourcePhones.has(phone.replace(/\D/g, "")));
  const sourceYears = new Set(extractMatches(sourceResumeText, YEAR_PATTERN));
  const generatedYears = new Set(extractMatches(response.content, YEAR_PATTERN));
  const hasUnmatchedResumeYear =
    type === "resume" &&
    [...generatedYears].some((year) => !sourceYears.has(year));
  const hasMissingResumeYear =
    type === "resume" &&
    [...sourceYears].some((year) => !generatedYears.has(year));
  const hasMissingResumeEmail =
    type === "resume" &&
    [...sourceEmails].some((email) => !generatedEmails.has(email));
  const hasMissingResumePhone =
    type === "resume" &&
    [...sourcePhones].some((phone) => !generatedPhones.has(phone));
  const generatedText = normalizeWhitespace(response.content).toLowerCase();
  const hasMissingSkill =
    type === "resume" &&
    extractSkills(sourceResumeText).some(
      (skill) => !generatedText.includes(normalizeWhitespace(skill).toLowerCase()),
    );
  const sourceAddresses = extractLabeledFacts(
    sourceResumeText,
    ADDRESS_FACT_PATTERN,
  );
  const generatedAddresses = extractLabeledFacts(
    response.content,
    ADDRESS_FACT_PATTERN,
  );
  const sourceEducation = extractCategoryFacts(
    sourceResumeText,
    EDUCATION_FACT_PATTERN,
    ["education", "academic background", "degrees"],
  );
  const generatedEducation = extractCategoryFacts(
    response.content,
    EDUCATION_FACT_PATTERN,
    ["education", "academic background", "degrees"],
  );
  const sourceCertifications = extractCategoryFacts(
    sourceResumeText,
    CERTIFICATION_FACT_PATTERN,
    ["certifications", "certificates", "licenses", "licences"],
  );
  const generatedCertifications = extractCategoryFacts(
    response.content,
    CERTIFICATION_FACT_PATTERN,
    ["certifications", "certificates", "licenses", "licences"],
  );
  const sourceAwards = extractCategoryFacts(
    sourceResumeText,
    AWARD_FACT_PATTERN,
    ["awards", "honors", "honours", "recognition"],
  );
  const generatedAwards = extractCategoryFacts(
    response.content,
    AWARD_FACT_PATTERN,
    ["awards", "honors", "honours", "recognition"],
  );
  const sourceLanguages = extractCategoryFacts(
    sourceResumeText,
    LANGUAGE_FACT_PATTERN,
    ["languages"],
  );
  const generatedLanguages = extractCategoryFacts(
    response.content,
    LANGUAGE_FACT_PATTERN,
    ["languages"],
  );
  const sourceSkills = extractSkillsFromText(sourceResumeText);
  const generatedSkills = extractSkillsFromText(response.content);
  const sourceEmployment = extractEmploymentFacts(sourceResumeText);
  const generatedEmployment = extractEmploymentFacts(response.content);
  const sourceNumbers = extractNumberFacts(sourceResumeText);
  const generatedNumbers = extractNumberFacts(response.content);
  const generatedTextNormalized = normalizeFact(response.content);
  const hasUnmatchedAddress =
    type === "resume" && hasUnmatchedFact(generatedAddresses, sourceResumeText);
  const hasUnmatchedEducation =
    type === "resume" && hasUnmatchedFact(generatedEducation, sourceResumeText);
  const hasUnmatchedCertification =
    type === "resume" &&
    hasUnmatchedFact(generatedCertifications, sourceResumeText);
  const hasUnmatchedSkill =
    type === "resume" &&
    generatedSkills.some(
      (skill) =>
        !sourceSkills.some(
          (sourceSkill) => normalizeFact(sourceSkill) === normalizeFact(skill),
        ),
    );
  const hasUnmatchedEmployer =
    type === "resume" &&
    hasUnmatchedFact(generatedEmployment.employers, sourceResumeText);
  const hasUnmatchedJobTitle =
    type === "resume" &&
    hasUnmatchedFact(generatedEmployment.jobTitles, sourceResumeText);
  const hasUnmatchedMetric =
    type === "resume" &&
    [...generatedNumbers].some((number) => !sourceNumbers.has(number));
  const hasUnmatchedAward =
    type === "resume" && hasUnmatchedFact(generatedAwards, sourceResumeText);
  const hasUnmatchedLanguage =
    type === "resume" && hasUnmatchedFact(generatedLanguages, sourceResumeText);
  const hasMissingAddress =
    type === "resume" &&
    sourceAddresses.some((address) => !generatedTextNormalized.includes(normalizeFact(address)));
  const hasMissingEducation =
    type === "resume" &&
    sourceEducation.some((fact) => !generatedTextNormalized.includes(normalizeFact(fact)));
  const hasMissingCertification =
    type === "resume" &&
    sourceCertifications.some((fact) => !generatedTextNormalized.includes(normalizeFact(fact)));
  const hasMissingEmployer =
    type === "resume" &&
    sourceEmployment.employers.some(
      (employer) => !generatedTextNormalized.includes(normalizeFact(employer)),
    );
  const hasMissingJobTitle =
    type === "resume" &&
    sourceEmployment.jobTitles.some(
      (jobTitle) => !generatedTextNormalized.includes(normalizeFact(jobTitle)),
    );
  const hasMissingMetric =
    type === "resume" &&
    [...sourceNumbers].some((number) => !generatedNumbers.has(number));
  const hasMissingAward =
    type === "resume" &&
    sourceAwards.some((fact) => !generatedTextNormalized.includes(normalizeFact(fact)));
  const hasMissingLanguage =
    type === "resume" &&
    sourceLanguages.some((fact) => !generatedTextNormalized.includes(normalizeFact(fact)));
  const company = normalizeWhitespace(parsedJD.company ?? "").toLowerCase();
  const hasMissingCompany =
    type === "coverLetter" &&
    company.length > 0 &&
    !generatedText.includes(company);
  const hasCoverLetterPlaceholder =
    type === "coverLetter" &&
    BRACKETED_PLACEHOLDER_PATTERN.test(response.content);

  const reason: GeneratedResponseGuardReason | undefined =
    hasUnmatchedEmail
      ? "unmatched_email"
      : hasUnmatchedPhone
        ? "unmatched_phone"
        : hasCoverLetterPlaceholder
          ? "cover_letter_placeholder"
          : hasMissingCompany
            ? "cover_letter_missing_company"
            : hasMissingResumeYear
              ? "resume_missing_year"
              : hasMissingResumeEmail
                ? "resume_missing_email"
                : hasMissingResumePhone
                  ? "resume_missing_phone"
                  : hasMissingSkill
                    ? "resume_missing_skill"
                      : hasUnmatchedResumeYear
                        ? "unmatched_year"
                        : hasUnmatchedAddress
                          ? "unmatched_address"
                          : hasUnmatchedEducation
                            ? "unmatched_education"
                            : hasUnmatchedCertification
                              ? "unmatched_certification"
                              : hasUnmatchedSkill
                                ? "unmatched_skill"
                                : hasUnmatchedEmployer
                                  ? "unmatched_employer"
                                  : hasUnmatchedJobTitle
                                    ? "unmatched_job_title"
                                    : hasUnmatchedMetric
                                      ? "unmatched_metric"
                                      : hasUnmatchedAward
                                        ? "unmatched_award"
                                        : hasUnmatchedLanguage
                                          ? "unmatched_language"
                                          : hasMissingAddress
                                            ? "resume_missing_address"
                                            : hasMissingEducation
                                              ? "resume_missing_education"
                                              : hasMissingCertification
                                                ? "resume_missing_certification"
                                                : hasMissingEmployer
                                                  ? "resume_missing_employer"
                                                  : hasMissingJobTitle
                                                    ? "resume_missing_job_title"
                                                    : hasMissingMetric
                                                      ? "resume_missing_metric"
                                                      : hasMissingAward
                                                        ? "resume_missing_award"
                                                        : hasMissingLanguage
                                                          ? "resume_missing_language"
                                                          : undefined;

  if (reason) {
    logProviderFailure(
      {
        warn(fields, message) {
          target.warn(fields, `${message} ${JSON.stringify({ reason })}`);
        },
      },
      {
        operation: "generate",
        classification: "malformed_response",
        statusCode: 502,
      },
    );
    const error = providerError(provider, "malformed_response", false);
    generatedGuardRejectionReasons.set(error, reason);
    throw error;
  }

  return response;
}

/**
 * Generated drafts are user-facing prose, so providers may return useful
 * content without honoring the requested JSON envelope. Prefer the envelope
 * when present, accept fenced or surrounding JSON, and otherwise normalize
 * non-JSON prose into the canonical response shape. Inputs that look like
 * broken JSON remain malformed instead of being silently saved as a draft.
 */
export function parseGeneratedContent(
  provider: Provider,
  type: GenerationType,
  content: string,
  sourceResumeText: string,
  parsedJD: ParsedJobDescription,
  options: GeneratedContentOptions = {},
): GenerateResponse {
  const target = options.logger ?? logger;
  const trimmed = content.trim();
  const structured = parseJsonCandidate(trimmed);
  if (structured.kind === "parsed") {
    const parsed = GenerateResponseSchema.safeParse(structured.value);
    if (parsed.success) {
      return guardGeneratedResponse(
        provider,
        type,
        parsed.data,
        sourceResumeText,
        parsedJD,
        target,
      );
    }
    const generatedText = generatedTextFromValue(structured.value, type);
    if (generatedText) {
      return guardGeneratedResponse(
        provider,
        type,
        { type, content: generatedText },
        sourceResumeText,
        parsedJD,
        target,
      );
    }
    throw providerError(provider, "malformed_response", false);
  }
  if (structured.kind === "plain") {
    const parsed = GenerateResponseSchema.safeParse({
      type,
      content: structured.content,
    });
    if (parsed.success) {
      return guardGeneratedResponse(
        provider,
        type,
        parsed.data,
        sourceResumeText,
        parsedJD,
        target,
      );
    }
    throw providerError(provider, "malformed_response", false);
  }
  if (structured.kind !== "none") {
    throw providerError(provider, "malformed_response", false);
  }

  if (/^[\[{`]/.test(trimmed)) {
    throw providerError(provider, "malformed_response", false);
  }

  const parsed = GenerateResponseSchema.safeParse({
    type,
    content: trimmed,
  });
  if (!parsed.success) {
    throw providerError(provider, "malformed_response", false);
  }
  return guardGeneratedResponse(
    provider,
    type,
    parsed.data,
    sourceResumeText,
    parsedJD,
    target,
  );
}

const GUARD_RETRY_FEEDBACK: Record<GeneratedResponseGuardReason, string> = {
  unmatched_email:
    "A previous draft was rejected because it included an email address that is not in the source resume. Use only contact details present in the source resume.",
  unmatched_phone:
    "A previous draft was rejected because it included a phone number that is not in the source resume. Use only contact details present in the source resume.",
  unmatched_year:
    "A previous resume was rejected because it included a year not present in the source resume. Use only source dates and years.",
  unmatched_address:
    "A previous resume was rejected because it included an address not present in the source resume. Use only a source address.",
  unmatched_education:
    "A previous resume was rejected because it included an education or school detail not present in the source resume. Use only source education details.",
  unmatched_certification:
    "A previous resume was rejected because it included a certification not present in the source resume. Use only source certifications.",
  unmatched_skill:
    "A previous resume was rejected because it included a skill not listed in the source resume. Use only source Skills items.",
  unmatched_employer:
    "A previous resume was rejected because it included an employer not present in the source resume. Use only source employment history.",
  unmatched_job_title:
    "A previous resume was rejected because it included a job title not present in the source resume. Use only source job titles.",
  unmatched_metric:
    "A previous resume was rejected because it included a number not present in the source resume. Use only source numbers and metrics.",
  unmatched_award:
    "A previous resume was rejected because it included an award not present in the source resume. Use only source awards.",
  unmatched_language:
    "A previous resume was rejected because it included a language detail not present in the source resume. Use only source language details.",
  cover_letter_placeholder:
    "A previous cover letter was rejected because it contained a bracketed placeholder. Remove placeholders and use only information supported by the request.",
  cover_letter_missing_company:
    "A previous cover letter was rejected because it did not name the parsed hiring company. Name the parsed company as the application target.",
  resume_missing_year:
    "A previous resume was rejected because it omitted a year from the source resume. Include every source year exactly as written.",
  resume_missing_email:
    "A previous resume was rejected because it omitted the source email. Include the source email exactly as written.",
  resume_missing_phone:
    "A previous resume was rejected because it omitted the source phone number. Include the source phone number exactly as written.",
  resume_missing_skill:
    "A previous resume was rejected because it omitted a skill from the source resume. Include every source Skills item exactly as written.",
  resume_missing_address:
    "A previous resume was rejected because it omitted a source address. Keep each source address in the draft.",
  resume_missing_education:
    "A previous resume was rejected because it omitted source education details. Keep each source degree and school detail in the draft.",
  resume_missing_certification:
    "A previous resume was rejected because it omitted a source certification. Keep each source certification in the draft.",
  resume_missing_employer:
    "A previous resume was rejected because it omitted a source employer. Keep each source employer in the draft.",
  resume_missing_job_title:
    "A previous resume was rejected because it omitted a source job title. Keep each source job title in the draft.",
  resume_missing_metric:
    "A previous resume was rejected because it omitted a source number or metric. Keep each source number and metric in the draft.",
  resume_missing_award:
    "A previous resume was rejected because it omitted a source award. Keep each source award in the draft.",
  resume_missing_language:
    "A previous resume was rejected because it omitted a source language detail. Keep each source language detail in the draft.",
};

const generatedGuardRejectionReasons = new WeakMap<
  object,
  GeneratedResponseGuardReason
>();

function guardReasonFromError(
  error: unknown,
  provider: Provider,
): GeneratedResponseGuardReason | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const parsed = ProviderErrorSchema.safeParse(error);
  if (!parsed.success || parsed.data.provider !== provider) {
    return undefined;
  }
  return generatedGuardRejectionReasons.get(error);
}

export async function generateWithGuardRetry(
  provider: Provider,
  request: GuardedGenerationRequest,
  requestContent: (retryFeedback?: string) => Promise<string>,
  options: GeneratedContentOptions = {},
): Promise<GenerateResponse> {
  const parse = (content: string) =>
    parseGeneratedContent(
      provider,
      request.type,
      content,
      request.resumeText,
      request.parsedJD,
      options,
    );
  const initialContent = await requestContent();

  try {
    return parse(initialContent);
  } catch (error: unknown) {
    const reason = guardReasonFromError(error, provider);
    if (!reason) throw error;
    const retryContent = await requestContent(GUARD_RETRY_FEEDBACK[reason]);
    return parse(retryContent);
  }
}

export function operationInstruction(
  operation: string,
  generationType?: GenerationType,
  retryFeedback?: string,
): string {
  const prefix =
    `You are the ${operation} operation for a resume tailoring tool. ` +
    "Return only a JSON object matching the requested schema.";

  if (operation !== "tailored content generator") {
    if (operation === "job description parser") {
      return (
        `${prefix} Include company as the hiring organization, exactly as ` +
        "the posting names it, and roleTitle as the role title, exactly as " +
        "the posting names it. No returned field may be an empty string except " +
        "company and roleTitle, which may be empty when the posting does not " +
        "name them. Industry and seniorityLevel are required classifications: " +
        "give your best classification from the posting text for each. Do not " +
        "include markdown outside JSON string values."
      );
    }
    return `${prefix} Do not include markdown outside JSON string values.`;
  }

  if (generationType === "resume") {
    return (
      `${prefix} The content value must be a clean Markdown resume embedded ` +
      "inside the JSON string. Use ## headings for major sections and ### " +
      "headings for each experience, project, or education entry. Put one " +
      "accomplishment per `-` bullet on its own line, separate every block " +
      "with a blank line, and keep the contact header readable. Use only facts " +
      "present in the source resume input; the job description is targeting " +
      "context only, never a source of candidate facts. Never add contact " +
      "details (email, phone, address, or links), skills or tools named only in " +
      "the job description, education entries of any kind when the source has " +
      "none, or employers, job titles, dates, credentials, certifications, or " +
      "metrics that are not in the source. A section absent from the source " +
      "stays absent. Anything the posting wants that the source lacks is a gap " +
      "for ATS analysis; never fill that gap. Keep the candidate's source facts " +
      "and order; do not invent, delete, or reorder content. Every date, year, " +
      "contact line, and skill in the source resume must stay in the draft. A role whose end " +
      "date is in the past is a former role: refer to it in the past tense, " +
      "never as the candidate's current role. Only a role the source marks as " +
      "Present or current may be described as current. " +
      "Do not use tables, HTML, or a Markdown code fence around the JSON or content." +
      (retryFeedback ? ` ${retryFeedback}` : "")
    );
  }

  return (
    `${prefix} The content value must be a readable cover letter in Markdown ` +
    "with distinct paragraphs separated by blank lines. Do not use resume " +
    "section headings, tables, HTML, or a Markdown code fence around the JSON " +
    "or content. Use only facts present in the source resume input; the job " +
    "description is targeting context only, never a source of candidate facts. " +
    "Never add contact details (email, phone, address, or links), skills or " +
    "tools named only in the job description, education entries of any kind " +
    "when the source has none, or employers, job titles, dates, credentials, " +
    "certifications, or metrics that are not in the source. A section absent " +
    "from the source stays absent. Anything the posting wants that the source " +
      "lacks is a gap for ATS analysis; never fill that gap. Use `parsedJD.company` " +
      "and `parsedJD.roleTitle` as the only application target. Companies in " +
      "the source resume are the candidate's past employers and must never be " +
      "the letter's target. If `parsedJD.company` is absent or empty, name no " +
      "company as the target; if `parsedJD.roleTitle` is absent or empty, do not " +
      "invent a role title. Never " +
    "include a bracketed placeholder; if either value is absent, write the " +
    "sentence without it. A role whose end date is in the past is a former " +
    "role: refer to it in the past tense, never as the candidate's current " +
    "role. Only a role the source marks as Present or current may be described " +
    `as current.${retryFeedback ? ` ${retryFeedback}` : ""}`
  );
}

export function operationPrompt(
  operation: string,
  input: unknown,
  generationType?: GenerationType,
  retryFeedback?: string,
): string {
  return (
    `${operationInstruction(operation, generationType, retryFeedback)}\n` +
    JSON.stringify(input)
  );
}