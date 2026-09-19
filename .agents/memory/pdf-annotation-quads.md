---
name: PDF annotation quad points
description: Use pdf.js link quad points to map wrapped PDF labels without trusting a broad annotation rectangle.
---

When pdf.js provides a Link annotation's `quadPoints`, map text placements against each validated quad area instead of the annotation's bounding `rect`; retain rectangle mapping only when quad points are absent.

**Why:** Wrapped PDF links can have a bounding rectangle that also covers nearby unrelated text. Quad points identify the intended line fragments, and malformed geometry should not create an unsafe or misleading link.

**How to apply:** Accept both regular arrays and typed arrays from pdf.js, validate finite groups of eight coordinates, derive one area per quad, and keep per-placement destination candidate sets so conflicting annotations remain unlinked.

PDF.js may merge adjacent linked and unlinked words into one text placement; resolve annotation areas at word boundaries within that placement instead of assigning the whole placement to the link.

**Why:** Production PDF exports can combine an inline link with following prose, causing whole-paragraph link runs when placement-level mapping is used.

**How to apply:** Split affected placements into token-sized runs using their horizontal geometry, preserve spaces only when the annotation covers them reliably, and keep ambiguous token candidates unlinked.