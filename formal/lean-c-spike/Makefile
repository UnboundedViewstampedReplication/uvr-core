# The side module's verbs. The repository's default build never depends on
# this module; a bare `make` here prints the plan and builds nothing.

.PHONY: plan hello stub clean
.DEFAULT_GOAL := plan

plan:
	@printf '%s\n' \
		'experiment A (codegen): lake build checks the fib proof and compiles' \
		'  Hello.lean through the C backend; generated C at .lake/build/ir/Hello.c,' \
		'  linked binary .lake/build/bin/hello' \
		'experiment B (boundary): boundary/spike_boundary.h is the proposed C ABI;' \
		'  the runtime half is deliberately withheld' \
		'stop boundary: no production integration, no full API, no performance' \
		'  work, no dependency or toolchain upgrades' \
		'verbs: make hello | make stub | make clean'

hello:
	lake build
	.lake/build/bin/hello

stub:
	mkdir -p .tmp
	env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH cc -std=c11 -Wall -Wextra -Werror \
		-Iboundary -c boundary/spike_boundary.c -o .tmp/spike_boundary_stub.o

clean:
	rm -rf .lake
