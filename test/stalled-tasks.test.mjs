// Spec 0025: stalled tasks. `aria run observe` stops the loop when a running
// task shows no progress, `aria run fail --category stalled` records the
// owner's decision and `aria status` shows the progress. Each test names the
// R#.# it proves.
//
// No clock is injected (requirements section 5): a test ages a task by
// rewriting `attempt_started_at` and `progress_at` in the run's files. The
// margins around a threshold are a whole minute, so no test depends on timing.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { registryDir, resolveCommonDir } from "../lib/approval-registry.mjs";
import { aria, approvedRun, run } from "./helpers/run-cli.mjs";
import { CONFIG, PARALLEL_TASKS, workspace, writeFile } from "./helpers/workspace.mjs";

const MINUTE = 60_000;
const WORK_REASON = "the state changed and the approved plan has work";
const IDLE_REASON = "same state as the previous tick: nothing to repeat";

const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
const show = (value) => JSON.stringify(value);

const runDir = (root, runId) => join(root, ".aria", "runs", runId);
const loopPath = (root, runId) => join(runDir(root, runId), "loop.json");
const taskPath = (root, runId, taskId) => join(runDir(root, runId), "tasks", `${taskId}.json`);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function observe(root, argv = ["--checks", "none"]) {
	const result = run(root, ["observe", ...argv]);
	assert.equal(result.code, 0, `observe: expected exit 0, got ${result.code}: ${result.stdout}${result.stderr}`);
	return result.json();
}

function start(root, runId, taskId) {
	const result = run(root, ["start", runId, taskId]);
	assert.equal(result.code, 0, `start ${taskId}: ${result.stdout}${result.stderr}`);
}

// An approved, selected run with the given tasks running.
async function following(t, { tasks = ["T1"], taskList, ...options } = {}) {
	const root = workspace(t, { ...options, tasks: taskList });
	const runId = await approvedRun(root);
	const selected = run(root, ["select", runId]);
	assert.equal(selected.code, 0, selected.stdout + selected.stderr);
	for (const taskId of tasks) start(root, runId, taskId);
	return { root, runId };
}

const withStallMinutes = (stallMinutes) => ({ ...CONFIG, run: { ...CONFIG.run, stallMinutes } });

// The `progress` record of a task in loop.json, which must exist.
function record(root, runId, taskId = "T1") {
	const loop = readJson(loopPath(root, runId));
	const found = loop.progress?.[taskId];
	assert.ok(found, `expected loop.json to hold progress.${taskId}, got ${show(loop)}`);
	return found;
}

function setStartedAt(root, runId, taskId, value) {
	const path = taskPath(root, runId, taskId);
	const state = readJson(path);
	if (value === undefined) delete state.attempt_started_at;
	else state.attempt_started_at = value;
	writeJson(path, state);
}

function setProgressAt(root, runId, taskId, value) {
	record(root, runId, taskId);
	const loop = readJson(loopPath(root, runId));
	loop.progress[taskId].progress_at = value;
	writeJson(loopPath(root, runId), loop);
}

function age(root, runId, taskId, minutes) {
	const instant = ago(minutes);
	setStartedAt(root, runId, taskId, instant);
	setProgressAt(root, runId, taskId, instant);
	return instant;
}

const stalledIds = (result) => {
	assert.ok(Array.isArray(result.stalled), `expected a stalled list, got ${show(result)}`);
	return result.stalled.map((entry) => entry.task).sort();
};

function assertNotStalled(result, label) {
	assert.deepEqual(stalledIds(result), [], `${label}: expected stalled [], got ${show(result.stalled)}`);
	assert.notEqual(result.action, "stop", `${label}: expected no stop, got ${result.action}: ${result.reason}`);
}

// An instant written during this test: at or after `since`, not in the future.
function assertWrittenSince(instant, since, label) {
	const at = Date.parse(instant);
	assert.ok(
		at >= since && at <= Date.now(),
		`${label}: expected progress_at between ${new Date(since).toISOString()} and now, got ${show(instant)}`,
	);
}

