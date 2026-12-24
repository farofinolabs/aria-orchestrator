// Spec 0026, R5.12: what the orchestrate skill, the README and the CHANGELOG
// say about the recorded pre-review.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

// Step 4 of the skill, on one line.
function stepFour() {
	const body = read("skills/orchestrate/SKILL.md");
	const from = body.indexOf("\n### 4.");
	const to = body.indexOf("\n### 5.", from);
	assert.ok(from >= 0 && to > from, "step 4 of the skill is not found");
	return body.slice(from, to).replace(/\s+/g, " ");
}

const sentences = () => stepFour().split(/(?<=\.) /);

test("R5.12: step 4 says record-approval refuses a lead plan without a recorded pre-review", () => {
	const found = sentences().filter((s) => /record-approval/.test(s) && /refus/i.test(s) && /\blead\b/i.test(s) && /pre-review/i.test(s));
	assert.ok(found.length > 0, "no sentence of step 4 says record-approval refuses a lead plan without a pre-review");
});

test("R5.12: step 4 says the recorded pre-review is of that exact plan", () => {
	const found = sentences().filter((s) => /pre-review/i.test(s) && /\b(that|this|the same)( exact)? plan\b|exact plan/i.test(s));
	assert.ok(found.length > 0, "no sentence of step 4 ties the pre-review to that plan");
});

test("R5.12: step 4 says the Lead records one with aria run record-review after a security review it ran itself", () => {
	const text = stepFour();
	assert.ok(text.includes("aria run record-review <run-id> --file <path>"), "step 4 does not give the command");
	assert.match(text, /ran itself/i);
});

test("R5.12: the README command table lists run record-review", () => {
	const row = read("README.md")
		.split("\n")
		.find((line) => line.startsWith("| `run record-review"));
	assert.ok(row, "no `run record-review` row in the command table");
	assert.ok(row.includes("run record-review <run-id> --file <path>"), row);
});

test("R5.12: the CHANGELOG names record-review", () => {
	assert.ok(read("CHANGELOG.md").includes("record-review"), "CHANGELOG.md does not name record-review");
});
