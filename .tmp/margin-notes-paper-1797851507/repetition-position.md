# The position on repetition in "Unbounded Viewstamped Replication for Diskless Crash Recovery"

Pass 7, limited to the repetition position. Recommendations only. No edits to paper.tex are proposed or made. Every recommendation quotes the current text so the author can act on it directly. Line numbers are verified against paper.tex. Back-slice anchors carry ≈ where interpolated by the earlier passes.

## The doctrine

The abstract is a standalone document. It must carry the whole claim set on its own, and nothing it says counts as duplication. The introduction is allowed to state things in their entirety in its own words. The body may then re-express an idea in a deeper or more specific context. Repetition of the fundamentals is hammering, and hammering is a feature. What a ballot is, what a quorum is, what a promise fences: the reader should meet these again and again, because the paper's later sections consume them without apology. Repetition that says "notice how helpful this thing is" is the author enjoying his own discovery at the informed reader's expense. That is droning.

The paper under review is mostly on the right side of this line. Its protocol sections, proof sections and join sections hammer real fundamentals with restraint: a clause, a pointer at an equation, a one-line reminder. Its introduction, its protocol overview and its demonstration section are where it blushes. Those are the places where a benefit is re-sold to a reader who already granted it.

## The grey zone

The line is not black and white. The test applied throughout this position is this. Take an informed reader who has understood the concept once. Read the restatement. Does it add a new constraint, a new context or a proof obligation? Then it is (b), justified pedagogical restatement, and it stays. Does it merely re-assert a virtue or a benefit of the design? Then it is (c), and it should be compressed or cut. A third category sits underneath both: the verbatim sales phrase that recurs across sections ("the one durable write the protocol requires", "admission request, not a..."). A sentence can carry new content and still re-sell a formula. In that case keep the content, and cut or cross-reference the phrase.

Attribution is not droning. Saying whose mechanism the casting vote is, twice, in the section that uses it and in Related Work, is honesty. Virtue is not attribution. Saying the artefact is part of the method, after the Evidence section already showed it, is enjoyment.

One repetition in this paper is not a matter of taste at all. The account of the protocol's single durable write is stated in two mutually exclusive ways. That is the Andon finding of Pass 6, and it is recorded here because the durable-write claim is also the paper's most-repeated claim.

## Per-concept verdicts

### 1. The leader-preserving view bump (C16, with C67 the nomination rider and C68 the scaling variant)

Table 1: The leader-preserving view bump (C16, with C67 the nomination rider and C68 the scaling variant)

| # | Recommendation | Description | Comments |
|---|---|---|---|
| 1 | Keep | Abstract, paper.tex lines 46 to 48: "the view is advanced to maintain a stable leader". | Standalone, exempt. |
| 2 | Keep | Introduction, paper.tex lines 106 to 108: "one additional reconfiguration operation to the UPaxos protocol to advance the VR view at the era boundary". | (b). |
| 3 | Keep | Protocol section, paper.tex line 233: "retaining a stable leader by advancing the view at the era boundary". | (a). First protocol-section anchor. |
| 4 | Keep | Protocol section, paper.tex lines 255 to 256: "As the cluster expands the VR view is advanced at the era boundary so that it wraps around to nominate the current leader. As the cluster contracts the VR view is again advanced to wrap around to retain a stable leader." | (b). The expansion and contraction cases are named here. |
| 5 | Compress | Protocol section, paper.tex lines 258 to 261: "The solver bumps the view between chained eras so the same replica is instantly re-elected for consecutive terms." | (a), borderline. It restates line 233 with the solver named. Merge into the paragraph at lines 249 to 257, keeping the host-identifier association. |
| 6 | Keep | Protocol section, paper.tex lines 263 to 266: "The view is advanced to rotate leadership to nominate the same leader... Again, the view is advanced to rotate back to the stable leader." | (b). The re-election-quorum clause is new. Kept on the author's ruling: few readers can hold VR, Paxos and UPaxos in mind at once, and this telling shows where the view advancement happens twice. |
| 7 | Cut | Protocol section, paper.tex lines 270 to 271: "Solutions may increment the view of an era to maintain a stable leader as the cluster expands or contracts." | (c), confirmed. Bare re-assertion. |
| 8 | Keep | System Model, paper.tex lines 216 to 219: the formal Delta v definition. | (b). The deep home. |
| 9 | Keep | Holding the Leader, paper.tex lines 703 to 711 and 714 to 718: the nomination rider construction (C67) and the scaling-boundary variant (C68). | (b). The deepest home. |
| 10 | Keep | Table II caption, paper.tex lines 530 to 535, and Table III caption, paper.tex lines 552 to 565: the parenthesised offsets. | (b). |

