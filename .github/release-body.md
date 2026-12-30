# The formal proofs are strengthened and the crossing-ballot premise is stated identically across every expression

The formal proofs are the substance of this release. The Lean
development carries the own-log install invariant and its
certification, containment, the necessity of the fresh slot, planned
evidence, the view-jump and reincarnation ladders at five nodes, and
the weighted-general results, with the axiom audit covering more
theorems. The premise a crossing ballot presupposes is stated
identically across every expression of the argument: the paper's
formal mathematics, the Lean proofs, the TLA+ models, both overlap
kernels (the Java/JML kernel and the Verus kernel), and the Rust core.

Around the proofs, the work is one summary: the glossary rules the
shared vocabulary, every checked lane's proof inputs stand behind the
seal gate, the Lean build runs in its own lane while the push gate
keeps the rest, and the mutation suite carries the name the glossary
rules for it. The sans-I/O law is kept: zero default dependencies,
`serde` the one optional lane, and heavy IO is the host's to mount
behind the traits. Vocabulary sweeps, tooling, gates, renames and
fixes land with the release without further itemisation.

Two durable rulings frame the release. Wherever UVR does not state a
behaviour, VR as defined in the *Viewstamped Replication Revisited*
paper is the default behaviour: view change is the mandatory VR,
client request deduplication is the optional VR, and the VRR client
protocol stays compatible but is not carried for modern web services.
The address book is the operator-supplied, host-keyed set of addresses
by which a newly booted or reincarnating server finds the cluster and
the leader outside the cluster protocol: semi-static, kept current by
the operator, and never membership.

## The alpha law

This is a 0.x alpha release: every new version resets all state and may
break all API. No compatibility complexity is carried forward.

## The release flow verifies the version

A tag publishes only when the manifest the tag points at declares the
tag's version; a forgotten bump blocks the release instead of shipping a
lie. The release note itself is a reviewed file in the repository
(`.github/release-body.md`), carried by the tag that earns it.
