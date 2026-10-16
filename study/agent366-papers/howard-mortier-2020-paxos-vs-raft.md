             Paxos vs Raft: Have we reached consensus on
                        distributed consensus?
                                Heidi Howard                                                                Richard Mortier
                          University of Cambridge                                                        University of Cambridge
                                Cambridge, UK                                                                  Cambridge, UK
                           first.last@cl.cam.ac.uk                                                        first.last@cl.cam.ac.uk
Abstract                                                                                 ACM Reference Format:
Distributed consensus is a fundamental primitive for con-                                Heidi Howard and Richard Mortier. 2020. Paxos vs Raft: Have we
                                                                                         reached consensus on distributed consensus? . In 7th Workshop on
structing fault-tolerant, strongly-consistent distributed sys-
                                                                                         Principles and Practice of Consistency for Distributed Data (PaPoC
tems. Though many distributed consensus algorithms have                                  ’20), April 27, 2020, Heraklion, Greece. ACM, New York, NY, USA,
been proposed, just two dominate production systems: Paxos,                              9 pages. https://doi.org/10.1145/3380787.3393681
the traditional, famously subtle, algorithm; and Raft, a more
recent algorithm positioned as a more understandable alter-                              1    Introduction
native to Paxos.
   In this paper, we consider the question of which algorithm,                           State machine replication [32] is widely used to compose a
Paxos or Raft, is the better solution to distributed consensus?                          set of unreliable hosts into a single reliable service that can
We analyse both to determine exactly how they differ by                                  provide strong consistency guarantees including lineariz-
describing a simplified Paxos algorithm using Raft’s termi-                              ability [13]. As a result, programmers can treat a service
nology and pragmatic abstractions.                                                       implemented using replicated state machines as a single
   We find that both Paxos and Raft take a very similar ap-                              system, making it easy to reason about expected behaviour.
proach to distributed consensus, differing only in their ap-                             State machine replication requires that each state machine
proach to leader election. Most notably, Raft only allows                                receives the same operations in the same order, which can
servers with up-to-date logs to become leaders, whereas                                  be achieved by distributed consensus.
Paxos allows any server to be leader provided it then up-                                   The Paxos algorithm [16] is synonymous with distributed
dates its log to ensure it is up-to-date. Raft’s approach is                             consensus. Despite its success, Paxos is famously difficult to
surprisingly efficient given its simplicity as, unlike Paxos, it                         understand, making it hard to reason about, implement cor-
does not require log entries to be exchanged during leader                               rectly, and safely optimise. This is evident in the numerous
election. We surmise that much of the understandability of                               attempts to explain the algorithm in simpler terms [4, 17, 22,
Raft comes from the paper’s clear presentation rather than                               23, 25, 29, 35], and was the motivation behind Raft [28].
being fundamental to the underlying algorithm being pre-                                    Raft’s authors’ claim that Raft is as efficient as Paxos whilst
sented.                                                                                  being more understandable and thus provides a better foun-
                                                                                         dation for building practical systems. Raft seeks to achieve
CCS Concepts: • Computer systems organization → Re-                                      this in three distinct ways:
liability; • Software and its engineering → Cloud com-                                   Presentation Firstly, the Raft paper introduces a new ab-
puting; • Theory of computation → Distributed algo-                                         straction for describing leader-based consensus in the
rithms.                                                                                     context of state machine replication. This pragmatic pre-
                                                                                            sentation has proven incredibly popular with engineers.
Keywords: State machine replication, Distributed consen-                                 Simplicity Secondly, the Raft paper prioritises simplicity
sus, Paxos, Raft                                                                            over performance. For example, Raft decides log entries
                                                                                            in-order whereas Paxos typically allows out-of-order de-
Permission to make digital or hard copies of all or part of this work for                   cisions but requires an extra protocol for filling the log
personal or classroom use is granted without fee provided that copies
                                                                                            gaps which can occur as a result.
are not made or distributed for profit or commercial advantage and that
copies bear this notice and the full citation on the first page. Copyrights              Underlying algorithm Finally, the Raft algorithm takes
for components of this work owned by others than the author(s) must                         a novel approach to leader election which alters how a
be honored. Abstracting with credit is permitted. To copy otherwise, or                     leader is elected and thus how safety is guaranteed.
republish, to post on servers or to redistribute to lists, requires prior specific       Raft rapidly became popular [30] and production systems
permission and/or a fee. Request permissions from permissions@acm.org.                   today are divided between those which use Paxos [3, 5, 31,
PaPoC ’20, April 27, 2020, Heraklion, Greece
                                                                                         33, 36, 38] and those which use Raft [2, 8–10, 15, 24, 34].
© 2020 Copyright held by the owner/author(s). Publication rights licensed
to ACM.
                                                                                            To answer the question of which, Paxos or Raft, is the
ACM ISBN 978-1-4503-7524-5/20/04. . . $15.00                                             better solution to distributed consensus, we must first answer
https://doi.org/10.1145/3380787.3393681                                                  the question of how exactly the two algorithms differ in their
                                                                                     1
PaPoC ’20, April 27, 2020, Heraklion, Greece                                                                 Heidi Howard and Richard Mortier


approach to consensus? Not only will this help in evaluating             starts up/                      times out,
these algorithms, it may also allow Raft to benefit from the              recovers                      new election
decades of research optimising Paxos’ performance [6, 12,                               times out,                   receives votes from
14, 18–20, 26, 27] and vice versa [1, 37].                                            starts election                majority of servers
   However, answering this question is not a straightforward
