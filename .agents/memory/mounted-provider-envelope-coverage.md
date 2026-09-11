---
name: Mounted provider envelope coverage
description: How mounted browser fixtures should catch provider-specific parser regressions.
---

Mounted real-provider browser fixtures should classify parse, generation, and ATS operations separately and emit each adapter’s documented upstream response envelope.

**Why:** A shared OpenAI-shaped response can make a provider-specific parser regression look healthy even when the browser flow reaches the right route and saves a result.

**How to apply:** When adding a provider operation to the mounted matrix, assert the private input reaches the local upstream, return the provider’s real wire shape, and verify the normalized saved result and safe feedback.

Adapter generation tests should also inspect the normalized operation input inside each provider’s request envelope, not only the adapter’s parsed return value.

**Why:** Providers place the prompt in different fields and message slots, so a successful normalized response can hide a provider-specific Persona or prompt-shape regression.

**How to apply:** Keep persona-linked payload assertions alongside null/omitted-Persona cases whenever a live adapter operation is added or changed.