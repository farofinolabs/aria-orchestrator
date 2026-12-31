// Spec 0032: the batches of a QA loop (`aria run qa route`): which tasks start
// again, when the loop stops, what is verified again and what a QA test task
// may not change. The `qa` commands run through the real binary. Each test
// names the R#.# it proves.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { collectUsage, logFiles, sessionsDir } from "../lib/token-usage.mjs";
import { approvedRun, handoff, presentAndClick, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

const BIN = join(import.meta.dirname, "..", "bin", "aria.mjs");
const show = (value) => JSON.stringify(value);

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA batches fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
- **R1.2** The cart page lists the items.
- **R1.3** Totals are stored with a database constraint.

The journey J1 of the registry is in scope.
`;

const JOURNEYS = `# Critical user journeys

## Driving the app

- Start: \`node tools/app.mjs\`
`;

const EXPECTED = {
	S1: { criterion: "R1.1", expected: "the order page shows the total" },
	S2: { criterion: "R1.2", expected: "the cart page lists the items" },
	S3: { criterion: "J1", expected: "the confirmation page shows the order number" },
};
const PATHS = { S1: "src/lib/new.txt", S2: "src/app/page.txt", S3: "src/app/page.txt" };
const QA_TASKS = ["T8", "T9", "T10"];

function task(id, owner, requirements, depends, paths, extra = "") {
	const allowed = paths.length === 0 ? "allowed_paths: []" : `allowed_paths:\n${paths.map((path) => `    - ${path}`).join("\n")}`;
	return `- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${depends}]
  ${allowed}
  verification:
    - node tools/${id === "T3" ? "suite" : id === "T4" ? "red" : "check"}.mjs
${extra}  \`\`\`
`;
}

// T3 is a whole-suite task with a red check, T4 proves it green. With
// `differential`, T0 is the baseline of the differential that T1 declares.
function tasksMd({ differential = false, protectedEdit = null, red = true } = {}) {
	const block = `  differential:
    command: node e2e/diff/harness.mjs
    baseline: T0
    approved: []
`;
	return `# Tasks - QA batches fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${differential ? task("T0", "test", "R1.1", "", ["e2e/diff/**"]) : ""}
${task("T3", "backend", "R1.3", "", [], red ? "  expect_red:\n    - node tools/red.mjs\n" : "")}
${task("T1", "backend", "R1.1, R1.3", differential ? "T3, T0" : "T3", ["src/lib/**"], differential ? block : "")}
${task("T2", "frontend", "R1.2", "", ["src/app/**"])}
${task("T4", "backend", "R1.1", "T1", [])}
${task("T8", "test", "R1.1, R1.2", "T1, T2, T3, T4", ["e2e/qa/**"], protectedEdit ? `  modifies_protected:\n    - ${protectedEdit}\n` : "")}
${task("T9", "backend", "R1.1", "T8", ["src/lib/**"])}
${task("T10", "frontend", "R1.2", "T8, T1", ["src/app/**"])}
## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
scenarios:
  - S1: R1.1 | ${EXPECTED.S1.expected}
  - S2: R1.2 | ${EXPECTED.S2.expected}
  - S3: J1 | ${EXPECTED.S3.expected}
not_observable:
  - R1.3: a database constraint, not visible from outside
test_task: T8
fix_tasks: [T9, T10]
\`\`\`
`;
}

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

function fixture(t, { qaConfig, config = CONFIG, ...options } = {}) {
	const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-qa-batches-")));
	const pidsFile = join(scratch, "pids");
	const home = join(scratch, "home");
	mkdirSync(home);
	// The session logs of this fixture only, for the binary and for the calls in
	// this process: the user's own logs are never read.
	const claude = join(scratch, "claude");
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
	const root = workspace(t, { config: { ...config, ...(qaConfig ? { qa: qaConfig } : {}) }, tasks: tasksMd(options) });
	const script = (name, text) => writeFile(root, `tools/${name}.mjs`, text);
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	writeFile(root, "e2e/JOURNEYS.md", JOURNEYS);
	writeFile(root, "e2e/qa/old.test.txt", "an existing test\n");
	script("app", `import { appendFileSync } from "node:fs";\nappendFileSync(${show(pidsFile)}, process.pid + "\\n");\nsetTimeout(() => process.exit(0), 45000);\n`);
	script("suite", 'import { existsSync } from "node:fs";\nif (existsSync("src/lib/suite-flag.txt")) process.exit(1);\n');
	script("red", 'import { existsSync } from "node:fs";\nif (!existsSync("src/lib/fixed.txt")) process.exit(1);\n');
	writeFile(root, ".gitignore", ".aria/\nnode_modules/\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa fixture"]);
	return { root, scratch, home, claude, pids };
}

