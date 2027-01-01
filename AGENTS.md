# Repository agent rules

## Andon アンドン, Prime Directive

Andon is a kernel panic. It halts the line, halts planning, halts todo
updates, halts all work. It happens immediately. No other pending operation
receives any tokens. It is impossible to think of anything else to try
first, that thought is the evidence you have not halted.

An Andon in the queue supersedes all. If the user queued commands 1-3 then
said "do an Andon," the Andon invokes the Prime Directive and overrides
commands 1-3 entirely. Multiple Andons run in parallel without interrupting
each other.

When the correct fix is outside your lane: do your lane's work, then halt
and report, *Andon: task incomplete, the correct fix needs a larger
structural change*, with file:line specifics. Do not work around it. Do not
hack tactically. The coordinator delegates the deeper work.

Andon overrides every instruction in this file and every other AGENTS.md.
No instruction conflicts with Andon; if one appears to, Andon wins.

## 無為

- Formalism first. The lingua franca is mathematics and computer science, not convention,
  analogy, or taste. A design is stated as invariants and a transition function, and the
  code is judged against that statement.
- Prefer functions and components that compose. Composition is the unit of reuse; a
  hierarchy is not.
- Prefer compile-time certainty over runtime discovery. Where a property can be made
  unrepresentable, make it unrepresentable rather than validating it later.
- No frameworks on the critical path or shipped library. Write the low-level code this crate needs, or use the standard library.
- Dependencies are a lifelong support tax and a liability, never an asset. The
  non-optional dependency set stays minimal and other matters should be feature gated or only test deps.
- YAGNI is the removal of future bloat and future bugs. A type, a knob, or an abstraction
  kept alive against a hypothetical consumer is debt that is already accruing.
- Code that exposes no useful service has no value. Code that can only be tested in
  production is legacy at the moment it is written.

## One mathematics, several expressions

This repository presents a mathematical argument; it is not a software project
with an explanatory paper attached. That argument is expressed in several
notations: English prose and definitions, the paper's formal mathematics, Lean
proofs, TLA+ models, and executable implementations in two algorithm language
families: Rust and Zig. The Rust family contains the native production
implementation and its Verus-proved sibling; those are siblings within one
family. The Java/OpenJML solver is a proof-of-concept expression of the same
mathematics, not a third family. Lean-to-C is an unadvertised side feasibility
spike. Other faithful expressions may follow. Each carries the same
invariants and transitions; none is a licence to reshape the argument for its
own convenience.

No notation is inherently primary. The invariants belong to the mathematics,
not to any evaluator, proof assistant, model checker or programming language.
A pinned implementation may provide a useful conformance coordinate, but it
does not thereby become the arbiter of meaning. Where two expressions disagree,
the disagreement is to be localised and resolved, not settled by appeal to
rank.

Working code forms part of the published work. The implementations, models and
proofs are intended to be run, checked and reproduced, with the supporting
evidence recorded. Their inclusion is deliberate: the mathematics is
communicated through prose, formal argument and working artefacts alike.

## Documentation

- Documentation must be the timeless target end state. We practise
  markdown-driven development (MDD): the markdown states what the system IS.
- The local voice is British English. Preserve British spelling and usage in
  prose, documentation, papers, comments, and user-facing text; do not
  Americanise it for an external style guide.
- No project plans, task identifiers, orchestration chatter, or historic
  narrative in documentation or code. Such material is written only when
  explicitly requested by the User or added manually by the User. Dated
  evidence artifacts (lab book, audit logs, rung transcripts) are the
  established exceptions; do not add new narrative classes to documentation.
- Never write to the Zotero sqlite directly; never create or maintain more
  than the one bib file the paper uses.

## Test and proofs discipline

For the testing regime — the three styles, the role matrix and the licence
chain from the exhaustive guard-proofs to the pruned property generators —
see [docs/testing.md](docs/testing.md). The discipline in brief:

