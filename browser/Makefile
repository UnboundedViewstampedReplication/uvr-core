# The browser page set over the real wasm artifacts: the in-browser diagnostic
# batteries (`unittests.html`) and the tape-to-timeline demonstration
# (`uvrscope.html`).
#
# `check` installs the pinned TypeScript development tool, then runs the
# contract codegen/verify step (regenerate the JTD validators from the schemas
# when the pinned generator is present, else verify the committed ones), a
# syntax pass over every module, the battery modules under bun and the JSDoc
# type check. Every step fails the gate on error. `serve` opens the pages.

.PHONY: check serve

check:
	bun install --no-save
	sh scripts/codegen.sh
	bun scripts/syntax.mjs
	bun test/run.mjs
	bunx tsc --noEmit

serve:
	python3 -m http.server 8271
