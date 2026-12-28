# Hello, OpenJML

中文版：[README.zh-CN.md](README.zh-CN.md)

A JML-contracted hello world for OpenJML 21.0.30 on macOS arm64, in the
family style: records, a sealed message sum with exhaustive matching, and
Java 21 source level throughout (unused pattern bindings are named `ignored`,
never `_`).

## Layout

- `Hello.java` — the deliverable: an `Entry` record, the `Msg` sealed
  interface with an exhaustive pattern-matching `switch`, the pure
  `voteTerm` and `monotone`, and the mutable `Tally` with its pure
  `countAtMost` counting kernel.
- `Makefile` — the build driver: the four commands below as targets, each
  refreshing its own record under `runs/`.
- `runs/` — command records with the exact command lines, outputs and wall
  times for every command below.

## UvrSolver.java: the reducer atom

The first minimal atom of the UVR solver, in the scalar-array model: a
membership is parallel primitive arrays (`nodes[i]` votes with `weights[i]`),
the seven-op alphabet (`Void`, `Join`, `Increment`, `Decrement`, `Leave`,
`Double`, `Halve`) carries per-operation legality contracts, and the reducer
fold appears in three loop shapes — indexed `while`, for-each with a stop
flag, and head/tail `foldLeft` recursion. Every obligation is discharged with
no `assume` lines: the legality rules, the exact global scaling laws, the
unit increment and decrement, the suffix arithmetic, and the early-termination
fold that names the first bad operation.

Run it through the same driver: `make solver-check`, `make solver-esc`, or
just `make` (which now proves Hello.java and UvrSolver.java). Records:
`runs/solver-check.log`, `runs/solver-esc-green.log`.

## Assertions

Every Java run here is made with assertions enabled (`-ea`), and wherever the
Rust panics the Java carries an `assert` statement at the same place, so a
breach fails alike in both. A refusal the Rust names is a protocol outcome,
not a panic, and stays a refusal. Every Java file carries the header line
`// request running with -ea enable assertions for all testing everywhere to match rust panic`
directly after its SPDX header.

## Why primitive arrays

Rich objects were the first attempt: records and accessors, and the prover
could not cope with the field chains through allocation. The core therefore
uses primitive arrays, with a mapping back to rich objects at the boundary.
The aim is code proven to maintain its constraints and never produce an
invalid result — and that includes the loop that runs off the end of an
array. `BoundsBug.java` is a deliberate off-by-one (`<=` where the solver has
`<`); `make bounds-bug` fails by design, and `runs/esc-bounds-bug.log` is the
prover catching it with a counterexample: PossiblyTooLargeIndex, named line,
concrete state. Spotting that bug before Java ever throws
IndexOutOfBounds is the point of the exercise.

## Toolchain

- Install root: `/Users/Shared/openjml`, from the release asset
  `openjml-macos-arm64-21.0.30.zip` (bundled `jdk/`, `jmlruntime.jar`,
  `specs/`, and solvers under `Solvers-macos-arm64/`: z3 by default,
  cvc5-1.3.2). See `runs/install.log` for `openjml --version` and the
  version pins.
- Every command below runs bare-environment, so the homebrew prefix cannot
  leak into the solver discovery:

```sh
env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH /Users/Shared/openjml/openjml ...
```

## Commands

| Command | Record | Result |
| --- | --- | --- |
| `openjml --check Hello.java` | `runs/check.log` | clean |
| `openjml --esc Hello.java` | `runs/esc-green.log` | every obligation discharged (z3) |
| `openjml --rac Hello.java`, then `openjml-java -cp . Hello` | `runs/rac.log` | instrumented program runs with contract checks, no violation |
| `openjml Hello.java` | `runs/compile.log` | compiles to class files |

Red path: `runs/esc-red.log` is `openjml --esc --counterexample Hello.java`
against a `Hello.java` whose `monotone` carries the deliberately false
`//@ assert xs[i].term() > xs[i + 1].term();`. ESC refutes the assertion and
prints a counterexample (exit 6). The delivered `Hello.java` carries no such
assertion.

Solver cross-check: `runs/esc-green-cvc5.log` is the same obligations against
cvc5-1.3.2.

## Build driver

