# SPDX-License-Identifier: GPL-3.0-or-later
import argparse
import json
import sys
from pathlib import Path

from .contract import JobError, MAX_BODY
from .fabricate import export


def main():
    parser = argparse.ArgumentParser(description="Generate Gridfinity plywood cuts using Boxes.py.")
    parser.add_argument("job", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--format", choices=("svg", "dxf"), default="svg")
    args = parser.parse_args()
    try:
        with args.job.open("rb") as stream:
            result = export(stream.read(MAX_BODY + 1), args.format)
        args.output.write_bytes(result)
    except JobError as exc:
        print(json.dumps(exc.payload()), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
