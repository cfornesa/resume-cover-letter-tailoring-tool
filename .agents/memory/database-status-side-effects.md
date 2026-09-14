---
name: Database status side effects
description: Workspace configuration cleanup after database reachability probes
---

Database reachability/status tooling can add a database module declaration to root project configuration even when the product does not use database-backed storage.

**Why:** A verification probe should not leave unrelated deployment or toolchain changes in the task diff.

**How to apply:** Check git status after database probes and restore any unrelated configuration through the platform’s validated configuration replacement flow before completing the task.