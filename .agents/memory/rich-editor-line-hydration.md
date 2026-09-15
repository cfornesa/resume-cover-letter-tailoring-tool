---
name: Rich editor line hydration
description: Why legacy resume line breaks are separated before TipTap list input and what future rich-content migration must preserve.
---

Legacy line-oriented resume text should hydrate into separate paragraphs before TipTap input rules run. This keeps typing `* ` scoped to the active line instead of converting an entire paragraph that contains several hard breaks. Authored rich documents may use hard breaks intentionally, so a future migration should distinguish those cases rather than splitting every rich paragraph indiscriminately.

**Why:** TipTap treats a list marker typed after a hard break as acting on the containing paragraph. Existing resume text commonly stores visual lines inside one paragraph, which makes a marker unexpectedly capture the whole document section.

**How to apply:** Keep the line-oriented conversion for legacy/plain source text and add explicit provenance or a richer migration rule before changing how stored rich HTML hard breaks are hydrated.