Recommendation: merge instances. The protocol section states the idea five times between lines 233 and 271. Merge lines 258 to 261, 263 to 266 and 270 to 271 into the paragraphs at lines 249 to 257 and 272 to 275, keeping the host-identifier association from the first, the re-election-quorum clause from the second, and cutting the bare re-assertions ("Again, the view is advanced", "Solutions may increment the view of an era to maintain a stable leader"). The System Model definition, the rider construction and the table captions stay untouched. This is the highest-value compression in the paper. It removes roughly a dozen lines from the section a newcomer reads first, without losing a single constraint.

### 2. The durable write / boot fence (C25, with C91 the diskless claim)

Table 2: The durable write / boot fence (C25, with C91 the diskless claim)

| # | Recommendation | Description | Comments |
|---|---|---|---|
| 1 | Keep | Abstract, paper.tex line 52: "UVR is diskless as it only requires boot fence writes to stable storage during a clean shutdown or when a crashed replica resumes." | Standalone, exempt from the repetition census. See the defect below. |
| 2 | Keep | Introduction, paper.tex line 101: "As UVR is diskless as the operations are applied to a replicated in-memory copy of the cluster membership at every replica." | (a). |
| 3 | Keep | Protocol section, paper.tex line 240: "It then writes a boot fence marker into stable storage that is only unset during a clean-stop shutdown." | See the defect below. Repair, not compression, pending the author's ruling. |
| 4 | Keep | Protocol section, paper.tex lines 281 to 283: "that record is the one durable write the protocol requires." | (a). The protocol-section anchor of the phrase. |
| 5 | Compress | Processes, State and Identity, paper.tex lines 352 to 353: "That record is the one durable write the protocol requires, and it is required because the state beneath it is the state the identity resumes." | (c) at phrase level, (b) in content. Keep the reason. Compress the phrase to a cross-reference to the anchor at lines 281 to 283. |
| 6 | Keep | The Reincarnation Budget, paper.tex lines ≈732 to 733: "No forced flush occurs on either path. The boot may persist identity and state for the operational reasons of Section 3.4, but no such write is a synchronous agreement, announcement or reconfiguration barrier." | (a). The definitional scoping of C91. |
| 7 | Cut | Discussion, paper.tex lines ≈851 to 858: "its only durable write is the clean stop's record, quad-written and checksummed, off the critical path." | (c). The hardening details were given at lines 235 to 237 and 375 to 380. Cut the re-sale, keep the Michael et al. quotation that precedes it. |
| 8 | Keep | The Host's Obligations, paper.tex lines ≈925 to 931: the quorum-of-copies justification. | (b). |
| 9 | Compress | Demonstration Components, paper.tex lines ≈966 to 969: "the protocol's one required durable write is the identity, era and view recorded at a clean stop, which the demonstration extends by flushing its own lock table alongside it. Every boot reads that record and writes nothing." | (c) at phrase level. Keep the lock-table clause, which is load-bearing. Compress the phrase. |

Recommendation: compress to citation, three times. The phrase "the one durable write the protocol requires" should appear exactly once in the body, at lines 281 to 283, with the lifecycle, discussion and demonstration instances pointing at it. The hammering of the diskless claim itself (C91, seven occurrences, mostly (a)) is justified. It is the paper's defining restriction. Do not thin it.

The defect, which is not a matter of taste. The following statements cannot all be true:

