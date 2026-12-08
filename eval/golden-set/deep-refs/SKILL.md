---
name: deep-refs
description: Nested reference procedure
---

# Nested reference procedure

Input: Draft records
Output: Verified records

## Workflow

1. Inspect draft records.
2. Verify record owners.
3. Return verified records.

- If the owner is unknown, Verify record owners.
- Otherwise verify the entry, Return verified records.

See [the guide](references/guide.md) for details.
