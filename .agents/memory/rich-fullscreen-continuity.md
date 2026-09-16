---
name: Rich fullscreen continuity coverage
description: Test isolation needed when formatted source and generated editors share one hydrated workspace.
---

Keep formatted source-editor and generated-editor fullscreen continuity checks independently hydrated, and treat non-document-changing TipTap transactions as editor lifecycle noise rather than source edits. Rich source hydration can reset the in-memory generated draft controls even though the stored generation remains available.

**Why:** Fullscreen focus and normalization can emit transactions that do not represent user content changes; forwarding them can clear in-memory generated drafts before the generated editor opens.

**How to apply:** Seed serialized headings, lists, and links in both records, persist source changes only for transactions with `docChanged`, and assert the generated editor opens immediately after source expand/collapse without a reload. In browser fixtures, focus TipTap before setting a nonzero scroll position because focusing can scroll the container back to its top.

When a browser fixture must edit formatted source content and also assert generated-draft continuity, defer the source mutation until the generated-editor assertions finish; source edits intentionally invalidate the generated draft.

**Why:** Applying a source link is a real source change, so later generated-editor checks should not assume the pre-edit generated result still exists.

**How to apply:** Perform pre-apply toolbar geometry checks before continuity assertions, then select and apply the source edit at the end of the fixture.

For generated-editor browser checks, select existing content before asserting that a formatting toolbar action took effect. A collapsed selection can toggle only the future typing mark, leaving the button state unchanged even though the control was clickable.

**Why:** A resize regression test initially treated a successful button click as a formatting change, but TipTap correctly kept the active state false with no selected content.

**How to apply:** Focus the editor, select the saved text, click the formatting control, assert the resulting active state, then undo the temporary format before closing if the test is not about persistence.