- Abstract, lines 51 to 52: "only requires boot fence writes to stable storage during a clean shutdown or when a crashed replica resumes."
- Protocol section, line 240: "It then writes a boot fence marker into stable storage that is only unset during a clean-stop shutdown."
- System Model, lines 203 to 209: "the replica may write a clean-stop boot fence marker to stable storage. A replica that restarts without the marker is treated as crashed."
- Lifecycle, lines 351 to 362: "mints a fresh identity and writes nothing."
- Demonstration, ≈966 to 969: "Every boot reads that record and writes nothing."

The abstract and line 240 put a durable write on the crashed-resume path and give the marker a set-means-dirty polarity. The system model, the lifecycle and the demonstration put the write on the clean-stop path only and give the record a present-means-clean polarity. An implementer cannot build the boot fence from these statements without guessing. Recommendation: repair, not compression. Decide the intended semantics, align line 240 and the abstract's second disjunct with the system model and lifecycle account, or vice versa. This is the Andon finding. Until it is settled, no compression of this cluster should proceed, because the compression would otherwise canonise one of the two incompatible accounts.

### 3. The one-round reconfiguration budget (C79, with C70 the fused slab)

Table 3: The one-round reconfiguration budget (C79, with C70 the fused slab)

| # | Recommendation | Description | Comments |
|---|---|---|---|
| 1 | Keep | Abstract, paper.tex line 46: "single round-trip cluster reconfiguration plans". | Standalone, exempt. |
| 2 | Keep | Introduction, paper.tex line 100: "A fused slab of phase-two operations containing a full reincarnation reconfiguration plan can be replicated in a single round-trip." | (a). |
| 3 | Keep | Introduction, paper.tex lines 146 to 147: "accepted and committed atomically at all replicas in a single message round-trip." | (b) after re-judgement. The atomicity claim is new. |
| 4 | Cut | Introduction, paper.tex line 156: "Any cluster reconfiguration requires only a single replication round from the leader to the surviving replicas." | (c) after re-judgement. The bare re-assertion. |
| 5 | Compress | Protocol section, paper.tex lines 276 to 279: "A fused envelope carries the era-chained reconfiguration solution in a single datagram of batched operations... Batched reconfiguration solutions allow reincarnated processes to gain voting rights in a single replication round-trip." | (c) as a block. Keep the first sentence as the section's wire-level anchor, cut the second (it repeats line 243), compress the third to the phrase "in a single replication round-trip" attached to the first. |
| 6 | Keep | The Reincarnation Budget, paper.tex lines ≈719 to 731: the accounting defence against the "is the join announcement a round?" objection. | (b). The deep home. |

Recommendation: cut one, merge one. Cut the line 156 sentence: the fuse paragraph's job there is the Lean names and the "not a second accept protocol" disclaimer, and the round-count sentence re-sells line 100 to the same reader within sixty lines. Merge the protocol-section block at lines 276 to 279 into the fused-envelope statement: keep the first sentence as the section's wire-level anchor, cut the second (it repeats line 243) and compress the third to the phrase "in a single replication round-trip" attached to the first sentence. The introduction is then left with two tellings, each adding content, which the doctrine permits.

### 4. The join announcement refrain (C81, with C82 the accounting convention)

Table 4: The join announcement refrain (C81, with C82 the accounting convention)

| # | Recommendation | Description | Comments |
|---|---|---|---|
| 1 | Keep | Introduction, paper.tex line 156 (PDF page 2, the contributions paragraph): "that host-to-leader request is not another consensus round among the survivors." | (b). First telling, paired with the honest bootstrap obligation. |
| 2 | Keep | The Reincarnation Budget, paper.tex lines ≈726 to 731 (PDF page 9, the budget accounting defence): "That request is the client-side trigger for the protocol, not an additional consensus round among the surviving replicas." | (b). The accounting defence. |
| 3 | Keep | The Join Announcement, paper.tex lines ≈741 to 746 (PDF page 9, the announcement paragraph of §Join Announcements and Witnesses): "The announcement is an admission request, not a consensus round or an epidemic protocol." | (a). The home of the protocol. |
| 4 | Compress | Demonstration, paper.tex lines ≈1005 to 1010 (PDF page 12, the Recovery and Rejoin Paths paragraph): "This startup announcement is an admission request, not an epidemic state-synchronisation protocol." | (c). Fourth sounding. Rework the sentence to "This startup announcement is not to be confused with an epidemic state-synchronisation protocol", keep the walkthrough framing, and add a pointer to the Join Announcement paragraph at lines ≈741 to 746. |

