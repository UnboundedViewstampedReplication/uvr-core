# RunPod lifecycle for one H200 running Leanstral 1.5 (vllm/vllm-openai:v0.32.0,
# --tool-call-parser mistral --enable-auto-tool-choice --reasoning-parser mistral).
# Sketch: just runpod-up && just runpod-wait, then run Mistral Vibe on the pod
# against its own vLLM server (details: RUNPOD.md). just runpod-stop ends
# compute billing. State and the bearer key live under .runpod/ (git-ignored);
# runpod-create is one-time only. When the tracked pod's host is no longer
# available, runpod-clean-state then runpod-create replaces it.
set shell := ["/bin/zsh", "-cu"]

root := justfile_directory()
ctl := root / ".runpod/bin/runpodctl"
state := root / ".runpod/state/leanstral-pod-state.json"
keyfile := root / ".runpod/state/leanstral-vllm-key"
pod-name := "leanstral-uvr-vibe"
image := "vllm/vllm-openai:v0.32.0"
gpu := "NVIDIA H200"
model := "mistralai/Leanstral-1.5-119B-A6B"

# Show the RunPod account, live tracked pod, and account running pods.
runpod-status:
    #!/bin/zsh
    set -euo pipefail
    echo "== RunPod control plane =="
    {{ ctl }} user
    echo "== tracked pod =="
    if [ -f {{ state }} ]; then
      pod_id=$(jq -r .id {{ state }})
      {{ ctl }} pod get "$pod_id" | jq '{id:.id, name:.name, runtimeStatus:.runtimeStatus, runtimeStatusReason:.runtimeStatusReason, desiredStatus:.desiredStatus, image:.imageName, costPerHr:.costPerHr, ssh:.ssh.proxy.command, proxy_url:("https://\(.id)-8000.proxy.runpod.net")}'
    else
      echo "none"
    fi
    echo "== account running pods =="
    {{ ctl }} pod list

# Start the existing tracked pod. This never creates a second pod.
runpod-up:
    #!/bin/zsh
    set -euo pipefail
    [ -f {{ state }} ] || { echo "no tracked pod; run 'just runpod-create' once"; exit 1; }
    pod_id=$(jq -r .id {{ state }})
    if [ -z "$pod_id" ] || [ "$pod_id" = "null" ]; then
      echo "tracked state has no pod id; refusing to start" >&2
      exit 1
    fi
    {{ ctl }} pod start "$pod_id" >/dev/null
    state_next={{ state }}.next
    {{ ctl }} pod get "$pod_id" | jq '. | {id:.id, name:.name, runtimeStatus:.runtimeStatus, desiredStatus:.desiredStatus, image:.imageName, proxy_url:("https://\(.id)-8000.proxy.runpod.net"), started_at:(now | todate)}' > "$state_next"
    chmod 600 "$state_next"
    mv "$state_next" {{ state }}
    jq . {{ state }}

# Stop the existing tracked pod. This is idempotent.
runpod-stop:
    #!/bin/zsh
    set -euo pipefail
    [ -f {{ state }} ] || { echo "no tracked pod"; exit 0; }
    pod_id=$(jq -r .id {{ state }})
    desired=$(jq -r .desiredStatus {{ state }})
    if [ "$desired" != "EXITED" ]; then
      {{ ctl }} pod stop "$pod_id"
    else
      echo "tracked pod is already stopped; no RunPod action taken"
    fi
    state_next={{ state }}.next
    {{ ctl }} pod get "$pod_id" | jq '. | {id:.id, name:.name, runtimeStatus:.runtimeStatus, desiredStatus:.desiredStatus, image:.imageName, proxy_url:("https://\(.id)-8000.proxy.runpod.net"), stopped_at:(now | todate)}' > "$state_next"
    chmod 600 "$state_next"
    mv "$state_next" {{ state }}
    jq . {{ state }}

