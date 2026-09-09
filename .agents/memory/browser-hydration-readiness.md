---
name: Browser hydration readiness
description: Reliable browser-test synchronization for workspace controls restored from IndexedDB.
---

Browser smoke tests must wait for a restored value or an explicit mounted-state marker, not merely for a textarea or button to appear. Route navigation can render the initial empty controls before IndexedDB hydration completes, and immediate synthetic input or clicks can be ignored or race with the restore.

**Why:** The workspace intentionally hydrates saved drafts asynchronously, so DOM presence is not proof that React state or persistence-backed controls are ready.

**How to apply:** After reloads or client-side navigation, wait for the expected textarea values before asserting or exporting. On a fresh page, wait for a state-specific rendered marker before dispatching synthetic input or clicking controls.

When checking a transient restore marker over the browser protocol, capture its
status and the absence of editable controls in one evaluation. Separate
round-trips can allow hydration to finish between assertions and make a valid
intermediate state look flaky.