// The run controller: what `aria run <command>` does. Plan 0001 P3.2, ported
// from bernardo-pet `scripts/agent-run.mjs`.
//
// Every function takes the repository root and returns a plain result object
// with `ok`. A refusal by the run contract throws an Error; the command line
// turns it into exit 1. Workers never call `recordApprovalCommand`: only the
// owner's click, written by the plugin's question hook, approves a plan.

import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { EVENT_ID_PATTERN, RUN_ID_PATTERN, registryDir, resolveCommonDir } from "./approval-registry.mjs";
import { approvalQuestion } from "./approval-template.mjs";
import { CONFIG_FILE, LAYER_NAME_PATTERN, STATE_DIR, loadConfig, normalizeConfig } from "./config.mjs";
import { foldCase, pathFitsTerritory, pathIsProtected } from "./execution-graph.mjs";
import {
	compareHandoffToDelta,
	differentialScript,
	ensureDir,
	evidencePassed,
	hardenedGit,
	harnessChanges,
	keepSnapshot,
	materializeSnapshot,
	parseCases,
	pathsChangedSince,
	restoreSnapshot,
	runVerification,
	sensitiveChanges,
	sensitiveSnapshot,
	snapshotTree,
	trackedBaseline,
	trackedChanges,
	treeChainDigest,
	treeDelta,
} from "./run-evidence.mjs";
import {
	APPROVAL_PREFIX_LENGTH,
	DEFECT_CATEGORIES,
	HANDOFF_CONTRACT,
	acquireLock,
	appendRunEvent,
	approvalEventsPath,
	approvalProvenanceProblems,
	approvalStatus,
	concurrencyConflicts,
	controlFileFor,
	createRun,
	currentBatch,
	externalResources,
	graphProblems,
	humanApprovalEvents,
	lastPresentedAt,
	lastRejectionSince,
	approvedRunPlan,
	planContract,
	planDigest,
	presentPlan,
	readDefects,
	readJsonl,
	readManifest,
	readiness,
	recordApproval,
	recordDefect,
	lockPath,
	recoverLock,
	releaseLock,
	resourceKeys,
	runContract,
	runPath,
	runsDir,
	saveManifest,
	sha256,
	TREE_ID,
	taskIsBlockedByDefects,
	transition,
	writeJsonAtomic,
} from "./run-state.mjs";
import { qaTaskIds } from "./qa-plan.mjs";
import {
	abandonRound,
	closeRoundsProblem,
	countedFindings,
	headTree,
	loopStep,
	readBatch,
	readOpenRound,
	requireQaRun,
	routeVerdict,
	setAsideUnreadableRound,
	startRound,
	storeBatch,
} from "./qa-rounds.mjs";
import { defaultBase } from "./push-gate.mjs";
import { addedShortcuts, exemptShortcuts, shortcutFindings } from "./shortcuts.mjs";
import { escapeControl } from "./terminal-text.mjs";
import { handoffCoverageProblems } from "./validate.mjs";

export const TASK_ID_PATTERN = /^(?:T\d+|TN)$/;

// The question hook ships inside the plugin (plan 0001 P4). Only events it
// wrote approve; its digest is read from the installed plugin, never from
// the repository a worker can edit.
export const QUESTION_HOOK = join("hooks", "question-hook.mjs");

function git(root, args) {
	return hardenedGit(root, args).trim();
}

function tasksBlob(root, spec) {
	return git(root, ["hash-object", join(loadConfig(root).specs.dir, spec, "tasks.md")]);
}

function taskStatePath(root, runId, taskId) {
	if (!TASK_ID_PATTERN.test(taskId)) throw new Error(`invalid task id: "${taskId}"`);
	return join(ensureDir(join(runPath(root, runId), "tasks")), `${taskId}.json`);
}

function readTaskState(root, runId, taskId) {
	const path = taskStatePath(root, runId, taskId);
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new Error(`state of ${taskId} is corrupted; resuming must revalidate the task`);
	}
}

// The plan the owner approved, never `tasks.md` (spec 0018 R2.3).
function requireApprovedPlan(root, manifest) {
	const plan = approvedRunPlan(root, manifest);
	if (!plan) {
		throw new Error(
			`run ${manifest.run_id} has no readable approved plan (approved plan digest mismatch, missing or unreadable)`,
		);
	}
	return plan;
}

function planTask(root, manifest, taskId, plan = requireApprovedPlan(root, manifest)) {
	const task = plan.nodes.find((node) => node?.id === taskId);
	if (!task) throw new Error(`${taskId} is not in the approved plan of ${manifest.spec}`);
	return task;
}

function allTaskStates(root, runId, contract) {
	const states = {};
	let currentTree = null;
	for (const node of contract.nodes) {
		try {
			const state = readTaskState(root, runId, node.id);
			if (state?.carried_from !== undefined) {
				// A carried task counts only while the approved contract lists it and its
				// files still hold at HEAD; otherwise it is pending again (R2.10).
				currentTree ??= snapshotTree(root);
				if (!carriedIsValid(root, runId, node, state, currentTree, contract)) continue;
			} else if (state?.state === "completed" && !(typeof state.end_tree === "string" && TREE_ID.test(state.end_tree))) {
				// An acceptance tree that is no hexadecimal object id accepts nothing (R3.3).
				continue;
			} else if (
				state?.state === "completed" &&
				(node.expect_red ?? []).length > 0 &&
				!redProvenInRun(root, runId, node, state.end_tree)
			) {
				// A completed task that declares a red check counts only while its red
				// records prove it (spec 0021, R1.11); otherwise it is pending again.
				continue;
			} else if (
				state?.state === "completed" &&
				node.differential &&
				!differentialProvenInRun(root, runId, node, state.end_tree)
			) {
				// The same for a differential check (spec 0022, R1.10).
				continue;
			}
			if (state) states[node.id] = state;
		} catch {
			states[node.id] = { task_id: node.id, state: "unknown", reason: "corrupted state" };
		}
	}
	return states;
}

// Every task state file in the run's directory, the plan's tasks and those
// no longer in it, for what a task holds by state (R6.16). The plan's own
// states keep what `allTaskStates` decided; a file it did not list adds
// only a running, failed or unknown state.
function heldTaskStates(root, runId, states) {
	const merged = { ...states };
	const tasksDir = join(runPath(root, runId), "tasks");
	for (const file of existsSync(tasksDir) ? readdirSync(tasksDir).sort() : []) {
		if (!file.endsWith(".json")) continue;
		const id = file.slice(0, -5);
		if (merged[id] !== undefined) continue;
		let state;
		try {
			state = JSON.parse(readFileSync(join(tasksDir, file), "utf8"));
		} catch {
			continue;
		}
		if (["running", "failed", "unknown"].includes(state?.state)) merged[id] = { ...state, task_id: id };
	}
	return merged;
}

// A path matching `tests.protected` that differs between the run's base
// commit and the current tree (uncommitted and untracked included), and that
// no accepted task of this run credits through its `modifies_protected` (R6.20).
function protectedDrift(root, baseCommit, protectedPatterns, nodes, states) {
	if (!Array.isArray(protectedPatterns) || protectedPatterns.length === 0) return [];
	const credited = new Set();
	for (const node of nodes) {
		const state = states[node.id];
		if (state?.state !== "completed" || !Array.isArray(state.delta)) continue;
		for (const path of node.modifies_protected ?? []) if (state.delta.includes(path)) credited.add(path);
	}
	const drift = new Set();
	for (const entry of treeDelta(root, baseCommit, snapshotTree(root)).entries) {
		for (const path of [entry.path, entry.from]) {
			if (path !== undefined && pathIsProtected(path, protectedPatterns) && !credited.has(path)) drift.add(path);
		}
	}
	return [...drift].sort();
}

function requireNoProtectedDrift(root, baseCommit, nodes, states) {
	const drift = protectedDrift(root, baseCommit, loadConfig(root).tests?.protected ?? [], nodes, states);
	if (drift.length > 0) {
		throw new Error(
			`protected test differs from the run's base commit and no accepted task credits it: ${drift.join(", ")}; revert it or get the owner's decision`,
		);
	}
}

function locksDir(root) {
	const commonDir = resolveCommonDir(root);
	if (!commonDir) throw new Error("git common dir not proven; locks unavailable");
	return join(registryDir(commonDir), "locks");
}

function worktreeLockKey(root) {
	return `worktree:${sha256(root).slice(0, 16)}`;
}

function releaseTaskLocks(root, runId, task, dir = locksDir(root)) {
	for (const key of resourceKeys(task)) releaseLock(dir, key, runId);
}

// A cancelled run never moves again, whatever the command.
function refuseCancelled(manifest) {
	if (manifest.state === "cancelled") throw new Error(`run ${manifest.run_id} is cancelled`);
}

function blockRun(root, manifest) {
	if (["blocked", "cancelled", "failed"].includes(manifest.state)) return manifest;
	const next = transition(manifest, "blocked");
	saveManifest(root, next);
	return next;
}

// The approval must hold for the current plan. An edit of a control file is
// tolerated only when the task's own territory includes it.
function requireValidApproval(root, manifest, task) {
	const plannedControlEdits = task.allowed_paths.filter((entry) => controlFileFor(entry) !== null);
	const status = approvalStatus(root, manifest, { plannedControlEdits });
	if (!status.valid) throw new Error(`approval not valid for dispatch: ${status.reasons.join("; ")}`);
}

// The only evidence ids the controller reads or writes (spec 0021, R3.13): a
// task's verification (`-c<n>`, with `-r<n>` for a repeat), a task's red run,
// and a close check. Anchored, no free character class: an id that matches
// none of them never becomes a path.
const EVIDENCE_ID_FORMS = [
	/^(?:T\d+|TN)-a\d+-c\d+$/,
	/^(?:T\d+|TN)-a\d+-c\d+-r\d+$/,
	/^(?:T\d+|TN)-a\d+-red\d+-r\d+$/,
	/^(?:T\d+|TN)-a\d+-diff-(?:baseline|candidate)$/,
	// A task verified again after a QA batch (spec 0032, R3.7).
	/^(?:T\d+|TN)-a\d+-b\d+-c\d+(?:-r\d+)?$/,
	/^close-[a-z][a-z0-9-]*-a\d+-c\d+$/,
	// The build of `run close` (spec 0031, R2): no layer name can produce it.
	/^closebuild-a\d+$/,
];

function evidenceIdAllowed(checkId) {
	return typeof checkId === "string" && EVIDENCE_ID_FORMS.some((form) => form.test(checkId));
}

// The one place an evidence path is built; it refuses an id the list rejects.
function evidencePath(root, runId, checkId) {
	if (!evidenceIdAllowed(checkId)) throw new Error(`evidence id "${checkId}" is not an allowed form`);
	return join(runPath(root, runId), "evidence", `${checkId}.json`);
}

function writeEvidence(root, runId, checkId, record) {
	const path = evidencePath(root, runId, checkId);
	ensureDir(join(runPath(root, runId), "evidence"));
	writeJsonAtomic(path, record);
}

