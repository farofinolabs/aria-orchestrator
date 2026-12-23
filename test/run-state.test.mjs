import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	appendApproval,
	appendRejection,
	claimEvent,
	consumePreCheckMark,
	createPreCheckMark,
	isApprovalLine,
	readRegistry,
	registryPath,
	resolveCommonDir,
} from "../lib/approval-registry.mjs";
import { loadConfig } from "../lib/config.mjs";
import {
	APPROVAL_MARKER_PATTERN,
	acquireLock,
	approvalProvenanceProblems,
	approvalStatus,
	concurrencyConflicts,
	createRun,
	externalResources,
	graphProblems,
	lockPath,
	planContract,
	planDigest,
	presentPlan,
	readDefects,
	readManifest,
	readiness,
	recordApproval,
	MAX_TASK_FAILURES,
	recordDefect,
	recoverLock,
	releaseLock,
	runPath,
	saveManifest,
	taskIsBlockedByDefects,
	transition,
	writeJsonAtomic,
} from "../lib/run-state.mjs";
import { CONFIG, PARALLEL_TASKS, SPEC, TASKS, git, workspace, writeFile } from "./helpers/workspace.mjs";

const HOOK_DIGEST = "a".repeat(64);

function newRun(root) {
	return createRun(root, {
		spec: SPEC,
		worktree: root,
		branch: "main",
		baseCommit: git(root, ["rev-parse", "HEAD"]),
	});
}

// Present the plan and write the human click to the registry, strictly after
// the presentation.
async function presentAndClick(root, runId, { approves, forRun = runId } = {}) {
	const { prefix } = presentPlan(root, runId);
	await sleep(5);
	return appendApproval(resolveCommonDir(root), {
		approves: approves ?? prefix,
		runId: forRun,
		hookDigest: HOOK_DIGEST,
	});
}

function record(root, runId, eventId) {
	return recordApproval(root, runId, {
		eventId,
		tasksBlob: git(root, ["rev-parse", `HEAD:specs/${SPEC}/tasks.md`]),
		headCommit: git(root, ["rev-parse", "HEAD"]),
		acceptedHookDigests: [HOOK_DIGEST],
	});
}

async function approvedRun(root) {
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId);
	return record(root, runId, event.id);
}

// --- Run manifest ----------------------------------------------------------

test("createRun records identity, spec, branch, base commit and plan digest", (t) => {
	const root = workspace(t);
	const manifest = newRun(root);
	assert.equal(manifest.state, "planned");
	assert.equal(manifest.spec, SPEC);
	assert.equal(manifest.branch, "main");
	assert.equal(manifest.base_commit, git(root, ["rev-parse", "HEAD"]));
	assert.equal(manifest.common_dir, resolveCommonDir(root));
	assert.equal(manifest.plan_digest, planDigest(planContract(root, SPEC)));
	assert.deepEqual(readManifest(root, manifest.run_id), manifest);
	assert.match(runPath(root, manifest.run_id), /\.aria\/runs\//);
});

test("the plan contract binds the config digest", (t) => {
	const root = workspace(t);
	const before = planDigest(planContract(root, SPEC));
	const config = JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8"));
	config.agents.backend.allowedPaths.push("docs/**");
	writeFile(root, "aria.config.json", JSON.stringify(config));
	assert.notEqual(planDigest(planContract(root, SPEC)), before);
});

test("an evidence paragraph or a checkbox does not change the plan; a task body does", (t) => {
	const root = workspace(t);
	const path = join(root, "specs", SPEC, "tasks.md");
	const digest = () => planDigest(planContract(root, SPEC));
	const original = readFileSync(path, "utf8");
	const before = digest();
	writeFileSync(
		path,
		original
			.replace("- [ ] **T1**", "- [x] **T1**")
			.replace("Body of task T1.", "Body of task T1.\n\n  Done on 2026-11-27, commit abc."),
	);
	assert.equal(digest(), before);
	writeFileSync(path, original.replace("Body of task T1.", "Body of task T1, plus more."));
	assert.notEqual(digest(), before);
});

test("graphProblems reports unknown owners, missing dependencies and cycles", () => {
	const node = (id, depends_on, extra = {}) => ({ id, owner: "b", depends_on, ...extra });
	const problems = graphProblems({
		nodes: [
			node("T1", ["T2"]),
			node("T2", ["T1"]),
			node("T3", ["T9"], { unknown_owner: true, owner: "ghost" }),
		],
	});
	assert.ok(problems.includes('T3: unknown owner "ghost"'));
	assert.ok(problems.includes('T3: missing dependency "T9"'));
	assert.ok(problems.some((p) => p.startsWith("cycle: T1 → T2 → T1")));
});

test("createRun refuses an invalid graph and creates no state", (t) => {
	const root = workspace(t, { tasks: "- [ ] **T1** Ghost (`ghost`) → R1.1\n" });
	assert.throws(() => newRun(root), /invalid graph: T1: unknown owner/);
});

test("transitions: only allowed ones, and never directly to approved", (t) => {
	const root = workspace(t);
	const manifest = newRun(root);
	assert.throws(() => transition(manifest, "running"), /not allowed: planned → running/);
	assert.throws(
		() => transition({ ...manifest, state: "awaiting_approval" }, "approved"),
		/only reached through record-approval/,
	);
	assert.equal(transition(manifest, "cancelled").state, "cancelled");
});

test("a hand-edited or corrupted manifest is refused", (t) => {
	const root = workspace(t);
	const manifest = newRun(root);
	const path = join(runPath(root, manifest.run_id), "manifest.json");
	writeJsonAtomic(path, { ...manifest, state: "approved" });
	assert.throws(() => readManifest(root, manifest.run_id), /without an approval record/);
	writeFileSync(path, "{");
	assert.throws(() => readManifest(root, manifest.run_id), /corrupted manifest/);
	assert.throws(() => runPath(root, "../escape"), /invalid run id/);
});

// --- Approval --------------------------------------------------------------

test("the approval marker is the whole message, in either locale", () => {
	assert.equal(APPROVAL_MARKER_PATTERN.exec("approve 0123456789ab")[1], "0123456789ab");
	assert.ok(APPROVAL_MARKER_PATTERN.test("  aprovo 0123456789abcdef "));
	assert.ok(!APPROVAL_MARKER_PATTERN.test("I don't approve 0123456789ab"));
	assert.ok(!APPROVAL_MARKER_PATTERN.test("approve 0123456"));
});

test("a click on the presented prefix approves the run", async (t) => {
	const root = workspace(t);
	const manifest = await approvedRun(root);
	assert.equal(manifest.state, "approved");
	assert.deepEqual(approvalProvenanceProblems(root, manifest), []);
	assert.deepEqual(approvalStatus(root, manifest), { valid: true, reasons: [] });
});

test("without a human event the run is not approved", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	presentPlan(root, runId);
	assert.throws(
		() => record(root, runId, "20261127T000000Z-00000000"),
		/not found or without an approval marker/,
	);
	assert.equal(readManifest(root, runId).state, "awaiting_approval");
});

