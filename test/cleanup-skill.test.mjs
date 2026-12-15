import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0019, R6.1 to R6.8 and R6.10. Each test names the R#.# it proves.
// The R6.9 test lives in test/help-skill.test.mjs.

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

function split(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	assert.ok(match, "SKILL.md has no frontmatter");
	return { frontmatter: match[1], body: match[2] };
}

const cleanup = () => split(read("skills/cleanup/SKILL.md"));

const keys = (frontmatter) =>
	frontmatter
		.split("\n")
		.map((line) => line.match(/^([A-Za-z][A-Za-z0-9-]*):/)?.[1])
		.filter(Boolean);

test("R6.1: the plugin ships skills/cleanup/SKILL.md named cleanup", () => {
	const { frontmatter } = cleanup();
	assert.match(frontmatter, /^name:\s*cleanup\s*$/m);
	assert.match(frontmatter, /^description:/m);
});

test("R6.1: the skill runs on its own, without running setup", () => {
	const { body } = cleanup();
	assert.match(body, /aria cleanup --dry-run --json/);
	assert.doesNotMatch(body, /aria init\b/, "the skill runs aria init");
});

test("R6.2: a missing aria.config.json points to /aria-orchestrator:setup and stops", () => {
	const { body } = cleanup();
	assert.match(body, /aria\.config\.json/);
	assert.match(body, /missing|does not exist|no `?aria\.config\.json/i);
	assert.match(body, /\/aria-orchestrator:setup/);
	assert.match(body, /stop/i);
});

test("R6.2: with no unblocked candidate the skill says nothing to remove, lists the blocked ones with reasons and stops", () => {
	const { body } = cleanup();
	assert.match(body, /nothing to remove/i);
	assert.match(body, /unblocked/i);
	assert.match(body, /blocked[^\n]*reason|reason[^\n]*blocked/i);
	assert.match(body, /stop/i);
});

test("R6.3: candidates are shown by category with reason, blocked and references, never invented", () => {
	const { body } = cleanup();
	for (const word of ["category", "reason", "blocked", "references"]) {
		assert.match(body, new RegExp(word, "i"), `the body never mentions ${word}`);
	}
	assert.match(body, /never invent|do not invent|not invent|only from/i);
});

test("R6.4: one question per category with Remove the preselected (N) only when N > 0, Remove all (M), Keep all", () => {
	const { body } = cleanup();
	assert.match(body, /AskUserQuestion/);
	assert.match(body, /one[^.\n]*question[^.\n]*categor|per category|each category/i);
	assert.match(body, /Remove the preselected \(N\)/);
	assert.match(body, /only when N > 0|N > 0|N is greater than 0/);
	assert.match(body, /Remove all \(M\)/);
	assert.match(body, /Keep all/);
});

test("R6.4: the hooks question shows each candidate's command", () => {
	const { body } = cleanup();
	assert.match(body, /hooks[^\n]*`?command`?|`?command`?[^\n]*hooks/i);
});

test("R6.4: a typed answer names ids, and only ids from the output are used", () => {
	const { body } = cleanup();
	assert.match(body, /typed/i);
	assert.match(body, /only ids|ids that appear|only[^.\n]*ids[^.\n]*output|ids[^.\n]*only[^.\n]*output/i);
});

test("R6.5: a final Remove/Cancel question lists each id with its category and path, and a hook's event, matcher and command", () => {
	const { body } = cleanup();
	assert.match(body, /\bRemove\b/);
	assert.match(body, /\bCancel\b/);
	assert.match(body, /final/i);
	assert.match(body, /description/i);
	for (const word of ["id", "category", "path", "event", "matcher", "command"]) {
		assert.match(body, new RegExp(`\\b${word}\\b`, "i"), `the final question never names ${word}`);
	}
});

test("R6.5: nothing is removed before the owner picks Remove", () => {
	const { body } = cleanup();
	assert.match(body, /(nothing|never|not|no)[^.\n]*(before|until)[^.\n]*Remove/i);
});

test("R6.6: Remove runs aria cleanup --remove with the confirmed ids each in single quotes", () => {
	const { body } = cleanup();
	assert.match(body, /aria cleanup --remove/);
	assert.match(body, /single[- ]quote/i);
	assert.match(body, /aria cleanup --remove '[^']+'/, "no single-quoted id example");
	assert.match(body, /exactly the (confirmed|chosen)|only the confirmed|confirmed ids/i);
});

test("R6.6: after removing the skill shows the output and points to git status, git restore and the references left", () => {
	const { body } = cleanup();
	assert.match(body, /git status/);
	assert.match(body, /git restore/);
	assert.match(body, /references/i);
});

test("R6.7: the frontmatter has no allowed-tools key at all", () => {
	const { frontmatter } = cleanup();
	assert.ok(!keys(frontmatter).includes("allowed-tools"), "cleanup has an allowed-tools key");
});

test("R6.8: when hooks were removed the skill tells the owner to restart Claude Code", () => {
	const { body } = cleanup();
	assert.match(body, /restart/i);
	assert.match(body, /Claude Code/);
	assert.match(body, /hooks?[^\n]*restart|restart[^\n]*hooks?/i);
});

test("R6.10: the frontmatter sets disable-model-invocation: true", () => {
	const { frontmatter } = cleanup();
	assert.match(frontmatter, /^disable-model-invocation:\s*true\s*$/m);
});
