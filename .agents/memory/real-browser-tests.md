---
name: Dependency-free browser tests
description: How this workspace can run deterministic real-browser checks without adding a test dependency.
---

Real-browser regression tests can use Node's built-in WebSocket client with the workspace's bundled Chromium executable and the Chrome DevTools Protocol; this avoids adding Playwright or Puppeteer solely for browser persistence coverage.

**Why:** The project test guidance discourages adding test dependencies without approval, while the Replit runtime already provides a headless Chromium binary.

**How to apply:** Start the Vite artifact with isolated PORT and BASE_PATH values, use a temporary browser profile, wait for hydrated UI values after load events, and terminate both process groups before removing the profile.