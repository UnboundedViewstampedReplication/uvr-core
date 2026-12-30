# The vote-set builder honours the reconfiguration rules, and a real harness drives the reconfiguration grammar

The safety fix is the substance of this release. A configuration
operation's first-phase vote set never seats a member without a vote in
the configuration the operation reaches: such a member's answer could
never count, yet the crossing ballot waited for it, and a join stalled
for that reason. The builder now skips any candidate set holding one,
and a node the operation joins seats in neither set. The rule is
written into the durability model beside the pivot condition, with the
membership rule and the transition step that settle it cited.

Around the fix, the release adds the phase-two grammar harness: a
force-fed, in-memory harness that drives the real protocol through
reconfiguration scenarios with an exact-message guard, which counts
ordinary view-change messages and stays empty when a scenario is meant
to run non-stop. Under it, the scenarios now prove a nominated leader
failover with zero crash machinery, a cluster growing to four under
continuous traffic with a live joiner, and — the observation the fix
answers — that growth to five unit voters has no non-stop path at all:
the texts' answer is the documented shape, a node joins at weight zero
and a later operation raises it.

The harness's own gate is repaired alongside: its safety check now
steps over system-operation slots instead of tripping on them, with the
contract test extended. The leader query the C ABI will expose is
named: `uvr_leader` is specified in the solver C-ABI document and
recorded in the glossary, reducer-side, before this release's
implementation follows it.

The administration affordances arrive as their documentation: the
state-dump signal and the address-book reload signal, the
`uvr-dump-<node-name>.json` field table, and the ahead-of-time
growth workflow are stated in the architecture document beside the
reconfiguration rules, as the contract the following rungs settle
from.

The sans-I/O law is kept: zero default dependencies, `serde` the one
optional lane. Vocabulary, gates and fixes land with the release
without further itemisation.
