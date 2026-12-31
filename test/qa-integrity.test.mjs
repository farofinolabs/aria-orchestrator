// Spec 0032: what keeps a QA loop honest (findings SEC-0032-R2-1 to R2-4): two
// fixes accepted at the same time, changes that no task made, a fix of an
// earlier batch edited later, and globs that hide an environment file. Each
// test names the R#.# it proves.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { decide } from "../hooks/tool-guard.mjs";
import { PLUGIN, approvedRun, handoff, run } from "./helpers/run-cli.mjs";
import { SPEC, createWorkspace, git, workspace, writeFile } from "./helpers/workspace.mjs";

const BIN = join(import.meta.dirname, "..", "bin", "aria.mjs");
const show = (value) => JSON.stringify(value);

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA integrity fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
- **R1.2** The cart page lists the items.
- **R1.3** Totals are stored with a database constraint.
`;

const SCENARIOS = {
	S1: { criterion: "R1.1", expected: "the order page shows the total", path: "src/lib/new.txt" },
	S2: { criterion: "R1.2", expected: "the cart page lists the items", path: "src/app/page.txt" },
};

const EXISTING_TEST = "e2e/qa/old.test.txt";
const PAGE = "src/app/page.txt";
const EXTRA = "src/lib/extra.txt";

const TASK = {
	T3: ["backend", ["R1.3"], [], "suite"],
	T1: ["backend", ["R1.1", "R1.3"], ["src/lib/**"], "check"],
	T2: ["frontend", ["R1.2"], ["src/app/**"], "check"],
	T8: ["test", ["R1.1", "R1.2"], ["e2e/qa/**"], "check"],
	T9: ["backend", ["R1.1"], ["src/lib/**"], "fix9"],
	T10: ["frontend", ["R1.2"], ["src/app/**"], "fix10"],
};
const DEPENDS = { T3: "", T1: "T3", T2: "", T8: "T1, T2, T3", T9: "T8", T10: "T8, T1" };

const TASKS_MD = `# Tasks - QA integrity fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${Object.entries(TASK)
	.map(([id, [owner, requirements, paths, check]]) => {
		const allowed = paths.length === 0 ? "allowed_paths: []" : `allowed_paths:\n${paths.map((path) => `    - ${path}`).join("\n")}`;
		return `- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements.join(", ")}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${DEPENDS[id]}]
  ${allowed}
  verification:
    - node tools/${check}.mjs
  \`\`\`
`;
	})
	.join("\n")}
## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
scenarios:
  - S1: R1.1 | ${SCENARIOS.S1.expected}
  - S2: R1.2 | ${SCENARIOS.S2.expected}
not_observable:
  - R1.3: a database constraint, not visible from outside
test_task: T8
fix_tasks: [T9, T10]
\`\`\`
`;

const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};

async function until(what, condition) {
	const end = Date.now() + 10_000;
	while (!condition()) {
		assert.ok(Date.now() < end, `timed out waiting for ${what}`);
		await sleep(20);
	}
}

// The check of a fix task. Only when the test arms the meeting, it waits for the
// check of the other fix, so both accepts are in their verification at once.
// Both leave at the same instant. It gives up after five seconds and passes, so
// accepts that are serialised never deadlock.
const meeting = (scratch, own, other) => `import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const dir = ${show(scratch)};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (existsSync(dir + "/armed")) {
	writeFileSync(dir + "/in-${own}", "x");
	const end = Date.now() + 5000;
	while (!existsSync(dir + "/go") && Date.now() < end) {
		if (${own} === 9 && existsSync(dir + "/in-${other}")) {
			writeFileSync(dir + "/go.tmp", String(Date.now() + 300));
			renameSync(dir + "/go.tmp", dir + "/go");
		}
		await wait(5);
	}
	if (existsSync(dir + "/go")) await wait(Math.max(0, Number(readFileSync(dir + "/go", "utf8")) - Date.now()));
}
`;

