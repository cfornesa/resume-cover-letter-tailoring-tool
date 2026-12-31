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