Recommendation: compress to citation. In the demonstration, keep the walkthrough sentence ("A node with lost durable state or a fresh identity announces its intent to join through the path of Section 7") and replace the "not an epidemic..." clause with a pointer to the Join Announcement paragraph. The refrain "admission request, not a..." should sound once per act: once in the budget defence, once in the protocol home. The introduction's early telling is honest scope-setting and stays.

### 5. The security-patching benefit (C40)

Table 5: The security-patching benefit (C40)

| # | Recommendation | Description | Comments |
|---|---|---|---|
| 1 | Keep | Abstract, paper.tex lines 40 to 42 (PDF page 1): "This allows all hosts in a cluster to be security patched while normal client operations run non-stop." | Standalone, exempt. |
| 2 | Keep | Introduction, paper.tex line 74 (PDF page 1): "UVR removes this suspension". | (a). |
| 3 | Keep | Protocol section, paper.tex line 261 (PDF page 3): "all replicas in a cluster can be security patched and rebooted in rotation without taking the cluster offline." | (b). The rolling-restart scenario is the concrete use case. |
| 4 | Cut | Protocol section, paper.tex lines 272 to 274 (PDF page 4): "This allows an entire cluster to be security patched without interrupting normal client processing during business hours." | (c), confirmed. |

Recommendation: cut. The second protocol-section telling is eleven lines after the first, in the same section, and the "during business hours" flourish is pure salesmanship. The claim is fully carried by the abstract and by line 261. If the author wants the leadership-change-without-view-change-protocol point at lines 272 to 273 to survive, attach it to the crash-safety sentence at line 270 and drop the patching clause entirely.

### 6. The diskless claim (C91)

Table 6: The diskless claim (C91)

