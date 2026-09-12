---
name: Browser test loader
description: The supported runner for browser smoke tests that import workspace TypeScript modules.
---

Browser smoke tests must run through the resume-tailoring package's local `tsx` test runner rather than direct Node.

**Why:** Direct Node execution cannot resolve the workspace's extensionless TypeScript imports, so it fails before any browser test runs.

**How to apply:** Use the package's browser-test script or invoke its `tsx --test` command with Node test options before the test file path.