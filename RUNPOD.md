# RunPod Leanstral lane

This repository has one reproducible RunPod lane for Leanstral: Mistral Vibe
runs on the pod, inside this repository's Lean project (`formal/uvr-lean`),
against the pod's own vLLM server. The durable local state and tooling live under
`.runpod/`; `.tmp/` is disposable and must never hold pod identity or
credentials.

## Commands

```text
just runpod-status
just runpod-create
just runpod-up
just runpod-stop
just runpod-wait
just runpod-stock
```

`runpod-create` is deliberately separate from `runpod-up`. Run it only once to
create the pod and write local state; after that, `runpod-up` resumes the same
pod id and can never create a duplicate.

## Local `.runpod/` layout

The directory is ignored by Git and contains private data:

```text
.runpod/
  bin/runpodctl
  state/leanstral-pod-state.json
  state/leanstral-vllm-key
```

`runpodctl` is `runpodctl 3.2.0-73f2d2f`, the version used successfully for this
lane. The binary must be executable. Login is supplied by the RunPod CLI
configuration in the user's environment; do not put `RUNPOD_API_KEY` in the
repository. The vLLM bearer key is generated when the pod is created and stored
in `state/leanstral-vllm-key`.

The pod state file records the RunPod pod id, name, runtime and desired status,
image, proxy URL, and the create/start/stop timestamp. The recipes update it
atomically through a `.next` file followed by a rename. If `.next` exists after a
failed command, inspect it before retrying.

## Known-working pod bill of materials

- GPU: one Secure Cloud `NVIDIA H200` (`NVIDIA H200`).
- CUDA floor: `13.0`.
- Image: `vllm/vllm-openai:v0.32.0`.
- Container disk: 160 GB.
- Public port: `8000/http`; SSH enabled for the pod shell.
- vLLM model: `mistralai/Leanstral-1.5-119B-A6B`.
- vLLM arguments:
  `--tensor-parallel-size 1 --max-model-len 65536 --attention-backend FLASH_ATTN_MLA --tool-call-parser mistral --enable-auto-tool-choice --reasoning-parser mistral`.
- The observed Secure Cloud price is `$5.29/hour`.

## Mistral Vibe on the pod

The agent is Mistral Vibe, Mistral's own client for Leanstral, installed on the
pod and run from a shell on the pod. No client-side driver is written for the
endpoint.

1. Open a shell on the pod: `ssh <pod id>-<port>@ssh.runpod.io`, the command
   `just runpod-status` prints for the tracked pod.
2. Install Vibe: `uv tool install --python 3.14 mistral-vibe` (the pod image
   ships `uv`).
3. Write the Leanstral agent file `~/.vibe/agents/lean.toml` from the model card,
   with the provider pointing at the pod's own server:

   ```toml
   display_name = "Lean (local vLLM)"
   description = "Lean 4 mode using local vLLM"
   safety = "neutral"
   system_prompt_id = "lean"
   active_model = "leanstral"

   [[providers]]
   name = "vllm"
   api_base = "http://127.0.0.1:8000/v1"
   api_key_env_var = "VLLM_API_KEY"
   backend = "generic"
   reasoning_field_name = "reasoning_content"

   [[models]]
   name = "mistralai/Leanstral-1.5-119B-A6B"
   provider = "vllm"
   alias = "leanstral"
   thinking = "high"
   temperature = 1.0
   auto_compact_threshold = 168000

   [tools.bash]
   default_timeout = 1200
   ```

4. Put this repository's `formal/uvr-lean` and its pinned Lean toolchain on the
   pod. The repository is public, so the pod pulls the committed source itself
   rather than receiving a copy from a workstation:

   ```sh
   apt-get install -y git
   curl -sSfL https://elan.lean-lang.org/elan-init.sh -o /root/elan-init.sh
   sh /root/elan-init.sh -y --default-toolchain leanprover/lean4:v4.33.1
   curl -sSL https://codeload.github.com/UnboundedViewstampedReplication/uvr-core/tar.gz/refs/heads/main -o /root/repo.tgz
   mkdir -p /root/repo && tar -xzf /root/repo.tgz -C /root/repo --strip-components=1
   cd /root/repo/formal/uvr-lean && lake exe cache get && lake build
   ```

   `lake` clones Mathlib with `git`, so `git` is required before the build.
5. In `formal/uvr-lean` run `vibe --agent lean` and confirm that Leanstral is
   shown at the top. A run without a terminal is `vibe --agent lean -p
   "<prompt>" --auto-approve --time-limit <seconds> --output-dir <dir>`.

## Transfer notes

RunPod's SSH gateway accepts terminal sessions only: a piped `scp` or
`ssh host "cat > file"` never delivers the file, whatever its size. Move
project source by having the pod pull it (step 4) or by running commands
through `exec-pod`.

## Operational notes

RunPod reports a pod `running` before vLLM has loaded the model. Use
`just runpod-wait` after `just runpod-up`; it polls `/v1/models` with the local
bearer key and exits only after the expected model id appears.

`runpod-status` queries the tracked pod directly. RunPod's account-wide
`pod list` response can lag behind the pod's live state; use the tracked live
status and `/v1/models` readiness check as the authoritative signals.

Stopping releases the GPU and ends compute billing. The stopped pod still has
its container-disk configuration recorded, but RunPod may not be able to resume
it if that exact host becomes unavailable: `runpod-up` then fails with "not
enough free GPUs on the host machine", because the pod is bound to a host that
has been cycled or filled. The fix is to create a replacement pod under a new
name with `just runpod-create` after `just runpod-clean-state` has removed the
stale state file, and to reinstall Vibe and the project on it, since the
container disk does not follow the pod.
