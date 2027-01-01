#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""UVR glossary: search it, join it, append to it. One self-contained tool.

The glossary is append-only. There is no rebuild: `add` writes records at the
end of `docs/glossary_terms.md` and never touches a byte already there.

Append an import file of records, naming the document they were found in:

    scripts/glossary.py add .tmp/import.md --source "docs/solver-c-abi.md"

The import file holds records in the glossary's own shape:

    ## anything
    - term: Fold engine
    - first: lines 35-36
    - class: concrete component
    - meaning: The legality checker every candidate passes through.
    - alias: checker
    - relation: runs inside the Reducer (T04)
    - deps: Reducer (T04)

Every appended record gets the next free `T` code and a `- source:` line
carrying the `--source` value. A record whose term or alias already exists is
reported and skipped, never merged silently.

Search and join, reading the files as they stand:

    scripts/glossary.py show E44            one concept record
    scripts/glossary.py show F0017          one fragment row
    scripts/glossary.py find 'nomination rider' [--fragments|--terms] [--case-sensitive]
    scripts/glossary.py lookup 'nomination rider' [--case-sensitive]   name or alias -> code
    scripts/glossary.py join E44            fragments a concept points at
    scripts/glossary.py join F0017          concepts a fragment belongs to

Searches and `add`'s duplicate guard fold case on both strings with a plain
`upper()`. `--case-sensitive` on `find` or `lookup` takes case as the signal
for that one call.

Everything is flat-file: the docs/glossary_*.md files answer to grep, rg or
awk on their own. This tool adds the joins, the record renderer and the pen.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TERMS = ROOT / "docs/glossary_terms.md"
FRAGS = ROOT / "docs/glossary_fragments.md"

RETIRED_CODES = frozenset({"E06"})
COORD = re.compile(r"Paragraph\s+(\d{3})\s*/\s*([A-Za-z0-9\-]+)")
RECORD_FIELDS = (
    "term", "first", "source", "class", "meaning",
    "alias", "relation", "deps", "deps-e", "also", "also-raw", "status",
)


def normalise(text: str) -> str:
    text = text.replace("’", "'").replace("“", '"').replace("”", '"')
    text = text.replace("—", " ").replace("–", " ").replace("‑", "-")
    text = text.strip().rstrip(".")
    return re.sub(r"\s+", " ", text)


def fold(text: str, case_sensitive: bool = False) -> str:
    """Matching key: a plain upper() on each side, unless case is the signal."""
    return text if case_sensitive else text.upper()


def split_list(value: str):
    parts = [p.strip().rstrip(";").strip() for p in re.split(r";\s*", value)]
    return [p for p in parts if p]


def alias_keys(value: str):
    """One `- alias:` bullet -> the wordings it declares, folded as index keys.
    A bullet may name several wordings separated by ';'; a parenthetical
    annotation is not part of a wording."""
    keys = []
    for part in split_list(value):
        alias = fold(normalise(part.split("(")[0]))
        if alias:
            keys.append(alias)
    return keys


def index_terms(text: str):
    """term and alias (normalised and case-folded) -> code, over the file as it
    stands. An alias bullet may name several wordings separated by ';'."""
    by_key = {}
    current = None
    for line in text.splitlines():
        m = re.match(r"^## ((?:E|T)\d+)$", line)
        if m:
            current = m.group(1)
        elif current and line.startswith("- term: "):
            by_key.setdefault(fold(normalise(line[len("- term: "):])), current)
        elif current and line.startswith("- alias: "):
            for alias in alias_keys(line[len("- alias: "):]):
                by_key.setdefault(alias, current)
    return by_key


def used_codes(text: str):
    return {m.group(1) for m in re.finditer(r"^## ((?:E|T)\d+)$", text, re.M)}


def next_code(used: set) -> str:
    n = 1
    while f"T{n:02d}" in used:
        n += 1
    return f"T{n:02d}"


