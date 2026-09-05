---
name: OpenAPI URI compatibility
description: The current Orval and Zod versions have a generator edge case for URI-formatted operation fields.
---

For request fields that must be URL-like and are emitted into generated Zod operation schemas, mirror the runtime URL validator with an HTTP(S) pattern in OpenAPI rather than `format: uri`. Keep the canonical runtime schema strict with `z.string().url()`.

**Why:** The installed Orval version emits `zod.url()` for operation-body URI fields, but the workspace uses Zod 3, where that API is unavailable. The generated library then fails typecheck even though the runtime contract is valid.

**How to apply:** Use the HTTP(S) pattern only on newly generated operation-body fields, regenerate through the supported command, and verify both generated library typecheck and the canonical runtime tests.