test("approval requires a presented plan", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	saveManifest(root, transition(readManifest(root, runId), "awaiting_approval"));
	assert.throws(() => record(root, runId, "20261127T000000Z-00000000"), /no plan presented/);
});

test("an event with the prefix of another digest is refused", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId, { approves: "0123456789ab" });
	assert.throws(() => record(root, runId, event.id), /does not match the last presented plan/);
});

test("an event for another run does not approve this one", async (t) => {
	const root = workspace(t);
	const first = newRun(root).run_id;
	const second = newRun(root).run_id;
	presentPlan(root, second);
	const event = await presentAndClick(root, first, { forRun: second });
	assert.throws(() => record(root, first, event.id), /approved run .* not/);
});

test("an event written by an unversioned hook is refused", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId);
	assert.throws(
		() =>
			recordApproval(root, runId, {
				eventId: event.id,
				tasksBlob: "x",
				headCommit: "y",
				acceptedHookDigests: ["b".repeat(64)],
			}),
		/question hook other than the versioned one/,
	);
});

test("an event earlier than the last presentation is refused", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId);
	await sleep(5);
	presentPlan(root, runId);
	assert.throws(() => record(root, runId, event.id), /predates the last presentation/);
});

test("a plan changed after its presentation must be presented again", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId);
	const path = join(root, "specs", SPEC, "tasks.md");
	writeFileSync(path, readFileSync(path, "utf8").replace("Body of task T2.", "Wider T2."));
	assert.throws(() => record(root, runId, event.id), /present it again/);
});

test("an event already consumed by another run is refused", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const event = await presentAndClick(root, runId);
	claimEvent(resolveCommonDir(root), event.id, "20261127T000000Z-abcdef");
	assert.throws(() => record(root, runId, event.id), /already approved another run/);
});

test("widening a task body or its allowed_paths after approval voids it", async (t) => {
	for (const [from, to] of [
		["Body of task T2.", "Body of task T2, and also delete the database."],
		["  allowed_paths:\n    - src/lib/**\n  verification:\n    - node tools/check.mjs\n  ```\n\n- [ ] **T3**", "  allowed_paths:\n    - src/**\n  verification:\n    - node tools/check.mjs\n  ```\n\n- [ ] **T3**"],
	]) {
		const root = workspace(t);
		const manifest = await approvedRun(root);
		const path = join(root, "specs", SPEC, "tasks.md");
		const source = readFileSync(path, "utf8");
		assert.ok(source.includes(from), `fixture contains ${JSON.stringify(from)}`);
		writeFileSync(path, source.replace(from, to));
		const status = approvalStatus(root, manifest);
		assert.equal(status.valid, false);
		assert.ok(status.reasons.some((r) => r.includes("differs from the approved one")));
	}
});

test("changing .claude/settings.json after approval voids it", async (t) => {
	const root = workspace(t);
	const manifest = await approvedRun(root);
	writeFile(root, ".claude/settings.json", '{ "hooks": { "PreToolUse": [] } }\n');
	assert.deepEqual(approvalStatus(root, manifest).reasons, [
		".claude/settings.json changed after the approval",
	]);
	assert.equal(
		approvalStatus(root, manifest, { plannedControlEdits: [".claude/settings.json"] }).valid,
		true,
	);
});

test("an approval forged in the manifest has no provenance", async (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const { digest } = presentPlan(root, runId);
	const forged = {
		...readManifest(root, runId),
		state: "approved",
		approval: {
			event_id: "20261127T000000Z-00000000",
			digest,
			base_commit: "x",
			tasks_blob: "y",
			recorded_at: new Date().toISOString(),
		},
	};
	saveManifest(root, forged);
	const problems = approvalProvenanceProblems(root, forged);
	assert.ok(problems.includes("approval in the manifest without an `approval_recorded` event"));
	assert.ok(problems.includes("approval without a matching human event"));
	assert.equal(approvalStatus(root, forged).valid, false);
});

test("an approval loses provenance when the event's consumption is missing", async (t) => {
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const consumed = join(
		resolveCommonDir(root),
		"aria",
		"consumed",
		`${manifest.approval.event_id}.json`,
	);
	writeFileSync(consumed, `${JSON.stringify({ run_id: "20261127T000000Z-abcdef" })}\n`);
	assert.ok(
		approvalProvenanceProblems(root, manifest).includes(
			"approval event without a consumption recorded for this run",
		),
	);
});

// --- Registry ----------------------------------------------------------------

