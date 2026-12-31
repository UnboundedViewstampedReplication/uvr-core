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
SCHEMA_STEMS="sim-event journal-record tape-event tape-slab tape-request"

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
export { validate as validateTapeEvent } from "../generated/tape-event.mjs";
export { validate as validateTapeSlab } from "../generated/tape-slab.mjs";
export { validate as validateTapeRequest } from "../generated/tape-request.mjs";
EOF
echo "codegen: rebuilt web/validators.mjs"

# Load and validate: a conforming record passes, a corrupt one is rejected
# with error pairs, or the gate stops here.
bun -e '
const { validateSimEvent, validateJournalRecord, validateTapeEvent, validateTapeSlab, validateTapeRequest } = await import("./web/validators.mjs");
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
const goodE = { _type: "tick", at: 1, seq: 1, host: "00000000000000000000000000000001", next_due: 5 };
const badE = { _type: "tick", at: 1, host: "00000000000000000000000000000001", next_due: 5 };
if (validateTapeEvent(goodE).length !== 0) {
  console.error("codegen: validateTapeEvent rejects a conforming record");
  process.exit(1);
}
if (validateTapeEvent(badE).length === 0) {
  console.error("codegen: validateTapeEvent accepts a corrupt record");
  process.exit(1);
}
const goodS = { _type: "slab", run_id: "0000000000000000000000000000000a", index: 0, from: 0, to: 10000, first_seq: 0, last_seq: 0, seed: "golden", seed_hash: "0123456789abcdef0123456789abcdef", topology: { members: [{ system: "00000000000000000000000000000001", node: "00000000000000000000000000000001", weight: 1 }] }, config: { slab_ms: 10000, replica_count: 1, tick_mean_ms: 100, tick_jitter_ms: 40, primary_timeout_ticks: 10, latency_base_ms: 12, latency_jitter_ms: 8, client_interval_ms: 500 }, events: [] };
const badS = { ...goodS, index: "0" };
if (validateTapeSlab(goodS).length !== 0) {
  console.error("codegen: validateTapeSlab rejects a conforming record");
  process.exit(1);
}
if (validateTapeSlab(badS).length === 0) {
  console.error("codegen: validateTapeSlab accepts a corrupt record");
  process.exit(1);
}
const goodR = { _type: "tape_next", run_id: "0000000000000000000000000000000a", index: 1 };
const badR = { _type: "tape_next", run_id: "0000000000000000000000000000000a", index: "1" };
if (validateTapeRequest(goodR).length !== 0) {
  console.error("codegen: validateTapeRequest rejects a conforming record");
  process.exit(1);
}
if (validateTapeRequest(badR).length === 0) {
  console.error("codegen: validateTapeRequest accepts a corrupt record");
  process.exit(1);
}
console.log("codegen: validators load and validate");
'
