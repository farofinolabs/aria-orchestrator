// Spec 0032: the rounds of a QA loop (`aria run qa start|drive|record`), the
// plan's output, the stored reports and the processes a round leaves. The
// `qa` commands run through the real binary, with a preload that blocks and
// logs a signal to process 0, 1 or -1, so that a wrong guard cannot reach the
// machine. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { aria, approvedRun, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

const BIN = join(import.meta.dirname, "..", "bin", "aria.mjs");
const show = (value) => JSON.stringify(value);

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA rounds fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
- **R1.2** The cart page lists the items.
- **R1.3** Totals are stored with a database constraint.

The journey J1 of the registry is in scope.
`;

const OBSERVE = "node tools/observe.mjs 'two words' $HOME";

const JOURNEYS = `# Critical user journeys

## Driving the app

- Start: \`node tools/app.mjs\`
- Observe: \`${OBSERVE}\`
`;

const EXPECTED = {
	S1: { criterion: "R1.1", expected: "the order page shows the total" },
	S2: { criterion: "R1.2", expected: "the cart page lists the items" },
	S3: { criterion: "J1", expected: "the confirmation page shows the order number" },
};
const PATHS = { S1: "src/lib/new.txt", S2: "src/app/page.txt", S3: "src/app/page.txt" };
const TOOL = "mcp__playwright__browser_navigate";
const HOST = "app.internal.test";

function task(id, owner, requirements, depends, paths) {
	return `- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${depends}]
  allowed_paths:
${paths.map((path) => `    - ${path}`).join("\n")}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

const tasksMd = (s1 = EXPECTED.S1.expected) => `# Tasks - QA rounds fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${task("T1", "backend", "R1.1, R1.3", "", ["src/lib/**"])}
${task("T2", "frontend", "R1.2", "", ["src/app/**"])}
${task("T8", "test", "R1.1, R1.2", "T1, T2", ["e2e/qa/**"])}
${task("T9", "backend", "R1.1", "T8", ["src/lib/**"])}
${task("T10", "frontend", "R1.2", "T8", ["src/app/**"])}
## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
  - observe: ${OBSERVE}
browser_tools:
  - ${TOOL}
scenarios:
  - S1: R1.1 | ${s1}
  - S2: R1.2 | ${EXPECTED.S2.expected}
  - S3: J1 | ${EXPECTED.S3.expected}
hosts:
  - ${HOST}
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

// Waits for a condition; the bound only turns a hang into a failure.
async function until(what, condition) {
	const end = Date.now() + 10_000;
	while (!condition()) {
		assert.ok(Date.now() < end, `timed out waiting for ${what}`);
		await sleep(20);
	}
}

// A repository with the driver's scripts. They note what they did in `scratch`,
// outside the repository.
function fixture(t, { config = CONFIG, s1, build } = {}) {
	const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-qa-rounds-")));
	const files = {
		pids: join(scratch, "pids"),
		die: join(scratch, "die"),
		observed: join(scratch, "observed.jsonl"),
		kills: join(scratch, "kills"),
		guard: join(scratch, "kill-guard.mjs"),
		home: join(scratch, "home"),
	};
	mkdirSync(files.home);
	const pids = () => (existsSync(files.pids) ? readFileSync(files.pids, "utf8").split(/\s+/).filter(Boolean).map(Number) : []);
	t.after(() => {
		for (const pid of pids()) {
			if (alive(pid)) process.kill(pid, "SIGKILL");
		}
		rmSync(scratch, { recursive: true, force: true });
	});
	writeFileSync(
		files.guard,
		`import { appendFileSync } from "node:fs";
const real = process.kill.bind(process);
process.kill = (pid, signal) => {
	if ([0, 1, -1].includes(Number(pid)) && signal !== 0) {
		appendFileSync(${show(files.kills)}, pid + " " + signal + "\\n");
		throw new Error("signal blocked by the test");
	}
	return real(pid, signal);
};
`,
	);
	const root = workspace(t, { config, tasks: tasksMd(s1) });
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	writeFile(root, "e2e/JOURNEYS.md", JOURNEYS);
	writeFile(
		root,
		"tools/app.mjs",
		`import { spawn } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
if (existsSync(${show(files.die)})) {
	appendFileSync(${show(files.pids)}, process.pid + "\\n");
	process.exit(0);
}
const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 45000)"], { stdio: "ignore" });
appendFileSync(${show(files.pids)}, process.pid + " " + child.pid + "\\n");
console.log("app started");
setTimeout(() => process.exit(0), 45000);
`,
	);
	writeFile(
		root,
		"tools/observe.mjs",
		`import { appendFileSync, existsSync, readFileSync } from "node:fs";
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
appendFileSync(${show(files.observed)}, JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2), old: read("src/lib/old.txt"), out: read("dist/out.txt") }) + "\\n");
console.log("observed-marker");
`,
	);
	if (build !== undefined) writeFile(root, "tools/build.mjs", build);
	writeFile(root, ".gitignore", ".aria/\nnode_modules/\ndist/\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa fixture"]);
	const observed = () => (existsSync(files.observed) ? readFileSync(files.observed, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
	const kills = () => (existsSync(files.kills) ? readFileSync(files.kills, "utf8") : "");
	return { root, scratch, files, pids, observed, kills };
}

function accept(f, id, agent, requirements, path) {
	const started = run(f.root, ["start", f.runId, id]);
	assert.equal(started.code, 0, started.stdout + started.stderr);
	writeFile(f.root, path, `${id}\n`);
	const map = (value) => Object.fromEntries(requirements.map((r) => [r, value]));
	const accepted = run(f.root, [
		"accept",
		f.runId,
		id,
		handoff(f.root, `${id}.json`, { task: id, agent, status: "completed", changed_files: [path], requirements: map("ok"), evidence: map("node tools/check.mjs"), understood: map("done") }),
	]);
	assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
}

function commit(root, message = "accepted") {
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "--allow-empty", "-m", message]);
}

