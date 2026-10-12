# Why diskless, 2026 — linear margin notes

Date: 2026-10-09. Provenance: every finding below was recorded by reading the named
source long-form (full writeup or full PDF) on this date; quotes are verbatim from
the extracted text with the extraction method stated per source. Fact-check pass
2026-10-09 (prior session) is incorporated where marked. Extraction: `pdftotext`
(Homebrew poppler) for all PDFs; Tavily advanced extraction for jepsen.io,
status.cloud.google.com and aws.amazon.com HTML. Untracked, uncommitted evidence
artifact; nothing here is narrative or planning.

---

## 1. Jepsen: TigerBeetle 0.16.11 (Kyle Kingsbury, 2025)

- Source: https://jepsen.io/analyses/tigerbeetle-0.16.11 (full writeup extracted;
  PDF version linked from the page). Evidence type: fault injection (protocol-aware
  file corruption nemesis, process crashes, partitions, clock faults, upgrades),
  funded by TigerBeetle under the Jepsen ethics policy.
- Versions tested: 0.16.11–0.16.30 (fixes through 0.16.45), 3–6 node clusters.

### Key claims (with anchors)

- Summary (abstract): "data loss was infrequent, and limited to just a few
  operations. For example, this run lost five acknowledged transfers which were
  created in two separate requests" — context: the undocumented
  `tigerbeetle format` reformat path (run `20250226T161747-upgrade-reformat.zip`).
