# lean-c-spike — Lean 4 C backend feasibility module

A side module answering two questions under the repository's pinned Lean
toolchain, with working evidence rather than conjecture:

1. Does `lake build` emit usable C for a Lean module and link a native
   binary from it?
2. What does a value boundary between that generated C and ordinary C look
   like, and which transport should a real integration choose?

The `Hello` and value-boundary experiments are independent of Mathlib and of
the proof development. The ballot-word bridge imports only
`UVR.BallotEncoding` and its core-only dependency closure from the sibling
build's artefacts; it adds no Lake dependency or Mathlib import. Nothing
outside this directory depends on the side module, and it is deliberately
kept out of the repository's default build.

## Experiments

### Experiment A — codegen (working)

`Hello.lean` defines Fibonacci on `Nat`, proves `fib 10 = 55` by `rfl`
(kernel-checked, no `native_decide`), and prints the computed value from
`main`. `lake build` compiles the module through the C backend: the
generated C lands at `.lake/build/ir/Hello.c`, is compiled to the object
`.lake/build/ir/Hello.c.o.export`, and is linked into
`.lake/build/bin/hello`.
Success criterion: the proof checks at build time and the binary prints
`fib 10 = 55`.

### Experiment B — value boundary (skeleton only, deliberately)

`boundary/spike_boundary.h` fixes the proposed C surface of the boundary:
machine scalars in, explicit status out, C-owned buffers passed by pointer
with the callee neither allocating nor freeing. The runtime half — a C main
driving the generated module initialiser, or Lean `@[extern]` bindings over
these signatures — is the next smallest real experiment and is withheld
here. The stub `boundary/spike_boundary.c` compiles and returns the honest
`SPIKE_ERR_UNIMPLEMENTED`; it fixes shape, not behaviour.

### Proof-only ballot-word bridge

`Bridge/Wire.lean` packs a `UInt32` era and view into one `UInt64` using the
abstract `BallotEncoding.pack`. Its `ballot_word_bridge` theorem proves three
laws for every pair of machine-scalar ballots: decoding the packed word
recovers the era and view, conversion back to `Nat` is lossless, and the
packed-word order is exactly `UVR.ballotLt` by
`BallotEncoding.pack32_decides_bLt`. `Bridge.lean` is the library root.

The bridge has no exported symbol, hand-written C, byte buffer, status type,
or production ABI integration. Its generated C is ordinary compiler output
from the proof build. Build the abstract import closure first. A direct
`lake env lean` honours an inherited `LEAN_PATH`; the `lake build` module
action uses workspace package library directories, so the no-dependency side
build exposes the same prebuilt `UVR` directory through an untracked link in
its own build artefacts:

```sh
(cd ../uvr-lean && lake build UVR.BallotEncoding)
ln -s "$(cd ../uvr-lean && pwd)/.lake/build/lib/lean/UVR" \
  .lake/build/lib/lean/UVR
LEAN_PATH="../uvr-lean/.lake/build/lib/lean${LEAN_PATH:+:$LEAN_PATH}" \
  lake build Bridge
```

The link is disposable build output, not a source dependency or a copy of the
production proof development. Direct elaboration without the Lake module
action uses only the search path:

```sh
LEAN_PATH="../uvr-lean/.lake/build/lib/lean${LEAN_PATH:+:$LEAN_PATH}" \
  lake env lean Bridge/Wire.lean
```

## Candidate C ABI type mappings

Grounded in the toolchain's `lean/lean.h` and the generated C of the proof
development (`.lake/build/ir/**/*.c`):

| Lean type | C carrier | Notes |
|---|---|---|
| `Nat` | `lean_object *` | Scalars are tagged-boxed; large values are GMP objects. Conversions: `lean_big_uint64_to_nat`, `lean_uint64_of_big_nat`. |
| `UInt64` / `Int64` | `uint64_t` / `int64_t` | Unboxed machine scalars at `extern` boundaries; no reference counting. |
| `Float` | `double` | Unboxed. |
| `Bool` | `uint8_t` | Unboxed; truth is non-zero. |
| `String` | `lean_object *` | Read access via `lean_string_cstr`; allocate via `lean_mk_string`. |
| `List α`, `Array α` | `lean_object *` | Constructor and array headers (`lean_array_mk`, `lean_array_to_list`); traversed with the runtime's accessor macros. |
| `ByteArray` | `lean_object *` | `lean_byte_array_mk` / `lean_byte_array_data`. |
| C-owned memory | external class | `lean_register_external_class` + `lean_alloc_external`: Lean reference-counts a C pointer with a finaliser and `foreach` visitor. |

## Ownership and memory rules

