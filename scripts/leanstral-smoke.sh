#!/bin/bash
# Leanstral smoke cycle: stop, start, model loop, stop — end to end.
#
# Usage:
#   scripts/leanstral-smoke.sh [TASK.json]
#
# Without an argument a hello-world task is generated for the Lean project
# given by --project (default: formal/uvr-lean). With an argument the task is
# used as written, so any repository and any Lean project can be smoked the
# same way by pointing --project at its Lake project directory.
#
# Exit 0 means: pod started, model answered, the harness loop reached
# semantic_review_pending or a terminal record, and the pod was stopped.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
task=""
project=""
extra_args=()

while [ $# -gt 0 ]; do
  case "$1" in
    --project) project="$2"; shift 2 ;;
    --task) task="$2"; shift 2 ;;
    --) shift; extra_args+=("$@"); break ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) task="$1"; shift ;;
  esac
done

cd "$root"
repo_root=$(pwd)

generate_task() {
  if [ -z "$project" ]; then
    project="$repo_root/formal/uvr-lean"
  fi
  [ -d "$project" ] || { echo "project not a directory: $project" >&2; exit 2; }
  mkdir -p "$repo_root/.tmp"
  jq -n --arg root "$project" '{
    task_id: "generic-smoke",
    intended_theorem: "leanstral_smoke_trivial",
    initial_prompt: "Prove exactly the theorem `leanstral_smoke_trivial` below. Return one Lean source file in a single fenced `lean` block. Do not change the definitions, theorem name, binders, premises, or conclusion. Do not modify existing repository files. Do not use `sorry`, `admit`, `native_decide`, new axioms, or additional assumptions.",
    fixed_source: "theorem leanstral_smoke_trivial : 1 = 1 := rfl",
    retry_budget: 3, response_budget: 3,
    project_root: $root,
    max_tokens: 8192, context_window: 65536, context_budget: 0.8,
    temperature: 1.0, reasoning_effort: "none"
  }' > "$repo_root/.tmp/task-smoke.json"
  echo "$repo_root/.tmp/task-smoke.json"
}

if [ -z "$task" ]; then
  task=$(generate_task)
elif [ ! -f "$task" ]; then
  echo "task file not found: $task" >&2
  exit 2
fi
echo "== task: $task"

echo "== phase 1: ensure stopped"
just runpod-stop >/dev/null

echo "== phase 2: start"
just runpod-up >/dev/null
proxy=$(jq -r .proxy_url .runpod/state/leanstral-pod-state.json)
echo "   pod proxy: $proxy"

echo "== phase 3: wait for model"
if ! just runpod-wait >"$repo_root/.tmp/smoke-wait.log" 2>&1; then
  echo "   wait window exhausted; retrying once in case the model is still loading"
  if ! just runpod-wait >>"$repo_root/.tmp/smoke-wait.log" 2>&1; then
    echo "   model did not appear; stopping pod" >&2
    just runpod-stop >/dev/null
    tail -3 "$repo_root/.tmp/smoke-wait.log" >&2
    exit 1
  fi
fi

echo "== phase 4: harness loop"
run_log="$repo_root/.tmp/smoke-live.log"
set +e
cd "$root/src" && PYTHONPATH="$root/src" python3 -m leanstral_harness live \
  --task "$task" --temperature 1.0 --reasoning-effort none \
  --timeout 1800 "${extra_args[@]+"${extra_args[@]}"}" 2>&1 | tee "$run_log"
status=${PIPESTATUS[0]}
set -e
cd "$root"

echo "== phase 5: stop"
just runpod-stop >/dev/null
echo "   pod stopped"

tail -5 "$run_log"
if grep -q "semantic_review_pending" "$run_log"; then
  echo "== SMOKE PASS: harness loop reached semantic_review_pending"
  exit 0
fi
if [ "$status" -eq 0 ] && grep -q '"state"' "$run_log"; then
  echo "== SMOKE PASS terminal: harness recorded a terminal state; inspect the log"
  exit 0
fi
echo "== SMOKE FAIL: run ended without semantic_review_pending (harness exit $status)" >&2
exit 1
