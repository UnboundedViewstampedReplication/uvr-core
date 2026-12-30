# The tag now carries the real Maelstrom battery

The substance of this release is the release gate itself. A tag push now
runs the long slow battery alongside its other lanes: a dedicated job on a
default x86 runner, in parallel with the release gate, drives the Maelstrom
workbench through the make lanes one after another — clean, partition, kill,
persisted resurrection, the combined partition/kill/pause lane, and the
Python line pump over the C ABI. Each lane is a full workload with its
nemeses and the Knossos verdict, the run the cargo lanes cannot make: their
maelstrom adapter tests spawn the real node binary but stand in for the
workbench with a scripted transport. The publish job waits for the nemesis
battery exactly as it waits for the fast battery, so a release never
publishes over a red run.

The ruling this fixes in place: a green release gate means both suites have
spoken — the deterministic cargo lanes and the harness nemesis lanes — and
the word "battery" names the workbench run with its nemeses and its
linearizability verdict. The harness toolchain stays the repository's own
pin through mise, and gnuplot is installed on the runner so the verdict is
never degraded to unknown.

Everything else in the period is maintenance: the published renderings were
re-stamped over their manifests, the local Zig toolchain install is now
ignored and its superseded fetcher deleted, and the spell-check vocabulary
grew with the words the documentation needed.
