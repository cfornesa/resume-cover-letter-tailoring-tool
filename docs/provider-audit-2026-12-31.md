# Provider flow audit — 2026-12-31

## Provider selection

The remote provider list is defined by `ProviderSchema` in
`lib/api-zod/src/domain.ts`. `SettingsPageV2` in
`artifacts/resume-tailoring/src/App.tsx` edits saved profiles through
`providerSettingsStore` in `artifacts/resume-tailoring/src/lib/provider-settings.ts`
and the credential client in `provider-credentials.ts`. Non-secret profile
metadata is stored in browser settings; the active key is restored into memory
for a request. The browser builds an operation request with the selected
provider, and the API route validates it before dispatch.

`CONFIGURED_PROVIDERS` and `createConfiguredProviderAdapters` in
`artifacts/api-server/src/adapters/index.ts` define the server adapter inventory.
`ProviderAdapterRegistry.get` selects the adapter named in the validated request.
The current remote inventory is OpenAI, Anthropic, Google Gemini, Mistral, and
OpenCode Go.

The Local option is separate from that remote registry. The client exposes it
only when `VITE_DRAFTLINE_LOCAL_PROVIDER=1`; an absent flag keeps the existing
provider list unchanged. The Local base URL and model name use a separate
non-secret browser setting. Local currently handles draft generation only;
job-description parsing and ATS checks continue to require a saved remote
provider.

## Request construction

The browser's `submitJobDescription` and `generate` functions in
`artifacts/resume-tailoring/src/App.tsx` assemble the Zod-validated operation
requests and call the generated API hooks. The normal generation route is
`handleGenerate` in `artifacts/api-server/src/routes/product.ts`; it validates
`GenerateRequestSchema` and dispatches through `ProviderAdapterRegistry`.

Each adapter builds an operation-specific prompt from the same source resume,
parsed job description, profile, options, and generation type:

- `OpenAIAdapter.generate` uses `buildOpenAIGenerationMessages` in
  `artifacts/api-server/src/adapters/openai.ts`.
- `AnthropicAdapter.generate` uses `parseOperation` in
  `artifacts/api-server/src/adapters/anthropic.ts`.
- `GeminiAdapter.generate` uses `operationPrompt` in
  `artifacts/api-server/src/adapters/gemini.ts`.
- `MistralAdapter.generate` and `OpenCodeGoAdapter.generate` use their
  `messages` builders in `artifacts/api-server/src/adapters/mistral.ts` and
  `artifacts/api-server/src/adapters/opencode-go.ts`.

Local's `/api/local-provider/prepare` route uses the same exported
`buildOpenAIGenerationMessages` function. The browser sends those messages to
the configured OpenAI-compatible `/v1/chat/completions` endpoint. The request
contains no API key.

## Response parsing and guard

The remote adapters extract provider-specific response text and call
`generateWithGuardRetry` in
`artifacts/api-server/src/adapters/provider-common.ts`. That shared function
calls `parseGeneratedContent`, retries one guard rejection with safe reason
feedback, and returns the validated `GenerateResponse`. OpenAI-compatible
response extraction is handled by
`extractOpenAICompatibleCompletionContent` in `openai.ts`; Anthropic and Gemini
have provider-specific extractors in their adapter files; Mistral and OpenCode
Go use the shared OpenAI-compatible adapter transport.

`parseGeneratedContent` normalizes supported JSON or prose response shapes,
then calls `guardGeneratedResponse` before returning any generated content.
The guard and its extraction helpers live in `provider-common.ts`. Current
checks reject unsupported email and phone patterns, bracketed cover-letter
placeholders, a cover letter missing the parsed company, and resumes that add
or omit the currently recognized years, contact details, addresses, education
and schools, certifications, listed or recognized skills, employers, job
titles, metrics/numbers, awards, or language details. These are normalized
pattern checks, not general fact checking.

Local's `/api/local-provider/validate` route uses
`extractOpenAICompatibleCompletionContent` and calls that same
`parseGeneratedContent` function with the submitted source resume and parsed
job description. It does not have a separate or weaker guard. The endpoint
validates and processes the request in memory; it does not persist request
bodies, prompts, responses, or keys. Local drafts continue through the
existing browser-side save path.

## Data boundary

Local sends the source resume and parsed job description to the stateless
Draftline API for prompt construction, and sends the provider response back to
that API for extraction and guard validation. The API does not store those
values. The browser then saves accepted generated content through the existing
local workspace storage. Browser-to-Local connectivity and the Local server's
CORS configuration depend on the user's local endpoint and were not verified
against a live model in this environment.