function readEvidence(root, runId, checkId) {
	if (!evidenceIdAllowed(checkId)) return null;
	const path = join(runPath(root, runId), "evidence", `${checkId}.json`);
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

// How many times a task's commands run (spec 0021, R2.2, R2.3): the task's
// own `repeat` from the approved plan, else `run.verificationRepeats`. A
// `repeat` that is not an integer from 1 to 5 is refused, never defaulted.
function repeatCount(root, node) {
	if (node.repeat === undefined) return loadConfig(root).run.verificationRepeats;
	if (Number.isInteger(node.repeat) && node.repeat >= 1 && node.repeat <= 5) return node.repeat;
	throw new Error(`${node.id}: repeat in the plan is not an integer from 1 to 5`);
}

// The one test of a red check (spec 0021, R1.11), used at accept, in the
// completion check and in the carry check. `entries` are `{ id, record }` for
// each id of the task's `red_evidence`. A red check is proven only when the
// ids are exactly one per approved, expanded `expect_red` command and per
// repeat, all of one attempt of this task, and every record failed in the way
// of a test that ran: a numeric exit code other than 0, 126 and 127, no signal,
// no error, on `endTree`, for the approved command, of this task. It never
// reads `!evidencePassed`: a record with an error fails that test too.
export function provenRed(entries, node, endTree, repeats) {
	const commands = node.expect_red ?? [];
	if (commands.length === 0 || !Array.isArray(entries) || !Number.isInteger(repeats) || repeats < 1) return false;
	if (entries.length !== commands.length * repeats) return false;
	const seen = new Set();
	let attempt = null;
	for (const { id, record } of entries) {
		const parts = typeof id === "string" ? id.match(/^(.+)-a(\d+)-red(\d+)-r(\d+)$/) : null;
		if (!parts || !evidenceIdAllowed(id) || parts[1] !== node.id) return false;
		const [, , idAttempt, index, run] = parts;
		if (attempt !== null && attempt !== idAttempt) return false;
		attempt = idAttempt;
		const command = commands[Number(index) - 1];
		if (command === undefined || Number(run) < 1 || Number(run) > repeats || seen.has(id)) return false;
		seen.add(id);
		if (record === null || typeof record !== "object") return false;
		if (record.expected !== "red" || record.task_id !== node.id || record.command !== command) return false;
		if (typeof record.exit_code !== "number" || [0, 126, 127].includes(record.exit_code)) return false;
		if (record.signal || record.error || record.tree !== endTree) return false;
	}
	return true;
}

function redEntries(root, runId, ids) {
	return Array.isArray(ids) ? ids.map((id) => ({ id, record: readEvidence(root, runId, id) })) : null;
}

// Is the red check of `node` proven in the state of run `runId`? A task that
// run carried is followed to the run it came from (depth-limited).
function redProvenInRun(root, runId, node, endTree, depth = 0) {
	try {
		const state = readTaskState(root, runId, node.id);
		if (state?.state !== "completed" || state.end_tree !== endTree) return false;
		if (state.carried_from !== undefined) {
			return depth < 8 && RUN_ID_PATTERN.test(String(state.carried_from))
				? redProvenInRun(root, state.carried_from, node, endTree, depth + 1)
				: false;
		}
		return provenRed(redEntries(root, runId, state.red_evidence), node, endTree, repeatCount(root, node));
	} catch {
		return false;
	}
}

// The one test of a differential check (spec 0022, R1.10, R1.13), used at
// accept, in the completion check and in the carry check. `entries` are `{ id,
// record }` for each id of the task's `differential_evidence`. It is proven only
// when the ids are exactly the baseline and the candidate record of one attempt
// of this task, both of the approved command and passed, the candidate on
// `endTree` and the baseline on `baselineTree` (another tree), and every
// difference recorded is an approved one, as many as the plan approves.
export function provenDifferential(entries, node, endTree, baselineTree) {
	const block = node.differential;
	if (block === null || typeof block !== "object" || !Array.isArray(entries) || entries.length !== 2) return false;
	const approved = new Set((block.approved ?? []).map((entry) => entry.case));
	const records = {};
	let attempt = null;
	for (const { id, record } of entries) {
		const parts = typeof id === "string" ? id.match(/^(.+)-a(\d+)-diff-(baseline|candidate)$/) : null;
		if (!parts || !evidenceIdAllowed(id) || parts[1] !== node.id) return false;
		if (attempt !== null && attempt !== parts[2]) return false;
		attempt = parts[2];
		const kind = parts[3];
		if (Object.hasOwn(records, kind) || record === null || typeof record !== "object") return false;
		if (record.expected !== kind || record.task_id !== node.id || record.command !== block.command) return false;
		if (!evidencePassed(record)) return false;
		records[kind] = record;
	}
	const { baseline, candidate } = records;
	if (!baseline || !candidate) return false;
	if (candidate.tree !== endTree || baseline.tree !== baselineTree || baseline.tree === candidate.tree) return false;
	const { differences, differences_omitted: omitted } = candidate;
	if (!Array.isArray(differences) || !Number.isInteger(omitted) || omitted < 0) return false;
	const seen = new Set();
	for (const difference of differences) {
		if (difference === null || typeof difference !== "object" || !approved.has(difference.case) || seen.has(difference.case)) {
			return false;
		}
		seen.add(difference.case);
	}
	return differences.length + omitted === approved.size;
}

// Is the differential check of `node` proven in the state of run `runId`? A
// task that run carried is followed to the run it came from (depth-limited).
function differentialProvenInRun(root, runId, node, endTree, depth = 0) {
	try {
		const state = readTaskState(root, runId, node.id);
		if (state?.state !== "completed" || state.end_tree !== endTree) return false;
		if (state.carried_from !== undefined) {
			return depth < 8 && RUN_ID_PATTERN.test(String(state.carried_from))
				? differentialProvenInRun(root, state.carried_from, node, endTree, depth + 1)
				: false;
		}
		const base = readTaskState(root, runId, node.differential.baseline);
		if (base?.state !== "completed" || typeof base.end_tree !== "string" || !TREE_ID.test(base.end_tree)) return false;
		const ids = state.differential_evidence;
		const entries = Array.isArray(ids) ? ids.map((id) => ({ id, record: readEvidence(root, runId, id) })) : null;
		return provenDifferential(entries, node, endTree, base.end_tree);
	} catch {
		return false;
	}
}

// A completion holds while every recorded evidence exists, passed on the
// acceptance tree, and the files of its delta have not changed since.
function completionIsValid(root, runId, node, state, currentTree, contract) {
	if (state?.carried_from !== undefined) return carriedIsValid(root, runId, node, state, currentTree, contract);
	if (state?.state !== "completed" || typeof state.end_tree !== "string" || !TREE_ID.test(state.end_tree)) {
		return false;
	}
	const evidence = (state.evidence ?? []).map((checkId) => readEvidence(root, runId, checkId));
	if (evidence.length === 0 && node.verification.length > 0) return false;
	if (!evidence.every((item) => evidencePassed(item) && item.tree === state.end_tree)) return false;
	if ((node.expect_red ?? []).length > 0 && !redProvenInRun(root, runId, node, state.end_tree)) return false;
	if (node.differential && !differentialProvenInRun(root, runId, node, state.end_tree)) return false;
	const provenTree = provenTreeOf(root, runId, node, state);
	return provenTree !== null && pathsChangedSince(root, provenTree, currentTree, filesOf(state)).length === 0;
}

// The files a task answers for: the delta of its acceptance, and those of the
// acceptances a QA batch reopened it from (spec 0032, R3.6).
function filesOf(state) {
	return [...new Set([...(state?.delta ?? []), ...(state?.earlier_deltas ?? [])])];
}

// The tree the files of a completed task are compared with: the one it was
// accepted on, or the one a QA batch verified it on again (spec 0032, R3.7).
// Null when a record of that second verification does not hold, which voids the
// task.
function provenTreeOf(root, runId, node, state) {
	const again = state.reverified;
	if (again === undefined) return state.end_tree;
	if (again === null || typeof again.tree !== "string" || !TREE_ID.test(again.tree) || !Array.isArray(again.evidence)) {
		return null;
	}
	const records = again.evidence.map((checkId) => readEvidence(root, runId, checkId));
	const hold = records.every((item) => evidencePassed(item) && item.tree === again.tree && item.task_id === node.id);
	const complete = node.verification.every((command) => records.some((item) => item?.command === command));
	return hold && complete ? again.tree : null;
}

// --- Carried tasks (spec 0009, R2) ----------------------------------------------

// A value read from run state reaches git only after it is a full hexadecimal
// id that names a tree object here (R2.11).
function isTreeId(root, value) {
	if (typeof value !== "string" || !TREE_ID.test(value)) return false;
	try {
		return git(root, ["cat-file", "-t", value]) === "tree";
	} catch {
		return false;
	}
}

// A relative path with no empty, `.` or `..` component (R2.9).
function isCarriablePath(path) {
	return (
		typeof path === "string" &&
		path.length > 0 &&
		!isAbsolute(path) &&
		!/[\0\n\r]/.test(path) &&
		path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
	);
}

// What `tree` holds at `path`: the `ls-tree` line, empty when the path is
// absent. A git failure throws; the callers read that as "not carried".
function treeEntry(root, tree, path) {
	return hardenedGit(root, ["ls-tree", "-z", tree, "--", path], {
		env: { GIT_LITERAL_PATHSPECS: "1" },
	});
}

// 4(a): every changed path has at HEAD, and in the working tree, the content it
// had at `endTree`; a deleted path is absent at all three.
function deltaHolds(root, endTree, delta, currentTree) {
	if (!Array.isArray(delta) || !delta.every(isCarriablePath)) return false;
	try {
		if (!isTreeId(root, endTree)) return false;
		const headTree = git(root, ["rev-parse", "HEAD^{tree}"]);
		if (!isTreeId(root, headTree)) return false;
		return delta.every((path) => {
			const accepted = treeEntry(root, endTree, path);
			return accepted === treeEntry(root, headTree, path) && accepted === treeEntry(root, currentTree, path);
		});
	} catch {
		return false;
	}
}

// R2.10: `carried_from` alone never makes a task accepted. The approved
// contract must list it with the same source run and tree.
function carriedIsValid(root, runId, node, state, currentTree, contract) {
	if (state?.state !== "completed" || typeof state.end_tree !== "string") return false;
	// A task with no changed files has nothing to carry (R1.3).
	if (!Array.isArray(state.delta) || state.delta.length === 0) return false;
	const entry = (contract?.carried ?? []).find(
		(candidate) =>
			candidate.task === node.id &&
			candidate.source_run === state.carried_from &&
			candidate.end_tree === state.end_tree,
	);
	if (!entry) return false;
	if (carriedEntryProblem(root, runId, contract, entry) !== null) return false;
	const provenTree = provenTreeOf(root, runId, node, state);
	return provenTree !== null && deltaHolds(root, provenTree, state.delta, currentTree);
}

// Why a carried entry of the contract is not backed, or null (R1.1, R1.2,
// R1.7 to R1.9). Only this run's events and the source's approved plan count;
// nothing here re-runs a verification.
function carriedEntryProblem(root, runId, contract, entry) {
	try {
		const node = contract.nodes.find((candidate) => candidate.id === entry.task);
		if (!node) return "unknown task";
		const events = readJsonl(join(runPath(root, runId), "events.jsonl")).entries;
		const recorded = events.find(
			(event) =>
				event.type === "task_carried" &&
				event.task === entry.task &&
				event.source_run === entry.source_run &&
				event.end_tree === entry.end_tree,
		);
		if (!recorded) return "no task_carried event";
		if (typeof recorded.node_digest !== "string" || recorded.node_digest !== node.node_digest) {
			return "task_carried event records another node digest";
		}
		const source = readManifest(root, entry.source_run);
		if (source.spec !== contract.spec) return "source run belongs to another spec";
		const plan = approvedSourcePlan(root, source);
		if (!plan) return "source run has no approved plan";
		const old = plan.nodes.find((candidate) => candidate.id === entry.task);
		if (typeof old?.node_digest !== "string" || old.node_digest !== node.node_digest) {
			return "source plan does not hold this task as planned";
		}
		// R3.1, R3.2: the source run itself recorded this completion.
		const sourceEvents = readJsonl(join(runPath(root, entry.source_run), "events.jsonl")).entries;
		const done = sourceEvents.some(
			(event) => (event.type === "task_completed" || event.type === "task_carried") && event.task === entry.task,
		);
		if (!done) return "source run did not complete this task";
		const sourceState = readTaskState(root, entry.source_run, entry.task);
		if (sourceState?.state !== "completed" || sourceState.end_tree !== entry.end_tree) {
			return "source run records another end_tree";
		}
		// R1.9: a red check cannot be run again at HEAD, so the source run must
		// have proven it on the tree it accepted.
		if ((node.expect_red ?? []).length > 0 && !redProvenInRun(root, entry.source_run, node, entry.end_tree)) {
			return "red check not proven in the source run";
		}
		// R1.13: the same for a differential check.
		if (node.differential && !differentialProvenInRun(root, entry.source_run, node, entry.end_tree)) {
			return "differential not proven in the source run";
		}
		return null;
	} catch {
		return "source run unreadable";
	}
}

// The carried tasks of the run's contract that its own events and the
// source's approved plan do not back (R1.5, R1.6).
function carriedEntryProblems(root, runId, contract) {
	const found = [];
	for (const entry of contract.carried ?? []) {
		const problem = carriedEntryProblem(root, runId, contract, entry);
		if (problem !== null) found.push({ task: entry.task, problem });
	}
	return found;
}

function refuseUnbackedCarried(root, runId, manifest) {
	const problems = carriedEntryProblems(root, runId, runContract(root, manifest));
	if (problems.length > 0) {
		throw new Error(
			`carried tasks not backed by their source run: ${problems.map((item) => `${item.task} (${item.problem})`).join(", ")}`,
		);
	}
}

// The source run's plan as the owner approved it, or null: its manifest must
// carry an approval with a provenance the registry backs, and `plan.json` must
// hash to the digest that approval recorded (R2.7).
function approvedSourcePlan(root, source) {
	try {
		if (approvalProvenanceProblems(root, source).length > 0) return null;
		// R1.3 to R1.5: the plan as approved wins; `plan.json` only for runs
		// approved before it existed.
		const approvedPath = join(runPath(root, source.run_id), "approved-plan.json");
		const path = existsSync(approvedPath) ? approvedPath : join(runPath(root, source.run_id), "plan.json");
		if (!existsSync(path)) return null;
		const plan = JSON.parse(readFileSync(path, "utf8"));
		if (!plan || plan.spec !== source.spec || !Array.isArray(plan.nodes)) return null;
		const digest = planDigest(plan);
		if (digest !== source.approval.digest) return null;
		const human = humanApprovalEvents(root).find((event) => event.id === source.approval.event_id);
		if (!human || human.approves.length < APPROVAL_PREFIX_LENGTH) return null;
		if (!digest.startsWith(human.approves.toLowerCase())) return null;
		return plan;
	} catch {
		return null;
	}
}

// An item of `registry_ignored` in its only form (spec 0030, R1.14).
function isIgnoredEvent(item) {
	return (
		item !== null &&
		typeof item === "object" &&
		Object.keys(item).sort().join() === "event_id,run_id" &&
		typeof item.event_id === "string" &&
		EVENT_ID_PATTERN.test(item.event_id) &&
		typeof item.run_id === "string" &&
		RUN_ID_PATTERN.test(item.run_id)
	);
}

// The tasks of `source` the new run can take over. Nothing here trusts a run
// file alone: the accepted record must match the approved plan, the task_*
// events and git, and the task's verification must pass again at HEAD (R2.12).
function carriedTasks(root, source, contract) {
	const notCarried = [];
	const refuse = (task, reason) => notCarried.push({ task, reason });
	const refuseAll = (reason) => {
		for (const node of contract.nodes) refuse(node.id, reason);
		return { carried: [], notCarried };
	};
	const plan = approvedSourcePlan(root, source);
	if (!plan) return refuseAll("source run has no approved plan");
	const events = readJsonl(join(runPath(root, source.run_id), "events.jsonl")).entries;
	const completed = new Set(events.filter((event) => event.type === "task_completed").map((event) => event.task));
	const carriedIn = new Set(events.filter((event) => event.type === "task_carried").map((event) => event.task));
	const sourceCarried = Array.isArray(plan.carried) ? plan.carried : [];
	let currentTree;
	let headTree;
	try {
		currentTree = snapshotTree(root);
		headTree = git(root, ["rev-parse", "HEAD^{tree}"]);
	} catch {
		return refuseAll("git tree unreadable");
	}
	if (!isTreeId(root, headTree)) return refuseAll("git tree unreadable");
	const found = [];
	const qaTasks = new Set(qaTaskIds(contract.qa));
	for (const node of contract.nodes) {
		try {
			if (qaTasks.has(node.id)) {
				refuse(node.id, "a QA task is dormant until a batch opens it");
				continue;
			}
			const old = plan.nodes.find((candidate) => candidate.id === node.id);
			if (typeof old?.node_digest !== "string" || old.node_digest !== node.node_digest) {
				refuse(node.id, "task changed since the source plan");
				continue;
			}
			if (node.verification.length === 0) {
				refuse(node.id, "task has no verification");
				continue;
			}
			const state = readTaskState(root, source.run_id, node.id);
			if (state?.state !== "completed" || !isTreeId(root, state.end_tree)) {
				refuse(node.id, "not completed in the source run");
				continue;
			}
			// Its files are no longer the ones of its acceptance (spec 0032, R3.7).
			if (state.reverified !== undefined) {
				refuse(node.id, "verified again after a QA batch");
				continue;
			}
			// The body is part of the approved plan but not of `node_digest`.
			if (old.body !== node.body) {
				refuse(node.id, "task changed since the source plan");
				continue;
			}
			if (!Array.isArray(state.delta) || state.delta.length === 0) {
				refuse(node.id, "empty delta");
				continue;
			}
			if (state.carried_from !== undefined) {
				// Accepted in the source by being carried: it must be on the source's
				// own approved carried list.
				const listed = sourceCarried.some(
					(entry) =>
						entry.task === node.id && entry.source_run === state.carried_from && entry.end_tree === state.end_tree,
				);
				if (!listed || !carriedIn.has(node.id)) {
					refuse(node.id, "not completed in the source run");
					continue;
				}
			} else {
				if (!completed.has(node.id)) {
					refuse(node.id, "not completed in the source run");
					continue;
				}
				const ids = Array.isArray(state.evidence) ? state.evidence : [];
				const proven =
					ids.length > 0 &&
					ids.every((checkId) => {
						const item = readEvidence(root, source.run_id, checkId);
						return evidencePassed(item) && item.task_id === node.id && item.tree === state.end_tree;
					});
				if (!proven) {
					refuse(node.id, "evidence does not prove the source tree");
					continue;
				}
			}
			if ((node.expect_red ?? []).length > 0 && !redProvenInRun(root, source.run_id, node, state.end_tree)) {
				refuse(node.id, "red check not proven in the source run");
				continue;
			}
			// R1.13: a differential check cannot be run again here, so the source run
			// must have proven it on the tree it accepted.
			if (node.differential && !differentialProvenInRun(root, source.run_id, node, state.end_tree)) {
				refuse(node.id, "differential not proven in the source run");
				continue;
			}
			if (!deltaHolds(root, state.end_tree, state.delta, currentTree)) {
				refuse(node.id, "delta does not hold at the current tree");
				continue;
			}
			// No run id: a carried task is checked ignoring nothing in the
			// approval registry (spec 0030, R1.7).
			const passes = node.verification.every((command) => {
				try {
					return evidencePassed(runVerification(root, { tree: headTree, command }));
				} catch {
					return false;
				}
			});
			if (!passes) {
				refuse(node.id, "verification fails at HEAD");
				continue;
			}
			found.push({
				task: node.id,
				owner: node.owner,
				source_run: source.run_id,
				end_tree: state.end_tree,
				delta: [...state.delta],
				node_digest: node.node_digest,
				// The disclosure goes with the task (spec 0030, R1.14).
				...(Array.isArray(state.registry_ignored)
					? { registry_ignored: state.registry_ignored.filter(isIgnoredEvent) }
					: {}),
			});
		} catch {
			// Any failure to decide means "not carried" (R2.11).
			refuse(node.id, "could not be decided");
		}
	}
	return { carried: found, notCarried };
}

// Runs every verification of the plan, in this process, on the current
// tree. Evidence written earlier is a cache, not proof.
// Each command runs `repeat` times on the same tree and every run is recorded
// (spec 0021, R2.3). At a repeat of 1 the id and the record are what they were
// before that spec (R2.5). `groups` holds one entry per command, with the runs
// that passed and the number of runs.
function verifyTask(root, runId, task, attempt, repeat = 1, beforeWrite = () => {}) {
	const tree = snapshotTree(root);
	const groups = [];
	const results = task.verification.flatMap((command, index) => {
		const group = { command, passed: 0, total: repeat, first_failure: null };
		groups.push(group);
		return Array.from({ length: repeat }, (_, round) => {
			const evidence = {
				run_id: runId,
				task_id: task.id,
				attempt,
				requirements: task.requirements,
				...runVerification(root, { tree, command, runId }),
				...(repeat > 1 ? { repeat: round + 1 } : {}),
			};
			const checkId = `${task.id}-a${attempt}-c${index + 1}${repeat > 1 ? `-r${round + 1}` : ""}`;
			// The output can carry data from the developer's branch: it goes back
			// to the caller only, and the run directory keeps a digest.
			const { output_tail: outputTail, ...persisted } = evidence;
			beforeWrite();
			writeEvidence(root, runId, checkId, {
				check_id: checkId,
				...persisted,
				output_digest: sha256(outputTail ?? ""),
			});
			const passed = evidencePassed(evidence);
			const result = {
				check_id: checkId,
				command,
				exit_code: evidence.exit_code,
				error: evidence.error,
				passed,
				output_tail: outputTail,
			};
			if (passed) group.passed += 1;
			else group.first_failure ??= result;
			return result;
		});
	});
	return { tree, results, groups, passed: results.length > 0 && results.every((result) => result.passed) };
}

// Runs the `expect_red` commands of the approved plan on the verification's
// tree, `repeat` times each, after the verification passed (spec 0021, R1.2).
// Each run is recorded as red evidence. Returns the ids and one finding per
// command that is not a proven red check (R1.3, R1.4, R2.4).
function redRuns(root, runId, task, attempt, tree, repeat, beforeWrite) {
	const ids = [];
	const findings = [];
	(task.expect_red ?? []).forEach((command, index) => {
		const runs = Array.from({ length: repeat }, (_, round) => {
			const evidence = {
				run_id: runId,
				task_id: task.id,
				attempt,
				requirements: task.requirements,
				expected: "red",
				...runVerification(root, { tree, command, runId }),
				...(repeat > 1 ? { repeat: round + 1 } : {}),
			};
			const checkId = `${task.id}-a${attempt}-red${index + 1}-r${round + 1}`;
			const { output_tail: outputTail, ...persisted } = evidence;
			beforeWrite();
			writeEvidence(root, runId, checkId, {
				check_id: checkId,
				...persisted,
				output_digest: sha256(outputTail ?? ""),
			});
			ids.push(checkId);
			return evidence;
		});
		// "Ran and failed" is a numeric exit code other than 0, 126 and 127 with
		// no signal and no error; exit 0 with neither is a pass.
		const clean = (run) => typeof run.exit_code === "number" && !run.signal && !run.error;
		const passes = runs.filter((run) => clean(run) && run.exit_code === 0).length;
		const failures = runs.filter((run) => clean(run) && ![0, 126, 127].includes(run.exit_code)).length;
		if (failures === runs.length) return;
		const notRun = runs.find((run) => !clean(run) || [126, 127].includes(run.exit_code));
		if (notRun) {
			const reason = notRun.error ?? (notRun.signal ? `signal ${notRun.signal}` : `exit ${notRun.exit_code}`);
			findings.push(`expected red but did not run: ${command} (${reason})`);
		} else if (passes === runs.length) {
			findings.push(`expected red but passed: ${command}`);
		} else {
			findings.push(`flaky: ${command} (passed ${passes} of ${runs.length})`);
		}
	});
	return { ids, findings };
}

// A differential result as the record keeps it: control characters escaped, then
// cut to 200 characters (R1.20, R1.10). A case one side did not print is null.
const clipResult = (text) => (text === undefined ? null : escapeControl(text).slice(0, 200));

const MAX_RECORDED_DIFFERENCES = 50;

// The baseline of a differential (R1.19): a task of the plan, other than this
// one, completed on a tree git knows, or carried with an entry its source run
// backs. Returns its end tree, or the reason there is none.
function differentialBaseline(root, runId, task, plan) {
	const baselineId = task.differential?.baseline;
	if (typeof baselineId !== "string" || baselineId === task.id || !plan.nodes.some((node) => node?.id === baselineId)) {
		return { reason: "the baseline is not a task of the plan" };
	}
	let state;
	try {
		state = readTaskState(root, runId, baselineId);
	} catch {
		return { reason: "the baseline task has no readable state" };
	}
	const tree = state?.end_tree;
	if (state?.state !== "completed" || typeof tree !== "string" || !isTreeId(root, tree)) {
		return { reason: "the baseline task is not completed on a valid tree" };
	}
	if (state.carried_from !== undefined) {
		const entry = (plan.carried ?? []).find(
			(candidate) =>
				candidate.task === baselineId && candidate.source_run === state.carried_from && candidate.end_tree === tree,
		);
		if (!entry || carriedEntryProblem(root, runId, plan, entry) !== null) {
			return { reason: "the baseline task's carried entry is not valid" };
		}
	}
	return { tree };
}

// The differential check of an accepted task (spec 0022, R1.5 to R1.10, R1.17,
// R1.19), run after its verification and red checks passed. The command and the
// baseline come from the approved plan. Findings name case ids, ids of the plan
// and harness paths, never a result (R1.20). Returns the findings and, when both
// runs completed, the ids of the two records written.
function differentialCheck(root, runId, task, attempt, candidateTree, plan, beforeWrite) {
	const block = task.differential;
	const baselineId = block.baseline;
	const didNotRun = (reason) => ({ findings: [`differential did not run: ${reason}`], ids: null });
	let script;
	try {
		script = differentialScript(block.command);
	} catch {
		return didNotRun("the command in the plan is not node <file>");
	}
	const baseline = differentialBaseline(root, runId, task, plan);
	if (baseline.reason) return didNotRun(baseline.reason);
	const baseTree = baseline.tree;
	if (baseTree === candidateTree) return didNotRun("the baseline tree equals the task's tree");

	// R1.17: the harness is what the baseline had.
	const harness = [];
	try {
		const changed = harnessChanges(root, baseTree, candidateTree, script);
		for (const path of changed) harness.push(`differential harness changed: ${escapeControl(path)}`);
		if (!changed.some((path) => foldCase(path) === foldCase(script))) {
			if (treeChainDigest(root, baseTree, script) !== treeChainDigest(root, candidateTree, script)) {
				harness.push("differential harness changed: command chain");
			}
		}
	} catch {
		return didNotRun("the harness of the two trees could not be compared");
	}
	if (harness.length > 0) return { findings: harness, ids: null };

	const reasonOf = (side, run) => {
		if (!evidencePassed(run)) {
			const why = run.error?.startsWith("state changed")
				? "it changed the worktree"
				: (run.error ?? (run.signal ? `signal ${run.signal}` : `exit ${run.exit_code}`));
			return `the ${side} run did not pass (${why})`;
		}
		return null;
	};
	const runs = {};
	for (const [side, tree] of [
		["baseline", baseTree],
		["candidate", candidateTree],
	]) {
		const result = runVerification(root, { tree, command: block.command, keepStdout: true, runId });
		const reason = reasonOf(side, result);
		if (reason) return didNotRun(reason);
		const parsed = parseCases(result.stdout);
		if (parsed.error) return didNotRun(`the ${side} output ${parsed.error}`);
		runs[side] = { result, cases: parsed.cases };
	}
	const { baseline: base, candidate: cand } = runs;

	const names = new Set([...base.cases.keys(), ...cand.cases.keys()]);
	const differing = [...names].filter((name) => base.cases.get(name) !== cand.cases.get(name)).sort();
	const approved = new Set(block.approved.map((entry) => entry.case));
	const findings = [];
	for (const name of differing) {
		if (!approved.has(name)) findings.push(`differential: ${name} differs from ${baselineId}`);
	}
	for (const name of [...approved].sort()) {
		if (!differing.includes(name)) findings.push(`approved difference not observed: ${name}`);
	}

	// R1.10, R1.21: digests, counts and the differing cases only. The record is
	// built from a copy without `output_tail`; `stdout` never was in it.
	const ids = [];
	for (const [kind, run] of [
		["baseline", base],
		["candidate", cand],
	]) {
		const { output_tail: _outputTail, ...persisted } = run.result;
		const checkId = `${task.id}-a${attempt}-diff-${kind}`;
		beforeWrite();
		writeEvidence(root, runId, checkId, {
			check_id: checkId,
			run_id: runId,
			task_id: task.id,
			attempt,
			requirements: task.requirements,
			expected: kind,
			...(kind === "baseline" ? { baseline_task: baselineId } : {}),
			...persisted,
			cases: run.cases.size,
			...(kind === "candidate"
				? {
						differences: differing.slice(0, MAX_RECORDED_DIFFERENCES).map((name) => ({
							case: name,
							baseline: clipResult(base.cases.get(name)),
							candidate: clipResult(cand.cases.get(name)),
						})),
						differences_omitted: Math.max(0, differing.length - MAX_RECORDED_DIFFERENCES),
					}
				: {}),
		});
		ids.push(checkId);
	}
	if (findings.length === 0) {
		const entries = ids.map((id) => ({ id, record: readEvidence(root, runId, id) }));
		if (!provenDifferential(entries, task, candidateTree, baseTree)) {
			findings.push("differential did not run: the records do not match the plan");
		}
	}
	return { findings, ids };
}

// With concurrent writers, the delta since `start` also holds the other
// tasks' work. A path outside this task's territory leaves the delta when a
// concurrent task claims it: one still running (by its territory, disjoint
// from this one's) that changed it since its own start, or one accepted
// after our start whose recorded delta still matches its end tree. A path
// inside this task's territory always stays its own.
function withoutConcurrentWork(root, runId, planNodes, task, state, delta, currentTree) {
	const own = task.allowed_paths;
	const startedAt = Date.parse(state.started_at);
	const candidates = new Set();
	for (const entry of delta.entries) {
		for (const path of [entry.path, entry.from]) {
			if (path !== undefined && !pathFitsTerritory(path, own)) candidates.add(path);
		}
	}
	const claimed = new Set();
	if (candidates.size > 0) {
		for (const node of planNodes) {
			if (node.id === task.id) continue;
			const other = readTaskState(root, runId, node.id);
			if (!other) continue;
			// A tree id that is not a full hex id claims nothing: such a record is
			// not a valid completion either.
			if (other.state === "running" && other.start_tree) {
				if (!TREE_ID.test(other.start_tree)) continue;
				const inTerritory = [...candidates].filter((path) => pathFitsTerritory(path, node.allowed_paths));
				for (const path of pathsChangedSince(root, other.start_tree, currentTree, inTerritory)) {
					if (inTerritory.includes(path)) claimed.add(path);
				}
			} else if (
				other.state === "completed" &&
				typeof other.end_tree === "string" &&
				TREE_ID.test(other.end_tree) &&
				Date.parse(other.finished_at) >= startedAt &&
				Array.isArray(other.delta)
			) {
				const recorded = [...candidates].filter((path) => other.delta.includes(path));
				const changed = new Set(pathsChangedSince(root, other.end_tree, currentTree, recorded));
				for (const path of recorded) if (!changed.has(path)) claimed.add(path);
			}
		}
	}
	const keep = (path) => pathFitsTerritory(path, own) || !claimed.has(path);
	const entries = delta.entries.filter(
		(entry) => keep(entry.path) || (entry.from !== undefined && keep(entry.from)),
	);
	const paths = new Set();
	for (const entry of entries) {
		if (keep(entry.path)) paths.add(entry.path);
		if (entry.from !== undefined && keep(entry.from)) paths.add(entry.from);
	}
	return { entries, paths: [...paths].sort() };
}

// Protected tests (spec 0020). `entries` is the task's delta
// (`{ status, path, from? }`). A file that existed at the start tree and is
// modified (`M`), deleted (`D`), replaced by another type (`T`) or renamed away
// (`R`, by its old path) under a protected pattern is refused unless the plan
// node lists that exact path (case-sensitive) in `modifies_protected`. A file
// added (`A`, `C`), or renamed into a protected path from an unprotected one,
// is never refused: it is returned apart, for the pull request description.
export function protectedChanges(entries, protectedPatterns, modifiesProtected = []) {
	const refused = new Set();
	const added = new Set();
	if (!Array.isArray(protectedPatterns) || protectedPatterns.length === 0) return { refused: [], added: [] };
	const exempt = new Set(modifiesProtected);
	for (const { status, path, from } of entries) {
		const kind = String(status)[0];
		if (kind === "A" || kind === "C") {
			if (pathIsProtected(path, protectedPatterns)) added.add(path);
		} else if (kind === "R") {
			if (from !== undefined && pathIsProtected(from, protectedPatterns)) {
				if (!exempt.has(from)) refused.add(from);
			} else if (pathIsProtected(path, protectedPatterns)) {
				added.add(path);
			}
		} else if (pathIsProtected(path, protectedPatterns) && !exempt.has(path)) {
			refused.add(path);
		}
	}
	return { refused: [...refused].sort(), added: [...added].sort() };
}

const FINDING_CATEGORIES = [
	// First: the finding holds a file name, which could read like another one.
	[/^shortcut added: /, "shortcut_added"],
	[/^protected test changed/, "protected_test"],
	[/^handoff incomplete: /, "handoff_incomplete"],
	[/^differential did not run: /, "verification_failed"],
	[/^differential: |^differential harness changed: |^approved difference not observed: /, "differential"],
	[/^verification failed|has no verification/, "verification_failed"],
	[/^flaky: /, "flaky"],
	[/^expected red but passed: /, "vacuous_test"],
	[/^expected red but (?:did not run|not proven): /, "verification_failed"],
	[/outside the allowed_paths/, "out_of_territory"],
	[/sensitive set/, "sensitive_change"],
	[/without an evidence reference|tree changed/, "missing_evidence"],
	[/missing from the handoff|no real change|does not belong/, "delta_mismatch"],
];

function categorize(finding) {
	return FINDING_CATEGORIES.find(([pattern]) => pattern.test(finding))?.[1] ?? "other";
}

// --- QA batches (spec 0032) ------------------------------------------------------

// How long an accept waits for another one of its batch to write its result.
const BATCH_LOCK_WAIT_MS = 10_000;

// The QA tasks no batch holds and that were never accepted in this run:
// dormant, so neither pending nor dispatchable. An accepted one stays held to
// its files (R3.6).
function dormantTasks(root, runId, driver) {
	if (!driver) return [];
	const held = new Set(currentBatch(root, runId)?.tasks ?? []);
	return qaTaskIds(driver).filter((id) => {
		if (held.has(id)) return false;
		const state = readTaskState(root, runId, id);
		return state?.state !== "completed" && state?.earlier_deltas === undefined;
	});
}

// The accepted tasks a batch must verify again on `tree`: those whose files it
// changed and those that have none. `excluded` is the one being accepted.
function reverificationTargets(root, runId, plan, batch, excluded, tree) {
	return plan.nodes.flatMap((node) => {
		if (node.id === excluded) return [];
		const state = readTaskState(root, runId, node.id);
		if (state?.state !== "completed") return [];
		if (state.carried_from !== undefined && !(plan.carried ?? []).some((entry) => entry.task === node.id)) return [];
		const files = filesOf(state);
		if (files.length > 0 && pathsChangedSince(root, batch.tree, tree, files).length === 0) return [];
		return [{ node, state }];
	});
}

// R3.7, second barrier: a batch whose tasks are all accepted must have verified
// the others again on the tree of its last fix. Why it has not, or null.
function batchReverificationProblem(root, runId) {
	const plan = requireApprovedPlan(root, readManifest(root, runId));
	const batch = plan.qa ? readBatch(root, runId) : null;
	if (!batch || batch.tasks.some((id) => readTaskState(root, runId, id)?.state !== "completed")) return null;
	let missing = [];
	// The last fix is the one whose tree every other record is on.
	for (const last of batch.tasks.filter((id) => id !== plan.qa.test_task)) {
		const tree = readTaskState(root, runId, last).end_tree;
		missing = reverificationTargets(root, runId, plan, batch, last, tree)
			.filter(({ state }) => state.reverified?.batch !== batch.batch || state.reverified.tree !== tree)
			.map(({ node }) => node.id);
		if (missing.length === 0) return null;
	}
	return `QA batch ${batch.batch} did not verify again on its final tree: ${missing.join(", ")}; cancel the run`;
}

// R3.7: one accept of a batch's fix at a time decides whether it is the last
// one, and holds the others back until its result is written. Returns the
// release. The lock lasts one command, so a holder whose process is gone on
// this host left it behind.
function lockBatchAccept(root, runId, taskId) {
	const dir = locksDir(root);
	const key = `qaaccept:${runId}`;
	const end = Date.now() + BATCH_LOCK_WAIT_MS;
	for (;;) {
		const lock = acquireLock(dir, key, { run_id: runId, task_id: taskId, worktree: root });
		// `reentrant`: another accept of this same run holds it.
		if (lock.acquired && !lock.reentrant) return () => releaseLock(dir, key, runId);
		if (lock.holder?.host === hostname() && processGone(lock.holder.pid)) {
			rmSync(lockPath(dir, key), { force: true });
			continue;
		}
		if (Date.now() >= end) {
			throw new Error(
				`another accept of this QA batch is being decided: run accept of ${taskId} again (lock ${lockPath(dir, key)})`,
			);
		}
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
	}
}

function processGone(pid) {
	if (!Number.isInteger(pid) || pid <= 1) return false;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return error.code === "ESRCH";
	}
}

