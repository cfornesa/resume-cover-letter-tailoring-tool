---
name: Browser AI profile storage
description: The storage boundary for persistent AI provider profiles and tab-scoped credentials.
---

Provider profile metadata may be persistent across browser refreshes, but provider keys must remain scoped to the browser tab. Store metadata in localStorage and keys in sessionStorage, merge them only in the active tab, and treat missing or malformed keys as an unconfigured profile.

**Why:** localStorage is shared by tabs; persisting complete profiles there would leak one tab’s provider access into another. sessionStorage preserves refresh behavior while maintaining the existing transient-access boundary.

**How to apply:** keep request construction dependent on the selected profile’s in-memory/sessionStorage key, never expose keys in summaries or logs, and preserve malformed metadata as unavailable rather than configured.