def parse_records(text: str):
    """`## ` heading opens a record; `- field: value` bullets carry its parts.
    A repeating field becomes a separate value, never a merge."""
    heading = re.compile(r"^##\s+\S+.*$")
    bullet = re.compile(r"^-\s*([A-Za-z][^:]*?):\s*(.*)$")
    records, current = [], None
    for raw in text.splitlines():
        if heading.match(raw):
            if current:
                records.append(current)
            current = {}
            continue
        if current is None:
            continue
        b = bullet.match(raw)
        if not b:
            continue
        label, tail = b.group(1).strip().lower(), b.group(2).strip()
        if label not in RECORD_FIELDS:
            continue
        current.setdefault(label, []).append(tail)
    if current:
        records.append(current)
    return records


def add(import_path: Path, source: str) -> int:
    """Append records to the terms file. Append-only: nothing is rewritten."""
    text = TERMS.read_text(encoding="utf-8")
    existing = index_terms(text)
    used = used_codes(text)
    records = parse_records(import_path.read_text(encoding="utf-8"))
    if not records:
        raise SystemExit(f"FAIL: {import_path} holds no records")

    appended, skipped = [], []
    with TERMS.open("a", encoding="utf-8") as out:
        for rec in records:
            terms = rec.get("term", [])
            if not terms:
                skipped.append(f"(untitled record)")
                continue
            title = terms[0]
            clash = existing.get(fold(normalise(title)))
            if clash:
                skipped.append(f"{title!r} already indexed as {clash}")
                continue
            for alias in rec.get("alias", []):
                hit = next((existing[key] for key in alias_keys(alias)
                            if key in existing), None)
                if hit:
                    skipped.append(f"{title!r} alias {alias!r} already indexed as {hit}")
                    break
            else:
                code = next_code(used)
                used.add(code)
                existing.setdefault(fold(normalise(title)), code)
                for alias in rec.get("alias", []):
                    for key in alias_keys(alias):
                        existing.setdefault(key, code)
                out.write(f"\n## {code}\n")
                out.write(f"- term: {title}\n")
                for key in ("first", "class", "meaning", "alias", "relation",
                            "deps", "also"):
                    for value in rec.get(key, []):
                        out.write(f"- {key}: {value}\n")
                out.write(f"- source: {source}\n")
                appended.append(f"{code} {title}")
                continue

    print(f"appended: {len(appended)}")
    for line in appended:
        print(f"  + {line}")
    if skipped:
        print(f"skipped (already present): {len(skipped)}")
        for line in skipped[:20]:
            print(f"  = {line}")
    return 0


def show(code: str) -> int:
    code = code.upper()
    text = TERMS.read_text(encoding="utf-8").splitlines()
    start = next((i for i, l in enumerate(text) if l == f"## {code}"), None)
    if start is not None:
        for line in text[start + 1:]:
            if line.startswith("## "):
                break
            print(line)
        return 0
    if code.startswith("F"):
        for row in FRAGS.read_text(encoding="utf-8").splitlines():
            parts = row.split("|")
            if len(parts) > 2 and parts[1].strip() == code:
                print(row)
                return 0
    raise SystemExit(f"no record with code {code}")


def find(pattern: str, which: str = "both", case_sensitive: bool = False) -> int:
    files = {"both": [TERMS, FRAGS], "terms": [TERMS], "fragments": [FRAGS]}[which]
    rx = re.compile(fold(pattern, case_sensitive))
    hits = 0
    for path in files:
        for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if rx.search(fold(line, case_sensitive)):
                print(f"{path.relative_to(ROOT)}:{i}: {line}")
                hits += 1
    if hits == 0:
        raise SystemExit(f"no hit for {pattern!r}")
    return 0


