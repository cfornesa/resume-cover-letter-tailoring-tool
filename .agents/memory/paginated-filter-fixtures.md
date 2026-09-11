---
name: Paginated filter fixtures
description: Durable browser-test guidance for filtered archives that span multiple pages.
---

When testing filtered pagination, make the search token appear in every seeded record and derive the expected page IDs from the store's sorted result list.

**Why:** A query assembled from only part of a record label can silently exclude one fixture, changing the filtered count and hiding whether the second-page state was restored.

**How to apply:** Use a common label or source-text token for the broad filter, select the known zero-based page, and assert both the rendered range and the complete ordered ID list after navigation and reload.