---
name: Express startup errors
description: The reliable event path for Express HTTP server startup failures
---

Use the returned HTTP server's `listening` and `error` events for startup behavior instead of relying on the callback passed to `app.listen`.

**Why:** Express wraps the listen callback and may invoke it with a startup error, so treating every callback invocation as successful can emit a misleading "Server listening" entry before the safe failure diagnostic.

**How to apply:** Register separate `listening` and `error` handlers immediately after `app.listen`; keep the error handler responsible for the safe diagnostic and non-zero exit.