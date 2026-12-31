# The browser page set over the real wasm artifact: the in-browser diagnostic
# batteries (`unittests.html`) and the cluster page (`lin-kv.html`).
#
# `check` is the gate: the contract codegen/verify step first (regenerate
# the JTD validators from the schemas when the pinned generator is present,
# else verify the committed ones), then the battery modules under bun (the
# same modules the browser runs) and the JSDoc type check. `serve` is how
# the pages are opened.

.PHONY: check serve

check:
	sh scripts/codegen.sh
	bun test/run.mjs
	bunx tsc --noEmit

serve:
	python3 -m http.server 8271
