// Spec 0031, the findings of the final review (R1.11 to R1.14). Everything is
// observed through `aria run accept` and `close` on temporary repositories.
// The text the rules look for is built from parts, so this file holds none of
// it. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { snapshotTree, treeDelta } from "../lib/run-evidence.mjs";
import { escapeControl } from "../lib/terminal-text.mjs";
import { approvedRun, aria, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, git, workspace, writeFile } from "./helpers/workspace.mjs";

const j = (...parts) => parts.join("");
const lines = (...all) => `${all.join("\n")}\n`;
const show = (value) => JSON.stringify(value, null, 1);

const WORDS = [j("sk", "ip"), j("on", "ly"), j("to", "do")];
const IGNORE = j("@ts-", "ignore");
const silencer = (note) => j("// ", IGNORE, ` ${note}`);
const FOCUS = j("it", ".on", 'ly("a", f);');

// --- The fixture -------------------------------------------------------------

const BASE_CONFIG = {
	...CONFIG,
	agents: {
		backend: { ...CONFIG.agents.backend, allowedPaths: ["src/**"] },
		test: { ...CONFIG.agents.test, allowedPaths: ["qa/**"] },
		security: CONFIG.agents.security,
	},
};

const TASKS = lines(
	"# Tasks - shortcut follow-ups fixture",
	"",
	"**Spec ID:** 0001",
	"**Status:** Approved",
	"",
	"- [ ] **T1** Change the code (`backend`) \u2192 R1.1",
	"",
	"  Body of task T1.",
	"",
	"  ```yaml task-meta",
	"  id: T1",
	"  depends_on: []",
	"  allowed_paths:",
	"    - src/**",
	"  verification:",
	"    - node tools/check.mjs",
	"  ```",
);

const fixture = (t) => workspace(t, { config: BASE_CONFIG, tasks: TASKS });

function commitAll(root, message) {
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "--allow-empty", "-m", message]);
}

function writeAll(root, files) {
	for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
}

const setDefaultBranch = (root) => git(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]);

async function started(root) {
	const runId = await approvedRun(root);
	const result = run(root, ["start", runId, "T1"]);
	assert.equal(result.code, 0, result.stdout + result.stderr);
	return runId;
}

// The handoff of T1 that declares exactly what changed since `start`.
function handoffOf(root, runId) {
	const state = JSON.parse(readFileSync(join(root, ".aria/runs", runId, "tasks/T1.json"), "utf8"));
	return handoff(root, "t1.json", {
		task: "T1",
		agent: "backend",
		status: "completed",
		changed_files: treeDelta(root, state.start_tree, snapshotTree(root)).paths,
		requirements: { "R1.1": "ok" },
		evidence: { "R1.1": "node tools/check.mjs" },
		understood: { "R1.1": "The library does the first thing." },
	});
}

const accept = (root, runId) => run(root, ["accept", runId, "T1", handoffOf(root, runId)]);

const acceptText = (root, runId) => aria(["run", "accept", runId, "T1", handoffOf(root, runId)], { cwd: root });

// Accepts a change that holds no shortcut and commits everything.
function acceptClean(root, runId) {
	writeFile(root, "src/lib/clean.txt", "clean\n");
	const result = accept(root, runId);
	assert.equal(result.code, 0, `expected the task to be accepted: ${result.stdout}${result.stderr}`);
	commitAll(root, "accepted change");
}

// A run whose one task is accepted, on a branch that added `files` to `main`.
async function readyToClose(t, files = {}) {
	const root = fixture(t);
	setDefaultBranch(root);
	writeAll(root, files);
	commitAll(root, "work before the run");
	const runId = await started(root);
	acceptClean(root, runId);
	return { root, runId };
}

// A run that cannot make its list: the default branch names an earlier commit
// whose tree is gone from the object store, as in a damaged or partial clone.
// Only the list reads that tree: the merge base is found from the commits, and
// the rest of the close reads `HEAD` and the task's own trees.
async function readyWithoutList(t) {
	const root = fixture(t);
	writeFile(root, "src/only-in-base.txt", "base\n");
	commitAll(root, "base of the default branch");
	setDefaultBranch(root);
	const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
	unlinkSync(join(root, "src/only-in-base.txt"));
	writeAll(root, { "src/b.js": lines(silencer("in the branch")) });
	commitAll(root, "work before the run");
	const runId = await started(root);
	acceptClean(root, runId);
	unlinkSync(join(root, ".git/objects", tree.slice(0, 2), tree.slice(2)));
	assert.throws(() => git(root, ["cat-file", "-e", tree]), "the fixture still holds the tree of the base");
	return { root, runId };
}

