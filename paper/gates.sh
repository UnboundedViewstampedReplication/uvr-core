#!/bin/sh
# The paper's gates: what the sources are checked with before anything is
# put to the author for a commit.
#
# One line per gate. British-English spelling is the enforced gate and the
# only one that changes the exit status; the rest report what they found so
# the findings can be read and judged. A gate whose tool is absent says so
# and is not a failure.
#
# Usage: gates.sh
set -u
cd "$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd)" || exit 1

status=0

# British-English spelling, through the checker the sources are held to.
failures=''
for source in paper.tex paper_extended.tex paper_exceeding.tex upaxos_quorum_overlaps.tex; do
    [ -r "$source" ] || continue
    if ! ./spellcheck.sh "$source" >/dev/null 2>&1; then
        failures="$failures $source"
    fi
done
if [ -z "$failures" ]; then
    printf 'spelling (aspell en_GB, enforced): PASS\n'
else
    printf 'spelling (aspell en_GB, enforced): FAIL%s\n' "$failures"
    for source in $failures; do
        ./spellcheck.sh "$source" 2>&1 | sed 's/^/    /'
    done
    status=1
fi

# Grammar. Harper reports advice, never a verdict the gate can enforce.
grammar_bin=''
if command -v harper-cli >/dev/null 2>&1; then
    grammar_bin=harper-cli
elif command -v harper >/dev/null 2>&1; then
    grammar_bin=harper
fi
if [ -z "$grammar_bin" ]; then
    printf 'grammar (harper-cli, en_GB): skipped, not on PATH\n'
else
    for source in paper.tex paper_extended.tex paper_exceeding.tex upaxos_quorum_overlaps.tex; do
        [ -r "$source" ] || continue
        report=$("$grammar_bin" lint -d gb --no-color "$source" 2>&1 |
            grep -m1 'lints before overlap removal')
        case "$report" in
            '') printf 'grammar (%s, en_GB) %s: no report\n' "$grammar_bin" "$source" ;;
            *) printf 'grammar (%s, en_GB) %s: %s\n' "$grammar_bin" "$source" "${report#*: }" ;;
        esac
    done
fi

# The paper's own shell scripts.
if command -v shellcheck >/dev/null 2>&1; then
    report=$(shellcheck -s sh build.sh gates.sh spellcheck.sh 2>&1)
    if [ -n "$report" ]; then
        printf 'shellcheck (build.sh gates.sh spellcheck.sh): findings\n'
        printf '%s\n' "$report" | sed 's/^/    /'
    else
        printf 'shellcheck (build.sh gates.sh spellcheck.sh): PASS\n'
    fi
else
    printf 'shellcheck (shell scripts): skipped, not on PATH\n'
fi

# The paper's Python.
sources="compose_extended.py flow_html.py readaloud.py"
if command -v ruff >/dev/null 2>&1; then
    # shellcheck disable=SC2086
    report=$(ruff check $sources 2>&1)
    if [ -n "$report" ]; then
        printf 'ruff (%s): findings\n' "$sources"
        printf '%s\n' "$report" | sed 's/^/    /'
    else
        printf 'ruff (%s): PASS\n' "$sources"
    fi
elif command -v python3 >/dev/null 2>&1; then
    # shellcheck disable=SC2086
    if report=$(python3 -m py_compile $sources 2>&1) && [ -z "$report" ]; then
        printf 'py_compile (%s): PASS\n' "$sources"
    else
        printf 'py_compile (%s): findings\n' "$sources"
        printf '%s\n' "$report" | sed 's/^/    /'
    fi
    rm -rf __pycache__
else
    printf 'python (py_compile): skipped, python3 is not on PATH\n'
fi

exit "$status"
