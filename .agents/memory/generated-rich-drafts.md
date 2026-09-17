---
name: Generated rich draft normalization
description: The boundary between provider Markdown, stored rich documents, and legacy/source text hydration.
---

Provider-generated content should be normalized into the existing serialized rich-document format before saving. Legacy plain-text or Markdown-only generations may be parsed when opening the generated editor, but generic source-text hydration must remain plain-text-first.

**Why:** Generated drafts are exported to PDF/DOCX and shown in the rich editor, while source resumes and older saved records may contain literal punctuation that must not be reinterpreted as Markdown.

**How to apply:** Use the shared safe Markdown renderer only in generated-content paths or explicit generated-editor options; preserve the rich-document sanitizer and initialize saved-time metadata after the generation record is successfully persisted.