function closed(root, runId) {
	const result = run(root, ["close", runId]);
	assert.equal(result.code, 0, `expected the run to close, got exit ${result.code}: ${result.stdout}${result.stderr}`);
	assert.equal(result.json().state, "ready_for_review", result.stdout);
	return result.json();
}

// The one event that moved the run to `ready_for_review`, as stored.
function closeEvent(root, runId) {
	const events = readFileSync(join(root, ".aria/runs", runId, "events.jsonl"), "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line))
		.filter((event) => event.type === "state_changed" && event.to === "ready_for_review");
	assert.equal(events.length, 1, `expected one close event, got ${show(events)}`);
	return events[0];
}

// --- R1.11 -------------------------------------------------------------------

test("R1.11: a longer label that ends in the word of a key is not reported; the whole key is, bare or quoted", async (t) => {
	const root = fixture(t);
	const runId = await started(root);
	const [skip, only, todo] = WORDS;
	const harmless = [
		j('  "a flag ', only, '": true,'),
		j("  'k-", skip, "': true,"),
		j("  read-", only, ": true,"),
		j('  "left ', todo, '": 3,'),
		// The same label shapes, for each of the other words.
		...WORDS.flatMap((word) => [
			j('  "a flag ', word, '": 1,'),
			j("  'a flag ", word, "': 1,"),
			j('  "k-', word, '": 1,'),
			j("  read-", word, ": 1,"),
		]),
	];
	const real = WORDS.flatMap((word) => [
		j("\t", word, ": true,"),
		j("it('a', { ", word, ": true }, f);"),
		j("const o = {", word, " : 1};"),
		j('\t"', word, '": true,'),
		j("\t'", word, "': true,"),
		j('{"', word, '": 1}'),
	]);
	writeFile(root, "src/labels.test.js", lines(...harmless, ...real));

	const result = accept(root, runId);
	assert.equal(result.code, 1, `expected a refusal for the whole keys: ${result.stdout}${result.stderr}`);
	const { findings } = result.json();
	const all = [...harmless, ...real];
	const reported = findings.map((finding) => {
		const match = /^shortcut added: src\/labels\.test\.js:(\d+) /.exec(finding);
		assert.ok(match, `expected only shortcut findings of the file, got ${show(finding)}`);
		return all[Number(match[1]) - 1];
	});
	assert.deepEqual(reported, real, `expected ${real.length} reported lines, got ${show(reported)}`);
});

// --- R1.12 -------------------------------------------------------------------

test("R1.12: the event of the close holds each entry of a short list and its total", async (t) => {
	const { root, runId } = await readyToClose(t, {
		"src/a.test.js": lines("// a", FOCUS),
		"src/b.js": lines(silencer("b")),
	});
	closed(root, runId);
	const event = closeEvent(root, runId);
	assert.deepEqual(
		event.shortcuts,
		[
			{ path: "src/a.test.js", line: 2, rule: j(".on", "ly(") },
			{ path: "src/b.js", line: 1, rule: IGNORE },
		],
		`the event was ${show(event)}`,
	);
	assert.equal(event.shortcuts_total, 2, `the event was ${show(event)}`);
});

test("R1.12: with more than 50, the event holds the first 50 entries and the whole total", async (t) => {
	const thirty = (name) => lines(...Array.from({ length: 30 }, (_, index) => silencer(`${name}${index}`)));
	const { root, runId } = await readyToClose(t, { "src/m-a.js": thirty("a"), "src/m-b.js": thirty("b") });
	closed(root, runId);
	const event = closeEvent(root, runId);
	const entries = (path, count) => Array.from({ length: count }, (_, index) => ({ path, line: index + 1, rule: IGNORE }));
	assert.equal(event.shortcuts?.length, 50, `expected 50 stored entries, the event was ${show(event)}`);
	assert.deepEqual(event.shortcuts, [...entries("src/m-a.js", 30), ...entries("src/m-b.js", 20)]);
	assert.equal(event.shortcuts_total, 60, `expected a total of 60, got ${event.shortcuts_total}`);
});

test("R1.12: with nothing to list, the event holds an empty list and a total of 0", async (t) => {
	const { root, runId } = await readyToClose(t);
	closed(root, runId);
	const event = closeEvent(root, runId);
	assert.deepEqual(event.shortcuts, [], `the event was ${show(event)}`);
	assert.equal(event.shortcuts_total, 0, `the event was ${show(event)}`);
});

// --- R1.13 -------------------------------------------------------------------

test("R1.13: a run whose list cannot be made still closes, with null and the reason, also in the event", async (t) => {
	const { root, runId } = await readyWithoutList(t);
	const body = closed(root, runId);
	assert.equal(body.shortcuts, null, `expected shortcuts null, got ${show(body.shortcuts)}`);
	assert.ok(
		typeof body.shortcuts_error === "string" && body.shortcuts_error.trim() !== "",
		`expected a reason in shortcuts_error, got ${show(body.shortcuts_error)}`,
	);
	const event = closeEvent(root, runId);
	assert.ok(
		typeof event.shortcuts_error === "string" && event.shortcuts_error.trim() !== "",
		`expected a reason in the event, the event was ${show(event)}`,
	);
	assert.ok(!Array.isArray(event.shortcuts), `the event shows a list that was not made: ${show(event)}`);
	assert.notEqual(event.shortcuts_total, 0, `the event shows a total that was not counted: ${show(event)}`);
});

test("R1.13: the plain output says the list is not available, unlike the output of an empty list", async (t) => {
	const broken = await readyWithoutList(t);
	const empty = await readyToClose(t);
	const output = ({ root, runId }) => {
		const result = aria(["run", "close", runId], { cwd: root });
		assert.equal(result.code, 0, `expected the run to close: ${result.stdout}${result.stderr}`);
		return result.stdout.replaceAll(runId, "<run>");
	};
	const unavailable = output(broken);
	const nothing = output(empty);
	const says = (text) =>
		text.split("\n").some((line) => /shortcut/i.test(line) && /\bnot available\b|\bunavailable\b/i.test(line));
	assert.ok(says(unavailable), `no line says the shortcut list is not available: ${show(unavailable)}`);
	assert.ok(!says(nothing), `an empty list is reported as not available: ${show(nothing)}`);
	assert.notEqual(unavailable, nothing);
});

// --- R1.14 -------------------------------------------------------------------

// Every control character but the line feed that ends each output line.
const RAW_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

test("R1.14: the plain output of accept escapes the control characters of a changed file name", async (t) => {
	const root = fixture(t);
	const runId = await started(root);
	const path = "src/a\tb\u001b[31m\r\u007f\u009bc\nd.txt";
	writeFile(root, path, "text\n");
	const result = acceptText(root, runId);
	assert.equal(result.code, 0, `expected the task to be accepted: ${result.stdout}${result.stderr}`);
	assert.doesNotMatch(result.stdout, RAW_CONTROL, `a raw control character was printed: ${show(result.stdout)}`);
	const expected = `  changed  ${escapeControl(path)}`;
	assert.ok(result.stdout.split("\n").includes(expected), `expected the line ${show(expected)} in ${show(result.stdout)}`);
});

test("R1.14: a refused accept escapes the name in each line that prints it", async (t) => {
	const root = fixture(t);
	const runId = await started(root);
	// Outside the territory of the task, so a finding names it too.
	const path = "other/a\u001b[31m\rb.txt";
	writeFile(root, path, "text\n");
	const result = acceptText(root, runId);
	assert.equal(result.code, 1, `expected a refusal: ${result.stdout}${result.stderr}`);
	assert.doesNotMatch(result.stdout, RAW_CONTROL, `a raw control character was printed: ${show(result.stdout)}`);
	const printed = result.stdout.split("\n");
	const changed = `  changed  ${escapeControl(path)}`;
	assert.ok(printed.includes(changed), `expected the line ${show(changed)} in ${show(result.stdout)}`);
	assert.ok(
		printed.some((line) => line.startsWith("  fail  ") && line.includes(escapeControl(path))),
		`no finding names the escaped file: ${show(result.stdout)}`,
	);
});
