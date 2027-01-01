# uvr-core: the Rust suite, and the Maelstrom node the core is checked with.
#
# Prerequisites for the Maelstrom targets: `mise install` (JDK 25 + Leiningen
# 2.11.2) and `gnuplot` on PATH for Jepsen's latency/rate plots. Without gnuplot
# the checkers still run but the overall verdict degrades to `:valid? :unknown`.
#
# For Docker-based end-to-end testing (no local JDK/Leiningen required):
#   make e2e           # build Docker image and run all Maelstrom tests

BIN        := $(CURDIR)/target/release/maelstrom-lin-kv
HOST       ?= rust
LEIN       := mise exec -- lein
SHELL      := /bin/bash

# K=5 gives f=2, so a nemesis that kills two nodes stays inside the protocol's
# fault bound. At K=3 (f=1) Jepsen's default kill targets include `:majority`
# and `:all`, which puts the cluster over budget and makes liveness impossible
# by construction — safety still holds, but no operation can succeed.
NODES      ?= 5
TIME_LIMIT ?= 180
RATE       ?= 20
INTERVAL   ?= 10
WORKLOAD   ?= lin-kv

.PHONY: help build wasm browser-check check test corpus-export test-clean test-rust maelstrom-python test-partition test-kill test-resurrect test-all test-rust solver-driver replica-self-check check-abi-parity build-abi-parity test-pivot-abi-parity test-solver-abi-parity zig-cabi serve e2e docker-build docker-run tla tla-build tla-run tla-even tla-deep tla-mutations tla-local labbook paper docs callgraph zig-test

ZIG ?= .zig/tb-0.17.9/zig/zig/zig
ZIG_CABI_LIB := .tmp/libuvr-zig.$(shell [ "$$(uname -s)" = Darwin ] && echo dylib || echo so)
ifeq ($(shell uname -s),Darwin)
ZIG_NATIVE_TARGET := $(shell uname -m | sed 's/arm64/aarch64/')-macos.14.0
else
ZIG_NATIVE_TARGET := $(shell uname -m)-linux-gnu
endif
ZIG_TEST_TARGETS := zig/uvr/overlap.zig zig/uvr/planner.zig zig/uvr/solver.zig zig/uvr/capi_overlap.zig zig/uvr/solver_cabi.zig zig/uvr/cabi.zig

# The translated kernel's lane. No bootstrap and no vendored tree: the tool
# comes from the ignored .zig/ directory a one-time tooling install puts
# there, and the lane fails plainly if it is missing.
zig-test:
	@test -x "$(ZIG)" || { echo "zig-test: no $(ZIG); install the pinned toolchain into .zig/ (no fetcher in this tree)" >&2; exit 2; }
	@set -e; \
	T=""; \
	if [ "$$(uname -s)" = "Darwin" ]; then \
	  A="$$(uname -m)"; [ "$$A" = "arm64" ] && A="aarch64"; \
	  T="-target $$A-macos.14.0"; \
	fi; \
	for t in $(ZIG_TEST_TARGETS); do $(ZIG) test -lc $$T "$$t"; done

# The Zig pivot expression exported as the same stateless C ABI used by the
# Rust library. The artifact lives under ignored .tmp/ and is never checked in.
zig-cabi:
	@test -x "$(ZIG)" || { echo "zig-cabi: no $(ZIG); install the pinned toolchain into .zig/" >&2; exit 2; }
	@mkdir -p .tmp
	$(ZIG) build-lib -dynamic -lc -target $(ZIG_NATIVE_TARGET) -Mroot=zig/uvr/cabi.zig -femit-bin=$(ZIG_CABI_LIB)

test-pivot-abi-parity:
	cargo build --features c-abi
	$(MAKE) zig-cabi
	python3 -m unittest tests.test_pivot_abi

