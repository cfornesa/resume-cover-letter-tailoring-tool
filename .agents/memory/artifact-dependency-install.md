---
name: Artifact dependency installation
description: Preview workflows can start with declared artifact dependencies missing from node_modules.
---

When an artifact's workflow reports a missing import for a package already declared in that artifact, restore dependencies with a filtered package install before changing application code.

**Why:** The resume-tailoring preview initially failed on its existing PDF importer because the declared PDF package was absent from the installed workspace, not because the importer or new feature was broken.

**How to apply:** Check the artifact package manifest and lockfile first; use a package-manager install scoped to the artifact, then restart the managed workflow and verify the preview.