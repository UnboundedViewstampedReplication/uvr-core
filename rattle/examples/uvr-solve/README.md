# Standalone Rattle reconfiguration solver

[中文说明](README.zh-CN.md)

`uvr-solve` is the standalone Rattle counterpart of Rust's
`src/bin/uvr-solve/main.rs`. A pure library computes a legal operation path,
folds it into per-slot certificates, and validates a certificate by replay. A
thin executable owns argument, file and console I/O.

```text
solve(current, target) -> Result<path, Unreachable>
fold(path, current, (era, view, slot)) -> Result<steps, Refusal>
validate(current, target, steps) -> Result<Certificate, CertificateRefusal>
```

The library is sans-I/O. It returns data and named refusals; it performs no
transport, persistence, clock or console operations. An operator supplies the
serving configuration and ballot, and the host later proposes each returned
step through the ordinary configuration fold. A plan neither elects a leader
nor acknowledges or commits itself.

## Search domain

A configuration has era `u32` and an ordered list of members. A member has a
`u64` node identity and weight `u32`. The legal search domain is:

- one through 16 members, with distinct node identities;
- every weight in `{0,1,2}` and strictly positive total weight;
- only identities named by the current or target configuration may enter a
  searched state.

The final condition makes the search space finite despite the infinite `u64`
identity type: the candidate generator can join only target identities. The
visited set compares ordered `(node, weight)` pairs and ignores era. The search
is depth-first and deterministic, with target-directed joins and raises before
drains, departures and scaling. `SearchExhausted` means every reachable shape
in this domain was covered; it is not a timeout or a heuristic failure.

`solve` returns `OutsideSearchDomain` when either endpoint is illegal. It does
not claim schedule optimality, datacentre-resilience optimisation or optional
phantom-witness scheduling.

## Operations and the fold

The operation alphabet is `Increment`, `Decrement`, `Double`, `Halve`, `Join`,
`Leave` and `Nominate`. `apply` is the sole legality authority. Every
establishing operation advances the era by one. The fold advances the slot by
one and, for a non-scaling operation, appends the least positive `Nominate`
offset that re-elects the serving leader under the next configuration. The
search bound is `2 * member_count + 2`; 16 members therefore bound every
leader-preserving search by 34.

`Double` and `Halve` are solitary: they preserve the positive-weight sequence,
so the host drives the leader-preserving view change at that boundary. A step
that evicts the serving leader carries no rider. A rider is never solitary and
is always last. Genesis and nested batches are outside the solver alphabet; a
step's operation list is the certificate's batch representation.

`fold` returns the named `Refusal` for the first illegal operation, empty or
zero-total result, weight or membership violation, uneven halving, overflow, or
scaling/nomination shape violation. Era, slot and view arithmetic is checked;
`EraExhausted`, `SlotExhausted` and `ViewExhausted` are distinct outcomes.

## Certificate and replay

A certificate contains exactly:

```text
Certificate {
    initial: Configuration,   // exact starting order and weights
    target: Configuration,    // exact declared order and weights
    steps: Vec<Step>,
}

Step {
    slot: u64,
    era: u32,
    view: u32,                // running view after this step's rider
    ops: Vec<Operation>,      // carrier alone, or carrier then Nominate
}
```

The first emitted step establishes `start_era + 1` at `start_slot + 1`. Each
later step advances both by exactly one. The opening view is the first rider's
`from`, or the first step's final view when it has no rider.

`validate` is atomic. It refuses an illegal endpoint, a zero opening era or
slot, an empty step, a malformed batch, the first fold refusal with its step
index, a slot or era succession error, any difference from the fold's exact
slot/era/view/operations, or a declared target whose ordered membership and
weights differ from the replay result. A solver-produced plan validates; a
stale initial configuration or changed declared target does not. An empty path
validates only when current and target shapes already match.

The target's era is not a path constraint. Validation preserves the declared
target in the returned certificate but compares membership order and weights
only.

## Text boundary

```sh
uvr_solve CURRENT TARGET FIRST_SLOT
```

Each configuration contains `era E view V` and ordered
`node NODE SYSTEM WEIGHT` records. Output is one line per step:

```text
slot S era E view V ops OP,...
```

`unreachable` prints an exhausted search and exits unsuccessfully;
`unreachable: outside-search-domain` names an illegal endpoint. Malformed input
is diagnosed on stderr.

The Rattle boundary deliberately treats `SYSTEM` as an opaque, non-empty
token. Rust's CLI parses it as a non-zero `u128` host identifier. This is a
tested boundary difference, not a different membership or ballot rule: the
standalone certificate models node identity, ordered membership and weight,
not Rust's host-identifier representation.

The executable text parser and renderer are outside the pure proof claim.
`specs/Lib.antt` defines representation, search-domain and certificate
invariants. `specs/Model.antt` defines the operation transition relation and
path-soundness predicate. These definitions precede and constrain the
implementation correspondence proofs.

## Invocation and evidence

```sh
cargo run --bin uvr-solve -- current.txt target.txt 3
bazel test //examples/uvr-solve:uvr_solve_core_test //examples/uvr-solve:uvr_solve_test
python3 rattle/examples/uvr-solve/differential.py \
  --binary <rust-binary> --work .tmp/rust-solver --output .tmp/rust.jsonl
python3 rattle/examples/uvr-solve/differential.py \
  --binary <rattle-binary> --work .tmp/rattle-solver --output .tmp/rattle.jsonl
```

The differential driver covers all 64 ordered three-member weight pairs and
all 1,024 ordered five-member weight pairs. The executable tests also cover
validation round trips, stale targets, malformed certificates, named search
and overflow outcomes, and the opaque `SYSTEM` boundary.

Canonical prior art:

- `src/solve.rs`: `solve`, `fold`, `Step`.
- `src/bin/uvr-solve/main.rs`: CLI and text format.
- `src/plan-model.rs`: replay validation.
- `tests/solve_spec.rs` and `tests/solver_cli.rs`: exhaustive and CLI evidence.
- `paper/paper.tex §7`: repetitive construct, certificate and nomination.
- `docs/uvr-protocols.md`: weighted solver and NOMINATE chapters.
