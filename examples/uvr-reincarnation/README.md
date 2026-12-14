# uvr-reincarnation — the lifecycle superblock demo (vendored TigerBeetle storage stack)

Drives the vendored TigerBeetle 0.17.9 IO + superblock stack (`zig/` — see
`zig/PATCH_MANIFEST.md` for every patched line) through a C-ABI static library
(`libuvr_sb.a`), built with TB's pinned **Zig 0.14.1**.

The component demonstrated is **the lifecycle superblock**: the
off-critical-path durable record of the node's lifecycle boundary — clean
stop and boot — built on TigerBeetle's superblock discipline (four spaced,
checksummed copies, latest sequence wins; 3-of-4 verified writes, 2-of-4
quorum reads, forced I/O; credit to TigerBeetle for the construction). Disk is
untrustworthy, so the redundant tear-proof writes are paid exactly where the
model needs them: at the lifecycle boundary, never on the request path.

**The cluster demonstrated is SIX NODES — 2 nodes × 3 datacentres**, the
cost-effective width: each node its own data file and lifecycle, its identity
a distinct full-width u128 drawn from the flip-detector pattern families
(the alternating complement pair, the sign-extension pair, and two
full-byte sweeps — every byte load-bearing, so a truncation, byte swap, or
bit flip on any seat maps one node's identity toward another's and fails
the bit-exact assertions), and every node carrying the same six-member
cluster configuration — mixed voting weights, learners in the tail (the
DC 2 pair) — through `format -> ops -> clean stop -> reopen -> torn stop
-> mint-join -> death mid-join -> second mint -> clean stop continuing the
minted identity`.

## The record

Aligned with the crate's latest marker record shape:

* **no format-version field** — the record carries none, and no read
  refuses on one (the version/`IncompatibleVersion` concept is gone);
* the **Host Coordinate Pair** — `cluster` u128 and `system` u128, both
  seats at full identity width — stamped into every copy, checksummed, and
  checked on every read and write, so a misdirected open refuses; the pair
  IS the record's guard;
* the opaque **128-bit identity** (the incarnation), stored verbatim at
  full width — uuid-shaped, minted fresh as a random UUIDv7 on every dirty
  boot (never a "+1" bump, never derived from the dead identity, never a
  counter, never a version number);
* the two-section record of exactly one 4 KiB sector — a fixed 256-byte
  node section (the coordinate pair, the identity, the replica id, the
  sequence/commit u64s, the u32s, one zero tail; no `parent` chain) and a
  sorted `[240]u128` members table filling the remainder; the deleted
  view-headers suffix moved OUT of the record — the host owns recovery via
  the checkpoint WAL. The `HostCoordinates` and `Identity` extern structs
  are the single ABI glue: full-width u128 seats, no lo/hi split.

## Paths demonstrated

The marker transition machine (`docs/uvr-io-obligations.md`, the boot-gate
chapter §2 “The durable record, written in two rounds” and §3 “The write
schedules”, the termination chapter §2 “The lifecycle” and §4 “The marker
storage: expectation and example”; the Rust twin `src/replica/reincarnation.rs`),
over TB's actual code paths (darwin: `O_DSYNC` + `F_NOCACHE` + `F_FULLFSYNC`
flush; linux: `O_DIRECT`):

1. **T1 — the stop** (termination chapter §1 “The obligations, ranked”,
   §2 “The lifecycle”) — `uvr_begin_stop` writes `stopping` 4x; the host
   drain (flush WALs and grids) sits strictly between; `uvr_finish_stop`
   writes `stopped` 4x. The marker order IS the drain's proof: a `stopped`
   copy vouches for the WAL under it. Each marker write is a new
   copyset (sequence advanced; the record carries no parent chain).
