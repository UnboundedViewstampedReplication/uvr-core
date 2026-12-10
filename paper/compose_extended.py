#!/usr/bin/env python3
"""Compose the extended paper from the canonical short and supplement sources."""

from __future__ import annotations

import re
import sys
from pathlib import Path

PAPER_DIR = Path(__file__).resolve().parent
BIB_ITEM = re.compile(r"(\\bibitem\{([^}]+)\}.*?)(?=\\bibitem\{|\\end\{thebibliography\})", re.S)
ABSTRACT = re.compile(r"\\begin\{abstract\}(.*?)\\end\{abstract\}", re.S)


def split_document(name: str) -> tuple[str, str, list[tuple[str, str]]]:
    text = (PAPER_DIR / name).read_text()
    body = text.split(r"\begin{document}", 1)[1]
    body, bibliography = body.split(r"\begin{thebibliography}", 1)
    items = [(match.group(2), match.group(1).strip()) for match in BIB_ITEM.finditer(bibliography)]
    return text.split(r"\begin{document}", 1)[0], body, items


def expand_inputs(text: str) -> str:
    def replace(match: re.Match[str]) -> str:
        return (PAPER_DIR / match.group(1)).read_text()

    return re.sub(r"\\input\{([^}]+)\}", replace, text)


def supplement_body(name: str) -> str:
    _, body, _ = split_document(name)
    body = body.replace(r"\maketitle", "").replace(r"\thispagestyle{fancy}", "")
    abstract = ABSTRACT.search(body)
    if abstract is None:
        raise ValueError(f"{name}: no abstract found")
    opening = abstract.group(1).strip()
    rest = expand_inputs(body[abstract.end() :])
    rest = rest.replace(r"\subsection{", r"\subsubsection{")
    rest = rest.replace(r"\section{", r"\subsection{")
    for command in ("label", "ref", "eqref"):
        rest = rest.replace(f"\\{command}{{", f"\\{command}{{supp-")
    return f"{opening}\n{rest.strip()}\n"


def main() -> None:
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else PAPER_DIR / "paper_extended.tex"
    preamble, main_body, bibliography = split_document("paper.tex")
    preamble = preamble.replace(
        "Unbounded Viewstamped Replication for Diskless Crash Recovery}",
        "Unbounded Viewstamped Replication for Diskless Crash Recovery --- Extended Version}",
    )
    preamble = preamble.replace(
        r"\title{Unbounded Viewstamped Replication\\for Diskless Crash Recovery}",
        r"\title{Unbounded Viewstamped Replication\\for Diskless Crash Recovery\\--- Extended Version}",
    )

    preamble = preamble.replace(
        r"\title{",
        "\\newtheorem{definition}{Definition}\n"
        "\\newtheorem{proposition}{Proposition}\n"
        "\\newtheorem{remark}{Remark}\n"
        "\\newtheorem{example}{Example}\n"
        "\\newcommand{\\systemname}{UVR}\n"
        "\\title{",
        1,
    )

    supplements = [
        (
            "Supplement: proof ladder, weighted reconfiguration and the operator solver",
            "paper_ladder.tex",
        ),
        ("Supplement: reproduction and validation notes", "paper_results.tex"),
    ]
    seen = {key for key, _ in bibliography}
    entries = [item for _, item in bibliography]
    parts = [preamble, "\\begin{document}\n", main_body, "\n\\appendices\n"]
    for title, source in supplements:
        parts.append(f"\\section{{{title}}}\n")
        parts.append(supplement_body(source))
        _, _, supplement_items = split_document(source)
        for key, item in supplement_items:
            if key not in seen:
                seen.add(key)
                entries.append(item)

    parts.append("\n\\begin{thebibliography}{10}\n")
    parts.extend(entries)
    parts.append("\n\\end{thebibliography}\n\\end{document}\n")
    output.write_text("\n".join(parts))


if __name__ == "__main__":
    main()
