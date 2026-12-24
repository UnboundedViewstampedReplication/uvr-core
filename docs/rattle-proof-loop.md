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
| Checking and formatting proof files that import antt's own library, and the Rattle logic | This Mac, natively | `antt`, built once with `cargo` |
| The AnTT language server, for editor feedback while writing proofs | This Mac, natively | `antt`, and an editor that speaks LSP |
| Checking a crate's proofs against its generated goals, and building the crate | Linux, on the compiler | The Rattle compiler on a Linux image |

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
   `git clone --branch aarch64 https://github.com/UnboundedViewstampedReplication/rattle-aarch64.git ../rattle-aarch64`.
2. Build the prover natively:
   `cd ../rattle-aarch64/antt && rustup toolchain install nightly-2026-08-15 && cargo build --release -p antt`.
   The build takes several minutes. The result is `antt/target/release/antt`.
3. Bring the logic the compiler checked on Linux into the fork's checkout:
   `make macos-sync`. It copies the checked mounts (about 20 MB) from the
   Linux image into `../rattle-aarch64/rattle/build`, read from there by every
   later check. It is run again when the logic changes, not when a proof does.

A checkout of the fork at another path is named with `RATTLE_SRC`, for example
`make macos-prove RATTLE_SRC=~/src/rattle-aarch64`.

## The native loop

1. Open the proof file in an editor with an LSP client. Start the server with
   `antt lsp --stdio`, with the proof file's project as the workspace;
   `make macos-lsp` prints the command.
2. State the lemma, prove it, and the editor shows the open goals, the
   types that do not meet, and the names in scope where the cursor stands.
3. Run `make macos-prove` before each commit. It runs `antt fmt --check`
   and then `antt check` on `rattle/native-proofs`; a file with an unused
   import, a hole, or a rejected declaration fails the check, and the check
   names the line.
4. Commit the proof. A crate's specification then imports the lemma by its
   library name.

Two proof libraries are checked natively:

- `rattle/native-proofs` holds lemmas in antt's own numbers, with a project
  file that names antt's library as the `std` mount and enables the `nat`,
  `char` and `string` native extensions. A new file joins it as
  `rattle/native-proofs/src/<Name>.antt`, imported as `src.<Name>`.
- A crate's proofs, checked by `make macos-prove-crate CRATE=<name>`. The
  script `rattle/native-proofs/crate_project.py` writes, into
  `rattle/native-build/<name>`, the project the compiler's theorem step
  checks: the crate's `specs/` and `proofs/` as its modules, and every
  library of the compiler's own project mounted. The whole Rattle logic, some
  49,000 declarations in 69 libraries, is checked on the Mac in about ten
  seconds.

A crate's proofs import two kinds of module the compiler generates for it,
`RattleGenerated.*` and `Rattle.<crate>.*`, which hold the goals its contracts
produce and the types they name. The compiler writes them in memory and keeps
them in its own contracts file, which no `antt` command reads. Until the
compiler writes them to disk as source or as an interface file, the check of
a crate's proofs stops at its first import of them, and the compiler's
verdict on Linux is what checks a crate's proofs. That export is a change to
the compiler's theorem step, and it is the one thing between a native check
of the logic and a native check of a crate.

The prover's cache is keyed by its own build, which it reads through `/proc`,
a Linux interface. On macOS there is no cache; the logic is elaborated on
each run, which takes seconds.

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