// R3.7: while a batch is open, only its tasks change what exists. The paths
// that changed since it opened, existing files or files of an accepted task,
// that no task of the batch recorded. `paths` is the delta of this accept.
function changesOutsideBatch(root, runId, plan, batch, taskId, paths, tree) {
	const recorded = new Set(paths);
	const accepted = new Set();
	for (const node of plan.nodes) {
		const state = readTaskState(root, runId, node.id);
		if (node.id !== taskId && batch.tasks.includes(node.id)) for (const path of state?.delta ?? []) recorded.add(path);
		if (state?.state === "completed") for (const path of filesOf(state)) accepted.add(path);
	}
	const { entries } = treeDelta(root, batch.tree, tree);
	const ofAccepted = entries.flatMap(({ path, from }) => [path, from]).filter((path) => accepted.has(path));
	return [...new Set([...changedExisting(entries), ...ofAccepted])].filter((path) => !recorded.has(path)).sort();
}

// `readiness` with the run's batch. While a batch has a task left, only its
// tasks are dispatched: the others can be void until the last fix.
function batchReadiness(root, runId, contract, states, isEvidenceValid) {
	const batch = contract.qa ? currentBatch(root, runId) : null;
	const entries = readiness(contract, states, isEvidenceValid, { batch });
	if (!batch || batch.tasks.every((id) => states[id]?.state === "completed")) return entries;
	return entries.map((entry) =>
		batch.tasks.includes(entry.id) || entry.state === "completed"
			? entry
			: { ...entry, blockers: [...entry.blockers, "a QA batch is open: only its tasks are dispatched"] },
	);
}

