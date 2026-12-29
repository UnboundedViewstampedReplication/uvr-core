# Leanstral smoke test: the harness loop on a hello theorem

The lane is proved by one full harness loop against a trivial fixed source,
`theorem hello_world : 1 = 1 := rfl`, compiled in this repository's Lean project
`formal/uvr-lean`. The harness is the host-side code in
`src/leanstral_harness` (copied verbatim from
`/Users/Shared/UnboundedViewstampedReplication/paxos-membership@b002b5b`'s
`raft-like-reconfiguration` lane). Raw endpoint chat is not a proof and is not
the accepted architecture; `curl`-level checks are only transport diagnostics.

## Runbook

```sh
just runpod-up
just runpod-wait

PYTHONPATH=src python3 -m leanstral_harness live \
  --task .tmp/task-hello.json \
  --temperature 1.0 \
  --reasoning-effort none \
  --timeout 1800

just runpod-stop
```

The task file is generated with `jq` when missing:

```sh
jq -n --arg root "$PWD/formal/uvr-lean" '{
  task_id: "hello-world-leanstral",
  intended_theorem: "hello_world",
  initial_prompt: "Prove exactly the theorem `hello_world` below. Return one Lean source file in a single fenced `lean` block. Do not change the definitions, theorem name, binders, premises, or conclusion. Do not modify existing repository files. Do not use `sorry`, `admit`, `native_decide`, new axioms, or additional assumptions.",
  fixed_source: "theorem hello_world : 1 = 1 := rfl",
  retry_budget: 3, response_budget: 3,
  project_root: $root,
  max_tokens: 8192, context_window: 65536, context_budget: 0.8,
  temperature: 1.0, reasoning_effort: "none"
}' > .tmp/task-hello.json
```

Stop the pod as soon as the run finishes. The 2026-12-29 run billed about
$0.39 per loop (pod up ~09:28Z, stopped 09:32:26Z).

## What a passing run looks like

Harness stdout, verbatim from the 2026-12-29 run:

```text
[4cad400c75e2-000] REQUEST SENT to mistralai/Leanstral-1.5-119B-A6B: 529 chars, max_tokens 8192, temperature 1.0, reasoning_effort none
[4cad400c75e2-000] RESPONSE RECEIVED: finish=stop, prompt_tokens=261, completion_tokens=19, latency=2.4s, lean_blocks=1
[4cad400c75e2-000] COMPILE exit status 0
[4cad400c75e2-000] ROUTER: compilation_success -> accept_semantic_review_pending
```

The run record `.tmp/leanstral-live/4cad400c75e2-000.json` carries the full
attempt: prompt messages, raw response, extracted block
(`theorem hello_world : 1 = 1 := rfl`), the `lake env lean` invocation and
console output, structural checks accepted with no findings, statement fidelity
"verified", and the router decision. Compilation success lands in
`semantic_review_pending`; it is not a proof until semantic review and an axiom
audit pass.

## Real task

Real proof tasks live in `proof-tasks/` (copied with the harness), e.g.
`proof-tasks/reachability-001e.json`. Validate first, then run the same live
command with the real task and its full budget at `1.0/none`, then `1.0/high`
only if justified. Evidence is written under `proof-runs/`, never only `.tmp/`.

## Troubleshooting

**`runpod-up` fails with "not enough free GPUs on the host machine".**
The pod is bound to a host that has been cycled or filled. It is not an
account capacity shortage. Wait and retry `just runpod-up`, or replace the pod
(`just runpod-clean-state` then `just runpod-create`) and reinstall, since the
container disk does not follow the pod.

**Harness says `project_root is not a directory`.**
The task's `project_root` must name the Lean project the fixed source compiles
in. The hello task points at this repository's `formal/uvr-lean`; tasks from
the other repository name `lean/` there and must be rewritten before use.

**Harness 401 or connection refused.**
The harness reads the proxy URL and bearer key from `.runpod/state/`. They must
describe the pod that is actually running. Check with `just runpod-status`.

**HTTP 504 during a model request.**
The RunPod proxy origin timeout killed a long generation. Retry the same
messages; keep tool rounds short (`max_tokens` 8192, `reasoning_effort` none)
so a single round cannot outlast the proxy.

**`lake` reports "could not execute external process 'git'".**
`lake exe cache get` clones Mathlib with `git`; install `git` on the host
before the first fetch.

**RunPod's SSH gateway drops piped files.**
`ssh host "cat > f"` and `scp` never deliver, whatever the size: the gateway
accepts terminal sessions only. Pull source on the pod (this repository is
public, so the pod fetches its own tarball from GitHub) or drive commands
through `exec-pod`.

## Transport-only diagnostic (not a proof lane)

A bare `curl` to `/v1/chat/completions` proves the serving lane reaches the
model. It carries no tool loop, no extraction, no compile and no evidence
record, so it must not be presented as harness work. The 2026-12-29 transport
check returned `Hello, world.` (id `chatcmpl-96dce6c338d88c61`, 25 prompt and
5 completion tokens) seconds before the harness loop below it was run.