- Generated entries come in pairs: the direct entry (for instance
  `lp_leancspike_fib`) leaves the argument with the caller and returns an
  owned reference; the `___boxed` companion additionally releases the
  argument, so a C caller that has transferred ownership calls the boxed
  form. `b_lean_obj_arg` marks borrowed inputs, and reference counts move
  through `lean_inc` / `lean_dec` (and their `_ref` variants) in
  `lean/lean.h`.
- Module-level literals are marked persistent once by the generated module
  initialiser (`lean_mark_persistent`); they need no further counting.
- The module initialiser (`initialize_leancspike_Hello(uint8_t builtin)` in
  the generated C) runs the import chain and must be called once before any
  entry point, followed by `lean_io_mark_end_initialization()`.
- C code never frees a Lean object; it drops a reference with `lean_dec`.
  C-owned buffers entering Lean go through an external class so the
  runtime's finaliser, not the C caller, owns the release.

## Error and status conventions

Lean has no `errno`. Initialisation failures surface through
`lean_io_result_is_error` on the initialiser's result; runtime panics
abort by default (`lean_set_exit_on_panic` toggles that). A boundary
should therefore carry its own explicit status, as
`spike_boundary.h` does: `SPIKE_OK`, `SPIKE_ERR_RANGE`,
`SPIKE_ERR_UNIMPLEMENTED`, with results written to out-parameters. Lean
exceptions never cross the boundary.

## Transport options

1. **C calls into generated Lean C (in-process).** Link the module object
   against the toolchain's runtime — `libleanshared.dylib`, or the static
   set lake itself links (`-lInit -lStd -lLean -lleanrt -lc++ -lgmp`,
   recorded in `.lake/build/bin/hello.rsp`; the hello binary carries no
   dylib dependency) — call the generated initialiser, then call generated
   entries. Burden: reference-count discipline at every transfer and
   initialiser order; with the static set there is no loader-path burden.
2. **Lean calls C (in-process, `@[extern]`).** Lean declares the extern,
   C implements `spike_boundary.h`'s signatures. Scalar-only shapes carry
   no reference counting at all; buffers take the external-class route.
   Burden: small for scalars, moderate for structures.
3. **Process boundary.** A spawned `lake exe` binary speaking a line- or
   JSON-protocol over stdin/stdout. No reference counting crosses the
   boundary, a crash is contained, and the pinned runtime stays inside the
   child. Cost: one process, one protocol, one marshalling layer.

## Build commands and toolchain constraints

```sh
lake build            # proof checks, C emitted, binary linked
lake exe hello        # build and run in one step
make plan             # print this module's experiment plan (the default here)
make hello            # lake build + run the binary
make stub             # compile the boundary skeleton standalone
make clean            # remove .lake
```

- Toolchain: `leanprover/lean4:v4.33.1` via elan (this directory carries
  the same `lean-toolchain` pin as the proof development). No
  `lake update`, no Mathlib, no network.
- The C backend is the default backend; the LLVM backend is out of scope.
- Runtime and headers ship with the toolchain: `include/lean/lean.h` and
  `lib/lean/libleanshared.dylib` (with its `_1`/`_2` companions) plus the
  static `libleanrt.a`.
- `make stub` runs under `env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH` to
  prove no Homebrew dependency.

## STOP boundary

No production integration, no full API surface, no performance work, no
dependency or toolchain upgrades, no changes outside this directory. The
runtime half of the value boundary is not built here.

## Recommendations

- **Safest transport:** the process boundary. It is the only option with
  no reference-counting hazard and no loader-path coupling, and it needs
  nothing beyond what experiment A already produces.
- **Expected unsafe-code burden:** near zero for machine scalars
  (`uint64_t` in and out); the burden sits in reference-count transfer
  points for `Nat`, `String` and arrays, where a missed `lean_inc` is a
  use-after-dec. C-owned memory should only enter through an external
  class.
- **Feasibility:** codegen is proven under the pin — the proof
  development's own build already emits per-module C, and this module's
  binary builds and runs. The in-process boundary is feasible but
  unmeasured end to end; the initialiser discipline above is read from
  `lean/lean.h` and the generated C, not yet exercised.
- **Next smallest real experiment:** a ten-line C main that reproduces
  the preamble the compiler itself generates for `main`
  (`lean_setup_args`, `lean_initialize_runtime_module`,
  `initialize_leancspike_Hello`, `lean_io_mark_end_initialization`,
  `lean_init_task_manager` — all visible verbatim in
  `.lake/build/ir/Hello.c`), then calls `lp_leancspike_fib` with the
  ownership rule above, asserted against 55; linked with the module
  object and the `hello.rsp` library set.