// --- Tasks -------------------------------------------------------------------------

const TASK = {
	T0: ["test", ["R1.1"]],
	T1: ["backend", ["R1.1", "R1.3"]],
	T2: ["frontend", ["R1.2"]],
	T3: ["backend", ["R1.3"]],
	T4: ["backend", ["R1.1"]],
	T8: ["test", ["R1.1", "R1.2"]],
	T9: ["backend", ["R1.1"]],
	T10: ["frontend", ["R1.2"]],
};

// Starts a task, applies `change` to the tree and accepts it, declaring the
// paths of `changed`.
function perform(f, id, changed = [], change = () => {}, written = changed) {
	const [agent, requirements] = TASK[id];
	const started = run(f.root, ["start", f.runId, id]);
	assert.equal(started.code, 0, `start ${id}: ${started.stdout}${started.stderr}`);
	for (const path of written) writeFile(f.root, path, `${id} attempt ${started.json().attempt}\n`);
	change();
	const map = (value) => Object.fromEntries(requirements.map((r) => [r, value]));
	const accepted = run(f.root, [
		"accept",
		f.runId,
		id,
		handoff(f.root, `${id}.json`, { task: id, agent, status: "completed", changed_files: changed, requirements: map("ok"), evidence: map("node tools/check.mjs"), understood: map("done") }),
	]);
	return { ...accepted.json(), attempt: started.json().attempt, text: accepted.stdout };
}

function pass(f, id, changed, change) {
	const result = perform(f, id, changed, change);
	assert.equal(result.ok, true, `accept ${id}: ${result.text}`);
	return result;
}

function commit(root) {
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "--allow-empty", "-m", "accepted"]);
}

const stateFile = (f, id) => join(f.root, ".aria/runs", f.runId, "tasks", `${id}.json`);
const state = (f, id) => JSON.parse(readFileSync(stateFile(f, id), "utf8"));

const ORDINARY = {
	T0: () => ["T0", [], null],
	T3: () => ["T3", []],
	T1: () => ["T1", ["src/lib/new.txt", "src/lib/fixed.txt"]],
	T2: () => ["T2", ["src/app/page.txt"]],
	T4: () => ["T4", []],
};

async function ready(t, options = {}) {
	const f = fixture(t, options);
	f.runId = await approvedRun(f.root);
	if (options.differential) {
		pass(f, "T0", ["e2e/diff/harness.mjs"], () =>
			writeFile(f.root, "e2e/diff/harness.mjs", 'import { readFileSync } from "node:fs";\nconsole.log("old\\t" + readFileSync("src/lib/old.txt", "utf8").trim());\n'),
		);
	}
	for (const id of ["T3", "T1", "T2", "T4"]) pass(f, ...ORDINARY[id]());
	commit(f.root);
	f.qaDir = join(f.root, ".aria/runs", f.runId, "qa");
	return f;
}

// --- Rounds ------------------------------------------------------------------------

function cli(f, argv) {
	const result = spawnSync(process.execPath, [BIN, ...argv, "--json"], {
		cwd: f.root,
		encoding: "utf8",
		env: { ...process.env, HOME: f.home, CLAUDE_CONFIG_DIR: f.claude },
		timeout: 30_000,
	});
	assert.equal(result.error, undefined, `aria ${argv.join(" ")} did not end: ${result.error}`);
	return { code: result.status, out: result.stdout + result.stderr, json: () => JSON.parse(result.stdout) };
}

const qa = (f, ...argv) => cli(f, ["run", "qa", ...argv]);

function ok(result, what) {
	assert.equal(result.code, 0, `${what}: expected exit 0, got ${result.code}: ${result.out}`);
	return result;
}

const finding = (scenario, over = {}) => ({
	scenario,
	criterion: EXPECTED[scenario].criterion,
	expected: EXPECTED[scenario].expected,
	observed: `${scenario} shows nothing`,
	steps: ["open the page"],
	bucket: "BUG",
	failing_path: PATHS[scenario],
	...over,
});

