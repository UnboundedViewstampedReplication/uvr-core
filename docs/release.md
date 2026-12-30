# Releasing this crate

The release process, stated as the repeatable law it is. Every release follows it; a release that departs from it is not a release but an incident report.

## The version's single home

`Cargo.toml`'s `version` field is the crate's version. Nothing else in the
repository states a version: no source constant, no header, no badge, no
document claims one, and runtime code that wants its version reads
`Cargo.toml` through the build. The `Cargo.lock` entry is the manifest's
echo and moves with it.

Therefore the claim runs one way: **the published tag names the manifest's
version.** A tag and the manifest under it agree or the release fails
closed — the publish job refuses to ship a tag whose version the manifest
does not declare.

## The release, as a fixed sequence

1. **Branch from main.** A release branch carries one version-bump commit:
   the manifest's version to the target and its `Cargo.lock` echo. These
   two lines are the whole bump; if any other file has grown a version
   claim, the bump commit is broken.
2. **The release note is written on the branch.** One note per release,
   rewritten from scratch: it leads with the release's substance, carries
   the durable rulings of the period, and reduces everything else to a
   summary paragraph. No task identifiers.
3. **The battery runs locally, green, before the branch is pushed.** The
   push runs the fast gate; the slow battery is the release's own
   obligation, run in the release checkout before anything moves.
4. **Push, PR, CI, merge.** CI carries the fast gate, the record checks
   and — on the tag push — the heavy lane(s). A red PR is never merged.
5. **Annotated tag `v` + the manifest's version, on the merge commit on
   main.** Tags are immutable: a published tag is never moved, re-used or
   deleted, and a fix is always a new release at the next patch.
6. **Publish.** The release body is the note the branch carried; the
   publish job's manifest check is the last gate.

## Numbering

Versions are `0.x.y` for now: the API breaks at will while the crate is
alpha, and the manifest states so beside itself. The next version is the
next free patch: if a number is taken — ours or anyone's — the next one is
chosen, never a conflict.

## After the publish

The release's evidence (the PR, merge SHA, tag, CI run URLs with their
walls, and the published note) is recorded on the release milestone, and
the milestone's declared landing set of tickets is closed out.