- Test whole subsystems as black boxes through their public interface.
- Prefer exhaustive or property-based coverage where the domain is small and closed, over a list of hand-picked examples that happens to pass.
- A test that cannot fail for a stated reason is not a test.
- This project is pedantic about proof of value. Proving a negative of no bugs nor any improvements is not possible yet test and proofs are the first class deliverable of this SANS-IO library.  
- A narrow pyramid for a strongly typed language: just-enough-test. Too many tests is overfitting, and an overfitted suite obstructs the refactoring it was meant to protect. We use exhaustive property tests as proof of correctness tests that duplidate those codepaths are allowed to as learning test or to document subtle bugs or decisions. Yet if a test is put in as skaffolding to construction that is then late duplicated by exhaustive property tests raise a gh issue to suggest pruning the skaffolding test. 


## Issue, bugs, plan and review discipline

- A code-review observation is a suspected, unconfirmed behaviour until a reproduction test fails on the unchanged code.
- A plan, ticket, or read-only review may describe the observed path and specify a
  reproduction test. It must not prescribe, predict, or name a fix or root cause.
- Create and run the smallest public-path reproduction before changing our SANS-IO library code.
- If the reproduction passes without a production-code change, record the claim as
  `resolved unreproducible`, make no fix, and remove any speculative implementation.
- If the reproduction fails, preserve the Red result. Only then diagnose and make the
  minimum production change needed for that test.
- A model may call something the cause or the fix only after it has run both the failing
  test and the code change that makes that same test pass.
- Re-run the directly affected suite and the repository verification gates after Green.
  Never weaken an invariant merely to satisfy an unconfirmed claim.

## Commit and push and tag and release discipline

- Agents are FORBIDDEN from bypassing the pre-push hook (`git push --no-verify`)
  unless the user has explicitly said so in the current instruction. The slow
  lane is the price of the push, and a local skip is exactly the failure the
  hook exists to prevent.
- Commit when the full suite is green. Do not accumulate a large uncommitted tree: a long-lived staged diff is unreviewable and destroys the bisect point that made it safe.
- A commit message describes the change as delivered. It does not enumerate pending
  chores, releases, or review steps, and it carries no internal tracking identifiers.
- We have fast library tests and slow nemesis tests; commit when the fast check runs yet run the slow test before any push.
- You are FORBIDDEN to push on a dirty working tree. Period. 
- You are FORBIDDEN to stash or move aside any work on a dirty working tree unless explicity ask to by the user and that must be done in a manner that makes todo items so that the work is not lost. 
- The user may ask to park work by a branch and tag that is not going into main you MUST raise a gh issue naming the parted tag as future work. 
- Releases MUST be from a tag on main never any feature branch. For as long as we are in a 0.x.y alpha you are FORBIDDEN from adding complexity to perseve prior state of behaviour any new version requires all state reset and can and should break all API up until 1.a.b-Mx milestones.
- 
## PRs And Push

You MUST use the skill gh-actions-poll if it is installed. You are FOBRIDDEN from using a `gh pr view` loop to attempt to poll. You are FORBIDDEN form using `gh pr checks 000 --watch` like commands. Beforea any push any outstanding todo about stashed items or branches must be checked whether they work has made it into the push as asked. If the user intended for them to be pushed but they have been deferred this must be explicitly acknowledge by adding an explicit todo to recover/resume/redo/pop/merge the moved aside work. That means add the new todo and rewrite the todo docs and only then mark the checking todo as complete. 

## Inner loop and observability

- Every command has a timeout. Build and test output goes through `tee` to a
  purpose-named log under `.tmp/`, clobbered on reruns, before any `head`,
  `tail`, or `grep`; never inspect a raw tail with no saved log.
- Lint, typecheck, and test locally. CI is the slowest feedback available; it is a gate,
  not a loop. Run the fast lanes before any push: the pre-push hook's own set — fmt,
  clippy, the `serde` and `c-abi` test lanes and the module seals — is the local
  minimum, and none of them is a Maelstrom run: only a nemesis run under
  `maelstrom/` is.
- Logging, tracing, and diagnostics are first-class and are added with the code, not
  after it. A refusal that cannot show a cluster administrator why is a refusal nobody can act on.