// --- observe: what it records -------------------------------------------------

test("R1.1, R1.3: the first observe records a digest and progress_at, and reports no stall", async (t) => {
	const { root, runId } = await following(t);
	// An old start and no loop.json yet: a first observation never reports a stall.
	setStartedAt(root, runId, "T1", ago(31));
	const before = Date.now();
	const first = observe(root);
	assertNotStalled(first, "first tick");
	const found = record(root, runId);
	assert.equal(typeof found.digest, "string", `expected a digest string, got ${show(found)}`);
	assert.ok(found.digest.length > 0, "expected a non-empty digest");
	assertWrittenSince(found.progress_at, before, "first tick");
});

test("R1.2: a write, a change or a deletion inside the territory moves progress_at; no change keeps it", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const changes = {
		"a new file": () => writeFile(root, "src/lib/new.txt", "one\n"),
		"a changed file": () => writeFile(root, "src/lib/new.txt", "two\n"),
		"a deleted file": () => rmSync(join(root, "src/lib/old.txt")),
	};
	for (const [label, change] of Object.entries(changes)) {
		const { digest } = record(root, runId);
		age(root, runId, "T1", 31);
		change();
		const before = Date.now();
		const result = observe(root);
		assertNotStalled(result, label);
		const found = record(root, runId);
		assert.notEqual(found.digest, digest, `${label}: expected a new digest, got the previous one`);
		assertWrittenSince(found.progress_at, before, label);

		const kept = ago(10);
		setProgressAt(root, runId, "T1", kept);
		observe(root);
		assert.equal(record(root, runId).progress_at, kept, `after ${label}: a tick without changes keeps progress_at`);
	}
});

// --- observe: the stall stop --------------------------------------------------

test("R1.4, R1.5: a task silent for 31 minutes stops the loop on every tick, never idle", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const aged = age(root, runId, "T1", 31);
	for (const tick of [1, 2]) {
		const result = observe(root);
		assert.equal(result.action, "stop", `tick ${tick}: expected stop, got ${result.action}: ${result.reason}`);
		assert.deepEqual(stalledIds(result), ["T1"], `tick ${tick}`);
		const [entry] = result.stalled;
		assert.equal(entry.owner, "backend", `tick ${tick}: owner`);
		assert.equal(entry.last_progress_at, aged, `tick ${tick}: last_progress_at`);
		assert.ok(entry.minutes >= 31 && entry.minutes <= 32, `tick ${tick}: expected 31 minutes, got ${entry.minutes}`);
		assert.match(result.reason, /\bT1\b/, `tick ${tick}: the reason names the task`);
		assert.match(result.reason, new RegExp(`\\b${entry.minutes}\\b`), `tick ${tick}: the reason names the minutes`);
		assert.match(
			result.reason,
			/aria run fail \S+ \S+ --category stalled --repro/,
			`tick ${tick}: the reason names the command`,
		);
		assert.deepEqual(result.dispatchable, [], `tick ${tick}: nothing is dispatchable on a stop`);
	}
});

test("R1.4: the stall also stops a tick whose state changed", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	age(root, runId, "T1", 31);
	const result = observe(root, ["--checks", "test=failure"]);
	assert.equal(result.action, "stop", `expected stop, got ${result.action}: ${result.reason}`);
	assert.deepEqual(stalledIds(result), ["T1"]);
});

test("R1.4: the default threshold is 30 minutes, not 29 and not never", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	age(root, runId, "T1", 29);
	assertNotStalled(observe(root), "29 minutes");
	age(root, runId, "T1", 31);
	assert.deepEqual(stalledIds(observe(root)), ["T1"], "31 minutes");
});

