#!/usr/bin/env python3
"""Publish a paper .tex as a single-flow HTML reading copy.

The read-aloud markdown from readaloud.py is the lossless intermediate: it
is strict (an unsupported command is an error, never silently dropped text),
flattens display maths to spoken symbols, turns figures into their captions
and tables into markdown tables, and resolves citations to bracket numbers.
This script renders that markdown to one continuous HTML flow: no columns, no
running headers or footers, one readable column of text. It is a listening
copy, never a version of record; the PDF keeps that role.

Usage: flow_html.py <input.tex> <output.html> [<record-note>]

Requires pandoc on PATH. Exits non-zero with a diagnostic when it is absent,
so the caller can keep the PDF and skip the HTML without failing the build.
"""
import html
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import readaloud

TEMPLATE = """<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>
  :root {{ color-scheme: light dark; }}
  body {{
    font-family: Georgia, "Times New Roman", serif;
    font-size: 1.05rem;
    line-height: 1.65;
    max-width: 46em;
    margin: 0 auto;
    padding: 2.5rem 1.5rem 5rem;
    color: #1a1a1a;
    background: #fffdf8;
  }}
  @media (prefers-color-scheme: dark) {{
    body {{ color: #e6e1d8; background: #171512; }}
    a {{ color: #9fc6ff; }}
    code, pre {{ background: #262220; }}
  }}
  h1 {{ font-size: 1.5rem; line-height: 1.3; margin: 0 0 0.4rem; }}
  h2 {{ font-size: 1.25rem; margin-top: 2.2rem; border-bottom: 1px solid #d8d2c6; padding-bottom: 0.2rem; }}
  h3 {{ font-size: 1.1rem; margin-top: 1.8rem; }}
  h4 {{ font-size: 1rem; margin-top: 1.5rem; }}
  p {{ margin: 0.9rem 0; text-align: left; }}
  blockquote {{ margin: 1rem 0 1rem 0.4rem; padding-left: 1rem; border-left: 3px solid #d8d2c6; color: #555; }}
  @media (prefers-color-scheme: dark) {{ blockquote {{ color: #b5aea2; border-left-color: #4a443c; }} }}
  code, pre {{ font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.92em; }}
  code {{ background: #f0ece4; padding: 0.08em 0.3em; border-radius: 3px; }}
  pre {{ background: #f0ece4; padding: 0.9rem 1rem; overflow-x: auto; border-radius: 4px; white-space: pre-wrap; }}
  table {{ border-collapse: collapse; margin: 1.2rem 0; width: 100%; }}
  th, td {{ border: 1px solid #c9c2b4; padding: 0.35rem 0.6rem; text-align: left; vertical-align: top; }}
  th {{ background: #f0ece4; }}
  ol, ul {{ margin: 0.8rem 0; padding-left: 1.6rem; }}
  li {{ margin: 0.3rem 0; }}
  strong {{ font-weight: 600; }}
  .record {{ font-size: 0.9rem; color: #777; border-top: 1px solid #d8d2c6; margin-top: 3rem; padding-top: 0.8rem; }}
  @media (prefers-color-scheme: dark) {{ .record {{ color: #8a847a; border-top-color: #4a443c; }} }}
</style>
</head>
<body>
{body}
<div class="record">{record}</div>
</body>
</html>
"""


def pandoc_html(markdown: str) -> str:
    done = subprocess.run(
        ["pandoc", "-f", "gfm", "-t", "html5", "--wrap=none"],
        input=markdown, capture_output=True, text=True,
    )
    if done.returncode != 0:
        sys.exit("flow_html: pandoc failed:\n" + done.stderr)
    return done.stdout.strip()


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit("usage: flow_html.py <input.tex> <output.html> [<record-note>]")
    tex_path, out_path = sys.argv[1], sys.argv[2]
    record = sys.argv[3] if len(sys.argv) > 3 else ""

    with tempfile.TemporaryDirectory() as tmp:
        md_path = str(Path(tmp) / "reading.md")
        readaloud.convert(tex_path, md_path)
        markdown = Path(md_path).read_text(encoding="utf-8")

    title = ""
    src = readaloud.strip_comments(Path(tex_path).read_text(encoding="utf-8"))
    doc = src.find("\\begin{document}")
    if doc >= 0:
        macros, title, author, thanks = readaloud.parse_preamble(src[:doc])
    title = re.sub(r"\\\\", " ", title or "Paper")

    body = pandoc_html(markdown)
    record_html = html.escape(record).replace("\n", "<br>")
    html_out = TEMPLATE.format(title=html.escape(title or "Paper"),
                               body=body, record=record_html)
    Path(out_path).write_text(html_out, encoding="utf-8")
    print(f"wrote {out_path} ({len(markdown)} md chars, {len(html_out)} html chars)")


if __name__ == "__main__":
    main()
