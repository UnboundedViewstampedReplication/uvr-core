#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""seal: one hash over the exact bytes a check ran on.

A run record is evidence only for the exact bytes it names. `seal` names
them: it walks a folder, every regular file included by default, sorts the
files by path bytes, hashes each file streamed, and folds the hashes into
One seal: the SHA-256 of the lines `<sha256>  <path>\\n`, in that order.
The seal is independent of walk order, mtimes and locale.

    scripts/seal.py formal/uvr-tla            the seal, one line
    scripts/seal.py formal/uvr-tla --list     per-file hashes, then the seal
    scripts/seal.py formal/uvr-tla --record run.json    write a seal record
    scripts/seal.py formal/uvr-tla --check run.json     exit 0 if it still holds
    scripts/seal.py formal/uvr-tla --suggest  .seal lines for files git misses

Exclusion is by naming only. A `.seal` file in the folder carries one path
or name per line, `#` comments allowed; a line ending in `/` names the
whole folder below it, so a directory of generated artifacts is excluded
by one line. `.seal` never appears in a seal, because it is
configuration, not a sealed input. A named exclude that
matches nothing matches nothing and is not an error. The record file named
by `--record` or `--check` never enters the listing when it lives inside
the folder: a record is not an input of the seal it records.
An optional `.seal.inputs` names repository-relative `file PATH` or
`record PATH` inputs. A record input must itself still hold before this
seal can be checked or recorded.

`--check` holds (exit 0) while the listing and the seal are unchanged, and
mismatches (exit 1) with `+` added, `-` removed and `~` changed per path
and both seals. Misuse fails closed (exit 2): a folder that is not a
directory, an unreadable file, a broken record. The record this tool
writes follows `schemas/seal.jtd.json` (_type "seal"); a changed digest
means a new record, never an edited one.

`--suggest` is design-time only: it lists, as `.seal` lines, every file on
disk that `git ls-files --cached --others --exclude-standard` does not
list, and writes nothing. Outside a git repository it exits 2.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
from collections import deque
from pathlib import Path

CHUNK = 1 << 20


def fail(message: str) -> None:
    print(f"seal: {message}", file=sys.stderr)
    sys.exit(2)


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as handle:
            while chunk := handle.read(CHUNK):
                digest.update(chunk)
    except OSError:
        fail(f"{path} unreadable")
    return digest.hexdigest()


def _walk(folder: Path):
    """One scandir pass per directory, breadth first, directories first.

    A symlink is never followed and never a regular file of the folder.
    """
    queue = deque([folder])
    while queue:
        current = queue.popleft()
        files = []
        dirs = []
        try:
            with os.scandir(current) as scan:
                for entry in scan:
                    if entry.is_dir(follow_symlinks=False):
                        dirs.append(entry.name)
                    elif entry.is_file(follow_symlinks=False):
                        files.append(entry.name)
        except OSError:
            fail(f"{current} unreadable")
        dirs.sort()
        for name in dirs:
            queue.append(current / name)
        yield current, files


def read_excludes(folder: Path) -> list[str]:
    """Lines from the folder's `.seal` file: one path or name per line,
    `#` comments. The file is configuration, never a sealed input."""
    marker = folder / ".seal"
    try:
        text = marker.read_text()
    except FileNotFoundError:
        return []
    except OSError:
        fail(f"{marker} unreadable")
    lines = []
    for raw in text.splitlines():
        line = raw.strip()
        if line and not line.startswith("#"):
            lines.append(line)
    return lines


def listing(folder: Path, record_path: Path | None) -> list[str]:
    """Folder-relative POSIX paths, sorted by path bytes.

    Every regular file is included by default, nothing dropped for name,
    suffix, size or location. Excluded: every path or name named in the
    folder's `.seal`, every file under a line of `.seal` that ends in `/`,
    the `.seal` file itself, and the record file when it
    lives inside the folder — whichever of `--record` or `--check` names
    it. A record is not an input of the seal it records.
    """
    folder = folder.resolve()
    names = set(read_excludes(folder))
    names.add(".seal")
    prefixes = tuple(name for name in names if name.endswith("/"))
    record = record_path.resolve() if record_path is not None else None
    entries = []
    for root, file_names in _walk(folder):
        for name in file_names:
            path = root / name
            rel = path.relative_to(folder).as_posix()
            if rel in names or name in names:
                continue
            if any(rel.startswith(prefix) for prefix in prefixes):
                continue
            if record is not None and path == record:
                continue
            entries.append(rel)
    entries.sort(key=lambda rel: rel.encode("utf-8"))
    return entries