// `suiteBreaks` makes the whole suite of T3 fail when the new files of both
// fixes are in one tree, which no check of a single fix looks at.
function fixture(t, { suiteBreaks = false } = {}) {
	const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-qa-integrity-")));
	const pidsFile = join(scratch, "pids");
	const home = join(scratch, "home");
	const claude = join(scratch, "claude");
	mkdirSync(home);
	mkdirSync(claude);
	const previous = process.env.CLAUDE_CONFIG_DIR;
	process.env.CLAUDE_CONFIG_DIR = claude;
	t.after(() => {
		if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
		else process.env.CLAUDE_CONFIG_DIR = previous;
	});
	const pids = () => (existsSync(pidsFile) ? readFileSync(pidsFile, "utf8").split(/\s+/).filter(Boolean).map(Number) : []);
	t.after(() => {
		for (const pid of pids()) {
			if (alive(pid)) process.kill(pid, "SIGKILL");
		}
		rmSync(scratch, { recursive: true, force: true });
	});
	const root = workspace(t, { tasks: TASKS_MD });
	const script = (name, text) => writeFile(root, `tools/${name}.mjs`, text);
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	writeFile(root, "e2e/JOURNEYS.md", "# Critical user journeys\n\n## Driving the app\n\n- Start: `node tools/app.mjs`\n");
	writeFile(root, EXISTING_TEST, "an existing test\n");
	script("app", `import { appendFileSync } from "node:fs";\nappendFileSync(${show(pidsFile)}, process.pid + "\\n");\nsetTimeout(() => process.exit(0), 45000);\n`);
	script(
		"suite",
		suiteBreaks
			? `import { existsSync } from "node:fs";\nif (existsSync(${show(EXTRA)}) && existsSync("src/app/extra.txt")) process.exit(1);\n`
			: "process.exit(0);\n",
	);
	script("fix9", meeting(scratch, 9, 10));
	script("fix10", meeting(scratch, 10, 9));
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa integrity fixture"]);
	return { root, scratch, home, claude, pids };
}

// --- Tasks and rounds ----------------------------------------------------------

function handoffOf(f, id, changed) {
	const [agent, requirements] = TASK[id];
	const map = (value) => Object.fromEntries(requirements.map((r) => [r, value]));
	return handoff(f.root, `${id}.json`, {
		task: id,
		agent,
		status: "completed",
		changed_files: changed,
		requirements: map("ok"),
		evidence: map("node tools/check.mjs"),
		understood: map("done"),
	});
}

function start(f, id, changed) {
	const started = run(f.root, ["start", f.runId, id]);
	if (started.code === 0) {
		for (const path of changed) writeFile(f.root, path, `${id} attempt ${started.json().attempt}\n`);
	}
	return { ok: started.code === 0, out: started.stdout + started.stderr };
}

function accept(f, id, changed) {
	const result = run(f.root, ["accept", f.runId, id, handoffOf(f, id, changed)]);
	return { ok: result.code === 0, out: result.stdout + result.stderr };
}

function pass(f, id, changed = []) {
	const started = start(f, id, changed);
	assert.equal(started.ok, true, `start ${id}: ${started.out}`);
	const accepted = accept(f, id, changed);
	assert.equal(accepted.ok, true, `accept ${id}: ${accepted.out}`);
}

function commit(f) {
	git(f.root, ["add", "-A"]);
	git(f.root, ["commit", "-q", "--allow-empty", "-m", "accepted"]);
}

function qa(f, ...argv) {
	const result = spawnSync(process.execPath, [BIN, "run", "qa", ...argv, "--json"], {
		cwd: f.root,
		encoding: "utf8",
		env: { ...process.env, HOME: f.home, CLAUDE_CONFIG_DIR: f.claude },
		timeout: 30_000,
	});
	assert.equal(result.error, undefined, `aria run qa ${argv.join(" ")} did not end: ${result.error}`);
	return { ok: result.status === 0, out: result.stdout + result.stderr };
}

// One round: open, drive the app, record. Stops at the first refusal.
async function round(f, bugs = []) {
	const opened = qa(f, "start", f.runId);
	if (!opened.ok) return opened;
	const before = f.pids().length;
	const driven = qa(f, "drive", f.runId, "start");
	if (!driven.ok) return driven;
	await until("the app to start", () => f.pids().length > before);
	const report = {
		scenarios: Object.keys(SCENARIOS).map((id) => ({ id, result: bugs.includes(id) ? "failed" : "passed" })),
		findings: bugs.map((id) => ({
			scenario: id,
			criterion: SCENARIOS[id].criterion,
			expected: SCENARIOS[id].expected,
			observed: `${id} shows nothing`,
			steps: ["open the page"],
			bucket: "BUG",
			failing_path: SCENARIOS[id].path,
		})),
	};
	writeFile(f.root, ".aria/report.json", show(report));
	return qa(f, "record", f.runId, "--file", join(f.root, ".aria/report.json"));
}

// The ordinary tasks accepted and committed, a round with `bugs`, and its batch.
async function batchOpen(t, bugs, options) {
	const f = fixture(t, options);
	f.runId = await approvedRun(f.root);
	pass(f, "T3");
	pass(f, "T1", ["src/lib/new.txt"]);
	pass(f, "T2", [PAGE]);
	commit(f);
	await openBatch(f, bugs);
	return f;
}

