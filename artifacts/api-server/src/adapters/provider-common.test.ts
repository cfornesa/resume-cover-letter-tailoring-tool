import assert from "node:assert/strict";
import test from "node:test";
import {
  ParsedJobDescriptionSchema,
  type ParsedJobDescription,
} from "@workspace/api-zod";
import type { ProviderFailureDiagnosticEvent } from "../lib/logger";
import { providerError } from "./errors";
import {
  generateWithGuardRetry,
  ParsedJobDescriptionProviderResponseSchema,
  operationInstruction,
  operationPrompt,
  parseGeneratedContent,
  parseStructured,
} from "./provider-common";

const SOURCE_RESUME =
  "Ava Carter\nEmail: ava@example.com\nPhone: (212) 555-0148";
const SOURCE_PARSED_JD: ParsedJobDescription = {
  requiredKeywords: [],
  preferredKeywords: [],
  industry: "Technology",
  seniorityLevel: "Mid-level",
};
const PARSE_SCHEMA_FIXTURE = {
  requiredKeywords: ["SQL"],
  preferredKeywords: [],
  industry: "Healthcare",
  seniorityLevel: "Mid-level",
};
const noOpGuardLogger = {
  warn(_fields: ProviderFailureDiagnosticEvent, _message: string) {},
};

function parseDraft(
  type: "resume" | "coverLetter",
  content: string,
  sourceResumeText = SOURCE_RESUME,
  parsedJD: ParsedJobDescription = SOURCE_PARSED_JD,
  target: typeof noOpGuardLogger = noOpGuardLogger,
) {
  return parseGeneratedContent(
    "openai",
    type,
    JSON.stringify({ type, content }),
    sourceResumeText,
    parsedJD,
    { logger: target },
  );
}

function assertMalformedDraft(
  action: (target: typeof noOpGuardLogger) => unknown,
  expectedGuardReason?: string,
) {
  const logs: Array<{
    fields: ProviderFailureDiagnosticEvent;
    message: string;
  }> = [];
  const target = {
    warn(fields: ProviderFailureDiagnosticEvent, message: string) {
      logs.push({ fields, message });
    },
  };
  assert.throws(() => action(target), (error: unknown) => {
    if (typeof error !== "object" || error === null) return false;
    assert.equal((error as { code?: unknown }).code, "malformed_response");
    assert.equal((error as { retryable?: unknown }).retryable, false);
    return true;
  });
  if (expectedGuardReason) {
    assert.equal(logs.length, 1);
    assert.match(
      logs[0]!.message,
      new RegExp(`"reason":"${expectedGuardReason}"`),
    );
  }
  return logs;
}

function parseProviderJobDescription(
  raw: unknown,
  logger?: {
    warn(fields: ProviderFailureDiagnosticEvent, message: string): void;
  },
) {
  return parseStructured(
    "mistral",
    JSON.stringify(raw),
    ParsedJobDescriptionProviderResponseSchema,
    {
      operation: "parse-jd",
      ...(logger ? { logger } : {}),
    },
  );
}

