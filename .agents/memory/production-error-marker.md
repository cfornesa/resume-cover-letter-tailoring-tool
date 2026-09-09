---
name: Production error marker
description: How production Pino logging preserves a useful safe error marker
---

Production logging must sanitize allowed `err` fields in the production log hook itself, rather than relying on broad Pino redaction.

**Why:** Broad redaction hides the intentional safe failure marker, while removing redaction without hook sanitization lets request logger errors retain sensitive details.

**How to apply:** Keep the production field allow-list, replace `err` with the fixed error serializer before delegating to Pino, and cover both startup failures and request failures.