test("R1.4: last progress is the later of attempt_started_at and progress_at", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const cases = [
		{ label: "progress is later", startedAt: ago(60), progressAt: ago(40), last: "progressAt" },
		{ label: "the start is later", startedAt: ago(40), progressAt: ago(60), last: "startedAt" },
		{ label: "a recent start over an old record", startedAt: ago(1), progressAt: ago(60), last: null },
		{ label: "recent progress on an old start", startedAt: ago(60), progressAt: ago(1), last: null },
	];
	for (const entry of cases) {
		setStartedAt(root, runId, "T1", entry.startedAt);
		setProgressAt(root, runId, "T1", entry.progressAt);
		const result = observe(root);
		if (entry.last === null) {
			assertNotStalled(result, entry.label);
			continue;
		}
		assert.deepEqual(stalledIds(result), ["T1"], entry.label);
		assert.equal(result.stalled[0].last_progress_at, entry[entry.last], `${entry.label}: last_progress_at`);
		const { minutes } = result.stalled[0];
		assert.ok(minutes >= 40 && minutes <= 41, `${entry.label}: expected 40 minutes, got ${minutes}`);
	}
});

test("R1.6: with no stall, work, idle and stop keep their action and reason, with stalled []", async (t) => {
	const { root, runId } = await following(t, { tasks: [] });
	const first = observe(root);
	assert.deepEqual([first.action, first.reason, first.stalled], ["work", WORK_REASON, []], "first tick");
	const second = observe(root);
	assert.deepEqual([second.action, second.reason, second.stalled], ["idle", IDLE_REASON, []], "same state");

	start(root, runId, "T1");
	const moved = observe(root);
	assert.deepEqual([moved.action, moved.reason, moved.stalled], ["work", WORK_REASON, []], "a task started");
	// A tree that changes only inside a territory does not turn an idle tick into work.
	writeFile(root, "src/lib/new.txt", "new\n");
	const wrote = observe(root);
	assert.deepEqual([wrote.action, wrote.reason, wrote.stalled], ["idle", IDLE_REASON, []], "a write in territory");

	assert.equal(run(root, ["cancel", runId, "--reason", "superseded"]).code, 0);
	const cancelled = observe(root);
	assert.deepEqual(
		[cancelled.action, cancelled.reason, cancelled.stalled],
		["stop", "the run is cancelled: a human decision is needed", []],
		"cancelled run",
	);
});

test("R1.6: with no run selected, the stop keeps its reason and has stalled []", (t) => {
	const root = workspace(t);
	const result = observe(root);
	assert.equal(result.action, "stop");
	assert.match(result.reason, /no run selected/);
	assert.deepEqual(result.stalled, [], `expected stalled [], got ${show(result.stalled)}`);
});

test("R1.7: a stall changes no task state, records no defect and touches no lock", async (t) => {
	const { root, runId } = await following(t);
	// One earlier failure, so defects.json exists and can be compared.
	writeFile(root, "src/lib/first.txt", "first\n");
	assert.equal(run(root, ["fail", runId, "T1", "--category", "other", "--repro", "first try"]).code, 0);
	start(root, runId, "T1");
	observe(root);
	age(root, runId, "T1", 31);

	const locks = join(registryDir(resolveCommonDir(root)), "locks");
	const lockBytes = () =>
		readdirSync(locks)
			.sort()
			.map((file) => [file, readFileSync(join(locks, file), "utf8")]);
	const guarded = {
		"the task state": taskPath(root, runId, "T1"),
		"defects.json": join(runDir(root, runId), "defects.json"),
		"events.jsonl": join(runDir(root, runId), "events.jsonl"),
		"manifest.json": join(runDir(root, runId), "manifest.json"),
	};
	const bytes = () => Object.fromEntries(Object.entries(guarded).map(([name, path]) => [name, readFileSync(path, "utf8")]));
	const before = { files: bytes(), locks: lockBytes() };
	assert.ok(before.locks.length > 0, "the running task holds a lock");

	for (let tick = 0; tick < 3; tick += 1) {
		assert.deepEqual(stalledIds(observe(root)), ["T1"], `tick ${tick}`);
	}

	assert.equal(readJson(guarded["the task state"]).state, "running");
	assert.deepEqual(bytes(), before.files, "a stall wrote run state");
	assert.deepEqual(lockBytes(), before.locks, "a stall changed the locks");
});

