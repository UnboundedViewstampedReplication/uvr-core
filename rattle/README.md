# Rattle experimental layout

The upstream Rattle source is pinned as the git submodule
`rattle/vendor/rattle`. This directory is the local integration boundary. It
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
just -f rattle/justfile hello-world    # build and run the native smoke test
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

`rattle/hello_world.rt` prints `hello from rattle`. The command
`just -f rattle/justfile hello-world` was attempted on Darwin arm64 and stopped
because the upstream compiler `vendor/rattle/rattle/build/rattle` does not
exist. Building it here is not a supported route: upstream requires x86-64
Linux and its bootstrap takes four to six hours on twelve cores. The smoke test
has not run and no successful output is claimed. On a provisioned Linux host,
run the same command after the documented bootstrap and library build.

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

## C ABI FFI

The upstream contract is documented in
`vendor/rattle/rattle/compiler/backend/abi/ffi/README.md`. The generated crossing
code is in `vendor/rattle/rattle/compiler/backend/abi/ffi/adapters/src/`, with
argument placement in `plan.rt`, register classes in `classes.rt`, pointer
conversions in `pointers.rt` and adapter generation in `code.rt` and `lib.rt`.
The implementation confirms that this is a generated calling-convention
adapter, not merely an `extern` declaration accepted by the front end.

Supported values are numbers, `bool`, `char`, raw pointers, references,
`NonNull`, C function pointers, and an `Option` of the pointer types. Arrays and
slices may be fields of C-layout structs. Structs must use `#[repr(C)]` with no
explicit alignment. Enums need an integer `repr`. A `#[repr(transparent)]`
wrapper is supported only as such a field. Slices cross as two C parameters,
address and length. Variadic calls need a declaration for each promoted
argument list.

Callbacks use `extern "C" fn`. Exports use `#[unsafe(no_mangle)]` or
`#[unsafe(export_name = "...")]`. A C function pointer has a distinct type
from Rattle's ordinary `fn`, does not implement `Fn`, and cannot be identified
by comparing addresses across the boundary. Panics abort the process. Foreign
code must not unwind or jump across a Rattle frame. Imports cannot return
twice. The fork and signal restrictions in the upstream README apply.

Foreign code runs below a guard on its caller's stack and can rely on
`--foreign-stack` bytes, 100 KiB by default, never below 4,112 bytes. libc
thread creation, exit and signal handlers use the same allowance. For `main`,
the allowance comes from `ulimit -s`.

The linking route has two stages. C objects form an executable image; Rattle
import adapters are generated for the named crate; `rattle link --unproved`
joins the compiled Rattle program to that image. Under Bazel, `cc_deps` and
`rust_deps` declare foreign libraries. The image can be static or dynamic and
uses libc to start the process. Rust foreign dependencies additionally need
`rustc`, a `#![no_main]` root and generated shims.

The verification boundary changes materially. No proof checks a foreign
function's implementation. Its declared contract is assumed for every call,
run and thread. An `io` clause says nothing about the foreign system calls.
Rattle also assumes valid enum discriminants from foreign code and that
callbacks preserve its float mode. A verdict names each foreign contract as
an axiom and writes a `.axioms` file. With axioms, verdicts refuse C
callbacks, pointers to them, assembly functions, macro-generated imports,
sliced-crate imports, and imports with IO or lock contracts. They also impose
restrictions on header types and contract syntax. Therefore a proved Rattle
program with FFI proves its own MIR conditional on foreign axioms, not the
whole executable.

The fixtures in `ffi-smoke/` call a C function and pass an Rattle callback back
into C. `just -f rattle/justfile ffi-smoke` uses the upstream `rattle_binary`
Bazel rule with `cc_deps`, which generates the imports, builds the C image and
joins the Rattle code to it. The local Bazel module points at the pinned
submodule. Bazel analysis reached the upstream `bootstrapped` genrule, then
failed because its required input `vendor/rattle/rattle/build/rattle` does not
exist. Darwin arm64 cannot build that x86-64 Linux toolchain. No FFI round trip
has executed on this host, and no successful output is claimed.

A Linux Rattle executable can call an existing Zig library that exports stable
C ABI symbols and whose objects or shared library can be linked into the
image. This conclusion follows from the documented C linking and calling
convention route; it is not an executed integration. The Zig library must
match x86-64 Linux, use compatible C-layout types and obey the same callback,
stack and lifetime restrictions. Any Zig-owned allocation must be freed by the
same heap. `tbio-core` was not present under a discoverable path in this
checkout, so its exported surface, ABI and library format have not been
inspected. Its suitability remains unverified and requires that separate
interface audit. Calling it would place its behaviour behind foreign contract
axioms, so it cannot extend Rattle's executable-level proof to that code.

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
