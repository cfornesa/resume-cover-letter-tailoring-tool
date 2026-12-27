# Resume & Cover Letter Tailoring Tool
<img src="assets/logo-draftline.jpg" alt="Draftline logo" width="185">

A client-heavy web app for tailoring resumes and cover letters to job
descriptions with pluggable LLM providers and local browser storage.

## Quick start

This repository uses Node.js 24, TypeScript, and pnpm workspaces. Install
dependencies with pnpm, then run the frontend and API in separate terminals:

```sh
pnpm install
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/resume-tailoring run dev
```

The API listens on the `PORT` supplied by the workflow. It does not require a
database, `DATABASE_URL`, an account, or an application secret. Provider API
keys are entered by the user in the browser and are not project environment
variables.

Useful checks:

```sh
pnpm test
pnpm run typecheck
PORT=5000 BASE_PATH=/ pnpm run build
pnpm run contracts:check
```

`contracts:check` regenerates the committed client outputs from
`lib/api-spec/openapi.yaml` and fails if they drift. When changing the API
contract, edit the OpenAPI document and runtime Zod/domain contracts together,
run codegen, then run the check before committing generated files.

The release-oriented manual acceptance pass is documented in
[`_docs/manual-verification.md`](_docs/manual-verification.md). It covers clean
setup, contract/codegen checks, intake, parsing, generation, ATS analysis,
exports, privacy, accessibility, responsive behavior, failure recovery, and
explicit non-goals.

## Architecture and privacy boundary

- `artifacts/resume-tailoring` is the React/Vite client.
- `artifacts/api-server` is a stateless Express pass-through.
- `lib/api-spec/openapi.yaml` is the wire-contract source of truth.
- `lib/api-zod` contains the canonical runtime request and response schemas.
- `lib/api-client-react` contains generated hooks plus the safe fetch wrapper.
- `artifacts/resume-tailoring/src/lib/indexed-db.ts` stores profiles, resumes,
  job descriptions, drafts, and generated results in this browser's IndexedDB.
- `artifacts/resume-tailoring/src/lib/provider-settings.ts` stores only
  non-secret provider preferences in localStorage. The API key is kept in
  memory for the current tab and is not restored after a reload.

When a user starts a parse, generation, or ATS request, the client sends the
selected provider, API key, and requested content to the API. The API validates
and forwards that request for the duration of the provider call; it does not
write request bodies, prompts, resumes, generated content, API keys, or
provider responses to a database or server-side file. Request logs omit query
strings and bodies, and error responses contain only stable safe messages and
an optional request ID. Provider adapters discard raw upstream error bodies
and return normalized error categories.

The browser remains a local-data boundary: clearing site data, using a
different browser/device, or losing IndexedDB data removes the saved local
library. Do not use this app as a backup or paste material you are not
authorized to send to the selected provider. Browser extensions, developer
tools, the selected provider, and the user's own device policies are outside
the app's control.

## Supported providers

The adapter registry currently supports OpenAI, Anthropic, Google Gemini,
Mistral, and OpenCode Go (an OpenAI-compatible endpoint). Provider settings
include an API key plus optional model, organization, and HTTPS base URL
overrides. The app does not proxy or issue provider credentials of its own;
users supply their own key and should review the provider's retention and
privacy terms.

## Local storage and exports

Local records include structured profiles, imported or pasted resume text,
job-description history, active drafts, and generated resume/cover-letter
content. The provider settings key is `draftline-provider-settings`; only
non-secret preferences are serialized there. API keys are masked in the UI and
are cleared by Reset or when the tab is reloaded.

Markdown, PDF, and DOCX exports are generated in the browser from the current
draft and downloaded locally. Exporting does not create a server record. PDF
and DOCX are convenience exports, not layout guarantees: users should open
the downloaded file and check pagination, fonts, links, and ATS readability
before submitting. Resume import currently accepts text-based PDFs and text
files; scanned PDFs are not supported.

## Intentional non-goals

There are no user accounts, authentication, server-side user storage,
background jobs, shared libraries, or curated ATS keyword database. Keyword
analysis is requested live from the selected provider. This project does not
promise provider-side deletion, cross-device synchronization, backup,
enterprise retention controls, or protection from a compromised browser or
provider account.

See `replit.md` for workspace conventions and `_docs/plan.md` for the product
plan and contract details.