test("generation instructions require structured Markdown resumes", () => {
  const instruction = operationInstruction("tailored content generator", "resume");

  assert.match(instruction, /content value must be a clean Markdown resume/);
  assert.match(instruction, /## headings/);
  assert.match(instruction, /### headings/);
  assert.match(instruction, /one accomplishment per `-` bullet/);
  assert.match(instruction, /Do not use tables, HTML/);
  assert.match(instruction, /Use only facts present in the source resume input/);
  assert.match(instruction, /job description is targeting context only/);
  assert.match(instruction, /skills or tools named only in the job description/);
  assert.match(instruction, /education entries of any kind when the source has none/);
  assert.match(instruction, /A section absent from the source stays absent/);
  assert.match(instruction, /A role whose end date is in the past is a former role/);
  assert.match(
    instruction,
    /Only a role the source marks as Present or current may be described as current/,
  );
  assert.match(
    instruction,
    /Every date, year, contact line, and skill in the source resume must stay in the draft/,
  );
  assert.doesNotMatch(instruction, /Do not include markdown outside JSON/);
  const feedback =
    "A previous draft was rejected because it omitted a year from the source resume.";
  assert.equal(
    operationInstruction("tailored content generator", "resume", feedback),
    `${instruction} ${feedback}`,
  );
});

test("generation instructions keep cover letters paragraph-oriented", () => {
  const prompt = operationPrompt(
    "tailored content generator",
    { schema: { type: "coverLetter", content: "string" } },
    "coverLetter",
  );

  assert.match(prompt, /readable cover letter/);
  assert.match(prompt, /distinct paragraphs separated by blank lines/);
  assert.match(prompt, /Do not use resume section headings/);
  assert.match(prompt, /Use only facts present in the source resume input/);
  assert.match(prompt, /skills or tools named only in the job description/);
  assert.match(prompt, /education entries of any kind when the source has none/);
  assert.match(prompt, /Never include a bracketed placeholder/);
  assert.match(prompt, /if either value is absent, write the sentence without it/);
  assert.match(prompt, /`parsedJD\.company` and `parsedJD\.roleTitle` as the only application target/);
  assert.match(prompt, /source resume are the candidate's past employers/);
  assert.match(prompt, /If `parsedJD\.company` is absent or empty, name no company as the target/);
  assert.match(prompt, /A role whose end date is in the past is a former role/);
  assert.match(
    prompt,
    /Only a role the source marks as Present or current may be described as current/,
  );
  assert.match(prompt, /"schema"/);
});

test("non-generation instructions remain JSON-only", () => {
  const instruction = operationInstruction("job description parser");

  assert.match(instruction, /Return only a JSON object/);
  assert.match(instruction, /Include company as the hiring organization/);
  assert.match(instruction, /roleTitle as the role title/);
  assert.match(instruction, /No returned field may be an empty string except/);
  assert.match(instruction, /company and roleTitle, which may be empty when the posting does not name them/);
  assert.match(instruction, /Industry and seniorityLevel are required classifications/);
  assert.match(instruction, /give your best classification from the posting text for each/);
  assert.match(instruction, /Do not include markdown outside JSON string values/);
});

test("generated drafts reject email addresses absent from the source resume", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Email: fabricated@example.com",
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "unmatched_email",
  );
});

test("generated drafts reject phone numbers absent from the source resume", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Email: ava@example.com\nPhone: (312) 555-0199",
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "unmatched_phone",
  );
});

test("generated drafts accept a source phone with different punctuation", () => {
  const result = parseDraft(
    "resume",
    "Phone: 212.555 0148",
    "Phone: (212) 555-0148",
  );

  assert.equal(result.content, "Phone: 212.555 0148");
});

test("cover letters reject bracketed placeholders", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "coverLetter",
        "Dear [Company Name],",
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "cover_letter_placeholder",
  );
});

test("generated drafts accept contact details found in the source resume", () => {
  const result = parseDraft(
    "resume",
    "Email: ava@example.com\nPhone: 212-555-0148",
  );

  assert.equal(result.type, "resume");
});


test("cover letters pass when they contain the parsed posting company", () => {
  const result = parseDraft(
    "coverLetter",
    "Dear NORTHWIND\n  HEALTH hiring team,",
    SOURCE_RESUME,
    { ...SOURCE_PARSED_JD, company: "Northwind   Health" },
  );

  assert.match(result.content, /NORTHWIND/);
});

test("cover letters reject a missing parsed posting company", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "coverLetter",
        "Dear Hiring Team,",
        SOURCE_RESUME,
        { ...SOURCE_PARSED_JD, company: "Northwind Health" },
        target,
      ),
    "cover_letter_missing_company",
  );
});

test("cover letters skip the company guard when parsed company is absent", () => {
  const result = parseDraft("coverLetter", "Dear Hiring Team,");

  assert.equal(result.content, "Dear Hiring Team,");
});

test("resumes pass when they retain every source year", () => {
  const result = parseDraft(
    "resume",
    "Experience: 2019, 2024",
    "Experience: 2019–2024",
  );

  assert.equal(result.content, "Experience: 2019, 2024");
});

test("resumes reject a missing source year", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Experience: 2019",
        "Experience: 2019–2024",
        SOURCE_PARSED_JD,
        target,
      ),
    "resume_missing_year",
  );
});