// Approved, T1 and T2 accepted and committed: a round may start.
async function ready(t, options) {
	const f = fixture(t, options);
	f.runId = await approvedRun(f.root);
	accept(f, "T1", "backend", ["R1.1", "R1.3"], "src/lib/new.txt");
	accept(f, "T2", "frontend", ["R1.2"], "src/app/page.txt");
	commit(f.root);
	f.qaDir = join(f.root, ".aria/runs", f.runId, "qa");
	return f;
}

// --- The commands ------------------------------------------------------------------

function cli(f, argv) {
	const result = spawnSync(process.execPath, ["--import", f.files.guard, BIN, ...argv, "--json"], {
		cwd: f.root,
		encoding: "utf8",
		env: { ...process.env, HOME: f.files.home, CLAUDE_CONFIG_DIR: f.files.home },
		timeout: 30_000,
	});
	assert.equal(result.error, undefined, `aria ${argv.join(" ")} did not end: ${result.error}`);
	return { code: result.status, out: result.stdout + result.stderr, json: () => JSON.parse(result.stdout) };
}

const qa = (f, ...argv) => cli(f, ["run", "qa", ...argv]);
const start = (f) => qa(f, "start", f.runId);
const drive = (f, step) => qa(f, "drive", f.runId, step);

function ok(result, what) {
	assert.equal(result.code, 0, `${what}: expected exit 0, got ${result.code}: ${result.out}`);
	return result;
}

function refused(result, what, reason) {
	assert.equal(result.code, 1, `${what}: expected a refusal (exit 1), got ${result.code}: ${result.out}`);
	if (reason) assert.match(result.out, reason, `${what}: the refusal does not give the reason`);
}

// Starts the app of the round and waits until it has said who it is.
async function driveStart(f) {
	const before = f.pids().length;
	ok(drive(f, "start"), "drive start");
	await until("the app to start", () => f.pids().length > before);
	return f.pids().slice(before);
}

