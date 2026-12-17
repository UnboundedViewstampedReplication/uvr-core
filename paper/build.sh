#!/bin/sh
# Generate the paper: three papers, each as a PDF and a one-flow reading copy.
#
# The author edits the sources in place. This script typesets them and writes
# six files into the output directory, docs/site by default, which is the
# directory the documentation site deploys:
#
#   paper.pdf           the short edition
#   uvr-extended.pdf    the extended edition
#   exceeding.pdf       the exceeding paper
#   paper.html          the short edition's reading copy
#   uvr-extended.html   the extended edition's reading copy
#   exceeding.html      the exceeding paper's reading copy
#   upaxos-quorum-overlaps.pdf    the UPaxos quorum-overlaps article
#   upaxos-quorum-overlaps.html   its reading copy
#
# The sources are the record: git holds their history, so nothing here stamps
# an id, refuses to overwrite a file that already exists, or prunes an older
# artefact. Whatever the output directory held is overwritten.
#
# Usage: build.sh [OUTDIR]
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

OUTDIR_ARG="${1:-docs/site}"
case "$OUTDIR_ARG" in
    /*) OUTDIR="$OUTDIR_ARG" ;;
    *) OUTDIR="$(git rev-parse --show-toplevel)/$OUTDIR_ARG" ;;
esac
mkdir -p "$OUTDIR"

: "${SOURCE_DATE_EPOCH:=1757116800}"
export SOURCE_DATE_EPOCH

# The exceeding paper first, while no generated version.tex exists: its own
# footer revision stamp is the one it carries, and its conditional input must
# not pick up the revision the other two are stamped with.
rm -f version.tex
# shellcheck disable=SC2086
tectonic --keep-logs ${TECTONIC_ARGS:-} paper_exceeding.tex
cp paper_exceeding.pdf "$OUTDIR/exceeding.pdf"
python3 flow_html.py paper_exceeding.tex "$OUTDIR/exceeding.html"

# The footer names the revision the PDFs were typeset from: provenance as a
# fact about the source, not an identity claimed for the file.
printf '\\renewcommand{\\paperversion}{%s}\n' "$(git rev-parse --short HEAD)" > version.tex

# The short edition.
# shellcheck disable=SC2086
tectonic --keep-logs ${TECTONIC_ARGS:-} paper.tex
cp paper.pdf "$OUTDIR/paper.pdf"
python3 flow_html.py paper.tex "$OUTDIR/paper.html"

# The extended edition composes the supplements into one deterministic source.
python3 compose_extended.py paper_extended.tex
# shellcheck disable=SC2086
tectonic --keep-logs ${TECTONIC_ARGS:-} paper_extended.tex
cp paper_extended.pdf "$OUTDIR/uvr-extended.pdf"
python3 flow_html.py paper_extended.tex "$OUTDIR/uvr-extended.html"

# The UPaxos quorum-overlaps article.
# shellcheck disable=SC2086
tectonic --keep-logs ${TECTONIC_ARGS:-} upaxos_quorum_overlaps.tex
cp upaxos_quorum_overlaps.pdf "$OUTDIR/upaxos-quorum-overlaps.pdf"
python3 flow_html.py upaxos_quorum_overlaps.tex "$OUTDIR/upaxos-quorum-overlaps.html"

for name in paper.pdf uvr-extended.pdf exceeding.pdf upaxos-quorum-overlaps.pdf paper.html uvr-extended.html exceeding.html upaxos-quorum-overlaps.html; do
    ABS="$OUTDIR/$name"
    case "$ABS" in
        "$INVOCATION_DIR"/*) DISPLAY="${ABS#"$INVOCATION_DIR"/}" ;;
        *) DISPLAY="$ABS" ;;
    esac
    printf 'wrote %s\n' "$DISPLAY"
done
