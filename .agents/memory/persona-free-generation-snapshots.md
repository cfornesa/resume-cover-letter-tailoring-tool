---
name: Persona-free generation snapshots
description: IndexedDB workspace hydration behavior for generated results that have no Persona assignment
---

Workspace snapshots must load generations by `jdId` when the active draft has no `profileId`; the Persona index cannot return unassigned records.

**Why:** Persona-optional generations can be persisted correctly yet disappear after refresh if hydration only queries the profile index.

**How to apply:** Any new generation ownership mode must update snapshot queries, restore logic, and reload tests together.