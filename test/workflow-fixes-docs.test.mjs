// Spec 0029: what the `controller` agent and the `orchestrate` skill say. Each
// test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
const skill = () => read("skills/orchestrate/SKILL.md");

// Paragraphs and list items, each on one line.
const blocks = (text) =>
	text
		.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/)
		.map((block) => block.replace(/\s+/g, " ").trim())
		.filter(Boolean);

// A literal copy of the frontmatter before this spec (R3.8).
const CONTROLLER_FRONTMATTER = `---
name: controller
description: Runs exactly the aria command (or commands) the aria-plan, aria-execute and aria-review workflows give it and returns the JSON fields asked for. Never edits code; the only file it writes is the handoff file it is told to write under .aria/handoffs/. Use only as a workflow control step, never as a task owner.
model: haiku
effort: low
tools: Bash, Write
---
`;

test("R3.8: the controller's frontmatter stays as it is", () => {
	const text = read("agents/controller.md");
	assert.equal(text.slice(0, CONTROLLER_FRONTMATTER.length), CONTROLLER_FRONTMATTER);
});

test("R3.8: the controller's instructions say to return the stdout complete and unchanged", () => {
	const body = read("agents/controller.md").slice(CONTROLLER_FRONTMATTER.length);
	const found = blocks(body).filter((block) => /\bstdout\b/.test(block));
	assert.ok(
		found.some((block) => /\bcomplete\b/i.test(block) && /\bunchanged\b/i.test(block)),
		`expected an instruction with stdout, complete and unchanged, got ${JSON.stringify(found)}`,
	);
});

test("R1.7: the orchestrate skill says a handoff that is not completed is recorded as a failure, never accepted (SEC-0029-P1)", () => {
	const reproductions = ["worker-returned-blocked", "worker-returned-failed", "worker-returned-no-status"];
	for (const reproduction of reproductions) {
		assert.ok(skill().includes(reproduction), `expected the skill to name ${reproduction}`);
	}
	const found = blocks(skill()).filter((block) => block.includes("worker-returned-"));
	const rule = found.join(" ");
	for (const pattern of [/`?status`?/, /completed/, /never|not (given|run|pass)/i, /aria run accept/, /aria run fail/, /category `?other`?|--category other/i]) {
		assert.match(rule, pattern, `expected ${pattern} in the rule, got ${JSON.stringify(found)}`);
	}
});

test("R2.1: the orchestrate skill says a repeated handoff_incomplete is retried up to the third failure", () => {
	const found = blocks(skill()).filter((block) => block.includes("handoff_incomplete"));
	assert.ok(
		found.some((block) => /third/i.test(block) && /retr|again|same worker|dispatch/i.test(block)),
		`expected handoff_incomplete with a retry up to the third failure, got ${JSON.stringify(found)}`,
	);
});
