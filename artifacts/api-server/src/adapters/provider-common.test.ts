import assert from "node:assert/strict";
import test from "node:test";
import { operationInstruction, operationPrompt } from "./provider-common";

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
  assert.match(prompt, /Use the employer name and role title from the parsed posting data/);
  assert.match(prompt, /Never include a bracketed placeholder/);
  assert.match(prompt, /if either value is absent, write the sentence without it/);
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
  assert.match(instruction, /Do not include markdown outside JSON string values/);
});