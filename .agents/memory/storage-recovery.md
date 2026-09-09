---
name: Browser storage recovery
description: Local IndexedDB recovery must allow a later retry after a browser policy failure.
---

If an IndexedDB open fails because browser storage is blocked, unavailable, or temporarily over quota, discard the cached open promise before surfacing the safe error category. A later user retry must start a fresh open attempt.

**Why:** Browser storage policies can change while the page remains open, and caching the rejected promise turns a recoverable failure into a permanent one.

**How to apply:** Keep raw DOMException details inside the storage classifier, expose only category-specific guidance in the UI, and verify that enabling storage before clicking Retry clears the alert after a successful write. If the initial workspace snapshot read fails, retry the complete snapshot hydration—not only a draft write—and keep editors gated until the linked job insights and generations are restored.