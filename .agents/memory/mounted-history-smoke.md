---
name: Mounted history smoke tests
description: Headless Chromium can update a mounted URL without immediately reconciling the client-rendered route after browser history navigation.
---

Mounted production smoke tests should use real browser back/forward navigation, then reload the resulting mounted URL before asserting route-specific content and backend status.

**Why:** In the production preview harness, the URL changed on history navigation while the previous route's DOM remained rendered; asserting immediately made the check flaky or falsely fail.

**How to apply:** Keep the history transition itself in the smoke test, then use the generic browser reload helper and assert the expected mounted pathname, page content, and backend indicator.