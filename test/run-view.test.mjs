// Spec 0027: `aria status` (R3) and `aria status --markdown` (R4). Each test
// names the R#.# it proves. Everything runs through the command line.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HANDOFF_T1, PLUGIN, aria, approvedRun, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, PARALLEL_TASKS, SPEC, workspace, writeFile } from "./helpers/workspace.mjs";

for (const key of ["NO_COLOR", "FORCE_COLOR", "ARIA_ICONS", "COLORTERM"]) delete process.env[key];

const REPO = fileURLToPath(new URL("../", import.meta.url));
const readRepoJson = (relative) => JSON.parse(readFileSync(join(REPO, relative), "utf8"));
const TOKENS = readRepoJson("assets/brand/brand-tokens.json");
const experience = (locale) => {
	const found = readRepoJson(`locales/${locale}.json`).experience;
	assert.ok(found, `locales/${locale}.json has no experience object`);
	return found;
};

const PLAIN = { env: {}, isTTY: false, platform: "darwin" };
const COLOUR = { env: { COLORTERM: "truecolor" }, isTTY: true, platform: "darwin" };
const LEGACY = { env: {}, isTTY: false, platform: "win32" };

const ESC = /\x1b/;
const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(";");
const VIOLET = rgb(TOKENS.color.violet.value);
const LAVENDER = rgb(TOKENS.color.lavender.value);
const CYAN = rgb(TOKENS.color.cyan.value);
const MUTED = rgb(TOKENS.color.muted.value);

const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const codeSpans = (text) => [...text.matchAll(/`([^`]*)`/g)].map((match) => match[1]);
const outsideSpans = (text) => text.replace(/`[^`]*`/g, "");

