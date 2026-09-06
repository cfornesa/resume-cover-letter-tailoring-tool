---
name: Related-record restoration
description: The consistency rule for restoring locally saved records that reference parent records.
---

Restoring a locally saved result must validate every required parent record inside the same IndexedDB transaction that writes the result.

**Why:** Separate reads leave a race where another tab can delete a profile or job description after validation, recreating an unusable orphan.

**How to apply:** Include the child and all required parent stores in one read/write transaction; fail with a source-specific error and do not write when any parent is missing.