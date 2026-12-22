import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0020: the `orchestrate` skill. Each test names the R#.# it proves.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

const text = () => read("skills/orchestrate/SKILL.md");

// The bullets after "Escalate at once", up to the first blank line that follows them.
function escalationList(body) {
	const at = body.search(/Escalate at once/);
	assert.ok(at >= 0, "no 'Escalate at once' list");
	const rest = body.slice(at);
	const first = rest.indexOf("\n- ");
	assert.ok(first >= 0, "the escalation list has no bullets");
	const end = rest.indexOf("\n\n", first);
	return end < 0 ? rest : rest.slice(0, end);
}

test("R6.6: the orchestrate skill lists protected_test among the reasons to escalate at once", () => {
	assert.match(escalationList(text()), /protected_test/);
});

test("R6.6: the protected_test escalation says there is no automatic retry", () => {
	const body = text();
	const at = body.indexOf("protected_test");
	assert.ok(at >= 0, "protected_test is not named");
	assert.match(body.slice(at, at + 400), /retry/i);
});

test("R6.7: the plan shown for approval lists modifies_protected paths under their own heading", () => {
	const body = text();
	assert.match(body, /modifies_protected/);
	assert.match(body, /^\s*(#{1,6}\s+|\*\*|-\s+\*\*)[^\n]*modifies_protected|^\s*(#{1,6}\s+|\*\*)[^\n]*Protected/im, "modifies_protected has no heading of its own");
	assert.ok(body.indexOf("modifies_protected") < body.indexOf("approval_question"), "modifies_protected is not named in the plan section before the question");
});

test("R6.11: the Lead names protected_added in the pull request description", () => {
	const body = text();
	const at = body.indexOf("protected_added");
	assert.ok(at >= 0, "protected_added is not named");
	const around = body.slice(Math.max(0, at - 400), at + 400);
	assert.match(around, /pull request/i);
	assert.match(around, /description/i);
});

// Spec 0021: expect_red in Prove-It tasks, and close checks in spec verify.

test("R1.8 (0021): the orchestrate skill says a Prove-It task declares its red check in expect_red and failed_before_implementation is optional for it", () => {
	const body = text();
	assert.match(body, /expect_red/);
	const at = body.indexOf("expect_red");
	const around = body.slice(Math.max(0, at - 800), at + 800);
	assert.match(around, /Prove-It|red check|red run/i);
	assert.match(body, /failed_before_implementation[^\n]*optional|optional[^\n]*failed_before_implementation/i);
});

test("R3.9 (0021): the spec verify step says the closing commands belong in run.closeChecks and aria run close runs them", () => {
	const body = text();
	const at = body.search(/^###\s+11\.\s+Spec verify/m);
	assert.ok(at >= 0, "no spec verify step");
	const rest = body.slice(at + 5);
	const end = rest.search(/^###?\s/m);
	const step = end < 0 ? rest : rest.slice(0, end);
	assert.match(step, /run\.closeChecks/);
	assert.match(step, /aria run close/);
	assert.match(step, /closing commands?|close checks?/i);
});