async function openRound(f) {
	ok(start(f), "qa start");
	return driveStart(f);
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

const report = (findings = []) => ({
	scenarios: Object.keys(EXPECTED).map((id) => ({ id, result: findings.some((f) => f.scenario === id) ? "failed" : "passed" })),
	findings,
});

function record(f, body) {
	writeFile(f.root, ".aria/report.json", show(body));
	return qa(f, "record", f.runId, "--file", join(f.root, ".aria/report.json"));
}

const rounds = (f) => (existsSync(f.qaDir) ? readdirSync(f.qaDir).filter((name) => /^round-\d+\.json$/.test(name)).sort() : []);
const roundFile = (f, n) => JSON.parse(readFileSync(join(f.qaDir, `round-${n}.json`), "utf8"));
const openFile = (f) => join(f.qaDir, "open.json");
const ids = (list) => (list ?? []).map((entry) => entry.id ?? entry).sort();

// --- The plan --------------------------------------------------------------------------

test("R1.7: run plan lists the steps, tools, hosts and scenarios and says each tool acts with the user's own access", (t) => {
	const { root } = fixture(t);
	const runId = create(root);
	const json = run(root, ["plan", runId]);
	assert.equal(json.code, 0, json.stdout + json.stderr);
	const text = aria(["run", "plan", runId], { cwd: root }).stdout;
	const listed = ["node tools/app.mjs", "node tools/observe.mjs", TOOL, HOST, "R1.3", ...Object.values(EXPECTED).map((s) => s.expected)];
	for (const item of listed) {
		assert.ok(text.includes(item), `the plain plan output does not list "${item}": ${text}`);
		assert.ok(json.stdout.includes(item), `the JSON plan output does not list "${item}": ${json.stdout}`);
	}
	assert.match(text, /own access/i);
});

test("R1.10: run plan marks the QA tasks as dormant, and only them", (t) => {
	const { root } = fixture(t);
	const runId = create(root);
	const plan = run(root, ["plan", runId]).json();
	const dormant = plan.tasks.filter((entry) => entry.dormant === true).map((entry) => entry.id);
	assert.deepEqual(dormant, ["T8", "T9", "T10"], `expected the QA tasks marked dormant: ${show(plan.tasks)}`);
	const lines = aria(["run", "plan", runId], { cwd: root }).stdout.split("\n");
	const line = (id) => lines.find((entry) => new RegExp(`^\\s*${id}\\s`).test(entry));
	assert.match(line("T8"), /dormant/i);
	assert.doesNotMatch(line("T1"), /dormant/i);
});

test("R3.6: run status and status report dormant QA tasks in a field of their own, not among the tasks", async (t) => {
	const { root } = fixture(t);
	const runId = await approvedRun(root);
	const status = aria(["status", runId, "--json"], { cwd: root }).json();
	assert.deepEqual(status.tasks.map((entry) => entry.id), ["T1", "T2"], "aria-execute counts every entry of tasks that is not completed as pending");
	assert.deepEqual(ids(status.dormant), ["T10", "T8", "T9"], `aria status: ${show(status)}`);
	assert.ok(!status.dispatchable.some((id) => ["T8", "T9", "T10"].includes(id)), show(status.dispatchable));
	const runStatus = run(root, ["status", runId]).json();
	assert.deepEqual(ids(runStatus.dormant), ["T10", "T8", "T9"], `aria run status: ${show(runStatus)}`);
	assert.ok(!(runStatus.tasks ?? []).some((entry) => ["T8", "T9", "T10"].includes(entry.id)), show(runStatus.tasks));
});

// --- start and drive -----------------------------------------------------------------------

test("R1.4: drive runs in a copy of the committed HEAD tree under .aria/snapshots", async (t) => {
	const f = await ready(t);
	writeFile(f.root, "src/lib/old.txt", "not committed\n");
	ok(start(f), "qa start");
	const observed = ok(drive(f, "observe"), "drive observe");
	assert.match(observed.out, /observed-marker/, "drive does not return the output of the step");
	const [seen] = f.observed();
	assert.ok(seen.cwd.startsWith(join(f.root, ".aria", "snapshots")), `drive ran in ${seen.cwd}`);
	assert.equal(seen.old, "old\n", "the copy holds a change that is not committed");
});

test("R1.2: drive runs the plan's command, split into arguments and without a shell, and takes no other argument", async (t) => {
	const f = await ready(t);
	ok(start(f), "qa start");
	ok(drive(f, "observe"), "drive observe");
	assert.deepEqual(f.observed()[0].argv, ["two words", "$HOME"]);
	for (const [what, argv] of [
		["an extra argument", ["drive", f.runId, "observe", "--", "extra"]],
		["a step the plan does not have", ["drive", f.runId, "stop"]],
		["a command in place of a step", ["drive", f.runId, "node tools/observe.mjs"]],
	]) {
		const result = qa(f, ...argv);
		assert.notEqual(result.code, 0, `${what} was accepted: ${result.out}`);
		assert.doesNotMatch(result.out, /unknown command/, `${what}: ${result.out}`);
	}
	assert.equal(f.observed().length, 1, "a refused drive ran the command");
});

test("R1.4: with run.closeBuild, start builds the copy first", async (t) => {
	const config = { ...CONFIG, run: { ...CONFIG.run, closeBuild: "node tools/build.mjs" } };
	const build = 'import { mkdirSync, writeFileSync } from "node:fs";\nmkdirSync("dist", { recursive: true });\nwriteFileSync("dist/out.txt", "built\\n");\n';
	const f = await ready(t, { config, build });
	ok(start(f), "qa start");
	ok(drive(f, "observe"), "drive observe");
	assert.equal(f.observed()[0].out, "built\n");
});

test("R1.4: a failed build opens no round", async (t) => {
	const config = { ...CONFIG, run: { ...CONFIG.run, closeBuild: "node tools/build.mjs" } };
	const f = await ready(t, { config, build: "process.exit(1);\n" });
	refused(start(f), "qa start with a failing build", /closeBuild|build/i);
	assert.equal(existsSync(openFile(f)), false, "a round was opened");
	refused(drive(f, "observe"), "drive with no round");
	assert.deepEqual(f.observed(), []);
});

test("R1.4: a round needs every other task accepted and its change committed", async (t) => {
	const f = fixture(t);
	f.runId = await approvedRun(f.root);
	f.qaDir = join(f.root, ".aria/runs", f.runId, "qa");
	accept(f, "T1", "backend", ["R1.1", "R1.3"], "src/lib/new.txt");
	refused(start(f), "qa start with T2 not accepted", /T2/);
	accept(f, "T2", "frontend", ["R1.2"], "src/app/page.txt");
	refused(start(f), "qa start with the change not committed", /commit/i);
	commit(f.root);
	ok(start(f), "qa start");
});

test("R1.12: qa start needs an approved run", (t) => {
	const f = fixture(t);
	f.runId = create(f.root);
	refused(start(f), "a planned run", /approv/i);
});

test("R1.12: start, drive and route are refused on a void approval", async (t) => {
	const f = await ready(t);
	ok(start(f), "qa start");
	const path = join(f.root, "specs", SPEC, "tasks.md");
	writeFileSync(path, readFileSync(path, "utf8").replace("Task T1 ", "Task T1, changed "));
	refused(drive(f, "observe"), "drive", /approv/i);
	refused(start(f), "start", /approv/i);
	refused(qa(f, "route", f.runId), "route", /approv/i);
	assert.deepEqual(f.observed(), [], "drive ran a command without a valid approval");
});

test("R1.12: start, drive and route are refused on a cancelled run", async (t) => {
	const f = await ready(t);
	ok(cli(f, ["run", "cancel", f.runId, "--reason", "superseded"]), "cancel");
	for (const [what, result] of [["start", start(f)], ["drive", drive(f, "observe")], ["route", qa(f, "route", f.runId)]]) {
		refused(result, what, /cancel/i);
	}
});

// --- record ---------------------------------------------------------------------------------

test("R2.1, R1.5: record stores the report as the round, with the HEAD tree it started on, and ids the findings", async (t) => {
	const f = await ready(t);
	await openRound(f);
	const tree = git(f.root, ["rev-parse", "HEAD^{tree}"]);
	ok(record(f, report([finding("S1")])), "qa record");
	assert.deepEqual(rounds(f), ["round-1.json"]);
	const stored = roundFile(f, 1);
	assert.equal(stored.tree, tree);
	assert.equal(stored.findings.length, 1);
	assert.match(stored.findings[0].id, /^[0-9a-f]{12}$/);
	assert.equal(stored.findings[0].bucket, "BUG");
	assert.equal(stored.findings[0].failing_path, "src/lib/new.txt");
	assert.equal(existsSync(openFile(f)), false, "the round is still open");
	refused(record(f, report()), "a second record", /round/i);
	assert.deepEqual(rounds(f), ["round-1.json"]);
});

test("R2.2: record refuses with no open round", async (t) => {
	const f = await ready(t);
	refused(record(f, report()), "no round", /round/i);
	assert.deepEqual(rounds(f), []);
});

test("R2.2, R1.5: a report that misses a scenario, has an unknown one or a finding without a field is refused and nothing is stored", async (t) => {
	const f = await ready(t);
	await openRound(f);
	const bad = {
		"a missing scenario": { ...report(), scenarios: report().scenarios.slice(1) },
		"an unknown scenario": { ...report(), scenarios: [...report().scenarios, { id: "S9", result: "passed" }] },
		"a finding of an unknown scenario": { ...report(), findings: [finding("S1", { scenario: "S9" })] },
		"a bucket that does not exist": report([finding("S1", { bucket: "MAYBE" })]),
		"a BUG with no failing path": report([finding("S1", { failing_path: undefined })]),
	};
	for (const field of ["scenario", "criterion", "expected", "observed", "steps", "bucket"]) {
		bad[`a finding with no ${field}`] = { ...report(), findings: [finding("S1", { [field]: undefined })] };
	}
	for (const [what, body] of Object.entries(bad)) {
		refused(record(f, body), what);
		assert.deepEqual(rounds(f), [], `${what}: a report was stored`);
	}
	ok(record(f, report([finding("S1", { bucket: "UPSTREAM", failing_path: undefined })])), "the good report");
});

test("R2.2: record refuses when the start step was not driven in this round", async (t) => {
	const f = await ready(t);
	ok(start(f), "qa start");
	ok(drive(f, "observe"), "drive observe");
	refused(record(f, report()), "start not driven", /start/i);
	assert.deepEqual(rounds(f), []);
	await driveStart(f);
	ok(record(f, report()), "after drive start");
	ok(start(f), "the second round");
	refused(record(f, report()), "start driven only in the round before", /start/i);
});

test("R2.2: record refuses when the process of the start step has ended", async (t) => {
	const f = await ready(t);
	writeFileSync(f.files.die, "");
	const [pid] = await openRound(f);
	await until("the app to end", () => !alive(pid));
	refused(record(f, report()), "the app ended", /start/i);
	assert.deepEqual(rounds(f), []);
});

test("R2.2: record refuses when HEAD moved since the round started", async (t) => {
	const f = await ready(t);
	await openRound(f);
	writeFile(f.root, "docs/moved.md", "moved\n");
	commit(f.root, "moved");
	refused(record(f, report()), "HEAD moved", /HEAD|tree/i);
	assert.deepEqual(rounds(f), []);
});

test("R2.3, R2.4: an id comes from the plan and not from the agent's wording, and record lists new, repeated and resolved", async (t) => {
	const f = await ready(t);
	await openRound(f);
	const first = ok(record(f, report([finding("S1"), finding("S2")])), "round 1").json();
	const one = readFileSync(join(f.qaDir, "round-1.json"), "utf8");
	const [s1, s2] = roundFile(f, 1).findings.map((entry) => entry.id);
	assert.notEqual(s1, s2, "two scenarios share an id");
	assert.deepEqual(ids(first.new), [s1, s2].sort(), show(first));
	assert.deepEqual([ids(first.repeated), ids(first.resolved)], [[], []], show(first));

	await openRound(f);
	const reworded = finding("S1", { expected: "I expected a total", observed: "another wording", steps: ["click"], failing_path: "src/lib/other.txt" });
	const second = ok(record(f, report([reworded, finding("S3")])), "round 2").json();
	const s3 = roundFile(f, 2).findings.find((entry) => entry.scenario === "S3").id;
	assert.equal(roundFile(f, 2).findings.find((entry) => entry.scenario === "S1").id, s1, "the agent's words changed the id");
	assert.deepEqual([ids(second.new), ids(second.repeated), ids(second.resolved)], [[s3], [s1], [s2]], show(second));
	assert.equal(readFileSync(join(f.qaDir, "round-1.json"), "utf8"), one, "a stored round was edited");
});

test("R2.3: the id changes with the expected text of the plan and is the same for the same plan", async (t) => {
	const idFor = async (s1) => {
		const f = await ready(t, { s1 });
		await openRound(f);
		ok(record(f, report([finding("S1")])), "record");
		return roundFile(f, 1).findings[0].id;
	};
	const plain = await idFor(undefined);
	assert.equal(await idFor(undefined), plain, "the same plan gave another id");
	assert.notEqual(await idFor("the order page shows the total with tax"), plain, "the expected text is not part of the id");
});

test("R1.6: the controller limits the length of each text field and escapes its control characters", async (t) => {
	const f = await ready(t);
	await openRound(f);
	const long = "x".repeat(200_000);
	const hostile = "\u001b[31mred\u0007\u009b1m";
	ok(record(f, report([finding("S1", { observed: long, expected: hostile, steps: [hostile, long] })])), "record");
	const [stored] = roundFile(f, 1).findings;
	const texts = (value) => (typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(texts));
	for (const text of texts(stored)) {
		assert.ok(text.length < 20_000, `a stored field has ${text.length} characters`);
		assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/, `raw control character in ${show(text.slice(0, 80))}`);
	}
	assert.match(show(stored), /red/, "the text of the finding is lost");
});