// The true colour in force where `needle` starts.
function colourAt(line, needle) {
	const at = line.indexOf(needle);
	assert.ok(at >= 0, `expected ${JSON.stringify(needle)} in ${JSON.stringify(line)}`);
	const codes = [...line.slice(0, at).matchAll(/\x1b\[(?:38;2;(\d+;\d+;\d+)|39)m/g)];
	return codes.at(-1)?.[1] ?? null;
}

// --- Running `aria status` --------------------------------------------------------

function status(root, argv = [], { terminal = PLAIN, pluginRoot = PLUGIN } = {}) {
	const result = aria(["status", ...argv], { cwd: root, terminal, pluginRoot });
	assert.equal(result.code, 0, `aria status ${argv.join(" ")}: exit ${result.code}: ${result.stdout}${result.stderr}`);
	assert.equal(result.stderr, "", "aria status writes nothing to stderr");
	return result.stdout;
}

const lines = (root, argv, options) => status(root, argv, options).split("\n");
const markdown = (root, argv = [], options) => status(root, [...argv, "--markdown"], options);
const summaryOf = (root, argv = []) => JSON.parse(status(root, [...argv, "--json"]));

// --- Fixtures ---------------------------------------------------------------------

function taskBlock(id, { owner = "backend", deps = [], paths = [], resources = [] } = {}) {
	const list = (key, items) =>
		items.length === 0 ? `  ${key}: []\n` : `  ${key}:\n${items.map((item) => `    - ${item}\n`).join("")}`;
	return (
		`- [ ] **${id}** Task ${id} (\`backend\`) → R1.1\n\n  \`\`\`yaml task-meta\n  id: ${id}\n  owner: ${owner}\n` +
		list("depends_on", deps) +
		list("allowed_paths", paths) +
		(resources.length > 0 ? list("exclusive_resources", resources) : "") +
		list("verification", ["node tools/check.mjs"]) +
		"  ```\n"
	);
}

const tasksFile = (...blocks) => `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${blocks.join("\n")}`;

// `count` independent tasks that write nothing.
const readOnlyTasks = (count) => tasksFile(...Array.from({ length: count }, (_, index) => taskBlock(`T${index + 1}`)));

const start = (root, runId, taskId) => {
	const result = run(root, ["start", runId, taskId]);
	assert.equal(result.code, 0, `start ${taskId}: ${result.stdout}${result.stderr}`);
};

function acceptReadOnly(root, runId, taskId) {
	start(root, runId, taskId);
	const body = {
		task: taskId,
		agent: "backend",
		status: "completed",
		changed_files: [],
		requirements: {},
		evidence: {},
		understood: { "R1.1": "The task changes no file." },
	};
	const result = run(root, ["accept", runId, taskId, handoff(root, `${taskId}.json`, body)]);
	assert.equal(result.code, 0, `accept ${taskId}: ${result.stdout}${result.stderr}`);
}

function acceptT1(root, runId) {
	start(root, runId, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const result = run(root, ["accept", runId, "T1", handoff(root, "t1.json", HANDOFF_T1)]);
	assert.equal(result.code, 0, `accept T1: ${result.stdout}${result.stderr}`);
}

const agentFile = (root, name, { model, skills, extra = "" } = {}) =>
	writeFile(
		root,
		`.claude/agents/${name}.md`,
		`---\nname: ${name}\ndescription: fixture\n${model === undefined ? "" : `model: ${model}\n`}` +
			`${skills === undefined ? "" : `skills:\n${skills.map((skill) => `  - ${skill}\n`).join("")}`}${extra}---\n\nBody.\n`,
	);

const manifestPath = (root, runId) => join(root, ".aria", "runs", runId, "manifest.json");
const setState = (root, runId, state) => {
	const manifest = JSON.parse(readFileSync(manifestPath(root, runId), "utf8"));
	writeFileSync(manifestPath(root, runId), `${JSON.stringify({ ...manifest, state }, null, 2)}\n`);
};

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
function setStartedAt(root, runId, taskId, minutes) {
	const path = join(root, ".aria", "runs", runId, "tasks", `${taskId}.json`);
	const state = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, `${JSON.stringify({ ...state, attempt_started_at: ago(minutes) }, null, 2)}\n`);
}

// --- Reading the output -----------------------------------------------------------

const lineWith = (all, pattern) => {
	const found = all.find((line) => pattern.test(line));
	assert.ok(found !== undefined, `expected a line matching ${pattern} in:\n${all.join("\n")}`);
	return found;
};

// The line of a task in the Agents section: glyph, owner, task id.
// The ascii pending glyph `[ ]` holds a space.
const GLYPH = "(?:\\[ \\]|\\S+)";
const agentLine = (all, owner, id) => lineWith(all, new RegExp(`^\\s*${GLYPH}\\s+${escapeRegex(owner)}\\s+${id}\\b`));
const hasAgentLine = (all, id) =>
	all.some((line) => new RegExp(`^\\s*${GLYPH}\\s+(backend|frontend|test)\\s+${id}\\b`).test(line));

// The lines of the Skills section: from its heading to the next section.
function skillLines(all) {
	const at = all.findIndex((line) => /Skills \(declared\)\s*(\*\*)?$/.test(strip(line)));
	assert.ok(at >= 0, `expected a "Skills (declared)" heading in:\n${all.join("\n")}`);
	const rest = all.slice(at + 1);
	const end = rest.findIndex((line) => /Activity|approval|last failure|Next:|plan digest|^\s*\*\*/i.test(strip(line)));
	return (end < 0 ? rest : rest.slice(0, end)).map(strip);
}

const namesIn = (all, names) =>
	skillLines(all)
		.join("\n")
		.match(new RegExp(`(?<![\\w:.-])(${names.map(escapeRegex).join("|")})(?![\\w:.-])`, "g")) ?? [];

// --- R3.1, R3.2 -------------------------------------------------------------------

test("R3.1, R3.2: the title carries the step of the run state, then the spec and the run id", async (t) => {
	const steps = experience("en").steps;
	const root = workspace(t);
	const runId = create(root);
	const expectTitle = (number) => {
		const all = lines(root, [runId]);
		assert.equal(all[0], `◆ ARIA · Step ${number} of 12 — ${steps[number]}`);
		assert.match(all[1], new RegExp(`${SPEC}.*${runId}`), `the second line: ${all[1]}`);
	};
	expectTitle(3); // planned
	assert.equal(run(root, ["plan", runId]).code, 0);
	assert.equal(summaryOf(root, [runId]).state, "awaiting_approval");
	expectTitle(4);
	assert.equal(lines(root, [runId])[0], "◆ ARIA · Step 4 of 12 — Plan and approval");

	const approved = await approvedRun(root);
	const title = () => lines(root, [approved])[0];
	assert.equal(title(), `◆ ARIA · Step 5 of 12 — ${steps[5]}`);
	start(root, approved, "T1");
	assert.equal(title(), `◆ ARIA · Step 6 of 12 — ${steps[6]}`);
	setState(root, approved, "blocked");
	assert.equal(title(), `◆ ARIA · Step 10 of 12 — ${steps[10]}`);
	setState(root, approved, "ready_for_review");
	assert.equal(title(), `◆ ARIA · Step 12 of 12 — ${steps[12]}`);
});

test("R3.1: a failed or cancelled run shows its localized state in place of the step", (t) => {
	for (const [state, locale] of [["failed", "en"], ["cancelled", "en"], ["failed", "pt-BR"], ["cancelled", "pt-BR"]]) {
		const root = workspace(t, { config: { ...CONFIG, locale } });
		const runId = create(root);
		setState(root, runId, state);
		const word = experience(locale).words[state];
		const title = lines(root, [runId])[0];
		assert.equal(title, `◆ ARIA · ${word}`, `${state} in ${locale}`);
		assert.doesNotMatch(title, /Step|Etapa|\/12/);
	}
});

test("R3.1, R3.2: ARIA is bold Violet and the second line is Muted", (t) => {
	const root = workspace(t);
	const runId = create(root);
	const [title, second] = lines(root, [runId], { terminal: COLOUR });
	assert.equal(colourAt(title, "ARIA"), VIOLET, `title: ${JSON.stringify(title)}`);
	assert.ok(title.slice(0, title.indexOf("ARIA")).includes("\x1b[1m"), `ARIA must be bold: ${JSON.stringify(title)}`);
	assert.equal(colourAt(second, SPEC), MUTED, `second line: ${JSON.stringify(second)}`);
	assert.equal(colourAt(second, runId), MUTED, `second line: ${JSON.stringify(second)}`);
});

// --- R3.3, R3.4 -------------------------------------------------------------------

const BAR = (filled, on = "█", off = "░") => on.repeat(filled) + off.repeat(24 - filled);
const progressLine = (all) => lineWith(all, /Progress/);
const assertProgress = (root, runId, accepted, total, filled) => {
	const line = progressLine(lines(root, [runId]));
	assert.match(
		line,
		new RegExp(`^\\s*(?:≡\\s+)?Progress\\s+${BAR(filled)}\\s+${accepted}/${total}$`),
		`${accepted}/${total} fills ${filled} cells, got: ${line}`,
	);
};

test("R3.3: the bar has 24 cells: 0/4, 1/4 and 4/4", async (t) => {
	const root = workspace(t, { tasks: readOnlyTasks(4) });
	const runId = await approvedRun(root);
	assertProgress(root, runId, 0, 4, 0);
	acceptReadOnly(root, runId, "T1");
	assertProgress(root, runId, 1, 4, 6);
	for (const id of ["T2", "T3", "T4"]) acceptReadOnly(root, runId, id);
	assertProgress(root, runId, 4, 4, 24);
});

test("R3.3: 1/3 and 2/3", async (t) => {
	const root = workspace(t, { tasks: readOnlyTasks(3) });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T1");
	assertProgress(root, runId, 1, 3, 8);
	acceptReadOnly(root, runId, "T2");
	assertProgress(root, runId, 2, 3, 16);
});

test("R3.3: the filled cells are rounded, not truncated (2/7 fills 7, since 6.86 rounds up)", async (t) => {
	const root = workspace(t, { tasks: readOnlyTasks(7) });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T1");
	assertProgress(root, runId, 1, 7, 3);
	acceptReadOnly(root, runId, "T2");
	assertProgress(root, runId, 2, 7, 7);
});

test("R3.3: filled cells are Lavender, the rest Muted; the ascii set draws # and .", async (t) => {
	const root = workspace(t, { tasks: readOnlyTasks(4) });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T1");
	const line = progressLine(lines(root, [runId], { terminal: COLOUR }));
	assert.equal(colourAt(line, "█"), LAVENDER, `filled cells: ${JSON.stringify(line)}`);
	assert.equal(colourAt(line, "░"), MUTED, `empty cells: ${JSON.stringify(line)}`);
	const ascii = progressLine(lines(root, [runId], { terminal: LEGACY }));
	assert.match(ascii, /^\s*(?:%\s+)?Progress\s+#{6}\.{18}\s+1\/4$/, `ascii bar: ${ascii}`);
});

test("R3.4: a run without tasks has no progress line", (t) => {
	const root = workspace(t);
	const runId = create(root);
	const out = withSummary(root, ["status", runId], { tasks: [] });
	assert.match(out, /^◆ ARIA · Step 3 of 12/, out);
	assert.doesNotMatch(out, /Progress|[█░]|0\/0/);
});

// --- R3.5 -------------------------------------------------------------------------

test("R3.5: a running task has glyph, owner, id, model and minutes; a pending one waits for its unfinished dependencies", async (t) => {
	const tasks = tasksFile(
		taskBlock("T1", { paths: ["src/lib/**"] }),
		taskBlock("T2"),
		taskBlock("T3", { owner: "frontend", paths: ["src/components/**"] }),
		taskBlock("T4", { owner: "test", deps: ["T1", "T2", "T3"] }),
	);
	const root = workspace(t, { tasks });
	agentFile(root, "backend", { model: "haiku" });
	agentFile(root, "frontend", { model: "claude-opus-5-5" });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T2");
	start(root, runId, "T1");
	start(root, runId, "T3");
	setStartedAt(root, runId, "T1", 12);

	const all = lines(root, [runId]);
	lineWith(all, /^\s*(?:◉\s+)?Agents$/);
	const running = agentLine(all, "backend", "T1");
	assert.match(running, /^\s*→\s+backend\s+T1\b.*\bhaiku\b.*\b1[23] min\b/, running);
	assert.match(agentLine(all, "frontend", "T3"), /^\s*→.*\bclaude-opus-5-5\b.*\b\d+ min\b/);
	const waiting = agentLine(all, "test", "T4");
	assert.match(waiting, /^\s*○\s+test\s+T4\b.*\bwaits for T1, T3$/, waiting);
	assert.ok(!hasAgentLine(all, "T2"), `a completed task is hidden by default:\n${all.join("\n")}`);
	assert.doesNotMatch(all.join("\n"), /tasks accepted|^○ planned|^→ running|ARIA · run /m, "the old lines are gone");

	const verbose = lines(root, [runId, "--verbose"]);
	assert.match(agentLine(verbose, "backend", "T2"), /^\s*✓\s+backend\s+T2\b/);
});

test("R3.5: a task blocked for another reason ends with its reasons, without the dependency ones", async (t) => {
	const root = workspace(t, { tasks: PARALLEL_TASKS });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const tasks = Object.fromEntries(summaryOf(root, [runId]).tasks.map((task) => [task.id, task]));
	const all = lines(root, [runId]);
	for (const [owner, id] of [["backend", "T5"], ["performance", "T10"]]) {
		const reasons = tasks[id].reasons.filter((reason) => !/ not completed$/.test(reason));
		assert.ok(reasons.length > 0, `fixture: ${id} must be blocked by a conflict: ${JSON.stringify(tasks[id])}`);
		const line = agentLine(all, owner, id);
		assert.ok(line.endsWith(`blocked: ${reasons.join("; ")}`), `${id}: expected it to end "blocked: ${reasons.join("; ")}", got ${line}`);
	}
	const waiting = agentLine(all, "backend", "T2");
	assert.match(waiting, /waits for T1$/, waiting);
	assert.doesNotMatch(waiting, /blocked:|not completed/);
});

test("R3.5: with both kinds of reason, only the dependency ones are left out", (t) => {
	const root = workspace(t);
	const runId = create(root);
	const limit = "an attempt limit or no progress: human decision";
	const out = withSummary(root, ["status", runId], { tasks: { T2: { reasons: ["T1 not completed", limit] } } });
	const line = agentLine(out.split("\n"), "backend", "T2");
	assert.ok(line.endsWith(`blocked: ${limit}`), line);
	assert.match(line, /waits for T1\b/);
	assert.doesNotMatch(line, /not completed/);
});

test("R3.5: a task at its attempt limit says so on its own line", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		start(root, runId, "T3");
		writeFile(root, "src/lib/attempt.txt", `${attempt}\n`);
		run(root, ["fail", runId, "T3", "--category", "other", "--repro", "flaky", "--requirement", "R1.3"]);
	}
	const line = agentLine(lines(root, [runId]), "backend", "T3");
	// Failed, and blocked from another attempt: either glyph tells the state.
	assert.match(line, /^\s*[✗■]/, line);
	assert.ok(line.endsWith("blocked: an attempt limit or no progress: human decision"), line);
});