# The Planner/Reducer wire surface: Python sends the same stateless fold
# requests to Rust and Zig and compares statuses and response bytes.
test-solver-abi-parity:
	cargo build --features c-abi
	$(MAKE) zig-cabi
	python3 -m unittest tests.test_solver_abi

build-abi-parity:
	@test -x "$(ZIG)" || { echo "build-abi-parity: no $(ZIG); install the pinned toolchain into .zig/" >&2; exit 2; }
	@mkdir -p .tmp
	$(ZIG) build-exe -lc -target $(ZIG_NATIVE_TARGET) --dep capi -Mroot=zig/uvr/driver/main.zig -Mcapi=zig/uvr/capi_overlap.zig -femit-bin=.tmp/abi_driver
	./.tmp/abi_driver > .tmp/abi-driver-zig.txt

help:
	@echo "make test            - the Rust test suite"
	@echo "make corpus-export   - regenerate the compliance corpus (commit the result)"
	@echo "make check           - fmt, clippy and the Rust test suite"
	@echo "make build           - release-build the cdylib and the Maelstrom node"
	@echo "make wasm            - build the browser wasm32 cdylib into browser/wasm/uvr.wasm"
	@echo "make browser-check   - the browser gate: codegen/verify, syntax, batteries, tsc"
	@echo "make test-clean      - lin-kv, no faults (plumbing + baseline linearizability)"
	@echo "make test-rust       - the pure-Rust Maelstrom host"
	@echo "make maelstrom-python - lin-kv through the Python line pump over the C ABI"
	@echo "make solver-driver  - build the C API library and drive the solver through it"
	@echo "make replica-self-check - build the replica seam library and exchange one round through ctypes"
	@echo "make test-partition  - lin-kv under network partitions"
	@echo "make test-kill       - lin-kv under process kill/restart"
	@echo "make test-resurrect  - lin-kv, persisted nodes under kill (in-place reincarnation)"
	@echo "make test-all        - lin-kv under partition + kill + pause"
	@echo "make serve           - browse past results at http://localhost:8080"
	@echo "make labbook         - build the proof lab book (docs/labbook/index.html)"
	@echo "make paper           - generate both paper editions and their reading copies, and report the gates"
	@echo "make docs            - regenerate the site, all six paper artefacts and the committed lab book, and report the gates"
	@echo "make callgraph       - regenerate .tmp/callgraph.json and .tmp/callgraph.dot (requires cargo-callgraph)"
	@echo "make e2e             - Docker: build image and run all Maelstrom tests"
	@echo "make zig-test        - the translated kernel's Zig test suite"
	@echo "make test-pivot-abi-parity - Python compares Rust and Zig pivot C ABIs"
	@echo "make tla             - Docker: model-check the TLA+ safety models"
	@echo "make tla-even        - Docker: exhaustively check the even-split transition"
	@echo "make tla-deep        - Docker: fixed-seed crash/overlap simulations"
	@echo "make tla-mutations   - Docker: require every defect regression to fail"
	@echo "make tla-local       - model-check with TLA2TOOLS_JAR and local Java"
	@echo "make docker-build    - build the Docker image"
	@echo "make docker-run      - run tests in the built Docker image"
	@echo
	@echo "Vars: NODES=$(NODES) TIME_LIMIT=$(TIME_LIMIT) RATE=$(RATE) INTERVAL=$(INTERVAL)"

# One-time developer setup: point git at the committed hooks, so the pre-push
# gate runs the full verification before anything reaches the remote.
hooks:
	git config core.hooksPath .githooks

build:
	cargo build --release --all-targets --features maelstrom

# The browser/WASM artifact: the cdylib for `wasm32-unknown-unknown` with the
# `wasm` seam, copied to `browser/wasm/uvr.wasm` — generated output the pages
# fetch and the browser batteries load (`browser/README.md`). Never committed.
wasm:
	cargo build --release --lib --target wasm32-unknown-unknown --no-default-features --features wasm
	mkdir -p browser/wasm
	cp target/wasm32-unknown-unknown/release/uvr.wasm browser/wasm/uvr.wasm

