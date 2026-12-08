"""Inspect the source document and emit a count."""

from pathlib import Path

print(sum(1 for path in Path(".").iterdir() if path.is_file()))