test("registry lines need the exact key set of their type", (t) => {
	const root = workspace(t);
	const commonDir = resolveCommonDir(root);
	const good = appendApproval(commonDir, {
		approves: "0123456789ab",
		runId: "20261127T000000Z-abcdef",
		hookDigest: HOOK_DIGEST,
	});
	appendRejection(commonDir, { source: "UserPromptSubmit", reason: "source_not_user" });
	const lines = [
		{ ...good, extra: 1 },
		{ ...good, rejected: "subagent" },
		{ ...good, source: "UserPromptSubmit" },
		"garbage",
	];
	writeFileSync(
		registryPath(commonDir),
		`${readFileSync(registryPath(commonDir), "utf8")}${lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n")}\n`,
	);
	const registry = readRegistry(commonDir);
	assert.equal(registry.approvals.length, 1);
	assert.equal(registry.rejections.length, 1);
	assert.equal(registry.invalidLines, 4);
	assert.ok(!isApprovalLine({ ...good, approves: "0123456" }));
	assert.throws(
		() => appendRejection(commonDir, { source: "UserPromptSubmit", reason: "because" }),
		/out of shape/,
	);
});

test("the registry is shared by linked worktrees", async (t) => {
	const root = workspace(t);
	const linked = `${root}-linked`;
	git(root, ["worktree", "add", "-q", linked]);
	t.after(() => rmSync(linked, { recursive: true, force: true }));
	assert.equal(resolveCommonDir(linked), resolveCommonDir(root));
	assert.equal(resolveCommonDir("relative/path"), null);
	// A click recorded from the linked worktree approves the main one's run.
	const { run_id: runId } = newRun(root);
	const { prefix } = presentPlan(root, runId);
	await sleep(5);
	const event = appendApproval(resolveCommonDir(linked), {
		approves: prefix,
		runId,
		hookDigest: HOOK_DIGEST,
	});
	assert.equal(record(root, runId, event.id).state, "approved");
});

test("the PreToolUse mark is valid once, for the same session and tool use", (t) => {
	const root = workspace(t);
	const commonDir = resolveCommonDir(root);
	createPreCheckMark(commonDir, "session-1", "tool-1");
	assert.throws(() => createPreCheckMark(commonDir, "session-1", "tool-1"), /EEXIST/);
	assert.equal(consumePreCheckMark(commonDir, "session-2", "tool-1"), false);
	assert.equal(consumePreCheckMark(commonDir, "session-1", "tool-1"), true);
	assert.equal(consumePreCheckMark(commonDir, "session-1", "tool-1"), false);
	assert.equal(consumePreCheckMark(commonDir, "../x", "tool-1"), false);
});

// --- Dispatch and concurrency ----------------------------------------------

function parallelContract(t) {
	const root = workspace(t, { tasks: PARALLEL_TASKS });
	return { root, contract: planContract(root, SPEC) };
}

const running = (...ids) =>
	Object.fromEntries(ids.map((id) => [id, { task_id: id, state: "running" }]));

test("a task whose dependency is not completed is not ready", (t) => {
	const { contract } = parallelContract(t);
	const ready = readiness(contract, {}, () => true);
	assert.deepEqual(ready.find((r) => r.id === "T2").blockers, ["T1 not completed"]);
	const done = { T1: { task_id: "T1", state: "completed" } };
	assert.deepEqual(readiness(contract, done, () => true).find((r) => r.id === "T2").blockers, []);
	assert.deepEqual(
		readiness(contract, done, () => false).find((r) => r.id === "T2").blockers,
		["T1 has invalidated evidence"],
	);
});

test("concurrency: at most three, one per owner, no shared territory or resource", (t) => {
	const { contract } = parallelContract(t);
	assert.deepEqual(concurrencyConflicts(contract, running("T1", "T3"), "T9"), []);
	assert.match(
		concurrencyConflicts(contract, running("T1", "T3", "T9"), "T10").join(";"),
		/3 tasks already running/,
	);
	assert.match(concurrencyConflicts(contract, running("T1"), "T5").join(";"), /same owner "backend"/);
	assert.match(concurrencyConflicts(contract, running("T1"), "T10").join(";"), /territory shared with T1/);
	assert.match(
		concurrencyConflicts(contract, running("T3"), "T4").join(";"),
		/exclusive resource port:3000 in use by T3/,
	);
});

const inState = (state, ...ids) =>
	Object.fromEntries(ids.map((id) => [id, { task_id: id, state }]));

// R1.1: an unaccepted change from a failed or unknown attempt keeps its owner.
test("concurrency R1.1: a failed or unknown task holds its owner", (t) => {
	const { contract } = parallelContract(t);
	for (const state of ["failed", "unknown"]) {
		const conflicts = concurrencyConflicts(contract, inState(state, "T1"), "T5").join(";");
		assert.match(conflicts, /T1/, state);
		assert.match(conflicts, /backend/, state);
		assert.match(conflicts, new RegExp(state), state);
	}
});

// R1.2: ... and its territory.
test("concurrency R1.2: a failed task holds its territory against another owner", (t) => {
	const { contract } = parallelContract(t);
	// T10 (performance) overlaps T1's src/lib/**.
	const conflicts = concurrencyConflicts(contract, inState("failed", "T1"), "T10").join(";");
	assert.match(conflicts, /territory shared with T1/);
	assert.deepEqual(concurrencyConflicts(contract, inState("failed", "T1"), "T9"), []);
});

// Spec 0007 R3.1 (guard): a failed task's exclusive resource is released.
test("concurrency R3.1 (0007): a failed or unknown task does not hold its exclusive resource", (t) => {
	const { contract } = parallelContract(t);
	// T3 declares port:3000; T4 has another owner and a disjoint territory.
	for (const state of ["failed", "unknown"]) {
		assert.deepEqual(concurrencyConflicts(contract, inState(state, "T3"), "T4"), [], state);
	}
});

