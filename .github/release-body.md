# A view-change attempt that cannot complete re-arms into the successor view

The liveness fix is the substance of this release. A view change whose
designated primary is a seat no live node can answer — a retired identity's
seat among the shapes — collects evidence that is never counted: the
fencing members sit `Status::ViewChange` at rest indefinitely, and the
suspected-silence timeout never reached them, because it covered the
`Normal` and `Rejoining` states only. The §5 discipline — a node at rest
must time out and send — is now met in the state the fence leaves a
member in. A view-change attempt tracks its last progress (the tick of its
last fence vote, evidence report or selection); when `primary_timeout`
ticks pass without any of those volatile records changing, the attempt —
volatile state nowhere in the journal, and by design lawful to discard —
is dropped and the change re-enters at the successor view, whose rotation
names a seat a live process answers. The invariant and its mechanism are
written into the durability model beside the eventual-advance rule they
complete, and a failing-first core reproduction drives the dead seat to
the successor view and the install it enables.

The two cold-start choreographies carried the superseded doctrine as
their pin — that a fenced node "cannot fire again" and the arrival lands
at the succession view itself. Their doctrine moves with the fix: the
idle solo walk churns views by design (the S4 clock), one re-entry per
progress-free window, and the mutual fence completes at the walk's later
seat, whose rotation names the serving primary the value commits at.

The sans-I/O law is kept: zero default dependencies, `serde` the one
optional lane. Vocabulary, gates and fixes land with the release without
further itemisation.
