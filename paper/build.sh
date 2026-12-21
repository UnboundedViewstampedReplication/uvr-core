#!/bin/sh
# Generate the papers, each as a PDF and a one-flow reading copy.
#
# The author edits the sources in place. This script typesets them and writes
# the artefacts into the output directory, docs/site by default (override with
# OUTDIR=), which is the directory the documentation site deploys:
#
#   paper.pdf                      the short edition
#   uvr-extended.pdf               the extended edition
#   exceeding.pdf                  the exceeding paper
#   upaxos-quorum-overlaps.pdf     the UPaxos quorum-overlaps article
#   paper.html                     the short edition's reading copy
#   uvr-extended.html              the extended edition's reading copy
#   exceeding.html                 the exceeding paper's reading copy
#   upaxos-quorum-overlaps.html    its reading copy
#
# The sources are the record: git holds their history, so nothing here stamps
# an id, refuses to overwrite a file that already exists, or prunes an older
# artefact. Whatever the output directory held is overwritten.
#
# Usage: build.sh [PAPER]
#
# With no argument every paper is built, in the order the version stamp
# requires: the exceeding paper first, then the short, extended and UPaxos
# editions. With an argument only that paper is built; the argument is the
# source file name (paper.tex) or its short key (paper, extended, exceeding,
# upaxos). Note that building paper.tex or paper_extended.tex still writes
# version.tex, which colours any later exceeding build's footer until it is
# removed; the no-argument build handles the ordering itself.
#
# SOURCE_DATE_EPOCH stays fixed unless the caller overrides it, so the layout
# is stable for a given Tectonic release and package bundle.
set -eu

INVOCATION_DIR="$PWD"
SCRIPT_DIR="$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

for tool in tectonic pandoc python3 git; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf '%s is required to generate the paper and is not on PATH.\n' "$tool" >&2
        exit 127
    fi
done

OUTDIR_ARG="${OUTDIR:-docs/site}"
case "$OUTDIR_ARG" in
    /*) OUTDIR="$OUTDIR_ARG" ;;
    *) OUTDIR="$(git rev-parse --show-toplevel)/$OUTDIR_ARG" ;;
esac
mkdir -p "$OUTDIR"

: "${SOURCE_DATE_EPOCH:=1757116800}"
export SOURCE_DATE_EPOCH

# Typeset one paper and write its PDF and reading copy into OUTDIR.
# build_one TEX-SOURCE PDF-NAME HTML-NAME [COMPOSE]
build_one() {
    source="$1"; pdf_name="$2"; html_name="$3"
    if [ "${4:-}" = compose ]; then
        # The extended edition composes the supplements into one
        # deterministic source.
        python3 compose_extended.py "$source"
    fi
    # shellcheck disable=SC2086
    tectonic --keep-logs ${TECTONIC_ARGS:-} "$source"
    base="${source%.tex}"
    cp "$base.pdf" "$OUTDIR/$pdf_name"
    python3 flow_html.py "$source" "$OUTDIR/$html_name"
    for name in "$pdf_name" "$html_name"; do
        ABS="$OUTDIR/$name"
        case "$ABS" in
            "$INVOCATION_DIR"/*) DISPLAY="${ABS#"$INVOCATION_DIR"/}" ;;
            *) DISPLAY="$ABS" ;;
        esac
        printf 'wrote %s\n' "$DISPLAY"
    done
}

# Select what to build. Keys and source names both work.
SELECT="${1:-all}"
case "$SELECT" in
    all|"")
        # The exceeding paper first, while no generated version.tex exists:
        # its own footer revision stamp is the one it carries, and its
        # conditional input must not pick up the revision the others are
        # stamped with.
        rm -f version.tex
        build_one paper_exceeding.tex exceeding.pdf exceeding.html

        # The footer names the revision the PDFs were typeset from:
        # provenance as a fact about the source, not an identity claimed
        # for the file.
        printf '\\renewcommand{\\paperversion}{%s}\n' "$(git rev-parse --short HEAD)" > version.tex

        build_one paper.tex paper.pdf paper.html
        build_one paper_extended.tex uvr-extended.pdf uvr-extended.html compose
        build_one upaxos_quorum_overlaps.tex upaxos-quorum-overlaps.pdf upaxos-quorum-overlaps.html
        ;;
    paper|paper.tex)
        printf '\\renewcommand{\\paperversion}{%s}\n' "$(git rev-parse --short HEAD)" > version.tex
        build_one paper.tex paper.pdf paper.html
        ;;
    extended|paper_extended.tex)
        printf '\\renewcommand{\\paperversion}{%s}\n' "$(git rev-parse --short HEAD)" > version.tex
        build_one paper_extended.tex uvr-extended.pdf uvr-extended.html compose
        ;;
    exceeding|paper_exceeding.tex)
        rm -f version.tex
        build_one paper_exceeding.tex exceeding.pdf exceeding.html
        ;;
    upaxos|upaxos_quorum_overlaps.tex)
        build_one upaxos_quorum_overlaps.tex upaxos-quorum-overlaps.pdf upaxos-quorum-overlaps.html
        ;;
    *)
        printf 'unknown paper: %s\n' "$SELECT" >&2
        printf 'usage: build.sh [all|paper|extended|exceeding|upaxos]\n' >&2
        exit 2
        ;;
esac