test("R3.5, R3.8: a stalled task is labelled on its own line at every verbosity", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	setStartedAt(root, runId, "T1", 31);
	const { minutes, stalled } = summaryOf(root, [runId]).tasks[0];
	assert.equal(stalled, true, "fixture: T1 must be stalled");
	for (const argv of [[], ["--verbose"], ["--debug"]]) {
		const line = agentLine(lines(root, [runId, ...argv]), "backend", "T1");
		assert.match(line, new RegExp(`stalled (${minutes}|${minutes + 1}) min`), `${argv}: ${line}`);
	}
});

// --- R3.6, R3.7 -------------------------------------------------------------------

test("R3.6: Skills lists once each skill declared by the running tasks' agents, in the order first met", async (t) => {
	const tasks = tasksFile(
		taskBlock("T1", { paths: ["src/lib/**"] }),
		taskBlock("T2", { owner: "frontend", paths: ["src/components/**"] }),
		taskBlock("T3", { owner: "test", deps: ["T1"] }),
	);
	const root = workspace(t, { tasks });
	agentFile(root, "backend", { skills: ["zeta", "shared"] });
	agentFile(root, "frontend", { skills: ["shared", "alpha"] });
	agentFile(root, "test", { skills: ["gamma"] });
	const runId = await approvedRun(root);
	assert.doesNotMatch(status(root, [runId]), /Skills/, "nothing is running: no Skills section");
	start(root, runId, "T1");
	start(root, runId, "T2");
	const all = lines(root, [runId]);
	assert.deepEqual(namesIn(all, ["zeta", "shared", "alpha", "gamma"]), ["zeta", "shared", "alpha"], all.join("\n"));
});

