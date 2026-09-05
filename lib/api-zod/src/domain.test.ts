import assert from "node:assert/strict";
import test from "node:test";
import {
  AtsCheckRequestSchema,
  AtsReportSchema,
  GenerateRequestSchema,
  GeneratedContentSchema,
  ParseJobDescriptionRequestSchema,
  ParsedJobDescriptionSchema,
  ProfileSchema,
  ProviderErrorSchema,
  SafeErrorResponseSchema,
} from "./domain";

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