test("resumes reject a missing source email", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Phone: 212-555-0148",
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "resume_missing_email",
  );
});

test("resumes reject a missing source phone", () => {
  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Email: ava@example.com",
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "resume_missing_phone",
  );
});

test("resumes pass when they retain every source Skills item", () => {
  const source =
    "Jordan Smith\nSkills:\n- SQL\n- Power BI\n- Excel\nExperience:\n2020–2024";
  const result = parseDraft(
    "resume",
    "Skills: SQL, Power BI, Excel\nExperience: 2020, 2024",
    source,
  );

  assert.equal(result.type, "resume");
});

test("resumes reject a missing source Skills item", () => {
  const source =
    "Jordan Smith\n## Skills:\n- SQL\n- Power BI\n- Excel\n## Experience\n2020–2024";

  assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        "Skills: SQL, Power BI\nExperience: 2020, 2024",
        source,
        SOURCE_PARSED_JD,
        target,
      ),
    "resume_missing_skill",
  );
});

test("resumes without a Skills section skip skills retention", () => {
  const source = "Jordan Smith\nExperience\n2020–2024";
  const result = parseDraft(
    "resume",
    "Jordan Smith\nExperience\n2020, 2024",
    source,
  );

  assert.equal(result.type, "resume");
});

const unsupportedResumeFactCases = [
  {
    label: "an address",
    content: `${SOURCE_RESUME}\nAdded address: 48 Willow Lane`,
    reason: "unmatched_address",
  },
  {
    label: "a degree",
    content: `${SOURCE_RESUME}\nEducation: Bachelor of Arts in Visual Communication`,
    reason: "unmatched_education",
  },
  {
    label: "a school",
    content: `${SOURCE_RESUME}\nSchool: North Fern College`,
    reason: "unmatched_education",
  },
  {
    label: "a certification",
    content: `${SOURCE_RESUME}\nCertification: Certified Billing Professional`,
    reason: "unmatched_certification",
  },
  {
    label: "an unlisted skill",
    content: `${SOURCE_RESUME}\n## Skills\n- Kubernetes`,
    reason: "unmatched_skill",
  },
  {
    label: "an employer",
    content: `${SOURCE_RESUME}\nAdditional employer: Silver Orchard Group`,
    reason: "unmatched_employer",
  },
  {
    label: "a job title",
    content: `${SOURCE_RESUME}\nAdditional job title: Chief Financial Officer`,
    reason: "unmatched_job_title",
  },
  {
    label: "a numeric metric",
    content: `${SOURCE_RESUME}\nAdditional result: increased throughput by 38 percent`,
    reason: "unmatched_metric",
  },
  {
    label: "an award",
    content: `${SOURCE_RESUME}\nAward: Regional Guest Experience Prize`,
    reason: "unmatched_award",
  },
  {
    label: "a language claim",
    content: `${SOURCE_RESUME}\nLanguage: Fluent in Portuguese`,
    reason: "unmatched_language",
  },
  {
    label: "a year absent from the source",
    content: `${SOURCE_RESUME}\nExperience: 2018–2024`,
    reason: "unmatched_year",
  },
] as const;

for (const factCase of unsupportedResumeFactCases) {
  test(`resumes reject ${factCase.label} absent from the source`, () => {
    assertMalformedDraft(
      (target) =>
        parseDraft(
          "resume",
          factCase.content,
          SOURCE_RESUME,
          SOURCE_PARSED_JD,
          target,
        ),
      factCase.reason,
    );
  });
}

