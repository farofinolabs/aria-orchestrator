import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0022: agents/test.md. Each test names the R#.# it proves.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

function split(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	assert.ok(match, "file has no frontmatter");
	return { frontmatter: match[1], body: match[2] };
}

// The frontmatter of agents/test.md at the run's base (HEAD before spec 0022),
// byte for byte. The spec requires no change to it (R5.6, SEC-0022-P9, P14, P27).
const PINNED_FRONTMATTER = [
	"name: test",
	"description: Writes tests derived from a spec's acceptance criteria, each mapped to the R#.# it proves, with the failure paths covered and the red run recorded before the implementation it proves (Prove-It). Use only after the owner approved the plan for that spec, for the tasks the plan gives to `test`.",
	"model: sonnet",
	"effort: medium",
	"tools: Read, Write, Edit, Bash, Grep, Glob",
	"skills:",
	"  - test",
].join("\n");

test("R5.6 (0022): the whole frontmatter of agents/test.md is unchanged (pinned byte for byte; tools never widened)", () => {
	const { frontmatter } = split(read("agents/test.md"));
	assert.equal(frontmatter, PINNED_FRONTMATTER);
});

test("R5.6 (0022): the agent's handoff text names understood", () => {
	const { body } = split(read("agents/test.md"));
	assert.match(body, /`understood`/);
});

test("R5.6 (0022): the agent's handoff text names plausible_wrong", () => {
	const { body } = split(read("agents/test.md"));
	assert.match(body, /`plausible_wrong`/);
});
