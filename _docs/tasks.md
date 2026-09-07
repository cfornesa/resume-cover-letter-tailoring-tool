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

- [#7 — Define shared domain contracts and validation](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/7) — **Closed / complete.** Canonical runtime schemas and generated OpenAPI outputs cover product records, provider settings, and safe errors; `lib/api-zod/src/domain.ts`, `lib/api-spec/openapi.yaml`, `lib/api-zod/src/domain.test.ts`, and `pnpm run contracts:check` provide evidence.
  - Dependencies: none.

## 2. Browser storage and source inputs

- [#1 — Build the client-side IndexedDB persistence core](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/1) — **Closed / complete.** Browser-only stores and CRUD, parent links, conflict handling, recovery, and cascade behavior are implemented in `artifacts/resume-tailoring/src/lib/indexed-db.ts` and covered by `tests/test-indexed-db.mjs` plus storage-error tests.
  - Dependencies: #7.
- [#4 — Support resume paste](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/4) — **Closed / complete.** `App.tsx` normalizes and saves pasted text through the IndexedDB resume store; `lib/resume-import.test.ts`, `lib/domain.test.ts`, and `tests/test-indexed-db.mjs` cover normalization, validation, linking, replacement, and clearing.
  - Dependencies: #1, #7.
- [#32 — Import a plain-text resume file](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/32) — **Closed / complete.** `artifacts/resume-tailoring/src/lib/resume-import.ts` reads UTF-8 text in the browser, validates limits and encoding, and reports safe failures; `src/lib/resume-import.test.ts` covers success, cancellation, unsupported, invalid, empty, and oversized files.
  - Dependencies: #1, #7.
- [#3 — Extract text from PDF resumes in the browser](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/3) — **Closed / complete.** `src/lib/resume-import.ts` extracts selectable PDF text entirely in-browser and gives actionable scanned, malformed, oversized, and cancellation errors; `src/lib/resume-import.test.ts` covers the success and failure paths.
  - Dependencies: #1, #7, #32.
- [#6 — Build the structured profile editor](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/6) — **Closed / complete.** `src/components/library-page.tsx` provides validated create/edit profile forms with skills, achievements, work history, education, and active-profile selection backed by `src/lib/indexed-db.ts`; profile persistence is covered by `tests/test-indexed-db.mjs`.
  - Dependencies: #1, #7.
- [#5 — Add provider settings and credential handling](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/5) — **Closed / complete.** `src/lib/provider-settings.ts` keeps keys transient and persists only non-secret preferences, while `App.tsx` provides provider selection and validation; `provider-settings.test.ts` and browser fixture coverage verify the boundary and missing-key behavior.
  - Dependencies: #7, #9.

## 3. API and adapter foundation

- [#9 — Define the provider adapter contract and test stub](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/9) — **Closed / complete.** `src/adapters/index.ts` defines normalized parse, generation, ATS, and error behavior with a deterministic fixture adapter; `src/adapters/index.test.ts`, `app.test.ts`, and `additional-providers.test.ts` cover dispatch and failures.
  - Dependencies: #7.
- [#2 — Implement the stateless Express API foundation](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/2) — **Closed / complete.** `src/app.ts`, `src/routes/index.ts`, and `src/lib/logger.ts` provide health, limits, CORS, safe errors, redacted request logging, and no persistence; `src/app.test.ts` covers malformed/oversized requests and the privacy boundary.
  - Dependencies: #7, #9.
- [#19 — Add shared OpenAI transport and configuration](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/19) — **Closed / complete.** `src/adapters/openai.ts` owns validated endpoint configuration, shared transport, bounded retries/timeouts, and normalized failures; `src/adapters/openai.test.ts` covers configuration and transport mapping.
  - Dependencies: #5, #9.
- [#33 — Parse and validate OpenAI structured responses](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/33) — **Closed / complete.** `src/adapters/openai.ts` validates structured parse, generation, and ATS output and reduces refusal/malformed responses to normalized errors; `src/adapters/openai.test.ts` covers valid and invalid response cases.
  - Dependencies: #7, #9, #19.
- [#34 — Implement the OpenAI generation adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/34) — **Closed / complete.** `src/adapters/openai.ts` implements normalized resume and cover-letter generation through the shared transport, with success/refusal/timeout/rate-limit/malformed coverage in `src/adapters/openai.test.ts`.
  - Dependencies: #7, #9, #19, #33.
- [#35 — Implement the OpenAI ATS adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/35) — **Closed / complete.** `src/adapters/openai.ts` returns validated bounded ATS reports with live inferred gaps; `src/adapters/openai.test.ts` covers complete, empty, malformed, refusal, timeout, and rate-limit responses.
  - Dependencies: #7, #9, #19, #33.
- [#36 — Implement the Anthropic provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/36) — **Closed / complete.** `src/adapters/anthropic.ts` implements all normalized operations and safe error mapping; `src/adapters/additional-providers.test.ts` covers success, malformed/refusal, auth, timeout, rate-limit, and upstream failures.
  - Dependencies: #7, #9.
- [#37 — Implement the Google Gemini provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/37) — **Closed / complete.** `src/adapters/gemini.ts` implements all normalized operations and safe error mapping; `src/adapters/additional-providers.test.ts` covers success, malformed/refusal, auth, timeout, rate-limit, and upstream failures.
  - Dependencies: #7, #9.
- [#38 — Implement the Mistral provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/38) — **Closed / complete.** `src/adapters/mistral.ts` implements all normalized operations and safe error mapping; `src/adapters/additional-providers.test.ts` covers success, malformed/refusal, auth, timeout, rate-limit, and upstream failures.
  - Dependencies: #7, #9.
- [#39 — Implement the OpenCode Go provider adapter](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/39) — **Closed / complete.** `src/adapters/opencode-go.ts` implements all normalized operations through the OpenAI-compatible endpoint; `src/adapters/additional-providers.test.ts` covers success, malformed/refusal, auth, timeout, rate-limit, and upstream failures.
  - Dependencies: #7, #9.

## 4. Job-description parsing and history

- [#13 — Build the job-description input flow](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/13) — **Closed / complete.** `src/App.tsx` provides validated JD entry, submit/loading/cancel/reset/error states, preserves input on failure, and hands off normalized results; `tests/test-indexed-db.mjs` covers the mocked workflow.
  - Dependencies: #7; live submission depends on #16.
- [#16 — Implement the job-description parsing endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/16) — **Closed / complete.** `src/routes/product.ts` validates `/api/parse-jd`, dispatches through adapters, and returns normalized safe errors; `src/app.test.ts` covers valid, invalid, provider-failure, and malformed-output paths.
  - Dependencies: #2, #7, #9, #33.
- [#15 — Edit parsed job-description insights](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/15) — **Closed / complete.** `src/App.tsx` exposes editable required/preferred keywords, industry, and seniority with validation and local save/restore; the browser JD workflow in `tests/test-indexed-db.mjs` covers persistence.
  - Dependencies: #7, #13, #16.
- [#12 — Persist and restore parsed job-description history](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/12) — **Closed / complete.** `src/lib/indexed-db.ts` and `src/components/library-page.tsx` save, list, restore, confirm, and delete parsed JDs; `tests/test-indexed-db.mjs` covers the JD workflow and related persistence.
  - Dependencies: #1, #7, #16.

## 5. Generation and generation history

- [#18 — Implement the generation endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/18) — **Closed / complete.** `src/routes/product.ts` validates both generation types, dispatches transient context, and maps provider failures safely; `src/app.test.ts` covers success, invalid input, and provider failure.
  - Dependencies: #2, #7, #9, #34.
- [#17 — Generate tailored resumes](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/17) — **Closed / complete.** `src/App.tsx` connects the resume action with editable local drafts, retry/error states, and save/restore behavior; `tests/test-home.test.mjs` covers generation recovery and reload restoration.
  - Dependencies: #6, #4, #32, #3, #15, #18.
- [#11 — Generate tailored cover letters](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/11) — **Closed / complete.** `src/App.tsx` keeps cover-letter generation independent with editable results, retry/error feedback, and local persistence; `tests/test-home.test.mjs` covers the generation flow.
  - Dependencies: #13, #15, #18.
- [#20 — Persist and restore generated content](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/20) — **Closed / complete.** `src/lib/indexed-db.ts` persists linked generation records and `src/App.tsx` restores the latest matching resume/cover-letter drafts; `tests/test-home.test.mjs` and `tests/test-indexed-db.mjs` cover association and reload behavior.
  - Dependencies: #1, #7, #11, #17, #18.

## 6. ATS analysis and export gate

- [#14 — Implement the ATS analysis endpoint](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/14) — **Closed / complete.** `src/routes/product.ts` validates `/api/ats-check`, bounded scores, and categorized gaps while mapping failures safely; `src/app.test.ts` covers invalid input, valid reports, malformed output, and provider failures.
  - Dependencies: #2, #7, #9, #35.
- [#26 — Build frontend ATS gap analysis](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/26) — **Closed / complete.** `src/App.tsx` presents advisory scores and critical/preferred/inferred gaps with loading, retry, and safe-error states; `tests/test-home.test.mjs` covers ATS recovery and saved association.
  - Dependencies: #14, #17 or #11, #20.
- [#29 — Require acknowledgment for critical ATS gaps before export](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/29) — **Closed / complete.** `src/components/export-gate.tsx` gates Markdown, PDF, and DOCX exports on explicit acknowledgment of missing critical gaps; `tests/test-home.test.mjs` covers warning, cancellation, and override behavior.
  - Dependencies: #26; #22–#24 must call this gate.

## 7. Export formats

- [#22 — Export generated content as Markdown](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/22) — **Closed / complete.** `src/lib/export.ts` produces normalized Markdown with deterministic safe filenames and browser download handling; `src/lib/export.test.ts` and `tests/test-home.test.mjs` cover both content types and fallback paths.
  - Dependencies: #11 or #17, #29.
- [#23 — Export generated content as PDF](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/23) — **Closed / complete.** `src/lib/export.ts` creates paginated client-side PDFs and preserves cancellation/source state; `src/lib/export.test.ts` and `tests/test-home.test.mjs` cover short and long resume/cover-letter downloads.
  - Dependencies: #11 or #17, #29.
- [#24 — Export generated content as DOCX](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/24) — **Closed / complete.** `src/lib/export.ts` creates editable DOCX ZIP documents with escaped paragraphs and safe filenames; `src/lib/export.test.ts` and `tests/test-home.test.mjs` cover representative and long outputs.
  - Dependencies: #11 or #17, #29.

## 8. Privacy and contributor documentation

- [#27 — Harden privacy and request safety](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/27) — **Closed / complete.** `src/lib/logger.ts`, `src/app.ts`, `src/adapters/*`, and provider settings enforce redaction/no-persistence boundaries; `src/app.test.ts` verifies request logs omit body/query/credentials and errors omit upstream text.
  - Dependencies: #2, #5, #19.
- [#25 — Document setup and privacy boundaries](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/25) — **Closed / complete.** `README.md` documents setup, contracts, browser storage, provider configuration, export limitations, privacy boundaries, and non-goals; `_docs/manual-verification.md` supplies the release evidence checklist.
  - Dependencies: #2, #5, #7.

## 9. Quality verification

- [#40 — Add end-to-end coverage for intake and JD parsing](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/40) — **Open.** The browser suite covers mocked JD parsing and IndexedDB restoration, but it does not yet exercise profile creation plus resume paste/file import in one intake journey or invalid import in that browser flow.
  - Dependencies: #1, #4, #6, #13, #16, #32.
- [#41 — Add end-to-end coverage for generation and ATS analysis](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/41) — **Closed / complete.** `tests/test-home.test.mjs` covers both generated types, saved association/reload, ATS analysis, provider recovery, and critical-gap states against local fixtures.
  - Dependencies: #11, #14, #17, #18, #20, #26.
- [#42 — Add end-to-end coverage for export and download behavior](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/42) — **Closed / complete.** `tests/test-home.test.mjs` covers resume and cover-letter Markdown/PDF/DOCX downloads, deterministic filenames, long documents, picker/fallback paths, cancellation, and the critical-gap gate.
  - Dependencies: #22–#24, #29, #41.
- [#43 — Audit accessibility across the tailoring workflow](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/43) — **Open.** Targeted accessibility assertions and the checklist exist, but there is no completed end-to-end audit with automated coverage for the full implemented workflow.
  - Dependencies: implemented UI issues #6, #11, #13, #15, #17, #20, #22–#24, #26, and #29.
- [#44 — Audit responsive behavior across common screen sizes](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/44) — **Open.** Responsive breakpoints and rules are documented in `_docs/responsive-checklist.md`, but no completed viewport matrix proves overflow, clipping, reachability, and navigation behavior.
  - Dependencies: implemented UI issues #6, #11, #13, #15, #17, #20, #22–#24, #26, and #29.
- [#45 — Add the manual verification checklist](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/issues/45) — **Closed / complete.** [`_docs/manual-verification.md`](manual-verification.md) provides observable, evidence-oriented acceptance steps for setup, workflow, privacy, accessibility, responsiveness, failure recovery, and explicit non-goals.
  - Dependencies: #25 and #40–#44.

## Project-task reconciliation

<!-- github-task-reconciliation:start -->

This section is the local mirror for the Replit project-task inventory. The
sanitized inventory is committed in
[`_docs/project-task-inventory.json`](project-task-inventory.json), and the
explicit ownership/exception rules are in
[`_docs/github-task-mapping.json`](github-task-mapping.json). The sync command
reads GitHub issues with `state=all`, filters pull requests, and never infers
ownership from similar titles.

### Lifecycle policy

- `PENDING`, `IN_PROGRESS`, `MERGING`, and `QUEUED` are active and map to open
  canonical issues.
- `IMPLEMENTED` and `MERGED` are completed and map to closed canonical issues.
- `PROPOSED` drafts are deferred and never create GitHub issues.
- `CANCELLED` work is preserved as deferred history and is never reopened or
  cancelled by this command.
- Parent, superseded, and non-product exceptions are explicit. They may add a
  managed cross-link, but they do not change the parent or historical issue's
  lifecycle.

### Current inventory

The inventory contains 238 records: 153 merged and 85 proposed drafts. The
completed sync task owns the newly created issue #47 through the stable
`Replit task: #238` marker; later runs close it with the completed lifecycle
and do not create another issue.

The 46 historical product issues remain canonical, including closed,
superseded, duplicate, and the three intentionally open quality issues (#40,
#43, and #44). Accepted child verification work is linked to those parents
instead of creating duplicate product issues. Repository parity, production
guard, and release-verification tasks are recorded as explicit non-product
exceptions because their canonical evidence is the checked-in workflow and
test suite, not a product backlog issue.

### Operating commands

```sh
# Read-only reconciliation; safe to run repeatedly.
pnpm run github:tasks -- --report _docs/github-task-reconciliation.md

# Explicitly mutate GitHub after reviewing the dry-run report.
pnpm run github:tasks -- --apply --report _docs/github-task-reconciliation.md
```

Apply mode only creates missing eligible issues, updates the managed
cross-link block, and opens/closes canonical issues to match task lifecycle.
It preserves all human-authored issue text and history. Duplicate markers,
missing explicit owners, malformed records, and status conflicts are reported
without guessing. Proposed drafts, cancelled work, unmatched historical
issues, and superseded issues are retained for review rather than deleted.

<!-- github-task-reconciliation:end -->
