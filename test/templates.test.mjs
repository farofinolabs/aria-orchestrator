// The spec templates the plugin ships: a spec started from them, with the
// placeholders filled in, passes `aria validate spec` and `validate graph`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { aria } from "./helpers/run-cli.mjs";
import { workspace, writeFile } from "./helpers/workspace.mjs";

const TEMPLATES = join(import.meta.dirname, "..", "templates", "spec");
const NAME = "0002-template-check";

function fill(source) {
	return source.replaceAll("NNNN", "0002").replaceAll("<title>", "Template check");
}

test("a spec started from the templates validates, with its graph", (t) => {
	const root = workspace(t);
	for (const file of ["requirements.md", "design.md", "tasks.md"]) {
		writeFile(root, `specs/${NAME}/${file}`, fill(readFileSync(join(TEMPLATES, file), "utf8")));
	}
	const spec = aria(["validate", "spec", NAME, "--json"], { cwd: root });
	assert.equal(spec.code, 0, spec.stdout + spec.stderr);
	const graph = aria(["validate", "graph", NAME, "--json"], { cwd: root });
	assert.equal(graph.code, 0, graph.stdout + graph.stderr);
	const create = aria(["run", "create", NAME, "--json"], { cwd: root });
	assert.equal(create.code, 0, create.stdout + create.stderr);
});

test("every template states its spec id and status in the header", () => {
	for (const file of ["requirements.md", "design.md", "tasks.md"]) {
		const head = readFileSync(join(TEMPLATES, file), "utf8").split("\n").slice(0, 12).join("\n");
		assert.match(head, /\*\*Spec ID:\*\* NNNN/, file);
		assert.match(head, /\*\*Status:\*\* Draft/, file);
	}
});

test("R6.9 (0020): the starter aria.config.json template carries the tests section", () => {
	const config = JSON.parse(readFileSync(join(TEMPLATES, "..", "aria.config.json"), "utf8"));
	assert.deepEqual(config.tests, { journeys: "e2e/JOURNEYS.md", protected: ["e2e/**"] });
});

test("R2.2 (0020): the requirements template shows a threshold criterion with examples on both sides and at the edge, inside a comment", () => {
	const source = readFileSync(join(TEMPLATES, "requirements.md"), "utf8");
	const comments = [...source.matchAll(/<!--([\s\S]*?)-->/g)].map((match) => match[1]);
	const example = comments.find((comment) => /^\s*\|\s*-{3,}/m.test(comment) && /threshold|boundary/i.test(comment));
	assert.ok(example, "a comment with a boundary table and the word threshold or boundary");
	const rows = example.split("\n").filter((line) => /^\s*\|/.test(line) && !/^\s*\|[\s|:-]+$/.test(line));
	// A header row plus one input/output example below, at and above the threshold.
	assert.ok(rows.length >= 4, `header and at least three example rows; found ${rows.length}`);
	assert.match(example, /R\d+\.\d+/, "the example criterion is written as an R#.#");
});

test("R2.2 (0020): the example in the template is not parsed as a requirement", (t) => {
	const root = workspace(t);
	writeFile(root, `specs/${NAME}/requirements.md`, fill(readFileSync(join(TEMPLATES, "requirements.md"), "utf8")));
	for (const file of ["design.md", "tasks.md"]) {
		writeFile(root, `specs/${NAME}/${file}`, fill(readFileSync(join(TEMPLATES, file), "utf8")));
	}
	const spec = aria(["validate", "spec", NAME, "--json"], { cwd: root });
	assert.equal(spec.code, 0, spec.stdout + spec.stderr);
});