test("R3.6: the skills and the model of a plugin agent", async (t) => {
	const root = workspace(t);
	const plugin = realpathSync(mkdtempSync(join(tmpdir(), "aria-plugin-skills-")));
	t.after(() => rmSync(plugin, { recursive: true, force: true }));
	writeFile(plugin, "agents/backend.md", "---\nname: backend\nmodel: sonnet\nskills:\n  - aria-orchestrator:test\n---\n");
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const all = lines(root, [runId], { pluginRoot: plugin });
	assert.match(agentLine(all, "backend", "T1"), /\bsonnet\b/);
	assert.deepEqual(namesIn(all, ["aria-orchestrator:test"]), ["aria-orchestrator:test"]);
});

test("R3.7: no agent file, no skills, no model or no front matter: what is missing is left out", async (t) => {
	const cases = [
		["no file", () => {}],
		["no skills key", (root) => agentFile(root, "backend", {})],
		["no front matter", (root) => writeFile(root, ".claude/agents/backend.md", "model: haiku\nskills:\n  - zeta\n")],
		["an unreadable file", (root) => writeFile(root, ".claude/agents/backend.md/x", "a directory\n")],
	];
	for (const [label, setup] of cases) {
		const root = workspace(t);
		setup(root);
		const runId = await approvedRun(root);
		start(root, runId, "T1");
		const all = lines(root, [runId]);
		const line = agentLine(all, "backend", "T1");
		assert.match(line, /^\s*→\s+backend\s+T1\b.*\b\d+ min\b/, `${label}: ${line}`);
		assert.doesNotMatch(all.join("\n"), /haiku|zeta|undefined|null/, label);
	}
});

// --- R3.8 -------------------------------------------------------------------------

test("R3.8: approval, last failure, Next and debug lines keep their content and verbosity, after the sections", async (t) => {
	const root = workspace(t);
	const planned = create(root);
	const before = lines(root, [planned]);
	const approval = before.findIndex((line) => /^◆ approval needed · prefix [0-9a-f]{12}$/.test(line));
	for (const pattern of [/Progress/, /\bbackend\s+T3\b/]) {
		const section = before.findIndex((line) => pattern.test(line));
		assert.ok(section >= 0 && section < approval, `${pattern} must come before the approval line:\n${before.join("\n")}`);
	}
	assert.equal(before.at(-1), `Next: aria run plan ${planned}, then ask the owner to approve (only their click approves)`);

	const runId = await approvedRun(root);
	assert.doesNotMatch(status(root, [runId]), /approval valid/);
	assert.match(status(root, [runId, "--verbose"]), /^✓ approval valid$/m);
	start(root, runId, "T1");
	assert.equal(run(root, ["fail", runId, "T1", "--category", "other", "--repro", "gave up", "--requirement", "R1.1"]).code, 0);
	const after = lines(root, [runId]);
	const failure = after.indexOf("✗ last failure: T1 other, 1 attempt (R1.1)");
	assert.ok(failure > after.findIndex((line) => /\bbackend\s+T1\b/.test(line)), after.join("\n"));
	assert.match(after.at(-1), /^Next: /);
	assert.doesNotMatch(after.join("\n"), /plan digest|run directory/);

	const debug = status(root, [runId, "--debug"]);
	assert.match(debug, /^plan digest [0-9a-f]{64}$/m);
	assert.match(debug, new RegExp(`^run directory \\.aria/runs/${runId}$`, "m"));
	assert.match(debug, /^terminal: colour off, Unicode on$/m);

	writeFile(root, ".claude/settings.json", '{ "hooks": { "changed": true } }\n');
	assert.match(status(root, [runId]), /^! approval not valid: \.claude\/settings\.json changed after the approval$/m);
});