def external_inputs(folder: Path) -> list[tuple[str, Path, bool]]:
    """Repository-relative files and checked records named by .seal.inputs."""
    config = folder / ".seal.inputs"
    if not config.exists():
        return []
    root = Path(__file__).resolve().parents[1]
    result = []
    for line in config.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        kind, sep, name = line.partition(" ")
        if not sep or kind not in ("file", "record") or not name:
            fail(f"bad input in {config}: {line}")
        path = (root / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            fail(f"missing repository input: {name}")
        result.append((name, path, kind == "record"))
    return result


def checked_inputs(folder: Path, visited: frozenset[Path] = frozenset()) -> list[tuple[str, str]]:
    folder = folder.resolve()
    if folder in visited:
        fail(f"cyclic seal dependency at {folder}")
    result = []
    for name, path, is_record in external_inputs(folder):
        if is_record:
            parent = path.parent
            entries = listing(parent, path)
            expected, files = parse_record(path)
            actual = {rel: file_hash(parent / rel) for rel in entries}
            dependencies = checked_inputs(parent, visited | {folder})
            actual.update(dependencies)
            if expected != digest_of(parent, entries, dependencies) or files != actual:
                fail(f"dependent record is stale: {name}")
        result.append((f"@{name}", file_hash(path)))
    return result


def digest_of(folder: Path, entries: list[str], inputs: list[tuple[str, str]]) -> str:
    digest = hashlib.sha256()
    for rel in entries:
        digest.update(f"{file_hash(folder / rel)}  {rel}\n".encode())
    for name, value in sorted(inputs):
        digest.update(f"{value}  {name}\n".encode())
    return digest.hexdigest()


def seal_of(folder: Path, entries: list[str]) -> str:
    digest = hashlib.sha256()
    for rel in entries:
        digest.update(f"{file_hash(folder / rel)}  {rel}\n".encode())
    return digest.hexdigest()


def parse_record(path: Path) -> tuple[str, dict[str, str]]:
    try:
        value = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        fail(f"{path} is not readable record JSON")
    if not isinstance(value, dict):
        fail(f"{path} is not a seal record")
    seal = value.get("seal")
    files = value.get("files")
    if not isinstance(seal, str) or not isinstance(files, list):
        fail(f"{path} is not a seal record: no seal and files")
    recorded: dict[str, str] = {}
    try:
        for entry in files:
            recorded[entry["path"]] = entry["sha256"]
    except (TypeError, KeyError):
        fail(f"{path} is not a seal record: bad files entry")
    return seal, recorded


def main() -> int:
    parser = argparse.ArgumentParser(prog="seal")
    parser.add_argument("folder", type=Path, metavar="FOLDER")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--list", action="store_true",
                        help="per-file hashes, then the seal")
    action.add_argument("--record", type=Path, metavar="JSON",
                        help="write a seal record to this path")
    action.add_argument("--check", type=Path, metavar="JSON",
                        help="compare the folder with a seal record")
    action.add_argument("--suggest", action="store_true",
                        help="print .seal lines for files git does not list")
    args = parser.parse_args()

    folder = args.folder.resolve()
    if not folder.is_dir():
        fail(f"{folder} is not a directory")
    record = args.record if args.record is not None else args.check
    entries = listing(folder, record)
    inputs = checked_inputs(folder)

    if args.suggest:
        listed = subprocess.run(
            ["git", "-C", str(folder), "ls-files",
             "--cached", "--others", "--exclude-standard"],
            capture_output=True, text=True)
        if listed.returncode != 0:
            fail(f"{folder} is not inside a git repository")
        tracked = set(listed.stdout.splitlines())
        for rel in entries:
            if rel not in tracked:
                print(rel)
        return 0

    seal = digest_of(folder, entries, inputs)

    if args.list:
        for rel in entries:
            print(f"{file_hash(folder / rel)}  {rel}")
        print(seal)
        return 0

    if args.record is not None:
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(json.dumps({
            "_type": "seal",
            "folder": str(args.folder),
            "seal": seal,
            "files": [
                {"path": rel, "sha256": file_hash(folder / rel)}
                for rel in entries
            ] + [{"path": name, "sha256": value} for name, value in sorted(inputs)],
        }, indent=2) + "\n")
        return 0

    if args.check is not None:
        recorded_seal, recorded = parse_record(args.check)
        current = {rel: file_hash(folder / rel) for rel in entries}
        current.update(inputs)
        if recorded == current and recorded_seal == seal:
            print(f"holds: {len(entries)} files, seal {seal}")
            return 0
        for rel in entries:
            if rel not in recorded:
                print(f"+ added    {rel}")
            elif recorded[rel] != current[rel]:
                print(f"~ changed  {rel}")
        for rel in recorded:
            if rel not in current:
                print(f"- removed  {rel}")
        print(f"seal: recorded {recorded_seal}")
        print(f"      current  {seal}")
        return 1

    print(seal)
    return 0


if __name__ == "__main__":
    sys.exit(main())
