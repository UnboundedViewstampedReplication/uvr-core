# UVRScope playback experience

## Authority and visual language

UVRScope replays a tape; it does not run the cluster in the browser. The ring,
replicas, logs, in-flight messages, pause glyph, paused direction arrows and
circular timeout arcs use visual language inspired by
[RaftScope](https://github.com/ongardie/raftscope), with the source attribution
retained. This is a UVR demo, not a reproduction of a RaftScope recording: this
specification and operator feedback are the acceptance authority, and no video
comparison is required.

Quiet load is deliberate: a fresh page is paused at video time zero and nothing
animates until Play.

Tape time and video time are different quantities. Tape time is the immutable
logical time recorded by the simulation. Video time is the deterministic
presentation clock. A compiled display plan may stretch, compress or hold tape
intervals and may give a message fictional intermediate frames, lead-in or
tail holds. Neither operation rewrites a tape fact.

The default video rate advances 10 display milliseconds per wall second at
speed 1. The fixed speed set is `1`, `2`, `4`; each multiplies that rate exactly.
These are UVR demo defaults, not values inferred from a recording.

| Setting | Display ms per wall ms | Display ms per wall second | Display ms per 60 Hz frame |
|---|---:|---:|---:|
| 1 | 0.01 | 10 | 1/6 |
| 2 | 0.02 | 20 | 1/3 |
| 4 | 0.04 | 40 | 2/3 |

## Author-facing playback configuration

Playback and presentation are configured on the player element. The complete
live page declaration is:

```html
<!-- UVR demo timing. Playback and framing never rewrite tape facts. -->
<uvrscope-player
  id="player"
  data-playback-display-ms-per-wall-second="10"
  data-playback-frames-per-second="60"
  data-playback-frame-gap-rebase-ms="500"
  data-display-fact-hold-ms="0"
  data-message-min-motion-ms="250"
  data-message-motion-scale-percent="100"
  data-message-tail-hold-ms="100"
  data-message-gap-ms="0"
  data-message-easing="linear"
  data-heartbeat-interval-ms="50"
  data-election-timeout-unit-ms="100"
  data-election-alarm-min-ms="100"
  data-election-alarm-max-ms="200">
</uvrscope-player>
```

The nine playback and presentation attributes are independent inputs to the
compiled display plan or its frame clock:

| Attribute | Frozen field | Units | Default | Valid range |
|---|---|---|---:|---|
| `data-playback-display-ms-per-wall-second` | `displayMsPerWallSecond` | display ms per wall second at speed 1 | 10 | integer 1–1000 |
| `data-playback-frames-per-second` | `framesPerSecond` | published Play frames per wall second | 60 | integer 1–240 |
| `data-playback-frame-gap-rebase-ms` | `frameGapRebaseMs` | wall ms | 500 | integer 1–60000 and at least two frame quanta |
| `data-display-fact-hold-ms` | `factHoldMs` | display ms held at each non-tick tape fact before the buffered end | 0 | integer 0–60000 |
| `data-message-min-motion-ms` | `messageMinMotionMs` | minimum display ms of message motion | 250 | integer 0–60000 |
| `data-message-motion-scale-percent` | `messageMotionScalePercent` | percentage of the tape flight duration used as display motion | 100 | integer 1–1000 |
| `data-message-tail-hold-ms` | `messageTailHoldMs` | display ms held at the destination after motion | 100 | integer 0–60000 |
| `data-message-gap-ms` | `messageGapMs` | minimum display ms between message clusters | 0 | integer 0–60000 |
| `data-message-easing` | `messageEasing` | closed motion transformation | `linear` | `linear` or `smoothstep` |

All thirteen attributes are required. Numeric values must be canonical unsigned
decimal integers within the safe-integer range. The three frame-clock values
must also satisfy:

```text
frameGapRebaseMs × framesPerSecond >= 2000
```

Missing, malformed, out-of-range, inconsistent or unknown `data-playback-*`,
`data-display-*` or `data-message-*` declarations produce a named boot refusal
in `#status` before a Worker is opened or animation starts. The validated
object is frozen and reused on seed reopen. Compilation also fails closed by
name for an unpaired ball fact, non-monotone tape facts, a non-finite or
unsafe-integer plan coordinate, or a non-positive non-self motion duration.

The remaining quantities are closed deterministic mappings, not hidden knobs:

| Quantity | Mapping |
|---|---|
| Speed multipliers | exactly `1`, `2`, `4`; default `1` |
| Fact map | monotone piecewise map with configurable holds; unit slope in the shipped profile |
| Message motion | minimum duration plus tape-duration percentage; independent of playback rate |
| Message holds | configurable destination tail hold |
| Message spacing | configurable minimum gap between non-overlapping message clusters |
| Long callback gap | `rebase`: discard the gap and publish no frame |
| Buffer end | `hold` by clamp; the existing page API also permits explicit `loop` |
| Refill threshold | `0.8` of the buffered tape extent |
| Step | next distinct display beat, including message-framing boundaries |

## Tape facts and the compiled display plan

Tape time uses logical milliseconds. Tape `at`, `sent`, `arrive` and `next_due`
values are facts. Client intervals, network-delay draws and nemesis instants
are story-generation inputs. Playback and presentation configuration never
rewrite them.

The browser compiles the buffered tape into a frozen display plan. The plan has
two parts: a fact map from video time to tape time, and message clips that add
presentation-only motion and holds. The player consumes only this plan.

Let `T = [t_0, t_1, …, t_n]` be the ascending distinct tape times formed by zero,
every non-tick fact time and the buffered tape end. Let `h` be `factHoldMs`.
The fact map is defined by:

```text
x[0] = 0
x[i+1] = x[i] + h + (t[i+1] - t[i])       for i = 0 … n-1

factAt(t[i]) = x[i]

tapeAt(x):
  if x >= x[n]: return t[n]
  choose i with x[i] <= x < x[i+1]
  if x < x[i] + h: return t[i]
  return t[i] + (x - (x[i] + h))
```

The interval `[x[i], x[i] + h)` is a display hold at tape fact `t[i]`. The
remainder of the interval advances tape time at one logical millisecond per
display millisecond. When `h = 0`, this neutral profile reduces to
`tapeAt(x) = x`; identity is a special case, not an invariant. Other monotone
piecewise profiles can be compiled without changing the player, provided they
expose the same deterministic inverse.

The plan is append-only. Appending a tape slab may extend the fact map and add
later message clips, but it cannot change the resolved scene at any video time
that was already available. The appended fact map starts at the previous plan
end. If message holds extended beyond the previous fact-map end, the intervening
video interval is a hold at the previous tape end. New message clips are also
floored at the previous plan end before spacing is applied, so future content
cannot appear inside the existing prefix.

## Message framing

A non-self message has tape send time `sent` and tape arrival time `arrive`.
The compiler pairs its ball `put` and `take` by subject and reads those two tape
instants from `src_at`. A self-send with `sent === arrive` has no chord and no
ball clip.

For each non-self message, before cluster spacing:

```text
scale = messageMotionScalePercent / 100
motionMs = max(messageMinMotionMs, scale × (arrive - sent))
motionEnd = factAt(arrive)
motionStart = motionEnd - motionMs
visibleStart = motionStart
visibleEnd = motionEnd + messageTailHoldMs
```

The ball is visible for `visibleStart <= x < visibleEnd`. Its fraction is:

```text
u(x) = clamp((x - motionStart) / motionMs, 0, 1)
v(x) = ease(u(x))

ease(u) = u                         when messageEasing = linear
ease(u) = u × u × (3 - 2 × u)       when messageEasing = smoothstep
position(x) = messageSpec(from, to, v(x))
```

The ball may therefore appear before the tape send or remain at the destination
after the tape arrival. Those are presentation frames; the send and arrival
facts remain exactly where the tape recorded them.

Message clips are sorted by `(visibleStart, visibleEnd, subject)`. Overlapping
or touching clips form one cluster. Between successive clusters, if the next
cluster starts before `previousClusterEnd + messageGapMs`, the entire next
cluster and all later clusters are shifted by the missing display time. Clips
within a cluster keep their relative offsets. The default gap is zero.

The plan ends at the greater of the fact-map end and the last message
`visibleEnd`. Video time is clamped to that exact end.

## Resolving a video frame

For video time `x`:

1. Compute tape time `τ = tapeAt(x)`.
2. Resolve server, log, word, drop and timeout-lead facts at `τ`.
3. Overlay every active ball clip at `x`, using its own easing and hold rules.
4. Draw timeout arcs from `τ`, not from `x`.

The tape `take` remains a fact, but it does not prematurely remove a ball whose
compiled clip is still in a tail hold. This is the deliberate separation between
tape facts and displayed video.

The status prefix is:

```text
<phase> · video <(x/1000).toFixed(3)> s of <(planEnd/1000).toFixed(3)> s · tape <τ.toFixed(3)> ms
```

Tape words append facts only; they never override the phase, video time or tape
time.

## Browser-owned frame clock

The browser owns the rendered frame grid. Let `R` be
`displayMsPerWallSecond`, `F` be `framesPerSecond`, `G` be
`frameGapRebaseMs`, and `m` be the selected speed multiplier:

```text
FRAME_MS = 1000 / F
DISPLAY_MS_PER_FRAME = FRAME_MS × (R / 1000) × m = R × m / F

x[0] = the paused video time when Play is pressed
x[n] = min(planEnd, x[n-1] + DISPLAY_MS_PER_FRAME)
```

`requestAnimationFrame` supplies timestamps, not the playback rate. A callback
that has not completed a whole `FRAME_MS` publishes nothing. With `F = 60`, a
120 Hz callback stream therefore renders 60 Play frames per second.
Fractional callback time is carried until a whole frame is available. If the
configured rate exceeds the callback supply, a callback can consume several
frame quanta but still publishes only one rendered frame; it advances by the
sum of those quanta.

A callback gap `wallMs >= G` rebases the clock at that timestamp, discards the
gap and any carried fraction, and publishes no frame. The next ordinary
callback starts a fresh grid. A non-positive or non-finite gap publishes
nothing. Paused wall time never accumulates. Resume starts at the exact paused
video time. Speed changes affect subsequent frames only and never move the
current video time.

For a display span `d` at speed `m`, the wall duration is:

```text
wallMs(d, m) = 1000 × d / (R × m)
```

Increasing `m` increases the display time consumed by each published frame. It
can therefore reduce the number of intermediate message positions drawn in the
available wall time. It does not recompile the plan, alter a message clip or
change any tape fact.

## Controls

- **Play/Pause** is one toggle. It reads `Play` while paused and `Pause` while
  playing. Play at the plan end holds quietly.
- **Step** moves to the next distinct display beat greater than the current
  video time and remains paused. Display beats are every `factAt(t[i])` and
  every message `visibleStart`, `motionStart`, `motionEnd` and `visibleEnd`.
- **Speed** is exactly `1`, `2`, `4`. It changes display milliseconds advanced
  by subsequent frames, not the display plan, event identity or frame rate.
- **Video time** ranges from zero to the compiled plan end. Scrubbing pauses
  and seeks directly; Play resumes from the sought video time.
- **Seed + Apply seed** recompiles the same configuration over the reopened
  tape, restarts at video zero and remains paused. The pure player reset is
  authoritative; the end-to-end reopen generation barrier is a separate
  integration requirement.
- **Crash random non-leader** forks the current tape at the next queued logical
  dispatch, crashes one of the two non-leaders and re-renders the suffix through
  the real UVR reincarnation path. The watched prefix is preserved. The button
  is disabled while the replacement is rendered and while reconfiguration is in
  progress.
- **Status** is a polite live region and uses the video/tape prefix above.

At the buffered end the player clamps exactly, pauses and holds quietly unless
the page was explicitly opened with `onBufferEnd: "loop"`. The refill request
at 80 % of the buffered tape extent is transport policy, not a playback timer.
It neither inserts video time nor changes the frame clock.

## Random non-leader crash and reincarnation

The crash control is a fault-injection verb over the live Worker tape service,
not a browser animation. Pre-recorded fixture and story pipelines remain
read-only. A fresh page remains quiet and paused. After boot, the control is
available when the current configuration has three live voters and one primary.
Pressing it locks the current video time `x0`, pauses playback and disables
navigation, seed changes and repeated crash requests until the replacement is
committed or refused. If the player was playing before the request, playback
resumes at the same `x0` after a successful swap; if it was paused, it remains
paused. A failed request leaves the old tape installed and playback paused at
`x0` so the named refusal is visible.

Let `τ0 = tapeAt(x0)` in the installed plan. The service replays the same seed,
genesis roster, scripted scenario and host timeout configuration, then chooses
the first queued dispatch strictly after `τ0`:

```text
c = min { due(q) | q is queued in the replayed universe and due(q) > τ0 }
```

At `c`, the real core's current view and committed configuration select the
serving primary `p`. The candidates are the positive-weight members other than
`p`, in configuration order. Gate 2 requires exactly two candidates. The next
draw `u` from the universe's one seeded stream, at its exact replayed position
and before any dispatch at `c`, selects uniformly:

```text
victim = candidates[floor(u × 2)]
```

The draw is recorded by its deterministic consequence in the crash fact. It is
not taken from ambient randomness and it cannot perturb the prefix because it
occurs at `c > τ0`. Victim selection remains seeded and deterministic. Fresh
identity minting is separate: the host constructs one 128-bit identity from two
u64 values, with the most-significant word equal to Unix epoch milliseconds and
the least-significant word filled from browser cryptographic randomness. Zero
and previously used identities are refused. This intentional use of ambient
cryptography means the post-crash identity is not required to repeat across
independent runs; the victim and every pre-crash byte remain deterministic.

The demo has no durable application data or boot-marker store. Each replica has
exactly one host-held fact that survives its crash: its maximum known committed
slot. The browser host obtains that fact by polling the existing
`uvr_replica_progress` observation and shows it in the log pane. It is display
and context state, not a core upcall. Every other replica state is reset. A
fresh `uvr_replica_join`/`Reincarnate` starts from genesis-only core state; the
retained host slot is not injected into the core announcement.

State-transfer balls are rendered only for real `GetState`/`NewState` messages
that actually occur. Their existing tape facts and small values are recorded,
but the demo does not fabricate a no-data transfer, fake `NewState`, or relabel
normal traffic. If no real transfer occurs, no transfer ball is shown. This is
an explicit accepted deviation from the earlier frontier-only-transfer idea:
the UVR core, C ABI and wire protocol remain unchanged.

The backend renders a candidate tape from the same opening parameters. Every
slab before the slab containing `c`, and every event before `c` in that slab,
must be byte-identical to the old tape. The first changed event is the crash
fact at `c`. A mismatch is a named refusal; the candidate is never installed.
The old buffered future after the crash beat is intentionally replaced. This is
a fork, not the append-only refill operation.

Let `x_c` be the old plan's video coordinate of `c`. When `c` lies beyond the
buffered tape end, extend from the greater of the old fact-map end and the old
plan end, using the same hold rule, so the locked frame always satisfies
`x0 < x_c`. The new plan copies the old fact-map coordinates for tape times below
`c`, reuses every old message clip whose send fact is below `c`, and floors every
candidate-only clip at `x_c`. No spacing operation may move a clip that starts
before `x_c`. The fork invariant is:

```text
for every video x with 0 <= x < x_c:
  Scene_new(x) = Scene_old(x)  byte-for-byte
```

The current locked frame satisfies `x0 < x_c`, so the swap cannot change what
the operator has already watched. At `x_c` the crashed replica disappears: its
server, timeout lead and log subjects are taken, its pending alarm is cancelled,
and later sends to that identity are dropped. A send emitted before `c` remains
an immutable tape fact; a queued delivery to the crashed identity is recorded
as ignored at its original arrival rather than retroactively rewriting the
send.

At the crash beat the victim is gone: the harness stops passing messages to it
and stops polling it. The host retains only its maximum known committed-slot
context. A restart event is scheduled on the existing global queue at
`crashAt + max(1, ceil(restartLatencyMs))` logical ms. `restartLatencyMs` is a
host configuration with a minimum of 1 ms. Its default is 338 ms, the rounded
maximum of three measured real lin-kv kill-to-ready intervals (64.96, 194.66 and
337.86 ms). At that event the host mints the UUIDv7-style identity and starts the
fresh life in the same seat.
The node is initially a weight-0 standby. For the unit-weight three-node case the
visible membership sequence is:

```text
era 2: DECREMENT(old), JOIN(new)   -> old weight 0, new weight 0
era 3: INCREMENT(new), LEAVE(old)  -> old absent, new weight 1
```

Let `i` be the victim's zero-based index in the pre-crash configuration.
`DECREMENT` leaves the order unchanged, and `JOIN(new)` inserts at `i`, so the
era-2 order is `pre[0:i] + [new] + pre[i:]`. The fresh and old rows adjacent at
`i` both have weight 0; every surviving row keeps its weight. For the genesis
roster this gives:

```text
victim n2 (i = 1): [n1, n2′, n2, n3] -> weights [1, 0, 0, 1]
victim n3 (i = 2): [n1, n2, n3′, n3] -> weights [1, 1, 0, 0]
```

Era 3 increments the fresh row and removes the old row, leaving the fresh life
in the victim's original position with weights `[1, 1, 1]` in either case.

The host only routes messages, ticks and ordinary core inputs, including the
existing `AdminForceView` path, observes the core's committed configuration and
re-announces when a stable leader can continue the sequence. It never authors
membership rows or promotes a node in the renderer. The old identity never votes
again. Continued client commits after era 3 are part of acceptance.

UVR automates the recovery and reconfiguration sequence. After era 2 commits,
the harness's automatic reconfiguration controller computes the least positive
view advance that selects the same leader under era 2's positive-weight order and
submits the existing `AdminForceView` input for that target. This is the
paper's leader-preserving era boundary and the core's §14.2/§8.7.8 path, not a
user-selected or crash-manual action. The core then runs the real
`StartViewChange`/`DoViewChange`/`StartView` exchange, the fresh life re-announces
to the stable leader, and the tick-driven forced continuation proposes era 3.
The ordinary story golden remains unchanged because this controller runs only in
the post-crash fork.

The replacement tape, transformed timeline and forked display plan are fully
validated and frozen before one synchronous page commit replaces the tape
buffer, blocks, rows, resolver, plan, run id and player buffer. The existing
player instance, video time and speed are retained; the slider and beat set are
grown or replaced from the new plan, the frame clock is rebased, and one frame
is drawn. No awaited work occurs inside that commit. A failure before commit
aborts the candidate and leaves the old tape, plan, player and scene untouched.

The visible status keeps the normal phase/video/tape prefix and appends named
lifecycle facts, for example `n2 crashed at tape 123.000 ms`, `n2′ standby`,
and, when `n2` is the victim, `membership era 2: n1 weight 1, n2′ weight 0,
n2 weight 0 (down), n3 weight 1`. When `n3` is the victim the order is instead
`n1, n2, n3′, n3`. The prime mark distinguishes the fresh life while the ring
and log row retain the durable host seat. Colour is never the only signal.
During rendering the status says `crash pending: re-rendering from tape …`;
during the protocol wait it reports the committed era and that reconfiguration
is pending. Pre-commit refusals name the stage, such as an unknown or stale run,
no stable non-leader pair, a prefix mismatch, an invalid timeline or a failed
commit, and state that the previous tape was retained. If the real core refuses
the reincarnation input or a forced step after the swap, the status instead says
`reincarnation failed: <core reason>`: the crash remains a tape fact, no
membership success is fabricated, and Apply seed is the explicit reset path.

## Host election alarms and Commit heartbeat

The story tape is recorded by a demo host over the real UVR core. Each replica
owns one election alarm: `{ due, generation }`. At logical zero the host draws
each follower's alarm from the universe's one seeded stream, in roster order,
before the first core tick or network-delay draw. The genesis primary draws
nothing and owns an infinite alarm. The configured rule is rounded up to the
tape's integer logical milliseconds:

```text
due = ceil(now + alarmMinMs + draw() × (alarmMaxMs - alarmMinMs))
```

The alarm is visible from genesis through a `tick` fact carrying `next_due = due`.
The tape's uint32 field uses `4294967295` as the primary's infinite-alarm
sentinel; the renderer's primary rule remains exactly full. The same finite
deadline is queued as an ordinary `{ kind: "timeout", due, generation }` record
on the existing global `(due, seq)` queue. Equal deadlines dispatch in
insertion order. A timeout is not a browser timer and has no separate display
clock.

The current primary's actual one-way UVR `Commit` message is also the heartbeat.
The host retains the exact core-emitted message bytes per destination and
replays them every `heartbeatIntervalMs` logical ms; it neither constructs a
new wire message nor expects a reply. The first replay is one heartbeat
interval after the core's send. Prepare and other messages do not reset an
alarm.

When a replica receives a successful, current-view `Commit` whose sender is
its current primary, the host supersedes its alarm: it increments the
generation, draws and records a fresh alarm in the configured
`alarmMinMs`–`alarmMaxMs` range, and queues that new timeout. That draw follows
the receive dispatch and any sends it released; the same stream therefore has
one total order. The superseded queue record remains in place. When it
eventually dispatches, its generation no longer matches and it does nothing:
no core input, message, frontier or display fact is fabricated.

An unsuperseded timeout calls the existing core `AdminForceView` input with
the replica's next ballot. The core executes its ordinary `enter_view_change`
path, releases its real `StartViewChange` messages and advances its durable
view/frontier. Only after that real transition does the host draw and record
the next alarm. The displayed server state and message traffic therefore come
from the core's emitted tape facts, never from a browser-only view-change
animation. A primary has no pending timeout; a stopped replica has none.

## Demo configuration and protocol invariants

The default 50 logical-ms heartbeat, seeded 100–200 logical-ms alarms and
circular arc are UVR demo host configuration, not VRR/UVR mathematical
requirements. UVR derives the primary from the view and configuration.
Simultaneous `StartViewChange` messages for one target view therefore
participate in the same UVR fence and evidence process; they are not a Raft or
Paxos leader duel. Randomisation may spread retries, but it is not required to
prevent two simultaneous leaders in one view. The core's view, quorum, fence
and frontier rules remain the protocol authority; the host chooses only when
to offer a timeout input.

The four host attributes in the complete declaration above are required and
use explicit logical-millisecond names. The host draws
`ceil(now + alarmMinMs + draw() × (alarmMaxMs - alarmMinMs))` from the same
seeded stream and in the same order. The arc denominator is
`2 × electionTimeoutUnitMs`; the heartbeat recurs at
`heartbeatIntervalMs`. The declaration must fail closed with a named boot
refusal before the Worker opens if an attribute is missing, is not a canonical
unsigned decimal integer, exceeds the safe integer or uint32 limits, or
violates either constraint:

```text
electionTimeoutUnitMs <= alarmMinMs <= alarmMaxMs <= 2 × electionTimeoutUnitMs
heartbeatIntervalMs < alarmMinMs
2 × electionTimeoutUnitMs <= 4294967295
```

A computed alarm outside the tape's uint32 range is also refused. These checks
leave the core's view, quorum, fence and frontier rules unchanged. Playback
configuration has no election-timeout or arc-window fields: the host
configuration and the timeline's lead row are the sole authority for those
logical values.

## Timeout arcs

The outer arc is clockwise from twelve o'clock, has width 5, and uses the lead
row's logical window. For video time `x`, first compute `τ = tapeAt(x)`:

```text
window = 2 × electionTimeoutUnitMs
fraction = clamp((alarm - τ) / window, 0, 1)
```

The alarm is the latest recorded `next_due`, so the visible arc and the queued
timeout share one deadline. A superseding Commit replaces both the deadline
and the countdown at the receive instant. A stale timeout leaves both
unchanged. A primary's alarm is infinite, so its arc is full. A stopped
server's alarm is zero, so its arc is empty at non-negative tape time and the
server is grey. Candidate vote circles, when a tape expresses them, are
distinct from the outer arc. A fact hold freezes the arc because tape time is
held while video time advances.

## First seconds of the default tape

The default tape opens with three replicas, an established primary and the
first volley sent at logical 1 ms. Ball 1 arrives at 8 ms and ball 2 at 19 ms.
The next client volley is at 500 ms. These are tape facts, not animation beats.

With the default declaration, `h = 0`, `R = 10`, `F = 60`, minimum motion is
250 display ms, motion scale is 100%, tail hold is 100 display ms, cluster gap
is zero and easing is linear.

At 1x the default tail hold lasts 10 wall seconds; at 2x it lasts 5 wall
seconds; at 4x it lasts 2.5 wall seconds. Changing `R` scales every display
duration by `10 / R` without changing a tape instant or recompiling the plan.

## Acceptance criteria

1. Quiet load is paused at video zero with no animation or status drift.
2. The speed set is exactly `1`, `2`, `4`; the default 1x advances 0.01 display
   ms per wall ms, and 2x/4x multiply it exactly.
3. With the default declaration, three seconds of Play publish 180 frames at
   every speed and reach video times 30, 60 and 120 display ms respectively.
4. A half-frame callback publishes nothing; with `F = 60`, a 120 Hz callback
   stream publishes 60 Play frames per second.
5. A gap at or above the configured `frameGapRebaseMs` rebases without advance;
   the next honest frame continues normally.
6. The fact map is the documented monotone piecewise map. A non-zero
   `factHoldMs` inserts exact holds and `tapeAt` is its deterministic inverse;
   identity is only the zero-hold special case.
7. Message clips follow the documented minimum, scale, tail-hold, cluster-gap
   and easing formulas. A ball may be visible before send or after arrival
   without changing either tape fact.
8. Increasing speed can reduce the number of intermediate positions drawn in
   a fixed wall interval, while the compiled plan and tape facts remain
   byte-identical.
9. Pause freezes the exact video frame; Step lands on the next display beat;
   Speed changes no current position; Video time pauses and seeks; Seed
   recompiles and resets paused at zero.
10. Status, button, slider, pause glyph and bound player agree on every
    published frame, and status distinguishes video time from tape time.
11. Every server has an outer timeout arc using its lead row's logical window
    and `tapeAt(x)`; primary arcs are full and stopped arcs are empty.
12. The same plain `.mjs` files run under bun and in `unittests.html`, including
    first-seconds and frame-rate cases. Contract boundaries remain parse →
    validate → freeze → compile → render, with no runtime dependency or
    framework.
13. Faster and slower declarations, non-default fact holds and non-default
    message framing all flow through the public HTML → page → player →
    renderer path. Two identical configured runs are byte-identical, and every
    missing, malformed, out-of-range or inconsistent declaration fails closed
    by name before transport or animation.
14. Playback and presentation configuration never change tape `at`, `sent`,
    `arrive` or `next_due` facts. No video comparison is an acceptance gate.
15. The crash control is visible, pauses and locks the current frame, disables
    conflicting actions while pending, and restores the prior play/pause phase
    only after a successful swap. A refusal leaves the old tape installed.
16. For the same seed and crash cut, the selected victim is deterministic and
    is always one of the two non-leaders in configuration order. The selection
    draw occurs at the fork boundary and never changes the preceding tape. The
    fresh identity is separately UUIDv7-like, nonzero and never reused; its
    cryptographic randomness may differ between independent runs.
17. The candidate tape preserves every pre-crash slab and event byte-for-byte.
    The forked plan preserves every `Scene(x)` for `x < x_c`, including active
    message clips, and candidate-only clips cannot appear before `x_c`.
18. The crashed replica disappears, a restart event is queued at
    `max(1, ceil(restartLatencyMs))` logical ms, and a fresh identity appears in
    the same host seat as a standby. The real core automatically enters era 2
    through the leader-preserving §14.2/§8.7.8 crossing and then commits era 3
    with the position-dependent order and weights stated above. The old identity
    is absent and non-voting afterwards, and client commits continue. No
    user-selected or crash-manual view-change driver is involved.
19. The host-held maximum committed slot comes from polling
    `uvr_replica_progress`, survives the crash in host memory and is visible in
    the log pane. It is not described as a core upcall and is not injected into
    the fresh core announcement. A transfer ball appears only for a real
    `GetState`/`NewState` exchange recorded on the tape; no fabricated no-data
    transfer or relabelled normal traffic is accepted, and no real exchange
    means no transfer ball.
20. Status names the pending, crashed, standby, membership-era and refusal
    states without replacing the phase/video/tape prefix. No lifecycle state is
    communicated only by colour or only in the console.
21. A stale run, duplicate request, invalid candidate, transform failure,
    prefix mismatch or commit refusal cannot partially replace the tape, plan,
    player or scene. Post-swap refill uses the new run id and preserves the new
    accepted prefix; Apply seed clears the crash history and restores quiet
    paused load.

## Following integration requirements

Crash integration keeps the open, refill and fault generation barriers closed:
stale open, refill or fault replies are refused, a replacement is committed only
after its complete tape and forked plan validate, and the new run id owns every
subsequent refill. Visible pending, refusal and exhaustion status remains part
of the public page contract, as do page-error capture in `unittests.html` and
named boot refusals in `#status`.
