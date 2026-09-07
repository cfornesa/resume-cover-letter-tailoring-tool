---
name: Browser provider-error privacy
description: How browser privacy regressions should distinguish error surfaces from intentionally visible source inputs.
---

Privacy assertions for provider failures should inspect the operation’s rendered feedback element and its markup, not the entire page text.

**Why:** Source editors intentionally keep the submitted resume and job-description text visible so users can retry. A whole-page assertion would confuse required input retention with leaking provider payload details.

**How to apply:** Include malformed provider payload markers and private request markers in the fixture, then assert neither appears in the feedback text or markup while separately verifying the source editors still retain their values.