---
name: Task sync CLI paths
description: Repository-root inputs must remain usable when pnpm runs a filtered workspace script.
---

The project-task/GitHub sync command resolves relative inventory, mapping, and
report paths from the repository root when the package runner changes the
current working directory.

**Why:** `pnpm --filter` can execute the script with the scripts workspace as
its working directory, while the checked-in reconciliation files live at the
repository root.

**How to apply:** Keep CLI defaults repository-relative and test both direct
workspace execution and root-level `pnpm run` invocation.