- Tasks are GitHub issues, one at a time
- Read the acceptance criteria before starting and before closing
- Commit regularly

## Project-task and GitHub issue reconciliation

The product backlog in `_docs/tasks.md` is the canonical mirror for the
historical product issues. Replit project tasks are reconciled separately with
`pnpm run github:tasks`. Keep `_docs/project-task-inventory.json` as sanitized
reference/title/state metadata and `_docs/github-task-mapping.json` as the
explicit crosswalk. Do not match records by title similarity.

The command is read-only by default:

```sh
pnpm run github:tasks -- --report _docs/github-task-reconciliation.md
```

After reviewing the report, an intentional write run may be invoked with
`--apply`. It reads every issue page with `state=all`, filters pull requests,
preserves human-authored issue content, and manages only its delimited
cross-link blocks. It never creates issues for proposed drafts, reopens or
cancels cancelled work, deletes history, or closes an issue solely because no
task currently points to it.

Active task states map to open canonical issues; completed states map to
closed canonical issues. Parent, superseded, and non-product verification
tasks must be explicit exceptions in the mapping file. Duplicate or
ambiguous markers are report-only failures, not opportunities to guess.

## Merge policy

- Pull requests targeting `main` must pass the required `GitHub parity` status
  check before they can merge.
- A failing or missing parity check blocks the merge, ensuring the checked-out
  revision and the GitHub repository contents remain synchronized.

Roles

- PM - grooms a task before anyone implements it, follows `_docs/team/pm.md`
- Engineer - implements one groomed task, follows `_docs/team/software-engineer.md`
- QA - checks the result against the acceptance criteria, follows `_docs/team/qa-engineer.md`