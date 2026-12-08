---
name: pdf-forms
description: PDF form filling
---

# PDF form filling

Input: Blank PDF
Output: Filled PDF

## Workflow

1. Inspect form fields.
2. Extract field coordinates.
3. Save filled PDF.

- If fields are interactive, Extract field coordinates.
- Otherwise use coordinates, Save filled PDF.

See [the guide](references/guide.md) for details.

```sh
python scripts/review.py
python scripts/report.py
```
