---
name: Workspace validation setup
description: Non-obvious local validation requirements for this pnpm workspace.
---

When validating workspace package changes, generated library declarations and
workspace links can lag behind the source tree in the existing checkout.
Refresh the relevant library output before judging type errors, and run Vite
builds with the required PORT and BASE_PATH environment variables.
Preserve the existing formatting of the large root browser suite; whole-file
formatting can create a noisy whitespace diff unrelated to a focused test edit.

**Why:** A stale workspace link or missing Vite environment variable can look
like a regression in the edited frontend even when the source is valid.

**How to apply:** Prefer the repository's normal typecheck/build commands in a
configured workflow; direct checks for dependent composite packages must rebuild
their referenced libraries first, while root validation should use the workspace
composite library typecheck. If local validation fails before reaching changed
code, refresh declarations and report the underlying environment issue
separately. Vite's production preview does not inherit the development server
proxy, so production frontend smoke runs must provide the API proxy under both
`server` and `preview`. Browser tests stored at the workspace root must
be invoked from the filtered package with paths relative to that package; pass
multiple files as separate commands when pnpm exec collapses arguments. If the
full long browser file fails after unrelated earlier cases, rerun the named
case alone before attributing the failure to a focused UI change. When browser
cases share local dev-server and Chromium resources, run the full file with
test concurrency disabled to avoid cross-case timing noise, and use
`git diff --check` plus the focused diff to ensure validation formatting does
not expand the task's scope. After navigating back from Settings, wait for the
hydrated library selector before asserting the active saved profile; workspace
 action controls can appear first.

When using Node's test-name filter through pnpm exec, place the filter option
before the test file so the runner does not start the entire suite.

Paged browser fixtures should wait for the page marker to change and then for
singular row selectors after clicking navigation. Baseline records can occupy
the final page, so archive assertions should verify bounded page changes rather
than assume a particular archive record is on the last page.