// The tasks that must be accepted: every one but the dormant QA tasks (R3.6).
function unacceptedTasks(root, runId, contract, states, currentTree) {
	const dormant = new Set(dormantTasks(root, runId, contract.qa));
	return contract.nodes
		.filter((node) => !dormant.has(node.id))
		.filter((node) => !completionIsValid(root, runId, node, states[node.id], currentTree, contract))
		.map((node) => node.id);
}

// Only the run's own change must be committed: a file in no accepted delta (a
// local settings file, a note) is not part of what is reviewed.
function uncommittedPaths(root, contract, states, currentTree) {
	const accepted = [...new Set(contract.nodes.flatMap((node) => filesOf(states[node.id])))];
	const committed = git(root, ["rev-parse", "HEAD^{tree}"]);
	return pathsChangedSince(root, committed, currentTree, accepted).sort();
}

// What a QA round and a batch start from: every task accepted and committed.
function requireAllCommitted(root, runId, contract) {
	const states = allTaskStates(root, runId, contract);
	const currentTree = snapshotTree(root);
	const open = unacceptedTasks(root, runId, contract, states, currentTree);
	if (open.length > 0) throw new Error(`tasks not accepted: ${open.join(", ")}`);
	const uncommitted = uncommittedPaths(root, contract, states, currentTree);
	if (uncommitted.length > 0) {
		throw new Error(`the accepted change is not committed: ${uncommitted.map(escapeControl).join(", ")}`);
	}
	const unverified = batchReverificationProblem(root, runId);
	if (unverified !== null) throw new Error(unverified);
}

export function qaStartCommand(root, { runId }) {
	const { manifest } = requireQaRun(root, runId);
	requireAllCommitted(root, runId, runContract(root, manifest));
	return startRound(root, runId);
}

// R3.1, R3.2: opens one batch for the last round, or says why the loop stops.
export function qaRouteCommand(root, { runId }) {
	const { manifest } = requireQaRun(root, runId);
	const open = readOpenRound(root, runId);
	if (open) throw new Error(`round ${open.round} is open: record it first`);
	const contract = runContract(root, manifest);
	requireAllCommitted(root, runId, contract);
	const verdict = routeVerdict(root, runId, contract);
	if (verdict.stop) {
		appendRunEvent(root, runId, { type: "qa_loop_stopped", reason: verdict.stop, open: verdict.open });
		return { ok: false, run_id: runId, opened: false, stop: verdict.stop, open: verdict.open };
	}
	const number = (currentBatch(root, runId)?.batch ?? 0) + 1;
	// Back to pending, keeping the attempt number, so no record is written over.
	for (const id of verdict.tasks) {
		const state = readTaskState(root, runId, id);
		if (!state) continue;
		writeJsonAtomic(taskStatePath(root, runId, id), {
			task_id: id,
			owner: state.owner,
			attempt: state.attempt,
			state: "pending",
			// What it was accepted for stays held to its files (R3.6).
			earlier_deltas: filesOf(state),
		});
		appendRunEvent(root, runId, { type: "task_reopened", task: id, batch: number });
	}
	storeBatch(root, runId, { batch: number, tree: headTree(root), opened_at: new Date().toISOString(), ...verdict });
	appendRunEvent(root, runId, { type: "qa_batch_opened", batch: number, round: verdict.round, tasks: verdict.tasks });
	return {
		ok: true,
		run_id: runId,
		opened: true,
		batch: number,
		round: verdict.round,
		tasks: verdict.tasks,
		findings: verdict.findings.map(({ id, scenario, task }) => ({ id, scenario, task })),
	};
}

// R3.9: the files that existed and are no longer as they were.
function changedExisting(entries, modifiesProtected = []) {
	const exempt = new Set(modifiesProtected);
	const changed = entries.flatMap(({ status, path, from }) => {
		if (status === "A" || status === "C") return [];
		return status === "R" ? [from] : [path];
	});
	return [...new Set(changed.filter((path) => !exempt.has(path)))].sort();
}

// R3.8: the accepted tasks with a differential check that hold one of `paths`.
function differentialTasksTouched(root, runId, plan, taskId, paths) {
	const touched = new Set(paths.map((path) => foldCase(path)));
	return plan.nodes
		.filter((node) => node.differential && node.id !== taskId)
		.filter((node) => {
			const state = readTaskState(root, runId, node.id);
			return state?.state === "completed" && filesOf(state).some((path) => touched.has(foldCase(path)));
		})
		.map((node) => node.id);
}

// The last fix: every other task of the batch is accepted. Read under the
// batch's accept lock.
function isLastFix(root, runId, plan, batch, taskId) {
	return batch.tasks.every((id) => id === taskId || readTaskState(root, runId, id)?.state === "completed");
}

// R3.7: runs again, on `tree`, the verification of every accepted task whose
// files the batch changed and of every one that changed no file. Nothing is
// written here.
function verifyAgain(root, runId, plan, batch, taskId, tree) {
	const findings = [];
	const passed = [];
	for (const { node, state } of reverificationTargets(root, runId, plan, batch, taskId, tree)) {
		const attempt = Number.isInteger(state.attempt) ? state.attempt : 0;
		const repeat = repeatCount(root, node);
		const records = [];
		node.verification.forEach((command, index) => {
			for (let round = 1; round <= repeat; round += 1) {
				const evidence = runVerification(root, { tree, command, runId });
				const checkId = `${node.id}-a${attempt}-b${batch.batch}-c${index + 1}${repeat > 1 ? `-r${round}` : ""}`;
				const { output_tail: outputTail, ...persisted } = evidence;
				records.push({
					check_id: checkId,
					run_id: runId,
					task_id: node.id,
					attempt,
					requirements: node.requirements,
					batch: batch.batch,
					...persisted,
					output_digest: sha256(outputTail ?? ""),
				});
				if (!evidencePassed(evidence)) {
					findings.push(
						`verification failed: ${node.id}, verified again after QA batch ${batch.batch}: ${command} (exit ${evidence.exit_code}${evidence.error ? `; ${evidence.error}` : ""})`,
					);
				}
			}
		});
		passed.push({ id: node.id, records });
	}
	return { findings, passed: findings.length === 0 ? passed : [] };
}

function writeReverified(root, runId, batch, tree, passed) {
	for (const { id, records } of passed) {
		for (const record of records) writeEvidence(root, runId, record.check_id, record);
		writeJsonAtomic(taskStatePath(root, runId, id), {
			...readTaskState(root, runId, id),
			reverified: { batch: batch.batch, tree, evidence: records.map((record) => record.check_id) },
		});
		appendRunEvent(root, runId, { type: "task_reverified", task: id, batch: batch.batch });
	}
}

// --- Commands ------------------------------------------------------------------

export function createCommand(root, { spec, carry = undefined }) {
	let carried = [];
	let notCarried = [];
	if (carry !== undefined) {
		if (!RUN_ID_PATTERN.test(String(carry))) throw new Error(`invalid run id: "${carry}"`);
		const contract = planContract(root, spec);
		const source = readManifest(root, carry);
		if (source.spec !== contract.spec) {
			throw new Error(`run ${carry} belongs to spec ${source.spec}, not ${contract.spec}: nothing is carried`);
		}
		if (!["cancelled", "failed"].includes(source.state)) {
			throw new Error(`run ${carry} is "${source.state}": only a cancelled or failed run can be carried`);
		}
		// A plan `createRun` refuses carries nothing and is refused there.
		if (graphProblems(contract).length === 0) ({ carried, notCarried } = carriedTasks(root, source, contract));
	}
	const baseCommit = git(root, ["rev-parse", "HEAD"]);
	requireNoProtectedDrift(root, baseCommit, [], {});
	const manifest = createRun(root, {
		spec,
		worktree: root,
		branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
		baseCommit,
		carried,
	});
	for (const entry of carried) {
		writeJsonAtomic(taskStatePath(root, manifest.run_id, entry.task), {
			task_id: entry.task,
			owner: entry.owner,
			state: "completed",
			carried_from: entry.source_run,
			end_tree: entry.end_tree,
			delta: entry.delta,
			evidence: [],
			...(entry.registry_ignored ? { registry_ignored: entry.registry_ignored } : {}),
			finished_at: new Date().toISOString(),
		});
		appendRunEvent(root, manifest.run_id, {
			type: "task_carried",
			task: entry.task,
			source_run: entry.source_run,
			end_tree: entry.end_tree,
			node_digest: entry.node_digest,
		});
	}
	return {
		ok: true,
		run: manifest,
		carried: carried.map(({ task, source_run, end_tree }) => ({ task, source_run, end_tree })),
		...(carry !== undefined ? { not_carried: notCarried } : {}),
	};
}

// Spec 0026, R5: a plan with a `lead` node needs a recorded `security`
// pre-review of that exact plan before its approval.
function needsPreReview(contract) {
	return contract.nodes.some((node) => foldCase(node.owner) === "lead");
}

const preReviewPath = (root, runId) => join(runPath(root, runId), "pre-review.json");

// The three fields of a review, or a throw naming the field at fault and never
// quoting its value: the file is another agent's text (R5.17).
function reviewFields(review) {
	if (review === null || typeof review !== "object" || Array.isArray(review)) {
		throw new Error("the review must be a JSON object with agent, blocks_dispatch and findings");
	}
	const { agent, blocks_dispatch, findings } = review;
	if (agent !== "security") throw new Error('agent must be "security"');
	if (typeof blocks_dispatch !== "boolean") throw new Error("blocks_dispatch must be a boolean");
	if (!Array.isArray(findings)) throw new Error("findings must be an array");
	return { agent, blocks_dispatch, findings };
}

// The run's record, or null when it is missing or not a record.
function readPreReview(root, runId) {
	try {
		const record = JSON.parse(readFileSync(preReviewPath(root, runId), "utf8"));
		reviewFields(record);
		return typeof record.plan_digest === "string" ? record : null;
	} catch {
		return null;
	}
}