// R1.4: the held task itself is never refused for holding its own owner.
test("concurrency R1.4: a task is never in conflict with itself", (t) => {
	const { contract } = parallelContract(t);
	for (const state of ["failed", "unknown", "running"]) {
		assert.deepEqual(concurrencyConflicts(contract, inState(state, "T1"), "T1"), [], state);
	}
});

// R1.6: only running tasks count toward the limit of three.
test("concurrency R1.6: the limit of three counts only running tasks", (t) => {
	const { contract } = parallelContract(t);
	const failedOne = { ...running("T3", "T4", "T9"), ...inState("failed", "T6") };
	assert.match(concurrencyConflicts(contract, failedOne, "T10").join(";"), /3 tasks already running/);
	const twoRunning = { ...running("T3", "T4"), ...inState("failed", "T6") };
	assert.doesNotMatch(concurrencyConflicts(contract, twoRunning, "T9").join(";"), /already running/);
});

test("external resources come from the config", (t) => {
	const { root, contract } = parallelContract(t);
	const t7 = contract.nodes.find((n) => n.id === "T7");
	const t3 = contract.nodes.find((n) => n.id === "T3");
	assert.deepEqual(externalResources(t7, loadConfig(root)), ["neon:test"]);
	assert.deepEqual(externalResources(t3, loadConfig(root)), []);
});

// --- Defects -----------------------------------------------------------------

test("the third failure of the same defect blocks", (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const defect = (n) => ({
		task: "T1",
		owner: "backend",
		requirement: "R1.1",
		category: "verification_failed",
		reproduction: "node tools/check.mjs fails",
		changeDigest: `change-${n}`,
	});
	assert.equal(recordDefect(root, runId, defect(1)).decision, "route_to_owner");
	assert.equal(recordDefect(root, runId, defect(2)).decision, "route_to_owner");
	const third = recordDefect(root, runId, defect(3));
	assert.equal(third.decision, "blocked");
	assert.equal(third.attempts, 3);
	assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, 1);
});

// #45: a worker that varies the text a finding quotes gets a new defect key
// each attempt; the task's own limit still stops it.
test("the fifth failure of one task blocks it, whatever the defect keys", (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const defect = (n) => ({
		task: "T1",
		owner: "backend",
		category: "missing_evidence",
		reproduction: `handoff marks R9.${n}, which does not belong to T1`,
		changeDigest: `change-${n}`,
	});
	for (let n = 1; n < MAX_TASK_FAILURES; n += 1) {
		assert.equal(recordDefect(root, runId, defect(n)).decision, "route_to_owner", `failure ${n}`);
	}
	assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, 0);
	const last = recordDefect(root, runId, defect(MAX_TASK_FAILURES));
	assert.equal(last.decision, "blocked");
	assert.match(last.reason, /across its defects/);
	assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, MAX_TASK_FAILURES);
	// Another task's count is its own.
	assert.equal(recordDefect(root, runId, { ...defect(1), task: "T2" }).decision, "route_to_owner");
	assert.equal(taskIsBlockedByDefects(root, runId, "T2").length, 0);
});

test("two failures in a row with the same content block before the third", (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const defect = {
		task: "T1",
		category: "delta_mismatch",
		reproduction: "x",
		changeDigest: "same",
	};
	recordDefect(root, runId, defect);
	const second = recordDefect(root, runId, defect);
	assert.equal(second.decision, "blocked");
	assert.match(second.reason, /no progress/);
});

test("rewording a reproduction (case, spaces, hashes) does not reset the counter", (t) => {
	const root = workspace(t);
	const { run_id: runId } = newRun(root);
	const base = { task: "T1", category: "verification_failed" };
	const a = recordDefect(root, runId, { ...base, reproduction: "Check FAILS at 0123456789abcdef" });
	const b = recordDefect(root, runId, { ...base, reproduction: "check   fails at fedcba9876543210" });
	assert.equal(a.defect_key, b.defect_key);
	assert.equal(b.attempts, 2);
	const c = recordDefect(root, runId, { ...base, reproduction: "a different failure" });
	assert.notEqual(c.defect_key, a.defect_key);
	assert.equal(Object.keys(readDefects(root, runId)).length, 2);
	assert.throws(() => recordDefect(root, runId, { ...base, category: "bad" }), /unknown defect category/);
});

// --- Locks -------------------------------------------------------------------

test("locks: exclusive, reentrant for the same run, released only by their run", (t) => {
	const root = workspace(t);
	const locks = join(resolveCommonDir(root), "aria", "locks");
	const owner = { run_id: "20261127T000000Z-aaaaaa", worktree: root };
	assert.equal(acquireLock(locks, "resource:port:3000", owner).acquired, true);
	assert.equal(acquireLock(locks, "resource:port:3000", owner).reentrant, true);
	const other = acquireLock(locks, "resource:port:3000", { ...owner, run_id: "20261127T000000Z-bbbbbb" });
	assert.equal(other.acquired, false);
	assert.equal(other.holder.run_id, owner.run_id);
	assert.equal(releaseLock(locks, "resource:port:3000", "20261127T000000Z-bbbbbb").released, false);
	assert.equal(releaseLock(locks, "resource:port:3000", owner.run_id).released, true);
	assert.throws(() => acquireLock(locks, "Bad Key", owner), /invalid lock key/);
});

test("recoverLock keeps a lock whose holder is running and frees it once finished", (t) => {
	const root = workspace(t);
	const locks = join(resolveCommonDir(root), "aria", "locks");
	const manifest = newRun(root);
	const owner = { run_id: manifest.run_id, task_id: "T1", worktree: root };
	acquireLock(locks, "resource:port:3000", owner);
	const tasksDir = join(runPath(root, manifest.run_id), "tasks");
	mkdirSync(tasksDir, { recursive: true });
	writeJsonAtomic(join(tasksDir, "T1.json"), { task_id: "T1", state: "running" });
	const kept = recoverLock(locks, "resource:port:3000");
	assert.equal(kept.recovered, false);
	assert.match(kept.reason, /still running: lock kept/);
	writeJsonAtomic(join(tasksDir, "T1.json"), { task_id: "T1", state: "unknown" });
	assert.equal(recoverLock(locks, "resource:port:3000").recovered, true);
});

