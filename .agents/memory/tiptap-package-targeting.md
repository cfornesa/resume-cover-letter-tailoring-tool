---
name: TipTap package targeting
description: Artifact-specific TipTap dependencies must be added to the frontend package rather than the monorepo root.
---

When adding TipTap packages to this monorepo, target the resume-tailoring workspace package explicitly; the generic package installer defaults to the repository root and is rejected by pnpm's workspace-root guard.

**Why:** The editor depends on frontend-local packages, and adding them at the root creates an unrelated dependency change or fails before installation.

**How to apply:** Use the package-management guidance first; if its installer cannot select the artifact package, use the existing workspace package filter for the dependency operation and verify both package.json and pnpm-lock.yaml.