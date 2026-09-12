import assert from "node:assert/strict";
import test from "node:test";
import type { AtsCheckRequest as GeneratedAtsCheckRequest } from "./generated/types/atsCheckRequest";
import type { AtsReport as GeneratedAtsReport } from "./generated/types/atsReport";
import type { GeneratedContent as GeneratedGeneratedContent } from "./generated/types/generatedContent";
import type { ParseJobDescriptionRequest as GeneratedParseJobDescriptionRequest } from "./generated/types/parseJobDescriptionRequest";
import type { ParsedJobDescription as GeneratedParsedJobDescription } from "./generated/types/parsedJobDescription";
import type { SafeErrorResponse as GeneratedSafeErrorResponse } from "./generated/types/safeErrorResponse";
import {
  AtsCheckRequestSchema,
  AtsReportSchema,
  GenerateRequestSchema,
  GeneratedContentSchema,
  ParseJobDescriptionRequestSchema,
  ParsedJobDescriptionSchema,
  ProfileSchema,
  ProviderErrorCodeSchema,
  ProviderFixtureModeSchema,
  ProviderErrorSchema,
  PROVIDER_ERROR_MESSAGES,
  ResumePasteInputSchema,
  ResumeSchema,
  SafeErrorResponseSchema,
  normalizeResumeText,
  type ProviderErrorCode,
  type ProviderFixtureMode,
} from "@workspace/api-zod";
import type {
  AtsCheckRequest,
  AtsReport,
  GeneratedContent,
  ParseJobDescriptionRequest,
  ParsedJobDescription,
  SafeErrorResponse,
} from "@workspace/api-zod";