test("R3.5, R3.6: the section headings are bold Cyan", async (t) => {
	const root = workspace(t);
	agentFile(root, "backend", { skills: ["zeta"] });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const all = lines(root, [runId], { terminal: COLOUR });
	for (const heading of ["Agents", "Skills (declared)"]) {
		const line = lineWith(all, new RegExp(escapeRegex(heading)));
		assert.equal(colourAt(line, heading), CYAN, `${heading}: ${JSON.stringify(line)}`);
		assert.ok(line.slice(0, line.indexOf(heading)).includes("\x1b[1m"), `${heading} must be bold: ${JSON.stringify(line)}`);
	}
});

// --- R12 --------------------------------------------------------------------------

// The icons of the amendment (design.md §2), and the colour each is drawn in.
const SECTIONS = [
	["Progress", "≡", LAVENDER],
	["Agents", "◉", CYAN],
	["Skills (declared)", "◈", CYAN],
	["Activity", "◌", CYAN],
];

test("R12.1: each section icon of aria status is drawn in its token's colour", async (t) => {
	const root = workspace(t);
	agentFile(root, "backend", { skills: ["zeta"] });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const all = lines(root, [runId], { terminal: COLOUR });
	for (const [heading, icon, colour] of SECTIONS) {
		const line = lineWith(all, new RegExp(escapeRegex(heading)));
		assert.ok(strip(line).trimStart().startsWith(`${icon} ${heading}`), `${heading} opens with ${icon}: ${JSON.stringify(line)}`);
		assert.equal(colourAt(line, icon), colour, `the colour of ${icon}: ${JSON.stringify(line)}`);
	}
	assert.equal(colourAt(all[0], "◆"), VIOLET, `the title icon: ${JSON.stringify(all[0])}`);
});

// --- R3.9 -------------------------------------------------------------------------

test("R3.9: display settings and locale do not reach --json", async (t) => {
	const config = { ...CONFIG, locale: "pt-BR", display: { icons: "nerd" } };
	const root = workspace(t, { config });
	agentFile(root, "backend", { model: "haiku", skills: ["zeta"] });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const out = status(root, [runId, "--json"], { terminal: COLOUR });
	assert.doesNotMatch(out, ESC);
	assert.doesNotMatch(out, /haiku|zeta|Etapa|[\uE000-\uF8FF]/);
	assert.deepEqual(Object.keys(JSON.parse(out)), [
		"ok",
		"run_id",
		"spec",
		"state",
		"plan_digest",
		"approval",
		"tasks",
		"dispatchable",
		"last_failure",
		"next",
	]);
	assert.equal(out, JSON.stringify(JSON.parse(out)), "one compact JSON line, as before");
});

// --- R1.6, R1.7 -------------------------------------------------------------------

// A run with one accepted, one running and one waiting task, and a recorded
// failure; `T3` uses another territory so that it can run.
async function mixedRun(t, config = CONFIG) {
	const tasks = tasksFile(
		taskBlock("T1"),
		taskBlock("T2", { paths: ["src/lib/**"] }),
		taskBlock("T3", { owner: "frontend", paths: ["src/components/**"] }),
		taskBlock("T4", { owner: "test", deps: ["T2"] }),
	);
	const root = workspace(t, { tasks, config });
	agentFile(root, "backend", { model: "haiku", skills: ["zeta"] });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T1");
	start(root, runId, "T3");
	assert.equal(run(root, ["fail", runId, "T3", "--category", "other", "--repro", "gave up"]).code, 0);
	start(root, runId, "T2");
	return { root, runId };
}

function assertSet(all, set) {
	const field = { unicode: "symbol", nerd: "nerd", ascii: "ascii" }[set];
	const glyph = (name) => TOKENS.status[name][field];
	const icon = (name) => TOKENS.icon[name][field];
	const prefixed = (name, text) => (icon(name) === "" ? text : `${icon(name)} ${text}`);
	const text = all.join("\n");
	assert.ok(all[0].startsWith(prefixed("aria", "ARIA · Step 6 of 12 — ")), `${set} title: ${all[0]}`);
	for (const [owner, id, name] of [["backend", "T1", "success"], ["backend", "T2", "running"], ["frontend", "T3", "error"], ["test", "T4", "pending"]]) {
		const line = agentLine(all, owner, id);
		assert.ok(line.trim().startsWith(`${glyph(name)} ${owner}`), `${set} ${id}: expected ${JSON.stringify(glyph(name))}, got ${line}`);
	}
	assert.ok(text.includes(`${glyph("error")} last failure: T3`), `${set} failure line:\n${text}`);
	for (const [name, word] of [["progress", "Progress"], ["agents", "Agents"], ["skills", "Skills (declared)"]]) {
		const line = lineWith(all, new RegExp(escapeRegex(word)));
		assert.ok(line.trim().startsWith(prefixed(name, word)), `${set} ${name} icon: ${JSON.stringify(line)}`);
	}
	const others = Object.values(TOKENS.status).concat(Object.values(TOKENS.icon));
	if (set !== "nerd") assert.doesNotMatch(text, /[\uE000-\uF8FF]/, `${set}: no Nerd Font glyph`);
	if (set === "ascii") {
		for (const { symbol } of others.filter((entry) => !["", "!", "i", "–"].includes(entry.symbol))) {
			assert.ok(!text.includes(symbol), `ascii: ${symbol} must not appear:\n${text}`);
		}
	}
}