const missingSourceFactCases = [
  {
    label: "an address",
    source: `${SOURCE_RESUME}\nAddress: 48 Willow Lane`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_address",
  },
  {
    label: "education",
    source: `${SOURCE_RESUME}\n## Education\nBachelor of Arts — North Fern College`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_education",
  },
  {
    label: "a certification",
    source: `${SOURCE_RESUME}\nCertification: Certified Billing Professional`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_certification",
  },
  {
    label: "an employer",
    source: `${SOURCE_RESUME}\n## Experience\n2018–2020 — Cedar Desk, records clerk; sorted files`,
    draft: `${SOURCE_RESUME}\nYears: 2018, 2020\nJob title: records clerk`,
    reason: "resume_missing_employer",
  },
  {
    label: "a job title",
    source: `${SOURCE_RESUME}\n## Experience\n2018–2020 — Cedar Desk, records clerk; sorted files`,
    draft: `${SOURCE_RESUME}\nEmployer: Cedar Desk\nYears: 2018, 2020`,
    reason: "resume_missing_job_title",
  },
  {
    label: "a numeric metric",
    source: `${SOURCE_RESUME}\nAdditional result: processed 12 reports`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_metric",
  },
  {
    label: "an award",
    source: `${SOURCE_RESUME}\nAward: Regional Guest Experience Prize`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_award",
  },
  {
    label: "a language detail",
    source: `${SOURCE_RESUME}\nLanguage: French`,
    draft: SOURCE_RESUME,
    reason: "resume_missing_language",
  },
] as const;

for (const factCase of missingSourceFactCases) {
  test(`resumes reject drafts that omit source ${factCase.label}`, () => {
    assertMalformedDraft(
      (target) =>
        parseDraft(
          "resume",
          factCase.draft,
          factCase.source,
          SOURCE_PARSED_JD,
          target,
        ),
      factCase.reason,
    );
  });
}

test("resumes accept source-supported structured facts across the new checks", () => {
  const source = [
    "Jordan Vale",
    "Email: jordan.vale@example.test",
    "Phone: (212) 555-0133",
    "Address: 48 Willow Lane",
    "Experience: 2018–2022 — Cedar Desk, records clerk; sorted files",
    "Education: Bachelor of Arts — North Fern College",
    "Certification: Certified Billing Professional",
    "Additional result: processed 12 reports",
    "Award: Regional Guest Experience Prize",
    "Language: French",
    "Skills:",
    "- Excel",
  ].join("\n");
  const result = parseDraft("resume", source, source);

  assert.equal(result.content, source);
});

test("generated guard logging includes only the reason, not draft text", () => {
  const marker = "PRIVATE_REJECTED_DRAFT_MARKER";

  const logs = assertMalformedDraft(
    (target) =>
      parseDraft(
        "resume",
        `${marker}\nEmail: fabricated@example.com`,
        SOURCE_RESUME,
        SOURCE_PARSED_JD,
        target,
      ),
    "unmatched_email",
  );

  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0]?.fields, {
    event: "provider_failure",
    operation: "generate",
    classification: "malformed_response",
    statusCode: 502,
  });
  assert.match(logs[0]!.message, /"reason":"unmatched_email"/);
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(marker));
});

test("a corrected guard retry succeeds and feeds back the rejection reason", async () => {
  const logs: Array<{
    fields: ProviderFailureDiagnosticEvent;
    message: string;
  }> = [];
  const testLogger = {
    warn(fields: ProviderFailureDiagnosticEvent, message: string) {
      logs.push({ fields, message });
    },
  };
  const responses = [
    JSON.stringify({ type: "resume", content: "Ava Carter" }),
    JSON.stringify({
      type: "resume",
      content: "Ava Carter\nEmail: ava@example.com\nPhone: (212) 555-0148",
    }),
  ];
  const feedback: Array<string | undefined> = [];

  const result = await generateWithGuardRetry(
    "openai",
    {
      type: "resume",
      resumeText: SOURCE_RESUME,
      parsedJD: SOURCE_PARSED_JD,
    },
    async (retryFeedback) => {
      feedback.push(retryFeedback);
      return responses.shift()!;
    },
    { logger: testLogger },
  );

  assert.deepEqual(result, {
    type: "resume",
    content: "Ava Carter\nEmail: ava@example.com\nPhone: (212) 555-0148",
  });
  assert.equal(feedback.length, 2);
  assert.equal(feedback[0], undefined);
  assert.match(feedback[1]!, /omitted the source email/);
  assert.equal(logs.length, 1);
  assert.match(logs[0]!.message, /"reason":"resume_missing_email"/);
});