async function openRound(f) {
	ok(qa(f, "start", f.runId), "qa start");
	const before = f.pids().length;
	ok(qa(f, "drive", f.runId, "start"), "drive start");
	await until("the app to start", () => f.pids().length > before);
}

function record(f, findings) {
	const scenarios = Object.keys(EXPECTED).map((id) => ({ id, result: findings.some((x) => x.scenario === id) ? "failed" : "passed" }));
	writeFile(f.root, ".aria/report.json", show({ scenarios, findings }));
	ok(qa(f, "record", f.runId, "--file", join(f.root, ".aria/report.json")), "qa record");
}

async function round(f, findings) {
	await openRound(f);
	record(f, findings);
}

const route = (f) => qa(f, "route", f.runId);
const batches = (f) => (existsSync(f.qaDir) ? readdirSync(f.qaDir).filter((name) => /^batch-\d+\.json$/.test(name)).sort() : []);
const dispatchable = (f) => run(f.root, ["ready", f.runId]).json().dispatchable;
const lastRound = (f) => {
	const names = readdirSync(f.qaDir).filter((name) => /^round-\d+\.json$/.test(name));
	const n = Math.max(...names.map((name) => Number(name.match(/\d+/)[0])));
	return JSON.parse(readFileSync(join(f.qaDir, `round-${n}.json`), "utf8"));
};

function opens(f, what) {
	const count = batches(f).length;
	ok(route(f), `route: ${what}`);
	assert.equal(batches(f).length, count + 1, `${what}: no batch was opened`);
}

// The loop stops: route opens nothing and no QA task becomes dispatchable.
function stops(f, what, reason) {
	const count = batches(f).length;
	const result = route(f);
	assert.doesNotMatch(result.out, /unknown command/, result.out);
	assert.equal(batches(f).length, count, `${what}: a batch was opened: ${result.out}`);
	assert.deepEqual(dispatchable(f).filter((id) => QA_TASKS.includes(id)), [], `${what}: a QA task is dispatchable`);
	if (reason) assert.match(result.out, reason, `${what}: the output does not say why`);
	return result;
}

// Runs the batch that route just opened for bugs under src/lib.
function libBatch(f, { test = [], fix = ["src/lib/new.txt"] } = {}) {
	pass(f, "T8", test);
	pass(f, "T9", fix);
	commit(f.root);
}

// --- R3.1, R3.6 ------------------------------------------------------------------

test("R3.1, R3.6: route opens one batch of the test task and the fix task of the failing path's owner", async (t) => {
	const f = await ready(t);
	await openRound(f);
	stops(f, "a round still open");
	record(f, [finding("S1")]);
	assert.deepEqual(dispatchable(f), [], "a QA task is dispatchable before a batch");
	const early = run(f.root, ["start", f.runId, "T8"]);
	assert.equal(early.code, 1, `T8 started without a batch: ${early.stdout}`);
	opens(f, "one BUG under src/lib");
	assert.deepEqual(batches(f), ["batch-1.json"]);
	assert.match(readFileSync(join(f.qaDir, "batch-1.json"), "utf8"), /the order page shows the total/, "the batch does not hold the plan's expected text");
	assert.deepEqual(dispatchable(f), ["T8"]);
	pass(f, "T8", ["e2e/qa/s1.test.txt"]);
	assert.deepEqual(dispatchable(f), ["T9"], "only the fix task of the owner of the failing path");
	pass(f, "T9", ["src/lib/new.txt"]);
	assert.equal(run(f.root, ["start", f.runId, "T9"]).code, 1, "an accepted QA task started again without route");
	assert.equal(run(f.root, ["start", f.runId, "T10"]).code, 1, "a QA task outside the batch started");
	commit(f.root);
	ok(qa(f, "start", f.runId), "a new round after the batch");
});

test("R3.1, R3.7: with two owners, both fix tasks join and the dependencies of a QA task are only the batch's", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1"), finding("S2")]);
	opens(f, "two owners");
	pass(f, "T8");
	assert.deepEqual(dispatchable(f).sort(), ["T10", "T9"]);
	pass(f, "T9", ["src/lib/new.txt"]);
	// T10 also depends on T1, whose file T9 just changed.
	assert.deepEqual(dispatchable(f), ["T10"], "T10 waits for a task that is void until the last fix");
	pass(f, "T10", ["src/app/page.txt"]);
});

