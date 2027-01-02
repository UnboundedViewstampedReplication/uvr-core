# UVR glossary of terms

The concepts the extraction and the design documentation produced, one
record per concept. Codes are stable: an `E` or `T` code never moves to a
different sense. `E` records come from the paper's sentence extraction
(`all_sentences_and_concepts.md`, paragraphs 000–118) and take that as their
source unless a record says otherwise; `T` records come from the design
documentation and the decision rulings and each names its own `- source:`.
Every record's `- first:` names its first appearance inside that source.
Aliases cross-reference their concept; fragments live in
`glossary_fragments.md` under their `F` codes. The file is append-only:
records are added with `uv run scripts/glossary.py add <import.md> --source
<doc>`, and nothing already written is ever rebuilt, rewritten or dropped.

This is the project's own minimal vocabulary, not a dictionary of the
field's usage. One record names one sense of one term; a term already
named is never re-entered under another sense, and near-synonyms are not
recorded because another work uses them. Duplicated terms make the
glossary worthless: every record must disambiguate, and anything that
merely repeats or surveys an existing record is not added.

## E01
- term: Non-stop reconfiguration
- first: Paragraph 000 / S1.
- class: reconfiguration.
- meaning: UVR manages a replicated log without pausing normal client operations for membership change. It is the service behaviour the planner and era construction provide, motivated by rolling host patching.
- alias: None recorded.
- deps: replicated log; membership reconfiguration.
- deps-e: E11
- also: F0026
- also: F0180

## E02
- term: Rolling host replacement
- first: Paragraph 000 / S2.
- class: pragmatics.
- meaning: Hosts can be patched and rebooted in rotation while client operations continue, giving the operational motivation for non-stop reconfiguration.
- alias: rolling replacement (Paragraph 026 / S2).
- deps: non-stop reconfiguration.
- deps-e: E01
- also: F0180

## E03
- term: Reincarnation-as-replacement
- first: Paragraph 000 / S4.
- class: recovery.
- meaning: A fresh logical identity replaces the crashed identity instead of recovering that identity. A crash changes voting identity only through new-identity admission followed by old-identity eviction.
- alias: CSR admission then eviction (Paragraph 005 / S10); admit new identity then evict old (Paragraph 010 / S5); non-stop reincarnation (Paragraph 112 / S2).
- deps: identity nonreuse; membership reconfiguration.
- deps-e: E68
- also: F0044
- also: F0048
- also: F0088
- also: F0117
- also: F0166
- also: F0173
- also: F0183
- also: F0226
- also: F0284
- also: F0311
- also: F0362
- also: F0378
- also: F0407
- also: F0476
- also: F0524
- also: F0532
- also: F0543
- also: F0547
- also-raw: Paragraph 057/Caption

## E04
- term: Reducer-checked plan
- first: Paragraph 000 / S5.
- class: safety; reconfiguration.
- meaning: A reconfiguration plan that preserves crash-consistent quorums and advances the view to retain the leader; the leader computes it as a crash-consistent reconfiguration retaining leadership. Search proposes candidates and the configuration reducer decides legality.
- alias: `certified schedule` (Paragraph 032 / S2, with the source instruction to relabel it as reducer-checked plan); `solution` (Paragraph 027 / S1, Paragraph 028 / S1 — "`solution` aliases `plan`"); reducer-checked legal batch (Paragraph 077 / S4, for the per-batch form).
- deps: weighted configuration; quorum families; view-based primary selection.
- deps-e: E71, E16
- also: F0051
- also: F0095
- also: F0149
- also: F0203
- also: F0363
- also: F0367
- also: F0547
- also-raw: Paragraph 057/Caption

## E05
- term: Adjacent-era quorum intersection
- first: Paragraph 000 / S5.
- class: safety.
- meaning: Old phase-two quorums of era `e` and new phase-one quorums of era `e+1` overlap, so a new history must meet the old accept evidence and prior chosen values are preserved under ballot order. Every consecutive boundary must satisfy its own local intersection condition.
- alias: Flexible Paxos quorum intersection read across reconfiguration (Paragraph 008 / S2, reason wording); old accept quorum overlaps new prepare quorum (Paragraph 008 / S4).
- deps: weighted configuration; quorum families; view-based primary selection.
- deps-e: E71, E16
- also: F0048
- also: F0068
- also: F0072
- also: F0085
- also: F0099
- also: F0160
- also: F0178
- also: F0185
- also: F0232
- also: F0247
- also: F0279
- also: F0281
- also: F0285
- also: F0363
- also: F0476
- also: F0546

## E07
- term: Ordinary phase-two execution
- first: Paragraph 000 / S6.
- class: correctness.
- meaning: Every replica applies reconfiguration through normal VR phase two, so membership operations use the existing replicated-log accept path. Transport packing does not replace the ordinary phase-two rules.
- alias: normal VR phase two (P000 S6 claim wording); standard VRR phase two (Paragraph 020 / S1).
- deps: replicated log; committed operation.
- deps-e: E11
- also: F0052
- also: F0089
- also: F0156
- also: F0196
- also: F0337
- also: F0358
- also: F0471

## E08
- term: Leader casting vote
- first: Paragraph 000 / S7.
- class: liveness; safety.
- meaning: The stable leader uses casting votes to preserve quorums without a pipeline stall: the leader is the sole common member of the selected old and new quorums, so either voting choice commits the same value. Leader casting votes move through crash-consistent configuration eras.
- alias: casting vote (Paragraph 048 / S3, Paragraph 064 / S1 co-namings).
- deps: adjacent-era quorum intersection; deferred self-promise.
- deps-e: E05, E36
- also: F0048
- also: F0064
- also: F0077
- also: F0160
- also: F0270
- also: F0303
- also: F0309
- also: F0313
- also: F0314
- also: F0546

## E09
- term: Host identity lifecycle
- first: Paragraph 000 / S10.
- class: recovery; assumption.
- meaning: Startup and clean-shutdown markers distinguish dirty crash from clean stop and initiate reincarnation; the host generates and keeps custody of fresh, nonreused identities. The formal model treats correct classification and identity nonreuse as trusted host obligations.
- alias: trusted host identity lifecycle (Paragraph 038 / S6, Paragraph 047 / S4, Paragraph 102 / S1); host identity obligations (Paragraph 019 / S3); fresh identity custody (Paragraph 034 / S3).
- deps: durable host marker; identity nonreuse.
- deps-e: E68
- also: F0150
- also: F0268
- also: F0479
- also: F0538
- also-raw: Paragraph 038/S6

## E10
- term: Layered solver evidence
- first: Paragraph 000 / S11.
- class: correctness; scope.
- meaning: The artefacts — a Rust implementation and solver, Lean safety specification and Maelstrom harness — form the layered evidence supporting the solver discussion. Each layer exposes its properties and checks in public artefacts.
- alias: layered formal evidence (Paragraph 013 / S5); layered verification (Paragraph 013 / S6); layered public evidence (Paragraph 093 / S4, Paragraph 116 / S1); layered code-level and mathematical verification (Paragraph 081 / S1).
- deps: reducer; planner; formal safety statement.
- deps-e: E43
- also: F0114
- also: F0380
- also: F0457
- also: F0552

## E11
- term: Replicated log
- first: Paragraph 001 / S2.
- class: correctness.
- meaning: An RSM agrees on one linear sequence of operations; reconfiguration operations occupy ordered slots in this same log.
- alias: None recorded.
- deps: none.
- also: F0006
- also: F0194
- also: F0337
- also: F0423
- also: F0453

## E12
- term: Deterministic log application
- first: Paragraph 001 / S3.
- class: correctness.
- meaning: Applying the same log in the same order gives every non-faulty node the same state; every replica must compute the same membership from the same committed operations.
- alias: ordered log application (Paragraph 022 / S6); deterministic applied prefix (Paragraph 022 / S8).
- deps: replicated log; deterministic configuration transition.
- deps-e: E11
- also: F0056
- also: F0434
- also: F0494
- also-raw: Paragraph 022/S6

## E13
- term: Stop-the-world reconfiguration
- first: Paragraph 003 / S1.
- class: reconfiguration; pragmatics.
- meaning: Membership change often pauses client operations to synchronise state; this interruption is what era-based reconfiguration avoids, and it makes capacity restoration difficult under peak load.
- alias: stop-the-world epoch change (Paragraph 004 / S7); stop-the-world VR reconfiguration (Paragraph 005 / S12).
- deps: membership change; state synchronisation.
- also: F0033
- also: F0039

## E14
- term: Diskless recovery
- first: Paragraph 003 / S2.
- class: reconfiguration; recovery.
- meaning: UVR combines non-stop reconfiguration with diskless recovery, moving durability off the critical path. The agreement path never touches disk; host lifecycle I/O is kept off it.
- alias: diskless running (Paragraph 004 / S2 claim wording); diskless agreement-path motivation (Paragraph 094 margin, co-named with storage-failure motivation — see E109).
- deps: adjacent-era quorum intersection; ordinary phase-two execution; host identity lifecycle.
- deps-e: E05, E07, E09
- also: F0531
- also-raw: Paragraph 094/S1

## E15
- term: Ordered membership
- first: Paragraph 004 / S3.
- class: correctness.
- meaning: Leader selection uses nodes sorted into an array, for example by IP address; primary selection and nomination need a stable configuration order. Replicas in a configuration have a sequence order.
- alias: sequential replica numbers (Paragraph 015 / S5); ordered membership example, ascending IP address (Paragraph 015 / S6).
- deps: finite configuration.
- also: F0123
- also: F0145
- also: F0287
- also: F0383

## E16
- term: Deterministic primary selection
- first: Paragraph 004 / S4.
- class: correctness.
- meaning: The view modulo the cluster size selects the leader; the later UVR definition uses view modulo the number of positive-weight members, indexing the leader in configuration order. Nomination must preserve or recompute the leader selected by this arithmetic.
- alias: view-based primary selection (dependency wording, Paragraph 000 / S5); primary selection (dependency wording throughout).
- deps: ordered membership; view.
- deps-e: E15, E80
- also: F0145
- also: F0383

## E17
- term: Era-based non-stop reconfiguration
- first: Paragraph 004 / S8.
- class: reconfiguration.
- meaning: UVR removes client suspension by substituting the UPaxos era for the VR epoch; era-indexed configurations permit adjacent quorum overlap without a client-processing pause.
- alias: None recorded.
- deps: configuration era; adjacent-era quorum intersection.
- deps-e: E72, E05
- also: F0048
- also: F0085

## E18
- term: Non-stop replacement motivation
- first: Paragraph 005 / S5.
- class: pragmatics; reconfiguration.
- meaning: Stop-the-world reconfiguration makes capacity restoration difficult under peak load, and is too costly for demanding workloads; replacement must not suspend client work.
- alias: None recorded.
- deps: stop-the-world reconfiguration.
- deps-e: E13
- also: F0046

## E19
- term: Fresh identity
- first: Paragraph 005 / S11.
- class: recovery; assumption.
- meaning: A random number or local clock can supply the fresh incarnation identifier, giving identity nonreuse without recovering the old identity. Two hosts must not generate the same identity and one host must not repeat an identity.
- alias: fresh incarnation identifier (Paragraph 034 / S3); fresh identity generation (Paragraph 035 / S6); identity uniqueness and nonreuse (Paragraph 035 / S7).
- deps: host identity custody.
- also: F0088
- also: F0172
- also: F0206
- also: F0212

## E20
- term: Zero-weight replacement admission
- first: Paragraph 006 / S2.
- class: recovery; correctness.
- meaning: A crashed host resumes under a fresh identity without voting membership; the replacement joins at zero weight, observes the log and gains voting mass only through committed INCREMENT.
- alias: zero-weight join (Paragraph 024 / S4; Paragraph 033 / Row JOIN).
- deps: identity nonreuse; weighted configuration.
- deps-e: E68, E71
- also: F0044
- also: F0166
- also: F0183
- also: F0284
- also-raw: Paragraph 033/Row
- also-raw: Paragraph 057/Era-1
- also-raw: Paragraph 062/Join

## E21
- term: State acquisition before voting
- first: Paragraph 006 / S3.
- class: recovery; correctness.
- meaning: The fresh identity immediately receives replicated state from the leader as a standby and learns the replicated prefix before it can influence consensus.
- alias: standby state transfer (Paragraph 006 / S3; Paragraph 024 / S6); leader-push state synchronisation (Paragraph 024 / S6); standby state acquisition (Paragraph 054 / S4); ordinary-path state acquisition (Paragraph 089 / S13).
- deps: zero-weight join; replicated log.
- deps-e: E20, E11
- also: F0168
- also: F0173
- also: F0226
- also: F0290
- also: F0310
- also: F0435
- also: F0487
- also: F0532

## E22
- term: Adjacent-era plan
- first: Paragraph 006 / S5.
- class: correctness; reconfiguration.
- meaning: The plan is a sequence of ordinary phase-two operations run beside client operations; a multi-operation plan establishes a sequence of configurations rather than one unchecked replacement.
- alias: adjacent-era path (Paragraph 007 / S4).
- deps: replicated log; configuration reducer; adjacent-era quorum intersection.
- deps-e: E11, E53, E05
- also: F0067
- also: F0092

## E23
- term: Reconfiguration operation alphabet
- first: Paragraph 006 / S6.
- class: reconfiguration.
- meaning: Operations change voting weights, join or evict members and advance the view; these primitive edits are the shapes from which the planner forms a plan.
- alias: planner operation alphabet (Paragraph 077 / S2).
- deps: weighted configuration; view-based primary selection.
- deps-e: E71, E16
- also: F0096
- also: F0202
- also: F0361

## E24
- term: Fuse envelope
- first: Paragraph 006 / S7.
- class: optimization.
- meaning: A full replacement plan can be packed into phase-two operations and replicated in one round trip, transporting consecutive operations as one bounded replication unit. Fuse is not another accept protocol: it changes only phase-two transport.
- alias: Fuse (Paragraph 067 / S3); fuse device (Paragraph 012 / S1); Fuse as wire encoding (Paragraph 012 / S4, Paragraph 076 / S2).
- deps: reducer-checked plan; consecutive slots; per-slot fold.
- deps-e: E04, E171, E52
- also: F0062
- also: F0087
- also: F0100
- also: F0153
- also: F0191
- also: F0327
- also: F0337
- also: F0358
- also: F0396
- also: F0547

## E25
- term: One-round reconfiguration budget
- first: Paragraph 006 / S7.
- class: optimization.
- meaning: A full replacement plan is replicated in one round trip: one request/response round collects fused acknowledgements, after which the leader broadcasts commit. The join announcement is not counted in the leader-to-replica round.
- alias: one consensus round trip from leader to surviving replicas (Paragraph 084 / S3).
- deps: reducer-checked plan; consecutive slots; per-slot fold.
- deps-e: E04, E171, E52
- also: F0087
- also: F0153
- also: F0191
- also: F0397
- also: F0402

## E26
- term: Bounded Fuse envelope
- first: Paragraph 006 / S8.
- class: optimization.
- meaning: The fused reconfiguration message is small enough for one unfragmented network frame; multi-slot reconfiguration operations fit one unfragmented datagram per replica. It depends on a plan size bound.
- alias: one unfragmented frame (Paragraph 006 / S8 heading); one datagram per replica (Paragraph 012 / S3).
- deps: plan size bound; Fuse envelope.
- deps-e: E24
- also: F0102

## E27
- term: Replicated configuration transition
- first: Paragraph 006 / S9.
- class: correctness; optimization.
- meaning: Operations are applied to an in-memory membership copy at every replica; each replica computes membership locally from the committed operation. The source notes the later canonical wording is fresh immutable configuration and atomic publication.
- alias: in-memory membership (Paragraph 006 / S9 heading); in-memory configuration transition (dependency wording, Paragraph 006 / S10).
- deps: deterministic log application; configuration reducer.
- deps-e: E12, E53
- also: F0057
- also: F0167

## E28
- term: Reconfiguration latency
- first: Paragraph 006 / S10.
- class: optimization.
- meaning: Dynamic cluster reconfiguration has low latency as a consequence of in-memory fused execution.
- alias: None recorded.
- deps: Fuse envelope; in-memory configuration transition.
- deps-e: E24

## E29
- term: Formal quorum basis
- first: Paragraph 006 / S11.
- class: correctness; historical explanation.
- meaning: The operational simplification requires a sophisticated mathematical formalism; the proof dependency sits behind the construction.
- alias: None recorded.
- deps: quorum families; era history.
- deps-e: E91
- also: F0154

## E30
- term: UPaxos proof basis
- first: Paragraph 006 / S12.
- class: historical explanation; correctness; liveness.
- meaning: Turner supplies the UPaxos proofs used by UVR: the external agreement, quorum and leader-overlap theory.
- alias: UPaxos quorum basis (Paragraph 039 / S2); UPaxos basis (Paragraph 067 / S3).
- deps: UPaxos eras; quorum intersection.
- also: F0064
- also: F0231
- also: F0327
- also: F0546

## E31
- term: Era–view ballot
- first: Paragraph 006 / S14.
- class: correctness.
- meaning: UVR constructs its ballot as the pair `(era, view)`, ordered by era first then view; era identifies the configuration while view identifies leadership within it. The pair separates configuration order from leadership terms while retaining one ordered ballot.
- alias: era/view ballot (Paragraph 009 / S1); era–view ballot order (Paragraph 044 / S2); `(era, view)` pair (Paragraph 009 / S1); VR `(epoch, view)` comparison (Paragraph 009 / S2, historical).
- deps: configuration era; view.
- deps-e: E72, E80
- also: F0075
- also: F0083
- also: F0144
- also: F0257
- also: F0269
- also: F0345
- also: F0382
- also-raw: Paragraph 021/S2

## E32
- term: Per-slot ballot
- first: Paragraph 006 / S15.
- class: correctness; optimization.
- meaning: UVR telescopes ballots through a fused slab: each packed operation is checked against the state and ballot produced by its predecessors, and packed slots do not all receive one shared ballot. Era still follows the log slot by slot.
- alias: None recorded.
- deps: era–view ballot; per-slot fold; loop invariant.
- deps-e: E31, E52, E166
- also: F0244
- also: F0339

## E33
- term: Repetitive construct
- first: Paragraph 006 / S15.
- class: correctness; optimization.
- meaning: UVR telescopes ballots through a fused slab using Dijkstra's repetitive construct; the packed operations are handled by finite induction expressed in Hoare and Dijkstra's entry/guard/body/exit form.
- alias: Hoare's Rule of Iteration (Paragraph 068 / S2); repetitive construct instantiation (Paragraph 071 / Lead-in S1); head/body/tail evidence composition (Paragraph 073 / S1).
- deps: era–view ballot; per-slot fold; loop invariant.
- deps-e: E31, E52, E166
- also: F0106
- also: F0329
- also: F0347
- also: F0380
- also: F0549
- also-raw: Paragraph 071/Lead-in

## E34
- term: Phase-one and phase-two evidence
- first: Paragraph 007 / S2.
- class: historical explanation; correctness.
- meaning: Paxos has phase-one Prepare and phase-two Accept; the two quorum families used by the era equations are distinguished by phase. Turner associates phase-one quorums with a ballot's era and phase-two quorums with an instance's era.
- alias: Paxos phases (Paragraph 007 / S2 heading); phase-one/two evidence (dependency wording); phase evidence (dependency wording, Paragraph 045 / S3).
- deps: none.
- also: F0066
- also: F0262
- also: F0427

## E35
- term: Era-indexed quorum families
- first: Paragraph 007 / S3.
- class: correctness.
- meaning: `QI_e` and `QII_e` name era `e`'s phase-one and phase-two quorum families, identifying which configuration authorises each phase's evidence. `q∈QI_e` selects one quorum from the family. Both phase families use strict weighted majorities in the concrete schedules.
- alias: era-indexed quorum family (Paragraph 039 / S1); quorum family (Paragraph 042 / S1); quorum families (dependency wording).
- deps: configuration era; phase-one/two evidence.
- deps-e: E72
- also: F0091
- also: F0178
- also: F0230
- also: F0246
- also: F0413

## E36
- term: Deferred self-promise
- first: Paragraph 008 / S1.
- class: liveness; correctness.
- meaning: UPaxos lets one leader commit normal client values under old and new ballots by withholding its own promise, so old-ballot work continues while the next ballot's other promises are collected. Promises from nonleader members do not disable an acceptor in the old quorum.
- alias: None recorded.
- deps: era–view ballot; quorum evidence.
- deps-e: E31
- also: F0160
- also: F0271
- also: F0309
- also: F0546

## E37
- term: Cross-era value preservation
- first: Paragraph 008 / S3.
- class: safety.
- meaning: A new leader preserves a value chosen by the old leader; this is the intuitive consequence of quorum intersection across the era boundary.
- alias: None recorded.
- deps: adjacent-era quorum intersection; conditional agreement history.
- deps-e: E05
- also: F0074
- also: F0278

## E38
- term: Leader overlap voting
- first: Paragraph 008 / S6.
- class: liveness.
- meaning: During overlap, the leader obtains votes under both ballots — the non-stop transition collects evidence without first suspending old-ballot work.
- alias: votes under old and new ballots (Paragraph 008 / S6 heading).
- deps: deferred self-promise; adjacent-era quorum intersection.
- deps-e: E36, E05

## E39
- term: Non-stop overlap transition
- first: Paragraph 008 / S8.
- class: liveness.
- meaning: Old-era decisions continue until the new ballot is ready; continued service is separated from the safety equation. The transition requires neither a pipeline bound nor a prediction of phase-one latency.
- alias: None recorded.
- deps: deferred self-promise.
- deps-e: E36
- also: F0081
- also: F0315

## E40
- term: Deferred self-promise completion
- first: Paragraph 008 / S9.
- class: liveness; correctness.
- meaning: After the other promises arrive, the leader promises the new ballot locally, completing phase one without another network exchange for the leader's own response.
- alias: leader makes its own promise (Paragraph 049 / S1 heading).
- deps: leader casting vote.
- deps-e: E08
- also: F0080
- also: F0274

## E41
- term: Non-stop era transition
- first: Paragraph 008 / S10.
- class: liveness; reconfiguration.
- meaning: The leader resumes normal operation under the new ballot, marking the end of the overlap period.
- alias: None recorded.
- deps: deferred self-promise completion.
- deps-e: E40

## E42
- term: Unbounded non-stop transition
- first: Paragraph 008 / S11.
- class: liveness; scope.
- meaning: The transition requires no pipeline bound and no prediction of phase-one latency: it states what the construction does not assume for continued service.
- alias: None recorded.
- deps: non-stop overlap transition.
- deps-e: E39

## E43
- term: Planner
- first: Paragraph 010 / S1.
- class: reconfiguration; optimization.
- meaning: UVR's runtime solver optimises cluster reconfiguration into one round trip; from a committed configuration and target it emits joins, leaves, unit weight changes and exact scaling. The solver first joins the fresh identity; the schedule is constructed rather than hand-configured.
- alias: runtime solver (Paragraph 010 / S1); bounded planner (Paragraph 011 / S2, Paragraph 077 / S1); solver (Paragraph 112 / S9).
- deps: reducer-checked plan; consecutive slots; quorum acknowledgements.
- deps-e: E04, E171
- also: F0096
- also: F0149
- also: F0166
- also: F0326
- also: F0360
- also: F0375
- also: F0410
- also: F0539
- also: F0547
- also-raw: Paragraph 057/S8

## E44
- term: Multi-era replacement plan
- first: Paragraph 010 / S6.
- class: correctness; reconfiguration.
- meaning: Replacement requires several configuration changes through successive eras, which is why the planner emits a legal sequence instead of an unchecked one-step identity swap.
- alias: sequences of committed era transitions (Paragraph 067 / S1 wording).
- deps: adjacent-era quorum intersection; unit-mass change; exact scaling.
- deps-e: E05, E142, E101
- also: F0325
- also: F0312

