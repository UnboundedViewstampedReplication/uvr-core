# Standalone Rattle reconfiguration solver

`uvr-solve` is the Rattle counterpart of Rust's `src/bin/uvr-solve/main.rs`.
A pure library computes a legal operation path and folds it into per-slot
certificates; a thin executable owns argument, file and console I/O.

```text
solve(current, target) -> operation path or unreachable
fold(path, current, era, view, first slot) -> steps or refusal
```

A step names its slot, established era, running view and operations. Nomination
riders use the least positive offset that re-elects the serving leader under
the next configuration. The operation applier is the only legality authority.
The solver never performs transport, persistence or clock I/O.

The initial standalone boundary uses `u64` node identities, at most 16 members
and weights in `{0,1,2}`. The Rust tool's wider identity representation is a
foreign boundary concern. The target's exact order and weights are required;
its era is ignored. Genesis and nested batch inputs are outside the solver's
operation-path alphabet; a step's operation list is the certificate's batch
representation, with nomination last and never solitary.

The reusable applier/fold is the future #269 integration authority. The core
must consume this module rather than grow a second configuration algorithm.

Canonical prior art:

- `src/solve.rs`: `solve`, `fold`, `Step`.
- `src/bin/uvr-solve/main.rs`: CLI and text format.
- `src/plan-model.rs`: replay validation.
- `tests/solve_spec.rs` and `tests/solver_cli.rs`: exhaustive and CLI evidence.
- `paper/paper.tex §7`: repetitive construct, certificate and nomination.
- `docs/uvr-protocols.md`: weighted solver and NOMINATE chapters.

## Invocation

```sh
uvr_solve CURRENT TARGET FIRST_SLOT
```

Each configuration contains `era E view V` and ordered
`node NODE SYSTEM WEIGHT` records. Output is one line per step:

```text
slot S era E view V ops OP,...
```

An unreachable target prints `unreachable` and exits unsuccessfully. Malformed
input is diagnosed on stderr. CLI parsing and output are not part of the pure
proof claim.
