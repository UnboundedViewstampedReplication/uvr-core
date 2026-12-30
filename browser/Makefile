# The browser page set over the real wasm artifact: the in-browser diagnostic
# batteries (`unittests.html`) and the cluster page (`lin-kv.html`).
#
# `check` is the gate: the battery modules under bun (the same modules the
# browser runs) and the JSDoc type check. `serve` is how the pages are opened.

.PHONY: check serve

check:
	bun test/run.mjs
	bunx tsc --noEmit

serve:
	python3 -m http.server 8271
