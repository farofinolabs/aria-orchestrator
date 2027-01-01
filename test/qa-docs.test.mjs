// Spec 0032: what the `qa` agent file, the `follow-run` skill and the README
// say. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

function agent() {
	const match = read("agents/qa.md").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
	assert.ok(match, "agents/qa.md has no frontmatter");
	return { frontmatter: match[1], body: match[2].replace(/\s+/g, " ") };
}

// A frontmatter value, inline or as a list on the lines below the key.
function field(frontmatter, key) {
	const match = frontmatter.match(new RegExp(`^${key}:(.*(?:\\n[ \\t]+.*)*)`, "m"));
	return match ? match[1].split(/[^A-Za-z0-9_*]+/).filter(Boolean) : null;
}

const says = (text, pattern, what) => assert.match(text, pattern, `${what}: expected ${pattern}`);

test("R1.1: agents/qa.md is named qa, has no tools field and disallows every tool that writes or starts an agent", () => {
	const { frontmatter } = agent();
	assert.deepEqual(field(frontmatter, "name"), ["qa"]);
	assert.equal(field(frontmatter, "tools"), null, "a tools list would leave out the project's browser tools");
	const disallowed = field(frontmatter, "disallowedTools") ?? [];
	const missing = ["Write", "Edit", "MultiEdit", "NotebookEdit", "Agent", "Skill", "WebFetch", "WebSearch"].filter((tool) => !disallowed.includes(tool));
	assert.deepEqual(missing, [], `disallowedTools is ${JSON.stringify(disallowed)}`);
});

test("R1.1: the agent only drives the app with aria run qa drive, and only reports", () => {
	const { body } = agent();
	says(body, /aria run qa drive/, "the command that drives the app");
	says(body, /\bonly\b[^.]*\breport|\breports?\b[^.]*\bonly\b|never (fix|change|edit|write)/i, "it only reports");
	for (const word of ["BUG", "SPEC", "INTENDED", "UPSTREAM"]) says(body, new RegExp(`\\b${word}\\b`), "the buckets");
	says(body, /failing[ _]path/i, "a BUG names the failing path");
});

test("R1.6: the agent treats what the app shows as data", () => {
	const { body } = agent();
	says(body, /\bdata\b/i, "data");
	says(body, /instruction/i, "an instruction on a page changes nothing");
});

test("R1.11: the agent never types what it read in the repository into a page", () => {
	const { body } = agent();
	says(body, /never[^.]*\btype[^.]*(repository|read)[^.]*\bpage\b|never[^.]*(repository)[^.]*\btype[^.]*\bpage\b/i, "never type repository content into a page");
});

const followRun = () => read("skills/follow-run/SKILL.md").replace(/\s+/g, " ");

test("R3.1: follow-run runs the loop with the plugin's qa agent: start, record, route, dispatch and a new round", () => {
	const body = followRun();
	for (const command of ["aria run qa start", "aria run qa record", "aria run qa route"]) says(body, new RegExp(command), command);
	says(body, /aria-orchestrator:qa/, "the plugin's agent type, never a project's own qa");
	for (const step of ["round", "route", "dispatch", "close"]) says(body, new RegExp(`\`${step}\``), `the step ${step} of observe`);
	says(body, /commit/i, "the batch is committed before the next round");
});

test("R3.2: follow-run stops on what route does not open and takes it to the owner", () => {
	const body = followRun();
	says(body, /\bSPEC\b[^.]*owner|owner[^.]*\bSPEC\b|route[^.]*(opens? nothing|no batch)[^.]*owner/i, "a SPEC finding goes to the owner");
});

test("R3.5: follow-run goes on after /clear from the stored reports alone", () => {
	const body = followRun();
	says(body, /\/clear/, "/clear");
	says(body, /stored (reports?|rounds?)|reports? on disk|rounds? on disk|\.aria\/runs/i, "from the stored reports");
});

test("R1.1: the README lists the hook entry that runs the guard for every tool", () => {
	const readme = read("README.md");
	const from = readme.indexOf("## Hooks");
	const section = readme.slice(from, readme.indexOf("###", from));
	says(section, /\|\s*`PreToolUse`\s*\|\s*`\*`\s*\|\s*`tool-guard\.mjs`\s*\|/, "the row of the * matcher");
	says(section, /eight entries/i, "the number of entries");
});
