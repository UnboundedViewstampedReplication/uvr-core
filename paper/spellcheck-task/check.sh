#!/bin/sh
# Repository-wide British-English sweep checker (task tooling).
#
# Runs Aspell's en_GB dictionary over TeX, Markdown and Java sources with the
# task word list beside the project list. The enforced paper gate remains
# `../spellcheck.sh` over `../british-words.txt`; neither is modified here.
#
# Usage: check.sh FILE...
set -eu

here="$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_WORDS="$here/../british-words.txt"
TASK_WORDS="$here/task-words.txt"

if ! command -v aspell >/dev/null 2>&1; then
    printf '%s\n' 'British-English sweep requires Aspell. On macOS: brew install aspell' >&2
    exit 127
fi

if ! aspell dump dicts | grep -qx 'en_GB'; then
    printf '%s\n' 'Aspell does not provide the en_GB dictionary.' >&2
    exit 127
fi

status=0
for file in "$@"; do
    case "$file" in
        *.tex) mode=tex ;;
        *.md) mode=markdown ;;
        *.java) mode=ccpp ;;
        *) mode=none ;;
    esac
    # TikZ's `align=center` is a presentation key, not prose, exactly as in
    # the paper's checker. A failing Aspell must fail loudly, so the listing
    # and the sorting are separate steps and `set -e` carries the status.
    words=$(sed 's/align=center/align=left/g' "$file" |
        aspell --lang=en_GB --mode="$mode" \
            --add-wordlists="$PROJECT_WORDS" \
            --add-wordlists="$TASK_WORDS" \
            --ignore=2 list)
    findings=$(printf '%s\n' "$words" | sed '/^$/d' | LC_ALL=C sort -fu)
    if [ -n "$findings" ]; then
        printf 'FINDINGS %s\n' "$file"
        printf '%s\n' "$findings" | sed 's/^/    /'
        status=1
    fi
done

if [ "$status" -eq 0 ]; then
    printf '%s\n' 'PASS British-English sweep (en_GB)'
fi
exit "$status"
