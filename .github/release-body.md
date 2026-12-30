# The tag now carries the real Maelstrom battery

The substance of this release is the release gate itself. A tag push now
runs the long slow battery alongside its other lanes: the real nemesis
lanes — clean, partition, kill, persisted resurrection, the combined
partition/kill/pause lane, and the Python line pump over the C ABI — run
one after another and take the Knossos verdict, the run the cargo lanes
cannot make: their maelstrom adapter tests spawn the real node binary but
stand in for the workbench with a scripted transport. The publish job waits
for the nemesis battery exactly as it waits for the fast battery, so a
release never publishes over a red run.

The battery runs from a pre-baked testing image pushed to the container
registry. Every tool it needs — the JDK, Leiningen at the repository's pin,
the harness's Maven dependencies, gnuplot, Python, the node binary and the
C-ABI library — is baked into the image once; a test job installs nothing
and downloads nothing, it pulls the image and runs the lanes. The image
build runs in parallel with the tag's other lanes, and its tooling layers
are cached, so only a change to the harness's dependencies rebuilds them.
One Dockerfile serves both architectures: it builds arm64 on the author's
Mac and x86 in CI, each native to its builder.

The ruling this fixes in place: a green release gate means both suites have
spoken — the deterministic cargo lanes and the harness nemesis lanes — and
the word "battery" names the workbench run with its nemeses and its
linearizability verdict.

Everything else in the period is maintenance: the published renderings were
re-stamped over their manifests, the local Zig toolchain install is now
ignored and its superseded fetcher deleted, and the spell-check vocabulary
grew with the words the documentation needed.
