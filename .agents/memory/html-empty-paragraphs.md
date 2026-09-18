---
name: HTML empty paragraph placeholders
description: The HTML representation of intentional blank paragraphs during imported rich-editor hydration.
---

Imported HTML editors commonly represent one empty paragraph as `<p><br></p>`. During visual-line splitting, that placeholder must remain one empty paragraph rather than becoming two paragraphs.

**Why:** A generic `<br>` splitter interprets the placeholder as a break before and after an empty line, doubling blank paragraphs and shifting all following content.

**How to apply:** Normalize a paragraph containing only one placeholder break (plus optional whitespace) to one empty paragraph before splitting other imported hard breaks into separate editor paragraphs.