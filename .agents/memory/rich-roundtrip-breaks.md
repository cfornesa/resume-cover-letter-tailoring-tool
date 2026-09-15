---
name: Rich export/import line fidelity
description: Format-specific constraints for preserving blank lines when exported resume files are imported again.
---

PDF exports include a generated title spacer that is not authored content, while later vertical gaps can represent intentional blank lines. DOCX exports represent legacy blank lines as empty paragraphs, which imports must retain.

**Why:** Round-trip checks can pass for visible text while silently dropping intentional blank lines or adding a blank line after the generated title.

**How to apply:** When changing PDF line reconstruction or DOCX paragraph filtering, test authored hard breaks and legacy line-oriented content together, including the title-prefixed exported files.