export function recordReviewCommand(root, { runId, file }) {
	const manifest = readManifest(root, runId);
	refuseCancelled(manifest);
	refuseUnbackedCarried(root, runId, manifest);
	if (manifest.state !== "awaiting_approval") {
		throw new Error(`run in "${manifest.state}": a pre-review is only recorded in awaiting_approval`);
	}
	let raw;
	try {
		raw = readFileSync(file, "utf8");
	} catch (error) {
		throw new Error(`cannot read the review file "${file}": ${error.code ?? "unreadable"}`);
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		// JSON.parse's own message quotes the text it choked on.
		throw new Error("the review file is not valid JSON");
	}
	const review = reviewFields(parsed);
	const severe = review.findings.some((finding) => /^\s*(critical|high)\s*$/i.test(finding?.severity));
	if (severe && !review.blocks_dispatch) {
		throw new Error("findings holds a Critical or High severity, so blocks_dispatch must be true");
	}
	const digest = planDigest(runContract(root, manifest));
	const previous = readPreReview(root, runId);
	if (!review.blocks_dispatch && previous?.plan_digest === digest && previous.blocks_dispatch) {
		throw new Error(
			"blocks_dispatch is true in the recorded review of this plan; a non-blocking one does not replace it",
		);
	}
	writeJsonAtomic(preReviewPath(root, runId), { ...review, plan_digest: digest, recorded_at: new Date().toISOString() });
	appendRunEvent(root, runId, {
		type: "pre_review_recorded",
		plan_digest: digest,
		blocks_dispatch: review.blocks_dispatch,
		findings: review.findings.length,
	});
	return { ok: true, run_id: runId, plan_digest: digest, blocks_dispatch: review.blocks_dispatch };
}

function requirePreReview(root, manifest) {
	const contract = runContract(root, manifest);
	if (!needsPreReview(contract)) return;
	const record = readPreReview(root, manifest.run_id);
	const waiting = "the run is still awaiting_approval";
	if (!record) {
		throw new Error(
			`the plan has a lead task and no readable security pre-review: record one with "aria run record-review ${manifest.run_id} --file <path>"; ${waiting}`,
		);
	}
	if (record.plan_digest !== planDigest(contract)) {
		throw new Error(`the recorded pre-review is of another plan: review this one and record it again; ${waiting}`);
	}
	if (record.blocks_dispatch) {
		throw new Error(`the recorded security pre-review blocks dispatch; ${waiting}`);
	}
}

// What the owner sees of the guard rails before approving (spec 0031, R2.8).
function planGuardRails(config) {
	return {
		...(config.guardRails.shortcuts === "off" ? { shortcuts: "off" } : {}),
		...(config.run.closeBuild !== undefined ? { close_build: config.run.closeBuild } : {}),
	};
}

export function planCommand(root, { runId }) {
	const current = readManifest(root, runId);
	refuseCancelled(current);
	refuseUnbackedCarried(root, runId, current);
	const { manifest, digest, prefix } = presentPlan(root, runId);
	const driver = runContract(root, manifest).qa;
	const dormant = new Set(dormantTasks(root, runId, driver));
	return {
		ok: true,
		run_id: runId,
		spec: manifest.spec,
		state: manifest.state,
		plan_digest: digest,
		approval_prefix: prefix,
		// Only the owner's click on this exact question approves; the question
		// hook records it.
		approval_question: approvalQuestion({ runId, spec: manifest.spec, prefix }, loadConfig(root).locale),
		instruction: `Ask the owner with AskUserQuestion, passing approval_question exactly as given and nothing else (no answers). Only their click approves; then run "aria run record-approval ${runId}".`,
		carried: runContract(root, manifest).carried ?? [],
		security_pre_review_required: needsPreReview(runContract(root, manifest)),
		...planGuardRails(loadConfig(root)),
		// Spec 0032 (R1.7): what the click covers of the QA loop.
		...(driver
			? { qa: { ...driver, notice: "Each browser tool acts with your own access: the owner's click lets the QA agent use it." } }
			: {}),
		tasks: runContract(root, manifest).nodes.map(
			({ id, owner, depends_on, allowed_paths, verification, modifies_protected, allows_shortcuts, expect_red, repeat, differential }) => ({
				id,
				owner,
				depends_on,
				allowed_paths,
				verification,
				...(modifies_protected ? { modifies_protected } : {}),
				// The paths where accept refuses no added shortcut (spec 0031, R1.4).
				...(allows_shortcuts ? { allows_shortcuts } : {}),
				// The owner sees every command accept will run (spec 0021, R1.12).
				...(expect_red ? { expect_red } : {}),
				...(repeat !== undefined ? { repeat } : {}),
				// And what the differential check compares and approves (spec 0022, R1.12).
				...(differential ? { differential } : {}),
				...(dormant.has(id) ? { dormant: true } : {}),
			}),
		),
	};
}

export function statusCommand(root, { runId }) {
	const manifest = readManifest(root, runId);
	const contract = runContract(root, manifest);
	const digest = planDigest(contract);
	const { invalidLines } = readJsonl(join(runPath(root, runId), "events.jsonl"));
	return {
		ok: true,
		run_id: runId,
		spec: manifest.spec,
		state: manifest.state,
		plan_digest_current: digest,
		plan_digest_recorded: manifest.plan_digest,
		approval: manifest.approval
			? { ...approvalStatus(root, manifest), event_id: manifest.approval.event_id }
			: null,
		invalid_event_lines: invalidLines,
		...(contract.qa ? { dormant: dormantTasks(root, runId, contract.qa) } : {}),
	};
}

export function recordApprovalCommand(root, { runId, eventId }, { pluginRoot }) {
	const hookPath = join(pluginRoot, QUESTION_HOOK);
	if (!existsSync(hookPath)) {
		throw new Error(
			`the plugin has no question hook (${QUESTION_HOOK}); an approval cannot be recorded without it`,
		);
	}
	const hookDigest = sha256(readFileSync(hookPath));
	const manifest = readManifest(root, runId);
	refuseCancelled(manifest);
	refuseUnbackedCarried(root, runId, manifest);
	// Before the approval event is looked for or claimed, `--event` or not.
	requirePreReview(root, manifest);
	let event = eventId;
	if (!event) {
		const prefix = planDigest(runContract(root, manifest)).slice(0, APPROVAL_PREFIX_LENGTH);
		event = humanApprovalEvents(root)
			.filter((candidate) => candidate.run_id === runId && candidate.approves === prefix)
			.at(-1)?.id;
		if (!event) {
			// Say where it looked and the last rejection it saw.
			const where = approvalEventsPath(root) ?? "(git common dir not proven)";
			const rejected = lastRejectionSince(root, lastPresentedAt(root, runId));
			throw new Error(
				`no approval event for ${prefix} in ${where}; last rejection: ${
					rejected ? `${rejected.rejected} (${rejected.source})` : "none"
				}; the run is still awaiting_approval`,
			);
		}
	}
	const updated = recordApproval(root, runId, {
		eventId: event,
		tasksBlob: tasksBlob(root, manifest.spec),
		headCommit: git(root, ["rev-parse", "HEAD"]),
		acceptedHookDigests: [hookDigest],
	});
	return { ok: true, run_id: runId, state: updated.state, approval: updated.approval };
}

export function startCommand(root, { runId, taskId }) {
	let manifest = readManifest(root, runId);
	const noDispatch = ["blocked", "cancelled", "failed", "ready_for_review"].includes(manifest.state);
	// At start the approval check below makes `tasks.md` and the approved plan one plan.
	const task = runContract(root, manifest).nodes.find((node) => node.id === taskId);
	if (!task) {
		if (noDispatch) throw new Error(`run in "${manifest.state}": no automatic dispatch`);
		throw new Error(`${taskId} is not in the plan of ${manifest.spec}`);
	}
	// The approval comes before the run's state (PD-F4); both refuse.
	requireValidApproval(root, manifest, task);
	if (noDispatch) throw new Error(`run in "${manifest.state}": no automatic dispatch`);
	const contract = runContract(root, manifest);
	const states = allTaskStates(root, runId, contract);
	// A second start would replace the record the first one took (spec 0030, R1.9).
	if (states[taskId]?.state === "running") {
		throw new Error(
			`${taskId} is already running; record the end of that attempt with \`aria run fail\` before starting it again`,
		);
	}
	const currentTree = snapshotTree(root);
	const ready = batchReadiness(root, runId, contract, states, (node, state) =>
		completionIsValid(root, runId, node, state, currentTree, contract),
	).find((entry) => entry.id === taskId);
	if (ready.blockers.length > 0) throw new Error(`${taskId} is not ready: ${ready.blockers.join("; ")}`);
	const blockingDefects = taskIsBlockedByDefects(root, runId, taskId);
	if (blockingDefects.length > 0) {
		throw new Error(
			`${taskId} blocked by an attempt limit or by no progress (${blockingDefects
				.map(([key]) => key)
				.join(", ")}): human decision needed`,
		);
	}
	const conflicts = concurrencyConflicts(contract, heldTaskStates(root, runId, states), taskId);
	if (conflicts.length > 0) throw new Error(`concurrency: ${conflicts.join("; ")}`);
	const firstAttempt =
		states[taskId] === undefined &&
		!readJsonl(join(runPath(root, runId), "events.jsonl")).entries.some(
			(event) => event.type === "task_started" && event.task === taskId,
		);
	if (firstAttempt) requireNoProtectedDrift(root, manifest.base_commit, contract.nodes, states);
	const external = externalResources(task, loadConfig(root));
	if (external.length > 0) {
		throw new Error(
			`shared resource outside this repository (${external.join(", ")}): a local lock cannot prove exclusivity; human decision`,
		);
	}
	const previous = states[taskId];
	if (previous?.state === "completed") throw new Error(`${taskId} is already completed in this run`);
	const owner = { run_id: runId, task_id: taskId, worktree: root };
	const dir = locksDir(root);
	const taken = [];
	let state;
	try {
		const worktreeLock = acquireLock(dir, worktreeLockKey(root), owner);
		if (!worktreeLock.acquired) {
			throw new Error(`worktree in use by run ${worktreeLock.holder?.run_id ?? "?"}`);
		}
		if (!worktreeLock.reentrant) taken.push(worktreeLockKey(root));
		// A `cancel` between the manifest read above and the lock leaves no
		// new task in a cancelled run.
		if (readManifest(root, runId).state === "cancelled") throw new Error(`run ${runId} was cancelled`);
		for (const key of resourceKeys(task)) {
			const lock = acquireLock(dir, key, owner);
			if (!lock.acquired) throw new Error(`resource ${key} in use by run ${lock.holder?.run_id ?? "?"}`);
			if (!lock.reentrant) taken.push(key);
		}
		// Attempt numbers never go back: an `unknown` state (interrupted or
		// unreadable) still counts the attempts in the events, or the new one
		// would reuse an id and overwrite the earlier evidence.
		const startedBefore = readJsonl(join(runPath(root, runId), "events.jsonl")).entries.filter(
			(event) => event.type === "task_started" && event.task === taskId,
		).length;
		const lastAttempt = Math.max(Number.isInteger(previous?.attempt) ? previous.attempt : 0, startedBefore);
		if (manifest.state === "approved") {
			manifest = transition(manifest, "running");
			saveManifest(root, manifest);
		}
		// A retry keeps the base of the first attempt: a failed attempt's
		// change is still in the tree, unaccepted, and must stay in the delta
		// that `accept` checks against the territory.
		const retry = ["failed", "unknown"].includes(previous?.state) && typeof previous.start_tree === "string";
		const now = new Date().toISOString();
		state = {
			task_id: taskId,
			owner: task.owner,
			attempt: lastAttempt + 1,
			state: "running",
			start_tree: retry ? previous.start_tree : currentTree,
			sensitive_before:
				retry && previous.sensitive_before
					? previous.sensitive_before
					: sensitiveSnapshot(root, { runId, dependsOn: sensitiveDependsOn(task) }),
			started_at: retry && previous.started_at ? previous.started_at : now,
			attempt_started_at: now,
			// The worker reads them here, from the controller's own record, not
			// from a model's copy of this command's output (#47).
			previous_findings: Array.isArray(previous?.findings) ? previous.findings : [],
			...(previous?.earlier_deltas ? { earlier_deltas: previous.earlier_deltas } : {}),
		};
	} catch (error) {
		for (const key of taken.reverse()) releaseLock(dir, key, runId);
		throw error;
	}
	writeJsonAtomic(taskStatePath(root, runId, taskId), state);
	appendRunEvent(root, runId, { type: "task_started", task: taskId, attempt: state.attempt });
	return {
		ok: true,
		run_id: runId,
		task: taskId,
		attempt: state.attempt,
		start_tree: state.start_tree,
		previous_findings: state.previous_findings,
	};
}

export function verifyCommand(root, { runId, taskId }) {
	const manifest = readManifest(root, runId);
	refuseCancelled(manifest);
	const task = planTask(root, manifest, taskId);
	const state = readTaskState(root, runId, taskId);
	// `pending` is a QA task a batch put back: its earlier records stay.
	if (!state || state.state === "pending") throw new Error(`${taskId} was not started in this run (use start)`);
	const result = verifyTask(root, runId, task, state.attempt, repeatCount(root, task));
	return { ok: result.passed, run_id: runId, task: taskId, ...result };
}

// A worker may list a file by its absolute path. Inside the repository it is
// the relative path; anything else stays as written and fails the comparison.
function repositoryRelative(root, files) {
	if (!Array.isArray(files)) return files;
	const bases = [...new Set([resolve(root), realpathSync(root)])];
	return files.map((file) => {
		if (typeof file !== "string" || !isAbsolute(file)) return file;
		for (const base of bases) {
			const inside = relative(base, resolve(file));
			if (inside && !inside.startsWith("..") && !isAbsolute(inside)) return inside.split(sep).join("/");
		}
		return file;
	});
}

// The tasks whose state the sensitive snapshot guards: `depends_on`, plus the
// baseline of a differential task (SEC-0022-P38). Start and accept share it.
function sensitiveDependsOn(task) {
	const base = Array.isArray(task.depends_on) ? task.depends_on : [];
	const baseline = task.differential?.baseline;
	if (typeof baseline !== "string") return task.depends_on;
	return [...new Set([...base, baseline])];
}

// `handoff` is the parsed JSON the worker returned.
export function acceptCommand(root, args) {
	// What an accept holds to its end, released however it ends.
	const held = [];
	try {
		return acceptTask(root, args, held);
	} finally {
		for (const release of held) release();
	}
}

