---
name: Desktop viewer verification
description: Environment-only desktop viewer checks can mutate project Nix configuration.
---

Temporary installation of LibreOffice, Pandoc, or a Markdown editor is suitable
for manual export verification, but it updates the workspace's `.replit` Nix
package configuration.

**Why:** Viewer validation should not add release-environment dependencies or
leave unrelated configuration changes in the task diff.

**How to apply:** Use the package-management skill for the disposable check,
then restore `.replit` through its schema validator and confirm `git status`
contains only intentional documentation or code changes.