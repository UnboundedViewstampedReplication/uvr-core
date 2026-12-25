#!/usr/bin/env python3
"""Run the standalone solver over the paper's exhaustive weight grids.

Run once with the Rust binary and once with the Rattle binary, then compare the
JSONL files byte-for-byte. Only the executable changes; cases and interface are
shared. Scratch files live below the caller's explicit --work directory.
"""

import argparse
import json
import subprocess
from pathlib import Path


def configuration(path: Path, size: int, bits: int) -> None:
    lines = ["era 1 view 0"]
    for node in range(1, size + 1):
        weight = 1 + ((bits >> (node - 1)) & 1)
        lines.append(f"node {node} 1 {weight}")
    path.write_text("\n".join(lines) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", required=True)
    parser.add_argument("--work", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    work = Path(args.work)
    work.mkdir(parents=True, exist_ok=True)
    binary = Path(args.binary).resolve()
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)

    with output.open("w") as stream:
        for size in (3, 5):
            count = 1 << size
            for current in range(count):
                for target in range(count):
                    case = work / f"{size}-{current}-{target}"
                    case.mkdir(exist_ok=True)
                    current_path = case / "current.txt"
                    target_path = case / "target.txt"
                    configuration(current_path, size, current)
                    configuration(target_path, size, target)
                    result = subprocess.run(
                        [str(binary), str(current_path), str(target_path), "10"],
                        text=True,
                        capture_output=True,
                        timeout=30,
                        check=False,
                    )
                    record = {
                        "size": size,
                        "current": current,
                        "target": target,
                        "status": result.returncode,
                        "stdout": result.stdout,
                        "stderr": result.stderr,
                    }
                    stream.write(json.dumps(record, sort_keys=True) + "\n")
                    if result.returncode != 0:
                        raise SystemExit(f"solver refused a fixed positive-weight grid: {record}")


if __name__ == "__main__":
    main()
