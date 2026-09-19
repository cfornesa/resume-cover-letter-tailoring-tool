---
name: HTML empty paragraph placeholders
description: The HTML representation of intentional blank paragraphs during imported rich-editor hydration.
---

Imported HTML editors commonly represent one empty paragraph as `<p><br></p>`. During visual-line splitting, that placeholder must remain one empty paragraph rather than becoming two paragraphs.

**Why:** A generic `<br>` splitter interprets the placeholder as a break before and after an empty line, doubling blank paragraphs and shifting all following content.

**How to apply:** Normalize a paragraph containing only one placeholder break (plus optional whitespace) to one empty paragraph before splitting other imported hard breaks into separate editor paragraphs.

Export conversion must apply the same normalization to imported rich documents before building PDF or DOCX blocks, while retaining the rich-document marker.

**Why:** A user can download an imported document before an editor update rewrites `<p><br></p>` as `<p></p>`; exporting the placeholder directly turns one empty paragraph into a hard-break run and changes the blank-line count.

**How to apply:** For imported rich content, convert through the editor HTML sanitizer with paragraph splitting enabled, then serialize the normalized HTML again before handing it to format-specific exporters. Do not apply this conversion to legacy plain-text or authored content.

Whitespace-only imported paragraphs must use the same empty-paragraph normalization as `<p><br></p>`.

**Why:** HTML resume generators commonly emit spaces or tabs between paragraph tags; treating those as text makes blank-line counts differ between the editor, PDF, and DOCX paths.

**How to apply:** Normalize whitespace-only `<p>` nodes only when splitting imported visual paragraphs. Keep authored rich HTML and unsupported-markup handling unchanged.