# The browser page set over the real wasm artifact: the in-browser diagnostic
# batteries (`unittests.html`) and the cluster page (`lin-kv.html`).
#
# `check` is the gate, complete per the gate law (ticket 1614, comment
# 2710): first the contract codegen/verify step (regenerate the JTD
# validators from the schemas when the pinned generator is present, else
# verify the committed ones), then a syntax pass over every module
# (scripts/syntax.mjs scans the module sources; nothing executes and no
# transpiled output is produced), then the battery modules under bun (the
# same modules the browser runs) and the JSDoc type check. Every step
# fails the gate on error. `serve` is how the pages are opened.

.PHONY: check serve

check:
	sh scripts/codegen.sh
	bun scripts/syntax.mjs
	bun test/run.mjs
	bunx tsc --noEmit

serve:
	python3 -m http.server 8271
