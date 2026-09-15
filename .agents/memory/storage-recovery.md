---
name: Browser storage recovery
description: Local IndexedDB recovery must allow a later retry after a browser policy failure.
---

If an IndexedDB open fails because browser storage is blocked, unavailable, or temporarily over quota, discard the cached open promise before surfacing the safe error category. A later user retry must start a fresh open attempt.

**Why:** Browser storage policies can change while the page remains open, and caching the rejected promise turns a recoverable failure into a permanent one.

**How to apply:** Keep raw DOMException details inside the storage classifier, expose only category-specific guidance in the UI, and verify that enabling storage before clicking Retry clears the alert after a successful write. If the initial workspace snapshot read fails, retry the complete snapshot hydration—not only a draft write—and keep editors gated until the linked job insights and generations are restored.

For transient localStorage failures on reload-persistent UI preferences, keep a per-tab sessionStorage fallback, including an explicit empty value for a user-cleared preference, and promote it back to localStorage when storage recovers.

**Why:** React state preserves the preference only for the current mount; without a session fallback, a query entered during the outage can disappear on the next reload, while an empty clear can incorrectly resurrect an older durable value.

**How to apply:** Use the durable localStorage key as the source of truth after a successful write, clear the fallback then, and give a pending session fallback precedence until it is successfully replayed.

For browser metadata cleanup failures, bound background retries with increasing delays and pause after a small number of failures; keep lifecycle or explicit user retries able to attempt recovery immediately.

**Why:** A storage policy that stays blocked can otherwise leave every open tab doing high-frequency work for its entire lifetime, while storage may become available later without a page reload.

**How to apply:** Reset the retry budget after all pending metadata clears successfully, and let a successful manual retry cancel any pending timer.

When testing cleanup of aggregate browser metadata, block both set and remove operations for the metadata key.

**Why:** Removing one record usually rewrites the remaining map with `setItem`; blocking only `removeItem` does not simulate a failed cleanup while sibling metadata remains.

**How to apply:** Keep the browser fixture's failure mode scoped to the metadata keys, then verify the record deletion and metadata retry independently.