`Makefile` wraps the four commands above as targets and refreshes their
records under `runs/`. Plain make is the driver on purpose: OpenJML ships as
its own JDK build rather than a library jar, so no maintained build plugin
exists — OpenJML's own integration notes prescribe thin Exec-style wrappers
over the release scripts — and make is the thinnest such wrapper already
present in every macOS developer toolchain.

Environment, with sane defaults:

- `OPENJML_HOME` — the unzipped release root (the name OpenJML's own build
  notes use). Falls back to `JML_HOME`, then to `/Users/Shared/openjml`.
- Solvers are discovered from `Solvers-*` under that root, never from `PATH`,
  and every recipe runs `env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH` so
  Homebrew cannot leak into solver discovery.
- `SRCS` is pinned to `Hello.java`, the proved source set: the records move
  only when the proved set moves.

Targets — one example each, every target writes its own record:

| Target | Example | Record |
| --- | --- | --- |
| `check` | `make check` | `runs/check.log` |
| `esc` (z3) | `make esc` | `runs/esc-green.log` |
| `esc-cvc5` cross-check | `make esc-cvc5` | `runs/esc-green-cvc5.log` |
| `rac` and run | `make rac` | `runs/rac.log` |
| `compile` | `make compile` | `runs/compile.log` |
| default: `check` then `esc` | `make` | — |

The four commands above remain usable by hand; the Makefile wraps them.
`runs/install.log` and `runs/esc-red.log` are not driver records: the tool
version record and the red-path run.

## Style

JML contracts are written as consecutive `//@` clause lines, never as
`/*@ ... @*/` blocks. The line form is preferred because it reads like the
Java 25 `///` Markdown documentation comments (JEP 467): one clause per line
comment, so the Markdown doc for the human and the JML spec for the solver
stack cleanly. Multi-clause expressions continue on further `//@` lines. The
`pure` modifier follows the specification clauses on its own `//@` line.

## The working set in Hello.java

- `requires` / `ensures` — on every contracted method; `voteTerm`
  characterises `\result` with a conditional.
- `\old` — `Tally.increment`, `Tally.tallyAtMost`.
- `\result` — `voteTerm`, `monotone`, `countAtMost`, `Tally.count`.
- class `invariant` — `Tally`: `count >= 0` over the `spec_public` field.
- quantifier — `\forall` in `monotone`'s contract and loop invariant and in
  `countAtMost`'s contract and loop invariants.
- `assignable \nothing` and `pure` — `voteTerm`, `monotone`, `countAtMost`,
  `Tally.count`.
- loop `maintaining` / `decreasing` — in `monotone` and `countAtMost`.

`main` is the I/O shell and stays unannotated. The tally is laid down before
the log: the log's quantified facts are established last and consumed while
they are fresh.

## OpenJML 21.0.30 tool notes

Facts about the tool version this hello world is proved with:

- `--esc` warns "not yet sound for pattern-matching switch statements and
  expressions" over a pattern-matching `switch`. The exhaustive `switch` over
  the sealed sum stays; the warning is a tool soundness caveat, not an unproved
  obligation.
- Quantified specifications that `--rac` is to evaluate need bounds the RAC
  instrumenter can determine: `0 <= k && k < i` is instrumented,
  `0 <= k && k + 1 <= i` is rejected as an unimplemented construct. Over
  `int` the two ranges are equal, so the former shape serves both provers.
- `--rac` notes "record pattern in RAC" for record patterns in code and
  instruments no further; the code compiles and runs regardless.
- A constructor `assignable` clause may not reference `this`, explicitly or
  implicitly; only static fields may be named. An unannotated constructor
  frames `\everything`, which discards quantified heap facts at the call site.
- The JML modifier `pure` follows the specification clauses in a lightweight
  specification case; it is not a prefix.
- `\num_of` quantified loop proofs exceed the default 300 s `--timeout` with
  z3 on this hardware, where the equivalent `\forall` shapes discharge in
  seconds.
- cvc5-1.3.2 does not discharge the `countAtMost` obligations within the
  default 300 s per-query `--timeout` (aborted proof: timeout), where z3
  discharges the same obligations in seconds; the other methods prove under
  cvc5. The cross-check record is `runs/esc-green-cvc5.log`.