test("cover-letter guard rejections also receive exactly one corrective retry", async () => {
  const feedback: Array<string | undefined> = [];
  const responses = [
    JSON.stringify({
      type: "coverLetter",
      content: "Dear Hiring Team,",
    }),
    JSON.stringify({
      type: "coverLetter",
      content: "Dear Northwind Health hiring team,",
    }),
  ];

  const result = await generateWithGuardRetry(
    "anthropic",
    {
      type: "coverLetter",
      resumeText: SOURCE_RESUME,
      parsedJD: { ...SOURCE_PARSED_JD, company: "Northwind Health" },
    },
    async (retryFeedback) => {
      feedback.push(retryFeedback);
      return responses.shift()!;
    },
    { logger: noOpGuardLogger },
  );

  assert.deepEqual(result, {
    type: "coverLetter",
    content: "Dear Northwind Health hiring team,",
  });
  assert.equal(feedback.length, 2);
  assert.match(feedback[1]!, /did not name the parsed hiring company/);
});

test("two rejected guard drafts fail after exactly two provider calls", async () => {
  const logs: Array<{
    fields: ProviderFailureDiagnosticEvent;
    message: string;
  }> = [];
  const testLogger = {
    warn(fields: ProviderFailureDiagnosticEvent, message: string) {
      logs.push({ fields, message });
    },
  };
  let calls = 0;

  await assert.rejects(
    generateWithGuardRetry(
      "openai",
      {
        type: "resume",
        resumeText: SOURCE_RESUME,
        parsedJD: SOURCE_PARSED_JD,
      },
      async () => {
        calls += 1;
        return JSON.stringify({ type: "resume", content: "Ava Carter" });
      },
      { logger: testLogger },
    ),
    (error: unknown) => {
      assert.deepEqual(
        error,
        providerError("openai", "malformed_response", false),
      );
      return true;
    },
  );

  assert.equal(calls, 2);
  assert.equal(logs.length, 2);
  assert.ok(
    logs.every((entry) =>
      entry.message.includes('"reason":"resume_missing_email"'),
    ),
  );
});

test("guard retry does not repeat provider or non-guard malformed failures", async () => {
  let providerCalls = 0;
  const providerFailure = providerError("openai", "timeout", true);

  await assert.rejects(
    generateWithGuardRetry(
      "openai",
      {
        type: "resume",
        resumeText: SOURCE_RESUME,
        parsedJD: SOURCE_PARSED_JD,
      },
      async () => {
        providerCalls += 1;
        throw providerFailure;
      },
      { logger: noOpGuardLogger },
    ),
    (error: unknown) => {
      assert.deepEqual(error, providerFailure);
      return true;
    },
  );
  assert.equal(providerCalls, 1);

  let malformedCalls = 0;
  await assert.rejects(
    generateWithGuardRetry(
      "openai",
      {
        type: "resume",
        resumeText: SOURCE_RESUME,
        parsedJD: SOURCE_PARSED_JD,
      },
      async () => {
        malformedCalls += 1;
        return '{"type":"resume"}';
      },
      { logger: noOpGuardLogger },
    ),
    (error: unknown) => {
      assert.equal((error as { code?: unknown }).code, "malformed_response");
      assert.equal("guardReason" in (error as object), false);
      return true;
    },
  );
  assert.equal(malformedCalls, 1);
});

test("parse boundary normalizes a null company to absent", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    company: null,
    roleTitle: "Data Analyst",
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    roleTitle: "Data Analyst",
  });
  assert.equal("company" in result, false);
});

test("parse boundary normalizes a null roleTitle to absent", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
    roleTitle: null,
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
  });
  assert.equal("roleTitle" in result, false);
});

test("parse boundary labels an empty industry without changing other fields", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
    roleTitle: "Data Analyst",
    industry: "",
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
    roleTitle: "Data Analyst",
    industry: "Not specified",
  });
});

test("parse boundary labels an empty seniorityLevel", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    seniorityLevel: "",
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    seniorityLevel: "Not specified",
  });
});

test("parse boundary labels both empty required classifications", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    industry: "",
    seniorityLevel: "",
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    industry: "Not specified",
    seniorityLevel: "Not specified",
  });
});