2. **T2 — the clean stop boots** (boot-gate chapter §2) — `uvr_open` reads
   the working quorum at the 2-of-4 open threshold; 2-of-4 `stopped`
   proves the controlled shutdown, so the node continues under the same
   identity and writes `restarting` 4x (the boot's uniform write is also
   the repair). A misdirected open — wrong `cluster` or wrong `system` —
   refuses; no format version is consulted.
3. **T3 — the reincarnation** (boot-gate chapter §5 “The identity law:
   fresh and never recycled”; `docs/uvr-durability-model.md` §8.3 names
   the classic mechanism UVR removes) — a boot reading no stopped quorum
   (a crash that left the running state's `restarting` markers, a **torn
   stop** — the crash tore the `stopping` copyset to 2-of-4 before the
   drain's proof, so no `stopped` quorum can exist — or death mid-join
   with `joining` markers) MINTS a fresh random UUIDv7 identity and
   writes `joining` 4x; the identity is never derived from the dead one
   (never a "+1" bump), and no `started` state is ever written. The demo
   tears the copyset by clobbering named copies with garbage bytes — an
   invalid checksum, so the boot's quorum read counts the copy out.
4. **Membership replay** — voting-weights ops (`add_one`, `remove_one`,
   `double`, `halve`) appended to the ops WAL (checksum hash-chain,
   direct-IO writes), checkpointed into one 4 KiB block before the WAL
   wraps or every N ops, and replayed (checkpoint + WAL suffix) on reopen.

## Minimum exercising tests

`zig/build.sh` runs the vendored module's tests (`zig test` over
`zig/root.zig`, TB's pinned Zig 0.14.1): the exhaustive 4⁴ marker-assignment
corpus over the pure machine plus the disk paths — format/boot/stop
round-trips, the torn cases, the misdirected host-coordinate refusal, and
the full-width 128-bit identity crossing format → clean-stop boot → crash
boot bit-exact.

`examples/uvr-reincarnation/build.sh` additionally runs the example's Rust
tests (`cargo test --example uvr-reincarnation --features uvr`): start,
clean stop, load, save, crash-reopen round-trips, with the identities
asserted bit-exact at full 128-bit width, the marker transitions, the
host-coordinate refusal, and the membership replay through checkpoint and
WAL wrap — plus **the six-node lifecycle**: every node's full-width
identity, the six-member configuration (mixed weights, learners in the
tail, all four voting-weights ops), the byte-exact replay after the clean
stop, and the torn stop (the `stopping` copyset torn to 2-of-4) minting
per node — every assertion bit-exact, every case one a mutation has
failed.

## Build

`./build.sh` — compiles `zig/root.zig` with TB's pinned Zig 0.14.1 into
`libuvr_sb.a`, then runs the demo and its tests with
`RUSTFLAGS="-L native=…"`. No new Rust dependencies; the feature gate `uvr`
is unchanged (`cargo run --example uvr-reincarnation --features uvr`).

The demo's constants are obviously-demo magic values (cluster
`0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF`, system
`0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE`, and the six node identities
of the flip-detector families) — a real deployment takes its coordinates
and identities from its environment; here they only need to be
unmistakably not version numbers.

## Darwin note (fact-checked)

TB's darwin IO has **no `O_DIRECT`**: it uses `O_DSYNC` + `F_NOCACHE` (page
cache bypass) and `F_FULLFSYNC` for a real cache-flushing sync
(`src/io/darwin.zig` — vendored verbatim at `zig/io/darwin.zig`). TB's linux
IO uses true `O_DIRECT` (`zig/io/linux.zig`). TB's darwin path never touches
a raw block device — it is a data file opened through the filesystem with the
page cache disabled and full fsync. The demo therefore runs the real TB
darwin IO semantics on this machine; linux semantics (`O_DIRECT`) come from
the same vendored code on linux.

## History

The pre-replacement filesystem-based scaffolding of this example
lives at tag `rust_disk`; it was replaced because filesystem I/O does not
match the TigerBeetle storage model this example vendors.
