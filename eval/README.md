# Draftline baseline evaluation

An eval artefact is a fixed collection of saved test cases used to measure behavior.
A source guard is the existing check that rejects some unsupported or missing draft details.

Method: the scorer sends each saved resume and cover letter through Draftline's current source guard and records the outcomes.

The current guard rejects an email address or phone number absent from the source resume, a bracketed placeholder in a cover letter, and a cover letter missing the parsed company. For resumes, it rejects missing source years, contact details, or listed skills. It does not yet check every drafted fact.

All people, employers, job postings, contact details, and draft text in `cases.json` are fictional. Emails use the reserved `.test` domain and phone numbers use fictional 555-01xx numbers.

Run the baseline scorer from the repository root:

```sh
pnpm --filter @workspace/api-server exec tsx ../../eval/score.ts
```

The script validates the fixtures, calls `parseGeneratedContent` for every resume and cover letter, and writes `baseline-results.json`. It computes each case's planted facts caught or missed, required source facts dropped from the resume, and cover letters missing the target company, then totals those counts.