function acceptTask(root, { runId, taskId, handoff }, held) {
	// Before any check, and with nothing recorded: the failure of an unfinished
	// handoff is the Lead's to record, with a reproduction (spec 0030, R2.2).
	if (handoff?.status !== "completed") {
		throw new Error(
			`the handoff status is ${escapeControl(JSON.stringify(handoff?.status) ?? "missing")}, and accept takes only "completed"; record the failure with \`aria run fail\``,
		);
	}
	const manifest = readManifest(root, runId);
	refuseCancelled(manifest);
	const approvedPlan = requireApprovedPlan(root, manifest);
	const task = planTask(root, manifest, taskId, approvedPlan);
	const state = readTaskState(root, runId, taskId);
	if (!state || state.state !== "running") throw new Error(`${taskId} is not running in this run`);
	const findings = [];
	handoff = { ...handoff, changed_files: repositoryRelative(root, handoff.changed_files) };
	if (handoff.task !== taskId) findings.push(`the handoff is for "${handoff.task}", not ${taskId}`);
	if (handoff.agent !== task.owner) {
		findings.push(`handoff.agent "${handoff.agent}" differs from the owner "${task.owner}"`);
	}
	// What changed in the sensitive set since the task's first start; the
	// approvals of sibling runs are collected instead (spec 0030, R1.10).
	const registryIgnored = [];
	const sensitiveSinceStart = () => {
		const missing = [];
		const changed = sensitiveChanges(
			state.sensitive_before,
			sensitiveSnapshot(root, { runId, dependsOn: sensitiveDependsOn(task) }),
			{ root, runId, ignored: registryIgnored, missing },
		);
		return changed.map((key) => {
			// The runs that are gone are named (spec 0030, R1.13).
			const gone = key === `${STATE_DIR}/runs` && missing.length > 0 ? ` (missing: ${missing.join(", ")})` : "";
			return `sensitive set changed during the task: ${key}${gone}`;
		});
	};
	// The state was read before checks that can take many minutes: nothing is
	// written for an attempt that is no longer the running one (R2.1).
	const requireSameAttempt = () => {
		let found = "an unreadable state";
		try {
			const now = readTaskState(root, runId, taskId);
			if (now?.state === "running" && now.attempt === state.attempt) return;
			found = now ? `state "${now.state}", attempt ${now.attempt}` : "a missing state";
		} catch {
			// Reported as unreadable.
		}
		throw new Error(`attempt superseded: accept checked attempt ${state.attempt} of ${taskId} and found ${found}`);
	};
	const sensitive = sensitiveSinceStart();
	const baselineProblem = task.differential ? differentialBaseline(root, runId, task, approvedPlan).reason : undefined;
	findings.push(...sensitive);
	if (baselineProblem) findings.push(`differential did not run: ${baselineProblem}`);

	const currentTree = snapshotTree(root);
	const fullDelta = treeDelta(root, state.start_tree, currentTree);

	// Protected tests: judged on the task's whole delta, before any path is
	// credited to another task (R6.17). The config is read once: its digest and
	// `tests.protected` come from the same bytes (R6.13, R6.18); a config edited
	// since the approval refuses the task instead.
	let protectedAdded = [];
	const protectedFindings = [];
	// Set only from the bytes whose digest is the approved one (spec 0031, R1.5).
	let approvedConfig = null;
	let configBytes = null;
	try {
		configBytes = readFileSync(join(root, CONFIG_FILE));
	} catch {
		// A missing or unreadable file never matches the approved digest.
	}
	if (configBytes === null || sha256(configBytes) !== (approvedPlan.governance ?? {})[CONFIG_FILE]) {
		protectedFindings.push("protected test changed: aria.config.json differs from the approved plan");
	} else {
		approvedConfig = normalizeConfig(JSON.parse(configBytes.toString("utf8")));
		const { refused, added } = protectedChanges(
			fullDelta.entries,
			approvedConfig.tests?.protected ?? [],
			task.modifies_protected ?? [],
		);
		for (const path of refused) protectedFindings.push(`protected test changed: ${path}`);
		protectedAdded = added;
	}

	const delta = withoutConcurrentWork(root, runId, approvedPlan.nodes, task, state, fullDelta, currentTree);
	findings.push(...compareHandoffToDelta(handoff, delta, task), ...protectedFindings);
	// Spec 0032: what only a task of a QA batch is held to.
	const batch = qaTaskIds(approvedPlan.qa).includes(taskId) ? readBatch(root, runId) : null;
	let differentialTouched = false;
	if (batch) {
		if (taskId === approvedPlan.qa.test_task) {
			// Against the tree the batch opened on, not the one the task started
			// on: what changed in between is judged too.
			const sinceOpening = treeDelta(root, batch.tree, currentTree).entries;
			for (const path of changedExisting(sinceOpening, task.modifies_protected)) {
				findings.push(`protected test changed: ${path} (the QA test task changes no file that existed when its batch opened)`);
			}
		}
		const differential = differentialTasksTouched(root, runId, approvedPlan, taskId, delta.paths);
		differentialTouched = differential.length > 0;
		for (const id of differential) {
			findings.push(
				`differential: this QA batch changed a file of ${id}, which declares a differential check; an approved difference is not judged again without the owner's click`,
			);
		}
	}
	// Spec 0031 (R1.1, R1.2): before any verification, so a refusal costs no run.
	// With a config other than the approved one the task is refused already.
	if (approvedConfig !== null) {
		const found = addedShortcuts(root, {
			entries: delta.entries,
			fromTree: state.start_tree,
			toTree: currentTree,
			exempt: exemptShortcuts([task]),
			config: approvedConfig,
		});
		findings.push(...shortcutFindings(found));
	}
	// Spec 0022 (R4.3, R5.2, R5.3): only a run whose approved plan says handoff
	// contract 2 asks for `understood` and `plausible_wrong`. Judged as a
	// completed handoff: accepting a task is what a completed handoff asks for.
	if (approvedPlan.handoff_contract === HANDOFF_CONTRACT) {
		for (const problem of handoffCoverageProblems({ ...handoff, status: "completed" }, task)) {
			findings.push(`handoff incomplete: ${problem}`);
		}
	}

	let verification = null;
	let reverification = [];
	let redEvidence = null;
	let differentialEvidence = null;
	if (findings.length === 0) {
		// Both counts come from the approved plan (R1.10), never from tasks.md.
		const repeat = repeatCount(root, task);
		verification = verifyTask(root, runId, task, state.attempt, repeat, requireSameAttempt);
		if (verification.tree !== currentTree) {
			findings.push("the tree changed during the verification; evidence discarded");
		}
		for (const group of verification.groups) {
			if (group.passed === group.total) continue;
			if (group.passed > 0) {
				findings.push(`flaky: ${group.command} (passed ${group.passed} of ${group.total})`);
				continue;
			}
			// The reason goes inside the `exit` parentheses, which the defect's
			// reproduction drops; routing does not change with it.
			const failed = group.first_failure;
			findings.push(
				`verification failed: ${group.command} (exit ${failed.exit_code}${failed.error ? `; ${failed.error}` : ""})`,
			);
		}
		if (verification.results.length === 0) findings.push(`${taskId} has no verification in the plan`);
		// R1.2: the red commands run on the verification's tree, only after it passed.
		if (findings.length === 0 && (task.expect_red ?? []).length > 0) {
			const red = redRuns(root, runId, task, state.attempt, verification.tree, repeat, requireSameAttempt);
			findings.push(...red.findings);
			redEvidence = red.ids;
			// R1.11: the same predicate the completion and carry checks use.
			if (
				findings.length === 0 &&
				!provenRed(redEntries(root, runId, red.ids), task, currentTree, repeat)
			) {
				findings.push(`expected red but not proven: ${task.expect_red.join(", ")} (the records do not match the plan)`);
			}
		}
		// R1.5: the differential check runs last, only after everything else passed.
		if (findings.length === 0 && task.differential) {
			const { attempt } = state;
			const outcome = differentialCheck(root, runId, task, attempt, verification.tree, approvedPlan, requireSameAttempt);
			findings.push(...outcome.findings);
			differentialEvidence = outcome.ids;
		}
		// Spec 0032 (R3.7): the last fix of a batch verifies again, on this tree.
		if (findings.length === 0 && batch && taskId !== approvedPlan.qa.test_task) {
			held.push(lockBatchAccept(root, runId, taskId));
			if (isLastFix(root, runId, approvedPlan, batch, taskId)) {
				for (const path of changesOutsideBatch(root, runId, approvedPlan, batch, taskId, delta.paths, currentTree)) {
					findings.push(
						`changed by no task of QA batch ${batch.batch}: ${path} (restore it: only a task of the batch changes a file while it is open)`,
					);
				}
				if (findings.length === 0) {
					const outcome = verifyAgain(root, runId, approvedPlan, batch, taskId, currentTree);
					findings.push(...outcome.findings);
					reverification = outcome.passed;
				}
			}
		}
		// A change made after the last verification still refuses (R1.10).
		findings.push(...sensitiveSinceStart());
	}

	// R3.3 to R3.5: the commands over the budget, listed and never refused.
	let slow = null;
	const budget = loadConfig(root).run.verificationBudgetSeconds;
	if (findings.length === 0 && verification !== null && budget !== undefined) {
		const longest = new Map();
		for (const result of verification.results) {
			const duration = readEvidence(root, runId, result.check_id)?.duration_ms;
			if (Number.isInteger(duration) && duration > (longest.get(result.command) ?? -1)) longest.set(result.command, duration);
		}
		slow = [...longest]
			.filter(([, duration]) => duration > budget * 1000)
			.map(([command, duration]) => ({ command, duration_ms: duration }));
	}

	const accepted = findings.length === 0;
	// The lock directory is found first: from the last read of the state to the
	// write of the result, nothing waits for a process (R2.1).
	const lockDirectory = locksDir(root);
	requireSameAttempt();
	// All or nothing: one failure above wrote none.
	if (accepted) writeReverified(root, runId, batch, currentTree, reverification);
	releaseTaskLocks(root, runId, task, lockDirectory);
	let routing = null;
	if (accepted) {
		appendRunEvent(root, runId, { type: "task_completed", task: taskId, attempt: state.attempt });
	} else {
		// The stray-key suffix names caller-chosen text: it stays in the stored
		// findings, but out of the defect identity and the category. Cut at the
		// first marker, to the end of the finding.
		const identityFindings = findings.map((finding) => {
			const cut = finding.indexOf(" (evidence keys not in ");
			return cut === -1 ? finding : finding.slice(0, cut);
		});
		const categories = [...new Set(identityFindings.map(categorize))].sort();
		routing = recordDefect(root, runId, {
			task: taskId,
			owner: task.owner,
			requirement: null,
			// A protected-test change names the category even beside others (SEC-0020-PD21).
			category: categories.includes("protected_test")
				? "protected_test"
				: categories.length === 1
					? categories[0]
					: "other",
			reproduction: identityFindings
				// A shortcut on a shifted line is the same defect (spec 0031, R1.6).
				.map((finding) => finding.replace(/^(shortcut added: .*):\d+ /s, "$1 "))
				.map((finding) => finding.replace(/\(exit .*\)/, "").replace(/\(passed \d+ of \d+\)/, ""))
				.sort()
				.join("|"),
			changeDigest: sha256(`${state.start_tree}->${currentTree}`),
		});
		// Spec 0032 (R3.8): taken to the owner, never retried alone.
		if (differentialTouched) {
			routing = {
				...routing,
				decision: "blocked",
				reason: "a QA batch changed a file of a task with a differential check: human decision needed",
			};
		}
		appendRunEvent(root, runId, { type: "task_failed", task: taskId, attempt: state.attempt });
		if (routing.decision === "blocked") blockRun(root, manifest);
	}
	// An earlier attempt's `slow` and differential records are not this one's.
	const { slow: _earlierSlow, differential_evidence: _earlierDifferential, ...earlier } = state;
	writeJsonAtomic(taskStatePath(root, runId, taskId), {
		...earlier,
		state: accepted ? "completed" : "failed",
		end_tree: currentTree,
		delta: delta.paths,
		protected_added: protectedAdded,
		evidence: verification?.results.map((result) => result.check_id) ?? [],
		// Red runs are not verification evidence: `completionIsValid` needs every
		// item of `evidence` to have passed. Nor are the differential records: the
		// baseline's ran on another tree (spec 0022, R1.10).
		...(accepted && redEvidence !== null ? { red_evidence: redEvidence } : {}),
		...(accepted && differentialEvidence !== null ? { differential_evidence: differentialEvidence } : {}),
		...(accepted && slow !== null ? { slow } : {}),
		findings,
		registry_ignored: registryIgnored,
		finished_at: new Date().toISOString(),
	});
	return {
		ok: accepted,
		run_id: runId,
		task: taskId,
		delta: delta.paths,
		protected_added: protectedAdded,
		findings,
		registry_ignored: registryIgnored,
		routing,
		verification,
		...(accepted && slow !== null ? { slow } : {}),
	};
}

export function readyCommand(root, { runId }) {
	const manifest = readManifest(root, runId);
	const contract = runContract(root, manifest);
	const states = allTaskStates(root, runId, contract);
	// The tree is written only when a completion has to be checked against it,
	// so `aria status` adds no git object to a run with nothing accepted yet.
	let currentTree = null;
	const entries = batchReadiness(root, runId, contract, states, (node, state) =>
		completionIsValid(root, runId, node, state, (currentTree ??= snapshotTree(root)), contract),
	).map((entry) => ({
		...entry,
		conflicts:
			entry.blockers.length === 0 && entry.state !== "completed"
				? concurrencyConflicts(contract, heldTaskStates(root, runId, states), entry.id)
				: [],
		defect_blocked: taskIsBlockedByDefects(root, runId, entry.id).length > 0,
	}));
	return {
		ok: true,
		run_id: runId,
		state: manifest.state,
		dispatchable: entries
			.filter(
				(entry) =>
					!["completed", "running"].includes(entry.state) &&
					entry.blockers.length === 0 &&
					entry.conflicts.length === 0 &&
					!entry.defect_blocked,
			)
			.map((entry) => entry.id),
		tasks: entries,
	};
}

export function failCommand(root, { runId, taskId, category, reproduction, requirement = null }) {
	const manifest = readManifest(root, runId);
	refuseCancelled(manifest);
	const task = planTask(root, manifest, taskId);
	const state = readTaskState(root, runId, taskId);
	if (!state || state.state === "pending") throw new Error(`${taskId} was not started in this run`);
	const currentTree = snapshotTree(root);
	const routing = recordDefect(root, runId, {
		task: taskId,
		owner: task.owner,
		requirement,
		category,
		reproduction,
		changeDigest: sha256(`${state.start_tree}->${currentTree}`),
	});
	releaseTaskLocks(root, runId, task);
	writeJsonAtomic(taskStatePath(root, runId, taskId), {
		...state,
		state: "failed",
		end_tree: currentTree,
		finished_at: new Date().toISOString(),
	});
	appendRunEvent(root, runId, { type: "task_failed", task: taskId, attempt: state.attempt });
	if (routing.decision === "blocked") blockRun(root, manifest);
	return { ok: true, run_id: runId, task: taskId, routing };
}

// Revalidates everything; never repeats an external effect on its own.
export function resumeCommand(root, { runId }) {
	let manifest;
	try {
		manifest = readManifest(root, runId);
	} catch (error) {
		return {
			ok: false,
			run_id: runId,
			state: "blocked",
			reason: `unrecoverable state (${error.message}); create a new run from the spec — earlier completions are unknown and the approval must be recorded again`,
		};
	}
	const contract = runContract(root, manifest);
	const states = allTaskStates(root, runId, contract);
	const currentTree = snapshotTree(root);
	const approval = approvalStatus(root, manifest);
	const tasks = contract.nodes.map((node) => {
		const state = states[node.id];
		if (!state) return { id: node.id, state: "pending" };
		if (state.state === "completed") {
			const valid = completionIsValid(root, runId, node, state, currentTree, contract);
			if (!valid) {
				writeJsonAtomic(taskStatePath(root, runId, node.id), {
					...state,
					state: "unknown",
					reason: "evidence unrecoverable or invalidated on resume",
				});
			}
			return { id: node.id, state: valid ? "completed" : "unknown" };
		}
		if (state.state === "running") {
			writeJsonAtomic(taskStatePath(root, runId, node.id), {
				...state,
				state: "unknown",
				reason: "interrupted while running; needs a new start",
			});
			return { id: node.id, state: "unknown" };
		}
		return { id: node.id, state: state.state };
	});
	if (!approval.valid && ["approved", "running"].includes(manifest.state)) {
		manifest = transition(manifest, "awaiting_approval");
		saveManifest(root, manifest);
	}
	appendRunEvent(root, runId, { type: "resumed" });
	return { ok: true, run_id: runId, state: manifest.state, approval, tasks };
}