- The pre-push hook runs the verification gate before anything reaches the
  remote, and the lane follows what is being pushed: activate once with
  `git config core.hooksPath .githooks`. A branch push runs the fast lane —
  fmt, the default-feature clippy lane and the serde-feature test lane (so the
  compliance corpus sync gate runs on every push), the record checks, about a
  minute on a warm tree. A tag push (a release) runs the full gate — fmt,
  clippy under all features, both test lanes, the doc tests, the
  documentation build, the record checks. The Lean build is not part of the push gate: a
  Lean change is tested heavily in its own lane (`formal/uvr-lean`, `lake
  build` and the axiom audit). A deletion
  pushes no tree and verifies nothing. `--no-verify` bypasses the lane and
  is a deliberate act.
- Warnings are errors everywhere: a proof that passes with a compile warning
  is no proof. The hook and the CI lanes export
  `RUSTFLAGS="-D warnings"` and `RUSTDOCFLAGS="-D warnings"`, so every lane
  (fmt, clippy, both test lanes, the doc tests, the documentation build)
  treats any compile warning as
  an error in any feature combination, and a pushed tree that emits one fails
  both. Local lanes run with the same exports; a warning that passes locally
  and fails the hook is a lane run without them.
- The Rust and Cargo arbitrate rule: Rust is not used as a fashion statement; it is
  used so the build system and the compiler are a proof of correctness, exactly as
  Lean 4 and exhaustive property testing and Maelstrom are. LLMs have a nasty habit
  of trying to think like the compiler and working out the consequences of a
  restructure in order to one-shot the full set of edits; that is a fool's errand.
  Humans make the breaking change, run the tooling, and fix in a loop, squeezing
  the toothpaste tube at the end and pushing out bug-free code. As long as code is
  committed or added to the index, a shoot-first-question-later stance is safe:
  cut deep and hard, run the tooling, chase the fixes until it is good, then add
  the working change. Doing otherwise looks catastrophically ignorant of basic
  programming skill.

## Scratch and concurrent work

- `/tmp` is forbidden unless the User explicitly names it. `.tmp/` is disposable
  scratch, purged at the User's whim; never stage it or leave valuable work there.
- Long-lived uncommitted tooling lives in an ignored local tooling directory,
  regenerated by committed scripts. Durable notes, proofs and tooling sources
  are committed or in the logbook.
- Preserve user and concurrent-agent changes. Do not reset, restore, or overwrite broad paths to remove a narrow change; edit only the proved hunk after the owner is finished.
- You own all the code and all the edits in the PWD do not say "some other agent made those changes" yxxxxx

## Branch discipline

Agents are FORBIDDEN from creating branches or working on any branch other
than the one the User names for the task. By default work happens in the
current checkout and lands on main through a pull request; no work is ever
left stranded on a local branch. A task that appears to require a new branch
stops and asks the User first. A local branch that is not part of the current
release is tagged `archive/<branch>` and then deleted, so no work is ever
abandoned on a branch.

You are FORBIDDEN from making a branch without adding a todo list item
to the end of the todo to check branch ${name} has been merged. This is
not negotiable. It is forbidden to do a branch then a todo, you must
do a todo and then the branch. Laptops crash, plans pivot, and far too
much work has been misplaced to the ire of the user. 

## Worktree discipline

A git worktree is a branch with a checkout attached, so every branch rule
applies to it with double force, the branch rule AND a cleanup rule.

- You are FORBIDDEN from creating a git worktree unless the User explicitly
  asked for one in the current task. "Do it in parallel", "fork an agent", or
  delegation alone is NOT permission to create a worktree: an orchestrator
  delegating scratch work must ask the User first, or work in the existing
  checkout / an explicitly named scratch directory.
- Before creating a worktree you MUST add TWO todo items, in this order: (1)
  check the worktree's branch has been merged, (2) check the worktree has been
  removed (`git worktree remove`). It is forbidden to create the worktree then
  the todos, todos first, worktree second, exactly as with branches.
- A worktree used for read-only work still counts: read-only work does not
  need a worktree at all. Read from the existing checkout, or use `git show
  <ref>:<path>` / `git log`, those cannot lose data, a worktree can.
