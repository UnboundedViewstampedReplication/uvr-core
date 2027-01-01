/**
 * The fixture cutter's command-line entry: prints the fixture JSON on
 * stdout (logs go to stderr), so the one command that produces the
 * committed tape is a plain redirect:
 *
 *     bun browser/test/uvrscope-cut.mjs \
 *       > browser/web/uvrscope/fixtures/tape-fixture-uvr-default.json
 */
import { cutFixtureJson } from "./uvrscope-fixtures.mjs";

console.log(await cutFixtureJson());
