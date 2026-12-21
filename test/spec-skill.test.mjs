import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0020: the `spec` skill. Each test names the R#.# it proves.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

const body = () => read("skills/spec/SKILL.md");

function section(text, title) {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => line.startsWith(`## ${title}`));
	assert.ok(at >= 0, `no section headed "## ${title}"`);
	const rest = lines.slice(at + 1);
	const end = rest.findIndex((line) => /^##\s/.test(line));
	return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

test("R2.1: a criterion with a numeric, date or ordinal threshold gets an example on each side and at the threshold", () => {
	const text = section(body(), "`requirements.md`");
	assert.match(text, /threshold/i);
	assert.match(text, /numeric/i);
	assert.match(text, /date/i);
	assert.match(text, /ordinal/i);
	assert.match(text, /each side|both sides|either side/i);
	assert.match(text, /at the threshold|on the threshold|at the edge/i);
	assert.match(text, /example/i);
});

test("R2.1: the skill shows examples in a table or in the criterion (a markdown table row)", () => {
	const text = section(body(), "`requirements.md`");
	assert.match(text, /^\|.*\|\s*$/m, "no table row showing examples");
});

test("R2.4: the Common mistakes table lists 'a threshold with no example at the edge'", () => {
	const text = section(body(), "Common mistakes");
	assert.match(text, /threshold with no example at the edge/i);
});

test("R7.3: an invariant a property test checks is written as an R#.# the owner approves; an agent may propose but not choose it", () => {
	const text = body();
	assert.match(text, /propert(y|ies)/i);
	assert.match(text, /invariant/i);
	assert.match(text, /owner approves|approved by the owner|owner approve/i);
	assert.match(text, /propose/i);
	assert.match(text, /(does not|doesn't|not) choose|never choose|SHALL NOT choose/i);
});
