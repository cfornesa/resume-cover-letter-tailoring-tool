---
name: Provider reset browser coverage
description: The boundary between transient provider access and persistent local workspace records.
---

Provider reset and page reload must re-show the provider setup gate without removing locally saved resume, parsed-role, or generated-result records. A mounted reset must also synchronously invalidate transient parse, generation, and ATS feedback at the storage-event boundary, before React effects run, without clearing resume-save feedback.

**Why:** Provider credentials are intentionally tab-memory only, while workspace records are local browser data; a late response can otherwise settle between access revocation and the next React effect.

**How to apply:** When changing provider settings or gated actions, test save and return, reset while the workspace is mounted, reset and return, then a real reload. Assert parse, generation, and ATS controls separately from local resume save/edit behavior, and keep keys and source inputs out of browser diagnostics.