#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""UVR glossary: build it, search it, join it. One self-contained tool.

Generate the three docs/glossary_*.md files from the raw extraction sources:

    scripts/glossary.py build docs

Search and join, without building anything:

    scripts/glossary.py show E44            one concept record
    scripts/glossary.py show F0017          one fragment row
    scripts/glossary.py find 'nomination rider [-- fragments|terms]'
    scripts/glossary.py lookup 'nomination rider'   name or alias -> E code
    scripts/glossary.py join E44            fragments a concept points at
    scripts/glossary.py join F0017          concepts a fragment belongs to

Everything is flat-file: the docs/glossary_*.md files answer to grep, rg or
awk on their own. This tool only adds the joins and the record renderer.
Sources default to .tmp/extracted-concepts.md and
.tmp/all_sentences_and_concepts.md and can be passed to `build`.
"""

import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONCEPTS = ROOT / ".tmp/extracted-concepts.md"
DEFAULT_FRAGMENTS = ROOT / ".tmp/all_sentences_and_concepts.md"
OUT = ROOT / "docs"
TERMS = OUT / "glossary_terms.md"
FRAGS = OUT / "glossary_fragments.md"
READ = OUT / "glossary_readme.md"

FIELD_LABELS = (
    "First appearance",
    "Meaning",
    "Classification",
    "Equivalent wording",
    "Direct dependencies",
    "Duplicate locations",
    "Claim",
    "Concept",
    "Reason",
    "Dependency",
    "Required or chosen",
)
# Concepts the extraction recorded but the design no longer carries. Their
# rows stay in the fragments file as literal text; their codes do not exist.
RETIRED_CODES = frozenset({"E06"})
COORD = re.compile(r"Paragraph\s+(\d{3})\s*/\s*([A-Za-z0-9\-]+)")


def normalise(text: str) -> str:
    text = text.replace("’", "'").replace("“", '"').replace("”", '"')
    text = text.replace("—", " ").replace("–", " ").replace("‑", "-")
    text = text.strip().rstrip(".").lower()
    return re.sub(r"\s+", " ", text)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def split_list(value: str):
    parts = [p.strip().rstrip(";").strip() for p in re.split(r";\s*", value)]
    return [p for p in parts if p]


class Entry:
    def __init__(self, code, title, fields):
        self.code, self.title, self.fields = code, title, fields


def parse_concepts(path: Path):
    heading = re.compile(r"^###\s+((?:E|T)\d+)\s*—\s*(.+?)\s*$")
    bullet = re.compile(r"^-\s*([A-Za-z][^:]*?):\s*(.*)$")
    entries, current, last_label = [], None, None
    for raw in path.read_text(encoding="utf-8").splitlines():
        m = heading.match(raw)
        if m:
            if current:
                entries.append(current)
            current, last_label = Entry(m.group(1), m.group(2), {}), None
            continue
        if current is None or raw.startswith("## "):
            continue
        b = bullet.match(raw)
        if not b:
            last_label = None
            continue
        label, tail = b.group(1).strip(), b.group(2).strip()
        bare = re.sub(r"\s*\(.*?\)\s*$", "", label).strip()
        matched = next(
            (f for f in FIELD_LABELS if normalise(bare) == normalise(f)), None)
        if matched is None:
            if last_label and current.fields.get(last_label):
                line, old = current.fields[last_label][-1]
                current.fields[last_label][-1] = (line, (old + " " + tail).strip())
            continue
        target = next((f for f in ("Equivalent wording", "Duplicate locations")
                       if matched.startswith(f)), matched)
        current.fields.setdefault(target, []).append((label, tail))
        last_label = target
    if current:
        entries.append(current)
    return entries


def parse_fragments(path: Path):
    para = re.compile(r"^#\s+Paragraph\s+(\d{1,3})\s*$")
    sent = re.compile(r"^###\s+([A-Za-z0-9\-]+)\s*—\s*(.+?)\s*$")
    bullet = re.compile(r"^-\s*([A-Za-z][^:]*?):\s*(.*)$")
    records, paragraph, current, last_label = [], None, None, None
    for raw in path.read_text(encoding="utf-8").splitlines():
        pm = para.match(raw)
        if pm:
            paragraph = int(pm.group(1))
            continue
        sm = sent.match(raw)
        if sm and paragraph is not None:
            if current:
                records.append(current)
            current = {"paragraph": paragraph, "sentence": sm.group(1),
                       "title": sm.group(2), "fields": {}}
            last_label = None
            continue
        if current is None:
            continue
        b = bullet.match(raw)
        if not b:
            last_label = None
            continue
        label, tail = b.group(1).strip(), b.group(2).strip()
        matched = next(
            (f for f in FIELD_LABELS if normalise(re.sub(r"\s*\(.*?\)\s*$", "", label).strip()) == normalise(f)),
            None)
        if matched is None:
            if last_label and current["fields"].get(last_label):
                current["fields"][last_label] = (
                    current["fields"][last_label] + " " + tail).strip()
            continue
        current["fields"][matched] = tail
        last_label = matched
    if current:
        records.append(current)
    for i, rec in enumerate(records, start=1):
        rec["coord"] = f"{rec['paragraph']:03d}/{rec['sentence']}"
        rec["fcode"] = f"F{i:04d}"
    return records


def build(links: dict):
    entries = parse_concepts(links["concepts"])
    fragments = parse_fragments(links["fragments"])
    if not entries:
        raise SystemExit("FAIL: parsed no concepts")
    if not fragments:
        raise SystemExit("FAIL: parsed no fragments")
    retired_entries = [e for e in entries if e.code in RETIRED_CODES]
    active = [e for e in entries if e.code not in RETIRED_CODES]

    # full lookup: fragments that name a retired concept must still match, so
    # the row can carry the EXTINCT marker instead of a dangling code.
    by_key, title_collisions = {}, []
    for e in entries:
        key = normalise(e.title)
        if key and key != "none":
            if key in by_key:
                title_collisions.append(f"{key}: {by_key[key]} kept, {e.code} not indexed")
            else:
                by_key[key] = e.code
        for _, tail in e.fields.get("Equivalent wording", []):
            alias = normalise(re.split(r"\s*\(", tail, maxsplit=1)[0])
            if alias:
                by_key.setdefault(alias, e.code)
    # cross-references and dependencies only ever resolve to living codes
    by_key_active = {k: c for k, c in by_key.items() if c not in RETIRED_CODES}

    unresolved_concept = []
    for rec in fragments:
        codes, literals, extinct = [], [], 0
        for name in split_list(rec["fields"].get("Concept", "")):
            bare = re.sub(r"\s*\(.*?\)\s*", "", name).strip().rstrip(".")
            code = by_key.get(normalise(bare))
            if code and code in RETIRED_CODES:
                literals.append(f"{name} [EXTINCT]")
                extinct += 1
            elif code:
                codes.append(code)
            else:
                literals.append(name)
                if normalise(bare) not in ("none", "none for the solver subset"):
                    unresolved_concept.append(f"{rec['coord']}: {name!r}")
        rec["econcepts"] = codes
        rec["econcepts_lits"] = literals
        rec["extinct"] = extinct

    code_by_coord = {rec["coord"]: rec["fcode"] for rec in fragments}
    unresolved_also = 0
    for e in entries:
        e.also, e.also_lits = [], []
        seen = set()
        for _, tail in e.fields.get("Duplicate locations", []):
            for m in COORD.finditer(tail):
                coord = f"{m.group(1)}/{m.group(2)}"
                fcode = code_by_coord.get(coord)
                if fcode and fcode not in seen:
                    seen.add(fcode)
                    e.also.append(fcode)
                elif fcode is None and coord not in e.also_lits:
                    e.also_lits.append(coord)
                    unresolved_also += 1
        raw = " ".join(t for _, t in e.fields.get("Direct dependencies", []))
        e.deps_raw = raw
        e.deps_e = [by_key_active.get(normalise(n)) for n in split_list(raw)]
        e.deps_e = [c for c in e.deps_e if c]

    def cell(text):
        return re.sub(r"\s+", " ", text).replace("|", "\\|")

    lines = [
        "# UVR glossary of terms",
        "",
        "The concepts the paper's sentence extraction produced, one record per",
        "concept. Codes are stable: an E-code never moves to a different sense.",
        "Aliases cross-reference their concept; fragments live in",
        "`glossary_fragments.md` under their `F` codes. Regenerate with",
        "`uv run scripts/glossary.py build docs`.",
        "",
    ]
    for e in active:
        meaning = " ".join(t for _, t in e.fields.get("Meaning", []))
        first = " ".join(t for _, t in e.fields.get("First appearance", []))
        classification = " ".join(t for _, t in e.fields.get("Classification", []))
        lines += [f"## {e.code}", f"- term: {e.title}"]
        if first:
            lines.append(f"- first: {first}")
        if classification:
            lines.append(f"- class: {classification}")
        if meaning:
            lines.append(f"- meaning: {meaning}")
        for _, tail in e.fields.get("Equivalent wording", []):
            lines.append(f"- alias: {tail}")
        if e.deps_raw:
            lines.append(f"- deps: {e.deps_raw}")
        if e.deps_e:
            lines.append(f"- deps-e: {', '.join(e.deps_e)}")
        lines += [f"- also: {f}" for f in e.also]
        lines += [f"- also-raw: Paragraph {f}" for f in e.also_lits]
        lines.append("")

    def render_record(e: Entry, retired: bool):
        out = [f"## {e.code}", f"- term: {e.title}"]
        first = " ".join(t for _, t in e.fields.get("First appearance", []))
        classification = " ".join(t for _, t in e.fields.get("Classification", []))
        meaning = " ".join(t for _, t in e.fields.get("Meaning", []))
        if first:
            out.append(f"- first: {first}")
        if classification:
            out.append(f"- class: {classification}")
        if meaning:
            out.append(f"- meaning: {meaning}")
        for _, tail in e.fields.get("Equivalent wording", []):
            out.append(f"- alias: {tail}")
        raw = " ".join(t for _, t in e.fields.get("Direct dependencies", []))
        if raw:
            out.append(f"- deps: {raw} (EXTINCT)")
        for fcode in e.also:
            out.append(f"- also: {fcode}")
        for lit in e.also_lits:
            out.append(f"- also-raw: Paragraph {lit}")
        if retired:
            out.append("- status: EXTINCT")
        return out

    if retired_entries:
        lines += [
            "# Retired concepts - EXTINCT",
            "",
            "Not part of the design. Records are kept for provenance only:",
            "no dependency resolves to them, no fragment maps to their codes,",
            "and the fragments file cites them with the ` [EXTINCT]` marker.",
            "Every retired record's last field is `- status: EXTINCT`.",
            "",
        ]
        for e in retired_entries:
            lines += render_record(e, True)
            lines.append("")
    TERMS.parent.mkdir(parents=True, exist_ok=True)
    TERMS.write_text("\n".join(lines), encoding="utf-8")

    rows = [
        "# UVR glossary fragments",
        "",
        "One row per sentence the extraction kept from the paper, in dataset",
        "order. `at` is the paragraph and sentence coordinate the wording was",
        "found at; `concepts` names the glossary codes the sentence expresses,",
        "with any literal text kept where the concept field names nothing in the",
        "glossary. The `claim` column is the sentence's claim field verbatim.",
        "",
        "| code | at | title | concepts | claim | class | kind |",
        "|------|----|-------|----------|-------|-------|------|",
    ]
    for rec in fragments:
        concepts = ", ".join(rec["econcepts"])
        if rec["econcepts_lits"]:
            concepts = (concepts + "; " if concepts else "") + "; ".join(
                rec["econcepts_lits"])
        rows.append("| {} | {} | {} | {} | {} | {} | {} |".format(
            rec["fcode"], rec["coord"], cell(rec["title"]), cell(concepts),
            cell(rec["fields"].get("Claim", "")),
            cell(rec["fields"].get("Classification", "")),
            cell(rec["fields"].get("Required or chosen", ""))))
    FRAGS.write_text("\n".join(rows), encoding="utf-8")

    readme = [
        "# UVR glossary - README and manifest",
        "",
        "The paper's sentence extraction, frozen into three searchable files.",
        "The concept records carry meanings, aliases and references; the",
        "fragment records carry each sentence's verbatim claim and the",
        "paragraph coordinate it was found at. Searching is flat-file only:",
        "grep, rg, awk or any line tool. There is nothing to build to query",
        "it; `scripts/glossary.py` adds record rendering and the joins.",
        "",
        "## Index",
        "",
        "| file | contents | codes |",
        "|------|----------|-------|",
        "| glossary_readme.md | this introduction, the manifest and the index | — |",
        "| glossary_terms.md | one record per concept: term, first appearance, meaning, aliases, dependencies, fragment pointers | E |",
        "| glossary_fragments.md | one row per sentence: coordinate, concepts, verbatim claim, classification | F |",
        "| glossary_supplementary.md | concepts named by the design documentation and decision rulings that the sentence extraction did not promote: the abstract/concrete split recorded as relations | T |",
        "",
        "Codes: `E<NN>` names a concept and never moves to a different sense;",
        "`F<NNNN>` names one sentence at one paragraph coordinate, in dataset",
        "order. A concept's `also:` lines point at fragment codes; a",
        "fragment's `concepts:` column names concept codes.",
        "A retired concept keeps its record in the terms file with",
        "`- status: EXTINCT`, and the fragments file cites it as `name [EXTINCT]`",
        "rather than mapping it to a living code.",
        "",
        "## Searching",
        "",
        "Flat-file, so plain line tools work:",
        "",
        "```sh",
        "# every alias and meaning mentioning a phrase",
        "rg -n 'nomination rider' docs/glossary_terms.md docs/glossary_fragments.md",
        "",
        "# one concept record, all fields",
        "rg -n -A 10 '^## E44' docs/glossary_terms.md",
        "",
        "# concepts a fragment belongs to, straight out of the row",
        "rg -n '000/S4\\b' docs/glossary_fragments.md",
        "",
        "# join A to B with awk: a concept's also: codes resolved to rows",
        "awk -F'|' 'FNR>2 && /^\\| F[0-9]/{g=$2; gsub(/ /,\"\",g); f[g]=$0; next}"
        " /also: F[0-9]/{s=$0; while(match(s,/F[0-9]+/)){"
        "print f[substr(s,RSTART,RLENGTH)]; s=substr(s,RSTART+RLENGTH)}}' ",
        "docs/glossary_fragments.md docs/glossary_terms.md",
        "",
        "# the same joins, the readable way:",
        "uv run scripts/glossary.py join E44",
        "uv run scripts/glossary.py join F0017",
        "```",
        "",
        "## Manifest",
        "",
        f"- concepts: {len(entries)} records with E codes,"
        f" of which {len(retired_entries)} EXTINCT",
        f"- fragments: {len(fragments)} records with F codes",
        f"- sentence concepts named outside the glossary: "
        f"{len({l.split(': ', 1)[1].lower() for l in unresolved_concept})}"
        " distinct literal names, kept verbatim in the fragments rows",
        f"- glossary_terms.md sha256: {sha256(TERMS)}",
        f"- glossary_fragments.md sha256: {sha256(FRAGS)}",
        "- generated by: `uv run scripts/glossary.py build docs` from the raw",
        "  datasets, which are backed up in the secret methodology and",
        "  glossary gists:",
        "  https://gist.github.com/simbo1905/a00af483ad1f41ac3b2a29ffeae50f73",
        "  https://gist.github.com/simbo1905/85a60d67b312df4bb29e7220acdd93f8",
        "- sources: `.tmp/extracted-concepts.md` (E01–),",
        "  `.tmp/all_sentences_and_concepts.md` (fragments for paragraphs",
        "  000–118).",
        "",
    ]
    READ.write_text("\n".join(readme), encoding="utf-8")

    print(f"concepts: {len(entries)} records"
          f" ({len(retired_entries)} EXTINCT, retired codes:"
          f" {', '.join(sorted(RETIRED_CODES))}"
          f" = {', '.join(e.title for e in retired_entries)})")
    if title_collisions:
        print(f"title collisions indexed to first: {len(title_collisions)}")
        for c in title_collisions[:5]:
            print(f"  {c}")
    print(f"fragments: {len(fragments)}")
    if unresolved_concept:
        names = {l.split(': ', 1)[1].lower() for l in unresolved_concept}
        print(f"literal concept names kept verbatim: {len(names)}")
    if unresolved_also:
        print(f"coordinates without a fragment row: {unresolved_also}")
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
    raise SystemExit(f"no record with code {code}")


def find(pattern: str, which: str = "both") -> int:
    files = {"both": [TERMS, FRAGS], "terms": [TERMS], "fragments": [FRAGS]}[which]
    rx = re.compile(pattern, re.IGNORECASE)
    hits = 0
    for path in files:
        for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if rx.search(line):
                print(f"{path.relative_to(ROOT)}:{i}: {line}")
                hits += 1
    if hits == 0:
        raise SystemExit(f"no hit for {pattern!r}")
    return 0


def lookup(name: str) -> int:
    """Name or alias -> E code, by walking the terms file."""
    want = normalise(name)
    text = TERMS.read_text(encoding="utf-8").splitlines()
    # pair each record's heading with its trailing `- status: EXTINCT` line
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
            if normalise(line[len("- term: "):]) == want:
                code = current
        elif current and code is None and line.startswith("- alias: "):
            alias = normalise(line[len("- alias: "):].split("(")[0])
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
    """E code -> its fragment rows; F code -> the concept rows naming it."""
    code = code.upper()
    text = TERMS.read_text(encoding="utf-8").splitlines()
    start = next((i for i, l in enumerate(text) if l == f"## {code}"), None)
    if code.startswith("E") and start is not None:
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
        ids = [i.strip() for i in re.split(r"[,;]", col) if i.strip().startswith("E")]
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
    raise SystemExit("join takes an E or F code")


def main() -> int:
    argv = sys.argv[1:]
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__.strip())
        return 0
    cmd, *rest = argv
    if cmd == "build":
        if len(rest) != 1:
            raise SystemExit("usage: glossary.py build <docs-dir>")
        if rest[0] not in ("docs", str(OUT.relative_to(ROOT))):
            raise SystemExit("output path is fixed to docs/ for the committed set")
        return build({"concepts": DEFAULT_CONCEPTS, "fragments": DEFAULT_FRAGMENTS})
    if cmd == "show":
        return show(rest[0])
    if cmd == "find":
        which = {"--terms": "terms", "--fragments": "fragments", "--both": "both"}
        pattern = next((a for a in rest if not a.startswith("--")), None)
        if pattern is None:
            raise SystemExit("usage: glossary.py find <pattern> [--terms|--fragments]")
        flag = next((a for a in rest if a in which), "--both")
        return find(pattern, which[flag])
    if cmd == "lookup":
        return lookup(" ".join(rest))
    if cmd == "join":
        return join(rest[0])
    raise SystemExit(f"unknown command {cmd!r}; see scripts/glossary.py --help")


if __name__ == "__main__":
    sys.exit(main())
