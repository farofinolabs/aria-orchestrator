import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0004. Each test names the R#.# it proves.

const path = (relative) => new URL(`../${relative}`, import.meta.url);
const GROUPS = {
	Start: ["setup", "cleanup", "orchestrate", "interview", "spec", "follow-run", "release"],
	Review: ["security", "pr-review", "doubt-review", "presenter", "reality-check", "retro"],
	Engineering: ["test", "debugging", "deprecation", "source-grounding"],
	Help: ["help"],
};
const NAME = /\/aria-orchestrator:([a-z][a-z0-9-]*)/g;

function skillFolders() {
	return readdirSync(path("skills"), { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
}

function realHelp() {
	assert.ok(existsSync(path("skills/help/SKILL.md")), "skills/help/SKILL.md does not exist");
	return readFileSync(path("skills/help/SKILL.md"), "utf8");
}

function split(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	assert.ok(match, "SKILL.md has no frontmatter");
	return { frontmatter: match[1], body: match[2] };
}

// The `##` sections of the body, by heading text.
function sections(body) {
	const result = new Map();
	let current = null;
	for (const line of body.split("\n")) {
		const heading = line.match(/^##\s+(.*?)\s*$/);
		if (heading) {
			current = heading[1];
			result.set(current, []);
		} else if (current !== null) {
			result.get(current).push(line);
		}
	}
	return result;
}

// Names per group of R1.3, from the sections headed with the group name.
function groupsOf(helpText) {
	const found = sections(split(helpText).body);
	const groups = {};
	for (const group of Object.keys(GROUPS)) {
		const heading = [...found.keys()].find((key) => key.startsWith(group));
		groups[group] = heading === undefined ? [] : [...found.get(heading).join("\n").matchAll(NAME)].map((m) => m[1]);
	}
	return groups;
}

// R2.1 to R2.3: the errors of a help text against the skill folders.
function staleness(folders, helpText) {
	const errors = [];
	const groups = groupsOf(helpText);
	const named = Object.values(groups).flat();
	for (const folder of folders) {
		if (!named.includes(folder)) errors.push(`R2.1 skill "${folder}" is not named in the help skill`);
	}
	for (const name of new Set(named)) {
		if (!folders.includes(name)) {
			errors.push(`R2.2 help names /aria-orchestrator:${name} but skills/${name}/ does not exist`);
		}
	}
	for (const folder of folders) {
		const inGroups = Object.keys(groups).filter((group) => groups[group].includes(folder));
		if (inGroups.length > 1) errors.push(`R2.3 skill "${folder}" is in more than one group: ${inGroups.join(", ")}`);
		if (inGroups.length === 0) errors.push(`R2.3 skill "${folder}" is in no group`);
	}
	return errors;
}

const fixture = (name) => readFileSync(path(`test/fixtures/help/${name}.md`), "utf8");
const FIXTURE_FOLDERS = ["help", "orchestrate", "security", "test"];

test("R1.1: the plugin ships a help skill named help", () => {
	const { frontmatter } = split(realHelp());
	assert.match(frontmatter, /^name:\s*help\s*$/m);
	assert.ok(skillFolders().includes("help"));
});

test("R1.6: help sets disable-model-invocation: true", () => {
	const { frontmatter } = split(realHelp());
	assert.match(frontmatter, /^disable-model-invocation:\s*true\s*$/m);
});

test("R6.9: help lists /aria-orchestrator:cleanup next to /aria-orchestrator:setup in the Start group", () => {
	const found = sections(split(realHelp()).body);
	const start = found.get([...found.keys()].find((key) => key.startsWith("Start")));
	assert.ok(start, "no Start group");
	const lines = start.filter((line) => line.includes("/aria-orchestrator:"));
	const setupAt = lines.findIndex((line) => line.includes("/aria-orchestrator:setup"));
	const cleanupAt = lines.findIndex((line) => line.includes("/aria-orchestrator:cleanup"));
	assert.ok(setupAt >= 0, "help does not list setup");
	assert.ok(cleanupAt >= 0, "help does not list /aria-orchestrator:cleanup");
	assert.equal(Math.abs(cleanupAt - setupAt), 1, "cleanup is not next to setup");
});

test("R6.9: help keeps disable-model-invocation: true and has no allowed-tools", () => {
	const { frontmatter } = split(realHelp());
	assert.match(frontmatter, /^disable-model-invocation:\s*true\s*$/m);
	assert.doesNotMatch(frontmatter, /^allowed-tools\s*:/m);
});

test("R1.6: help frontmatter keys are exactly name, description, effort, disable-model-invocation", () => {
	const { frontmatter } = split(realHelp());
	const keys = frontmatter
		.split("\n")
		.map((line) => line.match(/^([A-Za-z][A-Za-z0-9-]*):/)?.[1])
		.filter(Boolean)
		.sort();
	assert.deepEqual(keys, ["description", "disable-model-invocation", "effort", "name"]);
});

test("R1.2, R1.3, R4.2: the real help names every skill folder once, in the groups of R1.3", () => {
	const groups = groupsOf(realHelp());
	for (const [group, names] of Object.entries(GROUPS)) {
		// Spec 0020: `journeys` is checked by its own test below, in whichever group lists it.
		assert.deepEqual([...groups[group]].filter((name) => name !== "journeys").sort(), [...names].sort(), `group ${group}`);
	}
});

test("R1.2: every listed skill has a line of text after its name", () => {
	const { body } = split(realHelp());
	for (const [group, lines] of sections(body)) {
		if (!Object.keys(GROUPS).some((g) => group.startsWith(g))) continue;
		for (const line of lines.filter((l) => l.includes("/aria-orchestrator:"))) {
			const rest = line.replace(/.*\/aria-orchestrator:[a-z0-9-]+`?/, "").replace(/^[\s:\-–—]+/, "");
			assert.ok(rest.length >= 10, `no one-line description in: ${line}`);
		}
	}
});

test("R2.1 to R2.3: the real help is whole against skills/", () => {
	assert.deepEqual(staleness(skillFolders(), realHelp()), []);
});

test("R2.1: a folder not named in help fails, naming the folder", () => {
	const errors = staleness(FIXTURE_FOLDERS, fixture("missing"));
	assert.ok(errors.some((e) => e.startsWith("R2.1") && e.includes('"test"')), errors.join("\n"));
});

test("R2.2: a name with no folder fails, naming it", () => {
	const errors = staleness(FIXTURE_FOLDERS, fixture("ghost"));
	assert.ok(errors.some((e) => e.startsWith("R2.2") && e.includes("ghost")), errors.join("\n"));
});

test("R2.3: a skill in two groups fails, naming it", () => {
	const errors = staleness(FIXTURE_FOLDERS, fixture("duplicate"));
	assert.ok(errors.some((e) => e.startsWith("R2.3") && e.includes('"security"')), errors.join("\n"));
});

test("R2.3: a skill in no group fails, naming it", () => {
	const errors = staleness(FIXTURE_FOLDERS, fixture("missing"));
	assert.ok(errors.some((e) => e.startsWith("R2.3") && e.includes('"test"') && e.includes("no group")), errors.join("\n"));
});

test("R2: a valid fixture produces no error", () => {
	assert.deepEqual(staleness(FIXTURE_FOLDERS, fixture("valid")), []);
});

test("R1.4: the body tells Claude to run aria --help and holds no line of its output", () => {
	const { body } = split(realHelp());
	assert.match(body, /`aria --help`/);
	const output = execFileSync(process.execPath, [new URL("../bin/aria.mjs", import.meta.url).pathname, "--help"], {
		encoding: "utf8",
	});
	const bodyLines = new Set(body.split("\n").map((line) => line.trim()));
	const copied = output
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length >= 12 && bodyLines.has(line));
	assert.deepEqual(copied, [], "the skill holds a copy of aria --help output");
});

test("R1.5, R4.2: the first steps are present, in order, and step 1 is setup", () => {
	const { body } = split(realHelp());
	const start = body.search(/^##\s+First steps/m);
	assert.ok(start >= 0, "no First steps section");
	const steps = body.slice(start);
	const first = steps.split("\n").find((line) => /^\s*1\.\s/.test(line));
	assert.ok(first, "step 1 missing");
	assert.match(first, /\/aria-orchestrator:setup/, "R4.2: step 1 must be /aria-orchestrator:setup");
	assert.ok(!first.includes("templates/aria.config.json"), "R4.2: step 1 must not copy templates/aria.config.json");
	const a = steps.indexOf("/aria-orchestrator:setup");
	const b = steps.indexOf("/aria-orchestrator:spec");
	const c = steps.search(/\/aria-orchestrator:orchestrate\s+<spec>/);
	assert.ok(a >= 0, "step 1 missing: /aria-orchestrator:setup");
	assert.ok(b > a, "step 2 missing or out of order: /aria-orchestrator:spec");
	assert.ok(c > b, "step 3 missing or out of order: /aria-orchestrator:orchestrate <spec>");
	assert.equal(body.lastIndexOf("\n## "), body.indexOf("\n## First steps"), "First steps must be the last section");
});

test("R4.8 (spec 0020): help lists /aria-orchestrator:journeys once, with a line of text, in the Start or Engineering group", () => {
	const groups = groupsOf(realHelp());
	const listed = Object.entries(groups)
		.filter(([, names]) => names.includes("journeys"))
		.map(([group]) => group);
	assert.equal(listed.length, 1, `journeys is listed in ${listed.length} groups`);
	assert.ok(["Start", "Engineering"].includes(listed[0]), `journeys is in the ${listed[0]} group`);
	const line = realHelp()
		.split("\n")
		.find((l) => l.includes("/aria-orchestrator:journeys"));
	assert.ok(line, "no line names /aria-orchestrator:journeys");
	const rest = line.replace(/.*\/aria-orchestrator:journeys`?/, "").replace(/^[\s:\-–—]+/, "");
	assert.ok(rest.length >= 10, `no one-line description in: ${line}`);
});