matter. Paxos is often regarded not as a single algorithm but                         discovers new
                                                                       Follower                          Candidate                         Leader
as a family of algorithms for solving distributed consensus.                      term (or leader)
Paxos’ generality (or underspecification, depending on your
point of view) means that descriptions of the algorithm vary,
sometimes considerably, from paper to paper.                                                       discovers new term
   To overcome this problem, we present here a simplified
version of Paxos that results from surveying the various
published descriptions of Paxos. This algorithm, which we             Figure 1. State transitions between the server states for
refer to simply as Paxos, corresponds more closely to how             Paxos & Raft. The transitions in blue are specific to Raft.
Paxos is used today than to how it was first described [16]. It
has been referred to elsewhere as multi-decree Paxos, or just
MultiPaxos, to distinguish it from single-decree Paxos, which         it applies the operation to its state machine. This process
decides a single value instead of a totally-ordered sequence          repeats until the leader fails. When the leader fails, another
of values. We also describe our simplified algorithm using            server takes over as leader. This process of electing a new
the style and abstractions from the Raft paper, allowing a            leader involves at least a majority of servers, ensuring that
fair comparison between the two different algorithms.                 the new leader will not overwrite any previously applied
   We conclude that there is no significant difference in             operations.
understandability between the algorithms, and that Raft’s                We now examine Paxos and Raft in more detail. Readers
leader election is surprisingly efficient given its simplicity.       may find it helpful to refer to the summaries of Paxos and
                                                                      Raft provided in Appendices A & B. We focus here on the core
2    Background                                                       elements of Paxos and Raft and, due to space constraints,
                                                                      do not compare garbage collection, log compaction, read
This paper examines distributed consensus in the context of           operations or reconfiguration algorithms.
state machine replication. State machine replication requires
that an application’s deterministic state machine is replicated       3.1 Basics
across n servers with each applying the same set of opera-
                                                                      As shown in Figure 1, at any time a server can be in one of
tions in the same order. This is achieved using a replication
                                                                      three states:
log, managed by a distributed consensus algorithm, typically
                                                                      Follower A passive state where it is responsible only for
Paxos or Raft.
                                                                         replying to RPCs.
   We assume that the system is non-Byzantine [21] but we
                                                                      Candidate An active state where it is trying to become a
do not assume that the system is synchronous. Messages
                                                                         leader using the RequestVotes RPC.
may be arbitrarily delayed and participating servers may
                                                                      Leader An active state where it is responsible for adding
operate at any speed, but we assume message exchange is
                                                                         operations to the replicated log using the AppendEntries
reliable and in-order (e.g., through use of TCP/IP). We do
                                                                         RPC.
not depend upon clock synchronisation for safety, though
                                                                         Initially, servers are in the follower state. Each server con-
we must for liveness [11]. We assume each of the n servers
                                                                      tinues as a follower until it believes that the leader has failed.
has an unique id s where s ∈ {0..(n − 1)}. We assume that
                                                                      The follower then becomes a candidate and tries to be elected
operations are unique, easily achieved by adding a pair of
                                                                      leader using RequestVote RPCs. If successful, the candidate
sequence number and server id to each operation.
                                                                      becomes a leader. The new leader must regularly send Ap-
                                                                      pendEntries RPCs as keepalives to prevent followers from
3    Approach of Paxos & Raft                                         timing out and becoming candidates.
Many consensus algorithms, including Paxos and Raft, use a               Each server stores a natural number, the term, which in-
leader-based approach to solve distributed consensus. At a            creases monotonically over time. Initially, each server has
high-level, these algorithms operate as follows:                      a current term of zero. The sending server’s (hereafter, the
   One of the n servers is designated the leader. All opera-          sender) current term is included in each RPC. When a server
tions for the state machine are sent to the leader. The leader        receives an RPC, it (hereafter, the server) first checks the in-
appends the operation to their log and asks the other servers         cluded term. If the sender’s term is greater than the server’s,
to do the same. Once the leader has received acknowledge-             then the server will update its term before responding to the
ments from a majority of servers that this has taken place,           RPC and, if the server was either a candidate or a leader, step
                                                                  2
Paxos vs Raft: Have we reached consensus on distributed consensus?                                              PaPoC ’20, April 27, 2020, Heraklion, Greece


        1      2      3     4                 1      2     3         4                 1      2      3      4                    1      2     3      4


  s1    1      2                       s1     1     4      4                    s1     1      2                          s1     1      2
        A      B                              A     B      C                           A      B                                 A      B


  s2    1      2      2                s2     1     2      2                    s2     1      2      5      5            s2     1      2      2
        A      B      C                       A     B      C                           A      B      D      E                   A      B      C


  s3    1      3     3      3          s3     1     3      3         3          s3     1      3      3      3            s3     1      6      6      6
        A      B     D      E                 A     B      D         E                 A      B      D      E                   A      B      D      E

(a) Initial state of logs before     (b) s 1 is leader in term 4 after a       (c) s 2 is leader in term 5 after a      (d) s 3 is leader in term 6 after a
    electing a new leader.               vote from s 2 .                           vote from s 3 .                          vote from s 1 or s 2 .

Figure 2. Logs of three servers running Paxos. Figure (a) shows the logs when a leader election was triggered. Figures (b—d)
show the logs after a leader has been elected but before it has sent its first AppendEntries RPC. The black line shows the
commit index and red text highlights the log changes.