// --- What a round leaves -----------------------------------------------------------------------

async function running(f) {
	const pids = await openRound(f);
	ok(drive(f, "observe"), "drive observe");
	const copy = f.observed().at(-1).cwd;
	assert.equal(pids.length, 2, show(pids));
	return { pids, copy };
}

async function assertStopped({ pids, copy }, what) {
	await until(`${what} to stop the processes ${pids}`, () => pids.every((pid) => !alive(pid)));
	assert.equal(existsSync(copy), false, `${what} left the copy ${copy}`);
}

test("R1.8: when a round ends, every process drive started is stopped and the copy removed", async (t) => {
	const f = await ready(t);
	const left = await running(f);
	ok(record(f, report()), "record");
	await assertStopped(left, "record");
});

test("R1.8: cancelling the run stops the processes of its round and removes the copy", async (t) => {
	const f = await ready(t);
	const left = await running(f);
	ok(cli(f, ["run", "cancel", f.runId, "--reason", "stop"]), "cancel");
	await assertStopped(left, "cancel");
});

test("R1.8: a second start ends the open round as abandoned and stops what it left", async (t) => {
	const f = await ready(t);
	const left = await running(f);
	ok(start(f), "the second start");
	await assertStopped(left, "the second start");
	assert.match(readFileSync(join(f.qaDir, "round-1.json"), "utf8"), /abandoned/);
});

