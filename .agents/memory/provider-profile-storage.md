---
name: Browser AI profile storage
description: The storage boundary for persistent AI provider profiles and tab-scoped credentials.
---

Provider profile metadata persists in localStorage, while provider keys remain only in memory after a server reveal. Keep keys out of metadata, browser storage, UI, logs, URLs, and server state; merge them only in memory for requests.

**Why:** The encrypted server cache is the durable credential source. Persisting a plaintext key in either browser storage or the metadata record would expand the credential exposure boundary beyond the explicit reveal request.

**How to apply:** rehydrate metadata independently, reveal only when a request needs the credential, never expose keys in summaries or logs, and treat malformed metadata or missing keys as unconfigured.

Temporary browser storage failures must not permanently bind the singleton to an unavailable storage handle. Resolve browser storage operations dynamically, preserve the last usable in-memory metadata when a read fails, and provide an explicit rehydrate path after storage recovers.

**Why:** browser storage policy failures can clear or stale an already-open settings view even though storage becomes available again without a reload; retrying only the original storage event is not reliable.

**How to apply:** keep failed local mutations pending until a later successful write, rehydrate on an explicit settings retry and when a tab returns to the foreground, and always merge recovered metadata with only the current tab’s sessionStorage keys.