test("a lock held on another host is never recovered", (t) => {
	const root = workspace(t);
	const locks = join(resolveCommonDir(root), "aria", "locks");
	const manifest = newRun(root);
	acquireLock(locks, "worktree:main", { run_id: manifest.run_id, worktree: root });
	saveManifest(root, transition(manifest, "cancelled"));
	const path = lockPath(locks, "worktree:main");
	const record = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify({ ...record, host: "elsewhere.example" }));
	const result = recoverLock(locks, "worktree:main");
	assert.equal(result.recovered, false);
	assert.match(result.reason, /another host/);
});

// --- Spec 0014, R1: the approved plan is kept apart from the presented one ---------------

const approvedPlanPath = (root, runId) => join(runPath(root, runId), "approved-plan.json");

// Changes T2's body, commits it and presents the plan again; returns the new digest.
function replanWithAnotherBody(root, runId, text) {
	const path = join(root, "specs", SPEC, "tasks.md");
	writeFileSync(path, readFileSync(path, "utf8").replace("Body of task T2.", text));
	git(root, ["commit", "-q", "-am", `replan: ${text}`]);
	return presentPlan(root, runId).digest;
}

test("R1.1 (0014): recording an approval writes approved-plan.json, the contract whose digest is approval.digest", async (t) => {
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const stored = JSON.parse(readFileSync(approvedPlanPath(root, manifest.run_id), "utf8"));
	assert.equal(planDigest(stored), manifest.approval.digest);
	assert.deepEqual(stored, JSON.parse(readFileSync(join(runPath(root, manifest.run_id), "plan.json"), "utf8")));
});

test("R1.2 (0014): run plan after an approval leaves approved-plan.json byte for byte, whatever digest it presents", async (t) => {
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const before = readFileSync(approvedPlanPath(root, manifest.run_id));
	// The same plan again, then another plan.
	presentPlan(root, manifest.run_id);
	assert.deepEqual(readFileSync(approvedPlanPath(root, manifest.run_id)), before);
	const other = replanWithAnotherBody(root, manifest.run_id, "A different T2.");
	assert.notEqual(other, manifest.approval.digest);
	assert.deepEqual(readFileSync(approvedPlanPath(root, manifest.run_id)), before);
	// plan.json follows the presentation; approved-plan.json does not.
	assert.equal(planDigest(JSON.parse(readFileSync(join(runPath(root, manifest.run_id), "plan.json"), "utf8"))), other);
});

test("R1.6 (0014): a later approval of the same run replaces approved-plan.json with the newly approved plan", async (t) => {
	const root = workspace(t);
	const first = await approvedRun(root);
	const runId = first.run_id;
	const before = readFileSync(approvedPlanPath(root, runId), "utf8");
	const digest = replanWithAnotherBody(root, runId, "A replanned T2.");
	await sleep(5);
	const event = await appendApproval(resolveCommonDir(root), {
		approves: digest.slice(0, 12),
		runId,
		hookDigest: HOOK_DIGEST,
	});
	const second = record(root, runId, event.id);
	assert.equal(second.approval.digest, digest);
	const after = readFileSync(approvedPlanPath(root, runId), "utf8");
	assert.notEqual(after, before);
	assert.equal(planDigest(JSON.parse(after)), digest);
});

// --- Spec 0016: `lead` as a task owner ---------------------------------------------

const leadTask = (id, paths, verification = ["node tools/check.mjs"]) => `- [ ] **${id}** Lead task (\`lead\`) → R1.1

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: []
${paths.length ? `  allowed_paths:\n${paths.map((path) => `    - ${path}`).join("\n")}` : "  allowed_paths: []"}
${verification.length ? `  verification:\n${verification.map((command) => `    - ${command}`).join("\n")}` : "  verification: []"}
  \`\`\`
`;
const leadTasks = (...blocks) => `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${blocks.join("\n")}`;

// The digest of the fixture plan (agents only), computed on `main` before spec
// 0016 changed the graph. It must not move: a plan without a `lead` task gains
// no key, so an approved plan keeps its digest.
const AGENTS_ONLY_DIGEST = "d3390b807db493568ca4d22abe0224a66e25a0a92ffed127da50d5921c73f149";

test("R1.4 (0016): the digest of an agents-only plan is the one recorded before this spec", (t) => {
	const root = workspace(t);
	const contract = planContract(root, SPEC);
	const { handoff_contract: _handoffContract, ...legacy } = contract;
	assert.equal(planDigest(legacy), AGENTS_ONLY_DIGEST);
	for (const node of contract.nodes) assert.equal(Object.hasOwn(node, "owner_problems"), false, node.id);
});

test("R1.2 (0016): a plan with a lead task creates the run, and the node holds the task-meta paths and verification", (t) => {
	const root = workspace(t, { tasks: leadTasks(leadTask("T1", [".github/**", "package.json"], ["node tools/check.mjs"])) });
	const manifest = newRun(root);
	assert.equal(manifest.state, "planned");
	const contract = planContract(root, SPEC);
	assert.deepEqual(graphProblems(contract), []);
	const [node] = contract.nodes;
	assert.equal(node.owner, "lead");
	assert.equal(node.unknown_owner, false);
	assert.deepEqual(node.allowed_paths, [".github/**", "package.json"]);
	assert.deepEqual(node.verification, ["node tools/check.mjs"]);
	assert.equal(Object.hasOwn(node, "owner_problems"), false);
});

