---
name: API test environment isolation
description: Why the API test runner must isolate files that temporarily change provider retry environment variables.
---

Provider retry-limit tests temporarily change process environment variables while constructing transports. The API package test command also runs a source audit that reports every test file writing or deleting `process.env`.

**Why:** API behavior tests may execute concurrently with the retry matrix, so shared-process test execution can make unrelated assertions observe transient retry settings.

**How to apply:** Keep the API package test command on process-level test isolation rather than serializing the whole suite. If the runner or package script changes, preserve the environment-mutation audit and its explicit isolation check.