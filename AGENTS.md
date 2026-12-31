# AGENTS.md — Draftline (Resume & Cover Letter Tailoring Tool)

Rules for every agent working in this repo. Read this file and `_docs/process.md` before you start.

## What this project is

Draftline is a client-heavy web app for tailoring resumes and cover letters to job descriptions, with ATS fit checks and pluggable LLM providers. It is live at https://draftline.cfornesa.com. Users bring their own provider key (BYOK): the app issues no credentials of its own.

Stack: Node.js 24, TypeScript, pnpm workspaces.

## Layout

- `artifacts/resume-tailoring` — the React/Vite client.
- `artifacts/api-server` — a stateless Express pass-through.
- `lib/api-spec/openapi.yaml` — the wire-contract source of truth.
- `lib/api-zod` — the canonical runtime request and response schemas.
- `lib/api-client-react` — generated hooks plus the safe fetch wrapper.

## Privacy boundary (hard rules)

- The API server stores nothing. It validates a request and forwards it for the duration of the provider call. It never writes request bodies, prompts, resumes, generated content, API keys, or provider responses to a database or a server-side file.
- API keys live in the browser tab's memory only. They are never persisted, never restored after a reload, and never project environment variables.
- Local data (profiles, resumes, job descriptions, drafts, results) lives in the browser's IndexedDB. Only non-secret provider preferences are serialized to localStorage, under the key `draftline-provider-settings`.
- Request logs omit query strings and bodies. Error responses carry only stable safe messages and an optional request ID. Provider adapters discard raw upstream error bodies.
- No change may weaken this boundary. A change that would store user content or a key on the server stops and goes to the owner first.

## Commands

- `pnpm install` — install dependencies
- `pnpm test` — the whole suite
- `pnpm test -- tests/test-home.test.mjs` — one test file
- `pnpm run typecheck` — check the TypeScript workspace
- `PORT=5000 BASE_PATH=/ pnpm run build` — the production build
- `pnpm run contracts:check` — regenerates the committed client outputs from `lib/api-spec/openapi.yaml` and fails if they drift

When changing the API contract, edit the OpenAPI document and the runtime Zod/domain contracts together, run codegen, then run `contracts:check` before committing generated files.

## Owner gates

- `main` is protected. Never commit to it directly, and never lift or bypass its protection. Every change lands by side branch, pull request, parity check, and merge. The parity check must pass before a merge.
- Dependencies are added in `package.json` or the relevant package's `package.json`. Do not add one without asking.
- Stage and commit only explicitly named files. Never `git add -A`.
- Keys and secrets never travel in chat, logs, commits, or prompts.

## Working rules

1. Think before coding. State assumptions, ask when unsure, do not guess silently.
2. Simplicity first. The smallest change that meets the task. No speculative features.
3. Surgical changes. Touch only the files the task names. No unrelated edits.
4. Goal-driven execution. Define the success test first, then prove it passes. Report what was checked, what was not checked, and what is assumption or unverified.

## Documents

- `_docs/process.md` — how work is organized
- Before writing tests, read `_docs/testing-guidelines.md`
- For anything touching the UI, read `_docs/design-system.md`
- `_docs/manual-verification.md` — the release-oriented manual acceptance pass: setup, contract checks, intake, parsing, generation, ATS analysis, exports, privacy, accessibility, responsive behavior, failure recovery, and explicit non-goals.
