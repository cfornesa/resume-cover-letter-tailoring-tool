---
name: Browser test baseline comparison
description: How to separate a pre-existing browser harness failure from newly added coverage.
---

When a focused browser test fails before reaching changed assertions, rerun the same test against the repository baseline before changing implementation code.

**Why:** Nested-route library remounts can time out independently of the pagination assertions, and treating that baseline failure as a regression leads to unrelated fixes.

**How to apply:** Keep the changed test and baseline result separate in validation notes; use static checks and an adjacent passing browser test to validate the new test file when the baseline failure remains.