// Every lock the run holds. `releaseLock` rereads the key's file and refuses
// another holder, so a forged file releases nobody's lock.
function releaseRunLocks(root, runId) {
	const released = [];
	const dir = locksDir(root);
	for (const file of existsSync(dir) ? readdirSync(dir).sort() : []) {
		if (!file.endsWith(".lock")) continue;
		let holder;
		try {
			holder = JSON.parse(readFileSync(join(dir, file), "utf8"));
		} catch {
			continue;
		}
		if (holder?.run_id !== runId || typeof holder.key !== "string") continue;
		let result;
		try {
			result = releaseLock(dir, holder.key, runId);
		} catch {
			continue;
		}
		if (result.released) {
			released.push(holder.key);
			appendRunEvent(root, runId, { type: "lock_released", key: holder.key });
		}
	}
	return released;
}

// Ends a superseded run. It approves, accepts and reverts nothing: running
// tasks become `unknown`, the run's own locks are released, and the reason
// and what was left unaccepted are recorded.
export function cancelCommand(root, { runId, reason }) {
	let manifest = readManifest(root, runId);
	if (manifest.state === "cancelled") {
		return { ok: false, run_id: runId, state: manifest.state, reason: "run already cancelled" };
	}
	// Spec 0032 (R1.8): the round ends first, and what it leaves is reported.
	let qaCleanup = null;
	try {
		qaCleanup = abandonRound(root, runId);
		manifest = readManifest(root, runId);
	} catch (error) {
		const aside = setAsideUnreadableRound(root, runId);
		qaCleanup = [
			`the open round could not be ended, so no process was signalled and no copy removed: ${error.message}`,
			...(aside === null ? [] : [`the unreadable qa/open.json was renamed to ${aside}`]),
		];
	}
	// Every task in the run directory, in the current plan or not. `running`,
	// `failed` and `unknown` have their delta exposed, never accepted; only
	// `running` becomes `unknown`.
	const tasksDir = join(runPath(root, runId), "tasks");
	const currentTree = snapshotTree(root);
	const unacceptedPaths = {};
	const markedUnknown = [];
	for (const file of existsSync(tasksDir) ? readdirSync(tasksDir).sort() : []) {
		if (!file.endsWith(".json")) continue;
		const path = join(tasksDir, file);
		let state;
		try {
			state = JSON.parse(readFileSync(path, "utf8"));
		} catch {
			continue;
		}
		if (!["running", "failed", "unknown"].includes(state?.state)) continue;
		const id = state.task_id ?? file.slice(0, -5);
		let paths = null;
		try {
			if (state.start_tree) paths = treeDelta(root, state.start_tree, currentTree).paths;
		} catch {
			// An unrecoverable start tree: `null` says "unknown", never "nothing changed".
		}
		unacceptedPaths[id] = paths;
		if (state.state === "running") {
			writeJsonAtomic(path, { ...state, state: "unknown", reason: "run cancelled" });
			markedUnknown.push(id);
		}
	}
	const released = releaseRunLocks(root, runId);
	// Locks before state: if the process dies in between, the run is still
	// not terminal and `cancel` can be repeated.
	manifest = transition(manifest, "cancelled");
	saveManifest(root, manifest);
	appendRunEvent(root, runId, {
		type: "state_changed",
		to: "cancelled",
		reason,
		unaccepted_paths: unacceptedPaths,
	});
	return {
		ok: true,
		run_id: runId,
		state: manifest.state,
		released,
		unknown_tasks: markedUnknown.sort(),
		unaccepted_paths: unacceptedPaths,
		...(qaCleanup === null ? {} : { qa_cleanup: qaCleanup }),
	};
}

// The close checks (spec 0021, R3.5 to R3.7, R3.10 to R3.13): each command of
// each `run.closeChecks` layer, once, on the committed tree. With
// `run.closeBuild` (spec 0031, R2) that command runs first, in one snapshot
// that every check then starts from. Returns the refusal, or
// `{ ok: true, config, built }`, `built` naming the records of a build. A
// refusal writes no state and releases no lock; the records of the attempt stay
// (R3.13).
function runCloseChecks(root, runId, manifest) {
	const refuse = (findings, failed = [], reason = "close check failed") => ({
		ok: false,
		run_id: runId,
		state: manifest.state,
		reason,
		failed,
		findings,
	});
	// The config is read once: its digest, `checks`, `run.closeChecks` and
	// `run.closeBuild` come from the same bytes (R3.12).
	let bytes;
	try {
		bytes = readFileSync(join(root, CONFIG_FILE));
	} catch {
		return refuse([`${CONFIG_FILE} differs from the approved plan`]);
	}
	const approved = approvedRunPlan(root, manifest)?.governance?.[CONFIG_FILE];
	if (typeof approved !== "string" || sha256(bytes) !== approved) {
		return refuse([`${CONFIG_FILE} differs from the approved plan`]);
	}
	let config;
	try {
		config = normalizeConfig(JSON.parse(bytes.toString("utf8")));
	} catch (error) {
		return refuse([error.message]);
	}
	const layers = config.run.closeChecks;
	const build = config.run.closeBuild;
	if (layers.length === 0 && build === undefined) return { ok: true, config, built: null };

	// Never the working tree (R3.5): what is committed is what is reviewed.
	const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
	if (!TREE_ID.test(tree)) return refuse(["the committed tree is unreadable"]);
	const evidenceDir = join(runPath(root, runId), "evidence");
	const used = existsSync(evidenceDir) ? readdirSync(evidenceDir) : [];
	// One more than the highest close attempt on disk, so a refused close keeps
	// its records (R3.13).
	const attempt =
		1 +
		Math.max(
			0,
			...used.map((name) => {
				const match = /^(?:close-[a-z][a-z0-9-]*-a(\d+)-c\d+|closebuild-a(\d+))\.json$/.exec(name);
				return Number(match?.[1] ?? match?.[2] ?? 0);
			}),
		);
	// Resolve every layer before running anything: a layer that is not a layer
	// name, or has no command, refuses the close (R3.11, R3.13).
	const plan = [];
	for (const layer of layers) {
		const commands = LAYER_NAME_PATTERN.test(layer) && Object.hasOwn(config.checks ?? {}, layer) ? config.checks[layer] : [];
		if (!Array.isArray(commands) || commands.length === 0) {
			return refuse([`close check layer "${String(layer).slice(0, 80)}" resolves to no command`], [
				{ layer: String(layer).slice(0, 80), command: null, exit_code: null },
			]);
		}
		plan.push({ layer, commands });
	}

	// Evidence of the run, not of a task: no task_id.
	const runRecorded = (checkId, fields, options) => {
		const evidence = runVerification(root, { tree, runId, ...options });
		const { output_tail: outputTail, ...persisted } = evidence;
		writeEvidence(root, runId, checkId, {
			check_id: checkId,
			run_id: runId,
			...fields,
			attempt,
			...persisted,
			output_digest: sha256(outputTail ?? ""),
		});
		return evidence;
	};
	const failed = [];
	const findings = [];
	const buildId = build === undefined ? null : `closebuild-a${attempt}`;
	const checkIds = [];
	// With a build: the one snapshot, its copy after the build, and what its
	// tracked files were when it was created.
	let snapshot;
	let kept = null;
	let baseline = null;
	// R2.5: true when a tracked file is no longer what it was.
	const changedTracked = (who) => {
		const changed = trackedChanges(snapshot.dir, baseline);
		for (const path of changed.slice(0, MAX_RECORDED_DIFFERENCES)) {
			findings.push(`${who} changed a file that git tracks: ${escapeControl(path)}`);
		}
		if (changed.length > MAX_RECORDED_DIFFERENCES) {
			findings.push(`${who} changed ${changed.length - MAX_RECORDED_DIFFERENCES} more tracked files`);
		}
		return changed.length > 0;
	};
	// Returns the refusal when the build did not leave a snapshot to check.
	const buildOnce = () => {
		const refuseBuild = (exitCode) =>
			refuse(findings, [{ layer: "run.closeBuild", command: build, exit_code: exitCode }], "close build failed");
		try {
			snapshot = materializeSnapshot(root, tree);
			baseline = trackedBaseline(root, tree, snapshot.dir);
			const evidence = runRecorded(buildId, { kind: "build" }, { command: build, snapshot });
			if (!evidencePassed(evidence)) {
				const why = evidence.error ?? (evidence.signal ? `signal ${evidence.signal}` : `exit ${evidence.exit_code}`);
				findings.push(`run.closeBuild failed: ${build} (${why})`);
				return refuseBuild(evidence.exit_code);
			}
			if (changedTracked(`run.closeBuild (${build})`)) return refuseBuild(evidence.exit_code);
			if (plan.length > 0) kept = keepSnapshot(root, snapshot.dir);
			return null;
		} catch (error) {
			findings.push(`run.closeBuild did not run: ${build}: ${error.message}`);
			return refuseBuild(null);
		}
	};
	try {
		const buildRefusal = build === undefined ? null : buildOnce();
		if (buildRefusal !== null) return buildRefusal;
		for (const { layer, commands } of plan) {
			commands.forEach((command, index) => {
				const checkId = `close-${layer}-a${attempt}-c${index + 1}`;
				let evidence;
				let changed = false;
				try {
					// Each check starts from the state after the build (R2.1).
					if (kept !== null) restoreSnapshot(root, kept, snapshot.dir);
					evidence = runRecorded(
						checkId,
						{ layer, ...(buildId === null ? {} : { build_check_id: buildId }) },
						{ command, snapshot },
					);
					checkIds.push(checkId);
					if (kept !== null) changed = changedTracked(`close check ${layer} (${command})`);
				} catch (error) {
					failed.push({ layer, command, exit_code: null });
					findings.push(`close check ${layer}: ${error.message}`);
					return;
				}
				if (changed || !evidencePassed(evidence)) failed.push({ layer, command, exit_code: evidence.exit_code });
			});
		}
	} finally {
		for (const dir of [snapshot?.dir, kept]) {
			if (dir) rmSync(dir, { recursive: true, force: true });
		}
	}
	if (failed.length > 0) return refuse(findings, failed);
	return { ok: true, config, built: buildId === null ? null : { tree, buildId, checkIds } };
}

// What no longer holds of a build and its checks when the run closes (spec
// 0031, R2.3): read again from disk, against `HEAD` as it is now.
function staleBuildEvidence(root, runId, { tree, buildId, checkIds }) {
	if (git(root, ["rev-parse", "HEAD^{tree}"]) !== tree) return ["HEAD is no longer the tree that was built"];
	const holds = (record) => evidencePassed(record) && record.tree === tree;
	const problems = [];
	const build = readEvidence(root, runId, buildId);
	if (!holds(build) || build.kind !== "build") problems.push(`the record ${buildId} does not hold`);
	for (const checkId of checkIds) {
		const record = readEvidence(root, runId, checkId);
		if (!holds(record) || record.build_check_id !== buildId) problems.push(`the record ${checkId} does not hold`);
	}
	return problems;
}

// Where the list of `run close` starts (spec 0031, R1.8): the merge base with
// the default branch, else the run's base commit. A carried change is normally
// committed before that commit, so it is only the fallback.
function shortcutBase(root, manifest, head) {
	const branch = defaultBase(root);
	if (branch) {
		try {
			const base = git(root, ["merge-base", head, branch]);
			if (base !== head) return base;
		} catch {
			// No common ancestor.
		}
	}
	return manifest.base_commit;
}

