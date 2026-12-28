"""Deliver the binding receipt to the sandbox output directory."""

import os
from pathlib import Path
import shutil
import sys


def main() -> int:
    try:
        source = Path(os.getenv("MAKEFUN_BOT_DIR", "/bot")) / "PREDICTED.json"
        output = Path(os.getenv("MAKEFUN_OUTPUT_DIR", "/output"))
        output.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, output / source.name)
    except OSError as error:
        print(f"Could not copy PREDICTED.json: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
