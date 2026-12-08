---
name: docx-comments
description: Word review
---

# Word review

Input: Draft DOCX
Output: Reviewed DOCX

## Workflow

1. Locate comments.
2. Compare revisions.
3. Save reviewed file.

- If tracked changes exist, Compare revisions.
- Otherwise review comments, Save reviewed file.

See [the guide](references/guide.md) for details.

```sh
python scripts/review.py
python scripts/report.py
```