| # | Recommendation | Occurrence | Comments |
|---|---|---|---|
| 1 | Keep | The Reincarnation Budget, paper.tex lines 725 to 728 (PDF page 9): "No forced flush occurs on either path. The boot may persist identity and state for the operational reasons of Section 3.4, but no such write is a synchronous agreement, announcement or reconfiguration barrier." | The definition act. |
| 2 | Keep | Protocol section, paper.tex line 256 (PDF page 3), reworded: "As the boot fence writes are off any time-critical consensus path they may use redundant writes with quorum reads to defend against disk corruption." | The protocol act. Proposed addition after the quote: "The accompanying code includes an example using open-source TigerBeetle's redundant superblock writes. The superblock has been expanded to include the current membership, era, view and boot fence marker. This allows an operator to clean-stop all replicas to take the whole cluster down for a major software upgrade to the host application." with the citations TigerBeetleDB~\cite{tigerbeetle} for the upstream pattern and the vendored superblock~\cite{tbio-license} for our copy. |
| 3 | Keep | Discussion, paper.tex lines 842 to 861 (PDF page 10), reworded: "The agreement path of this design never touches a disk, and the motivation is evidence that disk remains the weakest link, not elegance." | The motivation act. |
| 4 | Keep | The Host's Obligations, paper.tex lines 923 to 931 (PDF page 11), reworded: "The host obligations are implicit to the construction of the accompanying Lean formalism. The accompanying Rust and Zig code are a concrete demonstration of meeting the obligations. The code is offered as a supplement to the formalism to aid in understanding of the UVR consensus algorithm; rather than offered as an authoritative reference implementation." | The obligation act. |
| 5 | Compress | Demonstration Components, paper.tex lines 966 to 969 (PDF page 12), reworked: "the protocol's one required durable write flushes the boot fence, reincarnated identity, era and view in a single disk block at a clean stop. The demonstration code extends this by flushing the cluster membership to the same disk block, allowing for clusters to grow to more than a dozen replicas without exceeding a 4k disk block. In addition, redundant superblock writes of the UVR state, the demonstration flushes its application state on clean shutdown using the dual-ring WAL-with-headers write pattern loosely based on the TigerBeetle IO subsystems." | The implementation act. Fact check: the superblock's members table holds 240 members in the 4 KiB sector (zig/vsr/superblock.zig:89,176), so "more than a dozen" holds for the record itself; the demonstration's membership WAL caps at exactly 12 (replicas_max 6 + standbys_max 6, zig/constants.zig:24-26), so the "more than a dozen" claim needs the WAL knob raised or the wording softened to "a dozen" for the demonstration path. |
| 6 | Keep | What the Demonstration Shows, paper.tex lines 1038 to 1039 (PDF page 12), reworked: "that keeps protocol state in quorum memory, performs no agreement-path \code{fsync}, and so removes the happens-before IO barrier from the nodes that did not crash so that they can continue to run under peak load. The IO barrier is the cause of the trilemma inherent in Crash-Resume consensus algorithms such as Raft, (multi-)Paxos and VR~\cite{diskless-tr}. In practice many installations choose zonal redundancy to avoid correlated failures and then defer the flush of state to disk. That does not make the algorithm safe; it relies implicitly on the contracted SLA for zonal redundancy to compensate for data loss, which looks like a good trade-off until data loss arrives. In regulated environments, even operator error or rare bugs caught in pre-production can cause significant delays and impact the release schedule. A key motivation for the invention of UVR is the experience of how compound failures that seemed safe at design time can seem almost inevitable when seen through the lens of an outage report." | The summary act. Wording of the closing sentence settled with the author. |
| 7 | Reference | Abstract, paper.tex line 52 (PDF page 1): "UVR is diskless as it only requires boot fence writes to stable storage during a clean shutdown or when a crashed replica resumes." | Reference: Table 2: The durable write / boot fence (C25, with C91 the diskless claim), rows 1 to 9. The reference stands, but the abstract's wording is the defective slop of the Andon finding: the intended semantics is the clean-stop write only, and a resumed crashed replica writes nothing. |

Recommendation: keep the hammering. This is the paper's thesis, and each occurrence serves a different act: definition, protocol, motivation, obligation, implementation, summary. The only (c) material inside this cluster is the "one durable write" phrase handled above and the Discussion's citation stack. On the stack, merge: the OpenZFS fsync anecdote and the misdirected-write anecdote are quoted both at lines 382 to 387 and at ≈845 to 850. Keep the full quotations in the Discussion, where the motivation is argued, and reduce the lifecycle paragraph to the assumption statement with a forward reference. This serves the assumption boundary without asking the reader to read the same two anecdotes twice.

### 7. Concepts re-judged by the second synthesis

