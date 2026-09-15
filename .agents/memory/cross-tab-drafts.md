---
name: Cross-tab draft safety
description: Durable design rule for browser-local drafts edited from multiple tabs.
---

Browser-local draft persistence must pair a cross-tab change notification with an optimistic concurrency check on every write. Notifications can let an idle tab adopt a newer snapshot, while active generated-result editors must preserve local text across record refreshes. The compare-and-swap guard turns a stale tab write into an explicit conflict instead of silently losing text.

**Why:** IndexedDB updates do not produce a browser event, and independent tabs can otherwise read the same base draft and overwrite each other in either save order.

**How to apply:** Keep the last committed record with the tab, broadcast committed snapshots, and require an explicit user choice before replacing local unsaved edits or intentionally overwriting a newer tab snapshot. When related metadata such as ATS analysis is saved, advance the same baseline before allowing content edits. Real-browser race tests should let each tab's initial hydration and edit-dialog subscription effects settle before cross-tab writes. Autosave timestamps need their own cross-tab signal, and a failed-save marker must carry its attempt time so delayed older success metadata cannot revive a stale displayed time while a genuinely newer save can replace it.