# The tape-to-timeline transformer's browser artifact (design v2, 0.2):
# the standalone crate's cdylib for wasm32, copied beside the core's —
# generated output the pages and the browser batteries fetch, never
# committed (browser/wasm/ is gitignored). Mirrors the `wasm:` recipe
# exactly; the crate carries its own manifest, so --manifest-path names
# it (`-p` would need a workspace this tree does not have).
wasm-timeline:
	cargo build --release --lib --target wasm32-unknown-unknown --manifest-path uvr-timeline/Cargo.toml
	mkdir -p browser/wasm
	cp uvr-timeline/target/wasm32-unknown-unknown/release/uvr_timeline.wasm browser/wasm/uvr-timeline.wasm

# The browser gate: delegates to the browser tree's lane — the contract
# codegen/verify, the syntax pass, the batteries under bun and the JSDoc
# type check in one target (`browser/Makefile`). The same gate the release
# runs over the page set, callable from the root.
browser-check:
	$(MAKE) -C browser check

test:
	# The Maelstrom adapter binary is feature-gated; the lane must build it.
	# The log copy is the evidence: the verdict line is parsed from the
	# failed/passed fields of every `test result:` summary, so a single
	# ignored-or-filtered count can never read as a failure, and any real
	# failure ends the lane with the failing binaries named. A compile
	# failure emits no `test result:` line at all, so the verdict also
	# reads cargo's own exit status and names every `error` line the log
	# holds: a lane that cannot fail on a broken build is not a lane.
	# No ambiguous greps: the lane is green or it is not, and the log
	# names why. The log is redirected rather than piped through tee so
	# the exit status is cargo's, not tee's: the output still reaches
	# the terminal through the cat, and the evidence file is the same.
	@set +e; \
	cargo test --features maelstrom > .tmp/clobber-test-suite.txt 2>&1; cargo_status=$$?; \
	cat .tmp/clobber-test-suite.txt; \
	sed 's/\x1b\[[0-9;]*m//g' .tmp/clobber-test-suite.txt > .tmp/clobber-test-plain.txt; \
	failures=$$(awk '/^test result:/ { for (i=1;i<=NF;i++) if ($$i == "failed;") { if ($$(i-1)+0 > max) max = $$(i-1)+0 } } /^failures:/ { for (i=1;i<=NF;i++) if ($$(i-1) == "failures:") n = $$i+0 } END { print max+n+0 }' .tmp/clobber-test-plain.txt); \
	failed_bins=$$(grep -c '^test result: FAILED' .tmp/clobber-test-plain.txt || true); \
	compile_errors=$$(grep -c '^error' .tmp/clobber-test-plain.txt || true); \
	if [ "$$failures" -ne 0 ] || [ "$$failed_bins" -ne 0 ] || [ "$$compile_errors" -ne 0 ] || [ "$$cargo_status" -ne 0 ]; then \
		printf '\nSEV1: %s test failure(s) in %s binary/binaries, %s compile error line(s), cargo exit %s. Verdict: RED.\n' "$$failures" "$$failed_bins" "$$compile_errors" "$$cargo_status" >&2; \
		grep '^test result: FAILED' .tmp/clobber-test-plain.txt >&2 || true; \
		grep '^error' .tmp/clobber-test-plain.txt >&2 || true; \
		exit 1; \
	fi; \
	printf '\nVerdict: GREEN. Every `test result:` line ok, zero failed, zero compile errors, cargo exit 0, log at .tmp/clobber-test-suite.txt\n'

# The exporter for the generated compliance corpus, a committed file that
# is generated: a reference change that moves a byte of it requires a
# regeneration here and a commit of the result, or the sync gate fails
# (see tests/compliance/mod.rs). This target wraps the exporter exactly
# as it is invoked, so there is one spelling.
corpus-export:
	cargo test --features serde --test compliance -- --ignored export_corpus