- C12 / C38, the ballot pair and the epoch-to-era bridge. Introduction tellings at line 74, lines 106 to 108 and lines 131 to 135. All (b) after re-judgement. Recommendation: keep all three. Each adds a constraint: motivation, the ballot device, VR's own pair form. The bridge is the author's central move and the escalation is spiral, not circular. Optional wording tightening: the clause at lines 133 to 134 repeats line 74's phrasing almost verbatim and could cite it, but no content should be cut.
- C87, the Lamport TLA+ clarification. Tellings at ≈426 to 438 and ≈769 to 777. Both (b). Recommendation: keep both. The second is the load-bearing premise of the witness-stream safety argument and adds the TLA+ context. Compress the sentence "That fact is ambiguous in his earlier papers" to the lamport2019-turing citation, which already carries the point.
- C101, the embedded metadata store. Protocol-section plug at lines 235 to 237: (c). Recommendation: cut. "The accompanying Rust demonstration is an embeddable strong consistency meta-data store that demonstrates the utility of embedding strongly consistent meta-data which is more cost effective and less operational overhead than deploying an external strong consistency service." Section 8 makes this case properly against ZooKeeper and etcd. The protocol section needs only the first half of the passage, on redundant fence writes, which is load-bearing. Also soften line 103's "Low-latency dynamic cluster reconfiguration becomes effectively free", upgraded to (c): it elides the standby state-transfer bound that Section 7 admits. "Low-latency" alone would be defensible. "Effectively free" is not.
- C37, the twice-told CSR rejection. Lines 86 to 89 and 134 to 136. Second telling (c). Recommendation: compress to citation. Lines 134 to 136 set up Michael et al.'s suggestion, which is needed, but the ruling-out judgement at line 136 ("This was ruled out for VR due to the costs of the epoch based reconfiguration protocol") restates lines 86 to 89 within the same section. Replace with a clause such as "previously ruled out for VR (above)" or fold into the citation.
- C116 and C117, admission and eviction retellings. Line 247 against lines 263 to 268. Recommendation: merge, per verdict 1. Keep the log-prefix detail of line 247, the association of lines 249 to 257, and the re-election clause of lines 263 to 266. Cut the weaker restatement at lines 267 to 268.
- C120, the fixed-topology framing. Introduction lines 166 to 170 (b), Demonstration ≈1012 to 1015 (b, the argued home), What the Demonstration Shows ≈1034 to 1040 (c). Recommendation: cut the third. "Its crash-reincarnation scenario uses a fixed five-host topology with changing logical identities" adds nothing to the page before it. The sentence's second half, on solver and public-path test coverage, is C121's content and should stay.
- C92, the artefact paragraph in Related Work, ≈1073 to 1076. (c). Recommendation: compress to citation. One sentence pointing at the Evidence section and the repository carries the honesty without re-asserting the virtue.
- C54 and C107, the attribution statements in Related Work. Both (b) after re-judgement. Recommendation: keep both, with an optional merge of the withholding sentence at ≈1082 into the sentence before it. Attribution is honesty, and Related Work is its home.
- C71 and C18, the repetitive-construct paragraph in Related Work, ≈1066 to 1071. (b) after re-judgement. Recommendation: keep the disclaimer sentence, which is new and load-bearing, and compress the head-tail recap to a pointer at Section 6.
- C60, the introduction's mid-sequence crash safety statement, lines 137 to 140. (b) after re-judgement. Recommendation: keep. Contribution-listing in the introduction is the doctrine's explicit allowance.

## Closing statement

The paper is right to hammer what it hammers at the level of the fundamentals. The ballot pair b = (era, view) is restated at every level of formality, from the introduction's device to the system model's order to the rider's compare-and-swap, and every instance either defines or consumes it. The quorum intersection obligations are repeated five times, and each repetition points at the equations rather than restating them, which is the right way to repeat. The accept-raises-the-promise-floor property, with its Lamport TLA+ citation, is told twice, and the second telling is the premise of an entire safety argument. None of this is droning. It is the structure of a paper whose every section leans on a small set of load-bearing facts.

Where the paper blushes is in re-selling its own benefits. The protocol overview states the view bump five times, the security-patching benefit twice in eleven lines, the round-trip claim three times in the introduction, and the "one durable write" formula in four acts. The demonstration re-sells the admission-request distinction a fourth time and the fixed-topology framing a third. These are the marks of an author who has discovered something real and has not yet finished enjoying it in front of an audience. The informed reader pays for that enjoyment in skipped sentences, and the uninformed reader pays in noise that makes the load-bearing sentences harder to find.

The remedy is not a thinner paper. It is a paper that repeats its facts and cross-references its benefits. Every recommendation above keeps the hammering of fundamentals intact and targets the sales phrases, the benefit re-sales and the within-section retellings. One matter stands above all of them. The durable-write account, the paper's most-repeated claim, is stated in two mutually exclusive ways, and until that is settled the repetition question is secondary to the correctness question. The Andon verdict of Pass 6 is YES, and the position of this paper on its own repetition is that the author should stop the line, settle the boot-fence semantics, and then compress the sales layer with a free conscience.
