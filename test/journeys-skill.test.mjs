import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Spec 0020, R4.1 to R4.8. Each test names the R#.# it proves.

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

const journeys = () => split(read("skills/journeys/SKILL.md"));

test("R4.1: skills/journeys/SKILL.md is named journeys and sets disable-model-invocation: true", () => {
	const { frontmatter } = journeys();
	assert.match(frontmatter, /^name:\s*journeys\s*$/m);
	assert.match(frontmatter, /^disable-model-invocation:\s*true\s*$/m);
});

test("R4.2: the skill reads the codebase first and proposes journeys with a name, steps, two observation points and a failure path", () => {
	const { body } = journeys();
	assert.match(body, /routes?/i);
	assert.match(body, /pages?/i);
	assert.match(body, /commands?/i);
	assert.match(body, /API handlers?/i);
	assert.match(body, /\bname\b/i);
	assert.match(body, /steps?/i);
	assert.match(body, /observation points?/i);
	assert.match(body, /at least two|two or more|2 or more/i);
	assert.match(body, /failure paths?/i);
	assert.match(body, /at least one|one or more/i);
});

test("R4.3: the proposal goes through AskUserQuestion with multiSelect: true", () => {
	const { body } = journeys();
	assert.match(body, /AskUserQuestion/);
	assert.match(body, /multiSelect:\s*true|`multiSelect`/);
});