# Create the first Leanstral pod and write its local tracking state. Refuses if state exists.
runpod-create:
    #!/bin/zsh
    set -euo pipefail
    if [ -f {{ state }} ]; then
      echo "refusing to create: {{ state }} already exists"
      echo "use 'just runpod-up' to start the tracked pod"
      exit 1
    fi
    api_key=$(openssl rand -base64 32 | tr -d '\n+/=' | cut -c1-32)
    echo "creating H200 pod; Secure Cloud price is shown by 'just runpod-stock'"
    response=$({{ ctl }} pod create \
      --name "{{ pod-name }}" \
      --image "{{ image }}" \
      --gpu-id "{{ gpu }}" \
      --gpu-count 1 \
      --cloud-type SECURE \
      --min-cuda-version 13.0 \
      --ports 8000/http \
      --container-disk-in-gb 160 \
      --env "{\"VLLM_API_KEY\":\"$api_key\"}" \
      --docker-args "{{ model }} --tensor-parallel-size 1 --max-model-len 65536 --attention-backend FLASH_ATTN_MLA --tool-call-parser mistral --enable-auto-tool-choice --reasoning-parser mistral" \
      --wait-for running \
      --wait-timeout 30m)
    pod_id=$(printf '%s' "$response" | jq -r '.id')
    if [ -z "$pod_id" ] || [ "$pod_id" = "null" ]; then
      printf '%s\n' "$response"
      echo "create did not return a pod id; no state written"
      exit 1
    fi
    printf '%s' "$api_key" > {{ keyfile }}
    chmod 600 {{ keyfile }}
    state_next={{ state }}.next
    printf '%s\n' "$response" | jq '. | {id:.id, name:.name, runtimeStatus:.runtimeStatus, desiredStatus:.desiredStatus, image:.imageName, proxy_url:("https://\(.id)-8000.proxy.runpod.net"), created_at:(now | todate), started_at:(now | todate)}' > "$state_next"
    chmod 600 "$state_next"
    mv "$state_next" {{ state }}
    jq . {{ state }}

# Poll the tracked vLLM endpoint until the model appears.
runpod-wait:
    #!/bin/zsh
    set -euo pipefail
    [ -f {{ state }} ] || { echo "no tracked pod; run 'just runpod-create' once"; exit 1; }
    pod_id=$(jq -r .id {{ state }})
    proxy=$(jq -r .proxy_url {{ state }})
    for i in {1..60}; do
      pod_status=$({{ ctl }} pod get "$pod_id" | jq -r '.runtimeStatus // "unknown"')
      models=$(curl -fsS --max-time 5 -H "Authorization: Bearer $(cat {{ keyfile }})" "$proxy/v1/models" 2>/dev/null || true)
      printf 'poll %02d: pod=%s models=%s\n' "$i" "$pod_status" "${models:-not-ready}"
      if [ -n "$models" ] && printf '%s' "$models" | jq -e '.data | map(.id == "{{ model }}") | any' >/dev/null; then
        printf '%s\n' "$models" | jq .
        exit 0
      fi
      sleep 5
    done
    echo "endpoint not ready after 5 minutes" >&2
    exit 1

# Remove stale local tracking state without changing RunPod.
runpod-clean-state:
    @rm -i {{ state }} {{ keyfile }}

# Show H200 stock and the Secure Cloud price.
runpod-stock:
    {{ ctl }} gpu list | jq '.[] | select(.gpuId == "{{ gpu }}")'

# Against a pod meant to stay up, the cycle releases the GPU and the next
# start pays the model reload; runpod-smoke prints this notice before
# anything runs.
# Full smoke cycle: stop, start, harness loop, stop (scripts/leanstral-smoke.sh). It ends with the tracked pod STOPPED; to keep the pod serving, use just runpod-up then just runpod-wait.
[no-cd]
runpod-smoke *ARGS:
    #!/bin/zsh
    set -euo pipefail
    echo "WARNING: just runpod-smoke is the full stop, start, harness loop, stop cycle." >&2
    echo "WARNING: it stops the tracked pod at the end and leaves it STOPPED; the next just runpod-up pays the model reload." >&2
    echo "WARNING: the non-destructive path is just runpod-up then just runpod-wait, which leaves the pod RUNNING." >&2
    exec {{ justfile_directory() }}/scripts/leanstral-smoke.sh {{ ARGS }}