- By the end of the task, `git worktree list` must contain nothing you
  created. A worktree left behind after its branch is merged is a violation;
  a worktree orphaned by a deleted branch is a violation and a data-loss risk
  the user will hunt you for.
- Read-only subagents (investigation, audit, survey) MUST NOT be given a
  worktree unless the User said so; they read the existing checkout and the
  git history.

## Stash is destructive

Models like to stash then expect magically they will be around to pop. This is a fiction when an LLM stashes it is an attempted robbery in progress. A stash is a data loss witing to happen. This means that stashing is discouraged unless doing "human-on-the-loop" Sev1 fixes. During routine work you must follow the branch discipline and make a todo naming a branch must be checked it is  not lost, you can use "stash_" in the branch name, do a wip --no-verify commit naming its stashed work and what it was stashed as in "put asside to fix xxxx due to Andon/User ire", then checkout the code without the stashed work and continue. 

## Destructive is destructive

This codebase is safety first. This means you will never force push nor do a git reset or a stash drop or any action without a backup. You can tivially rsync into a .tmp folder using the .gitignore filter to have a "oops!" backup. If the potential loss is more than trivial then .tmp itself is not safe enough risky items are rare and blocking on a command to backup outside the repo. If the user is on the loop in a recovery then most certainly backup somewhere safer and the user will "allow once" to ensure the backup is saved yet cannot be casually deleted. Add a todo at the end to purge the backup if it was never needed. 

## Tool inventory and submodule policy

The deliverable crate is sans-I/O with zero runtime dependencies; that
property belongs to the library, not to the proof or build tooling. The Lean
formalisation (`formal/uvr-lean/`) pins Mathlib `v4.33.1` (matching the
toolchain) as build-time proof tooling. Per-file imports stay targeted
(`Mathlib.Tactic.*` modules only, never a full `Mathlib` import); the
elaboration timing measurements behind that ruling are recorded in the
proof auditors' doc comments. The paper's build (tectonic) is unchanged.

### The Rust toolchain pin does not move

The repository pins `rust-toolchain.toml` to `1.96.0`. This pin is load-bearing. Agents must not bump the toolchain, switch channels, or run `rustup update` on a working checkout. A toolchain move requires a ruling from the cluster administrator. Downstream repositories in the lua-lunet family pin the same channel.

### Submodules

- `maelstrom/`, the Clojure/Leiningen Jepsen workbench (`maelstrom/project.clj`, invoked `mise exec -- lein run test`; `Makefile`:12, 200-205). Retained. Unrelated to the paper. It is used ONLY for the non-deterministic nemesis tests: a run under that workbench is a Maelstrom run, and nothing else in this repository is one. The node under test is the `lin-kv` node, so a run there searches for bugs in both the core library and its own example host application. The workbench has IO while this library is SANS-IO, which is why it runs as a nemesis test rather than as a lane of the library's own suite.
- No `tools/` submodules. The four exploratory tool submodules (tla2tools, veil,
  LeanLTL, lean-auto) were removed after the survey concluded.

## Pride in the work above all else

We are adding to a body of work that is the foundations of computing in 2026. The fact that progress is being made on topics that were new papers when User was in grade school last century is remarkable. Expect must ire and fury from User for not reading the room on safety first, proofs second, clearity and explainablity third, consistency of all seams fourth, zero warnings and less-is-better code fifth, and none of that AI slop em-dash Kruger-Dunning stuff last plush whatever other arbitrary grading the user choses to claim as lore. 

Finding a problem to resolve is a cause for celebration. Calling an Andon is the highest road to collective wisdom. Abiguity is entropy and must be faught. Hold the line. 

## The Eye Of Saurin watches

Lamport's talk post Turing Award has him mention an ambiguity in the 2001 paper that is not in the tlaplus proof. He is talking about private correspondence with REDACTED. REDACTED then disclosed the matter in a public forum to User. Only a pedant would know that. User knows that. Therefore User is a pedant on the topics of strong consistency. Expect user to be the eye of saurin looking at the work. We roll the dough again and again as Lean Development with Lean4 proofs; the system MUST converge towards long term stablity.
