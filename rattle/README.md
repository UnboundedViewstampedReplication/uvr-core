# Rattle experimental layout

The upstream Rattle source is pinned as the git submodule
`rattle/vendor/rattle`. Upstream is the first research preview of Rattle,
released on 17 December 2026 as the single commit `3237c149` on
`anthropics/rattle`. The pinned fork commit is `d2b5618`, tagged
`v0.1.0-arm64-preview.1`, which adds the ARM64 Linux port on top of that
release. Rattle and AnTT are research previews and are not for production
use. This directory is the local integration boundary. It
does not contain a port of UVR.

## Toolchain requirements

Rattle targets x86-64 Linux with AVX2. A source build requires Linux, 32 GiB of
memory, about 10 GB of disk for the compiler, rustup, Bash 4.4 or later, GNU
coreutils 8.31 or later, gcc, network access, and Bazelisk installed as
`bazel`. Upstream specifies four to six hours on twelve cores. The wider test
suite needs about 100 GB of disk.

The current checkout host is Darwin arm64. It cannot run the Rattle compiler
or its Linux binaries, so the upstream bootstrap and tests cannot run on this
host. Use an x86-64 Linux build host. Do not replace the repository's pinned
Rust toolchain with a toolchain used to build AnTT; AnTT's bootstrap uses its
own rustup target and dependencies.

## Commands

Run commands from the repository root through `rattle/justfile`:

```sh
just -f rattle/justfile bootstrap      # build the compiler from upstream source
just -f rattle/justfile build          # rebuild using the existing compiler
just -f rattle/justfile fib            # build and run the Fibonacci smoke test
just -f rattle/justfile test           # run the upstream default test lane
just -f rattle/justfile test-compiler  # check the compiler's proofs
```

`bootstrap` requires the Linux prerequisites and runs upstream's documented
bootstrap script. `build` requires an existing `build/rattle`. Neither command
is a substitute for running the upstream tests on a supported host.

There is no Maelstrom task yet. Upstream contains no Maelstrom integration,
and no local adapter exists. Adding one requires an explicit coordinator and
owner decision about its interface and trust boundary. It is not implied by
this layout.

## Native smoke-test status

`rattle/fib/main.rt` is the Fibonacci smoke test. It prints
`hello, Fibonacci(10) = 55`. It was compiled and run successfully on the
AArch64 Linux Lima VM using the AArch64 fork's stage-0 compiler. The
`just -f rattle/justfile fib` recipe targets a host-built `build/rattle` from
the pinned submodule.

## Monolithic Maelstrom scaffold

The crate is an intentionally minimal, volatile integer-valued lin-kv
experiment in `app/src/main.rt`. One compilation unit contains its JSON-line
host, majority-replicated log, forwarding, primary-timeout view changes and
in-memory read/write/CAS state. Its private peer datagrams are not the Rust
implementation's normative binary wire protocol. Persistence, membership
changes, reincarnation and state transfer are outside this experiment. The
source has not been compiled or executed.

`rattle/app` contains one Bazel package and one Rattle binary crate. The crate
uses `#![dialect(Rust)]` and has no Rust subprocess, foreign library or UVR
transition semantics. Its initial wire scope is newline-delimited JSON on
standard input and output.

The host reads an `init` message, extracts `node_id` and `node_ids`, stores them
in a host-owned configuration and writes the standard `init_ok` response.
The first input line must be `init`. The parser accepts JSON object strings and
arrays of strings with unescaped UTF-8 strings; it rejects escape sequences
rather than silently decoding them incorrectly. This is deliberately smaller
than a general JSON implementation and must be replaced before claiming
support for arbitrary JSON string encodings.

After initialisation, the host reads input lines into a single-threaded event
loop. Each nonempty line advances a host-owned `u64` tick once. No core or
replica reads a clock, and no other message kind has semantics yet. End of
input ends the loop. The tick is private host state and emits no protocol
message.

The commands take an explicit executable path:

```sh
just -f rattle/justfile rattle-build "$PWD/bazel-bin/app/app"
just -f rattle/justfile rattle-test
just -f rattle/justfile rattle-maelstrom "$PWD/bazel-bin/app/app" --workload lin-kv --nodes n1,n2,n3 --time-limit 10s
```

The Maelstrom target requires a Linux-built Rattle executable. It does not
invoke the Rust binary. The scaffold has not been compiled or executed on
Darwin arm64. Linux validation must build the crate, run its parser and host
tests, run the explicit binary, and drive the handshake through Maelstrom.
Compilation may expose Rust-dialect or standard-library API gaps; those remain
open until checked on the supported host. Bazel resolves the local module and
analyses `//app:app.tests`, then stops at upstream's `bootstrapped` genrule
because `build/rattle` is absent. The submodule checkout layout is corrected.
The remaining blocker is the unsupported Darwin host and missing Linux-built
compiler, not module resolution.

## Upstream documentation

All paths below are relative to `rattle/vendor/rattle/`:

| Subject | Path |
|---|---|
| Repository overview | `README.md` |
| Language build, bootstrap and test instructions | `rattle/README.md` |
| Language guide | `rattle/docs/GUIDE.md` |
| Threat model | `rattle/docs/THREAT_MODEL.md` |
| Macros | `rattle/docs/MACROS.md` |
| Foreign calls, callbacks, linking and verdict restrictions | `rattle/compiler/backend/abi/ffi/README.md` |
| Detailed foreign-code trust model | `rattle/docs/THREAT_MODEL_DETAILS.md` |
| Handwritten proofs | `rattle/docs/BY_HAND.md` |
| Compiler, standard library, logic, examples and tools layout | `rattle/README.md` |
| Verified backend theorem | `rattle/compiler/backend/refinement/README.md` |
| Bootstrap trust boundaries | `rattle/bootstrap/README.md` |
| Independent backend proof rechecking | `rattle/bootstrap/recheck/README.md` |
| Example programs | `rattle/tests/programs/README.md` |
| Rust dialect tests | `rattle/tests/dialect/README.md` |
| FFI value and callback examples | `rattle/tests/ffi/values/src/main.rt` |
| FFI verdict restrictions example | `rattle/tests/ffi/verdict/src/main.rt` |
| Foreign-axiom verdict example | `rattle/tests/programs/assuming/src/main.rt` |
| External Bazel module use | `rattle/tests/outside/` |
| AnTT primer | `antt/docs/primer.md` |
| AnTT overview and trusted base | `antt/README.md` |
| x86 model build instructions | `x86-model/README.md` |
| Model example applications | `x86-model/x86-examples/README.md` |

Rattle documents FFI calls as taking their declared contract as an axiom, with
no theorem covering the resulting executable. This is a statement about the
current upstream trust boundary, not evidence that a C ABI adapter has been
implemented or proved here.
