import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0022: the `pr-review` skill. Each test names the R#.# it proves.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

const body = () => read("skills/pr-review/SKILL.md");

test("R4.5 (0022): the reviewer reads plausible_wrong", () => {
	assert.match(body(), /plausible_wrong/);
});

test("R4.5 (0022): the reviewer reports a test whose named wrong implementation would still pass it", () => {
	const text = body();
	const at = text.indexOf("plausible_wrong");
	assert.ok(at >= 0, "plausible_wrong is not named");
	const around = text.slice(Math.max(0, at - 500), at + 700).replace(/\s+/g, " ");
	assert.match(around, /wrong implementation/i);
	assert.match(around, /would still pass/i);
	assert.match(around, /report/i);
});
