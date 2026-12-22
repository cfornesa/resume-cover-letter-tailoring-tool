import assert from "node:assert/strict";
import test from "node:test";
import type { ParsedJobDescription } from "@workspace/api-zod";
import {
  operationInstruction,
  operationPrompt,
  parseGeneratedContent,
} from "./provider-common";

const SOURCE_RESUME =
  "Ava Carter\nEmail: ava@example.com\nPhone: (212) 555-0148";
const SOURCE_PARSED_JD: ParsedJobDescription = {
  requiredKeywords: [],
  preferredKeywords: [],
  industry: "Technology",
  seniorityLevel: "Mid-level",
};

function parseDraft(
  type: "resume" | "coverLetter",
  content: string,
  sourceResumeText = SOURCE_RESUME,
  parsedJD: ParsedJobDescription = SOURCE_PARSED_JD,
) {
  return parseGeneratedContent(
    "openai",
    type,
    JSON.stringify({ type, content }),
    sourceResumeText,
    parsedJD,
  );
}

function assertMalformedDraft(action: () => unknown) {
  assert.throws(action, (error: unknown) => {
    if (typeof error !== "object" || error === null) return false;
    assert.equal((error as { code?: unknown }).code, "malformed_response");
    assert.equal((error as { retryable?: unknown }).retryable, false);
    return true;
  });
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
  assert.match(instruction, /Use an empty string for either field when the posting does not name it/);
  assert.match(instruction, /Do not include markdown outside JSON string values/);
});

test("generated drafts reject email addresses absent from the source resume", () => {
  assertMalformedDraft(() =>
    parseDraft("resume", "Email: fabricated@example.com"),
  );
});

test("generated drafts reject phone numbers absent from the source resume", () => {
  assertMalformedDraft(() => parseDraft("resume", "Phone: (312) 555-0199"));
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
  assertMalformedDraft(() =>
    parseDraft("coverLetter", "Dear [Company Name],"),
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
  assertMalformedDraft(() =>
    parseDraft(
      "coverLetter",
      "Dear Hiring Team,",
      SOURCE_RESUME,
      { ...SOURCE_PARSED_JD, company: "Northwind Health" },
    ),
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
  assertMalformedDraft(() =>
    parseDraft("resume", "Experience: 2019", "Experience: 2019–2024"),
  );
});

test("resumes reject a missing source email", () => {
  assertMalformedDraft(() =>
    parseDraft("resume", "Phone: 212-555-0148"),
  );
});

test("resumes reject a missing source phone", () => {
  assertMalformedDraft(() =>
    parseDraft("resume", "Email: ava@example.com"),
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

  assertMalformedDraft(() =>
    parseDraft(
      "resume",
      "Skills: SQL, Power BI\nExperience: 2020, 2024",
      source,
    ),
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