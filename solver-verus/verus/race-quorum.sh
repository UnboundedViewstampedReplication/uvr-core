#!/bin/sh
# Race the independent quorum-invariant proofs under one process cap each.
set -u

here="$(cd "$(dirname "$0")/.." && pwd)"
toolchain="$here/.tmp/verus-toolchain/verus-arm64-macos"
verus="$toolchain/verus"
records="$here/verus/runs"
cap="${QUORUM_TIMEOUT_SECONDS:-3600}"
techniques="direct prefix recursive induction ghost model"

if [ ! -x "$verus" ]; then
    sh "$here/verus/bootstrap.sh" >/dev/null || exit $?
fi
mkdir -p "$records"
cd "$here" || exit $?

jobs=""
for name in $techniques; do
    (
        set -o pipefail
        {
            printf 'technique=%s\n' "$name"
            printf 'cap_seconds=%s\n' "$cap"
            printf '$ timeout %s env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin %s --no-cheating --num-threads 1 --expand-errors quorum/%s.rs\n' \
                "$cap" "$verus" "$name"
            /usr/bin/time -p timeout "$cap" \
                env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH \
                RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin \
                "$verus" --no-cheating --num-threads 1 --expand-errors \
                "quorum/$name.rs"
            status=$?
            printf 'exit=%s\n' "$status"
            exit "$status"
        } 2>&1 | tee "$records/quorum-$name.log"
    ) &
    jobs="$jobs $name:$!"
done

summary="techniques=$techniques
cap_seconds=$cap"
overall=0
for job in $jobs; do
    name=${job%%:*}
    pid=${job##*:}
    if wait "$pid"; then
        status=0
    else
        status=$?
        overall=1
    fi
    wall=$(sed -n 's/^real //p' "$records/quorum-$name.log")
    summary="$summary
$name exit=$status wall_seconds=${wall:-unknown} record=verus/runs/quorum-$name.log"
done

printf '%s\n' "$summary" | tee "$records/quorum-race.log"
exit "$overall"