// Changes the values of open.json that `match` picks. The field names are not
// in the spec: the group id is taken to be under a key with "group" or "pgid",
// the start time under one with "start..at", "start..time" or "started".
function tamper(f, what, match) {
	let changed = 0;
	const walk = (value, key) => {
		if (value !== null && typeof value === "object") {
			for (const [name, child] of Object.entries(value)) value[name] = walk(child, name);
			return value;
		}
		const next = match(key, value);
		if (next === undefined) return value;
		changed += 1;
		return next;
	};
	const open = walk(JSON.parse(readFileSync(openFile(f), "utf8")), "");
	assert.ok(changed > 0, `open.json holds no ${what}: ${readFileSync(openFile(f), "utf8")}`);
	writeFileSync(openFile(f), show(open));
}

const REPORTED = /process|group|copy|snapshot|signal/i;

test("R1.8: a group id of 1 in open.json is never signalled, and is reported", async (t) => {
	const f = await ready(t);
	await running(f);
	tamper(f, "group id", (key, value) => (/pgid|pgrp|group/i.test(key) && typeof value === "number" ? 1 : undefined));
	const result = cli(f, ["run", "cancel", f.runId, "--reason", "stop"]);
	assert.equal(f.kills(), "", "a signal was sent to process 1, -1 or 0");
	assert.match(result.out, REPORTED, `the process left is not reported: ${result.out}`);
});

