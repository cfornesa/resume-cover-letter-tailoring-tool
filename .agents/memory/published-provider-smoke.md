---
name: Published provider smoke checks
description: What can be verified in a published client-heavy app without an approved upstream provider credential
---

Published builds intentionally disable the development provider fixture. A real resume and cover-letter generation pass therefore requires an approved upstream credential or an explicitly approved production-shaped provider; health, routing, local persistence, and sanitized malformed-response behavior can be verified independently.

**Why:** Treating a disabled production fixture or an injected browser mock as a live provider check can report success without proving the deployed API path.

**How to apply:** Record the published URL and provider-independent assertions separately. If no approved credential is attached, report generation/reload as blocked rather than recording a credential, raw provider response, or simulated upstream success as live evidence.