type Equal<Left, Right> =
  (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2
    ? true
    : false;
type Assert<T extends true> = T;

// These assertions intentionally compare generated OpenAPI model types with
// the canonical runtime contracts. A schema or generator change that drifts
// one of these wire contracts fails typecheck before callers observe it.
type GeneratedContractsMatchRuntime = [
  Assert<
    Equal<GeneratedParseJobDescriptionRequest, ParseJobDescriptionRequest>
  >,
  Assert<Equal<GeneratedAtsCheckRequest, AtsCheckRequest>>,
  Assert<Equal<GeneratedParsedJobDescription, ParsedJobDescription>>,
  Assert<Equal<GeneratedGeneratedContent, GeneratedContent>>,
  Assert<Equal<GeneratedAtsReport, AtsReport>>,
  Assert<Equal<GeneratedSafeErrorResponse, SafeErrorResponse>>,
];

const generatedContractsMatchRuntime: GeneratedContractsMatchRuntime = [
  true,
  true,
  true,
  true,
  true,
  true,
];

const serverProviderErrorCodes = [
  "configuration_error",
  "timeout",
  "rate_limited",
  "upstream_error",
  "malformed_response",
  "refused",
] as const satisfies readonly ProviderErrorCode[];

const serverProviderFixtureModes = [
  "success",
  "retryable-error",
  "configuration-error",
  "refused",
  "timeout",
  "rate-limited",
  "slow",
  "malformed-response",
] as const satisfies readonly ProviderFixtureMode[];

const timestamp = "2026-09-05T12:00:00.000Z";

const parsedJobDescription = {
  requiredKeywords: ["TypeScript"],
  preferredKeywords: ["React"],
  industry: "Technology",
  seniorityLevel: "Senior",
};

const profile = {
  id: "profile-1",
  name: "Alex Candidate",
  skills: ["TypeScript"],
  workHistory: [
    {
      company: "Example Co",
      title: "Engineer",
      bullets: ["Built a product"],
    },
  ],
  achievements: ["Improved reliability"],
  education: [
    {
      institution: "Example University",
      degree: "B.S.",
      field: "Computer Science",
    },
  ],
  createdAt: timestamp,
  updatedAt: timestamp,
};

test("accepts the shared product records", () => {
  assert.doesNotThrow(() => ProfileSchema.parse(profile));
  assert.doesNotThrow(() =>
    ResumeSchema.parse({
      id: "resume-1",
      profileId: profile.id,
      rawText: "A pasted resume",
      source: "paste",
      createdAt: timestamp,
    }),
  );
  assert.doesNotThrow(() =>
    ParsedJobDescriptionSchema.parse(parsedJobDescription),
  );
  assert.doesNotThrow(() =>
    AtsReportSchema.parse({
      matchScore: 75,
      missingCritical: [],
      missingPreferred: ["React"],
      inferredIndustryGaps: [],
    }),
  );
});

test("normalizes pasted resume whitespace without flattening its structure", () => {
  assert.equal(
    normalizeResumeText(
      "  Alex Candidate\r\n\r\n\r\n\tEngineer  \r\n\r\nBuilt products  ",
    ),
    "Alex Candidate\n\nEngineer\n\nBuilt products",
  );
  assert.deepEqual(
    ResumePasteInputSchema.parse({
      profileId: "profile-1",
      rawText: "  Resume\r\ntext  ",
    }),
    { profileId: "profile-1", rawText: "Resume\ntext" },
  );
});

test("rejects empty and oversized pasted resumes while allowing unassigned intake", () => {
  assert.throws(() =>
    ResumePasteInputSchema.parse({ profileId: "profile-1", rawText: " \n\t " }),
  );
  assert.throws(() =>
    ResumePasteInputSchema.parse({
      profileId: "profile-1",
      rawText: "x".repeat(100_001),
    }),
  );
  assert.deepEqual(ResumePasteInputSchema.parse({ rawText: "Resume" }), {
    rawText: "Resume",
  });
});

test("rejects malformed requests and unsupported enum values", () => {
  assert.throws(() =>
    ParseJobDescriptionRequestSchema.parse({
      jdText: "   ",
      provider: "openai",
      apiKey: "secret",
    }),
  );
  assert.throws(() =>
    GenerateRequestSchema.parse({
      type: "cover-letter",
      profile,
      parsedJD: parsedJobDescription,
      provider: "unknown",
      apiKey: "secret",
    }),
  );
  assert.throws(() =>
    AtsCheckRequestSchema.parse({
      generatedContent: "Generated content",
      parsedJD: parsedJobDescription,
      provider: "openai",
      apiKey: "secret",
      unexpected: true,
    }),
  );
});

test("accepts generation requests with an explicit empty Persona context", () => {
  assert.doesNotThrow(() =>
    GenerateRequestSchema.parse({
      type: "resume",
      profile: null,
      resumeText: "A resume without a Persona",
      parsedJD: parsedJobDescription,
      provider: "openai",
      apiKey: "secret",
    }),
  );
  assert.doesNotThrow(() =>
    GenerateRequestSchema.parse({
      type: "coverLetter",
      resumeText: "A resume without a Persona",
      parsedJD: parsedJobDescription,
      provider: "openai",
      apiKey: "secret",
    }),
  );
});

test("rejects scores outside the documented 0 to 100 bounds", () => {
  assert.throws(() =>
    AtsReportSchema.parse({
      matchScore: 101,
      missingCritical: [],
      missingPreferred: [],
      inferredIndustryGaps: [],
    }),
  );
  assert.throws(() =>
    AtsReportSchema.parse({
      matchScore: -1,
      missingCritical: [],
      missingPreferred: [],
      inferredIndustryGaps: [],
    }),
  );
});

test("rejects malformed normalized provider responses", () => {
  assert.throws(() =>
    GeneratedContentSchema.parse({ type: "resume", content: "" }),
  );
  assert.throws(() =>
    ProviderErrorSchema.parse({
      code: "malformed_response",
      message: "Provider returned invalid JSON",
      provider: "openai",
      retryable: false,
      rawResponse: { secret: "must not cross the boundary" },
    }),
  );
});

test("safe errors have a stable, non-sensitive envelope", () => {
  assert.doesNotThrow(() =>
    SafeErrorResponseSchema.parse({
      error: {
        code: "validation_error",
        message: "The request was invalid.",
        requestId: "request-1",
      },
    }),
  );
  assert.throws(() =>
    SafeErrorResponseSchema.parse({
      error: {
        code: "internal_error",
        message: "Internal error",
        stack: "secret implementation detail",
      },
    }),
  );
});

test("generated OpenAPI types match the runtime contracts", () => {
  assert.deepEqual(generatedContractsMatchRuntime, [
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
});

test("keeps the public provider contract aligned with API server consumers", () => {
  assert.deepEqual(ProviderErrorCodeSchema.options, serverProviderErrorCodes);
  assert.deepEqual(
    Object.keys(PROVIDER_ERROR_MESSAGES),
    serverProviderErrorCodes,
  );
  assert.deepEqual(
    ProviderFixtureModeSchema.options,
    serverProviderFixtureModes,
  );
});
