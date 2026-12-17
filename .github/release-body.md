# The boot fence stays; the lock service moves out

The advisory locks machinery has left the core: the sibling
`lunet-locks` crate carries the CAS lock table and the seams it is
written against. What stays here is the boot fence — the piece of the
durability story a boot reads before it trusts anything else — kept as
the `tbio-lifecycle` example.

## The feature set since the pivot

- **The CAS lock table has a new home** (sibling `lunet-locks`
  repository): hold, renew, release, break, over one client table,
  with the generation watermark that never hands a generation out
  twice on a lock, the truthful release (one that retires nothing says
  so), the nil-unrepresentable `ClientId`, and the clock-parametric
  `execute`. The expiry window is the ephemeral lease of the fast-reads
  design ([VR-2012] §6.3/§6.3.1,
  docs/references.md): the primary
  answers reads unilaterally only while it holds valid leases from f
  other replicas, and a new view starts only after the leases at f + 1
  participants expire. The lease arithmetic the cluster owner owns —
  the leader lease outlasting the reader lease plus the clock drift
  margin, the `StartViewChange`/`DoViewChange` quorum rounds as a
  safety margin beyond the expiry, no renewal while the cluster is
  idle, and the application's own judgement of whether a rare stale
  read during a leader crash is noise or an outage — is documented on
  the machinery in its new home.
- **The boot fence is the `tbio-lifecycle` example**
  (`src/lifecycle/`): `FenceWord` (one file, one status word), the
  `BootFence` contract (one forced write per transition; read the word
  back at boot; trust the disk), and the least implementation of both —
  `FileBootFence` over the `Disk` seam, the one place `std::fs` is
  named. The TigerBeetle spaced-write/quorum-read-back superblock an
  industrial host mounts behind the same trait changes nothing above
  it.
- **The sans-I/O law is kept**: zero default dependencies; `serde`
  stays the one optional lane. No timers, no WAL, no snapshots, no
  superblock: heavy IO is the host's to mount behind the traits.
- **The release flow verifies the version**: a tag publishes only when
  the manifest the tag points at declares the tag's version; a
  forgotten bump blocks the release instead of shipping a lie. The
  release note itself is a reviewed file in the repository
  (`.github/release-body.md`), carried by the tag that earns it.
