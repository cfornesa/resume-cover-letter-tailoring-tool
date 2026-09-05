---
name: GitHub sync constraints
description: Environment-specific constraints when syncing this project to its GitHub repository.
---

The GitHub connector can read and write repository contents, but the normal Git HTTPS remote does not receive credentials in this environment. GitHub Git-data bulk writes may also be blocked by the connector proxy's Cloudflare protection. Contents writes work for ordinary source files, while literal HTML/script entrypoint payloads can be blocked; a minimal dynamic-import HTML shell is an effective fallback when the entrypoint must be uploaded through this proxy.

**Why:** A configured GitHub remote is not sufficient evidence that the repository contains the current workspace; verify the remote branch and commit contents separately.

**How to apply:** Prefer the attached GitHub integration for repository operations, keep the canonical remote documented in project instructions, verify the remote tree and key file contents, and report any entrypoint fallback precisely.