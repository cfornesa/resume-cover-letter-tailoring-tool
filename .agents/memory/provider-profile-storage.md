---
name: Browser AI profile storage
description: The storage boundary for persistent AI provider profiles and tab-scoped credentials.
---

Provider profile metadata and provider keys persist in separate localStorage records. Keep keys out of the metadata record, UI, logs, URLs, and server state; merge them only in memory for requests.

**Why:** sessionStorage caused saved profiles to show “No key saved” after a republish or new browser context, blocking generation even though the profile metadata remained. Separate localStorage records preserve access without putting secrets in ordinary profile metadata.

**How to apply:** migrate legacy sessionStorage keys when present, keep the key vault synchronized with profile IDs, never expose keys in summaries or logs, and treat malformed metadata or missing keys as unconfigured.

Temporary browser storage failures must not permanently bind the singleton to an unavailable storage handle. Resolve browser storage operations dynamically, preserve the last usable in-memory metadata when a read fails, and provide an explicit rehydrate path after storage recovers.

**Why:** browser storage policy failures can clear or stale an already-open settings view even though storage becomes available again without a reload; retrying only the original storage event is not reliable.

**How to apply:** keep failed local mutations pending until a later successful write, rehydrate on an explicit settings retry and when a tab returns to the foreground, and always merge recovered metadata with only the current tab’s sessionStorage keys.