// Each case: a lead task that breaks one rule of R2.
const REFUSED_LEAD_TASKS = {
	"R2.1 no allowed_paths": leadTasks(leadTask("T1", [])),
	"R2.2 no verification": leadTasks(leadTask("T1", [".github/**"], [])),
	"R2.3 overlaps an agent's territory": leadTasks(leadTask("T1", ["src/lib/x.mjs"])),
	"R2.3 case variant of a territory": leadTasks(leadTask("T1", ["SRC/LIB/**"])),
	"R2.4 sensitive path": leadTasks(leadTask("T1", [".aria/**"])),
	"R2.4 the config file": leadTasks(leadTask("T1", ["aria.config.json"])),
	"R2.5 absolute path": leadTasks(leadTask("T1", ["/x"])),
	"R2.5 unnormalised path": leadTasks(leadTask("T1", ["a/../b"])),
};

for (const [name, tasks] of Object.entries(REFUSED_LEAD_TASKS)) {
	test(`R2.6 (0016): run plan refuses the run and creates no state: ${name}`, async (t) => {
		const root = workspace(t, { tasks });
		const { graphFindings } = await import("../lib/validate.mjs");
		const { buildExecutionGraph } = await import("../lib/execution-graph.mjs");
		const config = loadConfig(root);
		const expected = graphFindings(buildExecutionGraph(join(root, "specs"), SPEC, config), config).filter((finding) => finding.startsWith("T1:") && !/is not an agent/.test(finding));
		assert.ok(expected.length > 0, "validate graph reports the problem");
		assert.throws(
			() => newRun(root),
			(error) => {
				assert.match(error.message, /^invalid graph: /);
				for (const message of expected) assert.ok(error.problems.includes(message), `${message} is missing from: ${error.problems.join(" | ")}`);
				assert.equal(error.problems.some((problem) => /unknown owner/.test(problem)), false);
				return true;
			},
		);
		assert.equal(existsSync(join(root, ".aria", "runs")) ? readdirSync(join(root, ".aria", "runs")).length : 0, 0);
	});
}

// --- Spec 0018: approvedRunPlan reads the plan the owner approved --------------------

// Loaded on demand so that the tests of the other specs in this file still run
// while the function does not exist.
async function approvedRunPlanOf() {
	const { approvedRunPlan } = await import("../lib/run-state.mjs");
	assert.equal(typeof approvedRunPlan, "function", "lib/run-state.mjs exports approvedRunPlan");
	return approvedRunPlan;
}

const readPlanFile = (root, runId, name) => JSON.parse(readFileSync(join(runPath(root, runId), name), "utf8"));

test("R2.1 (0018): approvedRunPlan returns the plan in approved-plan.json, whatever tasks.md says now", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const plan = approvedRunPlan(root, manifest);
	assert.deepEqual(plan, readPlanFile(root, manifest.run_id, "approved-plan.json"));
	assert.equal(planDigest(plan), manifest.approval.digest);
	// tasks.md is never read: editing it changes nothing.
	const path = join(root, "specs", SPEC, "tasks.md");
	writeFileSync(path, readFileSync(path, "utf8").replace("Body of task T2.", "Another T2."));
	assert.deepEqual(approvedRunPlan(root, manifest), plan);
});

test("R2.1 (0018): approvedRunPlan keeps the approved plan after run plan presents another one", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const before = approvedRunPlan(root, manifest);
	replanWithAnotherBody(root, manifest.run_id, "A different T2.");
	assert.deepEqual(approvedRunPlan(root, manifest), before);
});

test("R2.2 (0018): with no approved-plan.json, approvedRunPlan returns plan.json when it hashes to the approval", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	rmSync(approvedPlanPath(root, manifest.run_id));
	const plan = approvedRunPlan(root, manifest);
	assert.deepEqual(plan, readPlanFile(root, manifest.run_id, "plan.json"));
	assert.equal(planDigest(plan), manifest.approval.digest);
});

test("R2.2 (0018): with no approved-plan.json, approvedRunPlan returns null when plan.json does not hash to the approval", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	replanWithAnotherBody(root, manifest.run_id, "A different T2.");
	rmSync(approvedPlanPath(root, manifest.run_id));
	assert.equal(approvedRunPlan(root, manifest), null);
});

test("R2.4 (0018): an approved-plan.json that does not hash gives null, even when plan.json does", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	const plan = readPlanFile(root, manifest.run_id, "approved-plan.json");
	assert.equal(planDigest(readPlanFile(root, manifest.run_id, "plan.json")), manifest.approval.digest);
	for (const node of plan.nodes) node.node_digest = "0".repeat(64);
	writeFileSync(approvedPlanPath(root, manifest.run_id), `${JSON.stringify(plan)}\n`);
	assert.equal(approvedRunPlan(root, manifest), null);
});

test("R2.3 (0018): approvedRunPlan returns null for a run with no approval, a non-JSON file and a plan naming another spec", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	assert.notEqual(approvedRunPlan(root, manifest), null, "control: the approved run has a plan");
	const { approval, ...withoutApproval } = manifest;
	assert.equal(approvedRunPlan(root, withoutApproval), null, "no recorded approval");
	assert.equal(approvedRunPlan(root, { ...manifest, spec: "0002-other" }), null, "a plan naming another spec");
	writeFileSync(approvedPlanPath(root, manifest.run_id), "not json\n");
	assert.equal(approvedRunPlan(root, manifest), null, "not JSON");
	writeFileSync(approvedPlanPath(root, manifest.run_id), "");
	assert.equal(approvedRunPlan(root, manifest), null, "empty file");
});

test("R2.3 (0018): approvedRunPlan never throws and never falls back to tasks.md when the run directory is gone", async (t) => {
	const approvedRunPlan = await approvedRunPlanOf();
	const root = workspace(t);
	const manifest = await approvedRun(root);
	rmSync(approvedPlanPath(root, manifest.run_id));
	rmSync(join(runPath(root, manifest.run_id), "plan.json"));
	assert.equal(approvedRunPlan(root, manifest), null);
});