// T1 (src/lib/**) and T3 (src/components/**) of the parallel fixture.
async function twoRunning(t) {
	const root = workspace(t, { tasks: PARALLEL_TASKS });
	const runId = await approvedRun(root);
	assert.equal(run(root, ["select", runId]).code, 0);
	start(root, runId, "T1");
	start(root, runId, "T3");
	observe(root);
	return { root, runId };
}

test("R1.8: a live sibling does not hide a dead task", async (t) => {
	const { root, runId } = await twoRunning(t);
	age(root, runId, "T1", 31);
	const aged = age(root, runId, "T3", 31);
	writeFile(root, "src/lib/alive.txt", "alive\n");
	writeFile(root, "docs/outside.md", "outside every territory\n");
	const before = Date.now();
	const result = observe(root);
	assert.equal(result.action, "stop", `expected stop, got ${result.action}: ${result.reason}`);
	assert.deepEqual(stalledIds(result), ["T3"]);
	assert.equal(result.stalled[0].owner, "frontend");
	assert.equal(record(root, runId, "T3").progress_at, aged, "a write outside T3 moved its progress_at");
	assertWrittenSince(record(root, runId, "T1").progress_at, before, "T1 wrote in its territory");
});

test("R1.4: two stalled tasks are both listed and named", async (t) => {
	const { root, runId } = await twoRunning(t);
	age(root, runId, "T1", 31);
	age(root, runId, "T3", 45);
	const result = observe(root);
	assert.equal(result.action, "stop", `expected stop, got ${result.action}: ${result.reason}`);
	assert.deepEqual(stalledIds(result), ["T1", "T3"]);
	for (const entry of result.stalled) {
		assert.match(result.reason, new RegExp(`\\b${entry.task}\\b`), `the reason names ${entry.task}`);
		assert.match(result.reason, new RegExp(`\\b${entry.minutes}\\b`), `the reason names ${entry.task}'s minutes`);
	}
});

test("R1.9: a task without allowed_paths is measured from its start alone", async (t) => {
	const { root, runId } = await following(t, { tasks: ["T3"] });
	observe(root);
	// A recent record must not count: the last progress is the attempt's start.
	const loop = readJson(loopPath(root, runId));
	loop.progress = { ...loop.progress, T3: { ...loop.progress?.T3, progress_at: ago(1) } };
	writeJson(loopPath(root, runId), loop);
	const startedAt = ago(31);
	setStartedAt(root, runId, "T3", startedAt);
	writeFile(root, "src/lib/elsewhere.txt", "elsewhere\n");
	const result = observe(root);
	assert.deepEqual(stalledIds(result), ["T3"], `expected T3 stalled, got ${show(result.stalled)}`);
	assert.equal(result.action, "stop");
	assert.equal(result.stalled[0].last_progress_at, startedAt);
	setStartedAt(root, runId, "T3", ago(29));
	assertNotStalled(observe(root), "29 minutes after the start");
});

test("R1.10: an unreadable loop.json reads as no record, without an error", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	setStartedAt(root, runId, "T1", ago(31));
	writeFileSync(loopPath(root, runId), "{ not json");
	const before = Date.now();
	assertNotStalled(observe(root), "unreadable loop.json");
	assertWrittenSince(record(root, runId).progress_at, before, "unreadable loop.json");
});

test("R1.10: a progress_at that is not a valid ISO instant, or is in the future, reads as no record", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const values = {
		"not a date": "garbage",
		"a date that is not ISO": "December 1, 2020 10:00:00",
		"a number": 1000,
		"one hour ahead": ago(-60),
	};
	for (const [label, value] of Object.entries(values)) {
		setStartedAt(root, runId, "T1", ago(31));
		setProgressAt(root, runId, "T1", value);
		const before = Date.now();
		assertNotStalled(observe(root), label);
		assertWrittenSince(record(root, runId).progress_at, before, label);
	}
});