async function openBatch(f, bugs) {
	const recorded = await round(f, bugs);
	assert.equal(recorded.ok, true, `the round with ${show(bugs)}: ${recorded.out}`);
	const routed = qa(f, "route", f.runId);
	assert.equal(routed.ok, true, `qa route: ${routed.out}`);
}

// Two clean rounds, then close: the first refusal, or null when the run closed.
async function refusalUpToClose(f) {
	for (let n = 1; n <= 2; n += 1) {
		const recorded = await round(f);
		if (!recorded.ok) return recorded.out;
	}
	const closed = run(f.root, ["close", f.runId]);
	return closed.code === 0 ? null : closed.stdout + closed.stderr;
}

// --- R3.7: two fixes of one batch ------------------------------------------------

const stateOf = (f, id) => JSON.parse(readFileSync(join(f.root, ".aria/runs", f.runId, "tasks", `${id}.json`), "utf8"));

function assertSuiteRanOnFinalTree(f, what) {
	const tree = git(f.root, ["rev-parse", "HEAD^{tree}"]);
	const observed = stateOf(f, "T3").reverified?.tree;
	assert.equal(observed, tree, `${what}: a new round opened, so T3 (no files) must be verified again on the final tree ${tree}; observed ${observed}`);
}

// Accepts in its own process, with the same plugin root as the approval.
function acceptInProcess(t, f, id, path) {
	writeFile(
		f.scratch,
		"accept.mjs",
		`import { main } from ${show(pathToFileURL(BIN).href)};
const [cwd, ...argv] = process.argv.slice(2);
process.exitCode = main(argv, { stdout: console.log, stderr: console.error }, { cwd, pluginRoot: ${show(PLUGIN)}, terminal: { env: {}, isTTY: false, platform: "darwin" } });
`,
	);
	const child = spawn(process.execPath, [join(f.scratch, "accept.mjs"), f.root, "run", "accept", f.runId, id, path, "--json"], {
		cwd: f.root,
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 60_000,
	});
	t.after(() => child.kill("SIGKILL"));
	let out = "";
	child.stdout.on("data", (chunk) => (out += chunk));
	child.stderr.on("data", (chunk) => (out += chunk));
	return new Promise((resolve, reject) => {
		child.on("error", reject);
		child.on("close", (code) => resolve({ ok: code === 0, out }));
	});
}

const FIXES = { T9: [EXTRA], T10: ["src/app/extra.txt"] };

async function acceptBothAtOnce(t, options) {
	const f = await batchOpen(t, ["S1", "S2"], options);
	pass(f, "T8");
	for (const [id, changed] of Object.entries(FIXES)) {
		const started = start(f, id, changed);
		assert.equal(started.ok, true, `start ${id}: ${started.out}`);
	}
	const handoffs = Object.entries(FIXES).map(([id, changed]) => [id, handoffOf(f, id, changed)]);
	writeFile(f.scratch, "armed", "x");
	const results = await Promise.all(handoffs.map(([id, path]) => acceptInProcess(t, f, id, path)));
	commit(f);
	return { f, results, said: results.map((result) => result.out).join("\n") };
}

test("R3.7: control, two fixes accepted one after the other: T3 is verified again and a new round opens", async (t) => {
	const f = await batchOpen(t, ["S1", "S2"]);
	pass(f, "T8");
	for (const [id, changed] of Object.entries(FIXES)) pass(f, id, changed);
	commit(f);
	const opened = qa(f, "start", f.runId);
	assert.equal(opened.ok, true, `expected a new round after the batch: ${opened.out}`);
	assertSuiteRanOnFinalTree(f, "serial accepts");
});

test("R3.7: two fixes accepted at the same time never open a round without the suite on the final tree", async (t) => {
	const { f, results, said } = await acceptBothAtOnce(t);
	assert.ok(results.some((result) => result.ok), `neither fix was accepted: ${said}`);
	if (qa(f, "start", f.runId).ok) assertSuiteRanOnFinalTree(f, "parallel accepts");
});

test("R3.7: two fixes that break the suite together, accepted at the same time, never open a round", async (t) => {
	const { f, said } = await acceptBothAtOnce(t, { suiteBreaks: true });
	const opened = qa(f, "start", f.runId);
	assert.equal(opened.ok, false, `expected no new round, the suite fails on the final tree; accepts: ${said}; qa start: ${opened.out}`);
	const closed = run(f.root, ["close", f.runId]);
	assert.equal(closed.code, 1, `expected close to refuse, it answered ${closed.code}: ${closed.stdout}`);
});