down to become a follower. If the sender’s term is equal to                     a server receives the RequestVote RPC, it will respond posi-
that of the server, then the server will respond to the RPC as                  tively provided the candidate’s term is greater than its own.
usual. If the sender’s term is less than that of the server, then               This response also includes any log entries that the server
the server will respond negatively to the sender, including                     has in its log subsequent to the candidate’s commit index.
its term in the response. When the sender receives such a                          Once the candidate has received positive RequestVote re-
response, it will step down to follower and update its term.                    sponses from a majority of servers, the candidate must en-
                                                                                sure its log includes all committed entries before becoming
3.2 Normal operation                                                            a leader. It does so as follows. For each index after the com-
When a leader receives an operation, it appends it to the end                   mit index, the leader reviews the log entries it has received
of its log with the current term. The pair of operation and                     alongside its own log. If the candidate has seen a log entry
term are known as a log entry. The leader then sends Appen-                     for the index then it will update its own log with the entry
dEntries RPCs to all other servers with the new log entry.                      and the new term. If the leader has seen multiple log entries
Each server maintains a commit index to record which log                        for the same index then it will update its own log with the
entries are safe to apply to its state machine, and responds                    entry from the greatest term and the new term. An example
to the leader acknowledging successful receipt of the new                       of this is given in Figure 2. The candidate can now become a
log entry. Once the leader receives positive responses from a                   leader and begin replicating its log to the other servers.
majority of servers, the leader updates its commit index and                       Raft. At least one of the followers will timeout after not
applies the operation to its state machine. The leader then                     receiving a recent AppendEntries RPC for the leader. It will
includes the updated commit index in subsequent Appen-                          become a candidate and increment its term. The candidate
dEntries RPCs.                                                                  will send RequestVote RPCs to the other servers. Each in-
   A follower will only append a log entry (or set of log                       cludes the candidate’s term as well as the candidate’s last
entries) if its log prior to that entry (or entries) is identical               log term and index. When a server receives the RequestVote
to the leader’s log. This ensures that log entries are added                    request it will respond positively provided the candidate’s
in-order, preventing gaps in the log, and ensuring followers                    term is greater than or equal to its own, it has not yet voted
apply the correct log entries to their state machines.                          for a candidate in this term, and the candidate’s log is at least
                                                                                as up-to-date as its own. This last criterion can be checked
3.3 Handling leader failures                                                    by ensuring that the candidate’s last log term is greater than
This process continues until the leader fails, requiring a                      the server’s or, if they are the same, that the candidate’s last
new leader to be established. Paxos and Raft take different                     index is greater than the server’s.
approaches to this process so we describe each in turn.                            Once the candidate has received positive RequestVote re-
   Paxos. A follower will timeout after failing to receive a                    sponses from a majority of servers, the candidate can become
recent AppendEntries RPC from the leader. It then becomes                       a leader and start replicating its log. However, for safety Raft
a candidate and updates its term to the next term such that                     requires that the leader does not update its commit index
t mod n = s where t is the next term, n is the number of                        until at least one log entry from the new term has been
servers and s is the candidate’s server id. The candidate will                  committed.
send RequestVote RPCs to the other servers. This RPC in-
cludes the candidate’s new term and commit index. When
                                                                           3
PaPoC ’20, April 27, 2020, Heraklion, Greece                                                               Heidi Howard and Richard Mortier


  As there may be multiple candidates in a given term, votes              4   Discussion
may be split such that no candidate has a majority. In this               Raft and Paxos take different approaches to leader election,
case, the candidate times out and starts a new election with              summarised in Table 1. We compare two dimensions, under-
the next term.                                                            standability and efficiency, to determine which is best.

3.4 Safety                                                                   Understandability. Raft guarantees that if two logs con-
Both algorithms guarantee the following property:                         tain the same operation then it will have the same index and
                                                                          term in both. In other words, each operation is assigned a
Theorem 3.1 (State Machine Safety). If a server has applied               unique index and term pair. However, this is not the case in
a log entry at a given index to its state machine, no other server        Paxos, where an operation may be assigned a higher term
will ever apply a different log entry for the same index.                 by a future leader, as demonstrated by operations B and C
                                                                          in Figure 2b. In Paxos, a log entry before the commit index
   There is at most one leader per term and a leader will not
                                                                          may be overwritten. This is safe because the log entry will
overwrite its own log so we can prove this by proving the
                                                                          only be overwritten by an entry with the same operation,
following:
                                                                          but it not as intuitive as Raft’s approach.
Theorem 3.2 (Leader Completeness). If an operation op is                     The flip side of this is that Paxos makes it safe to commit
committed at index i by a leader in term t then all leaders of            a log entry if it is present on a majority of servers; but this
terms > t will also have operation op at index i.                         is not the case for Raft, which requires that a leader only
                                                                          commits a log entry from a previous term if it is present
Proof sketch for Paxos. Assume operation op is committed at               on the majority of servers and the leader has committed a
index i with term t. We will use proof by induction over the              subsequent log entry from the current term.
terms greater than t.                                                        In Paxos, the log entries replicated by the leader are either
   Base case: If there is a leader of term t + 1, then it will have       from the current term or they are already committed. We can
the operation op at index i.                                              see this in Figure 2, where all log entries after the commit
   As any two majority quorums intersect and messages are                 index on the leader have the current term. This is not the