// --- Spec 0021: expect_red and repeat in the plan node and its digest (R1.10, R1.12, R3.2) ---

function redTasksText({ red, repeat, verification = ["node tools/check.mjs"], t2Verification = ["node tools/check.mjs"] } = {}) {
	const list = (key, items) => (items === undefined ? "" : `  ${key}:\n${items.map((item) => `    - ${item}`).join("\n")}\n`);
	const task = (id, dependsOn, requirement, extra, checks) => `- [ ] **${id}** Task ${id} (\`backend\`) → ${requirement}

  Body of task ${id}.

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${dependsOn.join(", ")}]
  allowed_paths:
    - src/lib/**
${extra}${list("verification", checks)}  \`\`\`
`;
	return `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${task("T1", [], "R1.1", `${list("expect_red", red)}${repeat === undefined ? "" : `  repeat: ${repeat}\n`}`, verification)}\n${task("T2", ["T1"], "R1.2", "", t2Verification)}`;
}

// planContract, as an assertion: a config this spec accepts must load.
function nodesOf(root) {
	let contract;
	assert.doesNotThrow(() => {
		contract = planContract(root, SPEC);
	}, "the plan contract loads");
	return contract.nodes;
}

test("R1.10: the plan node carries expect_red and repeat when declared, and a task without them has neither key", (t) => {
	const root = workspace(t, { tasks: redTasksText({ red: ["node tools/exit.mjs 1"], repeat: 3 }) });
	const [t1, t2] = nodesOf(root);
	assert.deepEqual(t1.expect_red, ["node tools/exit.mjs 1"]);
	assert.equal(String(t1.repeat), "3");
	assert.equal("expect_red" in t2, false);
	assert.equal("repeat" in t2, false);
});

test("R1.10: expect_red and repeat change the node digest and the plan digest, only for the task that declares them", (t) => {
	const digestsOf = (options) => {
		const root = workspace(t, { tasks: redTasksText(options) });
		return { nodes: nodesOf(root), plan: planDigest(planContract(root, SPEC)) };
	};
	const plain = digestsOf({});
	const withRed = digestsOf({ red: ["node tools/exit.mjs 1"] });
	assert.equal("expect_red" in withRed.nodes[0], true, "the node carries expect_red");
	assert.notEqual(withRed.nodes[0].node_digest, plain.nodes[0].node_digest);
	assert.equal(withRed.nodes[1].node_digest, plain.nodes[1].node_digest, "T2 declares nothing: same node, same digest");
	assert.notEqual(withRed.plan, plain.plan);

	const otherRed = digestsOf({ red: ["node tools/exit.mjs 2"] });
	assert.notEqual(otherRed.nodes[0].node_digest, withRed.nodes[0].node_digest, "another command");
	const twoReds = digestsOf({ red: ["node tools/exit.mjs 1", "node tools/exit.mjs 2"] });
	assert.notEqual(twoReds.nodes[0].node_digest, withRed.nodes[0].node_digest, "another list");

	const withRepeat = digestsOf({ repeat: 2 });
	assert.equal("repeat" in withRepeat.nodes[0], true, "the node carries repeat");
	assert.notEqual(withRepeat.nodes[0].node_digest, plain.nodes[0].node_digest);
	assert.notEqual(withRepeat.nodes[0].node_digest, digestsOf({ repeat: 3 }).nodes[0].node_digest, "another count");
	assert.notEqual(withRepeat.plan, plain.plan);
});

test("R1.10: a task that declares neither keeps the node digest and the plan digest it had", (t) => {
	const rootWith = workspace(t, { tasks: redTasksText({ red: ["node tools/exit.mjs 1"], repeat: 2 }) });
	const rootWithout = workspace(t, { tasks: redTasksText({}) });
	const without = nodesOf(rootWithout);
	assert.equal(nodesOf(rootWith)[1].node_digest, without[1].node_digest);
	assert.deepEqual(Object.keys(without[0]).filter((key) => key === "expect_red" || key === "repeat"), []);
});

test("R3.2, R1.10: the plan node holds the expanded commands of a check layer, so the digest covers what accept will run", (t) => {
	const config = { ...CONFIG, checks: { red: ["node tools/exit.mjs 1", "node tools/exit.mjs 2"], unit: ["node tools/check.mjs", "node tools/exit.mjs 0"] } };
	const layered = workspace(t, { config, tasks: redTasksText({ red: ["check:red"], verification: ["check:unit"], t2Verification: ["check:red"] }) });
	const spelled = workspace(t, {
		config,
		tasks: redTasksText({ red: ["node tools/exit.mjs 1", "node tools/exit.mjs 2"], verification: ["node tools/check.mjs", "node tools/exit.mjs 0"], t2Verification: ["node tools/exit.mjs 1", "node tools/exit.mjs 2"] }),
	});
	const [t1] = nodesOf(layered);
	assert.deepEqual(t1.expect_red, config.checks.red);
	assert.deepEqual(t1.verification, config.checks.unit);
	assert.equal(t1.node_digest, nodesOf(spelled)[0].node_digest, "a layer and its spelled-out commands are one node");
	// A layer edited in aria.config.json changes the governance digest and the expanded node.
	writeFile(layered, "aria.config.json", JSON.stringify({ ...config, checks: { ...config.checks, red: ["node tools/exit.mjs 9"] } }));
	assert.notEqual(nodesOf(layered)[0].node_digest, t1.node_digest);
});

// --- Spec 0022: differential in the plan node and its digest, handoff_contract in the plan (R1.11, R5.3) ---

const DIFF_APPROVED = [{ case: "price/0.005", reason: "R1.2: half-up rounding replaces banker's rounding" }];