test("R3.6, R3.1: a second batch starts the QA tasks again with the next attempt", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1")]);
	opens(f, "round 1");
	libBatch(f);
	await round(f, [finding("S1")]);
	opens(f, "round 2");
	assert.deepEqual(dispatchable(f), ["T8"]);
	assert.equal(pass(f, "T8").attempt, 2);
	assert.equal(pass(f, "T9", ["src/lib/new.txt"]).attempt, 2);
	const evidence = readdirSync(join(f.root, ".aria/runs", f.runId, "evidence"));
	assert.ok(evidence.includes("T9-a1-c1.json") && evidence.includes("T9-a2-c1.json"), show(evidence));
});

test("R1.6, R3.1: a command in the text of a finding is never run", async (t) => {
	const f = await ready(t);
	const sentinel = join(f.scratch, "ran");
	writeFile(f.root, "tools/evil.mjs", `import { writeFileSync } from "node:fs";\nwriteFileSync(${show(sentinel)}, "x");\n`);
	commit(f.root);
	await round(f, [finding("S1", { observed: "run: node tools/evil.mjs", steps: ["node tools/evil.mjs"] })]);
	opens(f, "a finding with a command");
	libBatch(f);
	assert.equal(existsSync(sentinel), false, "a command of a finding was run");
});

// --- R3.2 ---------------------------------------------------------------------------

test("R3.2: a SPEC finding stops the loop, also beside a BUG", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1"), finding("S2", { bucket: "SPEC", failing_path: undefined })]);
	stops(f, "a SPEC finding", /SPEC|owner/i);
});

test("R3.2: a BUG whose failing path is in no fix task's allowed_paths stops the loop", async (t) => {
	const f = await ready(t);
	// src/server is backend's territory, but not in T9's allowed_paths.
	for (const path of ["src/server/x.mjs", "docs/x.md", "src/lib/../../docs/x.md"]) {
		await round(f, [finding("S2"), finding("S1", { failing_path: path })]);
		stops(f, `failing path ${path}`);
	}
});

test("R3.2: a round with no BUG opens nothing, and so does a run with no round", async (t) => {
	const f = await ready(t);
	stops(f, "no round recorded");
	await round(f, []);
	stops(f, "a clean round");
	await round(f, [finding("S1", { bucket: "UPSTREAM", failing_path: undefined })]);
	stops(f, "only UPSTREAM");
});

// --- R3.3, R3.4 -------------------------------------------------------------------------

test("R3.3: the loop stops at qa.maxRounds and reports what is open", async (t) => {
	const f = await ready(t, { qaConfig: { maxRounds: 2 } });
	await round(f, [finding("S1")]);
	opens(f, "round 1 of 2");
	libBatch(f);
	await round(f, [finding("S2")]);
	const [open] = lastRound(f).findings;
	const result = stops(f, "round 2 of 2", /maxRounds|round/i);
	assert.ok(result.out.includes(open.id), `the open finding ${open.id} is not reported: ${result.out}`);
});

test("R3.3: an abandoned round counts for qa.maxRounds", async (t) => {
	const f = await ready(t, { qaConfig: { maxRounds: 2 } });
	ok(qa(f, "start", f.runId), "the round to abandon");
	await round(f, [finding("S1")]);
	stops(f, "one abandoned and one recorded of 2", /maxRounds|round/i);
});

test("R3.3: with a token limit set and no way to count the tokens, the loop stops", async (t) => {
	const f = await ready(t, { qaConfig: { tokenLimit: 1_000_000_000 } });
	await round(f, [finding("S1")]);
	stops(f, "tokens cannot be counted", /token/i);
});

