# UVR I/O obligations: what every host owes a starting and a stopping replica

The host's durability obligations in one place. The library is sans-I/O: it
owns the protocol and the marker state machine; the host owns the event
loop, the wire, and the disk. The boot-gate chapter states the
classification of every start from durable state alone and the write
schedules each path owes; the termination chapter states the obligations
every host owes an embedded replica at shutdown. Each chapter keeps its own
section numbering: a reference of the form "the boot-gate chapter §5" names
a section within that chapter.

## UVR boot gate: what every host owes a starting replica

UVR is a sans-I/O library: the host owns the event loop, the wire, and the
disk (the termination chapter). Termination's dual is the boot
gate. Before a starting process may take its first message off the wire, the
host must answer one question from durable state alone: **did the previous
process reach its drain point?** The answer classifies the start, and the
classification chooses the path. A host that cannot answer the question is
unsafe, full stop.

### 1. The words are ruled

Three separate names, and no two of them are interchangeable:

- The **cluster number** selects the environment. It is mandatory host
  configuration, it is presented to the marker store when the store is
  created and on every boot, and a boot whose cluster number does not match
  the record refuses before it touches the wire. This is the first boot
  guard: durable state carried into the wrong environment cannot speak.
- The **host identifier** names the box. It is a fixed, human-assigned
  descriptor of the machine, it is checked against the record on every boot,
  and a boot whose host identifier does not match refuses. This is the
  second boot guard: a record copied from another machine cannot be resumed
  as this machine's own.
- The **identity** is 128 bits the core carries, minted fresh on
  every dirty boot, never derived from a counter, never derived from the
  host identifier. The core does not mint it and treats it as opaque:
  equality is the only relation the protocol asks of it. A replica is named
  on the wire by this value and by nothing else. Hosts mint identities as
  uuids (§5).

The cluster number and the host identifier — together the Host
Coordinate Pair, the record's guard — are the host's configuration and
survive a crash because an operator wrote them down. The identity is protocol
state, and it is minted by the boot that cannot resume one.

The lifecycle words are ruled the same way:

- A **controlled halt** is not a crash. The host stops the read loop, drains
  the handlers, forces the durable state to storage, and records the halt.
  Nothing was lost; nothing needs recovering.
- A **controlled start** is not a recovery. A process booting over a vouched
  durable state continues that state; no recovery protocol runs.
- **Resume** names nothing in UVR for a crashed identity. The resumption of a
  crashed identity is the unrepresentable case (`docs/uvr-protocols.md`, the
  reincarnation chapter §1): a
  crash is final for the protocol identity, and the process returns through
  crash-stop reincarnation, never through recovery. The constructor called
  `Replica::resume` is the ordinary controlled start of a halted process,
  Run → Halt → Run, vouched by the stopped quorum, not a resumption of a
  crashed identity and not a recovery.

The lifecycles, stated once:

```text
ordinary:  Run → Halt → Run → Halt → …
crashed:   Crash → Stop → Reincarnate → Run → Halt → …
```

`Run → Halt → Run` carries no protocol event at all: the cluster served a
quorum throughout, and the returning node re-synchronises in-cluster exactly
as though a network partition had healed. `Crash → … → Reincarnate` is the
reconfiguration path of `docs/uvr-protocols.md` (the reincarnation chapter).

### 2. The durable record, written in two rounds

The only durable protocol state is the record of the last clean stop: the
cluster number, the host identifier, the identity that stopped, and the era
and view it had reached. No other path writes it.

| state | written | vouches for |
|---|---|---|
| `STOPPING` | when the halt begins: the wire closed, the handlers drained | nothing yet, the durable write beneath is still in flight |
| `STOPPED` | when the durable state write has completed | the flushed state under it: everything beneath it |

A read of `STOPPING` mixed with `STOPPED` is a process that died completing
its flush: the `STOPPED` copies vouch for the flushed state beneath them,
clean. A read with no `STOPPED` quorum is a process that never reached its
drain
point: nothing is vouched, and the identity the record names, if it names
one, is crashed. Every mix classifies; no mix is ambiguous.

One flag is not enough. A marker written as several spaced copies can tear: a
process killed mid-write leaves some copies advanced and some not, and one
advanced copy is indistinguishable from a flag that was never set. Writing
each transition at its beginning and at its end makes the torn shape read
closed rather than open, because a quorum must reach `STOPPED` before any
clean interpretation is available, and a crash writes nothing at all.

### 3. The write schedules

The marker is four spaced, checksummed copies, read by a resilient read
returning 2-of-4, which allows for two failed writes (§6). The rounds
of forced writes are fixed by the path.

**Controlled halt, two rounds.** Halt the read loop and drain the handlers;
the first round writes `STOPPED` to the copies; the dual-ring WAL is then
forced to stable storage; the second round writes `STOPPED`. The deferred
application-state write follows, and the process exits. The shutdown monitor
watches the marker, not the process.

