---
name: In-flight generated results
description: How to keep late provider responses safe when cross-tab deletion removes their saved record.
---

When a provider request owns a generated result, track that request's generation separately from the saved-record baseline. Cross-tab deletion can remove the baseline and trigger synchronization that clears the visible generated draft before the response returns.

**Why:** The late write must be rejected as a missing record, while the UI still needs the retained draft to display safe retry guidance. Using only the current saved-record list loses the context needed for both behaviors.

**How to apply:** Keep the in-flight generation identity until the request settles, preserve matching draft text only during that interval, and treat a missing target as a user-facing deleted-result outcome rather than generic storage recovery.