lean:
	cd formal/uvr-lean && lake build && lake env lean UVR/Core/Audit.lean

check:
	cargo fmt -- --check
	cargo clippy --all-targets --features wasm -- -D warnings
	# The Maelstrom adapter binary is feature-gated; the lane must build it.
	cargo test --features maelstrom
	# The browser/WASM seam and its C ABI contract tests.
	cargo test --features wasm
	# The tape-to-timeline crate's own lane and its wasm build check
	# (the 1664 amendment): standalone manifest, warnings denied by the
	# pre-push environment, walls reported for the record.
	@echo "== uvr-timeline: crate tests =="
	@start=$$(date +%s); cargo test --manifest-path uvr-timeline/Cargo.toml; end=$$(date +%s); echo "uvr-timeline tests: $$((end-start))s"
	@echo "== uvr-timeline: wasm build check =="
	@start=$$(date +%s); $(MAKE) wasm-timeline; end=$$(date +%s); echo "wasm-timeline build: $$((end-start))s"

# The lanes run the node's volatile default: no state dir, no file I/O.
# Persistence is opt-in — `MAELSTROM_UVR_STATE_DIR`, set per invocation.
# The test JVM's heap is stated in maelstrom/project.clj (:jvm-opts),
# which is where `lein run` reads it.
define run_maelstrom
	cd maelstrom && $(LEIN) run test \
		-w $(WORKLOAD) --bin $(BIN) \
		--node-count $(NODES) --time-limit $(TIME_LIMIT) \
		--rate $(RATE) --concurrency 2n $(1)
endef

test-clean: build
	$(call run_maelstrom,)

test-rust:
	$(MAKE) test-clean HOST=rust

# The Python driver lane: test-clean's lin-kv scenario with the Python line
# pump (scripts/maelstrom_driver.py) as the node. Maelstrom's `--bin` takes
# one executable path, so the checked-in launcher scripts/maelstrom_node
# execs the driver with the library; the library is built with the `c-abi`
# and `maelstrom` features first, and the lane is the persisted mode: the
# state dir is its own under `.tmp/`, emptied first so every run starts from
# first life, while the volatile lanes above are untouched. The variables
# ride the lane's invocation; the JVM passes them to every node process.
PYTHON_STATE ?= $(CURDIR)/.tmp/state-python

maelstrom-python:
	cargo build --features c-abi,maelstrom
	rm -rf $(PYTHON_STATE)
	mkdir -p $(PYTHON_STATE)
	cd maelstrom && UVR_C_ABI=1 MAELSTROM_UVR_STATE_DIR=$(PYTHON_STATE) $(LEIN) run test \
		-w $(WORKLOAD) --bin $(CURDIR)/scripts/maelstrom_node \
		--node-count $(NODES) --time-limit $(TIME_LIMIT) \
		--rate $(RATE) --concurrency 2n

# The solver's C API (`docs/solver-c-abi.md`): the library with the `c-abi`
# feature, then the Python driver over it.
solver-driver:
	cargo build --features c-abi
	python3 scripts/solver_driver.py

# The runtime-overlap kernel's C API (`docs/runtime-overlap-c-abi.md`): the
# library with the `c-abi` feature, then the Python driver over it.
overlap-driver:
	cargo build --features c-abi
	python3 scripts/overlap_driver.py

planner-tests:
	cargo build --features c-abi
	python3 -m unittest tests.test_planner_ffi

# The replica's C ownership seam (`include/uvr.h`): the library with the
# `c-abi` and `maelstrom` features (the observation ABI is the `serde`
# feature's, which `maelstrom` implies), then the ctypes self-check over it.
replica-self-check:
	cargo build --features c-abi,maelstrom
	python3 scripts/uvr_replica_ffi.py --self-check