ordered by term, then at least one server with operation op               case in Raft where a leader may be replicating uncommitted
at index i and with term t must have positively replied to                entries from previous terms.
the RequestVote RPC from the leader of t + 1. This server                    Overall, we feel that Raft’s approach is slightly more un-
cannot have deleted or overwritten this operation as it cannot            derstandable than Paxos’ but not significantly so.
have positively responded to an AppendEntries RPC from
any other leader since the leader of term t. The leader will                 Efficiency. In Paxos, if multiple servers become candi-
choose the operation op as it will not receive any log entries            dates simultaneously, the candidate with the higher term
with a term > t.                                                          will win the election. In Raft, if multiple servers become can-
   Inductive case: Assume that any leaders of terms t + 1 to              didates simultaneously, they may split the votes as they will
t + k have the operation op at index i. If there is a leader of           have the same term, and so neither will win the election. Raft
term t + k + 1 then it will also have operation op at index i.            mitigates this by having followers wait an additional period,
   As any two majority quorums intersect and messages are                 drawn from a uniform random distribution, after the election
ordered by term, then at least one server with operation op at            timeout. We thus expect that Raft will be both slower and
index i and with term t to t + k must have positively replied             have higher variance in the time taken to elect a leader.
to the RequestVote RPC from the leader of term t +k +1. This                 However, Raft’s leader election phase is more lightweight
is because the server cannot have deleted or overwritten this             than Paxos’. Raft only allows a candidate with an up-to-date
operation as it has not positively responded to an Appen-                 log to become a leader and thus need not send log entries
dEntries RPC from any leader except those with terms t to                 during leader election. This is not true of Paxos, where every
t + k. From our induction hypothesis, all these leaders will              positive RequestVote response includes the follower’s log
also have operation op at index i and thus will not have over-            entries after the candidate’s commit index. There are var-
written it. The leader may choose another operation only if               ious options to reduce the number of log entries sent but
it receives a log entry with that different operation at index            ultimately, it will always be necessary for some log entries
i and with a greater term. From our induction hypothesis,                 to be sent if the leader’s log is not already up to date.
all leaders of terms t to t + k will also have operation op at               It is not just with the RequestVote responses that Paxos
index i and thus will not write another operation at index                sends more log entries than Raft. In both algorithms, once a
i.                                                               □        candidate becomes a leader it will copy its log to all other
                                                                          servers. In Paxos, a log entry may have been given a new
   The proof for Raft uses the same induction but the details             term by the leader and thus the leader may send another
differ due to Raft’s different approach to leader election.               copy of the log entry to a server which already has a copy.
                                                                      4
Paxos vs Raft: Have we reached consensus on distributed consensus?                                 PaPoC ’20, April 27, 2020, Heraklion, Greece


                          Paxos                                                     Raft
    How does it ensure A server s can only be a candidate in a term t if            A follower can become a candidate in any term.
    that each term has at t mod n = s. There will only be one candidate             Each follower will only vote for one candidate
    most one leader?      per term so only one leader per term.                     per term, so only one candidate can get a ma-
                                                                                    jority of votes and become the leader.
    How does it ensure            Each RequestVote reply includes the follower’s A vote is granted only if the candidate’s log
    that a new leader’s log       log entries. Once a candidate has received Re- is at least as up-to-date as the followers’. This
    contains all commit-          questVote responses from a majority of follow- ensures that a candidate only becomes a leader
    ted log entries?              ers, it adds the entries with the highest term if its log is at least as up-to-date as a majority
                                  to its log.                                       of followers.
    How does it ensure            Log entries from previous terms are added to The leader replicates the log entries to the
    that leaders safely           the leader’s log with the leader’s term. The other servers without changing the term. The
    commit log entries            leader then replicates the log entries as if they leader cannot consider these entries commit-
    from previous terms?          were from the leader’s term.                      ted until it has replicated a subsequent log en-
                                                                                    try from its own term.
                                     Table 1. Summary of the differences between Paxos and Raft



This is not the case with Raft, where each log entry keeps                Paxos use round-robin natural numbers like us [7], others use
the same term throughout its time in the log. Again, there                lexicographically ordered pairs, consisting of an integer and
are various options for mitigating this issue in Paxos but                the server ID, where each server only uses terms containing
they are beyond the scope of our simplified Paxos algorithm.              its own ID [35].
   Overall, compared to Paxos, Raft’s approach to leader
election is surprisingly efficient for such a simple approach.               Ordering. Our log entries are replicated and decided in-
                                                                          order. This is not necessary but it does avoid the complexities
5     Relation to classical Paxos                                         of filling log gaps [17]. Similarly, some descriptions of Paxos
                                                                          bound the number of concurrent decisions, often necessary
Readers who are familiar with Paxos may feel that our de-
                                                                          for reconfiguration [17, 35].
scription of Paxos differs from those previously published,
and so we now outline how our Paxos algorithm relates to
those found elsewhere in the literature.                                  6    Summary
                                                                           The Raft algorithm was proposed to address the longstanding
   Roles. Some descriptions of Paxos divide the responsibil-               issues with understandability of the widely studied Paxos
ity of Paxos into three roles: proposer, acceptor and learner [17]         algorithm.
or leader, acceptor and replica [35]. Our presentation uses                    In this paper, we have demonstrated that much of the un-
just one role, server, which incorporates all roles. This presen-
                                                                           derstandability of Raft comes from its pragmatic abstraction
tation using a single role has also used the name replica [7],
                                                                           and excellent presentation. By describing a simplified Paxos
   Terminology. Terms are also referred to as views, ballot                algorithm using the same approach as Raft, we find that
