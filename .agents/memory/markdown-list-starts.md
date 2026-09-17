---
name: Markdown ordered-list starts
description: Markdown-it preserves custom ordered-list starts at the root level but treats non-1 nested ordered markers as text.
---

Markdown-generated rich documents can preserve a custom top-level ordered-list start, but Markdown-it does not parse a nested ordered list whose first marker is not 1. Such nested custom numbering requires a different input representation, such as authored rich HTML.

**Why:** A browser fixture that places a nested list starting at 8 inside a list starting at 4 silently exports the nested markers as text instead of numbering them.

**How to apply:** Keep generated Markdown browser fixtures within Markdown-it’s supported list grammar; use a custom root list plus a separately nested default-start list when testing the generation-to-download path.