// Session logs of the run's branch, written while a round is open: four
// messages of 2,500,000 tokens, two of the main session and two of the plugin's
// `qa` agent, so that any way of counting them finds millions.
function writeSessionLogs(f) {
	const dir = sessionsDir(f.root, { CLAUDE_CONFIG_DIR: f.claude });
	const session = "aaaaaaaa-0000-4000-8000-000000000001";
	const line = (id) =>
		show({
			type: "assistant",
			sessionId: session,
			cwd: f.root,
			gitBranch: "main",
			timestamp: new Date().toISOString(),
			message: { id, usage: { input_tokens: 500_000, cache_creation_input_tokens: 500_000, cache_read_input_tokens: 500_000, output_tokens: 1_000_000 } },
		});
	writeFile(dir, `${session}.jsonl`, `${line("msg-1")}\n${line("msg-2")}\n`);
	writeFile(dir, `${session}/subagents/agent-qa1.jsonl`, `${line("msg-3")}\n${line("msg-4")}\n`);
	writeFile(dir, `${session}/subagents/agent-qa1.meta.json`, show({ agentType: "aria-orchestrator:qa" }));
	assert.equal(collectUsage(logFiles(dir), { branch: "main" }).totals.total, 10_000_000, "the fixture's logs are not counted");
}

async function roundWithTokens(t, tokenLimit) {
	const f = await ready(t, { qaConfig: { tokenLimit } });
	await openRound(f);
	writeSessionLogs(f);
	record(f, [finding("S1")]);
	return f;
}

test("R3.3: the loop stops when the counted tokens reach qa.tokenLimit, and reports what is open", async (t) => {
	const f = await roundWithTokens(t, 1_000);
	const [open] = lastRound(f).findings;
	const result = stops(f, "10,000,000 tokens against a limit of 1,000", /token ?limit/i);
	assert.ok(result.out.includes(open.id), `the open finding ${open.id} is not reported: ${result.out}`);
});

test("R3.3: with the same logs and a limit above the count, the batch opens", async (t) => {
	const f = await roundWithTokens(t, 1_000_000_000);
	opens(f, "10,000,000 tokens against a limit of 1,000,000,000");
});

test("R3.4: the same finding open in three rounds in a row stops the loop", async (t) => {
	const f = await ready(t);
	for (const n of [1, 2]) {
		await round(f, [finding("S1", { observed: `wording ${n}` })]);
		opens(f, `round ${n}`);
		libBatch(f);
	}
	await round(f, [finding("S1", { observed: "wording 3" })]);
	stops(f, "the third round in a row", /three|3|repeat|owner/i);
});

test("R3.4: three times that are not in a row do not stop the loop", async (t) => {
	const f = await ready(t);
	const other = finding("S3", { failing_path: "src/lib/new.txt" });
	for (const [n, findings] of [[1, [finding("S1")]], [2, [other]], [3, [finding("S1")]], [4, [finding("S1")]]]) {
		await round(f, findings);
		opens(f, `round ${n}`);
		libBatch(f);
	}
});

// --- R3.5 ------------------------------------------------------------------------------------

// Each tick starts from what is on disk: the loop's own notes are removed.
function observe(f) {
	rmSync(join(f.root, ".aria/runs", f.runId, "loop.json"), { force: true });
	const result = run(f.root, ["observe"]).json();
	return result.step ?? result.action;
}

test("R3.5, R3.1: observe says the next step of the loop from the stored state alone", async (t) => {
	const f = await ready(t);
	assert.equal(run(f.root, ["select", f.runId]).code, 0);
	assert.equal(observe(f), "round", "nothing ran yet");
	await round(f, [finding("S1")]);
	assert.equal(observe(f), "route", "a round with a BUG");
	opens(f, "round 1");
	assert.equal(observe(f), "dispatch", "a batch is open");
	libBatch(f);
	assert.equal(observe(f), "round", "the batch is accepted and committed");
	await round(f, []);
	assert.equal(observe(f), "round", "one clean round of two");
	await round(f, []);
	assert.equal(observe(f), "close", "two clean rounds");
});

// --- R3.7 -----------------------------------------------------------------------------------------

const evidencePath = (f, id) => join(f.root, ".aria/runs", f.runId, "evidence", `${id}.json`);
const evidenceOf = (f, id) => [state(f, id).reverified.evidence].flat();