test("R1.11: with an unusable attempt_started_at, the recorded progress_at alone decides", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const values = {
		missing: () => undefined,
		"not a date": () => "garbage",
		"not ISO, five minutes ago": () => new Date(Date.now() - 5 * MINUTE).toUTCString(),
		"one hour ahead": () => ago(-60),
	};
	for (const [label, value] of Object.entries(values)) {
		const progressAt = ago(31);
		setStartedAt(root, runId, "T1", value());
		setProgressAt(root, runId, "T1", progressAt);
		const stalled = observe(root);
		assert.deepEqual(stalledIds(stalled), ["T1"], `${label}: expected T1 stalled`);
		assert.equal(stalled.stalled[0].last_progress_at, progressAt, `${label}: last_progress_at`);
		const { minutes } = stalled.stalled[0];
		assert.ok(minutes >= 31 && minutes <= 32, `${label}: expected 31 minutes, got ${minutes}`);

		rmSync(loopPath(root, runId));
		assertNotStalled(observe(root), `${label}, no record`);
	}
});

// --- run.stallMinutes ---------------------------------------------------------

test("R2.1: run.stallMinutes changes the threshold", async (t) => {
	const { root, runId } = await following(t, { config: withStallMinutes(10) });
	observe(root);
	age(root, runId, "T1", 9);
	assertNotStalled(observe(root), "9 of 10 minutes");
	age(root, runId, "T1", 11);
	assert.deepEqual(stalledIds(observe(root)), ["T1"], "11 of 10 minutes");
});

test("R2.1: a threshold of 1440 does not report an hour of silence", async (t) => {
	const { root, runId } = await following(t, { config: withStallMinutes(1440) });
	observe(root);
	age(root, runId, "T1", 60);
	assertNotStalled(observe(root), "60 of 1440 minutes");
	age(root, runId, "T1", 1441);
	assert.deepEqual(stalledIds(observe(root)), ["T1"], "1441 of 1440 minutes");
});

test("R2.1: validate config accepts 5, 30 and 1440", (t) => {
	for (const value of [5, 30, 1440]) {
		const root = workspace(t, { config: withStallMinutes(value) });
		const result = aria(["validate", "config"], { cwd: root });
		assert.equal(result.code, 0, `stallMinutes ${value}: ${result.stdout}${result.stderr}`);
	}
});