# Cross-implementation ABI parity: the Rust shim and the Zig ABI answer the
# same nine-step choreography byte for byte. The golden half lives in
# tests/compliance/zig-abi-golden.txt and the Rust test regenerates the same
# lines; the diff is the gate.
check-abi-parity: build-abi-parity
	cargo build --features c-abi
	cargo test --features c-abi --test overlap_cross_abi_differential
	diff .tmp/abi-driver-zig.txt tests/compliance/zig-abi-golden.txt
	$(MAKE) zig-cabi
	python3 -m unittest tests.test_pivot_abi tests.test_solver_abi

test-partition: build
	$(call run_maelstrom,--nemesis partition --nemesis-interval $(INTERVAL))

test-kill: build
	$(call run_maelstrom,--nemesis kill --nemesis-interval $(INTERVAL))

# The resurrection lane: the kill nemesis against PERSISTED nodes —
# every kill leaves the boot write (no stopped quorum), so the reopen
# bumps the identity (T3) and the core's reincarnation machinery walks
# the bumped node back in: the announcement, the forced sequence, the
# era folds. The state dir is this lane's own, cleaned first so every
# run starts from first life and passed explicitly; the volatile lanes
# above are untouched.
RESURRECT_STATE ?= $(CURDIR)/.tmp/state-resurrect

test-resurrect: build
	rm -rf $(RESURRECT_STATE)
	mkdir -p $(RESURRECT_STATE)
	cd maelstrom && MAELSTROM_UVR_STATE_DIR=$(RESURRECT_STATE) $(LEIN) run test \
		-w $(WORKLOAD) --bin $(BIN) \
		--node-count $(NODES) --time-limit $(TIME_LIMIT) \
		--rate $(RATE) --concurrency 2n --nemesis kill --nemesis-interval $(INTERVAL)

# The combined lane is written out rather than run through run_maelstrom's
# `call`: call splits its arguments on commas, so a comma-separated nemesis
# list inside a call argument is torn into pieces and only the first piece
# reaches the command line, silently degrading the lane to partition-only.
test-all: build
	cd maelstrom && $(LEIN) run test \
		-w $(WORKLOAD) --bin $(BIN) \
		--node-count $(NODES) --time-limit $(TIME_LIMIT) \
		--rate $(RATE) --concurrency 2n \
		--nemesis partition,kill,pause --nemesis-interval $(INTERVAL)

serve:
	cd maelstrom && $(LEIN) run serve

labbook:
	python3 scripts/build_labbook.py

# The paper. One entry point: generate both editions and their reading
# copies into the published directory, run the gates over the sources, and
# end with the ISSUES section the gates reported. Nothing is committed here:
# the artefacts are made for review, and the commit is the author's decision.
OUTDIR ?= docs/site

paper:
	@set +e; \
	OUTDIR="$(OUTDIR)" paper/build.sh; build_status=$$?; \
	printf '\nISSUES\n'; \
	paper/gates.sh; gate_status=$$?; \
	if [ $$build_status -ne 0 ]; then \
		printf '\npaper: generation failed, so there is no artefact to review.\n' >&2; \
		exit $$build_status; \
	fi; \
	if [ $$gate_status -ne 0 ]; then \
		printf '\npaper: the enforced gate failed; the artefacts were generated anyway.\n' >&2; \
		exit $$gate_status; \
	fi