// The shortcuts `HEAD` holds beyond that base, listed and never refused.
function closeShortcuts(root, manifest, config) {
	if (config.guardRails.shortcuts === "off") return [];
	const head = git(root, ["rev-parse", "HEAD"]);
	const treeOf = (commit) => git(root, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
	const fromTree = treeOf(shortcutBase(root, manifest, head));
	const toTree = treeOf(head);
	return addedShortcuts(root, {
		entries: treeDelta(root, fromTree, toTree).entries,
		fromTree,
		toTree,
		exempt: exemptShortcuts(requireApprovedPlan(root, manifest).nodes),
		config,
	});
}

const MAX_STORED_SHORTCUTS = 50;

// Moves a finished run to `ready_for_review`: every task of the plan
// accepted with its evidence still valid, and the accepted change committed
// (the final review reads the committed diff). It publishes nothing.
export function closeCommand(root, { runId }) {
	let manifest = readManifest(root, runId);
	if (!["approved", "running"].includes(manifest.state)) {
		return { ok: false, run_id: runId, state: manifest.state, reason: `run already ${manifest.state}` };
	}
	const approval = approvalStatus(root, manifest);
	if (!approval.valid) {
		return { ok: false, run_id: runId, state: manifest.state, reason: `approval not valid: ${approval.reasons.join("; ")}` };
	}
	const contract = runContract(root, manifest);
	const states = allTaskStates(root, runId, contract);
	const currentTree = snapshotTree(root);
	const open = unacceptedTasks(root, runId, contract, states, currentTree);
	if (open.length > 0) {
		return { ok: false, run_id: runId, state: manifest.state, reason: `tasks not accepted: ${open.join(", ")}` };
	}
	const uncommitted = uncommittedPaths(root, contract, states, currentTree);
	if (uncommitted.length > 0) {
		return {
			ok: false,
			run_id: runId,
			state: manifest.state,
			reason: "the accepted change is not committed",
			uncommitted,
		};
	}
	// Spec 0032 (R4): with a QA driver, the last rounds must be clean.
	const driver = contract.qa;
	const roundsProblem = () =>
		driver ? (closeRoundsProblem(root, runId, driver) ?? batchReverificationProblem(root, runId)) : null;
	const early = roundsProblem();
	if (early !== null) return { ok: false, run_id: runId, state: manifest.state, reason: early };
	const checks = runCloseChecks(root, runId, manifest);
	if (!checks.ok) return checks;
	// Only the list may fail without refusing the close, and it is then null,
	// never empty (spec 0031, R1.13).
	let shortcuts = null;
	let listProblem = null;
	try {
		shortcuts = closeShortcuts(root, manifest, checks.config);
	} catch (error) {
		listProblem = { shortcuts_error: escapeControl(error.message || "unknown error") };
	}
	// The checks can take many minutes: a run cancelled meanwhile is never
	// overwritten, and a build proves only the `HEAD` it was made from.
	manifest = readManifest(root, runId);
	if (!["approved", "running"].includes(manifest.state)) {
		return { ok: false, run_id: runId, state: manifest.state, reason: `run ${manifest.state} during the close` };
	}
	const stale = checks.built === null ? [] : staleBuildEvidence(root, runId, checks.built);
	if (stale.length > 0) {
		return { ok: false, run_id: runId, state: manifest.state, reason: stale.join("; "), findings: stale };
	}
	// The checks take time: a round may have opened, or `HEAD` moved.
	const late = roundsProblem();
	if (late !== null) return { ok: false, run_id: runId, state: manifest.state, reason: late };
	const qa = driver
		? { qa: countedFindings(root, runId) }
		: { qa_note: "No QA round ran: the approved plan has no QA driver." };
	// The run is done with the worktree: the next spec may start there.
	const released = releaseRunLocks(root, runId);
	manifest = transition(manifest, "ready_for_review");
	saveManifest(root, manifest);
	// The list is kept with the run, to be read after this command (R1.12).
	appendRunEvent(root, runId, {
		type: "state_changed",
		to: "ready_for_review",
		head: git(root, ["rev-parse", "HEAD"]),
		...(listProblem ?? { shortcuts: shortcuts.slice(0, MAX_STORED_SHORTCUTS), shortcuts_total: shortcuts.length }),
	});
	return { ok: true, run_id: runId, state: manifest.state, released, shortcuts, ...listProblem, ...qa };
}

export function recoverLockCommand(root, { key }) {
	const result = recoverLock(locksDir(root), key);
	return { ok: result.recovered, key, ...result };
}

// --- Summary (`aria status`) ---------------------------------------------------

const REQUIREMENT_ID = /^R\d+(?:\.\d+)*$/;

// The most recent run by creation instant; ids alone only order by second.
export function latestRunId(root) {
	const dir = runsDir(root);
	const runs = (existsSync(dir) ? readdirSync(dir) : [])
		.filter((id) => RUN_ID_PATTERN.test(id))
		.map((id) => {
			try {
				return { id, at: Date.parse(readManifest(root, id).created_at) || 0 };
			} catch {
				return { id, at: 0 };
			}
		})
		.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
	return runs.at(-1)?.id ?? null;
}

// The latest recorded failure, keeping only fields whose shape is known: the
// defects file is run state, not trusted text.
function lastFailure(root, runId) {
	let defects;
	try {
		defects = readDefects(root, runId);
	} catch {
		return { task: null, category: "unavailable", attempts: null, requirement: null };
	}
	let latest = null;
	for (const entry of Object.values(defects)) {
		const attempts = Array.isArray(entry?.attempts) ? entry.attempts : [];
		const at = Date.parse(attempts.at(-1)?.at ?? "");
		if (!Number.isFinite(at)) continue;
		if (!latest || at > latest.at) latest = { at, entry, attempts: attempts.length };
	}
	if (!latest) return null;
	const { entry } = latest;
	return {
		task: TASK_ID_PATTERN.test(entry.task ?? "") ? entry.task : null,
		category: DEFECT_CATEGORIES.includes(entry.category) ? entry.category : "other",
		attempts: latest.attempts,
		requirement: REQUIREMENT_ID.test(entry.requirement ?? "") ? entry.requirement : null,
	};
}

function nextStep(runId, state, approval, tasks, dispatchable, driver) {
	if (["cancelled", "failed", "blocked"].includes(state)) return `human decision: the run is ${state}`;
	if (state === "ready_for_review") return "ready for review: open the pull request";
	if (!approval.valid) {
		return `aria run plan ${runId}, then ask the owner to approve (only their click approves)`;
	}
	const running = tasks.find((task) => task.state === "running");
	if (running) return `aria run accept ${runId} ${running.id} <handoff.json> (or aria run fail)`;
	if (dispatchable.length > 0) return `aria run start ${runId} ${dispatchable[0]}`;
	if (tasks.every((task) => task.state === "completed")) {
		return driver
			? `all tasks accepted: commit, then run QA rounds (aria run qa start ${runId}) until aria run close ${runId} accepts them`
			: "all tasks accepted: run the final review";
	}
	return "no task can be dispatched: see the blocked tasks";
}

// The agent type that runs a task's owner: the project's own agent
// (`.claude/agents/<owner>.md`) first, then the plugin's, which Claude Code
// names `aria-orchestrator:<owner>`. `lead` is the main session.
export function agentTypeFor(root, owner, pluginRoot = null) {
	if (owner === "lead" || !/^[a-z][a-z0-9_-]*$/.test(String(owner))) return owner;
	if (existsSync(join(root, ".claude", "agents", `${owner}.md`))) return owner;
	if (pluginRoot && existsSync(join(pluginRoot, "agents", `${owner}.md`))) return `aria-orchestrator:${owner}`;
	return owner;
}

// --- Progress of a running task (spec 0025) -------------------------------------

const LOOP_STATE = "loop.json";
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// The one reader of an instant kept in run state: anything that is not a
// string holding an ISO instant no later than `now` counts as absent, so no
// `NaN` reaches a comparison (R1.10, R1.11).
function pastInstant(value, now) {
	if (typeof value !== "string" || !ISO_INSTANT.test(value)) return null;
	const at = Date.parse(value);
	return Number.isFinite(at) && at <= now ? { at, value } : null;
}

// The run's `loop.json`, or null when it is absent or unreadable.
function readLoopState(root, runId) {
	try {
		return JSON.parse(readFileSync(join(runPath(root, runId), LOOP_STATE), "utf8"));
	} catch {
		return null;
	}
}

// How long a running task has gone without progress: since the later of its
// attempt's start and the loop's `progress_at`, and since now when neither is
// usable. A task without territory gives no signal in the worktree, so the
// record counts for it only when the start is unusable (R1.9, R1.11).
function taskProgress(node, state, record, now, stallMinutes) {
	const started = pastInstant(state?.attempt_started_at, now);
	const recorded = pastInstant(record?.progress_at, now);
	const usable = (node.allowed_paths ?? []).length === 0 && started ? [started] : [started, recorded];
	const last = usable.filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? { at: now, value: new Date(now).toISOString() };
	return {
		last_progress_at: last.value,
		// Rounded up, so `minutes` exceeds the threshold exactly when the task is stalled.
		minutes: Math.ceil((now - last.at) / 60_000),
		progress_source: recorded ? "loop" : "attempt_start",
		stalled: now - last.at > stallMinutes * 60_000,
	};
}

// The new `progress` of loop.json: one record per running task, holding a
// digest of its territory in the working tree and the instant it last changed.
// A task that is no longer running loses its record (R1.1 to R1.3, R1.8).
function recordProgress(root, nodes, previous, now) {
	if (nodes.length === 0) return {};
	const entries = hardenedGit(root, ["ls-tree", "-r", "-z", snapshotTree(root)])
		.split("\0")
		.filter(Boolean)
		.map((line) => ({ line, path: line.slice(line.indexOf("\t") + 1) }));
	const progress = {};
	for (const node of nodes) {
		const territory = node.allowed_paths ?? [];
		let digest;
		if (territory.length > 0) {
			const kept = entries.filter((entry) => pathFitsTerritory(entry.path, territory));
			digest = sha256(kept.map((entry) => entry.line).sort().join("\n"));
		}
		const before = previous?.progress?.[node.id];
		const unchanged = before?.digest === digest ? pastInstant(before?.progress_at, now) : null;
		progress[node.id] = { digest, progress_at: unchanged?.value ?? new Date(now).toISOString() };
	}
	return progress;
}

// The approvals of sibling runs that the last `accept` of a task ignored
// (spec 0030, R1.10). A state that cannot be read lists none.
function registryIgnoredOf(root, runId, taskId) {
	try {
		const list = readTaskState(root, runId, taskId)?.registry_ignored;
		return Array.isArray(list) ? { registry_ignored: list } : {};
	} catch {
		return {};
	}
}

export function summaryCommand(root, { runId, pluginRoot = null }) {
	const manifest = readManifest(root, runId);
	const contract = runContract(root, manifest);
	const digest = planDigest(contract);
	const approval = approvalStatus(root, manifest);
	const view = readyCommand(root, { runId });
	const owners = Object.fromEntries(contract.nodes.map((node) => [node.id, node.owner]));
	// Dormant QA tasks are no pending work: they go in a list of their own.
	const dormant = new Set(dormantTasks(root, runId, contract.qa));
	const tasks = view.tasks.filter((entry) => !dormant.has(entry.id)).map((entry) => {
		const reasons = [...entry.blockers, ...entry.conflicts];
		if (entry.defect_blocked) reasons.push("an attempt limit or no progress: human decision");
		return {
			id: entry.id,
			owner: owners[entry.id],
			agent_type: agentTypeFor(root, owners[entry.id], pluginRoot),
			state: entry.state,
			blocked: reasons.length > 0,
			reasons,
			...registryIgnoredOf(root, runId, entry.id),
		};
	});
	// Read only: what the loop recorded, never a snapshot or a write (R4.3).
	if (tasks.some((task) => task.state === "running")) {
		const progress = readLoopState(root, runId)?.progress;
		const { stallMinutes } = loadConfig(root).run;
		const now = Date.now();
		for (const task of tasks) {
			if (task.state !== "running") continue;
			const node = contract.nodes.find((candidate) => candidate.id === task.id);
			const state = readTaskState(root, runId, task.id);
			const { stalled, ...fields } = taskProgress(node, state, progress?.[task.id], now, stallMinutes);
			Object.assign(task, fields, stalled ? { stalled } : {});
		}
	}
	// Dispatch needs a valid approval: without it nothing is dispatchable.
	const dispatchable = approval.valid && ["approved", "running"].includes(manifest.state) ? view.dispatchable : [];
	return {
		ok: true,
		run_id: runId,
		spec: manifest.spec,
		state: manifest.state,
		plan_digest: digest,
		approval: {
			valid: approval.valid,
			recorded: manifest.approval !== null,
			reasons: approval.reasons,
			prefix: digest.slice(0, APPROVAL_PREFIX_LENGTH),
		},
		tasks,
		...(contract.qa ? { dormant: [...dormant] } : {}),
		dispatchable,
		last_failure: lastFailure(root, runId),
		next: nextStep(runId, manifest.state, approval, tasks, dispatchable, contract.qa),
	};
}

// --- The loop (`/loop`) ---------------------------------------------------------
//
// `select` names the one run the loop follows; `observe` is one tick. The
// loop never picks a spec from the backlog, approves, publishes or merges:
// a state that needs the owner stops it, and a state seen on the previous
// tick is `idle`, so nothing is repeated.

const LOOP_TARGET = "loop-target.json";
const STOP_STATES = ["planned", "awaiting_approval", "blocked", "failed", "cancelled"];

export function selectCommand(root, { runId, pr = null }) {
	const manifest = readManifest(root, runId);
	const target = {
		run_id: runId,
		spec: manifest.spec,
		branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
		pr,
		selected_at: new Date().toISOString(),
	};
	writeJsonAtomic(join(ensureDir(join(root, STATE_DIR)), LOOP_TARGET), target);
	return { ok: true, target };
}

export function observeCommand(root, { head = null, checks = "unknown", pluginRoot = null }) {
	const targetPath = join(root, STATE_DIR, LOOP_TARGET);
	if (!existsSync(targetPath)) {
		return {
			ok: true,
			action: "stop",
			reason: "no run selected (aria run select <run-id> [--pr <n>]); the loop never picks work from the backlog",
			stalled: [],
		};
	}
	const target = JSON.parse(readFileSync(targetPath, "utf8"));
	if (!RUN_ID_PATTERN.test(String(target.run_id ?? ""))) throw new Error(`${STATE_DIR}/${LOOP_TARGET} names no valid run`);
	const summary = summaryCommand(root, { runId: target.run_id, pluginRoot });
	const observedHead = head ?? git(root, ["rev-parse", "HEAD"]);
	const contract = runContract(root, readManifest(root, target.run_id));
	const pending = summary.tasks.filter((task) => task.state !== "completed");
	// Spec 0032 (R3.5): with a QA driver and nothing left to dispatch, the next
	// step comes from the stored rounds.
	const driven = Boolean(contract.qa) && summary.approval.valid && ["approved", "running"].includes(summary.state);
	const next = driven && pending.length === 0 ? loopStep(root, target.run_id, contract) : null;
	const key = sha256(
		JSON.stringify({
			state: summary.state,
			approval: summary.approval.valid,
			tasks: summary.tasks.map((task) => [task.id, task.state, task.blocked]),
			head: observedHead,
			checks,
			...(driven ? { qa: [next?.step, next?.reason, currentBatch(root, target.run_id)?.batch ?? 0] } : {}),
		}),
	);
	const previous = readLoopState(root, target.run_id);
	const changed = previous?.last_key !== key;
	const running = summary.tasks.filter((task) => task.state === "running").map((task) => task.id);
	const runningNodes = contract.nodes.filter((node) => running.includes(node.id));
	const now = Date.now();
	const progress = recordProgress(root, runningNodes, previous, now);
	writeJsonAtomic(join(runPath(root, target.run_id), LOOP_STATE), {
		last_key: key,
		observed_at: new Date().toISOString(),
		head: observedHead,
		checks,
		progress,
	});

	// A stall only stops the loop: no task, defect or lock changes here (R1.7).
	const findStalled = () => {
		if (runningNodes.length === 0) return [];
		const { stallMinutes } = loadConfig(root).run;
		return runningNodes.flatMap((node) => {
			const state = readTaskState(root, target.run_id, node.id);
			const found = taskProgress(node, state, progress[node.id], now, stallMinutes);
			if (!found.stalled) return [];
			return [{ task: node.id, owner: node.owner, last_progress_at: found.last_progress_at, minutes: found.minutes }];
		});
	};
	let stalled = [];
	let action = "work";
	let reason = "the state changed and the approved plan has work";
	if (STOP_STATES.includes(summary.state)) {
		action = "stop";
		reason = ["planned", "awaiting_approval"].includes(summary.state)
			? `the run is ${summary.state}: only the owner's approval moves it`
			: `the run is ${summary.state}: a human decision is needed`;
	} else if (!summary.approval.valid) {
		action = "stop";
		reason = `the approval no longer holds (${summary.approval.reasons.join("; ")}): present the plan again`;
	} else if (next !== null) {
		action = next.step === "stop" ? "stop" : changed ? "work" : "idle";
		reason = next.reason;
	} else if (summary.state === "ready_for_review" || pending.length === 0) {
		action = "stop";
		reason = "every task is accepted: ready for review";
	} else if ((stalled = findStalled()).length > 0) {
		action = "stop";
		reason = stalled
			.map(
				({ task, minutes }) =>
					`${task} shows no progress for ${minutes} minutes: the owner decides to keep waiting or to use aria run fail ${target.run_id} ${task} --category stalled --repro "<case>"`,
			)
			.join("; ");
	} else if (!changed) {
		action = "idle";
		reason = "same state as the previous tick: nothing to repeat";
	} else if (summary.dispatchable.length === 0 && running.length === 0) {
		action = "stop";
		reason = "no task can be dispatched: the blocked tasks need a decision";
	}
	return {
		ok: true,
		target,
		state: summary.state,
		changed,
		action,
		reason,
		...(driven ? { step: next?.step ?? "dispatch" } : {}),
		dispatchable: action === "work" ? summary.dispatchable : [],
		running,
		stalled,
		checks,
		next: summary.next,
	};
}
