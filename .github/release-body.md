# The shipped host is the Python lin-kv application over the C ABI

The substance of this release is the host. The crate's algorithmic C ABI now
carries a complete shipped application: the Python `lin-kv` node calls the
Rust library through the C ABI, owns its transport, timers, persistence and
application policy, and runs the Maelstrom `lin-kv` workload end to end
under the harness's nemeses. The no-fault run and the kill/restart run both
take the Knossos verdict — strict serializability holds for both keys, the
workload records no failures, and a killed node returns from its persisted
state and resumes serving. What the cargo lanes could only suggest with a
scripted transport, the real workbench now demonstrates on the shipped
binary.

The release ships one family. The Rust family holds the native production
implementation and its Verus-proved sibling, siblings inside one family
rather than parallel expressions; the Python host sits above the C ABI, and
the superseded proof and language lanes are gone from the tree, the gates
and the documentation. Lean-to-C remains an unadvertised side feasibility
spike, outside the release.

Durable rulings carried in this period. The host obligations stay in the
host: the `lin-kv` host owns transport, time, persistence and application
policy, ordinary plan and publish refusals reach the host-visible channel
rather than stderr, and crash, violation and invariant diagnostics remain on
stderr. `uvr_leader` is a separate stateless call and host C ABI builds
expose a layout check the host runs before it binds. Reconfiguration
preserves the leader by convention and emits a standalone Nominate in its
own slot at every establishing boundary; an intentional leader change is a
separate standalone Nominate after reconfiguration completes, and Nominates
are never fused, summed or coalesced. The human role is the cluster
administrator, who states intent over an ordered membership list; the
internal nomination pair is not their interface.

Everything else in the period is maintenance: the Maelstrom build lanes
wired to the Python host, stale source and driver comments removed, the
generated documentation re-stamped over its manifest, and the documentation
rewritten to describe the shipped host without backend framing.