# The one documentation command: everything the documentation is, regenerated
# from the sources in dependency order. docs/docs cleans and rebuilds docs/src
# from the pages the tree carries and zensical renders it into docs/site; the
# paper's six artefacts follow into the same directory, so the site build
# cannot wipe them; and the lab book — the one COMMITTED artefact the target
# writes — is rebuilt from the Lean sources. The enforced gates close the
# target, so no generation path can skip them. `make paper` and `make labbook`
# remain the build-for-review entry points for their own artefacts.
docs:
	@set +e; \
	uv run --script docs/docs; site_status=$$?; \
	python3 scripts/build_labbook.py; labbook_status=$$?; \
	paper/gates.sh; gate_status=$$?; \
	printf '\nISSUES\n'; \
	status=0; \
	if [ $$site_status -ne 0 ]; then \
		printf 'docs: the site or paper generation failed.\n' >&2; \
		status=$$site_status; \
	fi; \
	if [ $$labbook_status -ne 0 ]; then \
		printf 'docs: the lab book regeneration failed.\n' >&2; \
		status=$$labbook_status; \
	fi; \
	if [ $$gate_status -ne 0 ]; then \
		printf 'docs: the enforced gate failed; the artefacts were generated anyway.\n' >&2; \
		status=$$gate_status; \
	fi; \
	exit $$status

# The call graph: cargo-callgraph builds the workspace under its rustc
# wrapper and writes the JSON and DOT forms into .tmp/ (gitignored scratch,
# kept alive by the tracked .tmp/keep), so repeated runs clobber the previous
# graph and nothing lands in the committed tree.
callgraph:
	@command -v cargo-callgraph >/dev/null 2>&1 || { \
		printf 'cargo-callgraph is required to build the call graph and is not on PATH.\n' >&2; \
		exit 127; \
	}
	cargo callgraph --json .tmp/callgraph.json --dot .tmp/callgraph.dot

# Docker targets - no local JDK/Leiningen required
# Works with Colima (no BuildKit, no volume mounts).
# The image architecture matches the Docker daemon's native architecture.
DOCKER_IMAGE ?= uvr-core-maelstrom
DOCKER_FILE   ?= Dockerfile.maelstrom

docker-build:
	docker build -f $(DOCKER_FILE) -t $(DOCKER_IMAGE) .

docker-run:
	docker run --rm \
		-e NODES=$(NODES) \
		-e TIME_LIMIT=$(TIME_LIMIT) \
		-e RATE=$(RATE) \
		-e INTERVAL=$(INTERVAL) \
		$(DOCKER_IMAGE) test-all

# End-to-end: build Docker image and run all Maelstrom tests
e2e: docker-build docker-run

# TLA+ command-line model checking. The image contains the models, so the run
# path works with Colima/classic Docker and deliberately uses no volume mount.
TLA_IMAGE     ?= uvr-core-tla
TLA_FILE      ?= Dockerfile.tla
TLA_PLATFORM  ?= linux/arm64
TLA_ARCH      ?= arm64
TLA_WORKERS   ?= 2
TLA2TOOLS_JAR ?=

tla-build:
	docker build --platform $(TLA_PLATFORM) --build-arg TLA_DEB_ARCH=$(TLA_ARCH) -f $(TLA_FILE) -t $(TLA_IMAGE) .
	test "$$(docker image inspect $(TLA_IMAGE) --format '{{.Architecture}}')" = "$(TLA_ARCH)"

# Shell prelude for the TLA+ Docker lanes: expect_failure <cfg> <needle>
# [extra tlc args...] requires the run to fail AND the output to contain
# the exact needle (grep -F), so a typo'd configuration or a differently
# failing obligation cannot masquerade as the expected defect.
define TLA_EXPECT_FAILURE_DOCKER
expect_failure() { \
	cfg="$$1"; needle="$$2"; shift 2; output="$$(mktemp -t uvr-tla.XXXXXX)"; \
	if docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) "$$@" -config "$$cfg" VrrCoreEras.tla >"$$output" 2>&1; then \
		cat "$$output"; rm -f "$$output"; echo "expected $$cfg to fail"; exit 1; \
	fi; \
	if ! grep -F "$$needle" "$$output"; then cat "$$output"; rm -f "$$output"; exit 1; fi; \
	rm -f "$$output"; \
}
endef

