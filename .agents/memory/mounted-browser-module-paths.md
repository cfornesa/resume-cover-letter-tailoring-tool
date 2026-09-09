---
name: Mounted browser module imports
description: How browser smoke helpers should load Vite source modules under non-root deployment prefixes.
---

Browser smoke helpers that dynamically import Vite source modules must build the module URL with the active mounted base path; an absolute `/src/...` import only works at the root deployment.

**Why:** Mounted Vite deployments serve transformed source modules below the configured base prefix, so root-relative imports fail before the browser can seed or inspect IndexedDB state.

**How to apply:** Pass the normalized mounted base path into helpers that import source modules, while keeping the root default for ordinary browser tests. Let initial workspace hydration and empty-draft autosave settle before externally seeding IndexedDB, then wait for expected textarea values after reload; controls can render before draft hydration completes.