## E45
- term: Complete candidate reduction
- first: Paragraph 011 / S3.
- class: correctness; safety.
- meaning: Before proposal, the reducer evaluates the whole sequence against an immutable committed snapshot; only a fully completing plan is emitted. The planner must not emit a sequence whose application fails or mutates the committed starting value.
- alias: complete reduction of an immutable snapshot (Paragraph 011 / S3 heading); planner fully reduces every candidate (Paragraph 079 / S1 heading).
- deps: configuration reducer; committed configuration; operation sequence.
- deps-e: E53
- also: F0367
- also: F0376

## E46
- term: Immutable configuration
- first: Paragraph 011 / S3.
- class: correctness; safety.
- meaning: Reduction works against an immutable committed snapshot and constructs a fresh candidate configuration rather than mutating the current one, so an incomplete or illegal attempt cannot corrupt the published value.
- alias: immutable committed configuration (Paragraph 031 / S1); immutable committed snapshot (Paragraph 079 / S7); fresh immutable configuration (Paragraph 024 / S5, Paragraph 041 / S2 wording notes); immutable starting value (Paragraph 011 / S3 wording).
- deps: configuration reducer; committed configuration; operation sequence.
- deps-e: E53
- also: F0111
- also: F0197
- also: F0240
- also: F0264
- also: F0344
- also: F0369

## E47
- term: Atomic publication
- first: Paragraph 011 / S4.
- class: safety; correctness.
- meaning: Complete reduction yields a new configuration, while refusal leaves the published configuration unchanged: no illegal prefix can become the published membership. The node atomically publishes the new immutable configuration reference only after every guard and reduction succeeds.
- alias: atomic immutable publication (Paragraph 079 / S4); atomic membership/nomination publication (Paragraph 082 / S7).
- deps: complete candidate reduction; immutable configuration.
- deps-e: E45, E46
- also: F0370
- also: F0388

## E48
- term: Last good configuration
- first: Paragraph 011 / S4.
- class: safety; correctness.
- meaning: Refusal preserves the last published configuration: a rejected or non-adjacent plan cannot alter published membership partially, and a successor computes from the last configuration whose transition completed.
- alias: last configuration whose transition completed (Paragraph 079 / S8 wording).
- deps: complete candidate reduction; immutable configuration.
- deps-e: E45, E46
- also: F0200
- also: F0371

## E49
- term: Legal intermediate era
- first: Paragraph 011 / S5.
- class: safety; correctness; reconfiguration.
- meaning: Every intermediate era is legal: each step preserves the quorum obligations, so no committed prefix of the replacement creates an unsafe membership.
- alias: safe intermediate configuration (Paragraph 054 / S2).
- deps: unit-mass change; exact scaling; quorum families; primary selection.
- deps-e: E142, E101
- also: F0285
- also: F0492

## E50
- term: Atomic acceptance
- first: Paragraph 012 / S2.
- class: correctness.
- meaning: Invariants across changed eras are atomically accepted over contiguous slots: the whole envelope is handled without exposing a partially accepted prefix at an acceptor. Acceptance is distinct from commitment.
- alias: atomic envelope acceptance (Paragraph 012 / S8); atomic acceptance over contiguous slots (Paragraph 012 / S8 heading).
- deps: fixed response set; quorum evidence; finite slot range.
- also: F0107
- also: F0350

## E51
- term: Concrete Fuse evidence
- first: Paragraph 012 / S2.
- class: correctness.
- meaning: Lean presents `AtomicAcceptance` and proves `three_fused_chosen` and `five_fused_chosen` — the formal definitions and concrete schedule results supporting the Fuse discussion.
- alias: None recorded.
- deps: fixed response set; quorum evidence; finite slot range.
- also: F0451

## E52
- term: Per-slot fold
- first: Paragraph 012 / S5.
- class: correctness; safety.
- meaning: Each acceptor applies the operations in order through ordinary guards and the configuration fold: every operation is evaluated against the state produced by its predecessors. The solver folds the schedule before transmission and the acceptor repeats the fold to reach the same tail ballot.
- alias: stateful per-slot fold (Paragraph 071 / Body S); executable per-slot fold (Paragraph 074 / S5); shared planner/acceptor calculation (Paragraph 070 / S3).
- deps: consecutive slots; operation legality; immutable configuration.
- deps-e: E171, E46
- also: F0244
- also: F0292
- also: F0333
- also: F0340
- also: F0353
- also: F0423
- also: F0430
- also: F0547
- also-raw: Paragraph 071/Body

## E53
- term: Configuration reducer
- first: Paragraph 012 / S5.
- class: correctness; safety.
- meaning: The sans-I/O core uses immutable configurations, total transition functions, exhaustive input handling and named refusals: every input either produces a legal fresh state or a refusal without an implicit membership change. Committed application and proposal preflight use the same deterministic rules.
- alias: configuration fold (Paragraph 012 / S5); deterministic configuration transition (dependency wording, Paragraph 001 / S3, Paragraph 024 / S5); deterministic configuration reduction (Paragraph 041 / S2, Paragraph 060 / S4, Paragraph 066 / S5); deterministic weighted-configuration reconstruction (Paragraph 089 / S8).
- deps: consecutive slots; operation legality; immutable configuration (Paragraph 012 / S5); at Paragraph 013 / S2: weighted configuration; operation alphabet.
- deps-e: E171
- also: F0111
- also: F0167
- also: F0198
- also: F0240
- also: F0296
- also: F0307
- also: F0324
- also: F0367
- also: F0376
- also: F0386
- also: F0443
- also: F0539
- also-raw: Paragraph 033/Caption
- also-raw: Paragraph 071/Invariant

## E54
- term: Head guard
- first: Paragraph 012 / S6.
- class: correctness; safety.
- meaning: The head admits or rejects the envelope, establishing the loop-entry assertion: stale or invalid entry conditions must be rejected before any packed operation is applied.
- alias: Fuse head guard (Paragraph 072 / S1).
- deps: per-slot fold; era–view ballot; promise order.
- deps-e: E52, E31
- also: F0342
- also: F0347

## E55
- term: Per-slot invariant preservation
- first: Paragraph 012 / S6.
- class: correctness; safety.
- meaning: Each slot preserves invariants; the substantive proof obligation is to preserve the invariant at each accept step — the body obligation for the Fuse fold.
- alias: None recorded.
- deps: per-slot fold; era–view ballot; promise order.
- deps-e: E52, E31
- also: F0326
- also: F0333
- also: F0353
- also: F0487

## E56
- term: Tail promise
- first: Paragraph 012 / S6.
- class: correctness; safety.
- meaning: Tail acceptance establishes the tail promise: on exit, `state.promise` is assigned the tail ballot, recording the highest packed ballot as the acceptor's new lower-bound fence.
- alias: Fuse tail promise (Paragraph 072 / S4).
- deps: per-slot fold; era–view ballot; promise order.
- deps-e: E52, E31
- also: F0345
- also: F0347
- also: F0430

## E57
- term: Join announcement
- first: Paragraph 012 / S9.
- class: recovery; optimization; scope.
- meaning: The joining node announces itself to trigger admission; this host-to-leader request is not a survivor consensus round and sits outside the voting protocol. The announcement carries the fresh logical identity and host identifier.
- alias: startup announcement (Paragraph 087 / S2, Paragraph 108 / S3); announce on startup (Paragraph 084 / S1 wording).
- deps: fresh identity; surviving contact; leader.
- deps-e: E19
- also: F0165
- also: F0227
- also: F0400
- also: F0405
- also: F0411
- also: F0416
- also: F0483
- also: F0514
- also: F0519

## E58
- term: Join contact configuration
- first: Paragraph 012 / S10.
- class: recovery; assumption; pragmatics.
- meaning: A crashed replica needs static or lazily flushed stale membership information to contact a current member and locate the leader; a stateless outsider must reach a current member before requesting admission.
- alias: static or stale contact information (Paragraph 012 / S10 heading); static contact configuration (dependency wording); surviving contact configuration (dependency wording, Paragraph 087 / S1).
- deps: join announcement; host configuration.
- deps-e: E57
- also: F0410
- also: F0418

## E59
- term: Executable solver evidence
- first: Paragraph 013 / S1.
- class: scope; correctness.
- meaning: The implementation belongs to the presented contribution: the executable paths (Rust solver/reducer) are primary evidence and are checked in the evidence section.
- alias: implementation is the primary artefact (Paragraph 090 / S1 heading); Rust implementation and solver (Paragraph 000 / S11 claim wording).
- deps: planner; configuration reducer.
- deps-e: E43, E53
- also: F0442
- also: F0539

## E60
- term: Named refusal
- first: Paragraph 013 / S2.
- class: correctness; safety.
- meaning: Exhaustive input handling and named refusals: every input class has explicit behaviour, and configuration operations carry explicit refusal values, so an illegal input never implicitly changes membership.
- alias: exhaustive input handling (Paragraph 013 / S2 co-statement); explicit refusal values (Paragraph 090 / S2 wording).
- deps: weighted configuration; operation alphabet.
- deps-e: E71
- also: F0371
- also: F0443

## E61
- term: Shared proposal/commit reducer
- first: Paragraph 013 / S3.
- class: correctness.
- meaning: Proposed and committed transitions use the same functions: the leader's preflight and the replica's committed application compute the same membership rules, so validation and execution cannot drift into different semantics.
- alias: shared validation/execution reducer (Paragraph 079 / S2, Paragraph 080 / S5); same functions validate and execute (Paragraph 013 / S3 heading); same reducer on receipt and committed application (Paragraph 079 / S2 heading).
- deps: configuration reducer; committed operation.
- deps-e: E53
- also: F0199
- also: F0368
- also: F0379
- also: F0443

## E62
- term: Executable reducer and integrated fault evidence
- first: Paragraph 013 / S4.
- class: correctness.
- meaning: Exhaustive transition matrices and generated reconfiguration streams exercise public reducer and planner paths, while Maelstrom exercises the integrated node under faults.
- alias: integrated fault-injection evidence (Paragraph 093 / S1, the Maelstrom layer).
- deps: public reducer paths; replicated node.
- also: F0444
- also: F0447
- also: F0454

## E63
- term: Host/logical identity separation
- first: Paragraph 013 / S8.
- class: recovery; correctness.
- meaning: A failed host restarts with a fresh logical identity that replaces the old identity, so fixed hosts do not imply fixed protocol membership: the planner changes logical membership, not the physical host count. A logical identity is distinct from its physical replica or host.
- alias: fixed host count is not fixed membership (Paragraph 110 / S4); the administrator sees the machine, the protocol sees member replacement (Paragraph 110 / S3 wording).
- deps: fresh identity; host-to-identity association; committed membership.
- deps-e: E19, E90
- also: F0132
- also: F0165
- also: F0208
- also: F0228
- also: F0487
- also: F0523
- also: F0544

## E64
- term: Crash-stop process model
- first: Paragraph 015 / S1.
- class: assumption.
- meaning: Processes are non-Byzantine and crash-stop, bounding the failures that identity replacement and quorum reasoning address.
- alias: None recorded.
- deps: none.
- also: F0125
- also: F0541

## E65
- term: Asynchronous network
- first: Paragraph 015 / S2.
- class: assumption.
- meaning: The network is asynchronous, so safety cannot depend on message timing.
- alias: None recorded.
- deps: none.
- also: F0121
- also: F0359

## E66
- term: Unreliable message delivery
- first: Paragraph 015 / S3.
- class: assumption; liveness.
- meaning: Messages may be lost, delayed, duplicated or reordered; retransmission is needed without acknowledgement, so an illegal or non-adjacent input can refuse advancement while retransmission supplies progress.
- alias: None recorded.
- deps: asynchronous network.
- deps-e: E65
- also: F0420

## E67
- term: Transport integrity and authentication
- first: Paragraph 015 / S4.
- class: assumption; correctness.
- meaning: Transport checks reject modified, corrupt or out-of-cluster messages; transport acceptance is distinct from the receiver's local reducer validity calculation.
- alias: transport authentication (Paragraph 015 / S4 heading).
- deps: deployment transport.
- also: F0372
- also: F0416

## E68
- term: Identity nonreuse
- first: Paragraph 015 / S7.
- class: recovery; correctness; safety.
- meaning: A recovering client or replica uses a fresh unique identifier, and an assigned identifier is never reused by another incarnation: delayed messages and old identities must not acquire authority in a later life. This applies Paxos-style nonreuse to process identity.
- alias: identifiers are never reused (Paragraph 015 / S8 heading); Paxos-style nonreuse applied to process identity (Paragraph 034 / S2 wording); identity uniqueness and nonreuse (Paragraph 035 / S7 — merged here as the space-and-time freshness property, see deduplication map).
- deps: crash-stop process model; host identity custody (Paragraph 015 / S7); fresh identifier generation (Paragraph 015 / S8).
- deps-e: E64
- also: F0126
- also: F0138
- also: F0163
- also: F0172
- also: F0205
- also: F0212
- also: F0288
- also: F0302
- also: F0319
- also: F0483
- also: F0492
- also: F0543
- also: F0547

## E69
- term: Quorum/leader availability assumption
- first: Paragraph 015 / S10.
- class: liveness; assumption.
- meaning: Progress requires periods in which a quorum and prospective leader can exchange messages; planning cannot create progress without live communication.
- alias: stable-leader availability (Paragraph 104 / S3, co-named with safety/liveness separation).
- deps: quorum; leader; asynchronous network.
- deps-e: E65
- also: F0291
- also: F0491

## E70
- term: Safety/liveness separation
- first: Paragraph 015 / S11.
- class: safety; liveness.
- meaning: Safety does not depend on timely quorum/leader communication: refusal or delay must not change the safety invariant. Agreement follows the history contract, while progress additionally needs available recipients and a stable leader.
- alias: agreement versus progress (Paragraph 104 / S3 heading).
- deps: asynchronous network; quorum/leader availability.
- deps-e: E65
- also: F0491

## E71
- term: Weighted configuration
- first: Paragraph 016 / S1.
- class: correctness; reconfiguration.
- meaning: At any era, the cluster configuration contains finitely many logical identities with integer voting weights; this is the value transformed by the reducer and used by quorum arithmetic.
- alias: finite weighted logical configuration (Paragraph 016 / S1 heading).
- deps: logical identity; configuration era.
- deps-e: E105, E72
- also: F0149
- also: F0280
- also: F0287
- also: F0364
- also: F0447
- also: F0544
- also-raw: Paragraph 057/Start
- also-raw: Paragraph 062/Initial

