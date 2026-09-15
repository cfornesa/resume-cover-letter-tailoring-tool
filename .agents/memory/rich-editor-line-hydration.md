---
name: Rich editor line hydration
description: Why legacy resume line breaks are separated before TipTap list input and what future rich-content migration must preserve.
---

Legacy line-oriented resume text should hydrate into separate paragraphs before TipTap input rules run. This keeps typing `* ` scoped to the active line instead of converting an entire paragraph that contains several hard breaks. Rich documents now record imported versus authored provenance; old marked records remain unknown until a saved upload source identifies them.

**Why:** TipTap treats a list marker typed after a hard break as acting on the containing paragraph. Existing resume text commonly stores visual lines inside one paragraph, which makes a marker unexpectedly capture the whole document section.

**How to apply:** Split imported-provenance documents during source-editor hydration, split unknown marked content only when its record is known to be an upload, and serialize edits with authored provenance so intentional hard breaks remain stable on reload.