test("parse boundary still rejects a wrong-typed industry", () => {
  const testLogger = {
    warn(_fields: ProviderFailureDiagnosticEvent, _message: string) {},
  };

  assert.throws(
    () =>
      parseProviderJobDescription(
        {
          ...PARSE_SCHEMA_FIXTURE,
          industry: 42,
        },
        testLogger,
      ),
    (error: unknown) => {
      if (typeof error !== "object" || error === null) return false;
      assert.equal((error as { code?: unknown }).code, "malformed_response");
      assert.equal((error as { retryable?: unknown }).retryable, false);
      return true;
    },
  );
});

test("parse boundary still rejects a missing required industry", () => {
  const testLogger = {
    warn(_fields: ProviderFailureDiagnosticEvent, _message: string) {},
  };

  assert.throws(
    () =>
      parseProviderJobDescription(
        {
          requiredKeywords: ["SQL"],
          preferredKeywords: [],
          seniorityLevel: "Mid-level",
        },
        testLogger,
      ),
    (error: unknown) => {
      if (typeof error !== "object" || error === null) return false;
      assert.equal((error as { code?: unknown }).code, "malformed_response");
      assert.equal((error as { retryable?: unknown }).retryable, false);
      return true;
    },
  );
});

test("parse boundary strips extra fields before returning the canonical shape", () => {
  const result = parseProviderJobDescription({
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
    roleTitle: "Data Analyst",
    unexpectedField: "RAW_PROVIDER_VALUE",
  });

  assert.deepEqual(result, {
    ...PARSE_SCHEMA_FIXTURE,
    company: "Northwind Health",
    roleTitle: "Data Analyst",
  });
  assert.equal("unexpectedField" in result, false);
});

test("parse boundary still rejects a wrong-typed company", () => {
  assert.throws(
    () =>
      parseProviderJobDescription({
        ...PARSE_SCHEMA_FIXTURE,
        company: 123,
      }),
    (error: unknown) => {
      if (typeof error !== "object" || error === null) return false;
      assert.equal((error as { code?: unknown }).code, "malformed_response");
      assert.equal(
        (error as { message?: unknown }).message,
        "The provider returned an invalid response.",
      );
      assert.equal((error as { retryable?: unknown }).retryable, false);
      return true;
    },
  );
});

test("canonical parsed-job schema remains strict", () => {
  assert.equal(
    ParsedJobDescriptionSchema.safeParse({
      ...PARSE_SCHEMA_FIXTURE,
      company: null,
    }).success,
    false,
  );
  assert.equal(
    ParsedJobDescriptionSchema.safeParse({
      ...PARSE_SCHEMA_FIXTURE,
      extraField: "not allowed",
    }).success,
    false,
  );
});

test("parse validation logging records issues without provider content", () => {
  const logs: Array<{
    fields: ProviderFailureDiagnosticEvent;
    message: string;
  }> = [];
  const testLogger = {
    warn(fields: ProviderFailureDiagnosticEvent, message: string) {
      logs.push({ fields, message });
    },
  };
  const raw = JSON.stringify({
    ...PARSE_SCHEMA_FIXTURE,
    company: 123,
    privatePayload: "RAW_PROVIDER_PAYLOAD_MARKER",
  });

  assert.throws(() =>
    parseStructured(
      "mistral",
      raw,
      ParsedJobDescriptionProviderResponseSchema,
      { operation: "parse-jd", logger: testLogger },
    ),
  );

  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0]?.fields, {
    event: "provider_failure",
    operation: "parse-jd",
    classification: "malformed_response",
    statusCode: 502,
  });
  const diagnostic = JSON.parse(
    logs[0]!.message.slice("Provider request failed ".length),
  ) as {
    provider: string;
    validationIssues: Array<{
      path: PropertyKey[];
      message: string;
      code: string;
    }>;
  };
  assert.deepEqual(diagnostic, {
    provider: "mistral",
    validationIssues: [
      {
        path: ["company"],
        message: "Expected string, received number",
        code: "invalid_type",
      },
    ],
  });
  assert.doesNotMatch(logs[0]!.message, /RAW_PROVIDER_PAYLOAD_MARKER/);
});