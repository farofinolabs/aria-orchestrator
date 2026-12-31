// Differential of spec 0027, R11.1: the lines of plain-output-sample.mjs, with
// case names a differential accepts ([A-Za-z0-9._:/-], spec 0022). The result,
// all after the first tab, is passed on byte for byte (latin1 maps each byte to
// one character and back). Every line is checked before any is printed.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function cases() {
	const sample = fileURLToPath(new URL("./plain-output-sample.mjs", import.meta.url));
	const run = spawnSync(process.execPath, [sample], { encoding: "latin1", maxBuffer: 256 * 1024 * 1024 });
	if (run.error) throw new Error(`the sample did not run: ${run.error.message}`);
	if (run.signal) throw new Error(`the sample was killed by ${run.signal}\n${run.stderr}`);
	if (run.status !== 0) throw new Error(`the sample exited ${run.status}, expected 0\n${run.stderr}`);
	const names = new Set();
	const lines = run.stdout.split("\n").filter(Boolean).map((line, index) => {
		const tab = line.indexOf("\t");
		if (tab < 0) throw new Error(`line ${index + 1} has no tab: ${line.slice(0, 200)}`);
		const name = line.slice(0, tab).replace(/[^A-Za-z0-9._:/-]+/g, "-");
		if (!name) throw new Error(`line ${index + 1} has an empty case name`);
		if (name.length > 200) throw new Error(`line ${index + 1}: case name of ${name.length} characters, at most 200`);
		if (names.has(name)) throw new Error(`line ${index + 1} repeats the case name ${name}`);
		names.add(name);
		return `${name}${line.slice(tab)}\n`;
	});
	if (lines.length === 0) throw new Error("the sample printed no line");
	return lines.join("");
}

try {
	process.stdout.write(cases(), "latin1");
} catch (error) {
	process.stderr.write(`plain-output-cases: ${error.message}\n`);
	process.exitCode = 1;
}
