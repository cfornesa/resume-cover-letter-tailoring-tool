# Resume & Cover Letter Tailoring Tool

An application skeleton for tailoring resumes and cover letters to job descriptions with a React frontend and stateless Node.js backend.

## Run & Operate

- Canonical GitHub repository: https://github.com/cfornesa/resume-cover-letter-tailoring-tool
- `pnpm test` — run the Node.js smoke-test suite
- `pnpm run github:parity` — compare unignored workspace files with the canonical GitHub branch
- `pnpm run github:parity:ci` — run the same check against the GitHub Actions revision
- `pnpm run github:tasks` — dry-run the project-task/GitHub issue crosswalk
- `pnpm run github:tasks -- --apply` — explicitly apply reviewed issue sync changes
- `pnpm --filter @workspace/api-server run dev` — run the API server
- `pnpm --filter @workspace/resume-tailoring run dev` — run the React frontend
- `pnpm run typecheck` — full typecheck across all packages
- `PORT=5000 BASE_PATH=/ pnpm run build` — typecheck + build all packages (or use the workflow-provided Vite variables)
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm run contracts:check` — regenerate the OpenAPI outputs and fail if committed generated clients drift from the spec
- `_docs/manual-verification.md` — release-ready manual acceptance checklist with evidence fields
- Provider credential metadata and an encrypted credential cache use PostgreSQL;
  `DATABASE_URL` is required when credential management is enabled.
- Provider keys are encrypted with the application `SESSION_SECRET`; they are
  never read from environment variables or Replit Secrets.
- To rotate the credential-encryption secret, first deploy the schema change
  that adds `encryption_version` and `encryption_status`, then set the new
  `SESSION_SECRET`, keep the old value in `SESSION_SECRET_PREVIOUS`, and set
  `PROVIDER_CREDENTIAL_ENCRYPTION_VERSION` to the next positive integer. Run
  `pnpm --filter @workspace/api-server run credentials:rotate` once while both
  secrets are configured. The command reports counts only, re-encrypts
  decryptable rows with the new key, and exits nonzero while marking rows that
  cannot be decrypted as `needs_recovery`. Do not remove
  `SESSION_SECRET_PREVIOUS` until the command completes successfully and the
  application has been restarted with only the new secret. Rows marked
  `needs_recovery` remain key-free and return a safe 409 response asking the
  user to enter the provider API key again; plaintext keys and ciphertext are
  never included in rotation output or API metadata.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Storage: browser IndexedDB for product data; PostgreSQL encrypted provider credential cache
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/resume-tailoring` — React/Vite frontend
- `artifacts/api-server` — Node.js/Express backend
- `lib/api-spec/openapi.yaml` — API contract source of truth
- `_docs` — workflow, testing, design, and task documentation

## Architecture decisions

- The project uses pnpm workspaces and TypeScript throughout the application.
- The frontend is client-heavy; profiles, resumes, drafts, job descriptions,
  and generated results belong in browser IndexedDB.
- Provider preferences are split between localStorage (non-secret fields) and
  the encrypted provider credential cache; the active API key is held only in
  memory while a request is prepared.
- Product provider routes remain stateless and request-credential based. The
  credential-management route persists only encrypted keys and metadata. It does not log request bodies, credentials, prompts,
  generated content, or raw upstream error bodies.
- The initial build is intentionally a skeleton; product behavior is implemented one groomed GitHub issue at a time.

## Product

The planned product helps users tailor resumes and cover letters to a job description, analyze ATS keyword gaps, and export generated documents.

## User preferences

- Use Node.js for the frontend and backend; do not introduce Python tooling.
- Use pnpm workspace commands for dependency installation and scripts.

## Gotchas

- Do not implement backlog behavior before the corresponding GitHub issue has been groomed.
- Read `_docs/testing-guidelines.md` before writing tests and `_docs/design-system.md` before changing UI.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details

## Privacy and data handling

The API validates each request against the canonical Zod schemas, applies
bounded JSON and URL-encoded body parsers, and returns stable safe error
envelopes. Request serializers record only a correlation ID, method, and
path; they omit query strings, headers, and bodies. Provider transports send
the request only for the active operation, never return raw upstream error
bodies, and normalize authentication, timeout, rate-limit, refusal, and
upstream failures.

The browser client also strips untrusted error payloads down to the documented
`code`, `message`, and `requestId` fields. It does not retain malformed raw
response bodies on parse errors. This prevents a provider response from being
accidentally displayed or logged as an application error.

The API server's credential cache stores only AES-GCM ciphertext, IV, and tag;
plaintext provider keys are never stored in the database, localStorage, or
request logs. IndexedDB contains user work and localStorage may contain only
non-secret provider preferences.

## Provider and export limits

Supported providers are OpenAI, Anthropic, Google Gemini, Mistral, and OpenCode
Go. The user supplies the provider API key. Optional model, organization, and
HTTPS base URL settings are sent with a request when configured. The app does
not provide credentials, account management, provider-side deletion, or
cross-device sync.

Markdown, PDF, and DOCX are generated in the browser and downloaded locally.
They are convenience exports rather than typography or ATS guarantees; check
the downloaded file before submitting it. Text files and selectable-text PDFs
can be imported; scanned PDFs are intentionally unsupported.

## GitHub parity enforcement

The `GitHub parity` Actions workflow runs `pnpm run github:parity:ci` on every
push and pull request targeting `main`. It compares the checked-out revision
with that exact GitHub revision, including the recursive tree and the static
HTML entrypoints. Its `GitHub parity` job is a required status check for
`main`, so a pull request cannot merge while parity is failing or absent.

When working in Replit or completing a supported repository sync, run the local
check before declaring the sync complete:

```sh
pnpm run github:parity
```

Local runs use the installed GitHub integration, while CI uses GitHub's
short-lived Actions token. Neither mode requires a token argument or prints
credentials. The check compares every tracked or unignored workspace file
with the recursive GitHub tree, calculates Git blob SHAs from the current file
bytes, and reports missing, extra, unreadable, and stale paths. It also fetches
the two static HTML entrypoints through the Contents API and performs an exact
byte comparison after safely removing base64 whitespace.

Root-level `attached_assets/` is reserved for transient Replit chat uploads and
is ignored by `.gitignore`, so untracked screenshots and other uploaded
attachments do not create false parity failures. Intentionally tracked project
assets remain part of the comparison and still report drift.

Useful overrides:

```sh
pnpm run github:parity -- --ref feature/my-branch
pnpm run github:parity -- --repo owner/repository --entrypoint path/to/index.html
```

The command exits nonzero whenever parity cannot be established or any
reported path/entrypoint differs. A failed local check or Actions job means
the sync is incomplete: use each reported path to identify the missing or
stale file, finish or retry the supported sync, and rerun
`pnpm run github:parity` locally. For a failed pull request gate, push the
correction and the workflow will rerun automatically. A successful branch push
alone is not proof of parity.
