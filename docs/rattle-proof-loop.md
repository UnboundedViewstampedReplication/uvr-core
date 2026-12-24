# The Rattle proof loop on macOS

Rattle proofs are written in AnTT. The prover that checks them, `antt`, is a
Rust program and runs natively on macOS. The Rattle compiler runs on Linux.
Proof development is the fast, iterative step, and it is native; compiling
and checking a whole crate is the slower step, and it happens on a Linux
image. Neither step needs the other, and neither is a prerequisite for the
other.

## What runs where

| Step | Where it runs | What it needs |
| --- | --- | --- |
| Checking and formatting AnTT proof files that import antt's own library | This Mac, natively | `antt`, built once with `cargo` |
| The AnTT language server, for editor feedback while writing proofs | This Mac, natively | `antt`, and an editor that speaks LSP |
| Building a Rattle crate and checking the goals its contracts generate | Linux, on the compiler | The Rattle compiler on a Linux image |

The compiler is itself a Rattle program compiled to a Linux executable. It
embeds the prover as an image, so a crate's generated goals are checked by
the compiler's own process. The goals the compiler prints for a crate, and
the compiler's generated modules that a crate's proofs import, exist only on
the Linux image where the compiler ran. A proof that answers such a goal is
written on the Mac and checked by `make linux-build`, which sends the crate
to the compiler.

A proof that imports only antt's own library (`std.Nat`, `std.List`,
`std.Path`, and the rest of `antt/lib`) is checked on the Mac in under a
second, editor feedback included. Lemmas about the order of ballots, the
mass of a configuration, and the arithmetic of quorums are of this kind,
and they are developed natively first; a crate's specification then imports
them.

## Setup, once

1. Clone the Rattle fork beside this repository:
   `git clone git@github.com:UnboundedViewstampedReplication/rattle-aarch64.git ../rattle-aarch64`.
2. Build the prover natively:
   `cd ../rattle-aarch64/antt && rustup toolchain install nightly-2026-08-15 && cargo build --release -p antt`.
   The build takes a few minutes. The result is `antt/target/release/antt`.
3. From this repository, `make macos-prove` checks and formats
   `rattle/native-proofs`, the native proof library. It links the proof
   library's `std` mount to the fork's `antt/lib`, so `antt` finds antt's own
   library.

A checkout of the fork at another path is named with `RATTLE_SRC`, for example
`make macos-prove RATTLE_SRC=~/src/rattle-aarch64`.

## The native loop

1. Open `rattle/native-proofs/src/Lib.antt` in an editor with an LSP client.
   Start the server with `antt lsp --stdio`, with `rattle/native-proofs` as
   the workspace; `make macos-lsp` prints the command.
2. State the lemma, prove it, and the editor shows the open goals, the
   types that do not meet, and the names in scope where the cursor stands.
3. Run `make macos-prove` before each commit. It runs `antt fmt --check`
   and then `antt check`; a file with an unused import, a hole, or a
   rejected declaration fails the check, and the check names the line.
4. Commit the proof. A crate's specification then imports the lemma by its
   library name.

The native proof library has a project file, `rattle/native-proofs/antt-project.json`,
that names antt's library as the `std` mount and enables the `nat`, `char` and
`string` native extensions. A new proof file joins the library as
`rattle/native-proofs/src/<Name>.antt` and is imported as `src.<Name>`.

The prover's cache is keyed by its own build, which it reads through `/proc`,
a Linux interface. On macOS there is no cache; the standard library is
elaborated on each run, which takes under a second.

## The Linux build

`make linux-build` builds the Rattle crates with the compiler, checks their
proofs, and drives the joined UVR core through its C ABI. It runs if and only
if the compiler is on an AArch64 Linux image. By
default that image is the Lima virtual machine named `rattle`, reached with
`limactl shell`. To use a Linux server of your own, set `RATTLE_SHELL` to the
command that starts a shell on it and `RATTLE_DIR` to the checkout of Rattle
there:

```
make linux-build RATTLE_SHELL="ssh buildhost" RATTLE_DIR=/opt/rattle-aarch64/rattle
```

The image holds the compiler built from its own sources, as the fork's
`AARCH64.md` describes. The crates are `rattle/examples/*`; the targets built
are named by `RATTLE_TARGETS`.

Lima is one way to get such an image. It is not required by the proof loop,
and the proof loop does not use it.
