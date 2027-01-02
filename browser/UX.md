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
- **Status** is a polite live region and uses the video/tape prefix above.

At the buffered end the player clamps exactly, pauses and holds quietly unless
the page was explicitly opened with `onBufferEnd: "loop"`. The refill request
at 80 % of the buffered tape extent is transport policy, not a playback timer.
It neither inserts video time nor changes the frame clock.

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

At 1x the default tail hold lasts 100 wall ms; at 2x it lasts 50 wall ms; at
4x it lasts 25 wall ms. Changing `R` scales every display duration by `10 / R`
without changing a tape instant or recompiling the plan.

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

## Following integration requirements

The seed reopen generation barrier and the refill/control/error work remain
separate: stale open/refill rejection, pinned refill-grown Video time controls,
visible refill failure or exhaustion, page-error capture in `unittests.html`,
and a named boot refusal in `#status`.
