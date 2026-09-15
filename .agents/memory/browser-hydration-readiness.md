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

Active workspace hydration may safely precede library hydration when its
draft-linked records are read as one multi-store snapshot, while broad
single-store list reads refresh afterward. Browser delay fixtures should preserve
that distinction.

**Why:** Delaying every IndexedDB read would test the old blocking behavior
rather than prove that unrelated history no longer gates the editor.

**How to apply:** Keep draft, linked source records, and linked generations on
the fast path; delay or fail only the secondary list reads when testing readiness
and late-library correctness.

Browser fixtures that seed IndexedDB after opening the app must wait for the
initial workspace hydration marker to disappear before writing records and
reloading. Otherwise the app's first empty hydration can overwrite the seeded
draft.

**Why:** The initial render exposes editable controls before its asynchronous
snapshot read finishes, so seeding during that window races with the app's
empty-state persistence.

**How to apply:** On a fresh page, wait for the restoring marker to be absent
before seeding records; after reload, wait for restored values or a
state-specific control before continuing.

Rich-editor browser fixtures should wait for the restored generated value before
opening the editor, then assert the editor's save state after reload. Waiting
only for the open-editor button can race the generation baseline used to mount
the editor.

**Why:** Rich editor mounting depends on both the restored draft content and
its generation baseline, which may settle in separate React renders.

**How to apply:** After each reload in autosave coverage, wait for the expected
resume or cover-letter generated value before opening the rich editor.