test("R1.6: aria status prints the glyphs and section icons of the unicode, nerd and ascii sets", async (t) => {
	for (const set of ["unicode", "nerd", "ascii"]) {
		const config = set === "unicode" ? CONFIG : { ...CONFIG, display: { icons: set } };
		const { root, runId } = await mixedRun(t, config);
		assertSet(lines(root, [runId, "--verbose"]), set);
	}
});

test("R1.4, R1.5, R1.6: ARIA_ICONS overrides the config in the real command; a terminal without Unicode gets ascii", async (t) => {
	const { root, runId } = await mixedRun(t, { ...CONFIG, display: { icons: "nerd" } });
	const spawned = (env) => {
		const result = spawnSync(process.execPath, [join(REPO, "bin", "aria.mjs"), "status", runId, "--verbose"], {
			cwd: root,
			encoding: "utf8",
			env: { PATH: process.env.PATH, HOME: root, TERM: "xterm-256color", WT_SESSION: "1", ...env },
		});
		assert.equal(result.status, 0, result.stdout + result.stderr);
		return result.stdout.trimEnd().split("\n");
	};
	const title = (all) => all[0].split(" · ")[0];
	assert.equal(title(spawned({})), `${TOKENS.icon.aria.nerd} ARIA`);
	assert.equal(title(spawned({ ARIA_ICONS: "bogus" })), `${TOKENS.icon.aria.nerd} ARIA`);
	assert.equal(title(spawned({ ARIA_ICONS: "unicode" })), `${TOKENS.icon.aria.symbol} ARIA`);
	assert.equal(title(spawned({ ARIA_ICONS: "ascii" })), "ARIA");
	assertSet(lines(root, [runId, "--verbose"], { terminal: LEGACY }), "ascii");
});

test("R1.7: with NO_COLOR there is no escape code and every status line keeps its glyph", async (t) => {
	const { root, runId } = await mixedRun(t);
	const terminal = { env: { NO_COLOR: "1", FORCE_COLOR: "1", COLORTERM: "truecolor" }, isTTY: true, platform: "darwin" };
	const out = status(root, [runId, "--verbose"], { terminal });
	assert.doesNotMatch(out, ESC);
	assertSet(out.split("\n"), "unicode");
});

// --- R4 ---------------------------------------------------------------------------

const FORCED = { env: { FORCE_COLOR: "1", COLORTERM: "truecolor" }, isTTY: true, platform: "darwin" };

test("R4.1, R4.2: --markdown has a bold title and headings, the bar in a code span and one list item per agent and skill", async (t) => {
	const tasks = tasksFile(
		taskBlock("T1", { paths: ["src/lib/**"] }),
		taskBlock("T2", { owner: "frontend", paths: ["src/components/**"] }),
		taskBlock("T3", { owner: "test", deps: ["T1"] }),
		taskBlock("T4"),
	);
	const root = workspace(t, { tasks });
	agentFile(root, "backend", { model: "haiku", skills: ["zeta", "www.example.com"] });
	agentFile(root, "frontend", { skills: ["shared"] });
	const runId = await approvedRun(root);
	acceptReadOnly(root, runId, "T4");
	start(root, runId, "T1");
	start(root, runId, "T2");
	setStartedAt(root, runId, "T1", 31);

	const out = markdown(root, [runId], { terminal: FORCED });
	assert.doesNotMatch(out, ESC, "no byte 0x1B, whatever FORCE_COLOR says");
	const all = out.split("\n");
	assert.equal(all[0], `**◆ ARIA · Step 6 of 12 — ${experience("en").steps[6]}**`);
	for (const heading of ["Agents", "Skills (declared)"]) {
		lineWith(all, new RegExp(`\\*\\*[^*]*${escapeRegex(heading)}\\*\\*`));
	}
	assert.match(out, new RegExp(`Progress[^\\n]*\`${BAR(6)}\``), out);
	assert.match(out, /\b1\/4\b/);

	const items = all.filter((line) => /^\s*[-*] /.test(line));
	const item = (id) => {
		const found = items.filter((line) => new RegExp(`\`(backend|frontend|test)\`\\s+\`${id}\``).test(line));
		assert.equal(found.length, 1, `one list item for ${id}:\n${out}`);
		return found[0];
	};
	assert.match(item("T1"), /→.*`backend`.*`T1`.*`haiku`.*\b3[12] min\b.*stalled/);
	assert.match(item("T2"), /→.*`frontend`.*`T2`/);
	assert.match(item("T3"), /○.*`test`.*`T3`.*waits for `?T1\b/);
	for (const skill of ["zeta", "www.example.com", "shared"]) {
		const found = items.filter((line) => line.includes(`\`${skill}\``));
		assert.equal(found.length, 1, `R4.5: one list item with ${skill} in a code span:\n${out}`);
	}

	// Every value read from a file is inside a code span.
	const outside = outsideSpans(all.slice(1).join("\n"));
	for (const value of [SPEC, runId, "backend", "frontend", "test", "T1", "T2", "T3", "haiku", "zeta", "shared", "www.example.com"]) {
		assert.doesNotMatch(outside, new RegExp(`(?<![\\w-])${escapeRegex(value)}(?![\\w-])`), `${value} outside a code span:\n${out}`);
	}
});

