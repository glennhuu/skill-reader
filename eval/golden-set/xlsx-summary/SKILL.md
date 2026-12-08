---
name: xlsx-summary
description: Spreadsheet summary
---

# Spreadsheet summary

Input: Sales workbook
Output: Reconciled workbook

## Workflow

1. Read data ranges.
2. Reconcile totals.
3. Export summary sheet.

- If formulas differ, Reconcile totals.
- Otherwise retain formulas, Export summary sheet.

See [the guide](references/guide.md) for details.

```sh
python scripts/review.py
python scripts/report.py
```