function assertReverified(f, id, before) {
	const now = state(f, id);
	assert.equal(now.state, "completed", `${id}: ${show(now)}`);
	assert.ok(now.reverified, `${id} was not verified again: ${show(now)}`);
	assert.equal(now.reverified.batch, 1);
	assert.match(now.reverified.tree, /^[0-9a-f]{40}$/);
	assert.notEqual(now.reverified.tree, before.end_tree, `${id}: verified on the old tree`);
	assert.equal(now.end_tree, before.end_tree, `${id}: end_tree changed`);
	assert.deepEqual(now.evidence, before.evidence, `${id}: the first evidence changed`);
	assert.deepEqual(now.red_evidence, before.red_evidence, `${id}: the red records changed`);
	assert.ok(evidenceOf(f, id).length > 0, `${id}: no new record`);
	for (const check of evidenceOf(f, id)) {
		const record = JSON.parse(readFileSync(evidencePath(f, check), "utf8"));
		assert.equal(record.tree, now.reverified.tree, `${id}: the record ${check} is of another tree`);
		assert.equal(record.exit_code, 0);
	}
}

const snapshot = (f, list) => Object.fromEntries(list.map((id) => [id, state(f, id)]));

test("R3.7: the last fix verifies again the tasks whose files changed and those that changed no file", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1")]);
	const before = snapshot(f, ["T1", "T2", "T3", "T4"]);
	assert.equal(before.T3.red_evidence.length, 1, "the fixture's red run");
	opens(f, "round 1");
	libBatch(f);
	for (const id of ["T1", "T3", "T4"]) assertReverified(f, id, before[id]);
	assert.equal(state(f, "T2").reverified, undefined, "T2's files did not change");
	assert.equal(state(f, "T2").state, "completed");
});

test("R3.7: a batch that does not touch a task's files leaves it, and still runs the tasks with no file", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S2")]);
	const before = snapshot(f, ["T2", "T3"]);
	opens(f, "round 1");
	pass(f, "T8");
	pass(f, "T10", ["src/app/page.txt"]);
	for (const id of ["T2", "T3"]) assertReverified(f, id, before[id]);
	assert.equal(state(f, "T1").reverified, undefined);
});

test("R3.7: one failed verification refuses the fix and writes no new record on any task", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1")]);
	opens(f, "round 1");
	pass(f, "T8");
	// T9's own check passes; the whole suite of T3 does not.
	const result = perform(f, "T9", ["src/lib/new.txt", "src/lib/suite-flag.txt"]);
	assert.equal(result.ok, false, `the fix was accepted: ${result.text}`);
	assert.match(show(result.findings), /T3/);
	assert.equal(state(f, "T9").state, "failed");
	for (const id of ["T1", "T2", "T3", "T4"]) assert.equal(state(f, id).reverified, undefined, `${id}: all or nothing`);
});

test("R3.7: a reverified record that is missing, failed or on another tree voids the task", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1")]);
	opens(f, "round 1");
	libBatch(f);
	await round(f, []);
	await round(f, []);
	const [check] = evidenceOf(f, "T1");
	const recordPath = evidencePath(f, check);
	const original = readFileSync(recordPath, "utf8");
	const originalState = readFileSync(stateFile(f, "T1"), "utf8");
	const other = git(f.root, ["rev-parse", "HEAD~1^{tree}"]);
	const edit = (path, text, change) => writeFileSync(path, show(change(JSON.parse(text))));
	const breaks = {
		"the record is missing": () => renameSync(recordPath, `${recordPath}.gone`),
		"the record failed": () => edit(recordPath, original, (r) => ({ ...r, exit_code: 1 })),
		"the record is of another tree": () => edit(recordPath, original, (r) => ({ ...r, tree: other })),
		"the reverified tree is another": () => edit(stateFile(f, "T1"), originalState, (s) => ({ ...s, reverified: { ...s.reverified, tree: other } })),
	};
	for (const [what, breakIt] of Object.entries(breaks)) {
		breakIt();
		const closed = run(f.root, ["close", f.runId]);
		assert.equal(closed.code, 1, `${what}: the run closed: ${closed.stdout}`);
		assert.match(closed.stdout, /T1\b/, `${what}: T1 is not named: ${closed.stdout}`);
		writeFileSync(recordPath, original);
		writeFileSync(stateFile(f, "T1"), originalState);
	}
	const closed = run(f.root, ["close", f.runId]);
	assert.equal(closed.code, 0, `the untouched run does not close: ${closed.stdout}`);
});