**Clean start, one round.** Read the copies. A `STOPPED` quorum vouches for
the flushed state beneath it, so the process resumes the identity, the era and the
view the record holds, and runs. It then writes the round that clears the
`STOPPED` markers, marking the record dirty: without that round a crash
after a clean resume would read clean and loop amnesiac.

**Dirty start, one round.** The read shows no `STOPPED` quorum: the previous
process never reached its drain point and the identity in the record, if any,
is crashed. The boot mints a fresh uuid, never derived from a counter
and never derived from the host identifier, and announces it (§5).
It writes the round that marks the record dirty, clearing the previous
identity's markers. Two dirty boots of one box
therefore mint two unrelated identities, and the announcement carries the
host identifier so that the leader can resolve which committed identity
on that box is being replaced (`docs/uvr-protocols.md`, the reincarnation
chapter §4).

### 4. The era rule

The genesis era is 1. Era 0 is not a protocol state, and there is no
in-cluster state synchronisation to a node at era 0: a node that cannot name
era 1 or later has nothing the cluster can synchronise against, and its only
route in is the reincarnation gossip. A clean start reads its era from the vouched
durable state and re-synchronises in-cluster from that era; a blank or dirty
start adopts the cluster's era through the gossip before its engine sees
traffic.

### 5. The identity law: fresh and never recycled

A node identity is **unique and never recycled**. That is the obligation
Paxos Made Simple puts on ballots, applied to incarnations. Michael et al.
require a fresh incarnation identifier, and they permit randomness or the
local processor clock to supply it. Here the identity is 128 bits the core
carries: equality and hashing only, with no arithmetic and no counter
anywhere in it. Nothing about a boot makes the draw less random, so nothing
about a boot has to be durable before the draw may be announced.

**Convention, not law: hosts mint identities as uuids, type 7 recommended.**
Type 7 is the time-ordered UUID: a millisecond time prefix and a random
tail. Its ordering is partial, not guaranteed — clock skew can place a
newly minted uuid mid-sequence — but nodes join minutes apart, so new
identities in general sort to the back and leadership stays put across
joins and leaves. An operational convenience for supportability, not a
correctness requirement. Because the ordering is only partial, the solver
sorts the keys and finds the view offset that yields the stable leader
rather than assuming the newest identity is last; that resolution is
required regardless of the mint, and it is the part that needs tests.

The only prohibition is reuse, and the prohibition is what rules the
construction: two boxes must not be able to mint the same name, and one
box must not be able to mint the same name twice. An identity derived from
anything the machine already knows, a counter carried forward or the
host identifier itself, gives up that property even with a time prefix. The
host identifier is therefore separate metadata, not a component of
identity. It names the box, it is what committed membership remembers about
that box between lives, and it is how a leader resolves which identity a
reincarnation is replacing.

A clean stop makes the one durable write the stop path requires — the
post-flush `Stopped` marker — and it is
required because the state beneath it is the state the identity resumes. Its
record carries the identity, the era and the view, and that is what makes a
clean start a continuation rather than a reincarnation. A host that also
writes application state in that window is making an application choice: the
demonstration flushes its own lock table alongside the record so that the
service comes back holding its leases, and the protocol neither demands that
flush nor forbids it.

A pure witness is a passive data sink outside the roster
(`docs/uvr-protocols.md`, the reincarnation-gossip chapter §3): it owes no identity,
marker or announcement. A weight-0 member is a learner, not an acceptor, and
follows the same nonreuse law. The seated observation may be `Normal` at
weight 0 because a weight-0 member is invisible to every majority, discharged
as `IdentityLaw.weight0_majority_irrelevant` (`formal/uvr-lean/`).

### 6. The construction the schedules assume

