# Draftline baseline evaluation

An eval artefact is a fixed collection of saved test cases used to measure behavior.
A source guard is the existing check that rejects some unsupported or missing draft details.

Method: the scorer sends each saved resume and cover letter through Draftline's current source guard and records the outcomes.

The current guard rejects email addresses and phone numbers absent from the source resume. For resumes, it also checks years, labeled addresses, education and school details, certifications, listed skills, employers and job titles in dated experience entries or explicit labels, numbers, awards, and language details against the source. It rejects source omissions in those categories, including missing years, contact details, and listed skills. For cover letters, it rejects bracketed placeholders and a missing parsed company.

The guard rejected all 10 planted facts in this eval, including the planted address, degree, certification, skill, employer, metric, award, and language detail. No planted type remains uncaught in this fixed set. These are pattern-based checks, not general fact checking; unsupported claims outside the patterns above can still pass.

All people, employers, job postings, contact details, and draft text in `cases.json` are fictional. Emails use the reserved `.test` domain and phone numbers use fictional 555-01xx numbers.

Run the scorer from the repository root and save a new result without overwriting the baseline:

```sh
pnpm --filter @workspace/api-server exec tsx ../../eval/score.ts --output results-guard-fix-2026-12-30.json
```

The scorer validates the fixtures and calls `parseGeneratedContent` for every resume and cover letter. It records raw source facts missing from each draft separately from source facts dropped in resumes accepted by the guard. The accepted-draft metric also applies to cover letters missing their company name. Counts are calculated by the script and totaled in the selected results file; the original `baseline-results.json` remains unchanged.

## Local provider spike

The Local provider is available in the client only when the build sets
`VITE_DRAFTLINE_LOCAL_PROVIDER=1`; it is off when the variable is absent.
Settings contain only a base URL (default `http://localhost:11434`) and model
name. Local supports draft generation only. Parsing a job description and
running ATS checks still require a saved remote provider.

The browser sends the resume and parsed job description to Draftline's
stateless API to build the existing OpenAI-compatible prompt, sends the prompt
to the configured local endpoint, then sends its response to Draftline's API
for the existing response parsing and source guard. The API does not persist
these values; accepted drafts use the existing browser-local save path. A local
server may need to allow the Draftline browser origin in its CORS settings.
Local uses no API key.

The scorer's fixture validator expects each planted fact to appear in the
fixture draft, so it cannot directly accept arbitrary provider-generated
drafts. `eval/score-provider-drafts.ts` is the minimal harness: it substitutes
provider drafts into temporary copies of the frozen cases, counts only planted
facts actually present in each generated draft, and runs the unchanged scorer
calculations. It changes no source cases or `score.ts`. This reports factual
matches and omissions in supplied drafts; it does not turn an unobserved
planted fact into a caught fact.

Run the Local mock request/parse/guard check over all 20 eval inputs:

```sh
pnpm --filter @workspace/api-server exec tsx ../../eval/local-provider-smoke.ts
```

It starts ephemeral API and OpenAI-compatible mock servers, makes one resume
and one cover-letter request per case, and writes
`results-local-provider-2026-12-31.json`. The fixed mock response is not a live
model result. In this environment no endpoint answered at
`http://localhost:11434`, so the file records the live-model score as
`NOT_CHECKED`; its separate mock score is labeled as mock-only.

To score provider-produced drafts from the frozen cases, supply one draft pair
per case in a JSON file shaped as `{"drafts":[{"caseId":"...","resumeDraft":"...","coverLetterDraft":"..."}]}`:

```sh
pnpm --filter @workspace/api-server exec tsx ../../eval/score-provider-drafts.ts --input eval/provider-drafts.json --output /tmp/provider-results.json
```

Do not treat mock totals as a live-model score or as general fact-checking
evidence. The source guard remains pattern-based.