def lookup(name: str, case_sensitive: bool = False) -> int:
    """Name or alias -> code, by walking the terms file."""
    want = fold(normalise(name), case_sensitive)
    text = TERMS.read_text(encoding="utf-8").splitlines()
    extinct = set()
    for i, line in enumerate(text):
        if line == "- status: EXTINCT":
            for back in range(i, max(i - 40, -1), -1):
                m = re.match(r"^## ((?:E|T)\d+)$", text[back])
                if m:
                    extinct.add(m.group(1))
                    break
    current, code, aliases_hit = None, None, 0
    for line in text:
        m = re.match(r"^## ((?:E|T)\d+)$", line)
        if m:
            current = m.group(1)
        elif current and line.startswith("- term: "):
            if fold(normalise(line[len("- term: "):]), case_sensitive) == want:
                code = current
        elif current and code is None and line.startswith("- alias: "):
            for part in split_list(line[len("- alias: "):]):
                alias = fold(normalise(part.split("(")[0]), case_sensitive)
                if alias == want:
                    code = current
                elif want in alias:
                    aliases_hit += 1
    if code:
        mark = " (EXTINCT)" if code in extinct else ""
        print(f"{name} -> {code}{mark}")
        return 0
    raise SystemExit(f"no concept named {name!r}"
                     + (f"; {aliases_hit} partial alias hit(s)" if aliases_hit else ""))


def join(code: str) -> int:
    """E/T code -> its fragment rows; F code -> the concept rows naming it."""
    code = code.upper()
    text = TERMS.read_text(encoding="utf-8").splitlines()
    start = next((i for i, l in enumerate(text) if l == f"## {code}"), None)
    if code[:1] in "ET" and start is not None:
        print(f"# {code} in glossary_terms.md:")
        print(text[start])
        record = []
        for line in text[start + 1:]:
            if line.startswith("## "):
                break
            print(line)
            record.append(line)
        wanted = [l.split(": ")[1] for l in record if l.startswith("- also: ")]
        if wanted:
            print(f"# {code}'s fragments in glossary_fragments.md:")
            for row in FRAGS.read_text(encoding="utf-8").splitlines():
                parts = row.split("|")
                if len(parts) > 2 and parts[1].strip() in wanted:
                    print(row)
        return 0
    if code.startswith("F"):
        row = next((r for r in FRAGS.read_text(encoding="utf-8").splitlines()
                    if len(r.split("|")) > 4 and r.split("|")[1].strip() == code), None)
        if row is None:
            raise SystemExit(f"no fragment {code}")
        print(row)
        col = row.split("|")[4]
        ids = [i.strip() for i in re.split(r"[,;]", col) if i.strip()[:1] in "ET"
               and i.strip()[1:2].isdigit()]
        for e in ids:
            e_start = next((i for i, l in enumerate(text) if l == f"## {e}"), None)
            if e_start is None:
                continue
            print(f"# {e} in glossary_terms.md:")
            for l in text[e_start + 1:]:
                if l.startswith("## "):
                    break
                if l.startswith(("- term: ", "- alias: ", "- class: ")):
                    print(l)
        return 0
    raise SystemExit("join takes an E, T or F code")


def main() -> int:
    argv = sys.argv[1:]
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__.strip())
        return 0
    cmd, *rest = argv
    if cmd == "add":
        source = None
        if "--source" in rest:
            i = rest.index("--source")
            if i + 1 >= len(rest):
                raise SystemExit("usage: glossary.py add <import.md> --source <doc>")
            source = rest[i + 1]
            rest = rest[:i] + rest[i + 2:]
        if len(rest) != 1 or not source:
            raise SystemExit("usage: glossary.py add <import.md> --source <doc>")
        return add(ROOT / rest[0], source)
    if cmd == "show":
        return show(rest[0])
    if cmd == "find":
        which = {"--terms": "terms", "--fragments": "fragments", "--both": "both"}
        pattern = next((a for a in rest if not a.startswith("--")), None)
        if pattern is None:
            raise SystemExit("usage: glossary.py find <pattern> [--terms|--fragments]"
                             " [--case-sensitive]")
        flag = next((a for a in rest if a in which), "--both")
        return find(pattern, which[flag], "--case-sensitive" in rest)
    if cmd == "lookup":
        case_sensitive = "--case-sensitive" in rest
        return lookup(" ".join(a for a in rest if a != "--case-sensitive"), case_sensitive)
    if cmd == "join":
        return join(rest[0])
    raise SystemExit(f"unknown command {cmd!r}; see scripts/glossary.py --help")


if __name__ == "__main__":
    sys.exit(main())
