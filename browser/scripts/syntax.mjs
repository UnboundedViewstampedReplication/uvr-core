/**
 * The gate's syntax pass (ticket 1614, comment 2710's order: the contract
 * codegen/verify, then the syntax pass, then the batteries, then the type
 * check): every module source under the browser tree is scanned with bun's
 * transpiler — nothing executes and no transpiled output is produced; a
 * module that does not parse refuses the gate by name, before the
 * batteries run. The walk covers the tsconfig's own include set: the
 * page's `web/**`, the batteries `test/**` and the generated `generated/**`
 * validators.
 */

const transpiler = new Bun.Transpiler({ loader: "js" });
const { readdirSync, statSync, readFileSync } = await import("fs");

/** The walk roots, the tsconfig's module set. */
const ROOTS = ["web", "web/components", "test", "generated"];

let count = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = `${dir}/${name}`;
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!name.endsWith(".mjs")) {
      continue;
    }
    try {
      transpiler.transformSync(readFileSync(path, "utf8"));
    } catch (error) {
      console.error(
        `syntax: REFUSED ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exit(1);
    }
    count += 1;
  }
};

for (const dir of ROOTS) {
  walk(dir);
}
console.log(`syntax: ${count} modules parse`);