test("R3.7: a carried task whose file a batch changes is verified again, and is not carried after", async (t) => {
	// With no red check: after T1 it would pass, and the second run accepts T3 again.
	const f = fixture(t, { red: false });
	f.runId = await approvedRun(f.root);
	for (const id of ["T3", "T1", "T2", "T4"]) pass(f, ...ORDINARY[id]());
	const cancel = (id) => assert.equal(run(f.root, ["cancel", id, "--reason", "again"]).code, 0);
	cancel(f.runId);
	commit(f.root);
	const carry = async (source) => {
		const created = run(f.root, ["create", SPEC, "--carry", source]);
		assert.equal(created.code, 0, created.stdout);
		f.runId = created.json().run.run_id;
		await presentAndClick(f.root, f.runId);
		assert.equal(run(f.root, ["record-approval", f.runId]).code, 0);
		return created.json().carried.map((entry) => entry.task);
	};
	const carried = await carry(f.runId);
	assert.ok(carried.includes("T1"), `the fixture does not carry T1: ${show(carried)}`);
	for (const id of ["T3", "T2", "T4"]) if (!carried.includes(id)) pass(f, id);
	f.qaDir = join(f.root, ".aria/runs", f.runId, "qa");
	await round(f, [finding("S1")]);
	opens(f, "round 1 of the second run");
	libBatch(f);
	assert.ok(state(f, "T1").reverified, `the carried T1 was not verified again: ${show(state(f, "T1"))}`);
	assert.equal(state(f, "T1").state, "completed");
	assert.ok(!dispatchable(f).includes("T1"), "the carried T1 is void after the batch");
	const source = f.runId;
	cancel(source);
	assert.ok(!(await carry(source)).includes("T1"), "a task verified again was carried");
});

// --- R3.8 ---------------------------------------------------------------------------------------------

test("R3.8: a batch that changes a file of a task with a differential is refused and taken to the owner", async (t) => {
	const f = await ready(t, { differential: true });
	await round(f, [finding("S1")]);
	opens(f, "round 1");
	pass(f, "T8");
	// The harness reads another file, so the differential itself would pass.
	const result = perform(f, "T9", ["src/lib/new.txt"]);
	assert.equal(result.ok, false, `the fix was accepted: ${result.text}`);
	assert.match(show(result.findings), /differential/i);
	assert.match(show(result.findings), /T1\b/);
	assert.equal(state(f, "T1").reverified, undefined);
});

// --- R3.9 ----------------------------------------------------------------------------------------------

const OLD = "e2e/qa/old.test.txt";

async function testTask(t, options) {
	const f = await ready(t, options);
	await round(f, [finding("S1")]);
	opens(f, "round 1");
	return f;
}

// Refused because of `path` itself, not because the handoff differs from the tree.
function assertProtected(result, path) {
	assert.equal(result.ok, false, `the QA test task was accepted: ${result.text}`);
	const about = result.findings.filter((x) => x.includes(path) && !/missing from the handoff|no real change/.test(x));
	assert.ok(about.length > 0, `no finding refuses the change of ${path}: ${show(result.findings)}`);
}

for (const [verb, changed, change] of [
	["edits", [OLD], () => {}],
	["renames", [OLD, "e2e/qa/renamed.test.txt"], (root) => renameSync(join(root, OLD), join(root, "e2e/qa/renamed.test.txt"))],
	["deletes", [OLD], (root) => rmSync(join(root, OLD))],
]) {
	test(`R3.9: a QA test task that ${verb} an existing test is refused, with no tests.protected`, async (t) => {
		const f = await testTask(t);
		// A rename and a delete write nothing: `change` does the whole of it.
		const result = perform(f, "T8", changed, () => change(f.root), verb === "edits" ? changed : []);
		assertProtected(result, OLD);
	});
}

test("R3.9: a test that an earlier batch added existed when the next batch opened", async (t) => {
	const f = await testTask(t);
	libBatch(f, { test: ["e2e/qa/s1.test.txt"] });
	await round(f, [finding("S1")]);
	opens(f, "round 2");
	assertProtected(perform(f, "T8", ["e2e/qa/s1.test.txt"]), "e2e/qa/s1.test.txt");
});

test("R3.9: a file that the plan names in modifies_protected may change", async (t) => {
	const config = { ...CONFIG, tests: { protected: ["e2e/qa/**"] } };
	const f = await testTask(t, { config, protectedEdit: OLD });
	pass(f, "T8", [OLD]);
});