The schedules assume a marker store whose reads survive the failure modes of
real disks: torn sectors, misdirected writes, and silent rot are single-copy
events, so no single copy is ever trusted. The worked construction is
TigerBeetle's, whose techniques are named here, not restated
([github.com/tigerbeetle/tigerbeetle](https://github.com/tigerbeetle/tigerbeetle)):
four superblock copies in fixed zones, checksummed and hash-chained, with
quorum writes and quorum reads that repair the lagging copies; direct I/O
with explicit forcing at the points where the marker must vouch for data
beneath it; and a dual-ring WAL underneath. The flush literature is cited at
the termination chapter §4: a single `fsync`ed flag file is not
reliable enough (Pillai et al., OSDI 2014; Chidambaram et al., SOSP 2013),
which is why the marker is a quorum of copies and not a flag.

### 7. The crate contract: `uvr::lifecycle`

The crate owns the classification; the host owns the writes. `uvr::lifecycle`
ships the marker state machine, the resilient-read classification, the two boot
guards and a **typestate driver** whose types fix the write schedules of §3: a
transition called out of order has no type to be called on.

The host implements one trait, `LifecycleStore`, and nothing else:

- `read_copies`, the resilient read: the working set of copies as the store
  observed them (§2; the termination chapter §4).
- `commit`, the forced 4x write of the clean stop's record; the marker
  vouches for what the drain has already put beneath it (§3).
- `drain`, the host forces its WALs and grids; strictly between the two
  halt rounds (the termination chapter §1).

Downstream wraps its superblock quorum writes in the trait; a test host
writes plain marker files. The driver calls the three operations in the legal
order only: a controlled halt is `begin_stop` (round one), `drain`,
`finish_stop` (round two), and `finish_stop` is unreachable without the
intervening drain because the drain is what the `Stopped` marker vouches
for: the marker vouches for the flushed state under it.
Every boot leaves the stopped record untouched: a first boot, a clean boot and a dirty boot commit
nothing, and constructing a replica session commits nothing. A store that
cannot answer the resilient read refuses the boot, and no refusal yields a
resume.

The classification's verdict is carried in **proof tokens** that no host can
construct: a clean record mints `Vouched`, and a boot that read no clean
record mints the reincarnation token.
The replica constructors take the tokens: the same-identity resume requires
`Vouched` and is the only same-identity path; the reincarnation constructor
requires the reincarnation token together with the identity the boot minted.
A blank or dirty boot holds no `Vouched`, and no function exists from a
crashed classification to a same-identity replica: the amnesiac blank boot is
unrepresentable by construction, not refused by a runtime check.

### 8. The test harness obligation

The contract is exercised in tests through crash-stop alone. The harness
implements `LifecycleStore` with plain marker files in a temporary
directory, no superblock writes are required of a test host, and routes
every restart through the driver: `halt` drives the controlled halt;
`restart_with` is the clean classification, the driver's `Vouched` token
constructs the same-identity resume; `restart_as` is the crashed
classification, where the harness supplies a fresh uuid and the
driver's reincarnation token constructs the replacement. Both boot paths are
asserted to perform zero commits, so a startup write that reappears in a
store is a test failure rather than a detail to explain away.
What the harness must never do is restart a crashed node silently as a
clean one, error-on-crashed is the contract
(the termination chapter §3).

### Figures

- [Figure 1, the marker state machine](diagrams/uvr-boot-gate-states.svg):
  the record's two written states, the round that writes each, and the crash
  edges that write nothing.
- [Figure 2, the three boot classifications](diagrams/uvr-boot-gate-sequence.svg):
  clean start, controlled halt and start, and the dirty fast start, which
  mints a fresh identity and writes its dirty marker.

## UVR termination obligations: what every host owes an embedded replica

UVR is a sans-I/O library embedded through an FFI boundary into any host
runtime (a Lua runtime, a Zig process, a Rust service). The library owns the
protocol; the host owns the event loop, the wire, and the disk. Termination
is therefore a contract between the two: the library defines the obligations,
and every future host application, an unbounded set, must meet them to
embed UVR safely. The obligations are recorded here as the formal contract.
The same requirement is raised with the reference host runtime as
embedding contract, which is raised with the reference host runtime by
its tracker. Termination's dual, the classification of a start as
clean or crashed, and the write schedules each path owes, is the boot gate
(the boot-gate chapter).

### 1. The obligations, ranked

Two obligations rest on the host runtime at termination. They are not equal
in rank.

**Mandatory, the drain point closes the wire.** Once the host has said the
replica is stopped, no further inbound messages are picked up: no new reads,
no new accepts, no new task processing at or after the drain point. This is
the obligation that makes everything else possible, because it is the only
thing that makes the in-memory state final, the state in memory is the
state, so the in-flight state can be written to disk at the drain point and
will not be contradicted by later work arriving from the wire.

**Desirable, outbound is flushed.** Knowing that every outbound message has
been flushed is nice but not mandatory. Outbound writes either complete or
are abandoned safely: a message that was never sent is safe to abandon,
because a receiver cannot tell "never sent" from "lost on the wire". The host
must not let the desirable obligation delay the mandatory one.

The mandatory obligation is the termination dual of the restart rule in
`docs/uvr-protocols.md` (the reincarnation chapter): a clean stop is a
protocol-visible event, and what
makes it clean is that the wire is closed before the state is declared final.

### 2. The lifecycle

The lifecycle below is stated in marker-agnostic terms; the deployed marker
transition machine (the boot-gate chapter §2; the code twins:
`src/lifecycle-seam.rs`, `zig/vsr/superblock.zig`) implements it with
the ordered states `Stopping → Stopped`. Both are written by the
stop and by nothing else: a boot reads the record, so `stopping` and `stopped`
name the two rounds of the one durable write the stop path requires, and
`stopped` means the flushed state under it — the marker vouches for the
flushed state under it, the copy that vouches for the WAL under it.

```
startup:  marker := resuming or joining  (the boot reads, then writes its
                                          marker, clearing the clean record)
stop:     marker := stopping             (termination begins; wire closed)
drained:  WAL write, marker := stopped   (at the drain point)
```

The transitions flip the usual expectation in a useful direction: a copy that
has transitioned to `stopping` or `stopped` is by that fact not running, so a
marker in those states is evidence of a controlled ending.

The write ordering carries the safety argument. The durable state write (WAL
or the host's equivalent) completes **before** the `stopped` marker is
written, and the marker is written only at the drain point where no new task
processing can follow. A marker at `stopped` therefore vouches for
the flushed state beneath it. A shutdown that dies partway through the marker
writes leaves some copies advanced and some not, and the advanced ones are
still truthful, which is why partial marker writes read as clean, not as a
crash.

### 3. Startup classification

On start the marker is read before the loop starts, and the read precedes
every write.
The classification asks one question of the read: does a quorum of copies
hold a completed clean-stop record that this cluster number and this system
identifier both claim? A crash during the marker writes must never be
mistaken for a clean stop, so only a completed record answers yes.

- **Clean stop, no resurrection needed.** A `stopped` quorum is present, and
  its record names this cluster and this box. The state is final, and the
  process resumes the identity, era and view the record holds; the node
  continues normally without the reincarnation path.
- **Crashed, error on crashed.** No `stopped` quorum is present, whether the
  process was killed outright (no record at all) or died mid-shutdown (a
  `stopping` round with no completed write beneath it). The previous process
  cannot be shown to have reached the drain point. This is error-on-crashed:
  the reincarnation path runs, the boot mints a fresh uuid, and
  the runtime must not silently resume as a clean restart.
- **Refused.** The record names another cluster number or another system
  identifier. This is not a classification of a start at all, it is the
  wrong box or the wrong environment, and the boot refuses before it emits
  a message.

The classification applies to every start, the reincarnated one included. A
dirty boot writes only its dirty marker, so it claims no checkpoint: the identity it mints
has no state beneath it to vouch for, and a crash before the reincarnation
completes reads no clean record and mints again. The lifecycle makes same-identity re-entry
after volatile-state loss unrepresentable **by construction**, not by
argument.

### 4. The marker storage: expectation and example

The lifecycle requires one durable record, written in the stop's two
rounds; the boot path's one write is the marker round itself, the resuming
or joining marker. The
obligation is stated as an expectation, not a mechanism: whatever storage the
host has that is reliable enough to answer "did this process stop cleanly?"
after a crash is acceptable. Superblock writes are not prescribed, because there
may be other very reliable storage to flush; the marker is the host's concern
once the drain point has made the in-memory state final.

The worked example of how such a marker is made trustworthy is TigerBeetle's
superblock, which the vendored store already uses. Its construction:

- **Four copies** of the superblock in fixed, sector-aligned zones of the
  data file, each with a checksum and a hash-chained `sequence`/`parent`
  chain, so a torn, misdirected, or rotted sector is detectable rather than
  trusted.
- **Quorum writes and quorum reads**: a write completes when a quorum of
  copies is durable; a read takes the working quorum, resolves by highest
  identity within it, and repairs the lagging copies. A single lying sector
  cannot decide the read, and no single-sector atomicity is assumed.
- **Ordering over flushing**: writes are forced where the marker must vouch
  for data beneath it, and the marker write happens only after the data write
  completes.

This is the same trick as stable storage itself: Lampson and Sturgis (1979,
*Crash Recovery in a Distributed Data Storage System*, §5.1) build stable
storage from ordinary unreliable disk by writing two copies and reading "the
good, the complete, or the newest", the quorum-of-copies scheme is the
generalisation of that idea to four copies and checksums.

The expectation is also stated against the flush literature, because a marker
built on `fsync` trust alone is not reliable enough:

- "All File Systems Are Not Created Equal: On the Complexity of Crafting
  Crash Consistent Applications" (Pillai et al., OSDI 2014) shows file
  systems, drivers, and virtual machines that silently ignore or degrade
  flushes.
- "Optimistic Crash Consistency" (Chidambaram et al., SOSP 2013) documents
  how `fsync` conflates ordering with durability and how real systems
  (macOS's `F_FULLFSYNC`, per-filesystem quirks) fail to deliver what
  applications assume it delivers.

Hence the example: a multi-copy, checksummed marker, read by the resilient
read, written with
forced I/O is the construction whose guarantees survive those filesystem
behaviours; a single `fsync`ed flag file is not.
