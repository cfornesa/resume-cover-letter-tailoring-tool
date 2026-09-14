---
name: Rich source persistence validation
description: Rich job-description saves must validate and preserve their optional serialized source alongside normalized visible text.
---

The job-description persistence path must include `richText` in its strict update-input validation whenever parsed results are saved. The visible `jdText` remains the provider-facing value, while the serialized rich source is retained for editor restoration.

**Why:** Strict partial schemas can reject a supported optional field only during the parse-and-save path, leaving the provider request successful but the local save falsely reported as a storage failure.

**How to apply:** When adding or changing rich source fields, check create, update, reload, and provider-facing normalization together; test a parsed save rather than only initial record creation.