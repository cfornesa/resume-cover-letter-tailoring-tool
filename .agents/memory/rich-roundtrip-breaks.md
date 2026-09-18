---
name: Rich export/import line fidelity
description: Format-specific constraints for preserving blank lines when exported resume files are imported again.
---

PDF exports include a generated title spacer that is not authored content, while later vertical gaps can represent intentional blank lines. DOCX exports represent legacy blank lines as empty paragraphs, which imports must retain.

**Why:** Round-trip checks can pass for visible text while silently dropping intentional blank lines or adding a blank line after the generated title.

**How to apply:** When changing PDF line reconstruction or DOCX paragraph filtering, test authored hard breaks and legacy line-oriented content together, including the title-prefixed exported files.

Generated Markdown PDF fixtures should separate each intended visual line with an
explicit paragraph break; consecutive Markdown source lines become soft-break
paragraphs and PDF text extraction can reflow them during a round trip.

**Why:** A fixture that relies on consecutive source lines can fail or pass because
of exporter wrapping rather than because page joins or imported line boundaries changed.

**How to apply:** Use blank Markdown lines between generated fixture entries when
the test is meant to isolate page boundaries, punctuation, or link preservation.

Application DOCX exports prepend the generated document title, so a re-export of
an imported rich document must avoid treating that already-imported leading
title as body content.

**Why:** Importing an exported DOCX retains the title as a normal paragraph;
prepending it again changes the saved document on every subsequent export.

**How to apply:** Repeated DOCX round-trip tests should export the imported rich
document itself and compare both visible source order and rich-document text.