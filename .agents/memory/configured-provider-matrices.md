---
name: Configured provider matrices
description: The durable boundary between configured provider registration and privacy fixture coverage.
---

Configured provider inventories should be owned by the adapter factory used by the runtime, and privacy/error matrices should enumerate the registry created from that same factory. Provider-specific transport fixtures should separately assert that every non-default envelope is represented.

**Why:** A hand-maintained test list can continue passing after a provider is registered elsewhere, leaving its generation failure responses outside privacy coverage.

**How to apply:** When adding a provider, update the shared configured factory and its provider-specific transport fixture together; make the tests fail on inventory or fixture drift rather than silently skipping the provider.