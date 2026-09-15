---
name: Safe PDF link import
description: Rules for retaining editable hyperlinks while importing selectable-text PDFs.
---

PDF link annotations are untrusted metadata. Preserve only web or mailto destinations that pass strict URL validation and map to exactly one destination per visible text placement; otherwise keep the visible text and use the text-only fallback.

**Why:** PDF viewers and pdf.js can expose unsupported destinations, normalized URLs, or overlapping annotations. Importing them blindly can create unsafe markup or attach the wrong target to visible text.

**How to apply:** Treat annotation mapping as best-effort. Sanitize accepted hrefs through the rich-document serializer, omit unsafe/unmapped/ambiguous annotations without failing the whole import, and keep a user-facing warning when no editable links survive.