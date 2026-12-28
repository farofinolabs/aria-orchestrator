// Counts the specs delivered with ARIA in other repositories (spec 0030):
//
//   node site/scripts/count-delivered.mjs [--write] <clone> [<clone>…]
//
// Reads each local clone's default branch as last fetched; run `git fetch`
// there first. Prints every spec counted, so the owner can check them.
// --write replaces site/content/delivered.json, which holds only repository
// names and totals: a private repository's spec names stay out of it. Pass
// every repository each time.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deliveredInClone } from "../src/delivered.mjs";

const OUTPUT = fileURLToPath(new URL("../content/delivered.json", import.meta.url));
const OWN = "aria-orchestrator";

const args = process.argv.slice(2);
const paths = args.filter((arg) => arg !== "--write");
if (!paths.length || paths.some((path) => path.startsWith("-"))) {
	console.error("Usage: node site/scripts/count-delivered.mjs [--write] <clone> [<clone>…]");
	process.exit(1);
}

const repos = new Map();
for (const path of paths) {
	const result = deliveredInClone(path);
	if (result.name === OWN) {
		console.log(`${result.name}: skipped, the site build counts it`);
	} else if (result.reason) {
		console.log(`${result.name}: not counted, ${result.reason}`);
	} else if (!repos.has(result.name)) {
		repos.set(result.name, result.specs.length);
		console.log(`${result.name}: ${result.specs.length} delivered with runs since ${result.since}`);
		for (const spec of result.specs) console.log(`  ${spec}`);
	}
}

if (args.includes("--write")) {
	if (!repos.size) {
		console.error("Nothing counted; delivered.json is unchanged.");
		process.exit(1);
	}
	const data = {
		asOf: new Date().toISOString().slice(0, 10),
		repos: [...repos].map(([name, delivered]) => ({ name, delivered })).sort((a, b) => a.name.localeCompare(b.name)),
	};
	writeFileSync(OUTPUT, `${JSON.stringify(data, null, 2)}\n`);
	console.log(`Wrote ${OUTPUT}`);
}