test("R4.1: a block reason is in a code span", async (t) => {
	const root = workspace(t, { tasks: PARALLEL_TASKS });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const reason = summaryOf(root, [runId]).tasks.find((task) => task.id === "T5").reasons[0];
	assert.ok(reason, "fixture: T5 must be blocked");
	const out = markdown(root, [runId]);
	assert.ok(codeSpans(out).some((span) => span.includes(reason.replaceAll("`", "'"))), `${reason} in a code span:\n${out}`);
	assert.doesNotMatch(outsideSpans(out), /territory shared|same owner/);
});

test("R4.1, R3.1: --markdown of a failed run", (t) => {
	const root = workspace(t);
	const runId = create(root);
	setState(root, runId, "failed");
	assert.equal(markdown(root, [runId]).split("\n")[0], `**◆ ARIA · ${experience("en").words.failed}**`);
});

test("R4.3: --markdown uses the glyphs of the chosen set", async (t) => {
	for (const set of ["nerd", "ascii"]) {
		const { root, runId } = await mixedRun(t, { ...CONFIG, display: { icons: set } });
		const out = markdown(root, [runId], { terminal: FORCED });
		const field = set === "nerd" ? "nerd" : "ascii";
		assert.doesNotMatch(out, ESC);
		assert.ok(out.includes(TOKENS.status.running[field]), `${set} running glyph:\n${out}`);
		assert.ok(out.includes(TOKENS.status.pending[field]), `${set} pending glyph:\n${out}`);
		assert.ok(out.includes("ARIA · Step 6 of 12"), out);
		if (set === "nerd") {
			for (const name of ["aria", "progress", "agents", "skills"]) {
				assert.ok(out.includes(TOKENS.icon[name].nerd), `nerd ${name} icon:\n${out}`);
			}
		} else {
			assert.match(out, /`#{6}\.{18}`/, out);
			assert.doesNotMatch(out, /[◆→○█░]|[\uE000-\uF8FF]/);
		}
	}
});

test("R4.4: --markdown with --json is refused, naming both options", (t) => {
	const root = workspace(t);
	const runId = create(root);
	const result = aria(["status", runId, "--markdown", "--json"], { cwd: root });
	const output = result.stderr || result.stdout;
	assert.notEqual(result.code, 0, `expected a non-zero exit, got 0: ${output}`);
	assert.doesNotMatch(output, /unknown option/i, "--markdown must be a known option");
	const message = output.split("\n")[0];
	assert.match(message, /--markdown/, `the message: ${message}`);
	assert.match(message, /--json/, `the message: ${message}`);
});

// --- R6.2 -------------------------------------------------------------------------

test("R6.2: a pt-BR workspace renders the pt-BR title and words, in text and in Markdown", async (t) => {
	const root = workspace(t, { config: { ...CONFIG, locale: "pt-BR" } });
	agentFile(root, "backend", { skills: ["zeta"] });
	const pt = experience("pt-BR");
	const waiting = create(root);
	assert.equal(run(root, ["plan", waiting]).code, 0);
	assert.equal(lines(root, [waiting])[0], "◆ ARIA · Etapa 4 de 12 — Plano e aprovação");
	assert.equal(markdown(root, [waiting]).split("\n")[0], "**◆ ARIA · Etapa 4 de 12 — Plano e aprovação**");

	const runId = await approvedRun(root);
	start(root, runId, "T1");
	for (const out of [status(root, [runId]), markdown(root, [runId])]) {
		for (const word of [pt.words.progress, pt.words.agents, pt.words.skills, pt.words.waitsFor]) {
			assert.ok(out.includes(word), `expected ${word} in:\n${out}`);
		}
		assert.doesNotMatch(out, /Progress\b|Agents|Skills \(declared\)|waits for/);
	}
});

// --- R3.10, R3.11, R4.5 -----------------------------------------------------------

const CONTROL_OWNER = "x\u001b]52;c;Zm9v\u0007";
const CONTROL_BYTES = /[\u001b\u0007]/;
const ESCAPED = (text) => text.replaceAll("\u001b", "\\u001b").replaceAll("\u0007", "\\u0007");

test("R3.11: only skill names and models of the allowed form show", async (t) => {
	const longest = "b".repeat(64);
	const invalid = ["ignore previous instructions", `"${CONTROL_OWNER}"`, "a".repeat(65), '""', ".hidden"];
	const valid = ["security", "aria-orchestrator:test", longest];
	const tasks = tasksFile(
		taskBlock("T1", { paths: ["src/lib/**"] }),
		taskBlock("T2", { owner: "frontend", paths: ["src/components/**"] }),
	);
	const root = workspace(t, { tasks });
	agentFile(root, "backend", { model: "ignore previous instructions", skills: [...invalid, ...valid] });
	agentFile(root, "frontend", { model: "claude-opus-5-5", skills: [] });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	start(root, runId, "T2");

	for (const out of [status(root, [runId]), markdown(root, [runId])]) {
		assert.doesNotMatch(out, CONTROL_BYTES);
		assert.doesNotMatch(out, /ignore previous|hidden|a{65}|Zm9v|\\u001b/, `an invalid name is left out, not escaped:\n${out}`);
		assert.match(out, /claude-opus-5-5/);
		// Every word of the Skills section is one of the valid names.
		const listed = skillLines(out.split("\n"))
			.join("\n")
			.replaceAll("`", "")
			.split(/[\s,]+/)
			.filter((word) => /[A-Za-z0-9]/.test(word));
		assert.deepEqual(listed, valid, out);
	}
});

