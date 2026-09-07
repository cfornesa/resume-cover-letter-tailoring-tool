---
name: Production guard privacy
description: The privacy boundary for production fixture checks that run in CI.
---

Production fixture guard failures should report only the actionable stage label; command logs, source text, credentials, and provider or fixture payloads must not be copied into the thrown CI diagnostic.

**Why:** Build and service output can contain source text or provider responses even when obvious credentials are redacted, so output redaction is not a reliable privacy boundary.

**How to apply:** Keep production smoke-test wrappers generic and cover each API, frontend, server-start, and browser stage with focused assertions that reject raw operation output and diagnostic payloads.

Bounded diagnostic tests should generate large noisy payloads inside the child process rather than embedding them in the command arguments, because command failures include their arguments separately from capped process output.

**Why:** Embedding the noise in a test command can make the wrapper error itself exceed the diagnostic bound and obscure whether stream capture is safe.

**How to apply:** Keep child command strings compact while having the child expand large stdout and stderr payloads at runtime.

When a diagnostic keeps only a tail, retain bounded context immediately before the cut and sanitize any sensitive match crossing that boundary before applying the normal redaction patterns.

**Why:** Redaction cannot recognize a credential or URL userinfo value after its identifying prefix was discarded by truncation.

**How to apply:** Also discard an incomplete leading token when the cut is inside a token, while preserving a token that begins at a clean whitespace boundary so actionable markers remain visible.