tla-run:
	test "$$(docker image inspect $(TLA_IMAGE) --format '{{.Architecture}}')" = "$(TLA_ARCH)"
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -config VrrCore.cfg VrrCore.tla
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -config VrrCoreEras.cfg VrrCoreEras.tla
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -config VrrCoreErasEven.cfg VrrCoreEras.tla
	@$(TLA_EXPECT_FAILURE_DOCKER); \
	expect_failure VrrCoreErasWitnessNonStop.cfg "Invariant WNonStop is violated"; \
	expect_failure VrrCoreErasWitnessOverlap.cfg "Invariant WOverlapStreams is violated"; \
	expect_failure VrrCoreErasEvenOverlap.cfg "Invariant WOverlapStreams is violated"

tla: tla-build tla-run

tla-even: tla-build
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -config VrrCoreErasEven.cfg VrrCoreEras.tla
	@$(TLA_EXPECT_FAILURE_DOCKER); \
	expect_failure VrrCoreErasEvenOverlap.cfg "Invariant WOverlapStreams is violated"

tla-deep: tla-build
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -simulate num=10000 -depth 40 -seed 1 -config VrrCoreErasEvenDeep.cfg VrrCoreEras.tla
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -simulate num=10000 -depth 40 -seed 1 -config VrrCoreErasCrash.cfg VrrCoreEras.tla
	docker run --rm --platform $(TLA_PLATFORM) $(TLA_IMAGE) -workers $(TLA_WORKERS) -simulate num=100000 -depth 60 -seed 1 -config VrrCoreErasDeep.cfg VrrCoreEras.tla

tla-mutations: tla-build
	@$(TLA_EXPECT_FAILURE_DOCKER); \
	expect_failure VrrCoreErasM1.cfg "Invariant FrontiersOrdered is violated"; \
	expect_failure VrrCoreErasM2.cfg "Invariant CommittedLogsAgree is violated"; \
	expect_failure VrrCoreErasM4.cfg "Invariant CommittedLogsAgree is violated"; \
	expect_failure VrrCoreErasM5.cfg "Invariant CommittedLogsAgree is violated"; \
	expect_failure VrrCoreErasM7.cfg "gate: r1-era1"; \
	expect_failure VrrCoreErasM8.cfg "gate: fr-cross-fence0-recovery1"

tla-local:
	test -n "$(TLA2TOOLS_JAR)"
	cd formal/uvr-tla && java -XX:+UseParallelGC -jar "$(TLA2TOOLS_JAR)" -workers $(TLA_WORKERS) -config VrrCore.cfg VrrCore.tla
	cd formal/uvr-tla && java -XX:+UseParallelGC -jar "$(TLA2TOOLS_JAR)" -workers $(TLA_WORKERS) -config VrrCoreEras.cfg VrrCoreEras.tla
	cd formal/uvr-tla && java -XX:+UseParallelGC -jar "$(TLA2TOOLS_JAR)" -workers $(TLA_WORKERS) -config VrrCoreErasEven.cfg VrrCoreEras.tla
	@cd formal/uvr-tla && \
	expect_failure() { \
		cfg="$$1"; needle="$$2"; output="$$(mktemp -t uvr-tla-local.XXXXXX)"; \
		if java -XX:+UseParallelGC -jar "$(TLA2TOOLS_JAR)" -workers $(TLA_WORKERS) -config "$$cfg" VrrCoreEras.tla >"$$output" 2>&1; then \
			cat "$$output"; rm -f "$$output"; echo "expected $$cfg to fail"; exit 1; \
		fi; \
		if ! grep -F "$$needle" "$$output"; then cat "$$output"; rm -f "$$output"; exit 1; fi; \
		rm -f "$$output"; \
	}; \
	expect_failure VrrCoreErasWitnessNonStop.cfg "Invariant WNonStop is violated"; \
	expect_failure VrrCoreErasWitnessOverlap.cfg "Invariant WOverlapStreams is violated"; \
	expect_failure VrrCoreErasEvenOverlap.cfg "Invariant WOverlapStreams is violated"
