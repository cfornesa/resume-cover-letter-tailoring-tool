---
name: Workflow validation resilience
description: Why workflow validation parses YAML before invoking the embedded actionlint engine
---

Malformed GitHub Actions YAML must be parsed independently before invoking the embedded actionlint engine, and each linter call must be isolated by file.

**Why:** The actionlint WASM package can throw a runtime panic on some malformed YAML instead of returning a structured diagnostic. Without a parser guard, CI would expose an opaque stack trace and omit the workflow filename and syntax location.

**How to apply:** Keep syntax parsing and per-file error handling in front of actionlint. Report diagnostics as `workflow:line:column: message`, and avoid copying unrelated CI output into the failure.