numbers [35], proposal numbers [17], round numbers, se-                    the two algorithms differ only in their approach to leader
quence numbers [7] or epochs. Our leader is also referred to               election. Specifically:
as a master [7], primary, coordinator or distinguished pro-                (i) Paxos divides terms between servers, whereas Raft allows
poser [17]. Typically, the period during which a server is a                   a follower to become a candidate in any term but followers
candidate is known as phase-1 and the period during which a                    will vote for only one candidate per term.
server is a leader is known as phase-2. The RequestVote RPCs              (ii) Paxos followers will vote for any candidate, whereas Raft
are often referred to as phase1a and phase1b messages [35],                    followers will only vote for a candidate if the candidate’s
prepare request and response [17] or prepare and promise                       log is at-least-as up-to-date.
messages. The AppendEntries RPCs are often referred to                   (iii) If a leader has uncommitted log entries from a previ-
as phase2a and phase2b messages [35], accept request and                       ous term, Paxos will replicate them in the current term
response [17] or propose and accept messages.                                  whereas Raft will replicate them in their original term.
                                                                               The Raft paper claims that Raft is significantly more un-
  Terms. Paxos requires only that terms are totally ordered                derstandable than Paxos, and as efficient. On the contrary,
and that each server is allocated a disjoint set of terms (for             we find that the two algorithms are not significantly different
safety) and that each server can use a term greater than                   in understandability but Raft’s leader election is surprisingly
any other term (for liveness). Whilst some descriptions of                 lightweight when compared to Paxos’. Both algorithms we
                                                                     5
PaPoC ’20, April 27, 2020, Heraklion, Greece                                                                               Heidi Howard and Richard Mortier


have presented are naïve by design and could certainly be                           [18] Leslie Lamport. 2005. Generalized Consensus and Paxos. Technical
optimised to improve performance, though often at the cost                               Report MSR-TR-2005-33. Microsoft. 60 pages. https://www.microsoft.
                                                                                         com/en-us/research/publication/generalized-consensus-and-paxos/
of increased complexity.
                                                                                    [19] Leslie Lamport. 2006. Fast Paxos. Distributed Computing 19 (Oc-
                                                                                         tober 2006), 79–103. https://www.microsoft.com/en-us/research/
                                                                                         publication/fast-paxos/
