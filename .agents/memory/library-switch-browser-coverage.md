---
name: Library switch browser coverage
description: Durable browser-test guidance for saved-job selection and parsed-result pairing.
---

When a browser test seeds workspace records, perform the seed while the autosaving workspace is not mounted, then verify the selected record’s ID, source text, and parsed fields after each library switch and after reload.

**Why:** A mounted workspace can still have an older in-memory draft during hydration, so external fixture writes can be overwritten by a legitimate autosave and make the test assert the wrong failure.

**How to apply:** Navigate to the library before seeding source and saved-job records, wait for the draft write to commit, select each job through the library, and assert the matching parsed inputs rather than only checking the job text.