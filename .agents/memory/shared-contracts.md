---
name: Shared contract generation
description: The canonical runtime contract package and its OpenAPI generator boundary
---

The runtime schemas in the shared contract package are the authority for browser, API, storage, and adapter boundaries. OpenAPI remains the transport/code-generation mirror, not a second hand-authored runtime validator.

**Why:** The OpenAPI generator's Zod output creates names that overlap with domain record types and automatically appends barrels. Keeping the Zod barrel disabled prevents generated types from shadowing the runtime schemas while preserving generated client code.

**How to apply:** Add new product records and normalized provider outputs to the shared runtime module first, mirror them in OpenAPI, regenerate clients, and keep canonical exports explicit.

Generated client files are outputs, not feature-extension points: use the generated operation function and its request options for behavior such as abort signals, or change the generator configuration/source before regenerating.

**Why:** The contract check regenerates OpenAPI clients and replaces manual edits, so direct changes to generated transport code are both fragile and rejected by validation.

**How to apply:** Keep UI-specific cancellation and freshness guards at the caller, passing `signal` through the generated function's `RequestInit` options rather than hand-editing generated mutation wrappers.