for (const value of [4, 1441, "30", 7.5]) {
	test(`R2.2: validate config reports run.stallMinutes ${show(value)}`, (t) => {
		const root = workspace(t, { config: withStallMinutes(value) });
		const result = aria(["validate", "config"], { cwd: root });
		const output = `${result.stdout}\n${result.stderr}`;
		assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output}`);
		// The key with its range, not the unknown-key message, and the value found.
		assert.match(output, /run\.stallMinutes: must be an integer from 5 to 1440/, output);
		assert.ok(output.includes(show(value)), `expected the value ${show(value)} in: ${output}`);
	});
}

// --- run fail --category stalled ----------------------------------------------

// The keys of the locks held, as each lock file records them.
function lockKeys(root) {
	const locks = join(registryDir(resolveCommonDir(root)), "locks");
	if (!existsSync(locks)) return [];
	return readdirSync(locks)
		.map((file) => readJson(join(locks, file)).key)
		.sort();
}

// T3 of the parallel fixture declares `exclusive_resources: port:3000`.
const RESOURCE_LOCK = "resource:port:3000";

// The `resource:` lock is the task's. The `worktree:` lock is the run's and
// stays until `close` or `cancel`, for every category.
function assertLocks(root, { resourceHeld }, label) {
	const keys = lockKeys(root);
	assert.equal(
		keys.includes(RESOURCE_LOCK),
		resourceHeld,
		`${label}: expected ${RESOURCE_LOCK} ${resourceHeld ? "held" : "released"}, got locks ${show(keys)}`,
	);
	const worktreeLocks = keys.filter((key) => key.startsWith("worktree:"));
	assert.equal(worktreeLocks.length, 1, `${label}: expected the run's worktree: lock, got locks ${show(keys)}`);
}

function failStalled(root, runId) {
	const result = run(root, ["fail", runId, "T3", "--category", "stalled", "--repro", "no write for 31 minutes"]);
	assert.equal(result.code, 0, `fail --category stalled: ${result.stdout}${result.stderr}`);
	return result.json();
}

test("R2.3: fail --category stalled marks the task failed and releases its locks", async (t) => {
	const { root, runId } = await following(t, { tasks: ["T3"], taskList: PARALLEL_TASKS });
	observe(root);
	age(root, runId, "T3", 31);
	assert.equal(observe(root).action, "stop");
	assertLocks(root, { resourceHeld: true }, "while T3 is running");

	const { routing } = failStalled(root, runId);
	assert.equal(routing.category, "stalled");
	assert.equal(routing.decision, "route_to_owner");
	assert.equal(readJson(taskPath(root, runId, "T3")).state, "failed");
	assertLocks(root, { resourceHeld: false }, "after the failure");
	const after = observe(root);
	assert.deepEqual([after.action, after.stalled], ["work", []], `after the failure: ${after.reason}`);

	// A new attempt starts clean: the old clock does not stall it.
	start(root, runId, "T3");
	assertNotStalled(observe(root), "the retry");
});

test("R2.4: stalled failures up to the attempt limit block the run", async (t) => {
	const { root, runId } = await following(t, { tasks: [], taskList: PARALLEL_TASKS });
	const decisions = [];
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		start(root, runId, "T3");
		assertLocks(root, { resourceHeld: true }, `attempt ${attempt} running`);
		// A new change each time, so the limit is the count and not "no progress".
		writeFile(root, `src/components/attempt-${attempt}.txt`, `${attempt}\n`);
		decisions.push(failStalled(root, runId).routing.decision);
		assertLocks(root, { resourceHeld: false }, `attempt ${attempt} failed`);
	}
	assert.deepEqual(decisions, ["route_to_owner", "route_to_owner", "blocked"]);
	const stopped = observe(root);
	assert.equal(stopped.state, "blocked");
	assert.equal(stopped.action, "stop");
});

// --- aria status --------------------------------------------------------------

function status(root, argv) {
	const result = aria(["status", ...argv], { cwd: root });
	assert.equal(result.code, 0, `status: ${result.stdout}${result.stderr}`);
	return result;
}

const entries = (root, runId) =>
	Object.fromEntries(status(root, [runId, "--json"]).json().tasks.map((task) => [task.id, task]));

function assertProgress(entry, { source, lastProgressAt, minutes }, label = "") {
	assert.equal(entry.progress_source, source, `${label}: progress_source in ${show(entry)}`);
	assert.equal(entry.last_progress_at, lastProgressAt, `${label}: last_progress_at in ${show(entry)}`);
	assert.ok(
		entry.minutes >= minutes && entry.minutes <= minutes + 1,
		`${label}: expected ${minutes} minutes, got ${entry.minutes}`,
	);
}

const FIELDS = ["last_progress_at", "minutes", "progress_source"];

test("R4.1: status takes a running task's progress from the loop's record", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const progressAt = ago(12);
	setStartedAt(root, runId, "T1", ago(40));
	setProgressAt(root, runId, "T1", progressAt);
	assertProgress(entries(root, runId).T1, { source: "loop", lastProgressAt: progressAt, minutes: 12 });

	// A record older than the attempt: the last progress is the later instant.
	const startedAt = ago(5);
	setStartedAt(root, runId, "T1", startedAt);
	assertProgress(entries(root, runId).T1, { source: "loop", lastProgressAt: startedAt, minutes: 5 }, "newer start");
});

