// Spec 0028 R4: the rule is written where a session reads it.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

function read(relative) {
	const path = new URL(`../${relative}`, import.meta.url);
	assert.ok(existsSync(path), `${relative} does not exist`);
	return readFileSync(path, "utf8");
}

// The `## ` sections, each with its heading, on one line so wrapping is free.
const sections = (text) =>
	text
		.split(/^(?=## )/m)
		.filter((part) => part.startsWith("## "))
		.map((part) => ({ heading: part.split("\n")[0], text: part.replace(/\s+/g, " ") }));

function sectionNaming(relative, parts) {
	const found = sections(read(relative)).find(({ text }) => parts.every((part) => part.test(text)));
	assert.ok(found, `${relative}: no "## " section holds all of ${parts.join(", ")}`);
	return found;
}

const SESSION_THERE = /session (that is )?opened (in|there|at)/i;

test("R4.1: the spec skill says to check `aria status` for an unfinished run and then use `aria spec next` and `aria spec worktree`", () => {
	const found = sectionNaming("skills/spec/SKILL.md", [/unfinished/i, /aria status/, /aria spec next/, /aria spec worktree/]);
	const headings = sections(read("skills/spec/SKILL.md")).map(({ heading }) => heading);
	const at = headings.indexOf(found.heading);
	const writing = headings.findIndex((heading) => heading.startsWith("## `requirements.md`"));
	assert.ok(at < writing, `"${found.heading}" must come before the section on writing requirements.md`);
});

test("R4.2: the orchestrate skill serves a new spec during a run in a new worktree, never by switching the branch", () => {
	sectionNaming("skills/orchestrate/SKILL.md", [/new spec/i, /aria spec worktree/, /(never|not)\b[^.]{0,80}\bswitch/i]);
});

for (const file of ["skills/spec/SKILL.md", "skills/orchestrate/SKILL.md", "AGENTS.md"]) {
	test(`R4.2: ${file} says to write the spec from a session opened in the new worktree`, () => {
		sectionNaming(file, [/aria spec worktree/, SESSION_THERE]);
	});
}

test("R4.3: AGENTS.md, which CLAUDE.md imports, holds the rule in a section that cites spec 0028", () => {
	assert.match(read("CLAUDE.md"), /^@AGENTS\.md$/m, "CLAUDE.md does not import AGENTS.md");
	sectionNaming("AGENTS.md", [/spec 0028/i, /aria spec worktree/, /git switch/]);
});

test("R4.4: README.md's command tables list `aria spec next` and `aria spec worktree`", () => {
	const readme = read("README.md");
	for (const command of ["spec next", "spec worktree"]) {
		assert.match(readme, new RegExp(`^\\|\\s*\`(aria )?${command}\\b[^\\n]*\\|`, "m"), `no table row for \`aria ${command}\``);
	}
});

// The entry starts under `## Unreleased`; the release moves it under a
// version heading, so any section may hold it.
test("R4.4: CHANGELOG.md records the two commands and the guard rule", () => {
	sectionNaming("CHANGELOG.md", [/aria spec next/, /aria spec worktree/, /guard/i]);
});