test("R4.3: nothing is written before the owner's selection", () => {
	const { body } = journeys();
	assert.match(body, /(write|writes) nothing|nothing is written|before the owner'?s selection/i);
});

test("R4.4: the registry goes to tests.journeys, default e2e/JOURNEYS.md, as J1..Jn, keeping existing numbers", () => {
	const { body } = journeys();
	assert.match(body, /tests\.journeys/);
	assert.match(body, /e2e\/JOURNEYS\.md/);
	assert.match(body, /J1/);
	assert.match(body, /Jn/);
	assert.match(body, /keep[^\n]*number|number[^\n]*(kept|keep)|never renumber/i);
});

test("R4.4: it refuses an absolute path and a path that leaves the repository", () => {
	const { body } = journeys();
	assert.match(body, /absolute/i);
	assert.match(body, /leaves the repository|outside the repository/i);
});

test("R4.4: it refuses a path that does not end in .md", () => {
	const { body } = journeys();
	assert.match(body, /\.md\b/);
	assert.match(body, /not end in `?\.md`?|does not end in|must end in `?\.md`?|ends? in `?\.md`?/i);
});

test("R4.4: it refuses a control file", () => {
	const { body } = journeys();
	assert.match(body, /control file/i);
	assert.match(body, /\.claude/);
	assert.match(body, /aria\.config\.json/);
});

test("R4.4: it resolves the real path of the target and each parent and refuses a symbolic link", () => {
	const { body } = journeys();
	assert.match(body, /real ?path|realpath|resolve/i);
	assert.match(body, /symbolic link|symlink/i);
	assert.match(body, /parent/i);
	assert.match(body, /target/i);
});

test("R4.4: it refuses an existing file that does not begin with the heading '# Critical user journeys'", () => {
	const { body } = journeys();
	assert.match(body, /# Critical user journeys/);
	assert.match(body, /exists/i);
	assert.match(body, /write nothing|refuse|do not write/i);
});

test("R4.5: with no end-to-end framework it installs none, says choosing one is a spec decision and suggests Playwright for web", () => {
	const { body } = journeys();
	assert.match(body, /framework/i);
	assert.match(body, /(not|never) install|SHALL NOT install|does not install/i);
	assert.match(body, /spec decision/i);
	assert.match(body, /Playwright/);
	assert.match(body, /web/i);
});

test("R4.6: once written it offers to draft a spec through the spec skill: framework, one complex journey green with seeded data, then one task per journey", () => {
	const { body } = journeys();
	assert.match(body, /offer/i);
	assert.match(body, /spec skill|\/aria-orchestrator:spec|`spec`/i);
	assert.match(body, /seeded data/i);
	assert.match(body, /one-line command|one line command|single command/i);
	assert.match(body, /one task per/i);
});

test("R4.7: it tells the owner to add the e2e directory to tests.protected and CODEOWNERS", () => {
	const { body } = journeys();
	assert.match(body, /tests\.protected/);
	assert.match(body, /CODEOWNERS/);
	assert.match(body, /GitHub/);
});

test("R4.7: it names the runner config, auto-loaded setup files (conftest.py, global setup) and imported helpers to protect as well", () => {
	const { body } = journeys();
	assert.match(body, /runner'?s? config|runner config/i);
	assert.match(body, /setup files?/i);
	assert.match(body, /conftest\.py/);
	assert.match(body, /global setup/i);
	assert.match(body, /helpers?/i);
	assert.match(body, /import/i);
});

test("R4.8: the README lists /aria-orchestrator:journeys", () => {
	assert.match(read("README.md"), /\/aria-orchestrator:journeys/);
});

// Spec 0022, R2.1 to R2.5 and R2.7.

function registryStep() {
	const text = journeys().body;
	const at = text.indexOf("## 4. Write the registry");
	assert.ok(at >= 0, "no '## 4. Write the registry' section");
	const rest = text.slice(at + 5);
	const end = rest.search(/^## \d\./m);
	return end < 0 ? rest : rest.slice(0, end);
}

test("R2.1 (0022): the registry gets a '## Feature map' section after the journeys, with the six columns", () => {
	const text = registryStep();
	assert.match(text, /^## Feature map$/m);
	assert.ok(text.indexOf("## Feature map") > text.indexOf("## J1."), "the feature map is not after the journeys");
	assert.match(text, /\|\s*Feature\s*\|/);
	assert.match(text, /reaches it/i);
	assert.match(text, /test finds it/i);
	assert.match(text, /Expected outcome/i);
	assert.match(text, /Gotchas/i);
	assert.match(text, /\|\s*Journeys\s*\|/);
});

test("R2.1 (0022): how a test finds a feature is by role, label, visible text or shortcut", () => {
	const text = journeys().body;
	assert.match(text, /role, label, visible text or shortcut/i);
});

test("R2.2 (0022): the registry gets a '## Driving the app' section: start with seeded data, open, observe, stop", () => {
	const text = registryStep();
	assert.match(text, /^## Driving the app$/m);
	assert.match(text, /seeded data/i);
	assert.match(text, /Start:/);
	assert.match(text, /Open:/);
	assert.match(text, /Observe:/);
	assert.match(text, /Stop:/);
	assert.match(text, /logs/i);
	assert.match(text, /screenshots/i);
	assert.match(text, /traces/i);
});

test("R2.3 (0022): a step with no project command is written as 'none yet', never invented or installed", () => {
	const { body } = journeys();
	assert.match(body, /none yet/);
	assert.match(body, /(not|never) invent/i);
	assert.match(body, /(not|never) install/i);
});

test("R2.4 (0022): the feature map and driving steps are proposed with the journeys through the same AskUserQuestion selection; no row for a feature only unselected journeys use", () => {
	const { body } = journeys();
	assert.match(body, /feature map/i);
	assert.match(body, /driving steps/i);
	assert.match(body, /same `?AskUserQuestion`? selection/i);
	assert.match(body, /only unselected journeys/i);
});

test("R2.5 (0022): an existing feature map keeps its rows and gets the new ones added", () => {
	const { body } = journeys();
	assert.match(body, /already has a feature map/i);
	assert.match(body, /keeps? the existing rows/i);
	assert.match(body, /add(s)? (the )?new (rows|ones)/i);
});

test("R2.7 (0022): the drafted end-to-end spec carries the owner-selected driving commands in its tasks, so the plan approves them", () => {
	const text = journeys().body;
	const at = text.indexOf("## 6. After the registry is written");
	assert.ok(at >= 0, "no section 6");
	const step = text.slice(at);
	assert.match(step, /driving commands/i);
	assert.match(step, /selected/i);
	assert.match(step, /approved with the plan/i);
});