// --- R3.7, R3.9: changes that no task of the batch made --------------------------

// The batch of S1 (T8, then T9) with `tamper` applied by no task, at `when`.
// Returns the output of the first step that refused, or null when the run closed.
async function batchWith(t, when, tamper) {
	const f = await batchOpen(t, ["S1"]);
	const added = "e2e/qa/s1.test.txt";
	const steps = [
		() => start(f, "T8", [added]),
		() => accept(f, "T8", [added]),
		() => start(f, "T9", [EXTRA]),
		() => accept(f, "T9", [EXTRA]),
	];
	const at = { "before the test task": 0, "between two tasks": 2 }[when];
	for (const [index, step] of steps.entries()) {
		if (index === at) tamper?.(f.root);
		const result = step();
		if (!result.ok) return result.out;
	}
	commit(f);
	return refusalUpToClose(f);
}

test("R3.7, R3.9: control, the batch with nothing changed by another hand closes", async (t) => {
	const refusal = await batchWith(t, "before the test task", null);
	assert.equal(refusal, null, `expected the run to close, a step refused: ${refusal}`);
});

for (const when of ["before the test task", "between two tasks"]) {
	for (const [what, path, tamper] of [
		["an edit of an accepted task's file", PAGE, (root) => writeFile(root, PAGE, "edited by no task\n")],
		["the deletion of an existing test", EXISTING_TEST, (root) => rmSync(join(root, EXISTING_TEST))],
	]) {
		test(`R3.7, R3.9: ${what} by no task ${when} is refused by its path`, async (t) => {
			const refusal = await batchWith(t, when, tamper);
			assert.notEqual(refusal, null, `expected a refusal that names ${path} (${what}, ${when}); observed: the run closed`);
			assert.ok(refusal.includes(path), `expected the refusal to name ${path}, observed: ${refusal}`);
		});
	}
}

// --- R3.6: a fix of an earlier batch ---------------------------------------------

// Batch 1 accepts EXTRA for T9; batch 2 holds only T8 and T10.
async function twoBatches(t, tamper) {
	const f = await batchOpen(t, ["S1"]);
	pass(f, "T8", ["e2e/qa/s1.test.txt"]);
	pass(f, "T9", [EXTRA]);
	commit(f);
	await openBatch(f, ["S2"]);
	pass(f, "T8", ["e2e/qa/s2.test.txt"]);
	pass(f, "T10", [PAGE]);
	commit(f);
	if (tamper) {
		writeFile(f.root, EXTRA, "edited by no task\n");
		commit(f);
	}
	return refusalUpToClose(f);
}

test("R3.6: control, a fix of batch 1 that batch 2 does not hold and nobody edits lets the run close", async (t) => {
	const refusal = await twoBatches(t, false);
	assert.equal(refusal, null, `expected the run to close, a step refused: ${refusal}`);
});

test("R3.6: a file accepted by a QA fix of batch 1, edited later by no task, keeps the run from closing", async (t) => {
	const refusal = await twoBatches(t, true);
	assert.notEqual(refusal, null, `expected a refusal about ${EXTRA} of T9; observed: the run closed`);
	assert.match(refusal, /src\/lib\/extra\.txt|\bT9\b/, `expected the refusal to name ${EXTRA} or T9, observed: ${refusal}`);
});

// --- R1.11: globs that hide an environment file ----------------------------------

for (const glob of ["[{],.env,x.js", "{x,.env,y.js", "?env.json"]) {
	test(`R1.11: the Grep glob ${glob} is refused to qa, and *.js is not`, (t) => {
		const root = createWorkspace();
		t.after(() => rmSync(root, { recursive: true, force: true }));
		writeFile(root, ".env", "secret\n");
		writeFile(root, ".env.json", "{}\n");
		const verdict = (value) =>
			decide(
				{ hook_event_name: "PreToolUse", cwd: root, agent_id: "agent-qa", agent_type: "aria-orchestrator:qa", tool_name: "Grep", tool_input: { pattern: "secret", glob: value } },
				{ root },
			)?.hookSpecificOutput?.permissionDecision ?? "allow";
		const observed = { [glob]: verdict(glob), "*.js": verdict("*.js") };
		const expected = { [glob]: "deny", "*.js": "allow" };
		assert.deepEqual(observed, expected, `Grep globs for qa: expected ${show(expected)}, observed ${show(observed)}`);
	});
}