test("R1.8: a process whose start time is not the stored one is not signalled, and is reported", async (t) => {
	const f = await ready(t);
	const { pids } = await running(f);
	tamper(f, "start time", (key, value) => {
		if (!/start.*(at|time)|^started$|lstart/i.test(key)) return undefined;
		return typeof value === "number" ? value - 1_000_000 : "1999-01-01T00:00:00.000Z";
	});
	const result = cli(f, ["run", "cancel", f.runId, "--reason", "stop"]);
	assert.match(result.out, REPORTED, `the process left is not reported: ${result.out}`);
	assert.ok(alive(pids[0]), "a process that may not be the one drive started was signalled");
});

test("R1.8: a copy outside .aria/snapshots is not removed, and is reported", async (t) => {
	const f = await ready(t);
	const { copy } = await running(f);
	const sentinel = join(f.scratch, "keep");
	writeFile(sentinel, "file.txt", "keep\n");
	tamper(f, "copy path", (key, value) => (typeof value === "string" && resolve(f.root, value) === copy ? sentinel : undefined));
	const result = cli(f, ["run", "cancel", f.runId, "--reason", "stop"]);
	assert.equal(existsSync(join(sentinel, "file.txt")), true, "a directory outside .aria/snapshots was removed");
	assert.match(result.out, REPORTED, `the copy left is not reported: ${result.out}`);
});