function differentialTasksText({ command = "node src/diff/cases.mjs", baseline = "T1", approved = [], differential = true } = {}) {
	const block = !differential
		? ""
		: [
				"  differential:",
				`    command: ${command}`,
				`    baseline: ${baseline}`,
				...(approved.length > 0 ? ["    approved:", ...approved.flatMap((entry) => [`      - case: ${JSON.stringify(entry.case)}`, `        reason: ${JSON.stringify(entry.reason)}`])] : []),
				"",
			].join("\n");
	const task = (id, dependsOn, requirement, extra) => `- [ ] **${id}** Task ${id} (\`backend\`) → ${requirement}

  Body of task ${id}.

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${dependsOn.join(", ")}]
  allowed_paths:
    - src/lib/**
  verification:
    - node tools/check.mjs
${extra}  \`\`\`
`;
	return `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${task("T1", [], "R1.1", "")}\n${task("T2", ["T1"], "R1.2", block)}\n${task("T3", ["T2"], "R1.3", "")}`;
}

const diffNodes = (t, options) => {
	const root = workspace(t, { tasks: differentialTasksText(options) });
	return { root, nodes: nodesOf(root), plan: planDigest(planContract(root, SPEC)) };
};

test("R1.11: the plan node carries differential when the task declares it, and a task without it has no such key", (t) => {
	const { nodes } = diffNodes(t, { approved: DIFF_APPROVED });
	assert.deepEqual(nodes[1].differential, { command: "node src/diff/cases.mjs", baseline: "T1", approved: DIFF_APPROVED });
	assert.equal("differential" in nodes[0], false);
	assert.equal("differential" in nodes[2], false);
});

test("R1.11: an approved list that is absent reads as an empty list in the node", (t) => {
	const { nodes } = diffNodes(t, {});
	assert.deepEqual(nodes[1].differential, { command: "node src/diff/cases.mjs", baseline: "T1", approved: [] });
});

test("R1.11 (SEC-0022-P2): each part of differential changes the task's node digest and the plan digest, and no other task's", (t) => {
	const base = diffNodes(t, { approved: DIFF_APPROVED });
	const variants = {
		"the command": { approved: DIFF_APPROVED, command: "node src/diff/other.mjs" },
		"the baseline": { approved: DIFF_APPROVED, baseline: "T2" },
		"the reason of an approved difference": { approved: [{ ...DIFF_APPROVED[0], reason: "R1.2: another reason" }] },
		"the case of an approved difference": { approved: [{ ...DIFF_APPROVED[0], case: "price/0.006" }] },
		"a second approved difference": { approved: [...DIFF_APPROVED, { case: "other/case", reason: "R1.2: x" }] },
		"no approved difference": { approved: [] },
		"no differential at all": { differential: false },
	};
	for (const [label, options] of Object.entries(variants)) {
		const changed = diffNodes(t, options);
		assert.notEqual(changed.nodes[1].node_digest, base.nodes[1].node_digest, `${label}: node digest`);
		assert.notEqual(changed.plan, base.plan, `${label}: plan digest`);
		assert.equal(changed.nodes[0].node_digest, base.nodes[0].node_digest, `${label}: T1`);
		assert.equal(changed.nodes[2].node_digest, base.nodes[2].node_digest, `${label}: T3`);
	}
});

test("R1.11 (SEC-0022-P21): a task without differential keeps the node and the node_digest it had, byte for byte", (t) => {
	const plain = diffNodes(t, { differential: false });
	const withDifferential = diffNodes(t, { approved: DIFF_APPROVED });
	for (const index of [0, 2]) {
		assert.equal(JSON.stringify(withDifferential.nodes[index]), JSON.stringify(plain.nodes[index]), `T${index + 1} is untouched by another task's differential`);
	}
	assert.deepEqual(Object.keys(plain.nodes[1]).sort(), [
		"allowed_paths", "body", "depends_on", "exclusive_resources", "id", "node_digest", "owner", "produces", "requirements", "unknown_owner", "verification",
	], "the keys a node had before this spec");
	assert.equal("differential" in withDifferential.nodes[1], true, "the control: the task that declares it does carry it");
});

test("R5.3 (SEC-0022-P24): the plan contract carries handoff_contract 2, and removing it changes the plan digest", (t) => {
	const root = workspace(t);
	const contract = planContract(root, SPEC);
	assert.equal(contract.handoff_contract, 2);
	const { handoff_contract: removed, ...without } = contract;
	assert.notEqual(planDigest(without), planDigest(contract), "removing the marker voids the approval");
});

test("R5.3: the marker is in the contract of every plan, with or without a differential", (t) => {
	for (const options of [{ differential: false }, { approved: DIFF_APPROVED }]) {
		const root = workspace(t, { tasks: differentialTasksText(options) });
		assert.equal(planContract(root, SPEC).handoff_contract, 2);
	}
});

test("R1.2, R1.3, R1.4, R1.18 (SEC-0022-P5): graphProblems reports a differential whose baseline is no dependency, whose command is not node <file>, or whose key is unknown", (t) => {
	const problemsOf = (options) => graphProblems(planContract(workspace(t, { tasks: differentialTasksText(options) }), SPEC));
	assert.deepEqual(problemsOf({ approved: DIFF_APPROVED }), [], "the control");
	assert.ok(problemsOf({ baseline: "T3" }).some((problem) => /T2/.test(problem) && /baseline/.test(problem)), "a baseline that depends on the task");
	assert.ok(problemsOf({ baseline: "T9" }).some((problem) => /T2/.test(problem) && /baseline/.test(problem)), "a baseline that is no task");
	assert.ok(problemsOf({ command: "npm run diff" }).some((problem) => /T2/.test(problem) && /differential/.test(problem)), "npm run");
	assert.ok(problemsOf({ command: "node --test src/diff" }).some((problem) => /T2/.test(problem) && /differential/.test(problem)), "node --test");
	assert.ok(problemsOf({ approved: [{ case: "a b", reason: "R1.2: x" }] }).some((problem) => /T2/.test(problem)), "a case with a space");
});
