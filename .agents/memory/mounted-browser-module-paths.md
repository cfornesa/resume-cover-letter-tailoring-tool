---
name: Mounted browser module imports
description: How browser smoke helpers should load Vite source modules under non-root deployment prefixes.
---

Browser smoke helpers that dynamically import Vite source modules must build the module URL with the active mounted base path; an absolute `/src/...` import only works at the root deployment.

**Why:** Mounted Vite deployments serve transformed source modules below the configured base prefix, so root-relative imports fail before the browser can seed or inspect IndexedDB state.

**How to apply:** Pass the normalized mounted base path into helpers that import source modules, while keeping the root default for ordinary browser tests. After seeded IndexedDB reloads or mounted navigation, wait for the expected textarea values before clicking provider actions; the controls can render before draft hydration completes.