- Reformat loss mechanism (§3.12, #2767): TigerBeetle had no documented path for
  replacing a node whose data file is lost or corrupted beyond repair. The
  undocumented recovery is `tigerbeetle format`, which re-initialises the node with
  an empty data file and lets automatic repair refill it. The failure mode, quoted:
  "imagine a committed operation `op` is present on two out of three nodes, and one
  of those nodes is reformatted. The cluster now has a two-thirds majority which can
  execute a view change *without* observing `op`; the operation is then lost."
  Secondary reformat hazard: formatting with a newer binary than the cluster's
  committed version crashes the node at startup (`replica.zig/open`). Jepsen's own
  advice pre-0.16.43: reformat only while the rest of the cluster is healthy, pause
  clients, and never during an upgrade. Fixed in 0.16.43 by a new
  [`tigerbeetle recover`](https://docs.tigerbeetle.com/operating/recovering/)
  command.
- Per-zone repair results (§4.1 Disk Faults):
  - Grid: "tolerated the loss or corruption of all but one copy".
  - Superblock, client replies, grid: recovered Jepsen's *helical* faults —
    "every node experienced data corruption spread across disjoint regions of the
    file" (defined §2.4: chunks rotating around the node ring; file layout is
    bit-for-bit identical between up-to-date replicas, so no single record is
    corrupted beyond repair on all copies).
  - WAL: "Helical faults in the WAL can permanently disable a TigerBeetle cluster"
    — the most recent WAL head entry is critical, nodes lag to different offsets,
    so a helical fault often corrupts the WAL head on a majority.
  - Superblock rollback: "Rolling back all four copies of a node's superblock to an
    earlier version can permanently disable a TigerBeetle node; it will crash upon
    detecting WAL entries newer than the superblock. TigerBeetle considers this
    outside their fault model, and we concur. Given that TigerBeetle performs four
    separate, sequential writes of the superblock and reads them back to confirm
    their presence, it seems remarkably unlikely to encounter this by accident."
  - Bitflips in padding or the superblock copy number caused crashes (assertion
    failures, not safety), fixed 0.16.26.
- Safety: as of 0.16.26+, findings were "consistent with TigerBeetle's claims of
  Strong Serializability" through pauses, crashes, partitions, clock errors, disk
  corruption and upgrades. Two safety bugs only (missing multi-predicate query
  results #2544; a debugging-API timestamp bug #2495). Seven crashes, mostly
  over-cautious assertions.
- Durability posture (§1): TigerBeetle claims to keep running without data loss if
  even a single replica retains a copy of a record, and combines VR with
  protocol-aware recovery (FAST '18), extensive checksums stored separately from
  data, and multiple copies of critical data. The write path syncs to disk before
  acknowledging (§3.4 of the NATS report lists TigerBeetle among systems that
  "sync data to disk before acknowledging an operation as committed").
- The one sentence the Discussion could cite (loss, not the positives): "the
  cluster now has a two-thirds majority which can execute a view change without
  observing `op`; the operation is then lost."

## 2. Jepsen: NATS JetStream 2.12.1 (Kyle Kingsbury, 2025-12-08)

- Source: https://jepsen.io/analyses/nats-2.12.1 (full writeup extracted). Evidence
  type: fault injection (bitflips/truncation of data files on a minority; simulated
  power failure via LazyFS; process pauses; partitions), independent, unpaid.
- LazyFS role confirmed: power failure = kill process + LazyFS drop of all
  un-`fsync`ed writes. LazyFS is a project of INESC TEC (Porto); Kingsbury
  (Jepsen's author) is a co-author of the LazyFS paper. The tool and the paper are
  one lineage — do not double-count them as two independent sources (the NATS
  report's acknowledgements and §4.1 say this explicitly, and note Jepsen
  contributed funds, testing and integration assistance to LazyFS).

### Key claims (with anchors)

- The 679,153 run — CONFIRMED, §3.2 (#7549): "file corruption in this test run
  caused NATS to lose 679,153 acknowledged writes out of 1,367,069 total, including
  201,286 which were missing even though later values written by the same process
  were later read." (run `20251116T061217-blk-bitflip.zip`; single-bit error in
  `.blk` files on a minority of nodes.) So: 679,153 of 1,367,069 acknowledged
  writes — ~49.7% — from a minority single-bit corruption.
- Coordinated power failure, default ~2-minute fsync interval (§3.4, #7564): "By
  default, NATS calls `fsync` to flush data to disk only once every two minutes,
  but acknowledges messages immediately." Simulated power failures lost "roughly
  thirty seconds of writes: 131,418 out of 930,005 messages" (14.1%).
- Minority single-bit errors → split-brain (§3.2): one run acknowledged 1,479,661
  messages; bitflips on n1 and n3 caused n1, n3 and n5 to lose up to 78% of them;
  n1 lost 852,413, n3+n5 lost 1,167,167 "despite n5's data files remaining intact".
- Single OS crash is enough in principle (§3.5, #7567): a committed op held
  only in memory on a bare majority + one crash + an asynchronous network ⇒ data
  loss and a persistent split-brain that survived full restart and network healing
  (test `20251119T155654.398-0600.zip`; loss windows ≈ `sync_interval`).
- Snapshot-file corruption deletes the whole stream (§3.3, #7556): a node with a
  corrupted snapshot became metadata leader "despite its corrupt state", decided
  the stream was orphaned, and deleted all its files ("Detected orphaned stream
  'jepsen > jepsen-stream', will cleanup").
- The authoritative sentence for lazy-sync (Raft thesis, quoted by Jepsen §3.4):
  "Raft could be extended in similar ways to support disk-less operation, but we
  think the risk of availability or data loss usually outweighs the benefits."
  (Ongaro, §11.7.3.) This is the field's own wording for why the consensus path
  syncs first.
- The one sentence the Discussion could cite: "679,153 acknowledged writes out of
  1,367,069" lost from minority single-bit corruption, or the lazy-fsync one:
  "NATS calls `fsync` … only once every two minutes, but acknowledges messages
  immediately."

## 3. LazyFS — "When Amnesia Strikes: Understanding and Reproducing Data Loss Bugs
with Fault Injection" (Ramos, Azevedo, Kingsbury, Pereira, Esteves, Macedo, Paulo,
PVLDB 17(11):3017–3030, July 2024; DOI 10.14778/3681954.3681980)

- Source: https://www.vldb.org/pvldb/vol17/p3017-ramos.pdf (14 pages, `pdftotext`,
  full text extracted). Evidence type: fault injection (FUSE file system holding
  all writes in an internal page cache flushed only on explicit `fsync`/`fdatasync`
  — "It does not perform background flushes to the next I/O layer" §3.2 — enabling
  lost-write and torn-write (linear and non-linear) injection).
- Bug census (abstract + §1): "seven important systems: PostgreSQL, etcd,
  Zookeeper, Redis, LevelDB, PebblesDB, and Lightning Network … reproduction of
  twelve known bug reports either containing manual and complex steps, or partial
  and ambiguous information … we identify eight new bugs, from which four are
  already confirmed by the developers." So: 12 previously reported bugs
  reproduced, 8 new, 4 confirmed (#16, #17, #18, #20). The fact-check's
  "12 previously reported + 8 new" is correct.
- etcd split-brain after simulated power loss — CONFIRMED, Bug #20 (§5.4, Fig. 7):
  LazyFS integrated with Jepsen; "lost write faults are injected every 15 seconds …
  these simulated crashes cause data inconsistency within etcd's cluster where
  replicas start to diverge in the value for a given key, suggesting a split-brain
  scenario … The etcd team confirmed this bug in version 3.4, but has not yet
  identified a specific cause for it." (Reference [8] of the paper: etcd, 2022,
  "Possible split-brain & loss of committed write with loss of un-fsynced data".)
  etcd's robustness lane uses LazyFS officially — etcd-io/etcd#16597: "Etcd
  robustness tests utilize new LazyFS feature to simulate power failure" (title
  confirmed via GitHub API 2026-10-09).
- New-bug list: #13/#14 PebblesDB lost-write (unrestartable metadata corruption /
  silent KV loss), #15 PebblesDB non-linear torn write corruption, #19 etcd WAL
  lost write ("snapshot not found" misleading error), #16/#17/#18 etcd torn writes
  to the 16 KiB bootstrap write (`member/snap/db`; "invalid database", "BUS
  error", "file size too small" after the maintainers' proposed fix), #20 etcd
  split-brain (above).
- Lineage note (carry into any citation): Kyle Kingsbury is a co-author; the Jepsen
  power-failure tool is LazyFS. One tool, one lineage, two documents.

## 4. "What's the Story in EBS Glory: Evolutions and Lessons in Building a Block
Store" — Weidong Zhang et al., FAST '24 — the 37% FPGA question RESOLVED

- Source: https://www.usenix.org/system/files/fast24-zhang-weidong.pdf (full text,
  `pdftotext`; printed page of the passage = 287, §5.1 "Offloading BlockClient").
- VERDICT: the author's claim is SUPPORTED, with exact wording now pinned:
  "Specifically, 37% of data corruption incidents, as identified by CRC mismatches,
  are directly caused by FPGA-induced errors such as overheating, signal
  interference, and timing issues. This is because FPGAs are sensitive to
  environmental conditions and require precise timing, which can be disrupted by
  various factors like temperature fluctuations and electrical noise. Moreover,
  FPGA-related issues account for 22% of BlockClient's operational downtime."
- What it is precisely: Alibaba's BlockClient (the EBS host-side client) first
  shipped FPGA offloading of storage/network virtualisation; after "several years
  of running in production, we discovered that FPGA is actually not the ideal
  candidate for BlockClient offloading. The major drawback is the instability."
  They dropped FPGA for ASIC ("the failure rate of ASICs is an order of magnitude
  lower than that of FPGAs", ~5% of the CapEx, ~1/3 the power). The paper's
  summary table prose (§3) repeats the 22% downtime figure.
- Fine print for any citation: the 37% is of EBS *data corruption incidents
  identified by CRC mismatches on the client path*, attributed to FPGA-induced
  errors — exotic/offload hardware is a corruption source, not a defence. It is
  the what-about-ism answer in one sentence: the hyperscaler tried the exotic
  hardware and ate the corruption.
- Also useful from the same paper (data-scrub colour, §4.4): background "data
  scrubbing, which performs periodical scanning to detect anomalies such as disk
  corruption and CPU silent data errors", all DataFiles scanned every 15 days.
- The one sentence the Discussion could cite: "37% of data corruption incidents,
  as identified by CRC mismatches, are directly caused by FPGA-induced errors."

## 5. SOSP '23 CPU SDC — "Understanding Silent Data Corruptions in a Large
Production CPU Population" (Wang, Zhang, Wei, Wang, Wu, Luo; Alibaba)

- Source: https://yangwang83.github.io/papers/sosp2023-Wang.pdf (full text,
  `pdftotext`). Already confirmed 2026-10-09; detail extracted now.
- Anchors: Observation 1 (§3.1): "3.61‱ of the CPUs are identified to cause SDCs
  in our study" — pre-production 3.262‱ + regular 0.348‱ (Table 1; 90.36% caught
  pre-production). Per-model failure rates ranged 0.082‱ to 9.29‱ (Table 2).
  Context given: consistent with Google ("the order of a few mercurial cores per
  several thousand machines") and Meta ("hundreds of CPUs … in hundreds of
  thousands of machines").
- Two SDC types (§3.3): "SDCs with computation type are due to defective
  arithmetic operations, including arithmetic logic computation, vector operations
  and floating point calculation. SDCs with consistency type are due to defective
  features related to consistency guarantee, such as cache coherency and
  transactional memory." 19 of 27 examined faulty processors are computation
  type. Float-point skew: "for floating point calculations, SDCs are more likely
  to cause bitflips in the fraction part, which only cause a small loss of
  accuracy due to floating point encoding … and thus render existing accuracy-based
  detection techniques less effective."
- Fine print (must survive into any citation): the 3.61‱ is CPUs exhibiting SDCs,
  not corruption incidents on disk and not corruption incidents per se.

## 6. Provider postmortems — official data-integrity wording PINNED

### (a) Google GCVE/UniSuper, May 2024
Already confirmed 2026-10-09. Source:
https://cloud.google.com/blog/products/infrastructure/details-of-google-cloud-gcve-incident
(internal tool left a parameter blank; private cloud auto-deleted at term end;
recovered via platform backups). Config/automation fault, not storage-fault.

### (b) Google, 12 June 2025 (global ~3 h API outage)
- Source: https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW (official
  incident page, full text extracted, incl. the 13 Jun 2025 16:45 PDT Incident
  Report).
- Root cause, official wording: "a policy change was inserted into the regional
  Spanner tables that Service Control uses for policies. Given the global nature
  of quota management, this metadata was replicated globally within seconds. This
  policy data contained unintended blank fields." → null-pointer crash loop in the
  Service Control binary in every region; 503s globally for ~3 h; us-central1
  dragged on by a herd effect on Spanner.
- Data-integrity wording PINNED: "Prevent our API management platform from failing
  due to invalid or corrupt data" (immediate path forward, item 1 of the mini
  report and echoed in the full report) — the official word for the fault is
  *invalid or corrupt data*; it is a control-plane metadata corruption event, not
  storage data loss. There is no data-loss claim in the report; existing streaming
  and IaaS resources were explicitly "not impacted".
- The one sentence the Discussion could cite: "a policy change … replicated
  globally within seconds … contained unintended blank fields", with the remediation
  "Prevent our API management platform from failing due to invalid or corrupt
  data."

### (c) AWS, 19–20 October 2025 (us-east-1)
- Source: https://aws.amazon.com/message/101925/ — official title confirmed:
  "Summary of the Amazon DynamoDB Service Disruption in the Northern Virginia
  (US-EAST-1) Region" (full text fetched and searched).
- Root cause, official wording: "a latent race condition in the DynamoDB DNS
  management system that resulted in an incorrect empty DNS record for the
  service's regional endpoint (dynamodb.us-east-1.amazonaws.com) that the
  automation failed to repair." Mechanism: DNS Planner / DNS Enactor race — a slow
  Enactor's stale plan check passed after long retries, an older plan overwrote the
  newer one, the newer Enactor's clean-up deleted it, "all IP addresses for the
  regional endpoint were immediately removed", and the system was "left in an
  inconsistent state that prevented subsequent plan updates" — manual
  operator intervention required. Cascade: DynamoDB → DWFM leases → EC2 launches →
  Network Manager propagation → NLB health checks → Lambda/ECS/Redshift/Connect.
- The official sentence about data: THE OFFICIAL POSTMORTEM CONTAINS NO SENTENCE
  SAYING "no customer data was lost". A search of the fetched page finds zero
  occurrences of "no customer data". The only data-motion wording in the report is
  about replication lag, not loss: "Customers with DynamoDB global tables were
  able to successfully connect to and issue requests against their replica tables
  in other Regions, but experienced prolonged replication lag to and from the
  replica tables in the N. Virginia (us-east-1) Region." Any "no customer data was
  lost" phrasing in circulation is third-party press/summary language, NOT an
  official AWS sentence — do not put it in the paper as a quotation.
- The one sentence the Discussion could cite: "an incorrect empty DNS record for
  the service's regional endpoint … that the automation failed to repair."

## 7. Foundational set (one pass each)

### (a) FAST '08 — Bairavasundaram et al., "An Analysis of Data Corruption in the
Storage Stack"
- Source: https://www.usenix.org/legacy/event/fast08/tech/full_papers/bairavasundaram/bairavasundaram.pdf
  (`pdftotext`, abstract + key sections).
- Claims: "analyze corruption instances recorded in production storage systems
  containing a total of 1.53 million disk drives, over a period of 41 months";
  "more than 400,000 instances of checksum mismatches"; nearline drives corrupt
  "an order of magnitude more often than enterprise class disk drives"; corruption
  can affect multiple sectors and multiple consecutive LBA blocks — i.e. not a
  single-sector phenomenon. Defines silent data corruption as data "silently
  corrupted with no indication from the drive".
- The sentence: "more than 400,000 instances of checksum mismatches" across 1.53
  million drives over 41 months.

### (b) FAST '07 — Schroeder & Gibson, "Disk Failures in the Real World"
- Source: https://www.cs.toronto.edu/~bianca/papers/fast07.pdf (`pdftotext`).
- Claims: ~100,000 disks, 5-year window, datasheet MTTF 1.0–1.5 M hours "suggesting
  a nominal annual failure rate of at most 0.88%. We find that in the field,
  annual disk replacement rates typically exceed 1%, with 2-4% common and up to
  13%" observed on some systems; failure rate not constant (bath tub, plus
  degradation); little difference between SCSI/FC/SATA — "disk-independent factors"
  dominate.
- The sentence: "annual disk replacement rates typically exceed 1%, with 2-4%
  common and up to 13%".

### (c) FAST '16 — Schroeder, Lagisetty, Merchant, "Flash Reliability in
Production: The Expected and the Unexpected" (Google SSDs)
- Source: https://storageconsortium.de/files/downloads/23105-fast16-papers-schroeder.pdf
  (`pdftotext`). (USENIX's own PDF path 404s; this mirror carries the FAST '16
  proceedings PDF.)
- Claims: "a large-scale field study covering many millions of drive days, ten
  different drive models, different flash technologies (MLC, eMLC, SLC) over 6
  years of production use in Google's data centers"; "The widely used metric UBER
  (uncorrectable bit error rate) is not a meaningful metric, since we see no
  correlation between the number of reads and the number of uncorrectable errors";
  no evidence SLC beats MLC on failure rate; dense (MLC) drives have higher
  uncorrectable-error rates.
- The sentence: "The widely used metric UBER … is not a meaningful metric."

### (d) FAST '18 — Alagappan et al., "Protocol-Aware Recovery for Consensus-Based
Storage" (already cited in paper.tex as `par`)
- Source: https://www.usenix.org/system/files/conference/fast18/fast18-alagappan.pdf
  (`pdftotext`).
- Claims: LogCabin (Raft) and ZooKeeper (Zab), and etcd — "the original systems
  remain unsafe or unavailable in many cases" under injected storage faults
  (bitflips, torn writes, lost writes, misdirected writes); a single storage fault
  on a node can render the system unavailable (crash-on-checksum) or unsafe (data
  loss); protocol-aware recovery (CTRL versions) recovers safely. This is the
  prior evidence that consensus systems must reason about disk faults *as the
  protocol sees them* — which is the position uVRR takes to the protocol level.
- The sentence: "can lose data or become unavailable" under minority storage
  faults (with LogCabin/ZooKeeper named).

### (e) OSDI '14 — Pillai et al., "All File Systems Are Not Created Equal"
Already cited (`allfs`); not re-read. 60 crash-consistency vulnerabilities across
file systems and applications.

### (f) ATC '13 — Cidon et al., "Copysets: Reducing the Frequency of Data Loss in
Cloud Storage"
- Source: https://www.usenix.org/system/files/conference/atc13/atc13-cidon.pdf
  (`pdftotext`).
- Claim: "random replication is almost guaranteed to lose data in the common
  scenario of simultaneous node failures due to cluster-wide power outages"; in a
  5000-node RAMCloud cluster under a power outage, random replication loses data
  with 99.99% probability, copysets 0.15%; Facebook HDFS 22.8% → 0.78%. The
  correlated-failure data-loss model: power/grid events are not single-node, so
  the probability-of-loss calculus must be over correlated failure.
- The sentence: "random replication is almost guaranteed to lose data in the
  common scenario of simultaneous node failures due to cluster-wide power
  outages."

### (g) NSDI '13 — Wang et al., "Robustness in the Salus Scalable Block Store"
- Source: abstract only (https://www.usenix.org/conference/nsdi13/technical-sessions/presentation/wang_yang
  via Tavily; PDF path 404 — marked PARTIAL). EBS-like robustness design: active
  (top-level) replication of the database computation and data, halving network
  I/O, with strong end-to-end correctness guarantees. Light: design existence
  proof, not a measurement. Only useful if a sentence needs "a replicated block
  store can be built for robustness" — otherwise skip.

### (h) ATC '21 — Wei et al., "Characterizing and Optimizing Remote Persistent
Memory with RDMA and NVM"
- Source: https://www.usenix.org/system/files/atc21-wei.pdf (`pdftotext`).
- Claim (the NVM what-about-ism in one line): "one-sided RDMA-NVM WRITE is not
  persistent" — "In the first case (❶), the data is not persistent because it
  still resides in the volatile processor cache when the client receives the
  response. In the third case (❸), the data is cached at the RNIC's internal
  buffer when the client believes the write has finished. RNIC is not in the
  persistent domain." A remote-write completion can precede persistence; one-sided
  RDMA has no cache-flush instruction.
- The sentence: "one-sided RDMA-NVM WRITE is not persistent."

### (i) Gatla et al. 2023, "Understanding Persistent-memory-related Issues in the
Linux Kernel" (DOI 10.1145/3605946)
- Source: ACM DL metadata via search (NOT RUN: full text not fetched). One
  sentence's worth: a comprehensive study of persistent-memory-related bugs in the
  Linux kernel (patch categories, triggering conditions, fix strategies) — the
  catalogue for "NVM has its own failure modes in production kernels". Marked
  PARTIAL (metadata confirmed, text not read).

---

## Dedupe table (vs. the existing bank and paper.tex, lines 85–102)

| Finding | Existing bank / paper.tex | This pass | Rule |
| --- | --- | --- | --- |
| SSD density up, durability/reliability down | zhang2024 (MSFRD, ATC'24), cited | not re-read (already verified) | one citation |
| NVRAM not magic / new failure models | duan2025 (Open CAS, ATC'25), cited | not re-read | one citation |
| fsync lies | norris2024 (Klara/AsiaBSDCon), cited | not re-read | backup only |
| WAL off local disks, latency/cost | kuschewski2026 (BtrLog), bank only | not re-read | context only |
| EBS tail latency | hu2026 (NSDI'26), bank only | not re-read | context only |
| Michael et al. diskless lineage quotes | diskless TR16 quotes in bank | TR17 read long-form here | **cite TR17/DISC17, not TR16** |
| Protocol-aware recovery | `par` (FAST'18) cited, paper.tex:979 | numbers re-extracted here | one citation |
| Correlated-failure data loss | — | Copysets (ATC'13) — new | new citation candidate |
| Crash-consistency complexity of real fs/apps | `allfs` cited | not re-read | one citation |
| Optimistic crash consistency | `optimistic-crash` cited | not re-read | one citation |
| Jepsen TigerBeetle reformat loss | — | full writeup here | new citation candidate |
| Jepsen NATS lazy-fsync + corruption loss | — | full writeup here | new citation candidate |
| LazyFS power-failure tooling | — | PVLDB'24 paper here | new citation candidate (one lineage with Jepsen) |
| 37% FPGA corruption | — | RESOLVED, FAST'24 §5.1 | new citation candidate |
| CPU SDC 3.61‱ | — | already confirmed; details here | new citation candidate |
| Provider postmortems | — | Google '24 (prior pass), Google 12-Jun-25, AWS 19–20-Oct-25 pinned here | cite official URLs only |
| fsync-before-ack as consensus norm | — | NATS report quotes Raft thesis §11.7.3 + Paxos Made Live | use via Jepsen or the thesis directly |

No double-citing: do NOT cite both the NATS Jepsen report and the LazyFS paper for
the same power-failure tool (one lineage); cite the NATS report for the *loss
numbers* and LazyFS for the *methodology/bug census*.

---

## Glossary

- **DCR (Diskless Crash-Recovery)** — Michael et al.'s failure model: a process may
  crash at any time and, on restart, "loses all state it had before the crash
  except for its identity"; it must run a recovery protocol before it is
  OPERATIONAL again. (TR17 §3.)
- **CRSS** — Crash-Recovery with Stable Storage: the classic model in which a
  recovering process reloads its prior state from its own disk.
- **Crash-stop (CS)** — processes that fail never rejoin.
- **Unstable quorum** — a quorum whose members can forget their part of the write
  by crash-and-recovery before the operation completes, so "a majority of processes
  acknowledge a write operation, and yet processes can still subsequently lose that
  knowledge" (TR17 §1, §4.1).
- **Crash-consistent quorum** — a quorum of responses during which "no recoveries
  of processes in the quorum happen" (Definition 2, TR17 §4.2).
- **Crash vector** — per-process vector of the latest known incarnation ID of each
  process, attached to protocol messages to detect that a reply came from a
  superseded incarnation (TR17 §4.2).
- **Incarnation ID** — a per-restart unique identifier distinguishing incarnations
  of one process (TR17 §3); required to defeat replay (Theorem 1).
- **VSS (virtual stable storage)** — a shared SWSR atomic *set* built on
  crash-consistent quorum writes, one per process, emulating a local disk; "any
  correct protocol in the CRSS model can then be converted into a safe protocol in
  the DCR model, wherein processes write to crash-consistent quorums instead of
  stable storage" (TR17 §5.2). NOTE: the names "ViewSS"/"EpochSS" appear in NO
  Michael et al. document — see Resolved claims.
- **Quorum promise** — the durable record produced by ACQUIRE-QUORUM: a
  crash-consistent set of ACQUIRE-REP messages showing that the senders knew a
  value and will not forget it (Definitions 6–7, TR17 §4.3; Theorems 2–3).
- **Stable storage** — the disk/flash abstraction protocols assume survives
  crashes (write-then-fsync, fsync-before-ack); its emulations and its failures
  are the subject of the storage papers above.
- **SDC (silent data corruption)** — data corrupted with no error surfaced by the
  device (CPU: SOSP '23; storage stack: FAST '08).
- **LazyFS** — FUSE file system that retains writes in an internal page cache,
  flushing only on explicit fsync, to inject lost and torn writes (power failure
  = kill + clear cache). PVLDB '24 paper; Jepsen's power-failure tool.
- **Torn write** — a write partially persisted (linear: a prefix; non-linear:
  arbitrary page subset, "thanks to (e.g.) IO cache reordering").
- **Helical fault** — Jepsen TigerBeetle §2.4: corruption of disjoint regions on
  every node of the cluster, rotating around the node ring, so no single record is
  corrupted beyond repair on all replicas.
- **Protocol-aware recovery** — FAST '18: recover consensus storage by letting the
  replication protocol interpret the fault and repair, instead of crashing or
  serving corrupted data.
- **Superblock** — the boot-critical record TigerBeetle keeps in four spaced,
  checksummed copies (with a per-copy number to catch misdirected writes);
  uVRR's zig superblock follows the same pattern at clean shutdown/boot.
- **Reformat loss path** — TigerBeetle-specific: re-initialising a lost node with
  `tigerbeetle format` can produce a two-thirds majority that view-changes past a
  committed operation (Jepsen §3.12).
- **fsync-before-ack** — the consensus norm: "all writes have to be flushed to disk
  immediately before the system can proceed any further" (Paxos Made Live); Raft
  thesis §11.7.3's stated alternative (async flush) trades "data loss … in
  catastrophic events".

---

## Lineage / dependency analysis

Years and dependencies, oldest to newest:

- 2007 — Schroeder & Gibson (FAST '07): disk replacement rates 1–13%, correlated.
  Foundation for everything; cited by FAST '08 and by the whole fleet-measurement
  literature.
- 2008 — Bairavasundaram et al. (FAST '08): first corruption-at-scale study
  (400k+ checksum mismatches, 1.53 M drives, 41 months). Cited by FAST '18 PAR and
  by the Jepsen file-corruption nemesis design.
- 2013 — Copysets (ATC '13): correlated power-outage data-loss probability model.
  Pillai allfs (OSDI '14): 60 crash vulnerabilities; cited by paper.tex already and
  by duan2025's ATC'25 lineage. Salus (NSDI '13): robustness-by-design block store.
- 2016 — Schroeder et al. (FAST '16): Google SSD field reliability; UBER not
  meaningful. Together with FAST '07/'08 this is the *foundational* floor: three
  fleet-scale studies, one per media generation (disk, corrupting stack, flash).
- 2017 — Michael, Ports, Sharma, Szekeres (DISC '17 + TR17): the DCR model,
  crash-consistent quorums, VSS, the lift; shows VR Revisited / Paxos Made Live /
  JPaxos diskless recoveries unsafe. Foundational on the *protocol* side.
- 2018 — Alagappan et al. (FAST '18 PAR): real systems (ZooKeeper, LogCabin, etcd)
  unsafe or unavailable under storage faults. Depends on FAST '08's corruption
  taxonomy; is the direct ancestor of TigerBeetle's recovery design and of Jepsen's
  file-corruption nemesis.
- 2023 — SOSP '23 CPU SDC: the SDC story moves from disk to CPU; the CACM 2026
  follow-up restates 3.61‱. Depends on nothing in the set; stands alone.
- 2024 — LazyFS paper (PVLDB '24): formalises power-failure injection; the 12+8
  bug census. Same lineage as Jepsen (Kingsbury co-author). FAST '24 EBS Glory:
  hyperscaler corruption attribution (37% FPGA).
- 2025 — Jepsen TigerBeetle 0.16.11 (June 2025, funded, protocol-aware corruption
  nemesis; explicitly builds on FAST '18's protocol-aware recovery), Jepsen NATS
  2.12.1 (December 2025, LazyFS-based power failures). FAST '25 "Evolving the
  Cloud Block Store" (EBS3): FPGA offload architecture context for FAST '24.
- 2026 — CACM SDC follow-up; the bank's 2024–2026 items (MSFRD, Open CAS, BtrLog,
  NSDI '26 EBS tail).

**Tip-of-the-spear (2024–2026)**: Jepsen TigerBeetle, Jepsen NATS, LazyFS paper,
FAST '24 EBS Glory, SOSP '23/CACM, and the bank's ATC'24/ATC'25/PVLDB'26/NSDI'26
items. **Foundational (2007–2018)**: FAST '07, FAST '08, Copysets, allfs, FAST '16,
Michael et al. 2017, FAST '18. The Discussion's stated-as-reality paragraph should
rest on at most one 2024–2026 measurement (already in the bank: zhang2024,
duan2025) and reach for the foundations only where a specific claim needs a foot.

---

## Resolved claims

1. **37% FPGA** — SUPPORTED. FAST '24 (Zhang et al.), §5.1, p. 287: "37% of data
   corruption incidents, as identified by CRC mismatches, are directly caused by
   FPGA-induced errors such as overheating, signal interference, and timing
   issues." Plus 22% of BlockClient downtime from FPGA-related issues; ASIC failure
   rate "an order of magnitude lower". Fine print: this is BlockClient-path
   corruption incidents, EBS2 era.
2. **NATS 679,153 run** — CONFIRMED with exact wording: "lost 679,153 acknowledged
   writes out of 1,367,069 total, including 201,286 which were missing even though
   later values written by the same process were later read" (§3.2, #7549, run
   `20251116T061217-blk-bitflip.zip`). The author's figure was right; the precise
   denominators are as quoted here.
3. **Postmortem official wordings** — pinned:
   - Google 12 Jun 2025: "This policy data contained unintended blank fields";
     remediation "Prevent our API management platform from failing due to invalid
     or corrupt data." No data-loss claim. URL:
     https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW
   - AWS 19–20 Oct 2025: "an incorrect empty DNS record for the service's regional
     endpoint … that the automation failed to repair." URL:
     https://aws.amazon.com/message/101925/. **The official postmortem contains no
     "no customer data was lost" sentence** — that phrasing is third-party only.
     The closest official wording is the global-tables "prolonged replication lag"
     sentence.
4. **LazyFS bug list** — 12 previously reported bugs reproduced (5 with manual/complex
   steps + 7 ambiguous), 8 new (PebblesDB #13–15, etcd #16–19, etcd #20 with
   Jepsen), 4 developer-confirmed (#16–18, #20). The etcd split-brain after
   simulated power loss is Bug #20, confirmed by the etcd team in v3.4; etcd's
   robustness lane officially uses LazyFS (etcd-io/etcd#16597).
5. **ViewSS/EpochSS naming** — NOT FOUND in any Michael et al. document. The
   DISC '17 proceedings, TR17, and the superseded TR16 all use **VSS — virtual
   stable storage** (a single SWSR atomic set per process) and the **crash vector**
   / crash-consistent-quorum primitives. JPaxos's "epoch-based recovery" and
   "epoch vectors" are the nearest relative of an "EpochSS" name, and they are
   shown *unsafe* in TR17 Appendix B.3. The Discussion must use their vocabulary:
   DCR, crash-consistent quorum, crash vector, quorum promise, virtual stable
   storage. Do not put ViewSS/EpochSS in the paper as if it were theirs.

---

## TigerBeetle exposure — evidence table (the section is NOT CONFIRMED)

Evidence only. The comparison's facts, not a section:

| | TigerBeetle (revendored by uVRR) | uVRR |
| --- | --- | --- |
| Consensus-critical durable writes | Yes: WAL fsync before ack; superblock, WAL, grid, client replies all live on disk on every replica | None: agreement path never touches a disk (paper.tex p-1-3); durable writes only at clean shutdown/boot |
| Superblock surface | 4 spaced sequential writes, each read back to confirm; per-copy number catches misdirected writes; rollback of all four copies can permanently disable the node | Zig superblock: four spaced writes, quad-written and checksummed, off the critical path (§2.1) |
| WAL surface | WAL is the loss-critical zone: helical faults can disable the cluster; WAL head is the single point | Double WAL ring flush at shutdown/boot only; never during reconfiguration |
| Reconfiguration-time durability | Reformat during upgrade is the dangerous window (crash on startup; two-thirds-majority view change past a committed op) | Never durable writes during reconfiguration; voting capacity restored through committed membership changes |
| Loss path found by Jepsen | `tigerbeetle format` reformat → two-thirds majority view-changes past a committed op (5 acknowledged transfers lost, run 20250226T161747) | Crash-stop reincarnation: the crashed identity is final; the replacement joins under a fresh identity, so no reformatted *third copy* re-enters a majority |
| Repair strengths (their credit) | Protocol-aware recovery repairs bitflips/misdirected/lost writes; best zones: superblock, client replies, grid; helical faults survivable in those zones | Not claimed here — uVRR's claim is *less exposure*, not better repair |
| Residual exposure both share | A minority of nodes totally lost simultaneously can lose data (their claim: single-replica retention keeps the record) | Clean shutdown/boot writes still depend on the disk being honest at those moments |

What "less disk exposure" can and cannot claim from this table: uVRR has no
consensus-critical fsync and no reconfiguration-time durable writes, so the
Jepsen loss paths (WAL-head corruption on a majority, reformat view-change) have
no analogue on its critical path; but uVRR's boot superblock shares the
superblock-rollback exposure class, and both designs lose data if a majority of
nodes lose storage at once.

---

## Michael et al. 2017 — the long-form answer (their vocabulary)

Sources: DISC 2017 (LIPIcs 46, paper 36, DOI 10.4230/LIPIcs.DISC.2017.36;
https://drkp.net/papers/recovery-disc17.pdf) and the extended version
(UW-CSE-17-08-01, https://syslab.cs.washington.edu/papers/recovering-tr17.pdf;
appendices A–C are absent from the proceedings and it supersedes TR
UW-CSE-16-08-02).

- **The DCR model, stated their way** (TR17 §3): asynchronous system of n
  processes; a crashing process "loses its state, and is considered DOWN"; on
  restart it "(1) knows it is restarting, (2) knows its unique name … and (3) can
  obtain an incarnation ID that is distinct from all the ones that it previously
  obtained". The restart must "run a distinct recovery protocol"; it is RECOVERING
  until that terminates, then OPERATIONAL. Recovery termination is a liveness
  obligation: "a recovering process eventually completes recovery and becomes
  OPERATIONAL, as long as it does not crash again". Failure bounds are stated over
  OPERATIONAL processes ("fewer than half of the processes can be either DOWN or
  RECOVERING"), which is exactly what circumvents Aguilera et al.'s
  one-never-failing-process impossibility.
- **Crash-consistent quorums** (§4): what breaks without them — the *unstable
  quorum*: "it is possible for a majority of processes to acknowledge a write
  operation, and yet processes can still subsequently lose that knowledge after
  crash and recovery" (§1). Their guarantee: an operation is recoverable once
  stored by a crash-consistent quorum, "one where no recoveries of processes in
  the quorum happen during the quorum responses" (Definition 2), identified by the
  crash vector; Theorems 2–3 then give persistence and acquisition of quorum
  knowledge.
- **How stable storage is emulated** (§5.2 — VSS, not "ViewSS/EpochSS"): each
  process owns a shared SWSR atomic *set* maintained by crash-consistent quorum
  writes; "values read during recovery should be written back to ensure atomicity".
  Writes cost one round ("requiring only a single round of communication for
  writes"). The conversion rule: "any correct protocol in the CRSS model can then
  be converted into a safe protocol in the DCR model, wherein processes write to
  crash-consistent quorums instead of stable storage." This is the "lift": in the
  proceedings abstract, "It can be used to lift any existing algorithm from the
  traditional Crash-Recovery model to the DCR model" — stated as a transformation,
  never formalised as a numbered theorem. A recovering process reads its own set
  (the disk's contents) from a crash-consistent quorum and writes it back.
- **The three algorithms with bugs** (§6 + Appendix B, all with full traces):
  1. **VRR (VR Revisited)** — Appendix B.1: the recovery protocol "continues to
     maintain this promise" that "once a node has sent a VIEW-CHANGE message, it
     processes no further requests from the previous view's leader" fails: "rather
     than a node 'forgetting' that it sent a VIEW-CHANGE message on a crash, it
     can forget that it sent a START-VIEW-CHANGE." 3-node trace (Fig. 1) with
     network reordering; and a 7-node trace (Fig. 2) "even with FIFO
     communication channels". Result: a new leader can "mistakenly overwrite the
     decision of a previous leader".
  2. **Paxos Made Live** — Appendix B.2: Google's diskless recovery makes a
     recovering replica wait "until it observes a completed instance of successful
     consensus after its recovery". "Although it protects against losing
     ACKNOWLEDGMENTs … it does not protect against losing PROMISEs made to
     potential new leaders, which can lead to a new leader deciding a new value
     for a prior successful instance of consensus" (5-node trace, Fig. 3).
  3. **JPaxos** — Appendix B.3: epoch-based recovery treats recovery as complete
     on "RECOVERY-ANSWER messages from a quorum of replicas", where their protocol
     "requires recovery responses from a crash-consistent quorum of replicas".
     Consequence: "JPaxos can allow a node to recover in a way that simultaneously
     (1) causes the node to lose the promise that it made in a previous
     PREPARE-OK, yet (2) does not allow other nodes to detect that the promise
     might have been lost" (5-node trace, Fig. 4).
  The author's "three algorithms had a problem" is confirmed: VR Revisited, Paxos
  Made Live, JPaxos.
- **Their repaired-VRR recovery** (what "do what they do" would mean): either
  (a) equip each replica with VSS and replace every stable-storage write with a
  VSS write to a crash-consistent quorum — evaluated in Appendix C on the
  reference VR codebase ("less than 100 [lines] had to be modified"), throughput
  indistinguishable, one round trip to persist the crash vector and recover state;
  or (b) use the ACQUIRE-QUORUM/READ-QUORUM primitives directly. Either way, the
  recovering replica reconstructs *both its state and its past promises* — view
  change commitments included — from quorum state, keyed by incarnation IDs.
- **uVRR's difference, in their vocabulary**: uVRR adopts their DCR-style
  discipline — crash final for the protocol identity, a fresh incarnation on
  rejoin — but it does NOT resurrect voting capacity by emulating the old
  identity's promises from quorum state. Instead the replacement process joins
  under a fresh identity and acquires voting authority through *committed
  membership changes* (increment of the new, decrement/leave of the old), so no
  promise of the crashed identity ever needs to be reconstructed: there is no
  VIEW-CHANGE promise to relearn, because the identity that made it never
  operates again. Where their fix answers "how does a crashed replica recover its
  promises?", uVRR's answer is "make the crash final, and elect the replacement
  through the same committed log" — reconfiguration as the recovery mechanism.
  Their VSS answers the same instability-of-quorums problem at the storage layer;
  uVRR dissolves it at the identity layer. Both reject the unstable quorum; the
  poison-pill sentence writes itself in their terms: crash-consistent quorums
  emulate the disk from majority state; uVRR removes the disk's job entirely and
  restores voting capacity through committed reconfiguration.
- **Version to cite**: cite the DISC '17 proceedings (peer-reviewed, DOI) and,
  where the counterexample detail matters, the extended TR UW-CSE-17-08-01; the
  paper's current `diskless` key points at the superseded UW-CSE-16-08-02 and
  should be re-pointed (another lane's job — Zotero already has
  `diskless-disc2017` = 9UDNVRUD).

---

## Recommended minimal citation set

### Discussion's stated-as-reality paragraph (≤ ~10 lines, one breath)

1. zhang2024 (MSFRD, ATC '24) — already cited: density up, durability down.
2. duan2025 (Open CAS, ATC '25) — already cited: NVRAM not magic.
3. norris2024 — already cited (backup colour, keep at most).
4. NEW, the one 2024–2026 addition worth the space: **Jepsen NATS 2.12.1** (or
   TigerBeetle 0.16.11 — pick ONE; NATS is the harder number: 679,153 of
   1,367,069 acknowledged writes from a minority bitflip, and the lazy-fsync
   131,418/930,005). URL https://jepsen.io/analyses/nats-2.12.1.
5. The what-about-isms, one clause each: **FAST '24 EBS Glory** (37% of corruption
   incidents from FPGA errors; URL
   https://www.usenix.org/conference/fast24/presentation/zhang-weidong) and, only
   if a second clause fits, **SOSP '23** (3.61‱ of CPUs; fine print: CPUs, not
   disks). The postmortems are colour, not citations — at most one (AWS
   /message/101925/ or Google's incident page) if a cloud-density clause is kept.
6. Foundations stay in the bibliography, not in the paragraph: FAST '07/'08/'16,
   Copysets, FAST '18 (`par`, already cited), allfs (already cited).

### item16 / the Michael et al. coverage-off

- Cite the **DISC 2017 proceedings version** (DOI 10.4230/LIPIcs.DISC.2017.36;
  Zotero key 9UDNVRUD, pinned citationKey `diskless-disc2017`) for the model and
  result; cite the **extended TR UW-CSE-17-08-01** (Zotero VQ9UMHX8) only if the
  counterexample traces are referenced in detail. Retire the `diskless` key's
  point at UW-CSE-16-08-02.
- Language to follow (their words, verbatim usable): Diskless Crash-Recovery
  (DCR); crash-consistent quorum ("no recoveries … during the quorum responses");
  crash vector; virtual stable storage; "write to crash-consistent quorums
  instead of stable storage". Never "ViewSS"/"EpochSS".

---

## NOT RUN / partial

- **Zotero PDF attachment for VQ9UMHX8** — NOT RUN (blocked): the local API file
  endpoint requires `If-Match` with an ETag that the local API does not issue;
  an empty attachment stub was created and deleted. Item has the URL instead.
- **Salus NSDI '13** — PARTIAL: abstract only (USENIX PDF path 404; dl.acm.org
  paywall). One-line design-existence use only.
- **Gatla et al. DOI 10.1145/3605946** — PARTIAL: metadata confirmed (Linux-kernel
  persistent-memory issue study, 2023); full text not read. One sentence's worth.
- **FAST '16** — used the storageconsortium.de mirror of the proceedings PDF;
  USENIX's own path 404s. Content complete.
- Zotero citation keys: existing DISC'17 item = `diskless-disc2017` (pinned, with
  PDF); new extended-TR item VQ9UMHX8 auto-assigned `michael2017` — suggested pin
  `michael2017recovery-ext` is a Better BibTeX pinning change, left for the
  snapshot lane. No .bib file was touched anywhere.
