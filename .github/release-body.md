# The crossing-ballot premise aligns across every expression; the Lean proofs move to their own lane

The premise a crossing ballot presupposes is now stated the same way
everywhere the argument is written: the paper's formal mathematics, the
Lean proofs, the TLA+ models, and both overlap kernels (the Java/JML
kernel and the Verus kernel). Around it, the glossary rules the shared
vocabulary, every checked lane's proof inputs stand behind the seal gate,
and the mutation suite carries the name the glossary rules for it.

## The feature set since v0.19.0

- **The crossing-ballot premise is aligned across every expression** (the
  paper, Lean, TLA+, and both overlap kernels): the prospective phase-one
  set is measured under the crossing ballot's own era, a strict majority
  under the new era's weights, while the active phase-two set stays an
  old-era majority and their intersection is exactly the leader. The pivot
  guard is membership of the vote set in the crossing ballot's phase-one
  family, not the old era's. A fresh crossing slot admits no choice, and
  the fresh-slot premise is shown necessary. Both kernels move with their
  statements, their tests and their seals, and the TLA+ run rows and
  digests are recorded for the current models.
- **The glossary rules the shared vocabulary** (`docs/glossary_terms.md`,
  `scripts/glossary.py`): the glossary is the project's own minimal
  vocabulary, one record naming one sense, never a duplicate and never a
  survey. A mutation is the deliberate defect paired with exactly one
  named clause the checker must report as violated: a controlled
  experiment, not the red step. Red/Green TDD names the process: a failing
  test checked to fail, then a fix to green, so tested code is the natural
  outcome and the suite can carry a refactor. Search folds case across
  `find` and `lookup`, `--case-sensitive` takes case as the signal for one
  call, and the add guard keys on the same folded strings.
- **Every checked lane's proof inputs are sealed, and the seal gate runs
  on every pull request** (`scripts/seal.py`, `schemas/seal.jtd.json`): a
  run record is evidence only for the exact bytes it names. The seal
  covers one folder of proof inputs and nothing else, the toolchain
  outside it by ruling; the run gate refuses a folder that is not sealed,
  has no seal record, or whose bytes no longer match, and only then runs.
  A record is written only behind a check that passed, so a failed check
  writes nothing. OpenJML's check and esc over the overlap kernel, the
  pinned Verus verification, the Lean library build and axiom audit, and
  the TLC lane with its witnesses are sealed at their inputs.
- **The Lean proofs run in their own lane** (`formal/uvr-lean`): the Lean
  build is not part of the push gate. A Lean change is tested in its own
  lane, `lake build` and the axiom audit; the release gate keeps
  everything else, from fmt and clippy under all features through both
  test lanes, the doc tests, the documentation build and the record
  checks.
- **The mutation suite carries the glossary's ruled name**: the
  deliberate-defect checks, each one defect paired with one named clause
  the checker must report as violated, take the name the glossary rules
  for them.
- **The sans-I/O law is kept**: zero default dependencies; `serde` stays
  the one optional lane. No timers, no WAL, no snapshots, no superblock:
  heavy IO is the host's to mount behind the traits.

## The alpha law

This is a 0.x alpha release: every new version resets all state and may
break all API. No compatibility complexity is carried forward.

## The release flow verifies the version

A tag publishes only when the manifest the tag points at declares the
tag's version; a forgotten bump blocks the release instead of shipping a
lie. The release note itself is a reviewed file in the repository
(`.github/release-body.md`), carried by the tag that earns it.
