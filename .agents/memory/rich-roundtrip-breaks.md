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

Generated Markdown section spacing does not create empty DOCX paragraphs; fixtures
that need to verify authored blank-line preservation must include explicit empty
rich paragraphs at the intended boundaries.

**Why:** Markdown block separation is structural, so a round-trip assertion that
only adds blank source lines can still pass while Word empty paragraphs are never
exercised.

**How to apply:** Add explicit empty paragraphs to long DOCX fixtures and compare
line arrays without filtering empty entries, while separately checking the
generated title spacer is not treated as authored content.

Rich-document plain-text projections must retain repeated paragraph separators;
only plain-text input normalization should collapse excessive blank lines.

**Why:** The rich representation is the source of truth for editor hydration,
and collapsing its separators makes a later save/reload lose authored empty
paragraphs even when the sanitized HTML still contains them.

**How to apply:** Keep rich round-trip assertions on the rich blocks or rich
plain-text projection, separately from normalized legacy `rawText` fallbacks.

PDF page-boundary fixtures must keep each authored paragraph below the renderer's
wrapping threshold when the test is about page joins or blank paragraphs.

**Why:** Wrapped PDF lines are intentionally recombined by the importer, so long
fixture paragraphs can obscure the exact authored block boundaries under test.

**How to apply:** Use short repeated paragraphs to create document height, then
assert the explicit empty paragraph separately from the importer-created page-join
gap.

Production rich cover-letter PDF joins add one imported blank block between pages;
when a fixture contains authored gaps before multiple joins, the expected block
order must account for both kinds of blank blocks.

**Why:** A long export can have page joins in the middle of the authored
content, so counting only authored empty paragraphs makes the regression
assertion fail for the wrong reason or miss a stateful join bug.

**How to apply:** Keep rich cover-letter fixture paragraphs short and linked on
each page, then assert the full block sequence and subtract the known page-join
separators when checking authored blank-line count.

PDF text extraction does not carry authored paragraph semantics; visual wrapping
and authored block boundaries must be distinguished through stable exporter
geometry and tested together with intentional blank paragraphs.

**Why:** Treating every extracted line as a paragraph breaks wrapped prose, while
merging every adjacent line breaks existing hard-break and short-paragraph imports.

**How to apply:** Keep wrapped cover-letter coverage on the production export path,
assert the wrapped text is one rich block, and retain separate blank-line
assertions for nearby authored blocks.

Cover-letter PDF joins need confidence from both sides: a substantial final
paragraph can justify checking a short first line on the next page, but short
paragraph starts still need corroborating continuation text.

**Why:** PDF extraction resets line coordinates at each page; relying only on the
next page's first visual line rejects valid short continuations, while relying on
the previous page alone can merge unrelated paragraphs.

**How to apply:** Carry wrapped-paragraph confidence across cover-letter pages,
strip rich-document markers before joining page HTML, and restore a word
separator at the seam. Keep short-paragraph and authored-blank-line assertions.