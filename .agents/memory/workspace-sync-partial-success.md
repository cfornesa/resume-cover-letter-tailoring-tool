---
name: Workspace sync partial success
description: Keep primary saved-record confirmation separate from best-effort workspace handoff failures.
---

When a library record is persisted before a related active-workspace update, a failure in the second write must not surface as failure of the primary save. Confirm the saved record, preserve existing workspace text, and offer a retry for only the follow-up synchronization.

**Why:** Treating the follow-up write as one transaction with the primary save encourages duplicate submissions and leaves the user unsure which local record is authoritative.

**How to apply:** Make the workspace handoff update only the association fields it owns, retain a retryable sync state after failure, and let retry reuse the persisted record without reopening or resubmitting the source form.