References                                                                          [20] Leslie Lamport and Mike Massa. 2004. Cheap Paxos. In Proceedings of
                                                                                         the 2004 International Conference on Dependable Systems and Networks
 [1] Vaibhav Arora, Tanuj Mittal, Divyakant Agrawal, Amr El Abbadi, Xun
                                                                                         (DSN ’04). IEEE Computer Society, USA, 307.
     Xue, Zhiyanan Zhiyanan, and Zhujianfeng Zhujianfeng. 2017. Leader
                                                                                    [21] Leslie Lamport, Robert Shostak, and Marshall Pease. 1982. The Byzan-
     or Majority: Why Have One When You Can Have Both? Improving
                                                                                         tine Generals Problem. ACM Trans. Program. Lang. Syst. 4, 3 (July
     Read Scalability in Raft-like Consensus Protocols. In Proceedings of the
                                                                                         1982), 382–401. https://doi.org/10.1145/357172.357176
     9th USENIX Conference on Hot Topics in Cloud Computing (Santa Clara,
                                                                                    [22] Butler Lampson. 2001. The ABCD’s of Paxos. In Proceedings of the Twen-
     CA) (HotCloud’17). USENIX Association, USA, 14.
                                                                                         tieth Annual ACM Symposium on Principles of Distributed Computing
 [2] atomix [n.d.]. Atomix. https://atomix.io.
                                                                                         (Newport, Rhode Island, USA) (PODC ’01). Association for Computing
 [3] Jason Baker, Chris Bond, James C. Corbett, JJ Furman, Andrey Khorlin,
                                                                                         Machinery, New York, NY, USA, 13. https://doi.org/10.1145/383962.
     James Larson, Jean-Michel Leon, Yawei Li, Alexander Lloyd, and Vadim
                                                                                         383969
     Yushprakh. 2011. Megastore: Providing Scalable, Highly Available
                                                                                    [23] Butler W. Lampson. 1996. How to Build a Highly Available System
     Storage for Interactive Services. In Proceedings of the Conference on
                                                                                         Using Consensus. In Proceedings of the 10th International Workshop on
     Innovative Data system Research (CIDR). 223–234. http://www.cidrdb.
                                                                                         Distributed Algorithms (WDAG ’96). Springer-Verlag, Berlin, Heidel-
     org/cidr2011/Papers/CIDR11_Paper32.pdf
                                                                                         berg, 1–17.
 [4] Romain Boichat, Partha Dutta, Svend Frølund, and Rachid Guerraoui.
                                                                                    [24] m3 [n.d.]. M3: Uber’s Open Source, Large-scale Metrics Platform for
     2003. Deconstructing Paxos. SIGACT News 34, 1 (March 2003), 47–67.
                                                                                         Prometheus. https://eng.uber.com/m3/.
     https://doi.org/10.1145/637437.637447                                          [25] Hein Meling and Leander Jehl. 2013. Tutorial Summary: Paxos Ex-
 [5] Mike Burrows. 2006. The Chubby Lock Service for Loosely-Coupled
                                                                                         plained from Scratch. In Proceedings of the 17th International Confer-
     Distributed Systems. In Proceedings of the 7th Symposium on Operating
                                                                                         ence on Principles of Distributed Systems - Volume 8304 (Nice, France)
     Systems Design and Implementation (Seattle, Washington) (OSDI ’06).                 (OPODIS 2013). Springer-Verlag, Berlin, Heidelberg, 1–10. https:
     USENIX Association, USA, 335–350.                                                   //doi.org/10.1007/978-3-319-03850-6_1
 [6] Lásaro Jonas Camargos, Rodrigo Malta Schmidt, and Fernando Pedone.             [26] Iulian Moraru, David G. Andersen, and Michael Kaminsky. 2013.
     2007. Multicoordinated Paxos. In Proceedings of the Twenty-Sixth An-
                                                                                         There is More Consensus in Egalitarian Parliaments. In Proceedings
     nual ACM Symposium on Principles of Distributed Computing (Portland,
                                                                                         of the Twenty-Fourth ACM Symposium on Operating Systems Princi-
     Oregon, USA) (PODC ’07). Association for Computing Machinery, New
                                                                                         ples (Farminton, Pennsylvania) (SOSP ’13). Association for Computing
     York, NY, USA, 316–317. https://doi.org/10.1145/1281100.1281150
                                                                                         Machinery, New York, NY, USA, 358–372. https://doi.org/10.1145/
 [7] Tushar D. Chandra, Robert Griesemer, and Joshua Redstone. 2007.                     2517349.2517350
     Paxos Made Live: An Engineering Perspective. In Proceedings of the
                                                                                    [27] Iulian Moraru, David G. Andersen, and Michael Kaminsky. 2014. Paxos
     Twenty-Sixth Annual ACM Symposium on Principles of Distributed Com-                 Quorum Leases: Fast Reads Without Sacrificing Writes. In Proceedings
     puting (Portland, Oregon, USA) (PODC ’07). Association for Computing                of the ACM Symposium on Cloud Computing (Seattle, WA, USA) (SOCC
     Machinery, New York, NY, USA, 398–407. https://doi.org/10.1145/                     ’14). Association for Computing Machinery, New York, NY, USA, 1–13.
     1281100.1281103
                                                                                         https://doi.org/10.1145/2670979.2671001
 [8] cockroachdb [n.d.]. CockroachDB. https://www.cockroachlabs.com.
                                                                                    [28] Diego Ongaro and John Ousterhout. 2014. In Search of an Under-
 [9] consul [n.d.]. Consul by HashiCorp. https://www.consul.io.
                                                                                         standable Consensus Algorithm. In Proceedings of the 2014 USENIX
[10] etcd [n.d.]. etcd. https://coreos.com/etcd/.                                        Conference on USENIX Annual Technical Conference (Philadelphia, PA)
[11] Michael J. Fischer, Nancy A. Lynch, and Michael S. Paterson. 1985.
                                                                                         (USENIX ATC’14). USENIX Association, USA, 305–320.
     Impossibility of Distributed Consensus with One Faulty Process. J.             [29] Roberto De Prisco, Butler W. Lampson, and Nancy A. Lynch. 1997.
     ACM 32, 2 (April 1985), 374–382. https://doi.org/10.1145/3149.214121                Revisiting the Paxos Algorithm. In Proceedings of the 11th International
[12] Eli Gafni and Leslie Lamport. 2000. Disk Paxos. In Proceedings of                   Workshop on Distributed Algorithms (WDAG ’97). Springer-Verlag,
     the 14th International Conference on Distributed Computing (DISC ’00).
                                                                                         Berlin, Heidelberg, 111–125.
     Springer-Verlag, Berlin, Heidelberg, 330–344.
                                                                                    [30] raft [n.d.]. The Raft Consensus Algorithm. https://raft.github.io.
[13] Maurice P. Herlihy and Jeannette M. Wing. 1990. Linearizability: A
                                                                                    [31] Raghu Ramakrishnan, Baskar Sridharan, John R. Douceur, Pavan Kas-
     Correctness Condition for Concurrent Objects. ACM Trans. Program.
                                                                                         turi, Balaji Krishnamachari-Sampath, Karthick Krishnamoorthy, Peng
     Lang. Syst. 12, 3 (July 1990), 463–492. https://doi.org/10.1145/78969.
                                                                                         Li, Mitica Manu, Spiro Michaylov, Rogério Ramos, and et al. 2017.
     78972
                                                                                         Azure Data Lake Store: A Hyperscale Distributed File Service for Big
[14] Tim Kraska, Gene Pang, Michael J. Franklin, Samuel Madden, and Alan
                                                                                         Data Analytics. In Proceedings of the 2017 ACM International Confer-
     Fekete. 2013. MDCC: Multi-Data Center Consistency. In Proceedings of                ence on Management of Data (Chicago, Illinois, USA) (SIGMOD ’17).
     the 8th ACM European Conference on Computer Systems (Prague, Czech                  Association for Computing Machinery, New York, NY, USA, 51–63.
     Republic) (EuroSys ’13). Association for Computing Machinery, New
                                                                                         https://doi.org/10.1145/3035918.3056100
     York, NY, USA, 113–126. https://doi.org/10.1145/2465351.2465363
                                                                                    [32] Fred B. Schneider. 1990. Implementing Fault-Tolerant Services Using
[15] Kubernetes [n.d.]. Kubernetes: Production-Grade Container Orches-
                                                                                         the State Machine Approach: A Tutorial. ACM Comput. Surv. 22, 4
     tration. https://kubernetes.io.
                                                                                         (Dec. 1990), 299–319. https://doi.org/10.1145/98163.98167
[16] Leslie Lamport. 1998. The Part-Time Parliament. ACM Trans. Comput.
                                                                                    [33] Malte Schwarzkopf, Andy Konwinski, Michael Abd-El-Malek, and
     Syst. 16, 2 (May 1998), 133–169. https://doi.org/10.1145/279227.279229
                                                                                         John Wilkes. 2013. Omega: Flexible, Scalable Schedulers for Large
[17] Leslie Lamport. 2001. Paxos Made Simple. ACM SIGACT News
                                                                                         Compute Clusters. In Proceedings of the 8th ACM European Confer-
     (Distributed Computing Column) 32, 4 (Whole Number 121, Decem-                      ence on Computer Systems (Prague, Czech Republic) (EuroSys ’13). As-
     ber 2001) (December 2001), 51–58. https://www.microsoft.com/en-
                                                                                         sociation for Computing Machinery, New York, NY, USA, 351–364.
     us/research/publication/paxos-made-simple/
                                                                                6
Paxos vs Raft: Have we reached consensus on distributed consensus?                                          PaPoC ’20, April 27, 2020, Heraklion, Greece


     https://doi.org/10.1145/2465351.2465386                                         17 pages. https://doi.org/10.1145/2741948.2741964
[34] trillian [n.d.]. Trillian: General Transparency. https://github.com/       [37] Yang Zhang, Eman Ramadan, Hesham Mekky, and Zhi-Li Zhang. 2017.
     google/trillian/.                                                               When Raft Meets SDN: How to Elect a Leader and Reach Consen-
[35] Robbert Van Renesse and Deniz Altinbuken. 2015. Paxos Made Mod-                 sus in an Unruly Network. In Proceedings of the First Asia-Pacific
     erately Complex. ACM Comput. Surv. 47, 3, Article 42 (Feb. 2015),               Workshop on Networking (Hong Kong, China) (APNet’17). Associa-
     36 pages. https://doi.org/10.1145/2673577                                       tion for Computing Machinery, New York, NY, USA, 1–7. https:
[36] Abhishek Verma, Luis Pedrosa, Madhukar Korupolu, David Oppen-                   //doi.org/10.1145/3106989.3106999
     heimer, Eric Tune, and John Wilkes. 2015. Large-Scale Cluster Man-         [38] Jianjun Zheng, Qian Lin, Jiatao Xu, Cheng Wei, Chuwei Zeng, Pingan
     agement at Google with Borg. In Proceedings of the Tenth European               Yang, and Yunfan Zhang. 2017. PaxosStore: High-Availability Storage
     Conference on Computer Systems (Bordeaux, France) (EuroSys ’15). As-            Made Practical in WeChat. Proc. VLDB Endow. 10, 12 (Aug. 2017),
     sociation for Computing Machinery, New York, NY, USA, Article 18,               1730–1741. https://doi.org/10.14778/3137765.3137778




                                                                            7
PaPoC ’20, April 27, 2020, Heraklion, Greece                                                           Heidi Howard and Richard Mortier


A       Paxos Algorithm                                                RequestVote RPC
This summarises our simplified, Raft-style Paxos algorithm.
                                                                       Invoked by candidates to gather votes
The text in red is unique to Paxos.
                                                                       Arguments:
State                                                                  term candidate’s term
Persistent state on all servers: (Updated on stable storage            leaderCommit candidate’s commit index
before responding to RPCs)                                             Results:
currentTerm latest term server has seen (initialized to 0 on           term currentTerm, for candidate to update itself
   first boot, increases monotonically)                                voteGranted true indicates candidate received vote
log[ ] log entries; each entry contains command for state              entries[] follower’s log entries after leaderCommit
   machine, and term when entry was received by leader                 Receiver implementation:
   (first index is 1)                                                  1. Reply false if term < currentTerm
Volatile state on all servers:                                         2. Grant vote and send any log entries after leaderCommit
commitIndex index of highest log entry known to be com-
   mitted (initialized to 0, increases monotonically)                  Rules for Servers
lastApplied index of highest log entry applied to state ma-            All Servers:
   chine (initialized to 0, increases monotonically)                   • If commitIndex > lastApplied: increment lastApplied and
Volatile state on candidates: (Reinitialized after election)             apply log[lastApplied] to state machine
entries[] Log entries received with votes                              • If RPC request or response contains term T > currentTerm:
Volatile state on leaders: (Reinitialized after election)                set currentTerm = T and convert to follower
nextIndex[ ] for each server, index of the next log entry to           Followers:
   send to that server (initialized to leader commit index + 1)        • Respond to RPCs from candidates and leaders
matchIndex[ ] for each server, index of highest log entry              • If election timeout elapses without receiving AppendEn-
   known to be replicated on server (initialized to 0, increases         tries RPC from current leader or granting vote to candidate:
   monotonically)                                                        convert to candidate
                                                                       Candidates:
AppendEntries RPC                                                      • On conversion to candidate, start election: increase cur-
Invoked by leader to replicate log entries; also used as heart-          rentTerm to next t such that t mod n = s, copy any log en-
beat                                                                     tries after commitIndex to entries[], and send RequestVote
Arguments:                                                               RPCs to all other servers
                                                                       • Add any log entries received from RequestVote responses
term leader’s term
                                                                         to entries[]
prevLogIndex index of log entry immediately preceding
                                                                       • If votes received from majority of servers: update log by
   new ones
                                                                         adding entries[] with currentTerm (using value with great-
prevLogTerm term of prevLogIndex entry
                                                                         est term if there are multiple entries with same index) and
entries[ ] log entries to store (empty for heartbeat; may send
                                                                         become leader
   more than one for efficiency)
                                                                       Leaders:
leaderCommit leader’s commitIndex
                                                                       • Upon election: send initial empty AppendEntries RPCs
Results:
                                                                         (heartbeat) to each server; repeat during idle periods to
term currentTerm, for leader to update itself
                                                                         prevent election timeouts
success true if follower contained entry matching prevLogIn-
                                                                       • If command received from client: append entry to local
   dex and prevLogTerm
                                                                         log, respond after entry applied to state machine
Receiver implementation:
                                                                       • If last log index ≥ nextIndex for a follower: send Appen-
1. Reply false if term < currentTerm
                                                                         dEntries RPC with log entries starting at nextIndex
2. Reply false if log doesn’t contain an entry at prevLogIndex
                                                                          – If successful: update nextIndex and matchIndex for fol-
   whose term matches prevLogTerm
                                                                             lower
3. If an existing entry conflicts with a new one (same index
                                                                          – If AppendEntries fails because of log inconsistency:
   but different terms), delete the existing entry and all that
                                                                             decrement nextIndex and retry
   follow it
                                                                       • If there exists an N such that N > commitIndex and a
4. Append any new entries not already in the log
                                                                         majority of matchIndex[i] ≥ N: set commitIndex = N
5. If leaderCommit > commitIndex: set commitIndex =
   min(leaderCommit, index of last new entry)


                                                                   8
Paxos vs Raft: Have we reached consensus on distributed consensus?                                PaPoC ’20, April 27, 2020, Heraklion, Greece


B    Raft Algorithm                                                      RequestVote RPC
This is a reproduction of Figure 2 from the Raft paper [28].
                                                                         Invoked by candidates to gather votes
The text in red is unique to Raft.
                                                                         Arguments:
State                                                                    term candidate’s term
Persistent state on all servers: (Updated on stable storage              candidateId candidate requesting vote
before responding to RPCs)                                               lastLogIndex index of candidate’s last log entry
currentTerm latest term server has seen (initialized to 0 on             lastLogTerm term of candidate’s last log entry
   first boot, increases monotonically)                                  Results:
votedFor candidateId that received vote in current term (or              term currentTerm, for candidate to update itself
   null if none)                                                         voteGranted true indicates candidate received vote
log[ ] log entries; each entry contains command for state                Receiver implementation:
   machine, and term when entry was received by leader                   1. Reply false if term < currentTerm
   (first index is 1)                                                    2. If votedFor is null or candidateId, and candidate’s log is at
Volatile state on all servers:                                              least as up-to-date as receiver’s log: grant vote
commitIndex index of highest log entry known to be com-
   mitted (initialized to 0, increases monotonically)                    Rules for Servers
lastApplied index of highest log entry applied to state ma-              All Servers:
   chine (initialized to 0, increases monotonically)                     • If commitIndex > lastApplied: increment lastApplied, apply
Volatile state on leaders: (Reinitialized after election)                  log[lastApplied] to state machine
nextIndex[ ] for each server, index of the next log entry to             • If RPC request or response contains term T > currentTerm:
   send to that server (initialized to leader last log index + 1)          set currentTerm = T and convert to follower
matchIndex[ ] for each server, index of highest log entry                Followers:
   known to be replicated on server (initialized to 0, increases         • Respond to RPCs from candidates and leaders
   monotonically)                                                        • If election timeout elapses without receiving AppendEn-
                                                                           tries RPC from current leader or granting vote to candidate:
AppendEntries RPC                                                          convert to candidate
Invoked by leader to replicate log entries; also used as heart-          Candidates:
beat                                                                     • On conversion to candidate, start election: increment cur-
Arguments:                                                                 rentTerm, vote for self, reset election timer and send Re-
                                                                           questVote RPCs to all other servers
term leader’s term
                                                                         • If votes received from majority of servers: become leader
prevLogIndex index of log entry immediately preceding
                                                                         • If AppendEntries RPC received from new leader: convert
   new ones
                                                                           to follower
prevLogTerm term of prevLogIndex entry
                                                                         • If election timeout elapses: start new election
entries[ ] log entries to store (empty for heartbeat; may send
                                                                         Leaders:
   more than one for efficiency)
                                                                         • Upon election: send initial empty AppendEntries RPCs
leaderCommit leader’s commitIndex
                                                                           (heartbeat) to each server; repeat during idle periods to
Results:
                                                                           prevent election timeouts
term currentTerm, for leader to update itself
                                                                         • If command received from client: append entry to local
success true if follower contained entry matching prevLogIn-
                                                                           log, respond after entry applied to state machine
   dex and prevLogTerm
                                                                         • If last log index ≥ nextIndex for a follower: send Appen-
Receiver implementation:
                                                                           dEntries RPC with log entries starting at nextIndex
1. Reply false if term < currentTerm
                                                                            – If successful: update nextIndex and matchIndex for fol-
2. Reply false if log doesn’t contain an entry at prevLogIndex
                                                                               lower
   whose term matches prevLogTerm
                                                                            – If AppendEntries fails because of log inconsistency:
3. If an existing entry conflicts with a new one (same index
                                                                               decrement nextIndex and retry
   but different terms), delete the existing entry and all that
                                                                         • If there exists an N such that N > commitIndex and a major-
   follow it
                                                                           ity of matchIndex[i] ≥ N, and log[N].term == currentTerm:
4. Append any new entries not already in the log
                                                                           set commitIndex = N
5. If leaderCommit > commitIndex: set commitIndex =
   min(leaderCommit, index of last new entry)


                                                                     9
