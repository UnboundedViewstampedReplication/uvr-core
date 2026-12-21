# paper/ — working rules

The directory carries the sources and the three papers they publish: the short
edition, the extended edition, and *Exceeding Virtual Stable Storage on
Commodity Hardware*. `make paper` at the repository root typesets all three,
runs the gates, and writes the PDFs and their reading copies into `docs/site`.

## Where things live

- `README.md` — the editions, what composes into what, and how they are
  generated. The extended edition's composed source (`paper_extended.tex`) is a
  build artefact of `compose_extended.py`, never an independently edited paper.
- `msgtrace.py` — the message-trace diagram renderer. Its docstring is the
  documentation: the trace language and the layout grammar (David C. Turner's
  space-time charts) live there, not here. `make diagram NAME=<trace name>`
  renders a `.trace` file; `turner-fig3.trace` is the standing fidelity check
  against his Fig. 3. Rendered output is verified by looking at it before it
  is tracked. SVG is deterministic and tracked; PNG is a regeneration cache
  (gitignored) except the rasters the paper publishes.
- `build.sh` / `gates.sh` — typesetting and the gates behind `make paper`;
  `spellcheck.sh` carries the en_GB word list (`british-words.txt`).
- `Makefile` — the verbs.

The paper's `.tex` figures are incorporated only in a paper update; the
diagram tooling never touches the `.tex`.

## Zotero is the database of record

The bibliography lives in Zotero. The repository holds one Better BibTeX
auto-export snapshot (`references.bib`) and nothing else; the snapshot is
replaced wholesale from the export, never hand-edited. The export happens in
the `main` checkout only — the one place Zotero syncs; a worktree updates the
bibliography by copying the snapshot out of `main`, referencing that copy, and
committing it. Credentials never enter git: `ZOTERO_API_KEY` and
`MISTRAL_API_KEY` live in the repository root `.env`, which `.gitignore`
excludes.
