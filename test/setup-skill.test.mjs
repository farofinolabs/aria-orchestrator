import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0005, R3.1 to R3.8 and R4.1, R4.4. Each test names the R#.# it proves.
// The R4.2 test lives in test/help-skill.test.mjs.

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

const setup = () => split(read("skills/setup/SKILL.md"));

// The entries of an `allowed-tools` frontmatter key, as a block list, an inline
// list or a space or comma separated string. Empty when the key is absent.
function allowedTools(frontmatter) {
	const lines = frontmatter.split("\n");
	const at = lines.findIndex((line) => /^allowed-tools\s*:/.test(line));
	if (at < 0) return [];
	const entries = [];
	const inline = lines[at].replace(/^allowed-tools\s*:\s*/, "").trim();
	if (inline) entries.push(inline);
	for (const line of lines.slice(at + 1)) {
		if (!/^\s+(-\s|\S)/.test(line)) break;
		entries.push(line.replace(/^\s*-\s*/, "").trim());
	}
	return entries
		.join("\n")
		.replace(/^\[|\]$/g, "")
		.split(/\n|,(?![^(]*\))/)
		.map((entry) => entry.trim().replace(/^["']|["']$/g, ""))
		.filter(Boolean);
}

// R3.8: true when an allowed-tools entry would pre-approve `aria init` that
// writes: an entry for `aria init` without --dry-run, or a pattern broad enough
// to cover it (a bare Bash, or a wildcard over `aria`).
function preApprovesWrite(entry) {
	if (/^Bash$/.test(entry)) return true;
	const inner = entry.match(/^Bash\((.*)\)$/s)?.[1];
	if (inner === undefined) return false;
	const command = inner.replace(/:\*$/, " *").trim();
	if (command === "*" || /^a\*?$/.test(command) || /^ar\*?$/.test(command) || /^aria\*$/.test(command)) return true;
	if (/^aria\s+\*$/.test(command)) return true;
	if (/^aria\s+init\b/.test(command) && !command.includes("--dry-run")) return true;
	if (/^aria\s+i\*/.test(command) || /^aria\s+init\*/.test(command)) return true;
	return false;
}

test("R3.1: the plugin ships skills/setup/SKILL.md named setup", () => {
	const { frontmatter } = setup();
	assert.match(frontmatter, /^name:\s*setup\s*$/m);
});

test("R3.2: the body runs aria init --dry-run --json", () => {
	const { body } = setup();
	assert.match(body, /aria init --dry-run --json/);
});

test("R3.2: the body shows what the output holds and does not invent it", () => {
	const { body } = setup();
	for (const word of ["agents", "paths", "verification", "warnings", "files"]) {
		assert.match(body, new RegExp(word, "i"), `the body never mentions ${word}`);
	}
	assert.match(body, /never invent|do not invent|not invent|from that output|only from/i);
});

test("R3.3: the body asks with AskUserQuestion naming Write, Adjust and Cancel", () => {
	const { body } = setup();
	assert.match(body, /AskUserQuestion/);
	for (const option of ["Write", "Adjust", "Cancel"]) {
		assert.match(body, new RegExp(`\\b${option}\\b`), `option ${option} is not named`);
	}
});

test("R3.3: nothing is written before the owner picks Write", () => {
	const { body } = setup();
	assert.match(body, /(nothing|never|not)[^.\n]*(before|until)[^.\n]*Write/i);
});

test("R3.4: Adjust uses --from with a temporary file outside the repository", () => {
	const { body } = setup();
	assert.match(body, /aria init --from\b/);
	assert.match(body, /--from[^\n]*--dry-run --json|--dry-run --json[^\n]*--from/);
	assert.match(body, /mktemp|\$TMPDIR|os\.tmpdir|\/tmp\//, "no temporary file location is named");
	assert.match(body, /outside the repository/i);
});

test("R3.5: after writing, the body runs aria validate config", () => {
	const { body } = setup();
	const write = body.search(/`aria init`|aria init(?! --)|aria init --from <[^>]+>`/);
	const validate = body.indexOf("aria validate config");
	assert.ok(validate >= 0, "the body never runs aria validate config");
	assert.ok(write >= 0, "the body never runs aria init to write");
	assert.ok(validate > write, "aria validate config comes before the write");
});

test("R3.6: the body states that Cancel writes nothing", () => {
	const { body } = setup();
	assert.match(body, /Cancel[^\n]*(nothing|stop)|(nothing|stop)[^\n]*Cancel/i);
});

test("R3.8: the frontmatter does not pre-approve aria init without --dry-run", () => {
	const { frontmatter } = setup();
	const offending = allowedTools(frontmatter).filter(preApprovesWrite);
	assert.deepEqual(offending, []);
});

test("R3.8: the pre-approval check catches the entries it must", () => {
	assert.ok(preApprovesWrite("Bash(aria init)"));
	assert.ok(preApprovesWrite("Bash(aria init:*)"));
	assert.ok(preApprovesWrite("Bash(aria *)"));
	assert.ok(preApprovesWrite("Bash(aria:*)"));
	assert.ok(preApprovesWrite("Bash(aria init --from /tmp/x.json)"));
	assert.ok(preApprovesWrite("Bash"));
	assert.ok(!preApprovesWrite("Bash(aria init --dry-run --json)"));
	assert.ok(!preApprovesWrite("Bash(aria validate config)"));
	assert.ok(!preApprovesWrite("AskUserQuestion"));
	assert.deepEqual(allowedTools("name: x\nallowed-tools:\n  - Bash(aria init)\n  - Read\neffort: low"), [
		"Bash(aria init)",
		"Read",
	]);
	assert.deepEqual(allowedTools("name: x\nallowed-tools: Bash(aria init) Read".replace(") ", "), ")), [
		"Bash(aria init)",
		"Read",
	]);
	assert.deepEqual(allowedTools("name: x"), []);
});

test("R4.1: orchestrate offers /aria-orchestrator:setup with AskUserQuestion when the config is missing, before the steps", () => {
	const body = split(read("skills/orchestrate/SKILL.md")).body;
	const offer = body.indexOf("/aria-orchestrator:setup");
	assert.ok(offer >= 0, "orchestrate never names /aria-orchestrator:setup");
	const steps = body.indexOf("## The twelve steps");
	assert.ok(steps >= 0, "the twelve steps heading moved");
	assert.ok(offer < steps, "the setup offer comes after the first step");
	const around = body.slice(Math.max(0, offer - 600), offer + 600);
	assert.match(around, /aria\.config\.json/);
	assert.match(around, /missing|does not exist|no `?aria\.config\.json/i);
	assert.match(around, /AskUserQuestion/);
});

test("R4.4: the README Configuration section names setup and aria init before templates/aria.config.json", () => {
	const readme = read("README.md");
	const start = readme.search(/^##\s+Configuration\s*$/m);
	assert.ok(start >= 0, "README has no Configuration section");
	const rest = readme.slice(start + 1);
	const end = rest.search(/\n##\s/);
	const section = end < 0 ? rest : rest.slice(0, end);
	const setupAt = section.indexOf("/aria-orchestrator:setup");
	const initAt = section.search(/`aria init`|aria init/);
	const templateAt = section.indexOf("templates/aria.config.json");
	assert.ok(setupAt >= 0, "Configuration does not name /aria-orchestrator:setup");
	assert.ok(initAt >= 0, "Configuration does not name aria init");
	assert.ok(templateAt >= 0, "Configuration no longer names templates/aria.config.json");
	assert.ok(setupAt < templateAt, "setup comes after the template");
	assert.ok(initAt < templateAt, "aria init comes after the template");
});

// Spec 0010, R4.1 and R4.2: the Write option describes what it grants.

// The text of step 2, "Ask", up to the next heading.
function askStep() {
	const { body } = setup();
	const start = body.search(/^##\s+2\.\s*Ask/m);
	assert.ok(start >= 0, "the skill has no step 2 (Ask)");
	const rest = body.slice(start + 1);
	const end = rest.search(/\n##\s/);
	return end < 0 ? rest : rest.slice(0, end);
}

test("R4.1: the Write option's description names each write agent and its paths, from the dry-run JSON", () => {
	const step = askStep();
	assert.match(step, /description/i, "step 2 never speaks of the option's description");
	assert.match(step, /granting|grants?/i, "step 2 never says what Write grants");
	assert.match(step, /each (write )?agent|every (write )?agent|<agent>/i, "no agent is named in the description");
	assert.match(step, /paths?/i);
	assert.match(step, /config\.agents|dry-run --json/, "the description is not tied to the dry-run output");
	assert.match(step, /never invent|do not invent|not invent|only from/i, "the description may be invented");
});

// Spec 0019, R5.1 to R5.5. R5.2 replaces spec 0005 R3.7 (the stop on an existing config).

const keyNames = (frontmatter) =>
	frontmatter
		.split("\n")
		.map((line) => line.match(/^([A-Za-z][A-Za-z0-9-]*):/)?.[1])
		.filter(Boolean);

test("R5.1: the body names the source agents.config.json and shows agents, paths, verification, impact rules and warnings from the output", () => {
	const { body } = setup();
	assert.match(body, /\bsource\b[^\n]*agents\.config\.json|agents\.config\.json[^\n]*\bsource\b/);
	for (const word of ["agents", "paths", "verification", "impact rules", "warnings"]) {
		assert.match(body, new RegExp(word, "i"), `the body never mentions ${word}`);
	}
	assert.match(body, /never invent|do not invent|not invent|only from/i);
});

test("R5.2: the body shows changes, with the impact rules added, removed and changed", () => {
	const { body } = setup();
	assert.match(body, /`changes`|\bchanges\b/);
	assert.match(body, /impact rules?[^\n]*(added|removed|changed)|impactRules/i);
	for (const word of ["added", "removed", "changed"]) {
		assert.match(body, new RegExp(`\\b${word}\\b`, "i"), `${word} is not named`);
	}
	assert.match(body, /before[^\n]*after|after[^\n]*before/i, "the before and after values are not shown");
});

test("R5.2: when the action is replace the body asks with AskUserQuestion: Replace, Adjust and Cancel", () => {
	const { body } = setup();
	assert.match(body, /action[^\n]*replace|replace[^\n]*action/i);
	assert.match(body, /AskUserQuestion/);
	for (const option of ["Replace", "Adjust", "Cancel"]) {
		assert.match(body, new RegExp(`\\b${option}\\b`), `option ${option} is not named`);
	}
	assert.match(body, /aria init --replace/);
	assert.match(body, /--replace[^\n]*--from|--from[^\n]*--replace/, "Adjust does not combine --replace with --from");
	assert.match(body, /warnings?/i);
});

test("R5.2: the body no longer refuses to overwrite an existing aria.config.json", () => {
	const { body } = setup();
	assert.doesNotMatch(body, /(never|not|no)[^.\n]*overwrit/i, "the old R3.7 refusal text is still there");
});

test("R5.3: after a write or replace the body offers Clean up now and Later, naming /aria-orchestrator:cleanup", () => {
	const { body } = setup();
	assert.match(body, /aria cleanup --dry-run --json/);
	assert.match(body, /Clean up now/);
	assert.match(body, /\bLater\b/);
	assert.match(body, /unblocked/i);
	assert.match(body, /\/aria-orchestrator:cleanup/);
	assert.match(body, /at any time|any time|whenever/i);
	assert.ok(
		body.indexOf("aria cleanup --dry-run --json") > body.indexOf("aria validate config"),
		"the cleanup offer comes before the validation",
	);
});

test("R5.4: Clean up now follows the cleanup skill's steps and Later removes nothing", () => {
	const { body } = setup();
	assert.match(body, /cleanup skill|skills\/cleanup/i);
	assert.match(body, /Later[^\n]*(nothing|not remove)|(nothing|remove nothing)[^\n]*Later/i);
});

test("R5.5: the frontmatter has no allowed-tools key at all", () => {
	const { frontmatter } = setup();
	assert.ok(!keyNames(frontmatter).includes("allowed-tools"), "setup has an allowed-tools key");
	assert.deepEqual(allowedTools(frontmatter), []);
});

test("R5.5: the description names a repository with no config, an agents.config.json to adopt and the typed command, not cleanup", () => {
	const { frontmatter } = setup();
	const lines = frontmatter.split("\n");
	const at = lines.findIndex((line) => /^description\s*:/.test(line));
	const rest = lines.slice(at + 1);
	const end = rest.findIndex((line) => /^\S/.test(line));
	const description = at < 0 ? "" : [lines[at].replace(/^description\s*:\s*>?-?/, ""), ...(end < 0 ? rest : rest.slice(0, end))].join(" ");
	assert.ok(description.length > 0, "no description");
	assert.match(description, /no `?aria\.config\.json`? yet/i);
	assert.match(description, /agents\.config\.json/);
	assert.match(description, /\/aria-orchestrator:setup/);
	assert.doesNotMatch(description, /clean ?up|duplicat/i);
});

test("R4.2: the Write option's description names the read-only agents as read-only", () => {
	const step = askStep();
	assert.match(step, /read-only/i, "step 2 never names the read-only agents");
	const around = step.slice(Math.max(0, step.search(/read-only/i) - 200));
	assert.match(around, /description|Write/i);
});
