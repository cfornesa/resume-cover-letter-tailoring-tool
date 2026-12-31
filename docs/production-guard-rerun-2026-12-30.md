# Production guard rerun with a CI browser

## Run details

- Pull request: [#53](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/pull/53)
- Deciding workflow run: [#19](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/actions/runs/52895837816)
- Browser route: `browser-actions/setup-chrome@v2` installed stable Chrome for Testing. The workflow passed the action's `chrome-path` output to the guard test step as `CHROMIUM_PATH`.
- No production-guard test or application code was changed to obtain these results.

## Privacy

**Verdict: PASS.** The guard test `closes browser connections when tab setup fails` completed successfully: 26 tests passed and 0 failed. The suite launched with the configured Chrome executable and reached its assertions.

## Frontend fixture isolation

**Verdict: PASS.** The guard test `does not render the provider fixture panel in a production frontend` completed successfully: 1 test passed and 0 failed. The suite launched with the configured Chrome executable and reached its assertion.

## Frontend proxy

**Verdict: PASS.** The guard test `connects a production frontend to the production API through its proxy` completed successfully: 1 test passed and 0 failed. The suite launched with the configured Chrome executable and reached its assertion.

## Mounted routes and assets

**Verdict: FAIL — STALE GUARD.** The failing test was `keeps mounted routes and every production asset working after a refresh` in `tests/test-home.test.mjs`. With the browser available, it reached the settings-page text assertion and failed with:

> `[production fixture guard] browser check failed: BASE_PATH "/resume-tailoring/" | page URL "http://127.0.0.1:43439/resume-tailoring/settings" | Error: Timed out waiting for page text.`

The guard expects the exact text `Keep the connection in your hands.`. The current settings page renders `Keep your connections in your hands.`. The page loaded at the mounted settings route, but the assertion is stale relative to the current heading. This is a guard expectation mismatch, not evidence that the route or page is missing.

## Control: API fixture isolation

The API fixture isolation suite passed. This control does not require a browser and remained green in the same run.

## Scope note

The mounted-routes failure is recorded only; it was not fixed in this run. The browser setup allowed all four browser-dependent suites to run, and this report records their first deciding run.

## Addendum: stale settings-heading expectation fixed

- Map: all eight singular strings at `tests/test-home.test.mjs` lines 24896, 24905, 24949, 24958, 25185, 25193, 25269, and 25277 belonged to `production guard stages keeps mounted routes and every production asset working after a refresh`. The singular heading at `App.tsx:4830` belongs to the older `SettingsPage`; `/settings` renders `SettingsPageV2`, whose plural heading is at `App.tsx:5305`.
- Edit: changed only those eight test strings to `Keep your connections in your hands.`. The app and other singular expectations were left unchanged.
- Pull request: [#54](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/pull/54).
- Workflow run: [#22](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/actions/runs/52918246326).
- Mounted routes and assets result: PASS; 1 test, 1 suite, 1 passed, 0 failed. Every assertion in the test ran to completion, including the remaining asset checks.
- Production-guard matrix: all five suites passed, including the other four suites that were already green.
