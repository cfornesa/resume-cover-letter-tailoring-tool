---
name: Parity CLI fixture tests
description: How to run the parity CLI against an isolated temporary Git repository.
---

Command-level parity tests must preserve the temporary repository as the child process working directory because repository discovery uses the process cwd. Invoke the scripts package's local `tsx` binary directly rather than using pnpm directory flags.

When testing a root package script that wraps a nested `sh -c`, append simulated pnpm script arguments to the command string; passing them only as the outer shell's positional arguments will not reach the nested shell.

**Why:** `pnpm --dir` changes the child process cwd to the package directory, so the CLI discovers the workspace repository instead of the temporary fixture and can reach GitHub unexpectedly.

**How to apply:** Create and initialize a temporary Git repository, spawn the local scripts `tsx` binary with the CLI entrypoint, and use environment values that make any bypass fail before network access. For shell-wrapper coverage, replace the inner `pnpm` with a temporary recorder executable and preserve the wrapper's nested-shell argument boundary.