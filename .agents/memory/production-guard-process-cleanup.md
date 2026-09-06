---
name: Production guard process cleanup
description: Process lifecycle details for browser-backed production smoke checks.
---

Production guard cleanup must treat a child with a non-null `signalCode` as exited even when its `exitCode` remains null.

**Why:** Node reports signal-based termination through `signalCode`; checking only `exitCode` can make cleanup try to kill an already-exited child again and can make failure-path tests report a false orphan.

**How to apply:** Track every API, frontend, and browser child as soon as it is spawned, put temporary browser-profile creation inside the same `try/finally`, and make cleanup best-effort so the original setup failure remains visible.