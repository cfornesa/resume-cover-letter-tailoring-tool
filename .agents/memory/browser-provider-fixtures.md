---
name: Browser provider fixtures
description: Reload behavior for the resume-tailoring browser provider mock
---

Browser smoke tests that reload the resume-tailoring page must reinstall the page-memory provider mock and transient provider settings before exercising provider-backed actions. The mock is installed on `window`, and the API key is intentionally transient rather than reload-persistent.

**Why:** A real page reload clears both kinds of state. Without restoring them, a test can mistake missing fixture setup for a regression in local recovery or provider retry behavior.

**How to apply:** After `reloadPage` in a provider-backed scenario, install the mock again and save the test provider settings before clicking parse, generate, or ATS actions. Keep local-storage recovery assertions independent of the provider request count across the reload.