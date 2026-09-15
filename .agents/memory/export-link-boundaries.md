---
name: Export link boundaries
description: Preserve distinct rich-link runs during export wrapping while reusing DOCX relationship targets by destination.
---

Rich-link identity and text-wrapping chunks are separate concerns: adjacent anchors with the same destination must remain distinct clickable runs, while chunks produced by wrapping one anchor may still merge for layout.

**Why:** Treating every same-target run as mergeable loses adjacent annotations; treating every wrapped chunk as distinct creates fragmented annotations inside one link.

**How to apply:** Preserve source-run boundaries before export, let each renderer reuse a destination relationship or annotation target as appropriate, and test both adjacent repeated links and long wrapped link text.