## E72
- term: Configuration era
- first: Paragraph 016 / S2.
- class: reconfiguration; correctness.
- meaning: Membership may change at an era boundary, tying each membership result to a distinct point in configuration history; era `e` indexes a configuration in that history.
- alias: configuration era transition (Paragraph 016 / S2 heading); configuration history (dependency wording); era (Paragraph 018 / S1 wording).
- deps: weighted configuration; configuration era (Paragraph 016 / S2 — the source sentence's own dependency pairing).
- deps-e: E71
- also: F0141
- also: F0194
- also: F0341
- also: F0382

## E73
- term: Host/protocol execution boundary
- first: Paragraph 017 / S1.
- class: correctness; recovery.
- meaning: Execution consists of message input, clean stop, crash and restart steps, distinguishing message-driven protocol transitions from host lifecycle events.
- alias: None recorded.
- deps: replicated log; host.
- deps-e: E11
- also: F0335
- also: F0505

## E74
- term: Clean-stop identity resumption
- first: Paragraph 017 / S2.
- class: recovery.
- meaning: After clean stop, a replica may resume under the same identity: identity replacement is required for dirty crash recovery, not every restart. Only a matching completed clean record permits the old identity to continue.
- alias: cold resume (Paragraph 102 / S6 wording).
- deps: durable lifecycle record; identity nonreuse.
- deps-e: E88, E68
- also: F0217
- also: F0484
- also: F0513

## E75
- term: Clean/dirty boot classification
- first: Paragraph 017 / S3.
- class: recovery; assumption.
- meaning: After stopping message responses, a replica may record a clean-stop boot fence marker; restart is classified through that durable marker, triggering fresh-identity replacement rather than old-identity recovery. The boot fence detects the crash.
- alias: boot fence detects a crash (Paragraph 000 / S10 heading); boot marker detects dirty stop (Paragraph 025 / S1 heading); fresh-identity replacement trigger (Paragraph 085 / S1).
- deps: stable host storage; quiesced protocol processing.
- also: F0170
- also: F0193
- also: F0205
- also: F0218
- also: F0298
- also: F0404
- also: F0484

## E76
- term: Fresh identity on dirty restart
- first: Paragraph 017 / S4.
- class: recovery; safety.
- meaning: A restart without the clean-stop marker is treated as crashed and generates a fresh UUID, preventing an uncertain old life from resuming protocol actions. An outright kill or incomplete stop produces a fresh identity and joining marker.
- alias: dirty start creates a fresh identity (Paragraph 024 / S1 heading).
- deps: clean/dirty boot classification; identity nonreuse.
- deps-e: E75, E68
- also: F0163
- also: F0218
- also: F0484

## E77
- term: Old-identity fence
- first: Paragraph 017 / S5.
- class: safety; recovery.
- meaning: The previous identity remains crash-stopped and never resumes: the old logical life must not participate after replacement begins.
- alias: prior identity remains crash-stopped (Paragraph 017 / S5 heading); the old identity never resumes / old identity is crash-stopped (Paragraph 025 / S2, Paragraph 037 / S2).
- deps: identity nonreuse.
- deps-e: E68
- also: F0171
- also: F0205
- also: F0223
- also: F0284
- also: F0409

## E78
- term: Committed voting authority
- first: Paragraph 017 / S6.
- class: correctness; safety; recovery.
- meaning: The fresh incarnation gains voting authority only when committed reconfiguration admits its UUID with positive weight: announcement or state transfer alone does not make the replacement a voter. Voting power comes from committed configuration, not from announcement or synchronisation.
- alias: voting begins only at the committed new-era prefix (Paragraph 024 / S7 heading); authority follows configuration, not host continuity (Paragraph 037 / S7 heading); observed seating, not a write, enables voting weight (Paragraph 108 / S4 heading); state is not voting authority (Paragraph 037 / S3, the contrapositive).
- deps: weighted configuration; committed membership operation; fresh identity.
- deps-e: E71, E93, E19
- also: F0169
- also: F0188
- also: F0224
- also: F0407
- also: F0424
- also: F0515
- also: F0543
- also-raw: Paragraph 033/Row

## E79
- term: Era succession
- first: Paragraph 018 / S2.
- class: correctness; reconfiguration.
- meaning: Every configuration transition advances the era exactly once, so adjacent-era quorum obligations apply to each completed membership step.
- alias: None recorded.
- deps: configuration era; configuration reducer.
- deps-e: E72, E53
- also: F0144
- also: F0161
- also: F0175
- also: F0198
- also: F0232
- also: F0325

## E80
- term: Leadership view
- first: Paragraph 018 / S3.
- class: correctness; reconfiguration.
- meaning: The view identifies a leadership term and may advance by more than one, so nomination can select the required leader without enumerating intermediate views; agreement does not require consecutive views.
- alias: view (dependency wording); non-unit view advance (Paragraph 018 / S3 co-name); safe non-unit view advance (Paragraph 082 / S10).
- deps: primary selection.
- also: F0143
- also: F0391

## E81
- term: Least leader-preserving view offset
- first: Paragraph 018 / S7.
- class: correctness; reconfiguration.
- meaning: `Δv` is the least positive integer whose new-configuration modulo arithmetic selects the same leader: it chooses the smallest later view that preserves the serving leader under the new voter order. Emission chooses the least positive `u` for which next-configuration selection at `v+u` equals previous-configuration selection at `v`.
- alias: least positive leader-preserving delta (Paragraph 018 / S7 heading); least positive re-election offset (Paragraph 082 / S6 heading); nomination offset (Paragraph 057 / Caption S2 wording); leader-preserving nomination offsets (Paragraph 057 / Caption S2).
- deps: old and new ordered positive-weight voters; current view; primary selection.
- also: F0161
- also: F0175
- also: F0387
- also-raw: Paragraph 057/Caption
- also-raw: Paragraph 062/Caption

## E82
- term: Ordinary protocol baseline
- first: Paragraph 019 / S1.
- class: scope; historical explanation.
- meaning: UVR retains VRR's normal message processing and view-change protocol, scoping the new construction to membership, identity and schedule execution.
- alias: None recorded.
- deps: VRR.
- also: F0156

## E83
- term: Conditional era-indexed agreement
- first: Paragraph 019 / S7.
- class: correctness; safety.
- meaning: For histories satisfying the quorum and history conditions, Turner's theorem gives agreement at each slot: any two values chosen for a slot are equal. The safety conclusion keeps its history premises attached.
- alias: per-slot agreement (Paragraph 045 / S1); conditional agreement (dependency wording, Paragraph 064 / S3).
- deps: quorum intersections; ballot order; protocol-history invariants.
- also: F0258
- also: F0260
- also: F0295
- also: F0299
- also: F0306
- also: F0316
- also: F0317
- also: F0323
- also: F0391
- also: F0493
- also: F0546
- also-raw: Paragraph 046/Theorem

## E84
- term: Ordinary VRR view change
- first: Paragraph 021 / margin.
- class: scope; correctness.
- meaning: Ordinary VRR view change replaces crash-stopped leadership: phase one rotates the leader, a backup times out and suspects leader crash, and the StartViewChange/DoViewChange/StartView exchange selects the highest-retained-view log. Its reporting-quorum intersection with every commit quorum ensures the selected log contains committed entries.
- alias: ordinary view change (dependency wording); standard view change after leader crash (Paragraph 026 / S1 heading).
- deps: VRR baseline; era–view ballot; quorum evidence (Paragraph 021 margin).
- deps-e: E31
- also: F0157
- also: F0179
- also: F0235
- also-raw: Paragraph 021/S1

## E85
- term: Commit frontier and message packing
- first: Paragraph 022 / S3.
- class: optimization; scope.
- meaning: The leader's Commit message carries a frontier and may share a frame with the next Prepare, communicating progress and optimising transport.
- alias: quorum-backed commit (Paragraph 022 / S2, co-named commit requires quorum evidence); commit broadcast (dependency wording, Paragraph 083 / S2).
- deps: accepted log prefix.
- also-raw: Paragraph 022/S2
- also-raw: Paragraph 022/S3

## E86
- term: Contiguous committed prefix
- first: Paragraph 022 / S4.
- class: correctness.
- meaning: The receiver checks that every slot from old to carried frontier is present: commitment must not occur over a gap, preserving contiguous application.
- alias: contiguous applied prefix (Paragraph 022 / S8 dependency wording); contiguous log suffix (Paragraph 109 / S2 dependency wording); contiguous prefix (dependency wording, Paragraph 075 / S3).
- deps: replicated log.
- deps-e: E11
- also: F0355
- also: F0517
- also-raw: Paragraph 022/S4

## E87
- term: Application-before-frontier rule
- first: Paragraph 022 / S7.
- class: correctness.
- meaning: The local commit frontier advances only after upcalls: the advertised frontier cannot outrun application.
- alias: None recorded.
- deps: ordered log application.
- deps-e: E12
- also: F0416
- also-raw: Paragraph 022/S6

## E88
- term: Durable boot/lifecycle record
- first: Paragraph 023 / S1.
- class: recovery; pragmatics.
- meaning: Boot-fence writes may use redundant 2-of-4 storage because they are off the consensus critical path; the lifecycle superblock stores membership, era, view and boot marker so clean shutdown and restart can be classified and the whole cluster can restart under restored identities.
- alias: durable lifecycle record (dependency wording); clean-shutdown lifecycle record (Paragraph 029 / S1, Paragraph 107 / S2); durable identity resumption record (Paragraph 036 / S2); durable lifecycle record implementation (Paragraph 102 / S7); durable host marker (dependency wording); boot-fence marker (Paragraph 107 / S3 heading); boot marker (Paragraph 085 / S1 heading); host boot fence, fenced startup (Paragraph 108 / S1); lifecycle record contents (Paragraph 023 / S3 heading).
- deps: host storage.
- also: F0192
- also: F0216
- also: F0485
- also: F0512
- also-raw: Paragraph 023/S1
- also-raw: Paragraph 038/S1
- also-raw: Paragraph 107/S2

## E89
- term: Joining marker
- first: Paragraph 024 / S2.
- class: recovery; assumption.
- meaning: The replica writes a joining marker so a later crash cannot look like a clean stop, preserving conservative dirty-start classification.
- alias: None recorded.
- deps: durable host storage.
- also: F0218
- also: F0483

## E90
- term: Host-to-identity association
- first: Paragraph 024 / S3.
- class: recovery; reconfiguration.
- meaning: The host broadcasts its fresh logical identity and host identifier, letting the leader identify the replacement and the old identity associated with that host. Random identities do not link lives; the committed host-to-current-identity association, the announcement's host identifier and leader lookup identify the old identity.
- alias: None recorded.
- deps: fresh identity; host/logical identity separation; surviving contact.
- deps-e: E19, E63
- also: F0174
- also: F0227
- also: F0284
- also: F0362
- also: F0378
- also: F0514
- also: F0525

## E91
- term: Era-indexed quorum-family history
- first: Paragraph 030 / S1.
- class: correctness; safety.
- meaning: Configuration history is a sequence of phase-one/phase-two quorum-family pairs indexed by era, tying each log suffix to the configuration that authorises its consensus evidence.
- alias: era history (dependency wording, Paragraph 006 / S11); era map (Paragraph 082 / S11).
- deps: configuration era; quorum family; replicated log.
- deps-e: E72, E11
- also: F0195
- also: F0239
- also: F0392

## E92
- term: Era follows the log
- first: Paragraph 030 / S2.
- class: correctness.
- meaning: Each era supplies phase-one and phase-two quorum families for a suffix of the replicated log: the committed prefix determines which configuration governs subsequent slots, and decision quorum validity is determined by the slot's era.
- alias: slot era fixed by log prefix (Paragraph 041 / S1 heading).
- deps: era-indexed quorum-family history; replicated log prefix.
- deps-e: E91
- also: F0239
- also: F0276
- also: F0339
- also: F0392
- also: F0487

## E93
- term: Committed membership operation
- first: Paragraph 030 / S3.
- class: safety; correctness; reconfiguration.
- meaning: Membership is installed only through a replicated, committed reconfiguration request, never by bypassing consensus; configuration authority comes from the agreed log rather than an external assertion.
- alias: committed configuration authority (Paragraph 043 / S6, Paragraph 113 / S5); committed membership (Paragraph 037 / S3 dependency wording); committed configuration (dependency wording, first at Paragraph 006 / S4).
- deps: replicated log; ordinary phase-two execution.
- deps-e: E11, E07
- also: F0202
- also: F0255
- also: F0325
- also: F0466
- also: F0470
- also: F0492
- also: F0544
- also-raw: Paragraph 033/Caption

## E94
- term: Proposal preflight
- first: Paragraph 031 / S1.
- class: correctness; safety.
- meaning: The leader evaluates a proposed operation against a clone of committed membership before sending it, calculating the transition before asking replicas to commit it. Offline, the serving leader validates the plan against committed configuration and computes in memory before commitment.
- alias: serving-leader validation (Paragraph 080 / S3); evaluate against the committed configuration before proposal (Paragraph 031 / S1 heading).
- deps: committed configuration; configuration operation.
- also: F0377

## E95
- term: Quorum gate
- first: Paragraph 031 / S2.
- class: correctness; safety.
- meaning: The fold checks the operation boundary, while the quorum gate checks the resulting era against the current one, separating operation/boundary legality from the quorum intersection condition. The executable gate also checks `QII_e ∩ QI_(e+1) ≠ ∅` (see E111).
- alias: None recorded.
- deps: operation alphabet; era succession; adjacent-era quorum intersection.
- deps-e: E79, E05
- also: F0446
- also-raw: Paragraph 033/Caption

## E96
- term: Atomic refusal
- first: Paragraph 031 / S4.
- class: safety; correctness.
- meaning: Refusal applies no prefix of a stale or illegal plan: a rejected plan cannot alter published membership partially, and invalid membership cannot be installed.
- alias: atomic envelope refusal (Paragraph 072 / S3); refusal preserves published configuration (Paragraph 079 / S5 heading).
- deps: immutable configuration; complete candidate reduction.
- deps-e: E46, E45
- also: F0344
- also: F0371

## E97
- term: Administrative plan ingress
- first: Paragraph 031 / S5.
- class: pragmatics; optimization; reconfiguration.
- meaning: Administrative plans need not wait behind ordinary client traffic: operator reconfiguration has a direct submission path to the leader. It adds no new legality rule.
- alias: None recorded.
- deps: reducer-checked plan; serving leader.
- deps-e: E04

## E98
- term: Zero-weight leave
- first: Paragraph 033 / Row LEAVE.
- class: correctness; reconfiguration.
- meaning: LEAVE removes a member only at weight zero: voting mass is withdrawn before the identity leaves the configuration.
- alias: removal at zero (Paragraph 033 / Row LEAVE heading); ordered retirement (Paragraph 033 / Row DECREMENT co-name); old-identity removal (dependency wording, Paragraph 005 / S10).
- deps: weighted configuration; DECREMENT.
- deps-e: E71, E100
- also: F0174
- also: F0186
- also: F0254
- also: F0284
- also-raw: Paragraph 057/Era-2
- also-raw: Paragraph 062/Decrement

## E99
- term: Unit-mass increment
- first: Paragraph 033 / Row INCREMENT.
- class: reconfiguration; correctness.
- meaning: INCREMENT grants one unit of voting mass: the atomic weight-increase step used in legal plans.
- alias: unit increment (dependency wording, Paragraph 054 / S6, Paragraph 059 / S2).
- deps: member; integer voting weight.
- also: F0284
- also: F0300
- also-raw: Paragraph 062/Join

## E100
- term: Unit-mass decrement
- first: Paragraph 033 / Row DECREMENT.
- class: reconfiguration; correctness.
- meaning: DECREMENT withdraws one unit; LEAVE follows once weight is zero, reducing voting power incrementally and enforcing removal only at zero.
- alias: DECREMENT (Paragraph 033 / Row DECREMENT); "decrement to zero" (Paragraph 027 / S4 dependency wording "prior decrement to zero").
- deps: positive-weight member; LEAVE.
- also: F0096
- also: F0284
- also-raw: Paragraph 057/Era-1
- also-raw: Paragraph 062/Decrement-old

## E101
- term: Exact positive scaling
- first: Paragraph 033 / Row DOUBLE.
- class: correctness; reconfiguration.
- meaning: DOUBLE doubles every weight and HALVE halves every weight, preserving the strict-majority family: the integer weight scale changes without changing quorum outcomes, and halving applies only when every weight divides exactly.
- alias: exact scaling (dependency and co-naming throughout, e.g. Paragraph 061 / S2); exact doubling / exact halving (Paragraph 033 Row headings, Paragraph 054 / S6 dependency); DOUBLE / HALVE (Paragraph 077 / S2).
- deps: strict weighted majority; all weights in the doubling domain (Row DOUBLE); strict weighted majority; every weight even (Row HALVE).
- deps-e: E122, E122
- also: F0253
- also: F0281
- also: F0289
- also: F0312
- also: F0361
- also: F0366
- also: F0393
- also: F0399
- also-raw: Paragraph 062/Double

## E102
- term: Stale-identity message
- first: Paragraph 034 / S1.
- class: correctness; recovery.
- meaning: A delayed message continues to name the identity that sent it: identity fencing must account for messages emitted before replacement.
- alias: None recorded.
- deps: asynchronous network; logical identity.
- deps-e: E65, E105
- also: F0205

## E103
- term: Cluster/host/logical identity separation
- first: Paragraph 035 / S1.
- class: correctness; scope.
- meaning: Cluster number, host identifier and logical identity are not interchangeable: each name controls a different part of environment selection, host association and protocol membership.
- alias: None recorded.
- deps: logical identity; physical host; deployment environment.
- deps-e: E105
- also: F0209
- also: F0544

## E104
- term: Host boot guards
- first: Paragraph 035 / S2.
- class: assumption; correctness; pragmatics.
- meaning: The mandatory cluster number and the fixed host identifier are checked against durable state at boot, and mismatch refuses before network activity: a process cannot join the wrong deployment, and the host/record association is preserved.
- alias: cluster environment guard (Paragraph 035 / S2); host identity guard (Paragraph 035 / S3); boot gate (Paragraph 102 / S5 heading).
- deps: durable lifecycle record; cluster number (Paragraph 035 / S2); host identifier; durable lifecycle record (Paragraph 035 / S3).
- deps-e: E88
- also: F0210
- also: F0217
- also: F0218
- also: F0483

## E105
- term: Logical identity
- first: Paragraph 035 / S5.
- class: correctness; recovery.
- meaning: The core compares logical UUIDs for equality, not order, and mints one fresh when boot cannot resume an identity: membership uses identity equality while replacement requires a new nonreused name. The identity is derived from neither a counter nor the host identifier.
- alias: logical UUID (Paragraph 106 / — wording "one total function…" context); logical identity is equality-only (Paragraph 035 / S5 heading).
- deps: host boot guards; identity nonreuse.
- deps-e: E104, E68
- also: F0130
- also: F0149
- also: F0479

## E106
- term: Fresh-identity joining state
- first: Paragraph 037 / S1.
- class: recovery.
- meaning: Without a valid clean record, startup enters Joining with a fresh identity: a dirty start begins replacement rather than old-identity recovery.
- alias: Joining state (Paragraph 037 / S1 heading).
- deps: clean/dirty boot classification; identity nonreuse.
- deps-e: E75, E68

## E107
- term: Standby exclusion
- first: Paragraph 037 / S4.
- class: safety; correctness.
- meaning: The fresh joiner neither votes nor initiates view change: a non-voting replacement cannot influence consensus before committed promotion, and being streamed state does not confer voting power.
- alias: witness never votes (Paragraph 088 / S3 heading); joiner does not vote or initiate view change (Paragraph 037 / S4 heading).
- deps: zero-weight join; committed voting authority.
- deps-e: E20, E78
- also: F0290
- also: F0424
- also: F0520

## E108
- term: Host/agreement-path separation
- first: Paragraph 038 / S4.
- class: recovery; scope.
- meaning: These writes concern clean-stop classification, not agreement: lifecycle I/O does not participate in quorum commitment, and the agreement path never touches disk.
- alias: host/agreement-path separation (Paragraph 038 / S4 heading); host-I/O/consensus-path separation (Paragraph 085 / S2); host-I/O/agreement separation (Paragraph 112 / S1); agreement/host-I/O boundary (Paragraph 094 margin dependency wording).
- deps: clean/dirty boot classification.
- deps-e: E75
- also: F0405
- also: F0531
- also-raw: Paragraph 094/S1

## E109
- term: Storage-failure motivation
- first: Paragraph 038 / S5.
- class: assumption; historical explanation.
- meaning: Real storage can lose acknowledged writes or falsely report durable flushes, causing production data loss; this explains why host storage is not treated as infallible and motivates diskless recovery.
- alias: diskless agreement-path motivation (Paragraph 094 margin).
- deps: physical storage.
- also-raw: Paragraph 094/S1

## E110
- term: Within-era quorum intersection
- first: Paragraph 039 / S3.
- class: safety.
- meaning: Every `q∈QII_e` intersects every `r∈QI_e`: the first equation preserves evidence inside one configuration. Any two strict majorities of one configuration intersect.
- alias: equation `same` (Paragraph 039 / S3); weighted-majority self-overlap (Paragraph 043 / S3).
- deps: era-indexed quorum families; era succession.
- deps-e: E35, E79
- also: F0232
- also: F0247
- also: F0252
- also: F0363

## E111
- term: View-change/commit overlap
- first: Paragraph 040 / S2.
- class: correctness; safety; scope.
- meaning: The executable gate's third condition checks `QII_e ∩ QI_(e+1) ≠ ∅` — the intersection needed by ordinary VR history replacement, which belongs to the standard phase-one protocol rather than the abstract agreement theorem.
- alias: None recorded.
- deps: quorum families; ordinary view change.
- deps-e: E84
- also: F0236
- also: F0248

## E112
- term: Ordinary view-change history selection
- first: Paragraph 040 / S3.
- class: scope; correctness.
- meaning: The third overlap condition belongs to the standard VR phase-one protocol that rotates the leader; after a new-configuration quorum reports, the leader selects the highest-retained-view log, breaking ties by length.
- alias: None recorded.
- deps: ordinary VRR view change.
- deps-e: E84
- also: F0235
- also-raw: Paragraph 021/S7

## E113
- term: Committed-history preservation under view change
- first: Paragraph 040 / S4.
- class: safety; correctness.
- meaning: The new primary's reporting quorum intersects every quorum that committed an entry, so its selected history contains all committed entries.
- alias: None recorded.
- deps: reporting quorum; committed entries; ordinary view change.
- deps-e: E84
- also: F0278
- also-raw: Paragraph 021/S9

## E114
- term: Theorem/view-change condition separation
- first: Paragraph 040 / S5.
- class: correctness; scope.
- meaning: The abstract agreement theorem does not need the third overlap because it does not replace a history, whereas view change does: the two adjacent-era solver equations are distinguished from ordinary history-replacement evidence.
- alias: None recorded.
- deps: conditional era-indexed agreement; view-change/commit overlap.
- deps-e: E83, E111

## E115
- term: Ballot/configuration correspondence
- first: Paragraph 041 / S3.
- class: correctness.
- meaning: An era/view ballot comes from a leader; view indexes that era's positive-weight membership, so the ballot era identifies the membership that selected the sender, preventing primary selection from being evaluated against a different configuration.
- alias: None recorded.
- deps: era–view ballot; ordered positive-weight voters; primary selection.
- deps-e: E31
- also: F0242

## E116
- term: Proposal era guard
- first: Paragraph 041 / S4.
- class: correctness; safety.
- meaning: A leader proposes only under a ballot era established by the slot prefix; era is monotone and the proposal ballot era is at most the slot era.
- alias: None recorded.
- deps: era follows the log; era succession; ballot/configuration correspondence.
- deps-e: E92, E79, E115
- also: F0243
- also: F0264

## E117
- term: Choice era bound
- first: Paragraph 041 / S4.
- class: correctness; safety.
- meaning: Choice occurs in the slot's era or its immediate successor, restricting relevant quorum evidence to the current and adjacent configurations.
- alias: None recorded.
- deps: era follows the log; era succession; ballot/configuration correspondence.
- deps-e: E92, E79, E115
- also: F0243

## E118
- term: Ballot/slot era inequality
- first: Paragraph 041 / S5.
- class: safety; correctness.
- meaning: `e(b) ≤ e(i) ≤ e(b)+1`, so the ballot-era phase-one family intersects the slot-era phase-two family: the era bounds combine with equations `same` and `adjacent` to connect proposal and choice evidence.
- alias: agreement era bounds (Paragraph 045 / S5).
- deps: proposal era guard; choice era bound; quorum intersections.
- deps-e: E116, E117
- also: F0264
- also: F0277
- also: F0297

## E119
- term: Lean era-follows-log evidence
- first: Paragraph 041 / S7.
- class: correctness.
- meaning: Lean states `ErasFollowTheLog` and proves it from the history invariant without axioms — the mechanised result corresponding to the slot/ballot era rule.
- alias: None recorded.
- deps: era follows the log; protocol-history invariant.
- deps-e: E92
- also: F0451

## E120
- term: Overlap-condition inventory
- first: Paragraph 042 / S3.
- class: safety; scope.
- meaning: Three overlap invariants are required for safety: the two history-model conditions and the ordinary view-change condition. The source notes to avoid introducing "three, not four" as planner terminology.
- alias: None recorded.
- deps: within-era intersection; adjacent-era intersection; view-change/commit overlap.
- deps-e: E111

## E121
- term: Pairwise-only era overlap
- first: Paragraph 042 / S4.
- class: safety; correctness.
- meaning: A chain establishes only the stated pairwise intersections, not overlap between distant eras: every consecutive boundary must satisfy its own local intersection condition.
- alias: pairwise adjacent-era overlap (Paragraph 066 / S3).
- deps: adjacent-era quorum intersection; era sequence.
- deps-e: E05
- also: F0322

## E122
- term: Strict weighted majority
- first: Paragraph 043 / S1.
- class: correctness; safety.
- meaning: Both phase families use strict weighted majorities in the concrete schedules; with nonnegative integer weights on finite support, `q` is a quorum when twice its weight sum exceeds the total weight sum (`2Q > T`).
- alias: strict weighted-majority family (Paragraph 043 / S1); equation `majority` (Paragraph 043 / S2); Flexible Paxos voting weights (Paragraph 089 / S8 wording).
- deps: weighted configuration; quorum family (Paragraph 043 / S1); finite weighted configuration; selected response set (Paragraph 043 / S2).
- deps-e: E71
- also: F0251
- also: F0266
- also: F0279
- also: F0351
- also: F0365
- also: F0446
- also: F0451
- also: F0490

## E123
- term: Unit-mass overlap
- first: Paragraph 043 / S4.
- class: safety; reconfiguration.
- meaning: Successive strict majorities intersect when total absolute per-node change is at most one: the legal boundary shapes used by the planner keep each intermediate configuration satisfying equations `same` and `adjacent`.
- alias: None recorded.
- deps: strict weighted majority; absolute per-node weight change; positive scale factor.
- deps-e: E122
- also: F0281
- also: F0285
- also: F0305
- also: F0321
- also: F0363
- also: F0366

## E124
- term: Exact-scaling invariance
- first: Paragraph 043 / S4.
- class: safety; correctness.
- meaning: Exact positive scaling preserves the quorum family: the first and last exact-scaling operations preserve strict-majority outcomes, discharging the quorum-family condition at scaling boundaries.
- alias: None recorded.
- deps: strict weighted majority; absolute per-node weight change; positive scale factor.
- deps-e: E122
- also: F0281
- also: F0320
- also: F0363
- also: F0366
- also: F0399
- also-raw: Paragraph 062/Double

## E125
- term: Zero-mass membership edit
- first: Paragraph 043 / S5.
- class: correctness; reconfiguration.
- meaning: Joining or leaving a zero-weight standby changes no voting mass and may accompany a unit change, allowing standby admission/removal in a legal unit-mass batch without another weight adjustment; zero-weight membership edits leave the selected-set margin unchanged.
- alias: zero-mass edit invariance (Paragraph 078 / S3); zero-weight membership edits (Paragraph 078 / S3); zero-weight join/leave (dependency wording, Paragraph 054 / S1).
- deps: zero-weight join/leave; unit-mass change.
- deps-e: E142
- also: F0366

## E126
- term: Agreement ballot/order and quorum premises
- first: Paragraph 044 / S1.
- class: correctness; assumption.
- meaning: Turner's agreement theorem requires a well-founded strict total ballot order and nondecreasing associated era; ballots additionally have nonempty decision quorums, and well-founded total ballot order plus the ballot/slot era conditions complete the theorem's hypothesis set.
- alias: agreement order and quorum premises (Paragraph 045 / S2); agreement order and era premises (Paragraph 058 / S3).
- deps: ballot; configuration era (Paragraph 044 / S1); ballot order; decision quorum (Paragraph 045 / S2).
- also: F0261
- also: F0297
- also: F0382
- also: F0490

## E127
- term: Lean agreement evidence
- first: Paragraph 044 / S4.
- class: correctness.
- meaning: The extended version contains the Lean proof specialised to era/view ballots — the mechanised form of the conditional theorem.
- alias: None recorded.
- deps: conditional era-indexed agreement; era–view ballot order.
- deps-e: E83
- also: F0265
- also: F0451

## E128
- term: Agreement-history invariants
- first: Paragraph 045 / S3.
- class: safety; correctness; assumption.
- meaning: The history satisfies equations `same`/`adjacent` and P2–P7 covering promise fences, greatest earlier reports, quorum-backed greatest-value proposals, proposal-linked acceptances and slot-era phase-two choice evidence; these protocol conditions turn quorum overlap into per-slot agreement.
- alias: None recorded.
- deps: within/adjacent-era intersections; phase evidence; ballot order; era follows log.
- also: F0296
- also: F0548

## E129
- term: Acceptance-induced promise fence
- first: Paragraph 045 / S4.
- class: correctness; historical explanation.
- meaning: Accepting can raise the promise floor without a separate phase-one action, as Lamport's operational description permits: replicas must ratchet promises to cover higher phase-two operations.
- alias: promise ratchet (Paragraph 089 / S1 wording); acceptance-induced promise fence intuition (Paragraph 089 / S2, the informal tiny-phase-one explanation — excluded as duplicate intuition).
- deps: P2 promise fence; phase-two acceptance.
- also: F0427

## E130
- term: Layered Lean agreement proof
- first: Paragraph 047 / S1.
- class: correctness.
- meaning: Lean proves single-configuration Synod agreement first, then instantiates era-indexed histories: the proof composition runs from the single-configuration result to UVR histories.
- alias: None recorded.
- deps: per-slot agreement; era-indexed history.
- deps-e: E83
- also: F0380
- also: F0451

## E131
- term: Weighted-majority overlap lemmas
- first: Paragraph 047 / S2.
- class: correctness; safety.
- meaning: Lean separately proves self-overlap, unit-mass boundary overlap and exact-scaling overlap, supplying the arithmetic used to establish the theorem's quorum conditions for constructed boundaries.
- alias: None recorded.
- deps: strict weighted majority; unit-mass change; exact scaling.
- deps-e: E122, E142, E101
- also: F0451

## E132
- term: Distance-two counterexample
- first: Paragraph 047 / S3.
- class: correctness; safety.
- meaning: A distance-two example proves the unit-distance bound is sharp, showing why the construction uses at most one unit of total absolute weight change.
- alias: distance-two sharpness (Paragraph 047 / S3 heading).
- deps: absolute per-node weight change; weighted-majority overlap.
- also: F0451

## E133
- term: Runtime history obligations
- first: Paragraph 047 / S4.
- class: correctness; assumption; scope.
- meaning: The theorem applies where the Rust transition path preserves the history conditions and the host preserves identity/crash boundaries: the operational and host conditions under which the mathematical theorem is used. The extended version maps the invariants to the era-changing operational model.
- alias: operational history correspondence (Paragraph 103 / S2).
- deps: conditional era-indexed agreement; configuration reducer; identity nonreuse.
- deps-e: E83, E53, E68
- also: F0487

## E134
- term: Casting-vote setup
- first: Paragraph 048 / S1.
- class: correctness; liveness.
- meaning: Leader `ℓ` serves at era/view ballot `b` with active decision quorum `q`, fixing the old ballot and old phase-two evidence used at the boundary. The figure's concrete quorum witnesses illustrate this equation.
- alias: concrete casting-vote quorum witnesses (Paragraph 049 / S3–S6, figure narration).
- deps: era–view ballot; phase-two quorum.
- deps-e: E31
- also: F0282
- also-raw: Paragraph 049/S3

## E135
- term: Singleton leader casting-vote pivot
- first: Paragraph 048 / S2.
- class: safety; liveness.
- meaning: For next-era ballot `b'`, choose `q∈QII_e` and `q'∈QI_(e+1)` whose intersection is exactly `{ℓ}`, making the serving leader the common voter spanning old accept and new prepare evidence. In a unit three-voter configuration a leader can be the pivot between two one-node minorities.
- alias: singleton leader pivot (Paragraph 059 / S5, Paragraph 064 / S1 co-namings); singleton overlap (Paragraph 059 / S5 wording "singleton overlap"); singleton quorum intersection (dependency wording, Paragraph 008 / S7).
- deps: adjacent-era quorum intersection; serving leader.
- deps-e: E05
- also: F0283
- also: F0303
- also: F0308
- also: F0314

## E136
- term: Old-quorum availability during overlap
- first: Paragraph 048 / S4.
- class: liveness; correctness.
- meaning: Promises from nonleader members of `q'` do not disable an acceptor in `q`, so old-ballot proposals can retain their required acceptors while new promises are gathered.
- alias: None recorded.
- deps: deferred self-promise; old decision quorum.
- deps-e: E36
- also: F0273

## E137
- term: Slot-era decision quorum
- first: Paragraph 050 / S1.
- class: correctness; safety.
- meaning: Decision quorum validity is determined by the slot's era, not merely the ballot's era: each choice uses the configuration established by its own log prefix, so deciding later-era slots at ballot `b` requires quorums valid in those slots' eras.
- alias: None recorded.
- deps: era follows the log; phase-two quorum family.
- deps-e: E92
- also: F0277

## E138
- term: Same-value per-slot installation
- first: Paragraph 050 / S3.
- class: safety; recovery.
- meaning: A value accepted by a crash-consistent quorum before leader failure is installed at the same slot under the new view, not replaced by another value: the chosen value survives ordinary leadership replacement.
- alias: None recorded.
- deps: conditional agreement; committed-history preservation; ordinary view change.
- deps-e: E84
- also: F0073

## E139
- term: Fixed response set eligible at both ends
- first: Paragraph 050 / S4.
- class: safety; liveness.
- meaning: The concrete pivot's active quorum is a strict majority in both eras: it supplies the shared quorum witness for the concrete casting-vote example, and at promotion `{n1,n2}` remains a decision majority in both eras.
- alias: None recorded.
- deps: strict weighted majority; adjacent-era quorum intersection.
- deps-e: E122, E05
- also: F0282
- also: F0292

## E140
- term: Three-voter reincarnation-as-replacement
- first: Paragraph 052 / S1.
- class: recovery; reconfiguration.
- meaning: In the three-node schedule, failed `n0` is replaced by fresh `n3` while `n1` and `n2` survive; this defines the concrete planner goal and surviving voters.
- alias: three-node old-to-fresh replacement (Paragraph 052 / S1 heading).
- deps: fresh identity; weighted configuration; available majority.
- deps-e: E19, E71
- also: F0524
- also-raw: Paragraph 057/Caption

## E141
- term: Prospective phase-one quorum
- first: Paragraph 053 / S2.
- class: safety; correctness.
- meaning: At promotion, `{n1,n2}` remains a decision majority in both eras and `{n1,n3}` becomes a new-era phase-one quorum: concrete old and new quorum witnesses at the replacement's promotion boundary.
- alias: promotion quorum witnesses (dependency wording, Paragraph 060 / S5); new-era phase-one quorum (Paragraph 053 / S2 claim wording — the promotion witness at the boundary, not the era the preparation draws from: the prospective quorum is drawn under the committed era).
- deps: weighted configuration; unit-mass change.
- deps-e: E71, E142
- also: F0308

## E142
- term: Unit-mass change
- first: Paragraph 054 / S1.
- class: reconfiguration; recovery; liveness.
- meaning: While the leader serves clients, the old identity moves `1→0` by DECREMENT then LEAVE, the fresh identity JOINs at zero and moves `0→1`: identity replacement is decomposed into legal membership edits while client work continues. Every emitted batch changes at most one unit of total absolute weight or exactly scales.
- alias: unit-mass operations (Paragraph 054 / S1 co-name); unit-mass batch (Paragraph 057 / Era-1 row, Era-2 row, Paragraph 071 / — dependency); unit-mass change (Paragraph 066 / S2, Paragraph 061 / S2 dependency wording); unit-mass steps (Paragraph 055 / S1 wording).
- deps: operation alphabet; fresh identity; old-identity fence.
- deps-e: E19, E77
- also: F0312
- also: F0321
- also: F0361
- also: F0399
- also-raw: Paragraph 057/Era-1

## E143
- term: Replacement continuation
- first: Paragraph 054 / S2.
- class: safety; recovery; liveness.
- meaning: Each step changes one unit, so consecutive strict majorities intersect, every intermediate era is safe and a successor can continue after leader death: remaining reconfiguration needs a leader with the required available quorum.
- alias: replacement continuation under stable leadership (Paragraph 054 / S8).
- deps: unit-mass change; adjacent-era quorum intersection; available leader.
- deps-e: E142, E05
- also: F0291

## E144
- term: Canonical three-voter replacement batches
- first: Paragraph 054 / S3.
- class: reconfiguration; correctness.
- meaning: Start `(1,1,1,—)`; era 1 uses `DECREMENT(C)+JOIN(D)` to reach `(1,1,0,0)`; era 2 uses `INCREMENT(D)+LEAVE(C)` to reach `(1,1,—,1)`, with B leader: the exact executable operation/weight witness for the forced sequence. Batch one reduces the old identity to zero and admits the fresh identity at zero; batch two grants the fresh identity unit weight.
- alias: two batches reduce/admit then promote (Paragraph 059 / S2 heading).
- deps: unit-mass operations; zero-weight join/leave; configuration order.
- deps-e: E142
- also: F0300
- also-raw: Paragraph 057/Era-1

## E145
- term: Absent/zero-weight distinction
- first: Paragraph 054 / S4.
- class: correctness; recovery.
- meaning: Dash means not a member; zero means a standby retained in configuration order and receiving state between the two eras: absence is distinguished from non-voting membership, preserving the voter-order semantics.
- alias: None recorded.
- deps: weighted configuration; ordered membership; zero-weight join.
- deps-e: E71, E15, E20
- also: F0487
- also-raw: Paragraph 057/Era

## E146
- term: Old-identity retirement
- first: Paragraph 054 / S5.
- class: recovery; safety.
- meaning: Reincarnation evicts old C rather than recovering it with lost state: replacement creates a fresh logical life, completing the concrete old-to-fresh replacement.
- alias: None recorded.
- deps: identity nonreuse; zero-weight leave.
- deps-e: E68, E98
- also: F0301
- also: F0319
- also-raw: Paragraph 057/Era-2
- also-raw: Paragraph 062/Decrement

## E147
- term: Exact-scaling preparation
- first: Paragraph 054 / S6.
- class: correctness; reconfiguration.
- meaning: In a doubled plan, halving requires all weights even, so the corner sequence adds a unit increment to the fresh identity before halving, making the subsequent global halve integral without rounding.
- alias: None recorded.
- deps: exact halving; unit increment.
- deps-e: E99
- also-raw: Paragraph 062/Join

## E148
- term: Initial weighted configuration
- first: Paragraph 057 / Start row.
- class: reconfiguration.
- meaning: A, B and C have weight 1; D is absent; view 1 selects B: the planner's committed starting state. In the five-voter table the original voters have unit weight, n5 has zero and view 1 selects n1.
- alias: None recorded.
- deps: weighted configuration; primary selection.
- deps-e: E71
- also-raw: Paragraph 062/Initial

## E149
- term: Conditional reincarnation agreement composition
- first: Paragraph 058 / S1.
- class: correctness; safety; recovery.
- meaning: The extended artefact provides a Lean theorem combining era agreement, replacement weights and abstract identity lifecycle — the proof structure supporting the three-node replacement statement.
- alias: None recorded.
- deps: era-indexed agreement; replacement schedule; identity nonreuse.
- deps-e: E68
- also: F0451

## E150
- term: Theorem/application correspondence
- first: Paragraph 058 / S4.
- class: correctness; scope.
- meaning: The extended version lists the hypotheses and connects operational executions to them, identifying where the proof assumptions and execution mapping are presented.
- alias: None recorded.
- deps: conditional reincarnation agreement; operational history.
- also: F0487
- also: F0456

## E151
- term: Three-voter conditional replacement agreement
- first: Paragraph 059 / S1.
- class: safety; correctness.
- meaning: Under the stated order, era and history conditions, choices for one slot agree in the three-voter schedule: era-indexed agreement instantiated for the concrete replacement history.
- alias: None recorded.
- deps: table schedule; ballot order; era bounds; P2–P7.
- also: F0295

## E152
- term: Persistent old-identity exclusion
- first: Paragraph 059 / S3.
- class: safety; recovery.
- meaning: The retired identity has no voting authority while later configurations preserve its exclusion: later non-return is a configuration condition.
- alias: None recorded.
- deps: committed configuration; old-identity retirement.
- deps-e: E146
- also: F0319

## E153
- term: Concrete strict-majority arithmetic
- first: Paragraph 060 / S1.
- class: correctness; safety.
- meaning: The three configurations have total weights `3,2,3`, hence strict-majority thresholds `2,2,2`: the quorum predicate is verified numerically for each era.
- alias: None recorded.
- deps: strict weighted majority; table weights.
- deps-e: E122
- also: F0305
- also: F0448

## E154
- term: Supporting proof artefact
- first: Paragraph 060 / S7.
- class: correctness; scope; recovery.
- meaning: The extended version contains the full three-node working, first-boundary witness and state-acquisition obligation: the complete proof details beyond the short proof sketch.
- alias: None recorded.
- deps: three-voter theorem; standby state transfer.
- deps-e: E21
- also: F0298
- also: F0313

## E155
- term: Five-voter reincarnation-as-replacement
- first: Paragraph 061 / S1.
- class: recovery; reconfiguration.
- meaning: Fresh `n5` replaces failed `n0` while `n1` through `n4` survive: the concrete five-voter planner goal and survivors.
- alias: None recorded.
- deps: fresh identity; weighted configuration; available majority.
- deps-e: E19, E71
- also-raw: Paragraph 062/Caption

## E156
- term: Six-boundary scaled replacement plan
- first: Paragraph 061 / S2.
- class: reconfiguration; correctness.
- meaning: The table gives six weighted batches, including exact DOUBLE and HALVE: a concrete planner path using both unit-mass edits and exact scaling, replacing n0 with n5 while n1 remains leader.
- alias: six batches with stable n1 (Paragraph 062 / Caption S1 heading).
- deps: operation alphabet; unit-mass change; exact scaling.
- deps-e: E142, E101
- also: F0317
- also: F0321
- also-raw: Paragraph 062/Caption

## E157
- term: Leader-preserving full voter cycle
- first: Paragraph 062 / Double row.
- class: correctness; reconfiguration.
- meaning: DOUBLE changes the five original weights to 2, leaves n5 at 0 and advances view by a five-voter cycle: exact scaling preserves quorum outcomes and voter order while changing the integer scale, so the leader does not move and the era crossing advances to the least later view selecting that same leader.
- alias: scaling-boundary view cycle (Paragraph 062 / Caption S2); leader-preserving scaling boundary (Paragraph 082 / S12); leader-preserving view changes at scaling boundaries (Paragraph 083 / S4 wording).
- deps: exact-scaling invariance; primary selection.
- deps-e: E124
- also: F0393
- also: F0399
- also-raw: Paragraph 062/Caption

## E158
- term: Executable schedule evidence
- first: Paragraph 063 / S1.
- class: correctness; safety; liveness.
- meaning: Rust tests exercise both schedules: concrete executable coverage separate from the extended mathematical construction.
- alias: None recorded.
- deps: three/five-voter schedules; unit-mass/scaling arithmetic; casting vote.
- deps-e: E08
- also: F0489
- also: F0317

## E159
- term: Weighted path construction
- first: Paragraph 063 / S1.
- class: correctness; liveness; scope.
- meaning: The extended version gives general available-path/leader-overlap constructions: paths between arbitrary weighted-majority endpoints when majorities are available. The table's weighted transformations organise replacement while preserving agreement.
- alias: weighted reconfiguration path existence (Paragraph 104 / S2); availability premise (Paragraph 104 / S2 co-name); legal weighted replacement path (Paragraph 064 / S3).
- deps: three/five-voter schedules; unit-mass/scaling arithmetic; casting vote.
- deps-e: E08
- also: F0316
- also: F0490

## E160
- term: Abstract leader overlap
- first: Paragraph 063 / S1.
- class: correctness; safety; liveness.
- meaning: The extended version gives the abstract leader-overlap construction, distinguished from the voters available after failure and from protocol receipts.
- alias: None recorded.
- deps: three/five-voter schedules; unit-mass/scaling arithmetic; casting vote.
- deps-e: E08
- also: F0315

## E161
- term: Available leader-overlap construction
- first: Paragraph 064 / S2.
- class: liveness; pragmatics.
- meaning: After one voter fails, obtaining the analogous responding split requires more care: an abstract quorum pattern is distinguished from the voters available after failure.
- alias: None recorded.
- deps: leader casting vote; available voters.
- deps-e: E08
- also: F0313

## E162
- term: Abstract witness/protocol evidence distinction
- first: Paragraph 064 / S3.
- class: safety; correctness; scope.
- meaning: The extended version gives the safety argument for the weighted transformations and distinguishes abstract witnesses from protocol receipts: it identifies the kind of evidence used.
- alias: None recorded.
- deps: unit-mass/scaling overlap; agreement-history invariants; quorum evidence.
- deps-e: E128

## E163
- term: Five-voter conditional replacement agreement
- first: Paragraph 065 / S1.
- class: safety; correctness.
- meaning: Under the same order, era and P2–P7 conditions, choices for one slot agree in the five-voter schedule: the conditional agreement result applied to the concrete six-boundary history.
- alias: None recorded.
- deps: six-batch table; ballot order; era bounds; P2–P7.

## E164
- term: Concrete replacement weight outcomes
- first: Paragraph 065 / S2.
- class: reconfiguration; recovery.
- meaning: Batch four leaves the old identity at zero, and batch six leaves the replacement and four survivors at unit weight: the intermediate retirement and final target weights used by the theorem.
- alias: final unit-weight configuration (Paragraph 062 / Halve row co-name).
- deps: table command evaluation; weighted configuration.
- deps-e: E71
- also-raw: Paragraph 062/Decrement

## E165
- term: Finite boundary induction
- first: Paragraph 066 / S4.
- class: safety; correctness.
- meaning: Finite induction over the boundaries establishes the era intersection invariant, and Turner's theorem yields agreement: local quorum evidence composes into the history-wide safety conclusion.
- alias: None recorded.
- deps: adjacent-era intersections; agreement-history invariants.
- deps-e: E128
- also: F0352

## E166
- term: Loop invariant
- first: Paragraph 068 / S1.
- class: correctness.
- meaning: The repetitive construct requires `P` on entry, `{P∧B} S {P}` after every body step and `P∧¬B` at exit; P covers consecutive slots, non-retreating ballots, fold legality, equations `same`/`adjacent` and any schedule leader-assignment condition.
- alias: per-slot safety invariant (Paragraph 071 / Invariant P); invariant P (Paragraph 071).
- deps: state predicate; operation sequence.
- also: F0353
- also: F0549
- also-raw: Paragraph 071/Invariant

## E167
- term: Invariant/termination separation
- first: Paragraph 068 / S3.
- class: correctness; liveness.
- meaning: An invariant can remain true around a loop that never exits, so preservation does not prove termination: per-step safety must not be mistaken for finite completion.
- alias: None recorded.
- deps: loop invariant; termination measure.
- deps-e: E166

## E168
- term: Finite termination measure
- first: Paragraph 068 / S4.
- class: correctness; liveness.
- meaning: The envelope terminates because it carries finitely many operations: each iteration consumes one operation from a finite sequence.
- alias: None recorded.
- deps: Fuse envelope; remaining-operation count.
- deps-e: E24
- also: F0352

## E169
- term: Sans-I/O state transition
- first: Paragraph 069 / S1.
- class: correctness.
- meaning: The sans-I/O transition maps published state and input to a new state and effects: the pure computation through which protocol inputs are evaluated; one total function maps tick, input and state to new state and messages, and the host owns time, transport, storage, packetisation, threading and naming.
- alias: total function over tick/input/state (Paragraph 106 / S5); host/I/O boundary (Paragraph 106 / S5 co-name).
- deps: published immutable state; input.
- also: F0505

## E170
- term: Total guarded input handling
- first: Paragraph 069 / S2.
- class: correctness; safety.
- meaning: Exhaustive input handling selects a clause and guards reject inputs violating preconditions: every input class has explicit acceptance or refusal behaviour.
- alias: exhaustive clauses and guards (Paragraph 069 / S2 heading); exhaustive input handling (Paragraph 013 / S2 co-statement, E60).
- deps: sans-I/O transition; protocol preconditions.
- also: F0111
- also: F0444

## E171
- term: Consecutive slots
- first: Paragraph 069 / S3.
- class: correctness; optimization.
- meaning: `fuse(c1,…,cn)` encodes `phase-2(c1),…,phase-2(cn)` at consecutive slots and is not another consensus protocol: transport packing retains the ordinary accept semantics and order.
- alias: None recorded.
- deps: sans-I/O transition; phase-two operation; slot sequence.
- also: F0054
- also: F0087
- also: F0104
- also: F0354
- also-raw: Paragraph 071/Invariant

## E172
- term: Fuse head slot/ballot
- first: Paragraph 070 / S1.
- class: correctness.
- meaning: The envelope header carries the first slot and head ballot, fixing the fold's entry position and ballot.
- alias: None recorded.
- deps: Fuse envelope; era–view ballot; consecutive slots.
- deps-e: E24, E31, E171
- also: F0342
- also-raw: Paragraph 071/Lead-in

## E173
- term: Era-establishing operation
- first: Paragraph 070 / S4.
- class: correctness; reconfiguration.
- meaning: Each establishing operation advances era, while a nomination rider shares its carrier operation's era: membership/era movement is distinguished from the rider's view-only role.
- alias: establishing operation / establishing batch (Paragraph 082 / S5 dependency wording).
- deps: configuration era; nomination rider; per-slot fold.
- deps-e: E72, E52
- also: F0386
- also-raw: Paragraph 071/Body
- status: EXTINCT

## E174
- term: Remaining-operation loop guard
- first: Paragraph 071 / Guard B.
- class: correctness.
- meaning: B is true exactly when another packed operation remains: it controls entry into the body and termination at the finite tail.
- alias: loop guard (Paragraph 068 / S1 co-name); guard B (Paragraph 071).
- deps: finite operation sequence.
- also: F0329
- also: F0353

## E175
- term: Datagram atomicity
- first: Paragraph 072 / S2.
- class: assumption; correctness.
- meaning: A datagram arrives whole or not at all, so no network interleaving occurs inside the envelope: the transport basis for treating the envelope as one received unit.
- alias: None recorded.
- deps: datagram transport; Fuse envelope.
- deps-e: E24
- also: F0344
- also: F0359

## E176
- term: Tail-promise fencing
- first: Paragraph 072 / S5.
- class: safety; correctness.
- meaning: After accepting every packed ballot through the tail, the acceptor must not accept below it, as a promise covers lower ballots: later acceptance at a ballot below the completed envelope's tail is prevented.
- alias: None recorded.
- deps: tail promise; non-retreating ballots.
- deps-e: E56
- also: F0430
- also: F0431

## E177
- term: Fixed-response-set evidence
- first: Paragraph 073 / S2.
- class: correctness; safety.
- meaning: If a fixed response set remains eligible at every boundary and every member acknowledges the whole envelope, then every packed slot has quorum-backed evidence: the same eligible response set attests acceptance of each slot in the finite range.
- alias: quorum evidence for every packed slot (Paragraph 074 / S2).
- deps: per-slot fold; quorum family; in-order acceptance.
- deps-e: E52, E183
- also: F0350

## E178
- term: Tail-commit telescoping
- first: Paragraph 073 / S2.
- class: correctness; safety.
- meaning: Under a fixed quorum family, quorum acceptance of the tail gives chosen evidence for every slot, so tail commit can advance the whole contiguous range as one conclusion distinct from per-slot evidence.
- alias: tail commit advances a contiguous prefix (Paragraph 075 / S2); tail commit (dependency wording, Paragraph 010 / S7, Paragraph 083 / S2).
- deps: per-slot fold; quorum family; in-order acceptance.
- deps-e: E52, E183
- also: F0355

## E179
- term: Fixed-response-set eligibility preservation
- first: Paragraph 074 / S1.
- class: correctness; assumption.
- meaning: Suppose a fixed response set is a quorum at the first era and remains eligible at every boundary: the premise supplying the induction's base and step. The construction preserves `μ_w(R)=2M_w(R)-T(w)>0` as edits approach their targets.
- alias: response-set eligibility preservation (Paragraph 078 / S2 co-name).
- deps: quorum family; era sequence; response set.
- also: F0365
- also: F0292

## E180
- term: Response-set preservation counterexample
- first: Paragraph 074 / S3.
- class: correctness; safety.
- meaning: Preservation is necessary because a response set can be a majority before an equal-total swap and a minority afterwards: initial quorum status alone cannot establish later eligibility.
- alias: equal-total swap mutation; equal-total swap negative control (the paper's phrase, Paragraph 074 / S3 heading).
- deps: strict weighted majority; weighted configuration change.
- deps-e: E122

## E181
- term: Lean fixed-response-set induction
- first: Paragraph 074 / S4.
- class: correctness.
- meaning: Lean proves the finite induction under the stated preservation premise: the mechanised proof of quorum evidence across the finite envelope.
- alias: None recorded.
- deps: fixed-response-set eligibility; atomic acceptance; finite operation count.
- deps-e: E50
- also: F0348

## E182
- term: Verus reducer loop evidence
- first: Paragraph 074 / S5.
- class: correctness; liveness.
- meaning: The Rust acceptor performs the corresponding fold, while the Verus sibling verifies reducer loop preservation and termination over the operation sequence: runtime execution is separated from code-level reducer verification.
- alias: None recorded.
- deps: per-slot fold; loop invariant; remaining-operation termination measure.
- deps-e: E52, E166
- also: F0380

## E183
- term: Downward-closed in-order acceptance
- first: Paragraph 075 / S1.
- class: correctness; safety.
- meaning: Accepting the last slot of a contiguous range implies that the acceptor accepted every earlier slot: the next-slot guard excludes gaps in an acceptor's accepted range.
- alias: in-order acceptance (dependency wording, Paragraph 073 / S2); next-slot order (dependency wording, Paragraph 089 / S6).
- deps: next-slot guard; contiguous slots.
- also: F0355
- also: F0432

## E184
- term: Gap breaks atomic acceptance
- first: Paragraph 075 / S3.
- class: correctness; safety.
- meaning: A responder with a gap is the mutation: it shows why next-slot/in-order acceptance is necessary for tail-based range evidence.
- alias: None recorded.
- deps: downward-closed acceptance; contiguous range.

## E185
- term: Ordinary leader authority
- first: Paragraph 076 / S1.
- class: correctness; scope.
- meaning: Neither evidence-composition result grants the leader phase-one authority: the ordinary leader obtains authority before issuing packed proposals, and Fuse changes only their phase-two transport. A minority replica that missed new-leadership phase one accepts phase two only if it has accepted nothing higher; the leader earned its sending authority through ordinary quorum phase one.
- alias: phase-one authority (dependency wording, Paragraph 076 / S1).
- deps: phase-one authority; Fuse evidence.
- deps-e: E185
- also: F0429

## E186
- term: Envelope atomicity scope
- first: Paragraph 076 / S3.
- class: scope; assumption; recovery.
- meaning: The analysed atomic behaviour concerns the envelope and does not assume leaders or networks cannot fail elsewhere: the atomic claim is limited to acceptor processing of a whole datagram.
- alias: None recorded.
- deps: datagram atomicity; asynchronous failure model.
- deps-e: E175

## E187
- term: Response-set mass and total voting mass
- first: Paragraph 078 / S1.
- class: correctness.
- meaning: For response set `R` strict-majority at both endpoints, `M_w(R)` sums selected weights and `T(w)` sums all weights: the two sums needed for executable quorum arithmetic.
- alias: None recorded.
- deps: weighted configuration; response set.
- deps-e: E71
- also: F0365

## E188
- term: Positive majority margin
- first: Paragraph 078 / S2.
- class: correctness; safety.
- meaning: The construction preserves `μ_w(R)=2M_w(R)-T(w)>0` as edits approach their targets: strict majority is expressed as a positive integer margin and the construction's response-set obligation is stated.
- alias: None recorded.
- deps: response-set mass; total mass; strict weighted majority; legal plan steps.
- deps-e: E122
- also: F0366

## E189
- term: Immutable candidate configuration
- first: Paragraph 079 / S3.
- class: correctness; safety.
- meaning: Reduction constructs a fresh candidate configuration rather than mutating the current one: an incomplete or illegal attempt cannot corrupt the current published value.
- alias: fresh candidate configuration (Paragraph 079 / S4 dependency wording).
- deps: immutable committed configuration; configuration reducer.
- deps-e: E46, E53
- also: F0097

## E190
- term: Transport/reducer trust separation
- first: Paragraph 079 / S6.
- class: correctness; assumption; scope.
- meaning: Integrity/authentication are separate from the local calculation: advancement depends on the receiver's own calculation rather than trusting the sender, so an authenticated message still must pass local slot, plan and configuration rules.
- alias: None recorded.
- deps: transport integrity; configuration reducer; atomic publication.
- deps-e: E53, E47
- also: F0122
- also-raw: Paragraph 107/S6

## E191
- term: Replanning from committed state
- first: Paragraph 079 / S7.
- class: correctness; recovery; reconfiguration.
- meaning: If committed state changes beneath a plan, the operator computes a fresh plan from the new committed state: a stale candidate has no authority over a different starting configuration. After leader failure, the successor computes the remaining path from the last configuration whose transition completed.
- alias: replanning from last good committed state (Paragraph 079 / S8 heading).
- deps: immutable committed snapshot; bounded planner; refusal.
- also: F0374

## E192
- term: Language-sibling solver/planners
- first: Paragraph 080 / S1.
- class: correctness; scope.
- meaning: Both solver/planners — Java/JML and Rust/Verus — express the same bounded construction: two executable/proof forms of one abstract algorithm.
- alias: None recorded.
- deps: bounded planner; configuration reducer.
- deps-e: E53
- also: F0380

## E193
- term: Bounded candidate search
- first: Paragraph 080 / S2.
- class: correctness; safety.
- meaning: Both planners explore finite candidates and pass every candidate through the reducer: search proposes and the reducer decides legality, making the reducer, not candidate generation, the legality authority.
- alias: None recorded.
- deps: finite operation space; configuration reducer; goal predicate.
- deps-e: E53
- also: F0096
- also: F0367
- also: F0448

## E194
- term: Offline planning
- first: Paragraph 080 / S3.
- class: correctness; pragmatics; reconfiguration.
- meaning: Operator-directed construction happens offline, then the serving leader validates against committed configuration and computes in memory before commitment: plan construction is separated from runtime admission and commitment. The solver constructs the schedule before emission and the leader sends one envelope per recipient.
- alias: offline/pre-emission planning (Paragraph 083 / S1).
- deps: reducer-checked plan; committed configuration; shared reducer.
- deps-e: E04
- also: F0396

## E195
- term: Replacement planning flow
- first: Paragraph 080 / S5.
- class: recovery; correctness; reconfiguration.
- meaning: The leader receives the announcement, constructs and reducer-checks a replacement plan, transmits the operations and the runtime applies the same calculation: the end-to-end order from host trigger to committed membership application. Reincarnation is the same planning problem with the old identity replaced by a fresh identity.
- alias: announce, plan, reduce, transmit and apply (Paragraph 080 / S5 heading).
- deps: join announcement; bounded planner; configuration reducer; ordinary phase-two execution.
- deps-e: E57, E53, E07
- also: F0378
- also: F0400
- also: F0514

## E196
- term: Bounded TLA+ evidence
- first: Paragraph 081 / S2.
- class: correctness; scope.
- meaning: Bounded TLA+ models support ordinary operation, era transition and reincarnation with finite-state evidence, naming the finite model layer separately from theorem proving and code contracts.
- alias: bounded TLA+ protocol evidence (Paragraph 092 / S3).
- deps: ordinary operation; era transition; reincarnation-as-replacement.
- deps-e: E03
- also: F0453
- also: F0457

## E197
- term: Monotone ballot encoding
- first: Paragraph 082 / S1.
- class: correctness; optimization.
- meaning: A host may encode the era/view ballot as a scalar if the encoding preserves a well-founded strict total order, and agreement is independent of wire representation: the mathematical ballot order is separated from its implementation representation.
- alias: None recorded.
- deps: configuration era; leadership view; well-founded order.
- deps-e: E72, E80

## E198
- term: Voter-sequence primary-selection change
- first: Paragraph 082 / S3.
- class: correctness; reconfiguration.
- meaning: If a boundary changes the voter sequence, an unchanged view may select another node, so stable leadership cannot be assumed independently through the transition: this is why an era-changing membership plan needs nomination.
- alias: None recorded.
- deps: primary selection; configuration era transition.
- deps-e: E72
- also: F0161
- also: F0175
- also: F0184

## E199
- term: Compare-and-swap nomination
- first: Paragraph 082 / S5.
- class: correctness; reconfiguration.
- meaning: `Nominate{from,u}` is last in each non-scaling establishing batch; solitary nomination and zero offset are refused; when serving `from`, it publishes `{era',from+u}` using the batch's established era, sharing that era/slot: the leader-preserving view advance is atomically coupled to the membership fold without independently advancing era or slot.
- alias: nomination rider placement (Paragraph 082 / S5 co-name); positive non-wrapping offset (Paragraph 082 / S5 co-name); shared establishing era/slot (Paragraph 082 / S5 co-name); compare-and-swap `from` condition (Paragraph 082 / S8 dependency wording).
- deps: configuration reducer; era–view ballot; establishing batch; current view.
- deps-e: E53, E31
- also: F0388
- status: EXTINCT

## E200
- term: Stale nomination no-op
- first: Paragraph 082 / S8.
- class: correctness; recovery.
- meaning: A new leader committing an old leader's nomination finds the compare-and-swap stale and commits it as a no-op: a rider conditioned on an old serving view cannot move the new leader's view again.
- alias: None recorded.
- deps: compare-and-swap `from` condition; committed operation.

## E201
- term: Leader-eviction nomination exclusion
- first: Paragraph 082 / S9.
- class: correctness; reconfiguration; liveness.
- meaning: A step removing the serving leader names only the era-entering increment rather than a rider re-electing that leader: the next configuration's positive-weight voter sequence no longer contains the old leader.
- alias: None recorded.
- deps: primary selection; leader removal; nomination goal.

## E202
- term: Nomination/quorum-role separation
- first: Paragraph 082 / S11.
- class: correctness; scope.
- meaning: Executable nomination supplies operational leader assignment while the era map supplies adjacent-era discipline: selecting the leader is distinguished from preserving quorum evidence.
- alias: None recorded.
- deps: nomination rider; era follows the log; adjacent-era quorum intersection.
- deps-e: E92, E05
- also: F0099
- also: F0178
- also: F0185

## E203
- term: Schedule view-offset notation
- first: Paragraph 082 / S14.
- class: correctness; scope.
- meaning: At moving boundaries parentheses show rider offsets; at scaling boundaries they show the full leader-preserving voter cycle: two uses of the tables' parenthesised numbers with the same underlying primary-selection rule.
- alias: nomination examples in replacement schedules (Paragraph 082 / S13).
- deps: nomination rider; scaling-boundary view cycle.
- deps-e: E157
- also: F0394
- also-raw: Paragraph 057/Caption
- also-raw: Paragraph 062/Caption

## E204
- term: Three-voter fused nomination plan
- first: Paragraph 083 / S3.
- class: optimization; reconfiguration.
- meaning: The three-voter schedule has no scaling boundary, so its nomination riders accompany both era transitions within the fused reconfiguration round: the general Fuse and nomination rules applied to the two-era example.
- alias: None recorded.
- deps: three-voter schedule; nomination rider; Fuse envelope.
- deps-e: E24

## E205
- term: Five-voter scaled Fuse plan
- first: Paragraph 083 / S4.
- class: optimization; correctness; reconfiguration.
- meaning: The five-voter schedule fuses unit-mass batches, while exact-scaling boundaries use the leader-preserving view changes: its scaling-boundary leadership arithmetic is distinguished from nomination on membership-changing batches.
- alias: None recorded.
- deps: five-voter schedule; exact scaling; primary selection.
- deps-e: E101

## E206
- term: Announcement/consensus-round separation
- first: Paragraph 084 / S2.
- class: scope; optimization; recovery.
- meaning: The join request is a client-side trigger, not an additional consensus round among survivors: host discovery is kept outside the measured replication exchange, and the announcement is not an epidemic synchronisation protocol.
- alias: join announcement scope (Paragraph 087 / S3, Paragraph 109 / S3); admission request, not consensus (Paragraph 087 / S3 heading).
- deps: join announcement; ordinary consensus round.
- deps-e: E57
- also: F0411
- also: F0417
- also: F0521

## E207
- term: Client/replication budget separation
- first: Paragraph 084 / S4.
- class: optimization; scope; historical explanation.
- meaning: Ordinary consensus likewise counts leader replication separately from the client request: this justifies excluding the join announcement from the leader-to-replica round count by analogy with ordinary request accounting.
- alias: None recorded.
- deps: client request; leader replication round.

## E208
- term: Committed-era join fence
- first: Paragraph 086 / S2.
- class: correctness; recovery; safety.
- meaning: Before its engine sees a message, the replacement must know an era the cluster has committed: the fresh node needs a committed configuration reference before participating in protocol processing, and a node joining through this path reaches its first fence at the cluster's current era after seeing a commit.
- alias: None recorded.
- deps: committed configuration; era follows the log.
- deps-e: E92
- also: F0438
- also: F0515

## E209
- term: Stateless fresh-identity restart
- first: Paragraph 086 / S3.
- class: recovery; assumption.
- meaning: A reincarnated replica resumes without prior state: state acquisition is motivated rather than old-state recovery.
- alias: None recorded.
- deps: fresh identity; old-identity fence.
- deps-e: E19, E77
- also: F0415
- also: F0519

## E210
- term: Join-path evidence
- first: Paragraph 086 / S6.
- class: correctness; scope.
- meaning: The extended version gives the full join construction, worked scenarios and kernel-checked safety conditions; explicit-message tests pin the concrete announcement/reply/stream exchange.
- alias: join-path executable evidence (Paragraph 109 / S4).
- deps: join announcement; committed-era fence.
- deps-e: E57
- also: F0522

## E211
- term: Join-witness list
- first: Paragraph 086 / S7.
- class: recovery; pragmatics; correctness.
- meaning: Every recipient records the sender on an operator-visible witness list, but only the leader acts on it: nodes needing state are tracked while admission/state-stream decisions stay with the leader.
- alias: witness list (Paragraph 086 / S7, Paragraph 088 / S5 dependency wording).
- deps: quorum family; join path.
- also: F0422
- also: F0425

## E212
- term: Active join initiation
- first: Paragraph 087 / S1.
- class: recovery; pragmatics.
- meaning: A node outside the cluster does not wait for the cluster to contact it: the replacement must begin discovery/admission itself.
- alias: None recorded.
- deps: fresh identity; surviving contact configuration.
- deps-e: E19
- also: F0416
- also: F0519

## E213
- term: Advertised frontier
- first: Paragraph 087 / S2.
- class: recovery; correctness.
- meaning: At startup the node announces its wish to join and carries its frontiers over authenticated transport: the announcement requests admission and provides the position from which state transfer can begin.
- alias: None recorded.
- deps: fresh identity; transport authentication; log frontier.
- deps-e: E19, E67
- also: F0423
- also: F0432
- also: F0520

## E214
- term: Committed era/membership response
- first: Paragraph 087 / S5.
- class: correctness; safety; recovery.
- meaning: Every node hearing the request responds with its locally committed `(era,membership)` pair; committed-only era advancement means an honest response cannot name an uncommitted era.
- alias: None recorded.
- deps: committed configuration; era succession; join announcement.
- deps-e: E79, E57
- also: F0420

## E215
- term: Maximum-era join adoption
- first: Paragraph 087 / S6.
- class: correctness; recovery; liveness.
- meaning: The joiner adopts the greatest reported era and its membership and persists changed adoptions: it selects the freshest reported committed fence.
- alias: None recorded.
- deps: committed era/membership responses; asynchronous loss; durable host storage.
- also: F0421

## E216
- term: Announcement retransmission
- first: Paragraph 087 / S6.
- class: correctness; recovery; liveness.
- meaning: The joiner retransmits requests with current frontiers: this retransmission supplies reliability without a separate discovery protocol and keeps state acquisition moving after a leader change.
- alias: None recorded.
- deps: committed era/membership responses; asynchronous loss; durable host storage.
- also: F0425
- also: F0514

## E217
- term: Exhaustive known-contact announcement
- first: Paragraph 087 / S7.
- class: correctness; liveness; recovery.
- meaning: Because the joiner never assumes it has heard the latest era, it sends to every known node: one response is never treated as proof that no newer committed era exists.
- alias: None recorded.
- deps: join contact configuration; maximum-era adoption.
- deps-e: E58

## E218
- term: Ordinary-path state acquisition stream
- first: Paragraph 088 / S2.
- class: correctness; recovery.
- meaning: The leader replays the journal suffix from the advertised frontier in order through ordinary accept, then streams subsequent phase-two and commit messages; there is no witness-specific accept path, so the standby receives the same ordered operations and guards as an ordinary replica.
- alias: safe state stream (Paragraph 086 / S7); standby stream (dependency wording, Paragraph 112 / S2); state-acquisition stream (Paragraph 109 / S4 dependency wording).
- deps: advertised frontier; replicated log; ordinary phase-two execution; per-slot fold.
- deps-e: E213, E11, E07, E52
- also: F0413
- also: F0432
- also: F0520
- also: F0532
- also: F0290

## E219
- term: Volatile witness state
- first: Paragraph 088 / S4.
- class: recovery; liveness; correctness.
- meaning: The witness list is volatile, so a successor leader needs another announcement: leader-local streaming knowledge is reconstructed without treating it as committed membership.
- alias: None recorded.
- deps: join-witness list; announcement retransmission; successor leader.
- deps-e: E211, E216
- also: F0426

## E220
- term: Witness-to-member transition
- first: Paragraph 088 / S5.
- class: correctness; optimization; recovery.
- meaning: Once a committed batch makes the witness a member, nodes remove its witness entry: standby streaming ends after committed admission while ordered application is preserved during the transition window.
- alias: None recorded.
- deps: committed membership operation; deduplication; witness list.
- deps-e: E93, E211

## E221
- term: Duplicate delivery suppression
- first: Paragraph 088 / S5.
- class: correctness; optimization; recovery.
- meaning: Duplicate voter/witness delivery before removal is deduplicated and only wastes I/O: duplicate suppression is separated from core protocol specification.
- alias: request deduplication boundary (Paragraph 105 / S7 — related, kept distinct, see deduplication map).
- deps: committed membership operation; deduplication; witness list.
- deps-e: E93, E211
- also-raw: Paragraph 111/S2

## E222
- term: Promise-limited phase-two acceptance
- first: Paragraph 089 / S3.
- class: correctness; scope.
- meaning: A minority replica that missed new-leadership phase one accepts phase two if it has accepted nothing higher; the leader earned its sending authority through ordinary quorum phase one. Streamed operations are accepted under these guards without replacing leader authority.
- alias: ballot promise guard (dependency wording, Paragraph 089 / S3).
- deps: ballot promise guard; phase-one quorum authority.
- deps-e: E222
- also: F0263
- also: F0357

## E223
- term: Atomic era/view transition
- first: Paragraph 089 / S5.
- class: correctness; reconfiguration.
- meaning: After processing a fused slab whose era/view ballot increments, leader commit implies replicas have promised the new ballot; replicas are then in the new configuration era with matching view numbers: the configuration/leadership result of the committed fused transition.
- alias: None recorded.
- deps: tail-promise fencing; nomination rider; committed membership operation.
- deps-e: E176, E93
- also: F0388
- also: F0430

## E224
- term: Contiguous state-acquisition suffix
- first: Paragraph 089 / S6.
- class: correctness; recovery.
- meaning: Extending a log by the in-order contiguous suffix reconstructs the leader's prefix: the standby receives exactly the missing ordered operations.
- alias: state acquisition through committed suffix (Paragraph 108 / S6); in-order suffix (Paragraph 089 / S7 dependency wording).
- deps: replicated log; advertised frontier; next-slot order.
- deps-e: E11, E213
- also: F0517
- also: F0520

## E225
- term: Committed membership operations in state stream
- first: Paragraph 089 / S7.
- class: correctness; reconfiguration; recovery.
- meaning: The in-order suffix includes the cluster membership operations selected by the leader: the standby computes the same membership history as ordinary members.
- alias: None recorded.
- deps: contiguous suffix; configuration reducer.
- deps-e: E53
- also: F0434

## E226
- term: Witness accept-history reconstruction
- first: Paragraph 089 / S10.
- class: correctness; recovery.
- meaning: Streamed acceptances and induced promise floor make the witness's accept history equivalent to the leader's: the witness gains not only values but also the acceptance/promise state needed at promotion.
- alias: None recorded.
- deps: ordinary accept path; tail-promise fencing.
- deps-e: E176
- also: F0435

## E227
- term: Leader-matching promotion fence
- first: Paragraph 089 / S11.
- class: correctness; recovery.
- meaning: The witness promotes with its promise floor at the leader's view: the ballot floor accompanying voting promotion is identified.
- alias: None recorded.
- deps: witness accept-history reconstruction; era–view ballot.
- deps-e: E226, E31

## E228
- term: State-transfer cost
- first: Paragraph 089 / S14.
- class: liveness; optimization; pragmatics.
- meaning: The process duration is governed by data synchronisation: replacement duration is separated from the fused consensus round.
- alias: None recorded.
- deps: state acquisition before voting; log snapshots.
- deps-e: E21

## E229
- term: Background snapshot optimisation
- first: Paragraph 089 / S14.
- class: liveness; optimization; pragmatics.
- meaning: The cost of data synchronisation can be reduced using background log snapshots to stable storage: a standard transfer optimisation outside planner arithmetic.
- alias: None recorded.
- deps: state acquisition before voting; log snapshots.
- deps-e: E21

## E230
- term: Exhaustive public-transition evidence
- first: Paragraph 090 / S3.
- class: correctness; safety.
- meaning: Exhaustive Rust matrices cover finite message-branch relations and assert state, messages, effects and safety conditions, checking complete declared branch relations rather than selected examples; all branches in those finite relations are exercised.
- alias: exhaustive branch coverage (Paragraph 090 / S4).
- deps: total guarded input handling; public transition interface.
- deps-e: E170
- also: F0445
- also: F0488
- also: F0539

## E231
- term: Generated reducer/planner stream evidence
- first: Paragraph 090 / S5.
- class: correctness; safety.
- meaning: Generated streams cover hundreds of legal and illegal sequences, independently check the mass rule and exercise the production quorum gate and fold: complete and refused operation sequences are exercised and weighted arithmetic is independently evaluated.
- alias: None recorded.
- deps: configuration reducer; strict weighted majority; quorum gate.
- deps-e: E53, E122, E95
- also: F0539

## E232
- term: Bounded planner grid evidence
- first: Paragraph 091 / S1.
- class: correctness.
- meaning: Exhaustive solver tests cover three- and five-member weight grids: finite exhaustive checks of plan construction.
- alias: None recorded.
- deps: bounded planner; weighted configuration.
- deps-e: E71
- also: F0450
- also: F0489

## E233
- term: Finite configuration-pair domain
- first: Paragraph 091 / S2.
- class: correctness; scope.
- meaning: Weights `{1,2}` give 8 three-identity configurations and 64 ordered pairs, or 32 five-identity configurations and 1,024 ordered pairs: exactly which start/target pairs the exhaustive tests enumerate.
- alias: None recorded.
- deps: fixed identities; bounded weights; ordered start/target pair.
- also: F0450

## E234
- term: Reducer-checked plan acceptance predicate
- first: Paragraph 091 / S3.
- class: correctness; safety; reconfiguration.
- meaning: For each pair, the emitted path must reduce legally, reach its target and preserve required leader and era conditions: the properties checked for every constructed plan.
- alias: None recorded.
- deps: configuration reducer; goal predicate; nomination; era succession.
- deps-e: E53, E79
- also: F0450

## E235
- term: Exhaustive planner-pair verification
- first: Paragraph 091 / S4.
- class: correctness; safety.
- meaning: Both complete finite grids must satisfy those properties: the test claim is universal over the declared finite domains.
- alias: None recorded.
- deps: finite configuration-pair domain; plan acceptance predicate.
- deps-e: E233

## E236
- term: Layered Lean solver evidence
- first: Paragraph 092 / S1.
- class: correctness; safety.
- meaning: Lean checks weighted-majority intersection, distance-two sharpness, Synod/era agreement and reincarnation/telescoping lemmas: the enumerated mathematical results supporting the solver/planner and Fuse claims.
- alias: None recorded.
- deps: strict weighted majority; conditional agreement; reincarnation-as-replacement; Fuse evidence.
- deps-e: E122, E03
- also: F0101
- also: F0245
- also: F0259
- also: F0265
- also: F0295
- also: F0352

## E237
- term: Conditional formal results
- first: Paragraph 092 / S2.
- class: correctness; assumption; scope.
- meaning: Each theorem states its hypotheses explicitly: quorum, history, era and identity premises stay attached to their conclusions, and the theorems state their history invariants explicitly.
- alias: None recorded.
- deps: formal theorem statements.
- also: F0486

## E238
- term: Reproducible fault-run record
- first: Paragraph 093 / S2.
- class: correctness; pragmatics.
- meaning: Every run reports its checker verdict, successful operation count and exact faults: the evidence recorded for each experiment.
- alias: None recorded.
- deps: Maelstrom harness.
- also: F0454

## E239
- term: Public proof/test documentation
- first: Paragraph 093 / S3.
- class: correctness; scope.
- meaning: The extended version states theorem/test hypotheses and reproduction commands: the assumptions and procedures for checking the artefacts are exposed.
- alias: None recorded.
- deps: formal theorems; executable tests.
- also: F0457
- also: F0298

## E240
- term: Leader-independent client ingress
- first: Paragraph 096 / S2.
- class: pragmatics; scope.
- meaning: Clients reach the service through an ordinary load balancer at any member: this describes client routing, not reconfiguration plan ingress.
- alias: None recorded.
- deps: service members; load balancer.

## E241
- term: Client forwarding budget
- first: Paragraph 096 / S3.
- class: optimization; pragmatics.
- meaning: Leader contact takes one round trip; follower contact adds a one-way forwarding leg before the contacted node answers the commit: ordinary client-request latency, excluded from the solver's one-round replication budget.
- alias: None recorded.
- deps: client request; leader forwarding; commit.

## E242
- term: Optional leader-aware routing
- first: Paragraph 096 / S4.
- class: pragmatics; optimization; correctness.
- meaning: Correctness does not require leader-aware routing; learning the leader trades some latency for random-assignment availability: a deployment optimisation unrelated to nomination arithmetic.
- alias: None recorded.
- deps: client ingress; leader identity.

## E243
- term: Replicated configuration authority
- first: Paragraph 097 / S1.
- class: historical explanation; scope.
- meaning: Lamport/Malkhi/Zhou's configuration authority and Vertical Paxos's auxiliary configuration master precede this use of consensus for small state: related uses of committed configuration state. Reconfigurable state machines change configuration through executed commands, whereas Vertical Paxos commits configurations to an auxiliary master that determines acceptors.
- alias: configuration authority (Paragraph 099 / S1).
- deps: replicated log; committed configuration.
- deps-e: E11
- also: F0470
- also-raw: Paragraph 100/S2

## E244
- term: In-memory ordinary replication
- first: Paragraph 101 / S8.
- class: pragmatics; optimization; scope.
- meaning: The design combines application-owned small state, volatile normal-path replication and fresh-identity replacement with overlapping quorums; the demonstration keeps protocol state in quorum memory without agreement-path fsync.
- alias: volatile protocol state in quorum memory (Paragraph 107 / S1 wording); quorum memory (dependency wording, Paragraph 112 / S1).
- deps: weighted configuration; identity nonreuse; quorum intersections.
- deps-e: E71, E68
- also: F0531
- also: F0518
- also-raw: Paragraph 107/S1
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## E245
- term: Formal host-assumption boundary
- first: Paragraph 102 / S2.
- class: assumption; correctness; scope.
- meaning: The Lean formalism's construction presupposes the host obligations: it identifies where identity/crash assumptions enter the formal model.
- alias: None recorded.
- deps: Lean formalism; identity nonreuse.
- deps-e: E68
- also: F0298
- also-raw: Paragraph 038/S6

## E246
- term: Host lifecycle artefacts
- first: Paragraph 102 / S3.
- class: pragmatics; scope.
- meaning: Accompanying Rust and Zig code demonstrates mechanisms for meeting the host obligations: executable examples of the host boundary.
- alias: None recorded.
- deps: host identity lifecycle.
- deps-e: E09
- also-raw: Paragraph 107/S8

## E247
- term: Algorithm/artefact scope
- first: Paragraph 102 / S4.
- class: scope.
- meaning: The code supplements Lean to explain UVR and is not offered as an authoritative reference implementation: executable artefacts communicate the abstract algorithm.
- alias: None recorded.
- deps: UVR algorithm; Lean formalism.

## E248
- term: Public-path evidence
- first: Paragraph 103 / S3.
- class: correctness.
- meaning: Executable tests exercise corresponding public transitions, connecting operational obligations to executable checks; the core solver and public-path tests cover reconfiguration schedules beyond the demonstration.
- alias: bounded planner and public-path evidence (Paragraph 112 / S9); public-path tests (Paragraph 112 / S9 wording).
- deps: public protocol transitions; operational history correspondence.
- deps-e: E133
- also: F0539

## E249
- term: Bounded replacement examples
- first: Paragraph 104 / S1.
- class: scope; reconfiguration; recovery.
- meaning: The concrete schedules each replace one voter in a three- or five-voter configuration: the scope of the two concrete planner schedules.
- alias: None recorded.
- deps: three/five-voter tables.
- also: F0280
- also: F0311

## E250
- term: Repeated reincarnation-as-replacement
- first: Paragraph 104 / S4.
- class: recovery; reconfiguration; safety.
- meaning: Fresh identities permit repeated replacement provided each committed boundary preserves the invariant: repeated rolling replacement as repeated committed legal transitions.
- alias: per-boundary invariant (Paragraph 104 / S4 co-name).
- deps: identity nonreuse; adjacent-era quorum intersection; committed membership operation.
- deps-e: E68, E05, E93
- also: F0180
- also: F0524

## E251
- term: Service consistency composition
- first: Paragraph 105 / S2.
- class: correctness; scope.
- meaning: Service-level linearisability combines per-slot agreement with ordered execution, read semantics and operation/log mapping: protocol agreement is separated from application-visible linearisability.
- alias: None recorded.
- deps: per-slot agreement; ordered log application; application reads/operations.
- deps-e: E83, E12

## E252
- term: Request deduplication boundary
- first: Paragraph 105 / S7.
- class: historical explanation; scope.
- meaning: van Renesse, Schiper and Schneider describe duplicate suppression but omit it from protocol specifications: service duplicate handling is distinguished from core protocol specification.
- alias: None recorded.
- deps: client requests.
- also: F0500
- also: F0426

## E253
- term: Application request semantics
- first: Paragraph 105 / S8.
- class: pragmatics; scope.
- meaning: Applications may use VRR numbered requests/cached replies or define safely repeatable operations: the application choice for operation deduplication/repetition.
- alias: None recorded.
- deps: application operations; VRR client protocol.
- also-raw: Paragraph 111/S2

## E254
- term: Fixed-host reincarnation example
- first: Paragraph 106 / S1.
- class: scope; pragmatics; recovery.
- meaning: The demonstration is an advisory-lock service on five hosts with crash reincarnation: the application instance of identity replacement on a fixed host topology.
- alias: None recorded.
- deps: reincarnation-as-replacement.
- deps-e: E03
- also: F0116
- also: F0523
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## E255
- term: Whole-cluster loss scope
- first: Paragraph 108 / S7.
- class: scope; recovery; pragmatics.
- meaning: Total cluster loss forfeits quorum-memory state; an operator must not bootstrap an empty replacement while old leases may remain live: the availability/durability boundary and application safety caution.
- alias: None recorded.
- deps: quorum memory; live leases.
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## E256
- term: Replacement versus resizing scope
- first: Paragraph 110 / S5.
- class: scope; reconfiguration.
- meaning: Arbitrary cluster resizing is a different scenario from five-host replacement: preserving host count through replacement is separated from changing cluster size.
- alias: None recorded.
- deps: reconfiguration target.
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## E257
- term: Crash/recovery unstable quorum
- first: Paragraph 113 / S2.
- class: historical explanation; recovery; safety.
- meaning: A majority can acknowledge an operation later forgotten through crash/recovery: the failure addressed by DCR and CSR, contrasting with UVR's identity/configuration state.
- alias: None recorded.
- deps: quorum acknowledgement; crash recovery.
- also: F0542
- also: F0036

## E258
- term: Invariant/evidence scope separation
- first: Paragraph 115 / S3.
- class: correctness; scope; safety.
- meaning: The loop-invariant technique explains executable induction but is not by itself a proof of the entire distributed system: per-slot preservation/termination is separated from the protocol-history and quorum evidence.
- alias: None recorded.
- deps: repetitive construct; conditional agreement; quorum evidence.
- deps-e: E33
- also: F0331
- also: F0549

## E259
- term: Abstract plan, rider and Fuse framing
- first: `paper/paper.tex:46-49`, `16af052` (not yet in the paragraph corpus).
- class: reconfiguration; safety.
- meaning: The abstract frames the mechanism: the planner constructs reducer-checked reconfiguration plans whose adjacent eras preserve crash-consistent quorums and whose nomination riders advance the view to retain a stable leader; each replica applies the plan using the normal VR phase-two protocol; a Fuse envelope replicates the bounded plan in one consensus round trip while the stable leader uses casting votes to avoid a pipeline stall.
- alias: re-expresses **Reducer-checked plan** (E04), **Adjacent-era quorum intersection** (E05), **Nomination rider** (E06), **Ordinary phase-two execution** (E07), **Leader casting vote** (E08), **One-round reconfiguration budget** (E25) and **Bounded Fuse envelope** (E26) - the abstract-level framing of the same ideas.
- deps: reducer-checked plan; adjacent-era quorum intersection; nomination rider; Fuse envelope.
- deps-e: E04, E05, E24

## E260
- term: Artefact enumeration
- first: `paper/paper.tex:53-55`, `16af052` (not yet in the paragraph corpus).
- class: scope.
- meaning: The accompanying artefacts are Java/OpenJML and Rust/Verus solver/planners, a Rust implementation of UVR, a formal specification written in Lean 4 with its safety theorem checked, bounded TLA+ models, and a Maelstrom fault injection harness.
- alias: re-expresses **Layered solver evidence** (E10), **Language-sibling solver/planners** (E192), **Bounded TLA+ evidence** (E196) and **Executable reducer and integrated fault evidence** (E62, the Maelstrom layer).
- deps: language-sibling solver/planners; bounded TLA+ evidence; layered solver evidence.
- deps-e: E192, E196, E10

## E261
- term: Turner theory and UVR construction split
- first: `paper/paper.tex:106-107`, `16af052` (not yet in the paragraph corpus).
- class: historical explanation; scope.
- meaning: Turner supplies the UPaxos quorum and agreement theory. UVR adds the constructive planner, the nomination rider and fused execution. The sentence divides the contribution between external theory and UVR's three constructions.
- alias: re-expresses **UPaxos proof basis** (E30) for the Turner half and **Planner** (E43), **Nomination rider** (E06) and **Fuse envelope** (E24) for the UVR half; the dataset phrases the same attribution at Paragraph 114 / S2 ("adds constructive solver, nomination rider and fused wire execution").
- deps: UPaxos proof basis; planner; nomination rider; Fuse envelope.
- deps-e: E30, E43, E24
- also: F0547

## E262
- term: Repetitive-construct proof organisation
- first: `paper/paper.tex:108`, `16af052` (not yet in the paragraph corpus).
- class: correctness.
- meaning: The ballot pairs configuration era with VR view, and Dijkstra's repetitive construct organises the proof that each packed operation preserves the protocol invariant.
- alias: re-expresses **Era-view ballot** (E31), **Repetitive construct** (E33), **Per-slot invariant preservation** (E55) and **Loop invariant** (E166).
- deps: era-view ballot; repetitive construct; per-slot invariant preservation.
- deps-e: E33, E55

## E263
- term: Multi-consensus ballot correspondence
- first: `paper/paper.tex:126`, `de03668` (not yet in the paragraph corpus).
- class: historical explanation; correctness.
- meaning: Van Renesse et al. relate Viewstamped Replication, Paxos and Zab under a common multi-consensus abstraction, explicitly identifying the VSR view with the Paxos ballot and the VSR view identifier with the ballot number.
- alias: None recorded (new concept). Cross-reference: the same source is recorded for a different claim at **Request deduplication boundary** (E252).
- deps: era-view ballot; ballot/configuration correspondence.
- deps-e: E115

## E264
- term: Lexicographic Paxos ballot permission
- first: `paper/paper.tex:127`, `de03668` (not yet in the paragraph corpus).
- class: historical explanation.
- meaning: Lamport permits a Paxos ballot number to be a lexicographically ordered pair of an integer and a proposer identity.
- alias: None recorded (new concept). Related: **Era-view ballot** (E31) and **Monotone ballot encoding** (E197) record UVR's own pair and its encoding.
- deps: era-view ballot.

## E265
- term: Term requirements
- first: `paper/paper.tex:128`, `de03668` (not yet in the paragraph corpus).
- class: historical explanation; correctness.
- meaning: Howard and Mortier compare Paxos and Raft and state the term requirements: total order, disjoint allocation between servers and the availability of a fresh greater term.
- alias: None recorded (new concept). Related: **Agreement ballot/order and quorum premises** (E126) records the corresponding UVR-side order premises.
- deps: era-view ballot.

## E266
- term: Turner era/counter/owner ballots
- first: `paper/paper.tex:129`, `de03668` (not yet in the paragraph corpus).
- class: historical explanation; correctness.
- meaning: Turner extends this construction to dynamically reconfigurable Paxos with lexicographically ordered ballots carrying era, counter and owner.
- alias: None recorded (new concept). Related: **UPaxos proof basis** (E30) and **Phase-one and phase-two evidence** (E34) record Turner's era associations; **Era-view ballot** (E31) records UVR's pair.
- deps: configuration era; era-view ballot.
- deps-e: E72

## E267
- term: VR/Paxos two-phase identification
- first: `paper/paper.tex:130`, `de03668` (not yet in the paragraph corpus).
- class: historical explanation.
- meaning: Michael et al. identify the normal-operation and view-change exchanges of VR with the two phases of Paxos.
- alias: None recorded (new concept). Related: **Phase-one and phase-two evidence** (E34) records the Paxos phases; **Ordinary VRR view change** (E84) records the view-change exchange.
- deps: phase-one and phase-two evidence.
- deps-e: E34

## E268
- term: Ballot correspondence synthesis
- first: `paper/paper.tex:131`, `de03668` (not yet in the paragraph corpus).
- class: correctness; historical explanation.
- meaning: The careful ballot construction in UVR draws these relations together: the lexicographically ordered (era, view) pair preserves the Paxos ballot discipline, carries Turner's configuration era, and retains VR techniques for deterministic leadership rotation, view change after leader failure and state synchronisation.
- alias: None recorded (new concept). Draws together **Multi-consensus ballot correspondence** (E263), **Lexicographic Paxos ballot permission** (E264), **Term requirements** (E265), **Turner era/counter/owner ballots** (E266) and **VR/Paxos two-phase identification** (E267); the pair itself is **Era-view ballot** (E31).
- deps: era-view ballot; multi-consensus ballot correspondence; lexicographic Paxos ballot permission; term requirements; Turner era/counter/owner ballots; VR/Paxos two-phase identification.
- deps-e: E263, E264, E265, E266, E267

## E269
- term: Replacement admission and authority sequence
- first: `paper/paper.tex:269-271`, `16af052` (not yet in the paragraph corpus).
- class: recovery; correctness.
- meaning: The leader uses the committed host-to-identity association to choose the old identity and constructs a replacement plan; the fresh identity joins at zero weight and receives the ordered log suffix as a standby; it acquires voting authority only when committed reconfiguration gives it positive weight, and the old identity remains crash-stopped.
- alias: re-expresses **Host-to-identity association** (E90), **Zero-weight replacement admission** (E20), **State acquisition before voting** (E21), **Committed voting authority** (E78) and **Contiguous state-acquisition suffix** (E224).
- deps: host-to-identity association; zero-weight replacement admission; committed voting authority.
- deps-e: E90, E20, E78

## E270
- term: Weight-before-removal replacement ordering
- first: `paper/paper.tex:273`, `16af052` (not yet in the paragraph corpus).
- class: reconfiguration; safety.
- meaning: The plan withdraws the old identity's weight before removing it and grants the replacement's weight through unit-mass operations.
- alias: re-expresses **Zero-weight leave** (E98, "voting mass is withdrawn before the identity leaves the configuration"), **Unit-mass decrement** (E100), **Unit-mass increment** (E99), **Unit-mass change** (E142) and **Old-identity retirement** (E146).
- deps: unit-mass change; zero-weight leave; old-identity retirement.
- deps-e: E142, E98, E146
- also-raw: Paragraph 033/Row

## E271
- term: NOMINATE command row and alphabet extension
- first: `paper/paper.tex:304-307, 311-313, 326`, `16af052` (not yet in the paragraph corpus).
- class: reconfiguration; correctness.
- meaning: The command alphabet adds or removes members, changes integer voting weights and carries nomination riders; the NOMINATE row takes the current view and a positive offset and advances the view without changing membership, era or slot, and a zero or wrapping offset is refused; the caption adds that the nomination rider shares its carrier's slot and era.
- alias: re-expresses **Reconfiguration operation alphabet** (E23), **Nomination rider** (E06), **Compare-and-swap nomination** (E199), **Least leader-preserving view offset** (E81) and **Schedule view-offset notation** (E203).
- deps: nomination rider; reconfiguration operation alphabet; least leader-preserving view offset.
- deps-e: E23, E81
- also: F0341
- also: F0386
- status: EXTINCT

## E272
- term: Solve-to-plan capability (abstract)
- first: User terminology ruling, 2026-12-28 (not a paper sentence).
- class: terminology; scope.
- meaning: UVR can solve to create a reconfiguration plan. This is a capability statement in any language: a legal plan can be constructed for a requested membership or leadership goal. It says nothing about how a plan is found, in which language, or whether construction happens offline, online or inline.
- alias: the abstract reading of the paper's "solver"; distinct from the concrete planner (E43, E194, E195), which is one implementation of this capability.
- deps: reconfiguration operation alphabet (E23).

## E273
- term: Abstract fold over the configuration structures
- first: User terminology ruling, 2026-12-28 (not a paper sentence).
- class: terminology; mathematical structure.
- meaning: Abstractly, the plan is folded over the abstract configuration structures to produce the solution. The fold is the mathematical shape of consuming a plan, independent of any implementation. It is distinct from the concrete reducer, which is one imperative encoding of this fold.
- alias: the abstract reading of the fold in **Per-slot fold** (E52) and **Configuration reducer** (E53); not merged with either, since those name the concrete mechanism.
- deps: solve-to-plan capability (E272).

## E274
- term: Concrete reducer (imperative fold-left)
- first: User terminology ruling, 2026-12-28, implemented in `solver/UvrSolver.java` and mirrored in `solver-verus/src/lib.rs`.
- class: terminology; implementation.
- meaning: The reducer is this implementation's concrete fold: an explicit iterative fold-left over the operation array, written imperatively because the prover carries explicit loops with invariants and termination measures rather than an abstract fold combinator. It validates each operation's legality, computes the resulting configuration and the independent era, slot and view counters, and stops at the first illegal operation with the remaining tail named. It serves both as the planner's legality oracle and as the runtime application calculation: a host applies a returned plan by running the same reducer.
- alias: sharpens **Configuration reducer** (E53) and **Shared proposal/commit reducer** (E61) with the abstract/concrete split; not a new mechanism.
- deps: abstract fold (E273); reconfiguration operation alphabet (E23).

## E275
- term: Concrete planner (bounded candidate construction)
- first: User terminology ruling, 2026-12-28, implemented in `solver/UvrPlanner.java` and mirrored in `solver-verus/src/planner.rs`.
- class: terminology; implementation.
- meaning: The planner is the concrete path-finding half of the solve capability: it constructs bounded candidate paths for the goals add, remove, move leader and replace, runs the reducer over every candidate, and returns a candidate only when the reducer consumes it fully and reaches the goal. An empty result means no legal plan exists in the bounded searched space, never a guess. Offline, online and inline use is one algorithm.
- alias: sharpens **Planner** (E43), **Offline planning** (E194) and **Replacement planning flow** (E195) with the abstract/concrete split; not a new mechanism.
- deps: solve-to-plan capability (E272); concrete reducer (E274).

## E276
- term: Solver as the planner-plus-reducer composite
- first: User terminology ruling, 2026-12-28 (not a paper sentence).
- class: terminology; disambiguation.
- meaning: Where this implementation says "solver", the mechanism is the composite of the planner, which finds the path, and the reducer, which validates and applies it. There is no third mechanism behind the word. The paper's unqualified "solver" is the abstract capability of E272; the code's solver is this composite.
- alias: none; the composite reading of **Layered solver evidence** (E10) and **Executable solver evidence** (E59) follows from this split.
- deps: concrete planner (E275); concrete reducer (E274).

## E277
- term: Solve versus apply distinction
- first: User terminology ruling, 2026-12-28 (not a paper sentence).
- class: terminology; scope.
- meaning: "Can it be solved" and "has it been applied" are different questions with different evidence. Solving is the planner constructing a candidate and the reducer validating it; applying is the reducer computing the actual resulting configuration and the host running that calculation. A plan that solves has not thereby updated anything.
- alias: none; governs how **Reducer-checked plan** (E04) and **Reducer-checked plan acceptance predicate** (E234) should be read.
- deps: solve-to-plan capability (E272); concrete reducer (E274).

# Retired concepts - EXTINCT

Not part of the design. Records are kept for provenance only:
no dependency resolves to them, no fragment maps to their codes,
and the fragments file cites them with the ` [EXTINCT]` marker.
Every retired record's last field is `- status: EXTINCT`.

## E06
- term: Nomination rider
- first: Paragraph 000 / S5.
- class: safety; reconfiguration.
- meaning: UVR adds one reconfiguration operation that advances the view at an era boundary so deterministic leadership is retained when the voter sequence changes; it shares its carrier operation's era. Leader assignment becomes part of the committed membership transition without crash-driven view change.
- alias: nomination at an era boundary (Paragraph 018 / S6); planner-emitted nomination rider (Paragraph 025 / S8); stable-leader plan (Paragraph 057 / Caption S1); stable-leader nomination (Paragraph 062 / Caption S1); nomination-enabled leadership movement (Paragraph 026 / S2); nomination (Paragraph 020 / S3 wording).
- deps: weighted configuration; quorum families; view-based primary selection. (EXTINCT)
- also: F0051
- also: F0099
- also: F0146
- also: F0158
- also: F0175
- also: F0184
- also: F0341
- also: F0385
- also: F0547
- also-raw: Paragraph 062/Caption
- also-raw: Paragraph 071/Invariant
- status: EXTINCT

# Supplementary concepts

Vocabulary the design documentation and the decision rulings name and the
paper's sentence extraction did not promote. The abstract/concrete split is
recorded as `relation:` so no conflation survives a flat-file search. The
rule the concrete records carry: this repository's Planner and Reducer are
the shape of one example, not a specification of UVR.

## T01
- term: Solver
- first: "abstract and concrete names", 2026-12-28
- source: decision ruling, ses_d4313b84fffeYxuZFu36CApLEc_vanilla-rust-verus-ladder.md:49–53; docs/solver-c-abi.md:21
- class: abstract mechanism
- meaning: UVR, in the abstract, has a Solver that makes a solution. Planning is a simulation with zero side effects; the actual state bump happens only at the commit-side upcall.
- relation: implemented concretely as the Planner (T03) in this example
- deps: fold (T02)

## T02
- term: fold
- first: "abstract and concrete names", 2026-12-28
- source: decision ruling, ses_d4313b84fffeYxuZFu36CApLEc_vanilla-rust-verus-ladder.md:49–53; docs/solver-c-abi.md:21
- class: abstract mechanism
- meaning: The fold consumes the Solver's solution at runtime; only a successful fold lets the host apply the reconfiguration and bump its durable state.
- relation: implemented concretely as the Reducer (T04) in this example
- deps: Solver (T01)

## T03
- term: Planner
- first: "the concrete example is not a specification of UVR", 2026-12-28
- source: decision ruling, ses_d4313b84fffeYxuZFu36CApLEc_vanilla-rust-verus-ladder.md:54–61; docs/solver-c-abi.md:30
- class: concrete component
- meaning: The component of this example's C API that produces the solution, in the solver role. Every candidate it considers is checked by the fold engine; the Planner decides no legality on its own.
- relation: concrete example of Solver (T01); the Planner's internal use of the fold is an implementation detail of this example, not a specification of UVR
- deps: Reducer (T04)

## T04
- term: Reducer
- first: "the concrete example is not a specification of UVR", 2026-12-28
- source: decision ruling, ses_d4313b84fffeYxuZFu36CApLEc_vanilla-rust-verus-ladder.md:54–61; docs/solver-c-abi.md:32
- class: concrete component
- meaning: The component of this example's C API that performs the fold, in the fold role; it runs the same fold engine the Planner checks candidates with.
- relation: concrete example of fold (T02); not a specification of UVR
- deps: fold (T02)

## T05
- term: solution
- first: line 31
- source: docs/solver-c-abi.md:31, :121–123
- class: abstract mechanism
- meaning: The path of operations the Solver makes and the fold consumes; in this example the response of `uvr_solve`. Computing it creates no host obligation of the kind a durable effect creates: the host may plan freely, refuse to plan, or plan and not nominate.
- relation: response of `uvr_solve` (T15)
- deps: Solver (T01)

## T06
- term: Solver subsystem
- first: line 34
- source: docs/solver-c-abi.md:34, :57–78
- class: concrete component
- meaning: The Planner and the Reducer together: pure and stateless, used by the host in two moods, planning and folding at the upcall.
- relation: this example's assembly of Solver and fold
- deps: Planner (T03); Reducer (T04)

## T07
- term: Concrete expression
- first: lines 8–11
- source: docs/solver-c-abi.md:8–11, :77
- class: expression
- meaning: One surface over exactly two expressions of the mathematics, the native Rust expression and the Verus-proved expression; nothing further sits behind it.
- deps: C API shim (T15)

## T08
- term: fold engine
- first: lines 35–36
- source: docs/solver-c-abi.md:35–36
- class: concrete component
- meaning: The legality checker every candidate passes through, the same engine the Reducer runs; the search never re-implements a rule.
- deps: Reducer (T04)

## T09
- term: Intent
- first: lines 44–45
- source: docs/solver-c-abi.md:44–45, :60
- class: host obligation
- meaning: The target configuration and identity table the host chooses and resolves; the solver never chooses an intent.
- deps: Host (T20)
- status: EXTINCT

## T10
- term: Planning
- first: lines 82–85
- source: docs/solver-c-abi.md:82–85
- class: host obligation
- meaning: The first of the host's two moods with the subsystem: a simulation of a future that may never happen. Side effects are zero, nothing is persisted, no frontier moves, and the host is free to discard the path.
- relation: uses Planner (T03)
- deps: solution (T05)

## T11
- term: Folding at the upcall
- first: lines 86–89
- source: docs/solver-c-abi.md:86–89
- class: host obligation
- meaning: The second mood: at commit of a reconfiguration entry the host hands the Reducer the committed operations, and only a successful fold lets the host apply the reconfiguration and bump durable state.
- relation: uses Reducer (T04)
- deps: membership-change upcall (T12)

## T12
- term: membership-change upcall
- first: lines 127–128
- source: docs/solver-c-abi.md:127–128
- class: seam
- meaning: The upcall every replica gives its host when a reconfiguration entry commits. It is not the application's upcall.
- deps: Folding at the upcall (T11)

## T13
- term: Frontier rule
- first: lines 148–159
- source: docs/solver-c-abi.md:148–159
- class: invariant
- meaning: Three parties move frontiers and only two of them move anything: the replica core advances protocol frontiers as effects of its own transition through the replica seam; the host bumps its durable application state after a successful fold; the solver advances nothing and reports slot, era and view as information.
- deps: Solver subsystem (T06); replica seam (T14)

## T14
- term: replica seam
- first: lines 152–154
- source: docs/solver-c-abi.md:152–154
- class: seam
- meaning: The boundary the algorithm's own work is reached through: the replica core advances protocol frontiers as effects of its own transition, and nothing in the solver retains or mutates a frontier.
- deps: Frontier rule (T13)

## T15
- term: C API shim
- first: lines 8–11
- source: docs/solver-c-abi.md:8–11, :164–171
- class: seam
- meaning: A shim, not an architecture: two calls, `uvr_solve` and `uvr_fold`, so a host can call the solver without knowing which expression of the mathematics sits behind it.
- deps: Concrete expression (T07)

## T16
- term: Maelstrom line pump
- first: lines 272–280
- source: docs/solver-c-abi.md:272–280
- class: demo component
- meaning: The launcher exported with the replica seam: `uvr_host_line` takes one Maelstrom JSON line, `uvr_host_tick` advances the host clock by its 100 ms tick, `uvr_host_eof` performs the clean stop. The launcher owns JSON parsing, identity mapping, persistence, timers and the lin-kv application.
- deps: lin-kv application (T17)

## T17
- term: lin-kv application
- first: lines 278, 296
- source: docs/solver-c-abi.md:278, :296
- class: demo component
- meaning: The linearizable key-value application the launcher owns; the workload lane the demo runs, five nodes over one hundred and eighty seconds by the Makefile's defaults.
- deps: Maelstrom line pump (T16)

## T18
- term: Maelstrom node driver
- first: lines 282–288
- source: docs/solver-c-abi.md:282–288
- class: demo component
- meaning: The Python node that owns stdin's bytes, newline framing and the hundred-millisecond polling clock, passing complete lines through `uvr_host_line` and idle ticks through `uvr_host_tick`. It holds no protocol logic, keeps no state, and names its library on the command line.
- deps: Maelstrom line pump (T16)

## T19
- term: Caller-owned buffers
- first: lines 51–53
- source: docs/solver-c-abi.md:51–53
- class: invariant
- meaning: The solver is stateless: two identical requests give identical answers. It retains no pointer, holds no handle and advances nothing; the caller owns both buffers and every byte in them and nothing is allocated for the caller to free.
- deps: Solver subsystem (T06)

## T20
- term: Host
- first: lines 42–49
- source: docs/solver-c-abi.md:42–49
- class: host obligation
- meaning: The party that owns everything durable: it chooses the intent, resolves identities into it, persists anything at all, and tracks the identity table, frontiers and durable state. The solver subsystem computes and reports only.
- deps: Intent (T09)

## T21
- term: Embeddable solver
- first: 000/S11-SUPPL1
- class: concrete component
- meaning: The reconfiguration solver is embeddable, delivered as a component of the Rust implementation rather than a standalone service: the Solver making the solution, the fold consuming it, and their concrete Planner and Reducer — the whole solver assembly as built.
- relation: the whole solver subsystem (T06); Solver (T01) and fold (T02) in their concrete Planner (T03) and Reducer (T04)
- deps: Solver subsystem (T06)
- source: paper sentence extraction, 000/S11-SUPPL1

## T22
- term: Boot fence
- first: docs/uvr-io-obligations.md, the UVR boot gate chapter; diagrams/uvr-boot-gate-states.svg
- class: invariant
- meaning: The boot gate's marker law. Like a memory fence, the replica must know which model it is in before it can cross it, and exactly two mandatory marker writes keep that knowable. Startup writes `Resuming` or `Joining`, clearing the stopped markers so that a later crash cannot be mistaken for a clean stop: the trap is set. Clean shutdown writes `Stopped` after the host has flushed the state beneath it: the trap is cleared, and the marker vouches for the flushed state under it. A marker found set and not cleared is a crash, and the boot is dirty.
- relation: the marker state machine is Figure 1 of docs/uvr-io-obligations.md; the marker is four spaced, checksummed copies read resiliently (T23); tbio-core's Rust and Zig superblock is the worked example
- deps: host identity lifecycle (E09)
- source: docs/uvr-io-obligations.md:12, :78–81, :322–325

## T23
- term: Superblock write-failure tolerance
- first: fragments 023/S1-SUPPL1; paper_exceeding.tex:261-267
- class: invariant
- meaning: The tbio-core superblock persistence writes four copies and can lose two of the four writes: a two-of-four read recovers the record, and a torn transition engages the same two-of-four rule. Four writes, tolerate two failures out of four.
- alias: corruption-defended boot-fence durability (Paragraph 023 / S1-SUPPL1)
- relation: the tbio-core superblock example, in Rust and Zig, doing TigerBeetle-style superblock persistence
- deps: Boot fence (T22)
- source: paper_exceeding.tex:261-267; fragments 023/S1-SUPPL1; decision ruling, the tbio-core superblock is the paper defence

## T25
- term: trilemma resolution
- first: 000/S4-SUPPL1 (Trilemma resolution)
- class: historical explanation (excluded background).
- meaning: UVR breaks the synchronous disk flushes / protocol complexity / reconfiguration availability trilemma by replacing crash recovery with crash-stop-reincarnation.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T26
- term: production groundwork
- first: 000/S11-SUPPL2 (Production groundwork)
- class: scope (excluded roadmap status).
- meaning: the Rust implementation with its reconfiguration solver forms the basis for future production work.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T27
- term: Safety-forced flush-or-recovery necessity
- first: 002/S3-SUPPL1 (Safety-forced flush-or-recovery necessity)
- class: historical explanation; excluded background (general consensus). Not a solver dependency.
- meaning: to ensure safety, a consensus protocol must bear one of two burdens, forced synchronous disk flushes or complex recovery mechanisms; the dichotomy is exhaustive and mandatory, not a design preference.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T28
- term: Per-operation critical-path flush cost
- first: 002/S3-SUPPL2 (Per-operation critical-path flush burden)
- class: historical explanation; excluded background (general consensus). Not a solver dependency.
- meaning: the synchronous-flush option is forced on the critical path of every operation, so each operation pays a synchronous disk flush before it completes.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T30
- term: stop-the-world coarseness
- first: 005/S12-SUPPL1 (Stop-the-world coarseness)
- class: pragmatics.
- meaning: stop-the-world VR reconfiguration is considered a blunt instrument.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T31
- term: diskless reconfiguration
- first: 006/S9-SUPPL1 (Diskless membership application)
- class: optimization.
- meaning: UVR is diskless because the operations are applied to a replicated in-memory copy of the cluster membership.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T32
- term: fresh-identity cost trade-off
- first: 010/S2-SUPPL1 (fresh-identity cost trade-off)
- class: recovery; historical explanation.
- meaning: VR previously ruled out generating a fresh identity upon diskless crash resumption as too costly, yet UVR applies that mechanism to make a safe diskless consensus algorithm.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T33
- term: ordered membership example
- first: 015/S6 (IP-address ordering example)
- class: pragmatics; correctness.
- meaning: ascending IP address can define replica 0, replica 1 and so on.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T34
- term: prior-art reconfiguration handling
- first: 019/S6-SUPPL1 (Prior-art reconfiguration handling)
- class: excluded background; historical explanation.
- meaning: Raft and Paxos each handle the reconfiguration step by a bounded pipeline or a stop-the-world change.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T36
- term: host identity lifecycle marker
- first: 024/S2 (Joining marker)
- class: recovery; assumption.
- meaning: the replica writes a joining marker so a later crash cannot look like a clean stop.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T37
- term: proposal-number nonreuse
- first: 034/S2-SUPPL1 (Proposal-number nonreuse)
- class: historical explanation; scope — excluded history (Paxos background).
- meaning: Paxos places its nonreuse obligation on proposal numbers.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T38
- term: Resume path single write
- first: 036/S3-SUPPL1 (Resuming-path write footprint)
- class: recovery.
- meaning: The resume path owes exactly one durable write: the startup write of `Resuming`, clearing the stopped markers so that a later crash cannot be mistaken for a clean stop. Nothing else on the resume path is durable before the replica crosses the boot fence.
- alias: resuming-path write footprint (Paragraph 036 / S3-SUPPL1)
- relation: the trap-set half of the boot-fence marker law (T22); the marker written is the four-copy record read back 2-of-4 (T23)
- deps: Boot fence (T22)
- source: docs/uvr-io-obligations.md:78-81; decision ruling, the resume path is one marker write

## T39
- term: history model intersection requirement
- first: 039/S3-SUPPL1 (History model intersection requirement)
- class: correctness; safety.
- meaning: the history model requires the within-era and adjacent-era intersections.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T40
- term: within/adjacent-era intersection
- first: 041/S5 (Era inequality and quorum intersection)
- class: safety; correctness.
- meaning: `e(b) ≤ e(i) ≤ e(b)+1`, so the ballot-era phase-one family intersects the slot-era phase-two family.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T41
- term: quorum member notation
- first: 042/S1 (Family and member notation)
- class: correctness.
- meaning: `QI_e` and `QII_e` are quorum families and `q∈QI_e` selects one quorum.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T42
- term: agreement ballot/order premises
- first: 044/S1 (Well-founded ballot order and monotone era)
- class: correctness; assumption.
- meaning: Turner's agreement theorem requires a well-founded strict total ballot order and nondecreasing associated era.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T43
- term: concrete casting-vote quorum witnesses within figure narration
- first: 049/S2 (Phase one completes without another leader exchange)
- class: scope; correctness; historical explanation.
- meaning: the figure names `a1`, `a2`, leader `ℓ`, their old/new QI/QII memberships, the responses needed for phases I/II and unlabelled successful responses.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T44
- term: Turner message-diagram grammar
- first: 055/S1-SUPPL1 (Turner message-diagram grammar)
- class: scope; historical explanation; excluded figure discussion.
- meaning: the space-time chart is drawn in the grammar of Turner's message diagrams.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T45
- term: three-voter replacement batches
- first: 059/S2 (Two batches reduce/admit then promote)
- class: reconfiguration; recovery.
- meaning: batch one reduces the old identity to zero and admits the fresh identity at zero; batch two grants the fresh identity unit weight.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T46
- term: singleton pivot
- first: 064/S1 (Five-voter casting pair)
- class: liveness; safety.
- meaning: with all five unit voters responding, `{ℓ,a,b}` and `{ℓ,c,d}` form two majorities sharing only the leader.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T47
- term: fused-versus-sequential invariant equivalence
- first: 067/S2-SUPPL1 (Invariant parity of fused and sequential execution)
- class: correctness; reconfiguration.
- meaning: the fused accept path preserves the same invariants as the sequence of individual operations, so fusion is invariant-equivalent to the unfused sequential composition.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T48
- term: loop body
- first: 068/S1 (Invariant, guard and body equations)
- class: correctness.
- meaning: the repetitive construct requires `P` on entry, `{P∧B} S {P}` after every body step and `P∧¬B` at exit.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T49
- term: repetitive-construct authorship
- first: 068/S1-SUPPL1 (Dijkstra authorship of the repetitive construct)
- class: historical explanation; excluded background (historical attribution). Not a solver dependency.
- meaning: the repetitive construct that states a loop by invariant, guard and body is Dijkstra's.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T50
- term: response-set mass
- first: 078/S1 (Response-set mass and total mass)
- class: correctness.
- meaning: for response set `R` strict-majority at both endpoints, `M_w(R)` sums selected weights and `T(w)` sums all weights.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T51
- term: total voting mass
- first: 078/S1 (Response-set mass and total mass)
- class: correctness.
- meaning: for response set `R` strict-majority at both endpoints, `M_w(R)` sums selected weights and `T(w)` sums all weights.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T52
- term: bounded TLA+ solver-support models
- first: 081/S2 (Bounded TLA+ evidence)
- class: correctness; scope.
- meaning: bounded TLA+ models support ordinary operation, era transition and reincarnation with finite-state evidence.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T53
- term: full voter cycle
- first: 082/S12 (Scaling boundaries preserve voter sequence and use a later matching view)
- class: correctness; reconfiguration.
- meaning: DOUBLE/HALVE leave the positive-weight sequence unchanged, so the leader does not move; the era crossing advances to the least later view selecting that same leader.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T54
- term: diskless host characterisation
- first: 085/S1-SUPPL1 (Diskless host characterisation)
- class: recovery; scope.
- meaning: UVR is characterised as ``diskless'': its disk persistence is the boot-fence marker writes.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T55
- term: join-path proof evidence
- first: 086/S6 (Extended construction, scenarios and safety conditions)
- class: correctness; scope.
- meaning: the extended version gives the full join construction, worked scenarios and kernel-checked safety conditions.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T56
- term: fence-reachability presumption
- first: 086/S2-SUPPL1 (Fence reachability is presumed by the schedules)
- class: correctness; recovery; assumption.
- meaning: the replacement schedules presume, rather than establish, that the replacement can reach a fence.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T57
- term: bad-data return under crashes
- first: 094/S3-SUPPL1 (Bad-data return under crashes)
- class: historical explanation; pragmatics; scope — excluded background (storage motivation).
- meaning: the cited production-grade persistent caching layer returns bad data to the user due to system crashes.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T58
- term: silent write misdirection
- first: 094/S4-SUPPL1 (Undetected write misdirection)
- class: historical explanation; pragmatics; scope — excluded background (storage motivation).
- meaning: A disk can silently misdirect a write to the wrong block and never detect the misdirection. This is the disk failure the superblock redundancy exists for: two of the four writes can simply be wrong, so the copies are spaced out across the disk and read back redundantly, and the redundant reads resolve which copy is right.
- relation: the paper's disk-failure motivation for TigerBeetle-style four spaced writes — why the copies are spaced and read back redundantly (T23)
- deps: Superblock write-failure tolerance (T23)
- source: paper_exceeding.tex:261-267; decision ruling, the boot-fence cluster clarifications

## T59
- term: quorum-semantics read-back
- first: 094/S7-SUPPL1 (Quorum-semantics read-back of stable writes)
- class: historical explanation; scope — excluded background (host-lifecycle attribution).
- meaning: TigerBeetleDB persists state through writes to stable storage that are read back under quorum semantics, the pattern this design's durable markers follow.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T60
- term: replicated sequencer identity
- first: 095/S6-SUPPL1 (Sequencer identity carried in the replicated projection)
- class: reconfiguration; historical explanation; excluded background (related reconfiguration, outside the solver subset).
- meaning: the CORFU token sequencer's identity is carried in the replicated projection, which is the placement that admits its replacement through reconfiguration.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T61
- term: ZooKeeper consistency-semantics profile
- first: 101/S2-SUPPL1 (ZooKeeper guarantee profile)
- class: excluded application material — historical explanation; pragmatics; scope.
- meaning: ZooKeeper offers linearisable state changes and per-client ordering, while its local reads have weaker semantics.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T62
- term: etcd consistency-semantics profile
- first: 101/S3-SUPPL1 (etcd guarantee profile)
- class: excluded application material — historical explanation; pragmatics; scope.
- meaning: etcd documents strict serialisability for its key-value operations and distinguishes default linearisable reads from optional serialisable reads.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T63
- term: companion core ordering
- first: 106/S5-SUPPL1 (Companion core ordering role)
- class: pragmatics; scope; excluded application provenance.
- meaning: the demonstration orders its lock requests with uvr-core, the sans-I/O Viewstamped Replication Revisited core that accompanies this formalisation.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T64
- term: version pinning and hash verification
- first: 106/S6-SUPPL1 (Version pinning and hash verification)
- class: pragmatics; scope; excluded application/deployment detail.
- meaning: the Lunet runtime (LuaJIT and libuv) is version-pinned and hash-verified.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T65
- term: WAL pattern design derivation
- first: 107/S4-SUPPL1 (WAL pattern design derivation)
- class: pragmatics; scope; excluded application provenance.
- meaning: the dual-ring WAL-with-headers write pattern used for the application-state flush is loosely based on the TigerBeetle IO subsystems.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T66
- term: exactly-once reply correlation
- first: 107/S5-SUPPL1 (Exactly-once reply correlation)
- class: pragmatics; scope; excluded application detail.
- meaning: reply correlation is exactly-once and keyed by the client's message identifier.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T67
- term: journal error containment
- first: 107/S7-SUPPL1 (Journal error containment)
- class: pragmatics; scope; excluded application detail.
- meaning: What must survive corruption is written more than once. Transient status — who is the leader, the one datum strong consistency needs — fits in the superblock and needs no journal: so does the membership of a cluster of up to twelve, which is appended to the superblock's redundant spaced writes rather than journaled. An application that writes its full state out on a clean shutdown must journal that state, and then the journal owes the same containment — redundant writes of the log — the standard database discipline. Part of the state rides the superblock (mandatory), the rest rides the application journal.
- relation: the superblock side is the boot fence (T22) and its four-copy record (T23); silent write misdirection is the failure the containment answers (T58)
- deps: Boot fence (T22); Superblock write-failure tolerance (T23)
- source: decision ruling, the boot-fence cluster clarifications
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T68
- term: host boot fence
- first: 108/S1 (Fenced startup writes boot marker)
- class: recovery; assumption.
- meaning: every boot enters fenced startup and writes only its boot marker.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T69
- term: request identity and deduplication key
- first: 111/S2-SUPPL1 (Request identity and deduplication key)
- class: pragmatics; scope — excluded background (application/API semantics).
- meaning: replication identifies a request by its (client, request number) pair, whose client identifier is stable and whose request number increases.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T70
- term: lease liveness at execution time
- first: 111/S4-SUPPL1 (Lease liveness at execution time)
- class: pragmatics; scope — excluded background (application/API semantics).
- meaning: a lease is live only when its expiry is later than the execution time, and set rejects a candidate lease that is already expired.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T71
- term: lease holder exclusivity
- first: 111/S4-SUPPL2 (Lease holder exclusivity)
- class: pragmatics; scope — excluded background (application/API semantics).
- meaning: an absent or expired incumbent leaves the lock free, and a live incumbent lease may be renewed or replaced only by the same holder.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T72
- term: application/host boundaries
- first: 112/S8 (Host fencing, validation, reply correlation and client API)
- class: recovery; correctness; pragmatics; scope.
- meaning: the demonstration supplies host identity fencing, application entry validation, exactly-once reply correlation and a real client API.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)
- status: RETIRED. The advisory-lock service got too big and moved out of this repository; it remains referenced in the paper; it is dropped in favour of the `maelstrom-lin-kv` app (the Maelstrom `lin-kv` challenge's application) as the minimal toy solution.

## T73
- term: diskless setting formalisation
- first: 113/S2-SUPPL1 (Formalisation of the diskless setting)
- class: historical explanation; scope — excluded background (history).
- meaning: Michael et al. formalised the diskless setting.
- source: paper sentence extraction, all_sentences_and_concepts.md supplement units (000-118)

## T24
- term: Planner protocol
- first: opening section
- class: protocol between host and solver
- meaning: The protocol by which a host states one intent and receives a plan; the generic Solver protocol and its concrete Planner expression.
- relation: governed by Q3 and Q4 in the decision record
- deps: Planner, Reducer
- source: docs/planner-protocol.md

## T29
- term: add intent
- first: The Planner's contract
- class: intent kind
- meaning: The host asks for an identity to join at weight zero; it arises when a booting node's host identifier is absent from the leader's identity table.
- source: docs/planner-protocol.md

## T35
- term: remove intent
- first: The Planner's contract
- class: intent kind
- meaning: The host asks for an identity's weight to be drained to zero and the identity to leave; it arises when an operator scales the cluster down.
- source: docs/planner-protocol.md

## T74
- term: replace intent
- first: The Planner's contract
- class: intent kind
- meaning: The host asks for a replacement identity to be seated in a replaced identity's place and weight; it arises when a booting node's host identifier is found in the leader's identity table, which is reincarnation seen from the leader.
- source: docs/planner-protocol.md

## T75
- term: move-leadership intent
- first: The Planner's contract
- class: intent kind
- meaning: The host asks for the serving view to advance to the view selecting a named identity, by one nomination on unchanged membership; the only intent that moves the leader.
- source: docs/planner-protocol.md

## T76
- term: constant leader
- first: Consequences of the constant leader
- class: Planner guarantee
- meaning: Every plan keeps the serving leader across each of its boundaries unless the intent moves the leadership, so a membership change is never a leader change and a leader is moved out of service before it is stopped.
- source: docs/planner-protocol.md

## T77
- term: Planner intent
- first: The Planner's contract
- class: host request to the Planner
- meaning: One of four kinds and no fifth: add a node, remove a node, replace a node, or move the leadership from one identity to another. The host states it with the current configuration; it never names a target configuration, a view, a ballot or a nomination.
- relation: succeeds the extinct T09 sense; governed by Q4 in the decision record
- deps: Planner protocol (T24)
- source: docs/planner-protocol.md

## T78
- term: Own-slot nomination placement
- first: paragraph 082 / Section E "The View Advance", as rendered at docs/site/paper.html:347, `237147f`
- class: correctness; reconfiguration
- meaning: The command `Nominate{from,u}` occupies its own slot in the schedule, separate from every establishing batch, and no establishing batch carries a nomination (a zero offset is refused). A node applies it as a compare-and-swap: serving the view `from`, it publishes `Ballot{era', from + u}`, the era component being the era in force, and the emission names the least positive offset re-electing the serving leader. The nomination operation occupies its own slot, so there is no era in which the modulo rule names the wrong leader and none in which the advance has not yet landed.
- relation: succeeds the extinct shared-carrier placement senses of E06, E173, E199 and E271; the paper clause of the own-slot law, whose fold clause the fold's nomination seat (T79) carries
- deps: era–view ballot (E31); least leader-preserving view offset (E81)
- source: docs/site/paper.html:347 (Paragraph 082 / Section E as rendered); landing commits 237147f, 8d59586, 3de730e, 87fc5f3, 2ed169f

## T79
- term: The fold's nomination seat
- first: "The fold's seats" and "The solver's emission"
- class: invariant
- meaning: A plan is a pure establishing schedule: the establishing alphabet the search walks holds no `Nominate` operation, a `SystemOperation::Batch` carries no nomination (`R15`, refused `ConfigError::NominateNotPlannable`, with `ConfigError::ZeroNominationOffset` refusing a zero offset), and the fold folds what it is given, emits no nominations, and reports the slot, era and view each step establishes. A standalone `Nominate` entry occupies its own slot, folds in the current era, establishes no era of its own, and its bump lands at that slot's commit. The `Nominate` operation is the Planner's: a plan's intent places the standalone `Nominate` at its own slot after each non-scaling establishing step.
- relation: the fold clause of the own-slot law, succeeding the extinct shared-carrier treatment the E06, E173, E199 and E271 senses describe; carries the same law at the fold as the paper clause (T78)
- deps: fold (T02)
- source: docs/uvr-protocols.md:912–921, :932–965, `8d59586`; fold implementation, commit 87fc5f3

## T80
- term: Instance
- first: Paxos Made Simple, section 2.1 ("a sequence of separate instances of the Paxos consensus algorithm, the value chosen by the ith instance being the ith state machine command"); language ruling of 29 December 2026
- class: terminology; mathematical structure
- meaning: One run of the single-round Synod consensus algorithm at one position of the log. Many values may be proposed there, but once a quorum of acceptors has accepted one value the choice is fixed and is never undone: it is a ratchet. The fixing is a fact about quorums, not about what one node's log shows; a node may hold a value at that position which is never fixed, because its proposer fails before a quorum accepts it. The instance is the mathematical object; the slot is the log position it decides.
- relation: Lamport's and Turner's term; Turner's instance era e(i) names the era in which the instance is fixed. The position is a Slot (T81) and the fixed value is the Entry (T82) in that slot.
- deps: Slot (T81)
- source: glossary language ruling of 29 December 2026

## T81
- term: Slot
- first: language ruling of 29 December 2026
- class: terminology
- meaning: A logical position in the replicated log. A slot is a position that may still be empty, and an empty slot is a gap; what fills it is an entry. Operations occupy slots, and a slot is accepted, chosen or committed. The word replaces "instance" wherever this work speaks in its own voice; "instance" is kept only for the mathematical object and when reporting Lamport or Turner.
- relation: the log position an Instance (T80) decides; this work's word for Turner's "instance"
- deps: Replicated log (E11)
- source: glossary language ruling of 29 December 2026

## T82
- term: Entry
- first: language ruling of 29 December 2026
- class: terminology
- meaning: What a slot holds: the thing put in the slot. An entry is a host command, a reconfiguration operation or a batch of such operations; which kind it is depends on the application. An entry is not a slot: a slot is a position and may be empty, an entry is content. An entry is committed when the slot holding it is committed. Not the loop-invariant sense of "entry" (the entry assertion of the Fuse head guard).
- relation: the content at a Slot (T81); the fixed value of an Instance (T80)
- deps: Slot (T81)
- source: glossary language ruling of 29 December 2026

## T83
- term: Instance era
- first: Turner, "Unbounded Pipelining in Dynamically Reconfigurable Paxos Clusters", section IV ("an era e(i) to each instance i"); language ruling of 29 December 2026
- class: terminology; mathematical structure
- meaning: The era in which an instance is fixed: the era whose phase-two quorums may choose the instance's value. It is not read off the slot in isolation; the era progresses with the contiguous committed prefix of the log, so a slot beyond a gap has no determined era until the gap is filled. A ballot's era e(b) is a separate function belonging to the leader's message.
- relation: Turner's function e(i); the era of an Instance (T80)
- deps: Instance (T80); Era follows the log (E92)
- source: glossary language ruling of 29 December 2026

## T84
- term: Establishing slot
- first: formal/uvr-tla/README.md and `EstablishingSlot` in VrrCoreEras.tla; language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The slot occupied by the reconfiguration entry that establishes an era. An era advances once per establishing slot, and a slot's era is the number of establishing slots before it in the contiguous prefix. Only a reconfiguration entry establishes anything; a host command does not. The entry establishes the era when it occupies the slot, and a primary may install the new era's view only once its selected reports show that slot committed.
- alias: establishing entry (the entry at that slot)
- relation: succeeds the extinct E173 sense; the slot at which the paper's establishing operation lands
- deps: Slot (T81); Entry (T82); Era follows the log (E92)
- source: glossary language ruling of 29 December 2026

## T85
- term: Planned evidence
- first: paper.tex §8.7.7 (the planned vote); docs/runtime-overlap-c-abi.md; language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The evidence the crossing ballot's prospective vote set solicits beside client operations. A recipient keeps its view, stays `Normal`, keeps accepting valid era-e prepares, and its answer is a vote in the planned quorum and nothing else: never counted toward a fence or an ordinary view-change quorum. The collection is machine-local and enters no promise space of any instance.
- relation: the collected set at the runtime pivot (T89); carried by `PlannedEvidence.Machine` in Lean and the admission calls of the runtime overlap kernel
- deps: casting vote (E08); adjacent-era quorum intersection
- source: glossary language ruling of 29 December 2026

## T86
- term: Fresh slot
- first: formal/uvr-lean/UVR/OwnLogInstall.lean (the premise `hstar`); language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: A crossing instance that holds no acceptance under any ballot: for every node and every value, the instance has no acceptance. The machine arms on a fresh target; the premise is necessary, because a promise at the crossing ballot bans acceptances below it, and any choice there is vacuous for the same reason.
- alias: fresh-slot premise; fresh crossing instance
- relation: the premise of the install and of the publication in Lean; the earlier name for the premise retired on the word
- deps: crossing slot (T86)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T87
- term: Crossing ballot
- first: docs/uvr-durability-model.md; formal/uvr-lean/UVR/OwnLogInstall.lean; language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The ballot at which the planned vote is cast and the new era's view is armed. Its era selects the phase-one family that the prospective vote set must belong to: the pivot guard is membership of the vote set in the crossing ballot's phase-one family, not the old era's.
- relation: the `target` ballot of the Lean install; its phase-one family is the prospective vote set's family
- deps: era–view ballot; establishing slot (T84)
- source: glossary language ruling of 29 December 2026

## T88
- term: Crossing slot
- first: formal/uvr-lean/UVR/OwnLogInstall.lean; language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The instance the crossing ballot arms: the slot the planned operation occupies and the fresh slot whose premise the install carries. On a fresh crossing slot no choice exists, because a chosen ballot would need acceptances the premise forbids.
- relation: the `istar` of the Lean install; the slot a crossing ballot establishes is an establishing slot (T84)
- deps: crossing ballot (T87)
- source: glossary language ruling of 29 December 2026

## T89
- term: Runtime pivot
- first: docs/runtime-overlap-c-abi.md (the leader's collector); language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The leader's actual performance of the pivot: it solicits planned evidence, itself chooses which ballot of which era to place the entry under, forms the concrete vote set while collecting, and casts once. The choice of era is a run-time choice within the guard, not a theorem; what the guard demands of the concrete set is what the proofs state.
- relation: the concrete instance of the singleton leader casting-vote pivot (E135); described in the model as the cast and in Lean as the install
- deps: casting vote (E08); planned evidence (T85); leader overlap (T90)
- source: glossary language ruling of 29 December 2026

## T90
- term: Leader overlap
- first: paper.tex, the view-change overlap paragraph; language ruling of 29 December 2026
- class: safety; reconfiguration
- meaning: The overlap that keeps committed entries: the quorum reporting to the new primary must overlap every quorum that has committed an entry, so the selected history contains every committed one. In the runtime pivot the concrete sets realising the overlap are chosen for availability — which witnesses to wait for is the host's choice inside the guard.
- relation: abstract form proved at the singleton leader casting-vote pivot (E135); the runtime choice is the runtime pivot (T89)
- deps: adjacent-era quorum intersection; committed-history preservation
- source: glossary language ruling of 29 December 2026

## T91
- term: Little q
- first: language ruling of 29 December 2026
- class: terminology
- meaning: The concrete set of nodes actually answering at a run-time boundary: the collected evidence itself, not the family it was drawn from. The runtime chooses it within the guard; safety follows from the guard, not from overlap being automatic at the boundary.
- alias: concrete quorum; the collected set
- relation: the member of the big Q (T96) collected at the runtime pivot (T94)
- deps: planned evidence (T91)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T92
- term: Witness
- first: docs/runtime-overlap-c-abi.md (the boundary's fixed sets); language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The fixed set of identities whose evidence a collector accepts for one boundary: `active_q`, the active witness, and `prospective_q_prime`, the prospective witness. Evidence from outside the witness is refused. The witness is chosen when the host derives the boundary from the committed configuration, not at the moment of casting.
- alias: active_q; prospective_q_prime; the fixed witness
- relation: the little q (T97) frozen at the boundary; in the Lean install the machine's collected set plays this part
- deps: planned evidence (T91)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T93
- term: Contiguous log prefix
- first: language ruling of 29 December 2026
- class: correctness
- meaning: The committed prefix of the log with no gaps. Era determination needs contiguity: the era progresses with the contiguous committed prefix, so a slot beyond a gap has no determined era until the gap is filled. The loose phrase "the era goes with the slot" names the same fact wrongly; it is the prefix that carries the era.
- relation: sharpens era follows the log (E92); the instance era (T83) is known from it
- deps: era follows the log (E92); slot (T81)
- source: glossary language ruling of 29 December 2026

## T94
- term: Two-configuration path
- first: docs/uvr-reconfiguration-solver.md; language ruling of 29 December 2026
- class: seam
- meaning: The Java/OpenJML planner's interface: handed the current membership and the goal membership, it returns the establishing path alone. The Rust and Verus planners instead carry the four-intent contract. The divergence is deliberate and unresolved and is stated, not hidden.
- relation: the Java counterpart of the Planner intent (T77)
- deps: Planner intent (T77)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T95
- term: Four-intent contract
- first: docs/planner-protocol.md; docs/architecture.md Q4; language ruling of 29 December 2026
- class: protocol between host and solver
- meaning: The Planner's whole request surface: add a node, remove a node, replace a node, or move the leadership. One intent with the serving configuration; the response is the plan. The host never names a target configuration, a view, a ballot or a nomination.
- relation: the contract `uvr_plan` serves; the Rust and Verus planners carry it; succession of the same surfaces
- deps: Planner intent (T77); Planner protocol (T24)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T96
- term: Install
- first: formal/uvr-lean/UVR/OwnLogInstall.lean; docs/uvr-durability-model.md; language ruling of 29 December 2026
- class: correctness; reconfiguration
- meaning: The transition in which a primary installs its own retained log and takes the crossing ballot's view: it frames the new era's promises around the collected evidence, keeps acceptances unchanged, and carries the fresh-slot premise. The installing primary may not install until its selected reports show the establishing slot committed.
- alias: installing primary (the replica performing it)
- relation: Lean's `install_inv` and the model's `InstallView`; the runtime pivot (T94) gathers what it consumes
- deps: crossing ballot (T85); fresh slot (T86); establishing slot (T84)
- source: glossary language ruling of 29 December 2026
- status: EXTINCT

## T97
- term: Mutation
- first: language ruling of 29 December 2026
- class: testing; evidence
- meaning: A deliberate defect placed in one proof input and paired with exactly one named clause that the checker must report as violated at that clause. The pair is the evidence that the clause fires: a defect the checker cannot catch leaves the clause decorative. It is a controlled experiment — the clean run and the broken run, same machinery — and is not the red step of Red/Green TDD (T98): red and green name the process, and a mutation names the defect.
- alias: None recorded.
- relation: the solver's controls are mutations paired with their named postconditions; one that verifies cleanly is named in the report and never deleted
- source: glossary language ruling of 29 December 2026

## T98
- term: Red/Green TDD
- first: language ruling of 29 December 2026
- class: testing; process
- meaning: Build a failing test and check that it runs and fails — the red step — then fix the code until the test passes — the green step — so tested, testable code is the natural outcome rather than an afterthought. The cycle extends to red/green/refactor: because the tests always exist, code can be refactored under a confidently green suite. A strong type system reduces the need; with complex data and states, small data-driven unit tests still help.
- alias: red/green/refactor (the full cycle)
- relation: red and green name this process; a mutation (T97) is a defect, not a red step. The terminology sweep allows Red/red hits that mean this process and hunts the other thing: mutation testing dressed as "red testing".
- source: glossary language ruling of 29 December 2026

## T99
- term: Maelstrom lin-kv app
- first: User ruling, 29 December 2026 (the advisory-lock service retirement).
- class: pragmatics; scope.
- meaning: the one working example of the protocol in this repository: the Maelstrom linear-key-value application that stress-tests the consensus core, and serves as one demonstration of the paper among many — the minimal toy solution representing how to build a solution, in place of the retired advisory-lock service.
- alias: maelstrom-lin-kv; the lin-kv host
- source: User ruling, 29 December 2026 (the advisory-lock service retirement)

## T100
- term: Address book
- first: glossary language ruling of 29 December 2026
- class: pragmatics; scope
- meaning: The operator-supplied, host-keyed set of addresses by which a newly booted or reincarnating server finds the cluster and the leader while outside the cluster protocol: it broadcasts to these; membership stays decided by the replicated log, and the address book is semi-static, maintained over time by the operator however the host chooses. A listed host that is not yet online drops a few packets, which is harmless and expected.
- source: glossary language ruling of 29 December 2026

## T101
- term: Derivable leader
- first: docs/solver-c-abi.md (the leader query); the VRR paper's own wording (the primary is not recorded but computed "from the view-number and the configuration", "chosen round-robin"); the literature pass of 30 December 2026
- class: pragmatics; scope
- meaning: The API-boundary face of leader assignment: the leader of a view is a value the configuration and the view determine by arithmetic alone (ℓ(v) = voters[v mod |voters|] over the positive-weight members in configuration order, the rule the code calls `Configuration::primary`), so it is queryable by anyone and selectable by nobody. The C ABI exposes it read-only as `uvr_leader`: configuration bytes and view in, one 16-byte identity out, stateless, two identical requests give identical answers. The literature names the arithmetic inconsistently: VRR says the primary is chosen round-robin; the Paxos-versus-Raft comparison gives the round-robin t mod n = s; Howard's dissertation divides epochs round robin between the proposers; recent deterministic families say deterministic leader rotation; the formal Paxos literature's "leader election" names a live mechanism, the opposite sense. No canonical name exists, so the glossary's wording states the property the surface carries.
- alias: leader of a view (the solver wording)
- relation: the API-boundary face of deterministic primary selection (E16): E16 states the arithmetic, this record states that the arithmetic is queryable and is not an act; `uvr_leader` answers it and selects nothing
- deps: deterministic primary selection (E16); view; ordered membership
- also: F0383
- source: docs/solver-c-abi.md

## T102
- term: Nobody selects a view or a primary
- first: Coordinator ruling of 30 December 2026 (recorded pending, beside the leader-query docs)
- class: pragmatics; scope
- meaning: Nobody selects a view or a primary: `primary(view)` is a ballot outcome derivable by the documented arithmetic (ℓ(v) = voters[v mod |voters|] over the era's positive-weight voters), so no component, host, solver, replica core or Planner, exercises a choice. The leader query answers the derivation read-only; the nomination that carries the assignment across a boundary is placed by the Planner and committed at its slot, and a membership change never moves the leader.
- source: Coordinator ruling of 30 December 2026 (recorded pending)

## T103
- term: Pivot capability (abstract)
- first: User terminology ruling, 31 December 2026
- class: abstract mechanism; reconfiguration.
- meaning: The mathematical capability that carries the leader's work across an era boundary while preserving the agreement invariants. The pivot accounts for phase-one promises under the crossing ballot, phase-two acceptances under the relevant instance eras, and the leader's casting vote. It composes with the contiguous-slot, ballot-order, promise-fence, quorum-intersection and value-selection laws; those are the algorithm's premises and guarantees, not extra conditions external to the argument.
- relation: abstract capability expressed concretely by the runtime-overlap kernel; its evidence and atomic casting step are described by Runtime pivot (T89), Leader overlap (T90), Active witness (T91), Prospective witness (T92), Crossing ballot (T87) and Crossing slot (T88).
- deps: abstract solver capability (E272); abstract fold over configuration structures (E273); adjacent-era quorum intersection (E05); phase-one and phase-two evidence (E35).
- source: User terminology ruling, 31 December 2026; `docs/solver-c-abi.md`; `docs/runtime-overlap-c-abi.md`; `docs/uvr-durability-model.md` §8.7

## T104
- term: Experimental host arrangement
- first: User architecture ruling, 31 December 2026
- class: host obligation; scope.
- meaning: A language-specific harness supplies transport, time, application state, persistence and other host obligations around an algorithm implementation. The Python Maelstrom harness and browser JavaScript/WebAssembly demonstration are separate arrangements chosen to make embedding visible; neither arrangement is part of the solver, fold or pivot mathematics. The C ABI is the shared embedding seam for the algorithmic capabilities, and a host may choose among implementations without changing its own obligations.
- relation: Python Maelstrom host selects an algorithm implementation through FFI; browser JavaScript supplies a distinct WebAssembly host; TigerBeetle-derived boot-fence work is a separate, heavier host-obligation example.
- deps: solver (E272); fold (E273); pivot capability (T103); host (T20)
- source: User architecture ruling, 31 December 2026; `docs/decision-log.md` rulings 27–29
## T105
- term: lin-kv binary
- first: docs/architecture.md, Mathematical capabilities and concrete components; AGENTS.md, Submodules
- class: concrete component; scope.
- meaning: The one executable that implements the linear key-value node. It serves three contexts: demonstrating different algorithm backends, deterministic force-fed scenario tests, and Maelstrom nemesis runs. Its name carries no "maelstrom", and only the last of those three is a Maelstrom run.
- alias: lin-kv; linear KV node; the lin-kv application
- relation: the node under test of the nemesis workbench (Maelstrom run); the subject of the deterministic scenario tests (deterministic scenario test). The record that named it by its former name is Maelstrom lin-kv app (T99).
- deps: Maelstrom run; deterministic scenario test
- source: User terminology ruling, 1 January 2027; docs/architecture.md; docs/testing.md; AGENTS.md

## T106
- term: Maelstrom run
- first: AGENTS.md, Submodules; docs/testing.md, Multiple expressions of the algorithm
- class: correctness; scope.
- meaning: A non-deterministic run under the maelstrom/ Clojure and Leiningen Jepsen workbench, driven by its nemesis. It is the only thing in this repository called a Maelstrom run: the cargo maelstrom feature lane, the deterministic scenario tests and the browser battery are not. The node under test is the lin-kv host; the Zig library exports no host or replica seam.
- alias: Maelstrom; nemesis run
- relation: runs the lin-kv binary (lin-kv binary); never the deterministic scenario test (deterministic scenario test).
- deps: lin-kv binary; deterministic scenario test
- source: User terminology ruling, 1 January 2027; docs/architecture.md; docs/testing.md; AGENTS.md

## T107
- term: Deterministic scenario test
- first: docs/testing.md, Multiple expressions of the algorithm
- class: correctness; scope.
- meaning: A test that force-feeds a fixed message sequence to one selected core implementation and asserts the transitions that follow, for example cluster reconfiguration and the closed-message happy path. It is deterministic, it may run against any expression, and it is never called Maelstrom, stress or partition testing.
- alias: force-fed scenario test; scenario test
- relation: one of the three contexts of the lin-kv binary (lin-kv binary); distinct from a Maelstrom run (Maelstrom run).
- deps: lin-kv binary; Maelstrom run
- source: User terminology ruling, 1 January 2027; docs/architecture.md; docs/testing.md; AGENTS.md

## T108
- term: Named algorithm expressions
- first: docs/architecture.md, Mathematical capabilities and concrete components
- class: expression; scope.
- meaning: The two expressions of solver, fold and pivot that exist today: Rust Verus (solver-verus/) and Zig (zig/uvr/). The demonstration matrix names exactly those two and claims nothing about any other language.
- alias: demonstration matrix; the two named expressions
- relation: the concrete faces of abstract solver (E272), abstract fold over configuration structures (E273) and pivot capability (T103); the wider language siblings are recorded as Language-sibling solver/planners (E192).
- deps: abstract solver capability (E272); abstract fold over configuration structures (E273); pivot capability (T103)
- source: User terminology ruling, 1 January 2027; docs/architecture.md; docs/testing.md; AGENTS.md

## T109
- term: Algorithm language family
- first: User expression-boundary ruling, 1 January 2027
- class: expression; scope.
- meaning: UVR names exactly two algorithm language families, Rust and Zig. The Rust family holds the native production implementation and its Verus-proved sibling; those two are siblings inside one family, not separate families. Zig is the other family. Lean-to-C remains an unadvertised side feasibility spike and is not a third family.
- alias: language family
- relation: the surface over the native Rust expression and its Verus sibling (Concrete expression (T07)); the two expressions the demonstration matrix names (Named algorithm expressions (T108)).
- deps: Concrete expression (T07); Named algorithm expressions (T108)
- source: User expression-boundary ruling, 1 January 2027; docs/architecture.md

## T110
- term: Decision record location
- first: User decision-record ruling, 1 January 2027
- class: scope.
- meaning: The only valid decision logs are the Step 5 logbooks under the operator's logbook directory, outside the repository. The former in-repository decision log (`docs/decision-log.md`) is retired and deleted; repository documentation states timeless target-state facts only, so a Decision record section in the documentation states the target state and is not a log.
- alias: decision log; decision logs; Step 5 logbook
- relation: Experimental host arrangement (T104) cites `docs/decision-log.md` rulings 27–29 as its historical source; the citation stands and the log it names is retired.
- deps: Experimental host arrangement (T104)
- source: User decision-record ruling, 1 January 2027; AGENTS.md

## T111
- term: Cluster administrator
- first: User administrator-terminology ruling, 1 January 2027
- class: human role; scope.
- meaning: The human who chooses cluster intent and supplies administrative commands. Distinct from the software host, the solver/Planner and `SystemOperation`.
- alias: administrator
- relation: states intent to host/CLI mediation; the human role named by Administrator leadership move (T112); distinct from host (T20), Planner (T03) and `SystemOperation`
- deps: Administrator leadership move (T112); host (T20); Planner (T03)
- source: User administrator-terminology ruling, 1 January 2027; docs/planner-protocol.md; docs/solver-c-abi.md; docs/uvr-protocols.md; docs/architecture.md

## T112
- term: Administrator leadership move
- first: User administrator-terminology ruling, 1 January 2027
- class: human-facing intent; reconfiguration.
- meaning: The human-facing intent: given an ordered membership list, move leadership from host ID A to host ID B. Host/CLI mediation validates the membership, reads the current view, queries `uvr_leader` for the leader identity, maps identity to host ID, rejects invalid membership or a non-leader source, computes the least positive offset selecting the target, and asks the solver/Planner for the `Nominate`. No external API is required by this record.
- relation: the administrator-facing form of move-leadership intent (T75); uses Derivable leader (T101) over Ordered membership (E15), and asks for the standalone placement in Own-slot nomination placement (T78) and The fold's nomination seat (T79)
- deps: Derivable leader (T101); Ordered membership (E15); Own-slot nomination placement (T78); The fold's nomination seat (T79); move-leadership intent (T75)
- source: User administrator-terminology ruling, 1 January 2027; docs/planner-protocol.md; docs/solver-c-abi.md; docs/uvr-protocols.md; docs/architecture.md

## T113
- term: Planner nomination pair
- first: User administrator-terminology ruling, 1 January 2027
- class: solver input; reconfiguration.
- meaning: The internal `(from, offset)` pair: `from` is the expected current view/CAS condition; `offset` is strictly positive and yields `v' = from + offset`. It is solver input, not the administrator's interface. In the pivot-armed path the same pair names the planned transition target; it does not create or hide a `SystemOperation::Nominate` log entry. No external TUI or API exposes the pair.
- alias: nomination pair
- relation: the internal pair behind Administrator leadership move (T112); its compare-and-swap condition and positive view advance relate to Compare-and-swap nomination (E199), Least leader-preserving view offset (E81), Own-slot nomination placement (T78) and The fold's nomination seat (T79)
- deps: Administrator leadership move (T112); Derivable leader (T101); Least leader-preserving view offset (E81); Own-slot nomination placement (T78); The fold's nomination seat (T79)
- source: User administrator-terminology ruling, 1 January 2027; docs/planner-protocol.md; docs/solver-c-abi.md; docs/uvr-protocols.md; docs/architecture.md

## T114
- term: Operator (human role)
- first: User administrator-terminology ruling, 1 January 2027
- class: retired terminology; human role.
- meaning: Retired/EXTINCT terminology for the cluster administrator; retained only as a historical alias. Mathematical operators, `SystemOperation` and code identifiers are not retired.
- alias: operator
- relation: historical alias of Cluster administrator (T111); does not rename mathematical operators, `SystemOperation` or code identifiers
- deps: Cluster administrator (T111)
- source: User administrator-terminology ruling, 1 January 2027; docs/planner-protocol.md; docs/solver-c-abi.md; docs/uvr-protocols.md; docs/architecture.md
- status: EXTINCT

## T115
- term: Replica step (the `transition` seam)
- first: User terminology ruling, 2 January 2027 (the replica seam's step-function rename).
- class: terminology; disambiguation.
- meaning: The replica's sans-I/O step function `Replica::transition` and its `PlannedTransition` output, `Refusal` refusals and `publish` install: one computed candidate over the immutable journal view, gated and released by `publish`, never the reconfiguration solver. Renamed from `Replica::plan` so the word "plan" belongs to the Planner alone; the C ABI's exported `uvr_replica_*` symbol names are unchanged.
- alias: Replica::transition (the seam's name); transition/publish/confirm (the pipeline's wording).
- relation: instantiates Sans-I/O state transition (E169) as this crate's replica step; distinct from Planner (T03) and Solver (T01), whose `uvr_plan`, `uvr_solve` and `uvr_fold` exports are a separate seam on the same mathematics
- deps: Solver (T01); Planner (T03); Sans-I/O state transition (E169)
- source: User terminology ruling, 2 January 2027
