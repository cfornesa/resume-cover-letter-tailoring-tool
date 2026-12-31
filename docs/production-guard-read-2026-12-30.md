# Production guard CI read — 2026-12-30

## Scope and evidence

Read the most recent `GitHub parity` workflow run on current `main` at commit
`a3c944c964313914d1683a0b3323bb7567386cbc` (run
[52892683313](https://github.com/cfornesa/resume-cover-letter-tailoring-tool/actions/runs/52892683313)).
The four requested production-guard suites failed. The API fixture-isolation
suite passed and is included as a control. No production-guard test was rerun
and no guard failure was changed in this step.

The shared browser launcher in `tests/test-home.test.mjs` uses
`CHROMIUM_PATH` when set, otherwise it checks the Replit-specific
`/repl/tools/bin/chromium` path. The GitHub workflow does not set
`CHROMIUM_PATH` or install Chromium. The mounted-routes log directly reports
that the fallback path is missing. Other browser-suite logs expose only the
sanitized production-guard wrapper error, so their detailed underlying errors
are not visible in the logs.

## Privacy

- **Failing test:** `closes browser connections when tab setup fails`.
- **Logged assertion:** the rejection was expected to match
  `/tab initialization failed/`; the received error was `ENOENT` while
  accessing `/repl/tools/bin/chromium`.
- **Expected versus found:** the test expected Chromium to start so its
  injected tab-initialization failure would exercise browser-connection
  cleanup. The browser executable was missing, so tab setup and the cleanup
  assertions were not reached.
- **Classification: CANNOT TELL.** This run does not establish whether browser
  cleanup works after a real tab-setup failure. The deciding check is to rerun
  this test with `CHROMIUM_PATH` set to an available Chromium executable and
  verify the injected failure and cleanup assertions.

## Frontend fixture isolation

- **Failing test:** `does not render the provider fixture panel in a production frontend`.
- **Logged error:** `[production fixture guard] browser check failed:`.
- **Expected versus found:** the test expects the production page to render the
  resume control without rendering the provider-fixture panel or its fixture
  text. The wrapper reports a browser-check failure without exposing the
  underlying assertion or browser error; the app-level assertions are not
  proven to have run.
- **Classification: CANNOT TELL.** The log does not identify an app assertion
  failure. The deciding check is to rerun this test with `CHROMIUM_PATH` set to
  an available Chromium executable and observe whether the UI assertions pass.

## Frontend proxy

- **Failing test:** `connects a production frontend to the production API through its proxy`.
- **Logged error:** `[production fixture guard] browser check failed.`
- **Expected versus found:** the test expects the browser to show `Backend
  Ready`, receive HTTP 200 from the proxied health endpoint, and receive 404
  from the production fixture endpoint. The sanitized log reports only that
  the browser check failed, so it gives no observed endpoint result.
- **Classification: CANNOT TELL.** The log does not establish whether the app
  proxy or endpoints meet those expectations. The deciding check is to rerun
  this test with `CHROMIUM_PATH` set to an available Chromium executable and
  observe the browser assertions.

## Mounted routes and assets

- **Failing test:** `keeps mounted routes and every production asset working after a refresh`.
- **Logged error:** the browser check reports `ENOENT` while accessing
  `/repl/tools/bin/chromium` under `BASE_PATH` `/resume-tailoring/`.
- **Expected versus found:** the test expects the mounted settings route,
  backend-ready state, API health response, and production assets to work
  after refresh. The browser could not launch, so the browser route and refresh
  assertions were not reached.
- **Classification: CANNOT TELL.** This run does not show whether the mounted
  route or assets pass in a working browser. The deciding check is to rerun
  this test with `CHROMIUM_PATH` set to an available Chromium executable and
  verify the route, asset, and refresh assertions.

## API fixture isolation control

- **Passing test:** `keeps provider fixture routes unavailable in a production API`.
- **Observed result:** passed. The test reached the API and verified that the
  provider fixture routes returned 404 without exposing fixture output.
- **Classification: PASS (control).** This confirms the API-only fixture
  isolation guard ran successfully; it does not decide the browser-dependent
  failures above.
