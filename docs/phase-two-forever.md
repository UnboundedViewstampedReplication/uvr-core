# Phase Two Forever

*A note on the why of the UVR strong consensus algorithm.*

## Bad Days And Good Days

Every consensus system ever shipped sells you the same insurance policy: the leader
crashes, the machinery re-elects, life goes on. The insurance is real. What nobody
tells you is the premium you pay for designing the whole system around the claim.

Here is the other reading. A well-run financial service patches weekly, restarts on
schedule, rolls releases at weekends, and fixes a kernel CVE some Tuesday. In that life,
the thing you are actually optimising is **smooth transition**: add a node, replace a
node, move the leadership cleanly, drain for maintenance. The rare event is the
spontaneous leader crash. It happens. It is not the day job keeping systems up,
patched, and evolving.

Unbounded Viewstamped Replication is built for the world you want to live in
(sorry, I mean the one with critical CVEs mid-week but with a better strong
consensus algorithm). Its phase-two steady
state can run indefinitely, months and plausibly a year, across cold restarts, weekly
patches and monthly maintenance windows, without ever running the leader crash
`StartViewChange` VR protocol.
Nomination transfers leadership cleanly; no failover is required. Dynamic, non-stop,
phase-two reconfiguration advances the era; the `StartViewChange` leader crash
machinery is there to save the day when it is needed.

## Phase Two Until We Die

UVR has three phases. Phase one is the `StartViewChange`, the leader crash path. Phase two is
the `Prepare`/`PrepareOk` exchange of normal operation. Phase
three is the `Commit`. Where UVR is silent the default is VRR. It is silent on leader crashes; so it uses the standard VR phase-one protocol. The trick is that a healthy cluster lives entirely in phase two, and the invention is that this is not a happy accident but a property you can engineer.

- **Commissioning is deterministic.** A cold-start cluster is born at the zero
  ballot, era zero and view zero, with a membership given by the cluster administrator and a
  leader already named by the configuration order. There is no initial start view
  change to run. 
- **Every phase-two decision must overlap with the phase-one either side.** The genesis phase one is preordained, not executed. Steady state is phase-two. If the leader crashes the phase-one runs then a phase-two. The runtime solver written in Rust, checked with Verus, TLA+ and Lean maintains the crash consistent quorums. 
- **The leader may change without a crash.** The nomination operation is a clean
  transfer of leadership; it needs no failover. Leadership change and leader crash are independent events, and the protocol treats them that way.

So the construction is not "VRR with extra steps". It is the observation that the long haul toil is not the leader the crash, it is the weekend work: the maintenance, the patching, the reconfiguration, the hardware replacement. With UVR all of that can run in a steady state that never has to ask the crash machinery for help. Yet this is a non-stop algorithm: it will not sweat a mid-week emergency CVE patch if your host application can handle instantaneous leader transition to then bounce the leader last. 

## The 無為 Of Non-Stop Cluster Reconfiguration

Hardware fails, disks fail, networks fail, VMs fail. Sometimes they take the leader; that is life. UVR has got you covered as with good old VRR `StartViewChange`. The state of the craft is everything else: the patches,
the rolling restarts, the replacement of ageing machines, the security updates. Why not add two nodes for expected year-end surges, then take them back out again later using UVR? In a quarter-century the author has seen plenty of lockups, bugs, misbirths of clusters and network pathologies; the spontaneous crash of a serving leader is just one more thing on a long list of bad things that happened to good
clusters.

The intent of this protocol is that the common case should be boring. A deployment that has run its phase-two steady state for a year while being patched and upgraded every weekend is the success criteria for UVR. That requires only that the leader rarely crashes. Chaos jobs aside. Yet if a leader crash, when it happens, it is an ordinary failover. The novel and fun part has been solving for crash-consistent quorums. 

The mathematics of UVR is the same no matter your taste. Yet steady state is not an optimisation of the UVR protocol; it is what the protocol is *designed* to maintain while you patch and upgrade the non-stop system like a boss.

## Ten Years And We Are Done...? 

Well, its New Years Eve 2026. So this has been a decade in the makinig. Like many who fell in love with coding puters last century this year has been a rebirth. Can we the genie to something like no-framework-picker? Can we the genie build me a smaller version of nodejs running lua like lua-lunet? Can we the genie blend UPaxos with UVR and build out it all? Yes, yes, and well, yes. 

To any humans out there, thanks for reading this far. I hope you find and enjoy the 無為 of UVR. 

End.
