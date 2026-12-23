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

// Spec 0021: the concurrency model section.

test("R4.1 (0021): the skill requires a '## Concurrency model' section in design.md for locking, queues, retries, payment or billing, and device or service sync", () => {
	const text = body();
	assert.match(text, /## Concurrency model/);
	assert.match(text, /locking/i);
	assert.match(text, /queue/i);
	assert.match(text, /retries|retry/i);
	assert.match(text, /payment|billing/i);
	assert.match(text, /synchroni[sz]ation/i);
});

test("R4.2 (0021): the section lists actors, events whose order can vary, and invariants each cited as an R#.#", () => {
	const text = body();
	const at = text.indexOf("## Concurrency model");
	assert.ok(at >= 0, "no '## Concurrency model' mention");
	const around = text.slice(Math.max(0, at - 1500), at + 3000);
	assert.match(around, /actors?/i);
	assert.match(around, /order/i);
	assert.match(around, /invariants?/i);
	assert.match(around, /R#\.#/);
});

test("R4.3 (0021): the section names how the design was checked: a model (TLA+) or a property test over interleavings, and a model includes a deliberately broken invariant", () => {
	const text = body();
	const at = text.indexOf("## Concurrency model");
	assert.ok(at >= 0, "no '## Concurrency model' mention");
	const around = text.slice(Math.max(0, at - 1500), at + 3000);
	assert.match(around, /TLA\+/);
	assert.match(around, /checker/i);
	assert.match(around, /propert(y|ies) test/i);
	assert.match(around, /interleaving/i);
	assert.match(around, /broken on purpose|on purpose|deliberately/i);
});

// Spec 0022: unchanged behaviour is a differential task.

test("R1.15 (0022): a spec promising unchanged behaviour states it as an R#.# proven by a differential task", () => {
	const text = body();
	const at = text.search(/unchanged behaviou?r/i);
	assert.ok(at >= 0, "no mention of unchanged behaviour");
	const around = text.slice(Math.max(0, at - 500), at + 700);
	assert.match(around, /R#\.#/);
	assert.match(around, /`differential`/);
	assert.match(around, /task/i);
});

test("R1.15 (0022): an approved difference is written in tasks.md with its reason, never added by a worker", () => {
	const text = body();
	const at = text.search(/approved difference/i);
	assert.ok(at >= 0, "no 'approved difference'");
	const around = text.slice(Math.max(0, at - 400), at + 600);
	assert.match(around, /tasks\.md/);
	assert.match(around, /reason/i);
	assert.match(around, /never added by a worker/i);
});
