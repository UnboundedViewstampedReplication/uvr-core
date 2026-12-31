#!/bin/sh
# The contract gate, first in `make check`: regenerate the JTD validators
# when the pinned generator is present (scripts/init.sh fetches it into the
# gitignored .bin/), otherwise verify the committed generated modules. Both
# modes rebuild the barrel from the pinned schema set and prove the
# validators load and validate — a missing or malformed committed validator
# is a hard error.
set -eu
cd "$(dirname "$0")/.."

BIN=".bin/jtd-codegen"
# The schema set is pinned: a new schema must be named here, so the barrel
# cannot silently drift.
SCHEMA_STEMS="sim-event journal-record"

for s in schemas/*.jtd.json; do
  stem=$(basename "$s" .jtd.json)
  found=no
  for known in $SCHEMA_STEMS; do
    if [ "$stem" = "$known" ]; then found=yes; fi
  done
  if [ "$found" != yes ]; then
    echo "codegen: unknown schema $s — name it in SCHEMA_STEMS and the barrel" >&2
    exit 1
  fi
done

mkdir -p generated web
if [ -x "$BIN" ]; then
  for known in $SCHEMA_STEMS; do
    { printf '%s\n' "// @ts-nocheck"; "$BIN" --target js "schemas/$known.jtd.json"; } > "generated/$known.mjs"
    echo "codegen: generated generated/$known.mjs"
  done
else
  echo "codegen: no generator at $BIN — verifying the committed modules"
  for known in $SCHEMA_STEMS; do
    out="generated/$known.mjs"
    if [ ! -f "$out" ]; then
      echo "codegen: missing committed $out and no generator to rebuild it" >&2
      exit 1
    fi
    if ! head -n 1 "$out" | grep -q '^// @ts-nocheck'; then
      echo "codegen: $out lacks the generated banner — malformed committed validator" >&2
      exit 1
    fi
    if ! grep -q 'export function validate' "$out"; then
      echo "codegen: $out does not export validate — malformed committed validator" >&2
      exit 1
    fi
    echo "codegen: verified committed $out"
  done
fi

# The barrel: one name per validator, rebuilt in both modes.
cat > web/validators.mjs <<'EOF'
export { validate as validateSimEvent } from "../generated/sim-event.mjs";
export { validate as validateJournalRecord } from "../generated/journal-record.mjs";
EOF
echo "codegen: rebuilt web/validators.mjs"

# Load and validate: a conforming record passes, a corrupt one is rejected
# with error pairs, or the gate stops here.
bun -e '
const { validateSimEvent, validateJournalRecord } = await import("./web/validators.mjs");
const good = { kind: "tick", host: "00000000000000000000000000000001", at: 1 };
const bad = { kind: "tick", host: "00000000000000000000000000000001" };
if (validateSimEvent(good).length !== 0) {
  console.error("codegen: validateSimEvent rejects a conforming record");
  process.exit(1);
}
if (validateSimEvent(bad).length === 0) {
  console.error("codegen: validateSimEvent accepts a corrupt record");
  process.exit(1);
}
const goodJ = { host: "00000000000000000000000000000001", seq: 1, applied_slot: 1, saved_at: 1, journal_b64: "AA==" };
const badJ = { host: "00000000000000000000000000000001", seq: "one", applied_slot: 1, saved_at: 1, journal_b64: "AA==" };
if (validateJournalRecord(goodJ).length !== 0) {
  console.error("codegen: validateJournalRecord rejects a conforming record");
  process.exit(1);
}
if (validateJournalRecord(badJ).length === 0) {
  console.error("codegen: validateJournalRecord accepts a corrupt record");
  process.exit(1);
}
console.log("codegen: validators load and validate");
'