test("R4.1: without a record, status measures from the attempt's start", async (t) => {
	const { root, runId } = await following(t);
	const startedAt = ago(12);
	setStartedAt(root, runId, "T1", startedAt);
	const expected = { source: "attempt_start", lastProgressAt: startedAt, minutes: 12 };
	assertProgress(entries(root, runId).T1, expected, "no loop.json");

	writeFileSync(loopPath(root, runId), "{ not json");
	assertProgress(entries(root, runId).T1, expected, "unreadable loop.json");
});

test("R4.2: status marks and labels a task over the threshold, and not one under it", async (t) => {
	const { root, runId } = await following(t);
	observe(root);
	const line = () => status(root, [runId]).stdout.split("\n").find((text) => /\bT1\b/.test(text) && /\bbackend\b/.test(text));

	age(root, runId, "T1", 31);
	const stalled = entries(root, runId).T1;
	assert.equal(stalled.stalled, true, `expected stalled: true in ${show(stalled)}`);
	assert.match(line(), new RegExp(`stalled.*\\b${stalled.minutes}\\b`), `the line: ${line()}`);

	age(root, runId, "T1", 29);
	const live = entries(root, runId).T1;
	assert.ok(live.minutes >= 29 && live.minutes <= 30, `expected 29 minutes, got ${live.minutes}`);
	assert.notEqual(live.stalled, true, `29 minutes is not stalled: ${show(live)}`);
	assert.doesNotMatch(line(), /stalled/);
});

test("R4.2: status reads run.stallMinutes", async (t) => {
	const { root, runId } = await following(t, { config: withStallMinutes(10) });
	setStartedAt(root, runId, "T1", ago(11));
	const entry = entries(root, runId).T1;
	assert.equal(entry.stalled, true, `11 of 10 minutes: ${show(entry)}`);
});

function looseObjects(root) {
	const objects = join(root, ".git", "objects");
	return readdirSync(objects)
		.filter((name) => /^[0-9a-f]{2}$/.test(name))
		.reduce((sum, name) => sum + readdirSync(join(objects, name)).length, 0);
}

test("R4.3: status writes no loop.json and adds no git object", async (t) => {
	const { root, runId } = await following(t);
	const readOnly = (label) => {
		// Content git has never seen: any snapshot of the tree would store it.
		writeFile(root, "src/lib/unsnapshotted.txt", `${label}\n`);
		const bytes = () => (existsSync(loopPath(root, runId)) ? readFileSync(loopPath(root, runId), "utf8") : null);
		const before = { loop: bytes(), objects: looseObjects(root) };
		const entry = entries(root, runId).T1;
		status(root, [runId]);
		assert.equal(bytes(), before.loop, `${label}: status wrote loop.json`);
		const after = looseObjects(root);
		assert.equal(after, before.objects, `${label}: loose objects went from ${before.objects} to ${after}`);
		assert.equal(typeof entry.progress_source, "string", `${label}: the progress fields, got ${show(entry)}`);
	};
	readOnly("before any observe");
	assert.ok(!existsSync(loopPath(root, runId)), "status created loop.json");
	observe(root);
	age(root, runId, "T1", 31);
	readOnly("after an observe");
});

test("R4.4: only a running task carries the progress fields", async (t) => {
	const { root, runId } = await following(t);
	const running = entries(root, runId);
	for (const field of FIELDS) {
		assert.ok(field in running.T1, `expected ${field} on the running T1: ${show(running.T1)}`);
		for (const id of ["T2", "T3"]) assert.ok(!(field in running[id]), `${id} is not running but has ${field}`);
	}
	observe(root);
	assert.equal(run(root, ["fail", runId, "T1", "--category", "other", "--repro", "gave up"]).code, 0);
	for (const entry of Object.values(entries(root, runId))) {
		for (const field of FIELDS) {
			assert.ok(!(field in entry), `no task is running, but ${entry.id} has ${field}: ${show(entry)}`);
		}
		assert.notEqual(entry.stalled, true, `no task is running, but ${entry.id} is stalled`);
	}
});
