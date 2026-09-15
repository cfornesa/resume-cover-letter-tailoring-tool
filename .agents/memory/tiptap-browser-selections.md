---
name: TipTap browser selections
description: Reliable selection setup for browser smoke tests that exercise TipTap toolbar marks.
---

Native DOM ranges are not always reflected in TipTap's internal selection before a toolbar action runs. After creating a range, dispatch `selectionchange` and wait for a couple of animation frames before clicking the toolbar control.

**Why:** Directly applying a link through the mobile popover can otherwise produce no mark even though the browser visibly highlights the intended text.

**How to apply:** Use this synchronization whenever a browser test selects rich-editor content through `window.getSelection()` and then invokes a TipTap formatting control.