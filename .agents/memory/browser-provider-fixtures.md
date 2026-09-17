---
name: Browser provider fixtures
description: Reload behavior for the resume-tailoring browser provider mock
---

Browser smoke tests that reload the resume-tailoring page must reinstall the page-memory provider mock and transient provider settings before exercising provider-backed actions. The mock is installed on `window`, and the API key is intentionally transient rather than reload-persistent.

**Why:** A real page reload clears both kinds of state. Without restoring them, a test can mistake missing fixture setup for a regression in local recovery or provider retry behavior.

**How to apply:** After `reloadPage` in a provider-backed scenario, install the mock again and save the test provider settings before clicking parse, generate, or ATS actions. Keep local-storage recovery assertions independent of the provider request count across the reload.

The provider fixture checkbox and selected fixture mode are also page-memory state; a reload can preserve generated records while leaving provider-backed controls disabled until the fixture is enabled again.

**Why:** Recovery tests that reload after successful generation otherwise fail before the recovery action, making a fixture setup regression look like a saved-time regression.

**How to apply:** After a reload, verify the fixture checkbox and mode immediately before starting a new provider-backed action, even when the generated result itself restored successfully.

Fixture-backed requests are already authorized by the fixture setting, so their post-response freshness guards must not require a real provider profile key. Keep the epoch and fixture-enabled checks, but use the saved-key check only for real provider requests.

**Why:** A successful fixture response was previously discarded after the request completed because the shared guard still looked for a transient API-key profile. The UI then showed no generated content or success feedback even though the fixture endpoint succeeded.

**How to apply:** When adding or changing parse, generation, or ATS completion guards, branch authorization by request mode and keep the existing revocation epoch check for both modes.

Browser fixtures for provider-backed settings must mirror the encrypted credential API: accept create/list/reveal calls, return metadata without the plaintext key, and return the key only from reveal so settings tests exercise the real save path.

**Why:** The settings UI no longer persists provider keys through the legacy local-settings-only flow; a fixture that omits the credential route makes profile save hang or fail before the provider workflow can run.

**How to apply:** Keep credential API request records separate from provider-operation records, assert the current sanitized save feedback, and use only the sanitized provider error message in mocked failure responses.

Generation and export tests that replace provider API fetches can seed a
transient test profile through `providerSettingsStore` instead of navigating
the Settings page; reserve the UI path for credential-API coverage.

**Why:** The Settings page depends on the API credential service, while
page-level provider mocks should stay focused on the generation or export flow
and not require a second service.

**How to apply:** After installing the page mock, save a test-only provider
profile in the tab, then wait for the provider setup notice to disappear before
starting parse or generation.

Mounted ownership fixtures must use separate browser user-data directories for separate provider owners. Direct API probes from a browser must also send that browser's stored client-identity header.

**Why:** Chromium tabs share localStorage and therefore intentionally share the provider owner; omitting the ownership header tests request validation rather than cross-owner isolation.

**How to apply:** Launch a second Chromium profile when testing browser ownership boundaries, assert distinct stored client IDs, and treat the second owner's own records as allowed while rejecting the first owner's credential ID.