---
name: Production guard privacy
description: The privacy boundary for production fixture checks that run in CI.
---

Production fixture guard failures should report only the actionable stage label; command logs, source text, credentials, and provider or fixture payloads must not be copied into the thrown CI diagnostic.

**Why:** Build and service output can contain source text or provider responses even when obvious credentials are redacted, so output redaction is not a reliable privacy boundary.

**How to apply:** Keep production smoke-test wrappers generic and cover each API, frontend, server-start, and browser stage with focused assertions that reject raw operation output and diagnostic payloads.