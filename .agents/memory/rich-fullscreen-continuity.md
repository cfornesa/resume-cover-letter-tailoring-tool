---
name: Rich fullscreen continuity coverage
description: Test isolation needed when formatted source and generated editors share one hydrated workspace.
---

Keep formatted source-editor and generated-editor fullscreen continuity checks independently hydrated, reloading between them when necessary. Rich source hydration can reset the in-memory generated draft controls even though the stored generation remains available.

**Why:** A shared-page test can fail before the generated editor opens, masking the focus and bounded-scroll behavior the test is intended to verify.

**How to apply:** Seed serialized headings, lists, and links in both records, verify each editor's rich structure, and reload between independent source and generated fullscreen scenarios if the generated action is cleared.