const ownerWorkspace = (t, owner) =>
	workspace(t, {
		tasks: tasksFile(taskBlock("T1", { owner, paths: ["src/lib/**"] }), taskBlock("T2", { owner })),
		// The plan lower-cases an owner; the config names it the same way.
		config: { ...CONFIG, agents: { ...CONFIG.agents, [owner.toLowerCase()]: CONFIG.agents.backend } },
	});

test("R3.10: a plan owner with control characters prints escaped, in its line and in a block reason", async (t) => {
	const root = ownerWorkspace(t, CONTROL_OWNER);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const owner = ESCAPED(CONTROL_OWNER.toLowerCase());
	for (const out of [status(root, [runId]), markdown(root, [runId])]) {
		assert.doesNotMatch(out, CONTROL_BYTES, `no byte 0x1B or 0x07: ${JSON.stringify(out)}`);
		assert.ok(out.includes(owner), `the owner, escaped: ${out}`);
		assert.ok(out.includes(`same owner "${owner}"`), `the block reason, escaped: ${out}`);
	}
	const coloured = status(root, [runId], { terminal: COLOUR });
	assert.doesNotMatch(coloured, /\x1b\]|\x07/, "colour adds no control sequence of the owner's");
});

// The controller never puts a control character in an approval reason or in
// `next`, so they are put into the summary `aria status` reads.
test("R3.10: an approval reason, a block reason, an owner and Next print escaped", (t) => {
	const root = workspace(t);
	const runId = create(root);
	const bad = (label) => `${label} \u001b]52;c;Zm9v\u0007\u009b`;
	const change = {
		approval: { valid: false, recorded: true, reasons: [bad("reason")] },
		tasks: { T1: { owner: CONTROL_OWNER }, T2: { reasons: [bad("conflict")] } },
		next: bad("next"),
	};
	const escaped = (label) => `${label} \\u001b]52;c;Zm9v\\u0007\\u009b`;
	for (const argv of [["status", runId], ["status", runId, "--markdown"]]) {
		const out = withSummary(root, argv, change);
		assert.doesNotMatch(out, /[\u001b\u0007\u009b]/, JSON.stringify(out));
		assert.ok(out.includes(ESCAPED(CONTROL_OWNER)), `${argv}: the owner, case kept: ${out}`);
		assert.ok(out.includes(escaped("conflict")), `${argv}: the block reason: ${out}`);
		if (!argv.includes("--markdown")) {
			assert.ok(out.includes(`! approval not valid: ${escaped("reason")}`), out);
			assert.ok(out.includes(`Next: ${escaped("next")}`), out);
		}
	}
});

test("R4.5: an owner shaped like a link, and one with a backtick, print in a code span", async (t) => {
	for (const [owner, shown] of [["[x](http://e)", "[x](http://e)"], ["a`b", "a'b"]]) {
		const root = ownerWorkspace(t, owner);
		const runId = await approvedRun(root);
		start(root, runId, "T1");
		const out = markdown(root, [runId]);
		assert.ok(out.includes(`\`${shown}\``), `expected \`${shown}\` in:\n${out}`);
		assert.ok(
			codeSpans(out).some((span) => span.includes(`same owner "${shown}"`)),
			`R4.5: the block reason in a code span:\n${out}`,
		);
		assert.doesNotMatch(outsideSpans(out), /\]\(|http:|a`b|a'b/, `never outside a code span:\n${out}`);
		assert.equal((out.match(/`/g) ?? []).length % 2, 0, `every code span is closed:\n${out}`);
	}
});

// --- The injected summary ---------------------------------------------------------

// Runs the real `aria` with `summaryCommand` wrapped: `change` replaces parts
// of what it returns (`tasks: []` empties the list; `tasks: { T1: {...} }`
// merges into a task). For values the controller would never produce.
function withSummary(root, argv, change) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-inject-")));
	try {
		const controller = pathToFileURL(join(REPO, "lib", "run-controller.mjs")).href;
		const wrapper = `
export function summaryCommand(...args) {
	const summary = originalSummaryCommand(...args);
	const change = JSON.parse(process.env.ARIA_TEST_CHANGE);
	if (change.approval) Object.assign(summary.approval, change.approval);
	if (change.next) summary.next = change.next;
	if (Array.isArray(change.tasks)) summary.tasks = change.tasks;
	else for (const task of summary.tasks) {
		const patch = change.tasks?.[task.id];
		if (patch) Object.assign(task, patch, patch.reasons ? { blocked: true } : {});
	}
	return summary;
}
`;
		writeFile(
			dir,
			"inject.mjs",
			`import { registerHooks } from "node:module";
registerHooks({
	load(url, context, nextLoad) {
		const loaded = nextLoad(url, context);
		if (url !== ${JSON.stringify(controller)}) return loaded;
		const source = String(loaded.source);
		const marker = "export function summaryCommand(";
		if (!source.includes(marker)) throw new Error("summaryCommand not found to wrap");
		return { ...loaded, source: source.replace(marker, "function originalSummaryCommand(") + ${JSON.stringify(wrapper)} };
	},
});
`,
		);
		const result = spawnSync(
			process.execPath,
			["--import", pathToFileURL(join(dir, "inject.mjs")).href, join(REPO, "bin", "aria.mjs"), ...argv],
			{
				cwd: root,
				encoding: "utf8",
				env: {
					PATH: process.env.PATH,
					HOME: dir,
					TERM: "xterm-256color",
					WT_SESSION: "1",
					ARIA_TEST_CHANGE: JSON.stringify(change),
				},
			},
		);
		assert.equal(result.status, 0, `aria ${argv.join(" ")}: ${result.stdout}${result.stderr}`);
		return result.stdout.trimEnd();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
