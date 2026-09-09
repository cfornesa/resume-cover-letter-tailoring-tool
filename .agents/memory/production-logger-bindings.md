---
name: Production logger bindings
description: The separate Pino serialization path used by child and bound logger context.
---

Pino child bindings and `setBindings` values are serialized before call-level log hooks can filter them. Production loggers must sanitize those bindings separately, while passing pino-http request, response, and error bindings through the existing safe serializers.

**Why:** A call-field allowlist alone leaves future bound resume text, generated drafts, provider payloads, or credentials exposed; dropping request bindings outright also removes safe request correlation from pino-http logs.

**How to apply:** Keep production binding tests multilingual and include child plus `setBindings` context. Preserve only documented correlation and diagnostic fields, and serialize `req`, `res`, and `err` to their safe shapes before binding them.