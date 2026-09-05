## Resume-tailoring product backlog

This file mirrors the GitHub product issues. The order below is the dependency order, not the original plan numbering. Issue #31 is the closed parity pull request and is intentionally not part of this product backlog.

## Completed foundation

- [#8 — Complete the frontend application shell](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/8) — **Closed / complete.** React workspace, settings, history, and intentionally non-functional placeholder states are present.
- [#10 — Complete the project and test scaffold](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/10) — **Closed / complete.** Workspace packages and the passing test harness are present; `pnpm test` passes.

## Superseded history

- [#21 — Add remaining LLM provider adapters](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/21) — **Closed / superseded** by #36–#39, one issue per provider.
- [#28 — Add end-to-end workflow coverage](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/28) — **Closed / superseded** by #40–#42, split by workflow stage.
- [#30 — Polish accessibility and responsive behavior](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/30) — **Closed / superseded** by #43–#44, split by quality concern.
- [#46 — Add the manual verification checklist](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/46) — **Closed / duplicate** of #45.

## 1. Shared contracts

- [#7 — Define shared domain contracts and validation](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/7) — **Open.** Establish schemas for profiles, resumes, parsed JDs, generations, ATS reports, provider settings, and safe errors.
  - Dependencies: none.

## 2. Browser storage and source inputs

- [#1 — Build the client-side IndexedDB persistence core](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/1) — **Open.** Implement browser-only stores and CRUD for profiles, resumes, JD history, and generations.
  - Dependencies: #7.
- [#4 — Support resume paste](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/4) — **Open.** Normalize pasted plain text into the active resume record.
  - Dependencies: #1, #7.
- [#32 — Import a plain-text resume file](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/32) — **Open.** Read and validate a plain-text file entirely in the browser.
  - Dependencies: #1, #7.
- [#3 — Extract text from PDF resumes in the browser](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/3) — **Open.** Extract editable text from text-based PDFs with actionable failure states.
  - Dependencies: #1, #7, #32.
- [#6 — Build the structured profile editor](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/6) — **Open.** Create and edit reusable structured profile data.
  - Dependencies: #1, #7.
- [#5 — Add provider settings and credential handling](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/5) — **Open.** Manage provider selection and user-supplied configuration within the client boundary.
  - Dependencies: #7, #9.

## 3. API and adapter foundation

- [#9 — Define the provider adapter contract and test stub](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/9) — **Open.** Define normalized provider operations/errors and a deterministic test adapter.
  - Dependencies: #7.
- [#2 — Implement the stateless Express API foundation](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/2) — **Open.** Provide JSON parsing, limits, health, safe errors, and the no-persistence boundary.
  - Dependencies: #7, #9.
- [#19 — Add shared OpenAI transport and configuration](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/19) — **Open.** Own the reusable OpenAI request transport and configuration/error mapping.
  - Dependencies: #5, #9.
- [#33 — Parse and validate OpenAI structured responses](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/33) — **Open.** Normalize OpenAI structured output for the shared contracts.
  - Dependencies: #7, #9, #19.
- [#34 — Implement the OpenAI generation adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/34) — **Open.** Generate normalized resume and cover-letter content through OpenAI.
  - Dependencies: #7, #9, #19, #33.
- [#35 — Implement the OpenAI ATS adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/35) — **Open.** Return validated ATS scores and gaps through OpenAI.
  - Dependencies: #7, #9, #19, #33.
- [#36 — Implement the Anthropic provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/36) — **Open.** Implement Anthropic parse, generation, and ATS operations.
  - Dependencies: #7, #9.
- [#37 — Implement the Google Gemini provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/37) — **Open.** Implement Gemini parse, generation, and ATS operations.
  - Dependencies: #7, #9.
- [#38 — Implement the Mistral provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/38) — **Open.** Implement Mistral parse, generation, and ATS operations.
  - Dependencies: #7, #9.
- [#39 — Implement the OpenCode Go provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/39) — **Open.** Implement OpenCode Go parse, generation, and ATS operations.
  - Dependencies: #7, #9.

## 4. Job-description parsing and history

- [#13 — Build the job-description input flow](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/13) — **Open.** Provide validated JD entry, submit, loading, reset, and error states.
  - Dependencies: #7; live submission depends on #16.
- [#16 — Implement the job-description parsing endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/16) — **Open.** Implement `/api/parse-jd` with validated normalized output and safe failures.
  - Dependencies: #2, #7, #9, #33.
- [#15 — Edit parsed job-description insights](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/15) — **Open.** Let users correct parsed keywords, industry, and seniority in the current session.
  - Dependencies: #7, #13, #16.
- [#12 — Persist and restore parsed job-description history](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/12) — **Open.** Save, list, restore, and explicitly delete successful parsed JDs in IndexedDB.
  - Dependencies: #1, #7, #16.

## 5. Generation and generation history

- [#18 — Implement the generation endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/18) — **Open.** Implement `/api/generate` for resume and cover-letter types with validation.
  - Dependencies: #2, #7, #9, #34.
- [#17 — Generate tailored resumes](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/17) — **Open.** Connect the resume action to the endpoint with editable result, retry, and error states.
  - Dependencies: #6, #4, #32, #3, #15, #18.
- [#11 — Generate tailored cover letters](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/11) — **Open.** Connect the cover-letter action to the endpoint with an editable result and retry states.
  - Dependencies: #13, #15, #18.
- [#20 — Persist and restore generated content](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/20) — **Open.** Save and restore successful resume and cover-letter generations locally.
  - Dependencies: #1, #7, #11, #17, #18.

## 6. ATS analysis and export gate

- [#14 — Implement the ATS analysis endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/14) — **Open.** Implement `/api/ats-check` with bounded scores, gap arrays, and safe errors.
  - Dependencies: #2, #7, #9, #35.
- [#26 — Build frontend ATS gap analysis](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/26) — **Open.** Present advisory ATS scores and categorized gaps for a selected result.
  - Dependencies: #14, #17 or #11, #20.
- [#29 — Require acknowledgment for critical ATS gaps before export](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/29) — **Open.** Gate every export on explicit acknowledgment when critical gaps exist.
  - Dependencies: #26; #22–#24 must call this gate.

## 7. Export formats

- [#22 — Export generated content as Markdown](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/22) — **Open.** Download deterministic Markdown with safe filenames.
  - Dependencies: #11 or #17, #29.
- [#23 — Export generated content as PDF](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/23) — **Open.** Download readable client-side PDFs with long-document handling.
  - Dependencies: #11 or #17, #29.
- [#24 — Export generated content as DOCX](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/24) — **Open.** Download editable client-side DOCX documents with representative tests.
  - Dependencies: #11 or #17, #29.

## 8. Privacy and contributor documentation

- [#27 — Harden privacy and request safety](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/27) — **Open.** Audit and test redaction, request handling, and the no-persistence boundary.
  - Dependencies: #2, #5, #19.
- [#25 — Document setup and privacy boundaries](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/25) — **Open.** Document setup, contracts, local storage, provider configuration, export limits, and non-goals.
  - Dependencies: #2, #5, #7.

## 9. Quality verification

- [#40 — Add end-to-end coverage for intake and JD parsing](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/40) — **Open.** Cover profile/resume/JD intake through parsed-JD restoration with mocked APIs and IndexedDB.
  - Dependencies: #1, #4, #6, #13, #16, #32.
- [#41 — Add end-to-end coverage for generation and ATS analysis](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/41) — **Open.** Cover both generation types, history, ATS analysis, retries, and critical-gap states.
  - Dependencies: #11, #14, #17, #18, #20, #26.
- [#42 — Add end-to-end coverage for export and download behavior](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/42) — **Open.** Cover Markdown, PDF, DOCX, filenames, failures, cancellation, and the warning gate.
  - Dependencies: #22–#24, #29, #41.
- [#43 — Audit accessibility across the tailoring workflow](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/43) — **Open.** Audit and correct keyboard, assistive-technology, focus, labels, dialogs, live regions, and error behavior.
  - Dependencies: implemented UI issues #6, #11, #13, #15, #17, #20, #22–#24, #26, and #29.
- [#44 — Audit responsive behavior across common screen sizes](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/44) — **Open.** Audit phone/tablet layouts, overflow, navigation, and control reachability.
  - Dependencies: implemented UI issues #6, #11, #13, #15, #17, #20, #22–#24, #26, and #29.
- [#45 — Add the manual verification checklist](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/45) — **Closed / complete.** [`_docs/manual-verification.md`](manual-verification.md) provides observable, evidence-oriented acceptance steps for setup, workflow, privacy, accessibility, responsiveness, failure recovery, and explicit non-goals.
  - Dependencies: #25 and #40–#44.
