---
name: Provider credential rotation schema
description: Ordering and safety constraints for rotating encrypted provider credentials
---

The development database must receive the additive encryption-version and recovery-status columns before the API is restarted with repository code that selects them. Production schema changes follow the publish flow; do not add startup DDL or deploy-build migrations.

**Why:** The repository selects the new columns immediately, so code can typecheck and build successfully while the running app still returns database errors until the schema has been applied.

**How to apply:** Apply the development schema first, verify the credential-list endpoint, then restart the API. During a secret rotation, keep old and new encryption configurations available only for the controlled migration and report counts without row data, ciphertext, or plaintext.