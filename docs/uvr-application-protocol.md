# UVR application protocol: the gateway, the session, and the opt-in contract of a host

The architecture decision B2 (`docs/architecture.md`) removes the
per-client table from the core: the core orders opaque operations and
nothing else, and duplicate policy, result caching, and reply delivery
belong to the host. What B2 leaves unnamed is the role within a host that
terminates alien application traffic. This document names that role, the
**gateway**, and states the contract an application protocol over UVR
writes with its host.

The contract has two tiers. The **floor** is the set of invariants no
host may break, whatever else it does. Every capability above the floor
is **opt-in**: a host decides what its use case requires, and only what
it has opted into binds it. The terms above the floor are triggering
terms, not unconditional duties: IF the use case needs a capability,
THEN the host MUST provide it, and must provide it without breaking the
floor. A host that opts into nothing above the floor is conforming. A
worked example, built against this document, is maintained in the
[lunet-locks](https://github.com/lua-lunet/lunet-locks) repository at
`docs/src/rfc-application-protocol.md`: an embedded advisory lock
service, tiny metadata, in memory, idempotent operations, the module and
its host living and dying together. It terminates alien traffic yet
holds no sessions and keeps no audit trail, and it is conforming,
because the capabilities its use case does not call for do not bind it.

## Terminology

The key words MUST, MUST NOT, REQUIRED, SHALL, SHOULD, SHOULD NOT,
RECOMMENDED, MAY and OPTIONAL are to be interpreted as described in
RFC 2119. A MUST at the floor binds every host. A MUST within a
capability binds a host that has opted into that capability.

**application**: the party on the far side of a network that is unknown
to UVR: a phone application, a browser, another machine. An application
is never referred to as a client. The service never holds an application
identity.

**gateway**: the role a node holds when it terminates alien application
traffic. A gateway accepts an application connection, forwards commands
to the replication protocol, and answers on the handle each command
arrived on. Every node is a gateway in turn; the role is not a process,
a binary, or a deployment unit.

**host**: the distributed system that runs an application protocol over
UVR. A host is one or more processes and is not a single thing.

**session**: the state a gateway holds for one application connection's
command stream, identified by a `session_id`.

**session_id**: the unsigned 64-bit identity of a session, unique across
the cluster for the lifetime of the cluster. A session's `session_id` IS
the log slot committed by the command that established it.

**counter**: the unsigned 64-bit per-session sequence number, owned by
the gateway, incremented once per command accepted on that session.

**uuid**: the 128-bit correlation identity of one command:
`pack_128(session_id, counter)`. The low 64 bits are the counter, the
high 64 bits the `session_id`.

**bearer**: the unforgeable token derived from a `session_id` that an
application presents to prove which session it holds. A `session_id`
never travels to an application in the clear.

**nexus**: a gateway's map from a command's `uuid` to the opaque handle
the command arrived on, together with the command in flight.

The session vocabulary (`session` through `nexus`) belongs to the session
capability and its dependants. A host that has not opted into that
capability has no sessions, no bearers, and no session-keyed nexus, and
the vocabulary names nothing in it.

## The floor: invariants no host may break

Whatever a host does, and whatever it opts into, it MUST NOT break the
protocol invariants. The floor is the host's duties to the replication
protocol itself, and it is stated where it lives: the durability and
termination obligations of a starting and a stopping replica
(`docs/uvr-io-obligations.md`), the quorum-intersection and leader
invariants (`docs/architecture.md`; `docs/uvr-protocols.md`, the
invariants of the NOMINATE chapter and the ingress-guard drop ratchet),
and addressing by committed identity: a member is addressed by its
committed identity and by nothing else, because the ingress guards
refuse by name anything an old identity sends. No capability above the
floor licenses a breach of it. A host that serves no applications at all
still owes the floor.

Two terms are floor-conditional rather than use-case choices: they bind
not by what the host wants but by what the host is doing. They are
stated here because every capability below assumes them.

- **Outcome honesty.** A host that reports outcomes MUST NOT report an
  outcome it did not learn. A timeout, a closed socket, or an I/O error
  is UNKNOWN: it is not evidence that the command did not happen, only
  that the outcome was not learned.
- **Handle lifetime.** A host that holds state keyed to a handle MUST
  NOT let an entry outlive the handle it names. Every exit path releases
  the entries and handles it owns: shutdown, a refused membership
  change, an error path, a dropped socket. An entry that outlives its
  handle is a reply written to a dead handle.

## The capabilities, and their triggering terms

Above the floor, each capability binds only the host whose use case
calls for it. The triggering term is the honest form of the term: the
capability never binds a host that does not meet its condition.

**The gateway role.** IF a host terminates alien application traffic,
THEN it holds the gateway role, and the role carries its terms. A
gateway MUST offer at most one outstanding command per session, or, if it
admits pipelining, MUST supply the ordering itself that the
one-outstanding rule would otherwise structurally provide: a command
written before its reply has been read risks being reordered past it. A
second, different command arriving where one is already outstanding MUST
be refused by name, never queued behind it; a re-send of the command
that is outstanding (the same `uuid`) attaches to the command already in
flight. A gateway's reply for one command is a courier for one committed
outcome: it MAY be lost, but MUST NOT be written twice from one entry.
The nexus is the unit that makes this structural: the result is written
from the entry taken at the moment of writing, and a crash between the
take and the write destroys the session, leaving nothing to write the
result from. A gateway MUST NOT retransmit a result; where a transport
delivers a duplicate request, the answer is the replay of the committed
outcome, never a second outcome.

**The session.** IF commands on one application's stream must be ordered
and attributable across connections and reconnects, THEN the gateway
holds them under a session. The session is established by a join command
whose committed slot IS the `session_id`; a gateway MUST assign
`uuid = pack_128(session_id, counter)` and MUST increment `counter`
exactly once per accepted command, so the `uuid` is unique by
construction and two nodes can never compute the same one. An
application that loses its connection presents its bearer; if the
gateway that held the session is gone, the application runs the join
again, and the old session is not resurrected. A host that opts into
sessions MUST also time out and drop inactive ones: a session is
reclaimed, never abandoned, and the sweeper is part of the capability.

**The bearer.** IF a `session_id` is exposed to an untrusted network,
THEN it MUST reach an application only as a bearer, a token an attacker
cannot invert to enumerate adjacent sessions. A `session_id` MUST NOT
travel to an application in the clear.

**Audit metadata under the session.** IF the use case requires
after-the-fact attribution, THEN the audit metadata an application
supplies (a client-info header or its equivalent) MUST be recorded into
the committed record that establishes the session, keyed by the same
`session_id` the bearer derives from, so the audit trail survives
exactly as long as the log does. The audit metadata MUST NOT be a
substitute for the bearer.

**Exactly-once application semantics.** IF the host's operations are
not idempotent, THEN the at-most-once result structure above is the
whole of the term: the entry is taken before the result is written, and
no result is retransmitted. IF the host's operations are idempotent
(compare-and-set against a replicated table), THEN deduplication by
operation identity with replay of the first execution's reply discharges
the same term more cheaply, and the session machinery is not owed.

**The balancer term.** IF the deployment fronts gateways with a
layer-4 load balancer, THEN the balancer MUST NOT be relied on for
session affinity. A balancer terminates nothing: it distributes
connections. A session's authority is the leader's, not the
connection's. If the balancer routes an application to a gateway that
does not hold its session, the application MUST establish a new one,
and the old session is gone with the gateway that held it.

**The datagram term.** IF the transport is a datagram transport, THEN a
gateway has no per-session socket and MUST re-establish the ordering
the session depends on: it allocates the counter per session and
forwards that session's commands to the leader as one unit. The nexus
then maps the `uuid` to whatever handle the gateway holds, and the
gateway role's terms apply unchanged.

## What the replication protocol owes the session

UVR commits each opaque operation exactly once and in one order. That is
the floor the core itself holds, and it is what makes the gateway's
reply a courier: the commit is the commit, and the reply may be lost but
never duplicated. The gateway supplies everything the core deliberately
does not: identity, ordering, deduplication, delivery: and the session
is one lawful unit to supply them in, not the only one. An idempotent
host with operation-identity deduplication supplies the same guarantees
without it.
