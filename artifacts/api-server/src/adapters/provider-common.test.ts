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
  assert.match(prompt, /"schema"/);
});

test("non-generation instructions remain JSON-only", () => {
  const instruction = operationInstruction("job description parser");

  assert.match(instruction, /Return only a JSON object/);
  assert.match(instruction, /Do not include markdown outside JSON string values/);
});