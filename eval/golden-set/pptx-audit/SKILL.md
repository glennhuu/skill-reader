---
name: pptx-audit
description: Slide review
---

# Slide review

Input: Source deck
Output: Reviewed deck

## Workflow

1. Inspect slide layouts.
2. Check image placement.
3. Export slide preview.

- If slides overflow, Check image placement.
- Otherwise preserve layout, Export slide preview.

See [the guide](references/guide.md) for details.

```sh
python scripts/review.py
python scripts/report.py
```
