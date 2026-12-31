// Versioned state of an orchestration run.
//
// `.aria/runs/<run-id>/` is a disposable operational cache: the spec stays
// the source of truth. Nothing here stores a prompt, transcript, connection
// string or secret — only identities, digests and instants.
//
// What is persisted on disk is not trusted: every reader revalidates shape,
// version and relations before use, and an approval only holds while the
// plan digest and the control files stay the ones recorded.

import { createHash, randomBytes } from "node:crypto";
import {
	appendFileSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import {
	EVENT_ID_PATTERN,
	RUN_ID_PATTERN,
	claimEvent,
	compactTimestamp,
	eventConsumer,
	newEventId,
	readRegistry,
	registryPath,
	resolveCommonDir,
} from "./approval-registry.mjs";
import { CONFIG_FILE, STATE_DIR, externalResourcePattern, loadConfig } from "./config.mjs";
import {
	CONTROL_FILES,
	allowsShortcutsProblems,
	buildExecutionGraph,
	controlFileFor,
	globsOverlap,
	resolveSpec,
} from "./execution-graph.mjs";
import { qaTaskIds } from "./qa-plan.mjs";
import { differentialProblems, hardenedGit } from "./run-evidence.mjs";
import { normalizeDifferential, parseTaskBlocks } from "./spec-parsing.mjs";

export const RUN_SCHEMA_VERSION = 1;
export { CONTROL_FILES, EVENT_ID_PATTERN, RUN_ID_PATTERN, controlFileFor, newEventId };
// 12 hex = 48 bits: colliding on purpose stops being trivial.
export const APPROVAL_PREFIX_LENGTH = 12;
// The whole message is the marker; a negation ("I don't approve …") or a
// quote inside a question does not match. A typed marker never approves —
// only the click recorded by the question hook does — but it is recognised
// so it can be logged as a rejection.
export const APPROVAL_MARKER_PATTERN = /^\s*(?:approve|aprovo)\s+([0-9a-f]{12,64})\s*$/i;

export const RUN_STATES = [
	"planned",
	"awaiting_approval",
	"approved",
	"running",
	"blocked",
	"ready_for_review",
	"failed",
	"cancelled",
];

// The states that count as finished: a run in one of them holds nothing and
// blocks nothing.
export const FINISHED_STATES = ["cancelled", "failed", "ready_for_review"];

// Allowed transitions. `approved` is reached only through `recordApproval`,
// which requires the human event; no other function writes that state.
const TRANSITIONS = {
	planned: ["awaiting_approval", "cancelled"],
	awaiting_approval: ["approved", "awaiting_approval", "cancelled"],
	approved: ["running", "awaiting_approval", "blocked", "cancelled"],
	running: ["blocked", "ready_for_review", "failed", "awaiting_approval", "cancelled"],
	blocked: ["running", "awaiting_approval", "cancelled", "failed"],
	ready_for_review: ["running", "cancelled"],
	failed: ["cancelled"],
	cancelled: [],
};

export function stateDir(root) {
	return join(root, STATE_DIR);
}

export function runsDir(root) {
	return join(stateDir(root), "runs");
}

// The registry lives in the common dir, visible from every worktree; `null`
// when the common dir cannot be proven.
export function approvalEventsPath(root) {
	const commonDir = resolveCommonDir(root);
	return commonDir ? registryPath(commonDir) : null;
}

export function newRunId(date = new Date()) {
	return `${compactTimestamp(date)}-${randomBytes(3).toString("hex")}`;
}

export function sha256(text) {
	return createHash("sha256").update(text).digest("hex");
}

export function fileDigest(root, path) {
	const absolute = resolve(root, path);
	if (!existsSync(absolute)) return null;
	return sha256(readFileSync(absolute));
}

// Atomic write: temporary file + rename in the same directory.
export function writeJsonAtomic(path, value) {
	const temporary = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
	renameSync(temporary, path);
}

export function readJsonl(path) {
	if (!existsSync(path)) return { entries: [], invalidLines: 0 };
	const entries = [];
	let invalidLines = 0;
	for (const line of readFileSync(path, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			entries.push(JSON.parse(line));
		} catch {
			invalidLines += 1;
		}
	}
	return { entries, invalidLines };
}

// --- Semantic identity of the plan ------------------------------------------

const ACCEPTANCE_LINE = /^-\s+\*\*(R\d+\.\d+)\*\*\s+(.*)$/;
// Execution-log paragraphs do not change the plan ("Done on …", "Evidence:
// …", and their Portuguese forms). Checkboxes do not either (progress).
const EVIDENCE_PARAGRAPH =
	/^(Done on|Executed on|Evidence:|Feita em|Executada em|Evidência:)/;

function normalizeWhitespace(text) {
	return text.replace(/\s+/g, " ").trim();
}

export function acceptanceCriteria(requirementsSource) {
	const criteria = [];
	let current = null;
	for (const line of requirementsSource.split("\n")) {
		const match = line.match(ACCEPTANCE_LINE);
		if (match) {
			if (current) criteria.push(current);
			current = { id: match[1], text: match[2] };
			continue;
		}
		if (current && /^\s{2,}\S/.test(line)) {
			current.text += ` ${line.trim()}`;
			continue;
		}
		if (current) {
			criteria.push(current);
			current = null;
		}
	}
	if (current) criteria.push(current);
	return criteria.map(({ id, text }) => ({ id, text: normalizeWhitespace(text) }));
}

export function normalizedTaskBody(bodyText) {
	const withoutCheckbox = bodyText.replace(/^-\s+\[[ xX]\]\s+/, "");
	const paragraphs = withoutCheckbox
		.split(/\n\s*\n/)
		.map((paragraph) => normalizeWhitespace(paragraph))
		.filter((paragraph) => paragraph && !EVIDENCE_PARAGRAPH.test(paragraph));
	return paragraphs.join("\n");
}

export const HANDOFF_CONTRACT = 2;

// `carried`: the tasks a new run takes over from a cancelled one (spec 0009).
// The key joins the contract only when the list is not empty, so the digest of
// a run that carries nothing keeps its shape.
export function planContract(root, specArg, { carried = [] } = {}) {
	const config = loadConfig(root);
	const specsDir = join(root, config.specs.dir);
	const resolved = resolveSpec(specsDir, specArg);
	if (!resolved.name) {
		throw new Error(
			`spec "${specArg}" does not resolve to exactly one directory (${resolved.matches.length} found)`,
		);
	}
	const specDir = join(specsDir, resolved.name);
	const tasksSource = readFileSync(join(specDir, "tasks.md"), "utf8");
	const requirementsSource = readFileSync(join(specDir, "requirements.md"), "utf8");
	const graph = buildExecutionGraph(specsDir, resolved.name, config);
	const parsed = parseTaskBlocks(tasksSource).tasks;
	const bodies = new Map(parsed.map((task) => [task.id, task.bodyText]));
	const resources = new Map(
		parsed.map((task) => [
			task.id,
			Array.isArray(task.taskMeta?.exclusive_resources)
				? task.taskMeta.exclusive_resources
				: [],
		]),
	);
	// Only a task that declares the block gets a differential (spec 0022, R1.11):
	// the node and digest of every other task stay as they were.
	const differentials = new Map(
		parsed
			.filter((task) => task.taskMeta && Object.hasOwn(task.taskMeta, "differential"))
			.map((task) => [task.id, normalizeDifferential(task.taskMeta.differential)]),
	);
	const criteria = acceptanceCriteria(requirementsSource);
	const nodes = graph.tasks.map((task) => ({
		...(task.ownerProblems?.length > 0 ? { owner_problems: task.ownerProblems } : {}),
		id: task.id,
		owner: task.owner,
		requirements: task.requirements,
		depends_on: task.depends_on,
		allowed_paths: task.allowed_paths,
		verification: task.verification,
		produces: task.produces,
		exclusive_resources: resources.get(task.id) ?? [],
		...(task.modifies_protected ? { modifies_protected: task.modifies_protected } : {}),
		// Only when declared (spec 0031, R1.4): accept and close read it from the
		// approved plan.
		...(task.allows_shortcuts ? { allows_shortcuts: task.allows_shortcuts } : {}),
		// Only when declared (spec 0021, R1.10): accept and the carry check read
		// both from the approved plan, never from `tasks.md`.
		...(task.expect_red ? { expect_red: task.expect_red } : {}),
		...(task.repeat !== undefined ? { repeat: task.repeat } : {}),
		// Only when declared (spec 0022, R1.11). Its problems stay beside it, as
		// `owner_problems` do, for `graphProblems` to refuse the plan.
		...(differentials.has(task.id)
			? {
					differential: differentials.get(task.id).differential,
					...(differentials.get(task.id).problems.length > 0
						? { differential_problems: differentials.get(task.id).problems }
						: {}),
				}
			: {}),
		body: normalizedTaskBody(bodies.get(task.id) ?? ""),
		unknown_owner: task.unknownOwner,
		node_digest: nodeDigest(task, resources.get(task.id) ?? [], criteria, differentials.get(task.id)?.differential),
	}));
	// The config decides territories and verification: changing it changes
	// the plan that was approved.
	const governance = {
		[CONFIG_FILE]: fileDigest(root, CONFIG_FILE),
	};
	const contract = {
		spec: resolved.name,
		criteria,
		nodes,
		governance,
		// The handoff contract of this plugin version (spec 0022, R5.3): accept
		// asks for `understood` and `plausible_wrong` only under a plan that says
		// 2. It sits in the contract, so the digest covers it; a plan written
		// before it keeps the digest it had.
		handoff_contract: HANDOFF_CONTRACT,
	};
	// Spec 0032: the QA driver joins the contract, and so the digest, only when
	// the plan has a `qa-meta` block; every other plan keeps its digest.
	if (graph.qa) {
		contract.qa = graph.qa.driver;
		if (graph.qa.problems.length > 0) contract.qa_problems = graph.qa.problems;
	}
	if (carried.length > 0) {
		contract.carried = carried
			.map(({ task, source_run, end_tree }) => ({ task, source_run, end_tree }))
			.sort((a, b) => a.task.localeCompare(b.task));
	}
	return contract;
}

// A tree id read from run state reaches git only as a full hexadecimal id.
export const TREE_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// The contract of a run: the plan of its spec plus the tasks it carries.
export function runContract(root, manifest) {
	const carried = manifest.carried;
	if (carried === undefined || (Array.isArray(carried) && carried.length === 0)) {
		return planContract(root, manifest.spec, { carried: [] });
	}
	// The list is hand-writable run state: it must have the shape of what
	// `--carry` writes before any of it is used or printed (R2). A refusal
	// names the entry's position and the reason, never a value (R2.6).
	const base = planContract(root, manifest.spec);
	if (!Array.isArray(carried)) throw new Error("carried entry 0 is malformed: carried is not a list");
	const ids = new Set(base.nodes.map((node) => node.id));
	const seen = new Set();
	carried.forEach((entry, index) => {
		const refuse = (reason) => {
			throw new Error(`carried entry ${index} is malformed: ${reason}`);
		};
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) refuse("not an object");
		if (typeof entry.task !== "string" || !ids.has(entry.task)) refuse("unknown task");
		if (typeof entry.source_run !== "string" || !RUN_ID_PATTERN.test(entry.source_run)) {
			refuse("invalid source run");
		}
		if (typeof entry.end_tree !== "string" || !TREE_ID.test(entry.end_tree)) refuse("invalid tree");
		if (seen.has(entry.task)) refuse("duplicate task");
		seen.add(entry.task);
	});
	return planContract(root, manifest.spec, { carried });
}

// The plan the owner approved for this run, or null (spec 0018 R2.1 to R2.4).
// `approved-plan.json` when it exists, `plan.json` only when it does not; the
// file must hash to the recorded approval. Never reads `tasks.md`, never throws.
export function approvedRunPlan(root, manifest) {
	try {
		if (typeof manifest?.approval?.digest !== "string") return null;
		const dir = runPath(root, manifest.run_id);
		const approvedPath = join(dir, "approved-plan.json");
		const path = existsSync(approvedPath) ? approvedPath : join(dir, "plan.json");
		if (!existsSync(path)) return null;
		const plan = JSON.parse(readFileSync(path, "utf8"));
		if (!plan || typeof plan !== "object" || plan.spec !== manifest.spec || !Array.isArray(plan.nodes)) {
			return null;
		}
		if (planDigest(plan) !== manifest.approval.digest) return null;
		return plan;
	} catch {
		return null;
	}
}

// What a carried task must still be: its task-meta (owner, dependencies,
// territory, verification) and the text of the requirements it cites.
function nodeDigest(task, exclusiveResources, criteria, differential) {
	const cited = [...task.requirements].sort().map((id) => ({
		id,
		text: criteria.find((criterion) => criterion.id === id)?.text ?? null,
	}));
	return sha256(
		canonicalJson({
			owner: task.owner,
			depends_on: task.depends_on,
			allowed_paths: task.allowed_paths,
			verification: task.verification,
			produces: task.produces,
			exclusive_resources: exclusiveResources,
			requirements: cited,
			// Only when declared: a task without it keeps the digest it had.
			...(task.modifies_protected ? { modifies_protected: task.modifies_protected } : {}),
			...(task.allows_shortcuts ? { allows_shortcuts: task.allows_shortcuts } : {}),
			...(task.expect_red ? { expect_red: task.expect_red } : {}),
			...(task.repeat !== undefined ? { repeat: task.repeat } : {}),
			...(differential !== undefined ? { differential } : {}),
		}),
	);
}

// Canonical serialisation: sorted keys, arrays in the given order.
export function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value && typeof value === "object") {
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value ?? null);
}

export function planDigest(contract) {
	return sha256(canonicalJson(contract));
}

// A task whose check runs the whole suite (`npm test`) while an ancestor test
// task's tests stay red until a writer the task does not wait for: a plan
// that can never pass (spec 0009, R1). `nodes` is the contract's or the
// execution graph's task list.
export function deadlockProblems(nodes) {
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const problems = [];
	const ancestorsOf = (node) => {
		const found = new Set();
		const queue = [...node.depends_on];
		while (queue.length > 0) {
			const id = queue.pop();
			if (found.has(id) || !byId.has(id)) continue;
			found.add(id);
			queue.push(...byId.get(id).depends_on);
		}
		return found;
	};
	for (const task of nodes) {
		const wholeSuite = (task.verification ?? []).some((command) => command.trim().startsWith("npm test"));
		if (!wholeSuite) continue;
		const ancestors = ancestorsOf(task);
		for (const ancestorId of [...ancestors].sort()) {
			const ancestor = byId.get(ancestorId);
			if (ancestor.owner !== "test") continue;
			for (const requirement of ancestor.requirements ?? []) {
				for (const writer of nodes) {
					if ((writer.allowed_paths ?? []).length === 0) continue;
					if (writer.id === task.id || writer.id === ancestor.id || ancestors.has(writer.id)) continue;
					if (!(writer.requirements ?? []).includes(requirement)) continue;
					const problem = `${task.id} runs the whole suite, which holds ${ancestor.id}'s tests for ${requirement}, red until ${writer.id}; ${task.id} must depend on ${writer.id}`;
					if (!problems.includes(problem)) problems.push(problem);
				}
			}
		}
	}
	return problems;
}

// An invalid graph refuses the run before any dispatch.
export function graphProblems(contract) {
	const problems = [];
	const ids = new Set(contract.nodes.map((node) => node.id));
	const nodesById = new Map(contract.nodes.map((node) => [node.id, node]));
	for (const node of contract.nodes) {
		if (node.unknown_owner) problems.push(`${node.id}: unknown owner "${node.owner}"`);
		problems.push(...(node.owner_problems ?? []));
		problems.push(...allowsShortcutsProblems(node));
		for (const dependency of node.depends_on) {
			if (!ids.has(dependency)) {
				problems.push(`${node.id}: missing dependency "${dependency}"`);
			}
		}
		// A layer the config does not define stays as `check:<layer>` in the
		// node, and a `repeat` outside 1 to 5 stays as written: neither plan can
		// be approved (spec 0021, R2.2, R3.3).
		for (const command of [...(node.verification ?? []), ...(node.expect_red ?? [])]) {
			if (typeof command === "string" && command.startsWith("check:")) {
				problems.push(`${node.id}: cites "${command}", a layer that checks does not define`);
			}
		}
		if ("repeat" in node && !(Number.isInteger(node.repeat) && node.repeat >= 1 && node.repeat <= 5)) {
			problems.push(`${node.id}: repeat must be an integer from 1 to 5`);
		}
		// Spec 0022 (R1.2 to R1.4, R1.18): the same checks `aria validate graph`
		// makes, so a plan with a bad differential is never created.
		if ("differential" in node) {
			problems.push(...differentialProblems(node, nodesById, node.differential_problems ?? []));
		}
	}
	const visiting = new Set();
	const visited = new Set();
	const byId = new Map(contract.nodes.map((node) => [node.id, node]));
	const visit = (id, path) => {
		if (visited.has(id)) return;
		if (visiting.has(id)) {
			problems.push(`cycle: ${[...path, id].join(" → ")}`);
			return;
		}
		visiting.add(id);
		for (const dependency of byId.get(id)?.depends_on ?? []) {
			if (byId.has(dependency)) visit(dependency, [...path, id]);
		}
		visiting.delete(id);
		visited.add(id);
	};
	for (const node of contract.nodes) visit(node.id, []);
	problems.push(...deadlockProblems(contract.nodes));
	problems.push(...(contract.qa_problems ?? []));
	return problems;
}

// --- Run manifest and events -------------------------------------------------

export function runPath(root, runId) {
	if (!RUN_ID_PATTERN.test(runId)) throw new Error(`invalid run id: "${runId}"`);
	return join(runsDir(root), runId);
}

export const RUN_EVENT_TYPES = [
	"created",
	"plan_presented",
	"pre_review_recorded",
	"approval_recorded",
	"state_changed",
	"task_started",
	"task_completed",
	"task_carried",
	"task_failed",
	"defect_recorded",
	"lock_acquired",
	"lock_released",
	"lock_recovered",
	"resumed",
	// Spec 0032: the rounds, the batches and the verification they repeat.
	"qa_round_started",
	"qa_step_driven",
	"qa_round_recorded",
	"qa_round_abandoned",
	"qa_cleanup_failed",
	"qa_batch_opened",
	"qa_loop_stopped",
	"task_reopened",
	"task_reverified",
];

export function appendRunEvent(root, runId, event) {
	if (!RUN_EVENT_TYPES.includes(event.type))
		throw new Error(`event type not allowed: ${event.type}`);
	appendFileSync(
		join(runPath(root, runId), "events.jsonl"),
		`${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`,
	);
}

export function createRun(root, { spec, worktree, branch, baseCommit, carried = [] }) {
	const contract = planContract(root, spec, { carried });
	const problems = graphProblems(contract);
	if (problems.length > 0) {
		const error = new Error(`invalid graph: ${problems.join("; ")}`);
		error.problems = problems;
		throw error;
	}
	// The common dir is pinned in the run: a `.git` redirected later does not
	// change where the approval is looked up.
	const commonDir = resolveCommonDir(root);
	if (!commonDir) throw new Error("git common dir not proven; run not created");
	const runId = newRunId();
	const dir = runPath(root, runId);
	mkdirSync(dir, { recursive: true });
	const manifest = {
		schema_version: RUN_SCHEMA_VERSION,
		run_id: runId,
		spec: contract.spec,
		worktree,
		branch,
		base_commit: baseCommit,
		common_dir: commonDir,
		plan_digest: planDigest(contract),
		state: "planned",
		approval: null,
		lock_refs: [],
		created_at: new Date().toISOString(),
	};
	if (carried.length > 0) manifest.carried = contract.carried;
	// For display only: the plan digest is what covers it (spec 0022, R5.3).
	manifest.handoff_contract = contract.handoff_contract;
	// The plan as created, so a later run can compare it (spec 0009, step 0).
	writeJsonAtomic(join(dir, "plan.json"), contract);
	writeJsonAtomic(join(dir, "manifest.json"), manifest);
	appendRunEvent(root, runId, { type: "created", plan_digest: manifest.plan_digest });
	return manifest;
}

const MANIFEST_FIELDS = {
	schema_version: "number",
	run_id: "string",
	spec: "string",
	worktree: "string",
	branch: "string",
	base_commit: "string",
	plan_digest: "string",
	state: "string",
	created_at: "string",
};

export function manifestProblems(manifest) {
	const problems = [];
	if (!manifest || typeof manifest !== "object")
		return ["manifest missing or not an object"];
	for (const [field, type] of Object.entries(MANIFEST_FIELDS)) {
		if (typeof manifest[field] !== type)
			problems.push(`field "${field}" missing or not a ${type}`);
	}
	if (manifest.schema_version !== RUN_SCHEMA_VERSION) {
		problems.push(
			`schema_version ${manifest.schema_version} incompatible (expected ${RUN_SCHEMA_VERSION})`,
		);
	}
	if (typeof manifest.run_id === "string" && !RUN_ID_PATTERN.test(manifest.run_id)) {
		problems.push("run_id out of format");
	}
	if (!RUN_STATES.includes(manifest.state))
		problems.push(`unknown state "${manifest.state}"`);
	if (
		typeof manifest.plan_digest === "string" &&
		!/^[0-9a-f]{64}$/.test(manifest.plan_digest)
	) {
		problems.push("plan_digest is not a SHA-256");
	}
	if (manifest.state === "approved" || manifest.state === "running") {
		if (!manifest.approval)
			problems.push(`state "${manifest.state}" without an approval record`);
	}
	if (manifest.approval) {
		for (const field of [
			"event_id",
			"digest",
			"base_commit",
			"tasks_blob",
			"recorded_at",
		]) {
			if (typeof manifest.approval[field] !== "string") {
				problems.push(`approval.${field} missing`);
			}
		}
	}
	return problems;
}

export function readManifest(root, runId) {
	const path = join(runPath(root, runId), "manifest.json");
	if (!existsSync(path)) throw new Error(`run ${runId} has no manifest`);
	let manifest;
	try {
		manifest = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new Error(`run ${runId}: corrupted manifest`);
	}
	const problems = manifestProblems(manifest);
	if (problems.length > 0) {
		const error = new Error(`run ${runId}: invalid manifest — ${problems.join("; ")}`);
		error.problems = problems;
		throw error;
	}
	if (manifest.run_id !== runId)
		throw new Error(`run ${runId}: manifest of another run`);
	return manifest;
}

export function transition(manifest, nextState) {
	if (!(TRANSITIONS[manifest.state] ?? []).includes(nextState)) {
		throw new Error(`transition not allowed: ${manifest.state} → ${nextState}`);
	}
	if (nextState === "approved") {
		throw new Error("`approved` is only reached through record-approval");
	}
	return { ...manifest, state: nextState };
}

export function saveManifest(root, manifest) {
	const problems = manifestProblems(manifest);
	if (problems.length > 0) throw new Error(`invalid manifest: ${problems.join("; ")}`);
	writeJsonAtomic(join(runPath(root, manifest.run_id), "manifest.json"), manifest);
}

// --- Approval -----------------------------------------------------------------

// The Lead presents the plan: records the presented digest and returns the
// prefix the owner's approval must carry.
export function presentPlan(root, runId) {
	let manifest = readManifest(root, runId);
	const contract = runContract(root, manifest);
	const digest = planDigest(contract);
	if (digest !== manifest.plan_digest) {
		manifest = { ...manifest, plan_digest: digest };
	}
	// What the owner is shown is what a later `--carry` compares with.
	writeJsonAtomic(join(runPath(root, runId), "plan.json"), contract);
	if (manifest.state === "planned") manifest = transition(manifest, "awaiting_approval");
	if (manifest.state !== "awaiting_approval") {
		const approvedDigest = manifest.approval?.digest;
		if (approvedDigest !== digest) manifest = transition(manifest, "awaiting_approval");
	}
	saveManifest(root, manifest);
	appendRunEvent(root, runId, { type: "plan_presented", plan_digest: digest });
	return { manifest, digest, prefix: digest.slice(0, APPROVAL_PREFIX_LENGTH) };
}

function lastPresentation(root, runId) {
	const { entries } = readJsonl(join(runPath(root, runId), "events.jsonl"));
	const presented = entries.filter((event) => event.type === "plan_presented");
	return { last: presented.at(-1) ?? null, all: presented };
}

// Human approval events from the shared registry. Only the click recorded by
// the `AskUserQuestion` hook approves; the prompt hook only records
// rejections. Text coming from a tool, a PR or a handoff never gets here.
export function humanApprovalEvents(root) {
	const commonDir = resolveCommonDir(root);
	return commonDir ? readRegistry(commonDir).approvals : [];
}

// Last rejection after `sinceIso`, for the record-approval error message.
export function lastRejectionSince(root, sinceIso) {
	const commonDir = resolveCommonDir(root);
	if (!commonDir) return null;
	const since = Date.parse(sinceIso ?? "");
	const rejections = readRegistry(commonDir).rejections.filter(
		(event) => !Number.isFinite(since) || Date.parse(event.at) > since,
	);
	return rejections.at(-1) ?? null;
}

export function lastPresentedAt(root, runId) {
	return lastPresentation(root, runId).last?.at ?? null;
}

const CLOCK_SKEW_MS = 5 * 60 * 1000;

// `acceptedHookDigests`: digests of the question hook the caller proved
// through git (the blob at the run's base commit, or a file unchanged from
// HEAD). An event written by any other hook does not approve.
export function recordApproval(
	root,
	runId,
	{ eventId, tasksBlob, headCommit, acceptedHookDigests = [] },
) {
	const manifest = readManifest(root, runId);
	if (manifest.state !== "awaiting_approval") {
		throw new Error(
			`run in "${manifest.state}": approval is only recorded in awaiting_approval`,
		);
	}
	const { last, all } = lastPresentation(root, runId);
	if (!last) throw new Error("no plan presented in this run (run `plan` first)");

	const contract = runContract(root, manifest);
	const currentDigest = planDigest(contract);
	if (currentDigest !== last.plan_digest) {
		throw new Error("the plan changed after its last presentation; present it again");
	}
	const prefix = currentDigest.slice(0, APPROVAL_PREFIX_LENGTH);
	const collisions = new Set(
		all
			.map((event) => event.plan_digest)
			.filter((digest) => digest.startsWith(prefix) && digest !== currentDigest),
	);
	if (collisions.size > 0) {
		throw new Error(
			"more than one presented digest shares this prefix; approval refused",
		);
	}

	if (typeof manifest.common_dir !== "string") {
		throw new Error("manifest without common_dir: create a new run; approval refused");
	}
	const commonDir = resolveCommonDir(root);
	if (!commonDir || manifest.common_dir !== commonDir) {
		throw new Error(
			"the git common dir differs from the one pinned at run creation; approval refused",
		);
	}
	const event = humanApprovalEvents(root).find((candidate) => candidate.id === eventId);
	if (!event)
		throw new Error(`human event "${eventId}" not found or without an approval marker`);
	if (!currentDigest.startsWith(event.approves.toLowerCase())) {
		throw new Error("the approved prefix does not match the last presented plan");
	}
	if (event.approves.length < APPROVAL_PREFIX_LENGTH) {
		throw new Error(`approved prefix too short (minimum ${APPROVAL_PREFIX_LENGTH})`);
	}
	if (Date.parse(event.at) <= Date.parse(last.at)) {
		throw new Error("the human event predates the last presentation of the plan");
	}
	if (Date.parse(event.at) > Date.now() + CLOCK_SKEW_MS) {
		throw new Error("the human event is dated in the future");
	}
	if (event.run_id !== runId) {
		throw new Error(`the event approved run ${event.run_id}, not ${runId}`);
	}
	if (!acceptedHookDigests.includes(event.hook_digest)) {
		throw new Error("the event was written by a question hook other than the versioned one");
	}

	const approval = {
		event_id: event.id,
		digest: currentDigest,
		base_commit: headCommit,
		tasks_blob: tasksBlob,
		recorded_at: new Date().toISOString(),
	};
	for (const [key, path] of Object.entries(CONTROL_FILES)) {
		approval[`${key}_digest`] = fileDigest(root, path);
	}
	// Exclusive creation before saving the manifest: a second run with the
	// same event stops here.
	claimEvent(commonDir, event.id, runId);
	const updated = {
		...manifest,
		plan_digest: currentDigest,
		approval,
		state: "approved",
	};
	// R1.1, R1.6: the plan that was hashed, kept apart from `plan.json`. It is
	// written before the manifest says `approved`, so a failed write leaves the
	// run unapproved instead of approved without it (SEC-0014-F4).
	writeJsonAtomic(join(runPath(root, runId), "approved-plan.json"), contract);
	saveManifest(root, updated);
	appendRunEvent(root, runId, {
		type: "approval_recorded",
		event_id: event.id,
		plan_digest: currentDigest,
	});
	return updated;
}

// The approval in the manifest only counts when tied to its origin: an
// existing human event with the right prefix, a plan presented with that
// digest before the event, and `approval_recorded` in the run log, in a
// plausible time order. A hand-edited manifest does not pass here.
export function approvalProvenanceProblems(root, manifest) {
	const approval = manifest.approval;
	if (!approval) return ["no approval recorded"];
	const problems = [];
	// The registry consulted must be the one of the pinned common dir.
	if (typeof manifest.common_dir !== "string") {
		problems.push("manifest without common_dir: create a new run");
		return problems;
	}
	if (resolveCommonDir(root) !== manifest.common_dir) {
		problems.push("git common dir differs from the one pinned at run creation");
		return problems;
	}
	const { entries } = readJsonl(join(runPath(root, manifest.run_id), "events.jsonl"));
	const presented = entries.filter(
		(event) => event.type === "plan_presented" && event.plan_digest === approval.digest,
	);
	if (presented.length === 0) {
		problems.push("approval points to a digest never presented in this run");
	}
	const recorded = entries.some(
		(event) =>
			event.type === "approval_recorded" &&
			event.event_id === approval.event_id &&
			event.plan_digest === approval.digest,
	);
	if (!recorded) problems.push("approval in the manifest without an `approval_recorded` event");
	const human = humanApprovalEvents(root).find((event) => event.id === approval.event_id);
	if (!human) {
		problems.push("approval without a matching human event");
		return problems;
	}
	if (human.run_id !== manifest.run_id) problems.push("the human event approved another run");
	// The event's consumption must exist and name this run.
	if (eventConsumer(manifest.common_dir, human.id) !== manifest.run_id) {
		problems.push("approval event without a consumption recorded for this run");
	}
	if (
		typeof approval.digest !== "string" ||
		human.approves.length < APPROVAL_PREFIX_LENGTH ||
		!approval.digest.startsWith(human.approves.toLowerCase())
	) {
		problems.push("the human event approved another digest prefix");
	}
	const humanAt = Date.parse(human.at);
	const recordedAt = Date.parse(approval.recorded_at);
	const now = Date.now() + CLOCK_SKEW_MS;
	if (!Number.isFinite(humanAt) || !Number.isFinite(recordedAt)) {
		problems.push("invalid approval dates");
	} else {
		if (humanAt > now || recordedAt > now) problems.push("approval dated in the future");
		if (humanAt > recordedAt) problems.push("human event later than its recording");
		if (!presented.some((event) => Date.parse(event.at) < humanAt)) {
			problems.push("human event earlier than the presentation of the approved plan");
		}
	}
	return problems;
}

// The approval holds while the plan and the approval channel stay the ones
// recorded. A planned edit of a control file inside the current task's
// territory is released by the dispatcher, not here.
export function approvalStatus(root, manifest, { plannedControlEdits = [] } = {}) {
	if (!manifest.approval) return { valid: false, reasons: ["no approval recorded"] };
	const reasons = approvalProvenanceProblems(root, manifest);
	const contract = runContract(root, manifest);
	if (planDigest(contract) !== manifest.approval.digest) {
		reasons.push("the current plan differs from the approved one (new owner decision needed)");
	}
	for (const [key, path] of Object.entries(CONTROL_FILES)) {
		if (plannedControlEdits.some((entry) => controlFileFor(entry) === path)) continue;
		if (fileDigest(root, path) !== manifest.approval[`${key}_digest`]) {
			reasons.push(`${path} changed after the approval`);
		}
	}
	return { valid: reasons.length === 0, reasons };
}

// --- Dispatch, concurrency and limits ----------------------------------------

export const MAX_CONCURRENT_TASKS = 3;
export const MAX_AUTOMATIC_ATTEMPTS = 3;
// Refusals of one task, whatever their defect keys (#45). A finding can quote
// text the worker chose, so a worker that varies it gets a new key each
// attempt and the per-defect limit never fires: this one does.
export const MAX_TASK_FAILURES = 5;

// What a task waits for. A QA task (spec 0032, R3.6) is dormant until a batch
// names it, and then waits only for tasks of that batch, a fix task always for
// the batch's test task: the others can be void until the last fix.
function dependenciesInBatch(contract, node, batch) {
	if (!qaTaskIds(contract.qa).includes(node.id)) return { dormant: false, dependsOn: node.depends_on };
	const tasks = batch?.tasks ?? [];
	if (!tasks.includes(node.id)) return { dormant: true, dependsOn: [] };
	const dependsOn = new Set(node.depends_on.filter((id) => tasks.includes(id)));
	if (node.id !== contract.qa.test_task) dependsOn.add(contract.qa.test_task);
	return { dormant: false, dependsOn: [...dependsOn] };
}

// Ready = every dependency `completed` with evidence still valid. `batch` is
// `currentBatch` of the run; without it every QA task is dormant.
export function readiness(contract, taskStates, isEvidenceValid, { batch = null } = {}) {
	const byId = new Map(contract.nodes.map((node) => [node.id, node]));
	return contract.nodes.map((node) => {
		const state = taskStates[node.id];
		const { dormant, dependsOn } = dependenciesInBatch(contract, node, batch);
		const blockers = dormant ? ["dormant until a QA batch opens it"] : [];
		for (const dependency of dependsOn) {
			const dependencyState = taskStates[dependency];
			if (dependencyState?.state !== "completed") {
				blockers.push(`${dependency} not completed`);
			} else if (!isEvidenceValid(byId.get(dependency), dependencyState)) {
				blockers.push(`${dependency} has invalidated evidence`);
			}
		}
		return { id: node.id, owner: node.owner, state: state?.state ?? "pending", blockers };
	});
}

// Up to three concurrent tasks, one per owner, with no territory or
// exclusive resource in common with what is already running.
export function concurrencyConflicts(contract, taskStates, candidateId) {
	const byId = new Map(contract.nodes.map((node) => [node.id, node]));
	const candidate = byId.get(candidateId);
	const running = Object.values(taskStates)
		.filter((state) => state.state === "running" && state.task_id !== candidateId)
		.map((state) => byId.get(state.task_id))
		.filter(Boolean);
	// A failed or unknown task still holds an unaccepted change in the tree:
	// it keeps its owner and territory (its locks are already released).
	const holding = Object.values(taskStates)
		.filter(
			(state) =>
				["running", "failed", "unknown"].includes(state.state) && state.task_id !== candidateId,
		)
		.map((state) => ({ node: byId.get(state.task_id), state: state.state }))
		.filter((entry) => entry.node);
	const conflicts = [];
	if (running.length >= MAX_CONCURRENT_TASKS) {
		conflicts.push(
			`${running.length} tasks already running (maximum ${MAX_CONCURRENT_TASKS})`,
		);
	}
	// A task that may change a protected test runs alone among write tasks
	// (spec 0020, R6.12): the delta of another task must never be credited to
	// its exemption, nor its change to another task's accept.
	// It goes by state, over every task state file of the run, tasks no longer
	// in the plan and read-only tasks included (R6.16): a failed or unknown task
	// holds even after its change is reverted.
	const heldIds = [
		...new Set(
			Object.entries(taskStates)
				.filter(([, state]) => ["running", "failed", "unknown"].includes(state?.state))
				.map(([id, state]) => state.task_id ?? id),
		),
	].filter((id) => id !== candidateId);
	if (candidate.modifies_protected && heldIds.length > 0) {
		conflicts.push(
			`${candidate.id} declares modifies_protected and runs alone; ${heldIds.join(", ")} is running, failed or unknown`,
		);
	}
	for (const id of heldIds) {
		if (byId.get(id)?.modifies_protected) {
			conflicts.push(`${id} declares modifies_protected and runs alone while it is running, failed or unknown`);
		}
	}
	for (const { node: other, state } of holding) {
		const held = state === "running" ? "is running" : `holds an unaccepted change (${state})`;
		if (other.owner === candidate.owner) {
			conflicts.push(
				state === "running"
					? `${other.id} of the same owner "${candidate.owner}" is running`
					: `${other.id} of the same owner "${candidate.owner}" holds an unaccepted change (${state})`,
			);
		}
		const pathClash = candidate.allowed_paths.some((a) =>
			other.allowed_paths.some((b) => globsOverlap(a, b)),
		);
		if (pathClash) conflicts.push(`territory shared with ${other.id}, which ${held}`);
	}
	for (const other of running) {
		const shared = candidate.exclusive_resources.filter((resource) =>
			other.exclusive_resources.includes(resource),
		);
		if (shared.length > 0) {
			conflicts.push(`exclusive resource ${shared.join(", ")} in use by ${other.id}`);
		}
	}
	return conflicts;
}

// --- Defects and attempts ----------------------------------------------------

export const DEFECT_CATEGORIES = [
	"verification_failed",
	"delta_mismatch",
	"out_of_territory",
	"sensitive_change",
	"missing_evidence",
	"protected_test",
	"flaky",
	"vacuous_test",
	"differential",
	"handoff_incomplete",
	"shortcut_added",
	"stalled",
	"other",
];

function normalizeReproduction(text) {
	return String(text)
		.toLowerCase()
		.replace(/[0-9a-f]{12,}/g, "<hash>")
		.replace(/\d{4}-\d{2}-\d{2}t[\d:.]+z/g, "<instant>")
		.replace(/\s+/g, " ")
		.trim();
}

// Stable identity: task + requirement + category + normalised reproduction
// case. Rewording the description does not reset the counter.
export function defectKey({ task, requirement, category, reproduction }) {
	if (!DEFECT_CATEGORIES.includes(category)) {
		throw new Error(`unknown defect category: "${category}"`);
	}
	return sha256(
		[task, requirement ?? "*", category, normalizeReproduction(reproduction)].join("\n"),
	).slice(0, 16);
}

export function defectsPath(root, runId) {
	return join(runPath(root, runId), "defects.json");
}

export function readDefects(root, runId) {
	const path = defectsPath(root, runId);
	if (!existsSync(path)) return {};
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new Error("defects.json corrupted; resuming must revalidate");
	}
}

// The QA batch of a run with the highest number, `{ batch, tasks }`, or null.
// The number is the one of the file name, `qa/batch-<N>.json`.
export function currentBatch(root, runId) {
	const dir = join(runPath(root, runId), "qa");
	if (!existsSync(dir)) return null;
	const numbers = readdirSync(dir).flatMap((name) => {
		const match = name.match(/^batch-([1-9]\d*)\.json$/);
		return match ? [Number(match[1])] : [];
	});
	if (numbers.length === 0) return null;
	const batch = Math.max(...numbers);
	let tasks;
	try {
		tasks = JSON.parse(readFileSync(join(dir, `batch-${batch}.json`), "utf8")).tasks;
	} catch {
		tasks = null;
	}
	if (!Array.isArray(tasks) || !tasks.every((task) => typeof task === "string")) {
		throw new Error(`qa/batch-${batch}.json corrupted; resuming must revalidate`);
	}
	return { batch, tasks };
}

// The attempts that count toward a limit: for a task of the current batch,
// those made since it opened (spec 0032, design 4); for any other, all.
function countedAttempts(entry, batch) {
	if (!batch?.tasks.includes(entry.task)) return entry.attempts;
	return entry.attempts.filter((attempt) => attempt.batch === batch.batch);
}

function noProgress({ category, attempts }) {
	// Completing a handoff changes no file, so an unchanged tree says nothing
	// here; the attempt limits still count it (spec 0029, R2).
	if (category === "handoff_incomplete") return false;
	const lastTwo = attempts.slice(-2);
	return (
		lastTwo.length === 2 &&
		lastTwo[0].change_digest !== null &&
		lastTwo[0].change_digest === lastTwo[1].change_digest
	);
}

function taskFailures(defects, task, batch) {
	return Object.values(defects)
		.filter((entry) => entry.task === task && entry.category !== "protected_test")
		.reduce((sum, entry) => sum + countedAttempts(entry, batch).length, 0);
}

// Records an observed failure and decides the next step: `blocked` on the
// third failure of the same defect, when two attempts in a row repeat the
// defect with the same change digest, or on the task's fifth failure of any
// defect.
export function recordDefect(
	root,
	runId,
	{ task, owner, requirement, category, reproduction, changeDigest },
) {
	const key = defectKey({ task, requirement, category, reproduction });
	const defects = readDefects(root, runId);
	const entry = defects[key] ?? {
		task,
		owner,
		requirement: requirement ?? "*",
		category,
		attempts: [],
	};
	const batch = currentBatch(root, runId);
	const attempt = {
		at: new Date().toISOString(),
		change_digest: changeDigest ?? null,
		...(batch ? { batch: batch.batch } : {}),
	};
	// A protected_test refusal blocks the run at once (R6.19) and never the task:
	// only the latest attempt of a batch is kept, so no count or repeated digest
	// blocks it.
	if (category === "protected_test") {
		entry.attempts = [...entry.attempts.filter((previous) => previous.batch !== attempt.batch), attempt];
	} else entry.attempts.push(attempt);
	defects[key] = entry;
	writeJsonAtomic(defectsPath(root, runId), defects);
	appendRunEvent(root, runId, {
		type: "defect_recorded",
		task,
		defect_key: key,
		category,
	});

	const counted = countedAttempts(entry, batch);
	const count = counted.length;
	let decision = "route_to_owner";
	let reason = `failure ${count}/${MAX_AUTOMATIC_ATTEMPTS} of the defect`;
	if (category === "protected_test") {
		decision = "blocked";
		reason = "a protected test was changed: human decision needed";
	} else if (count >= MAX_AUTOMATIC_ATTEMPTS) {
		decision = "blocked";
		reason = `failure ${MAX_AUTOMATIC_ATTEMPTS} of the same defect: human decision needed`;
	} else if (noProgress({ category: entry.category, attempts: counted })) {
		decision = "blocked";
		reason = "two attempts in a row without a content change: no progress";
	} else if (taskFailures(defects, task, batch) >= MAX_TASK_FAILURES) {
		decision = "blocked";
		reason = `failure ${MAX_TASK_FAILURES} of ${task}, across its defects: human decision needed`;
	}
	return { defect_key: key, attempts: count, decision, reason, owner, category };
}

export function taskIsBlockedByDefects(root, runId, taskId) {
	const defects = readDefects(root, runId);
	const batch = currentBatch(root, runId);
	const own = Object.entries(defects).filter(([, entry]) => entry.task === taskId);
	// Over the task's limit, every one of its defects blocks it.
	if (taskFailures(defects, taskId, batch) >= MAX_TASK_FAILURES) {
		return own.filter(([, entry]) => countedAttempts(entry, batch).length > 0);
	}
	return own.filter(([, entry]) => {
		const attempts = countedAttempts(entry, batch);
		return attempts.length >= MAX_AUTOMATIC_ATTEMPTS || noProgress({ category: entry.category, attempts });
	});
}

// --- Locks shared between worktrees ------------------------------------------

export const LOCK_KEY_PATTERN = /^[a-z]+:[A-Za-z0-9._:-]+$/;

export function lockFileName(key) {
	if (!LOCK_KEY_PATTERN.test(key)) throw new Error(`invalid lock key: "${key}"`);
	return `${sha256(key).slice(0, 24)}.lock`;
}

export function lockPath(locksDir, key) {
	return join(locksDir, lockFileName(key));
}

export function readLock(locksDir, key) {
	const path = lockPath(locksDir, key);
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return { corrupted: true };
	}
}

// Atomic exclusive creation (`wx`). An existing lock is never taken over by
// timeout: only by `recoverLock`, which proves the holder is gone.
export function acquireLock(locksDir, key, owner) {
	mkdirSync(locksDir, { recursive: true });
	const path = lockPath(locksDir, key);
	let descriptor;
	try {
		descriptor = openSync(path, "wx");
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
		const holder = readLock(locksDir, key);
		if (holder?.run_id === owner.run_id)
			return { acquired: true, reentrant: true, holder };
		return { acquired: false, holder };
	}
	const record = {
		key,
		run_id: owner.run_id,
		task_id: owner.task_id ?? null,
		worktree: owner.worktree,
		pid: owner.pid ?? process.pid,
		host: hostname(),
		acquired_at: new Date().toISOString(),
	};
	writeFileSync(descriptor, `${JSON.stringify(record, null, 2)}\n`);
	closeSync(descriptor);
	return { acquired: true, holder: record };
}

export function releaseLock(locksDir, key, runId) {
	const holder = readLock(locksDir, key);
	if (!holder) return { released: false, reason: "no such lock" };
	if (holder.run_id !== runId)
		return { released: false, reason: `lock belongs to ${holder.run_id}` };
	rmSync(lockPath(locksDir, key), { force: true });
	return { released: true };
}

// A lock's holder is the run (and, for a resource, the task), not the CLI
// process, which exits after every command. It is active while the state
// written in its worktree says so; unreadable state with the worktree still
// present does not prove abandonment.
function holderActivity(holder) {
	if (!holder.worktree || !RUN_ID_PATTERN.test(holder.run_id ?? "")) {
		return { active: null, reason: "incomplete lock record" };
	}
	if (!existsSync(holder.worktree))
		return { active: false, reason: "holder worktree removed" };
	const runDir = join(runsDir(holder.worktree), holder.run_id);
	let manifest;
	try {
		manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8"));
	} catch {
		return {
			active: null,
			reason: "holder run state unreadable with the worktree present",
		};
	}
	const finished = FINISHED_STATES.includes(manifest.state);
	if (holder.key.startsWith("worktree:")) {
		return finished
			? { active: false, reason: `holder run in "${manifest.state}"` }
			: { active: true, reason: `holder run in "${manifest.state}"` };
	}
	if (finished) return { active: false, reason: `holder run in "${manifest.state}"` };
	let task;
	try {
		task = JSON.parse(
			readFileSync(join(runDir, "tasks", `${holder.task_id}.json`), "utf8"),
		);
	} catch {
		return { active: null, reason: "holder task state unreadable" };
	}
	return task.state === "running"
		? { active: true, reason: `${holder.task_id} of the holder run is still running` }
		: { active: false, reason: `${holder.task_id} of the holder run in "${task.state}"` };
}

// Explicit recovery: only on the same host and only when the holder's state
// proves it no longer uses the lock. Elapsed time is never enough.
export function recoverLock(locksDir, key) {
	const holder = readLock(locksDir, key);
	if (!holder) return { recovered: false, reason: "no such lock" };
	if (holder.corrupted) return { recovered: false, reason: "corrupted lock: human decision" };
	if (holder.host !== hostname()) {
		return {
			recovered: false,
			reason: `holder on another host (${holder.host}): cannot be proven`,
		};
	}
	const activity = holderActivity(holder);
	if (activity.active !== false) {
		return { recovered: false, reason: `${activity.reason}: lock kept` };
	}
	rmSync(lockPath(locksDir, key), { force: true });
	return { recovered: true, reason: activity.reason, previous: holder };
}

export function resourceKeys(task) {
	return task.exclusive_resources.map((resource) => `resource:${resource}`);
}

// Resources whose exclusivity a local lock cannot prove (another clone, host
// or CI): without external coordination in place, operating on them blocks.
export function externalResources(task, config) {
	const pattern = externalResourcePattern(config);
	return task.exclusive_resources.filter((resource) => pattern.test(resource));
}

// The worktrees of the repository: the top level first, then every other one
// the porcelain listing names whose directory still exists.
export function worktreeRoots(root) {
	const roots = [root];
	let listing = "";
	try {
		listing = hardenedGit(root, ["worktree", "list", "--porcelain"]);
	} catch {
		return roots;
	}
	for (const line of listing.split("\n")) {
		if (!line.startsWith("worktree ")) continue;
		const path = line.slice("worktree ".length);
		if (!existsSync(path)) continue;
		if (!roots.some((known) => realpathSync(known) === realpathSync(path))) roots.push(path);
	}
	return roots;
}

// The unfinished runs of this worktree only (spec 0028 R1.7), read as
// `activeRuns` reads them: a run whose manifest is missing or does not parse
// holds no state and no spec (R1.6). A plain file there is not a run. Returns
// [{ run_id, spec, state }].
export function unfinishedRunsHere(root) {
	let entries;
	try {
		entries = readdirSync(runsDir(root), { withFileTypes: true });
	} catch {
		return [];
	}
	const runs = [];
	for (const id of entries.filter((entry) => !entry.isFile()).map((entry) => entry.name).sort()) {
		let state = null;
		let spec = null;
		try {
			const manifest = JSON.parse(readFileSync(join(runsDir(root), id, "manifest.json"), "utf8"));
			if (typeof manifest?.state === "string") state = manifest.state;
			if (state !== null && typeof manifest.spec === "string") spec = manifest.spec;
		} catch {
			// Unreadable: no state, no spec.
		}
		if (state !== null && FINISHED_STATES.includes(state)) continue;
		runs.push({ run_id: id, spec, state });
	}
	return runs;
}

// Every run directory under `.aria/runs/` of every worktree of the repository
// whose manifest state is not finished. A manifest that is missing, does not
// parse or holds an unknown state counts as active, so a broken run never lets
// a change through (spec 0019 R2.5). Returns [{ run_id, worktree, state }],
// `state` being null when the manifest could not be read.
export function activeRuns(root) {
	const active = [];
	for (const worktree of worktreeRoots(root)) {
		let ids;
		try {
			ids = readdirSync(runsDir(worktree));
		} catch {
			continue;
		}
		for (const id of ids.sort()) {
			let state = null;
			try {
				const manifest = JSON.parse(readFileSync(join(runsDir(worktree), id, "manifest.json"), "utf8"));
				if (typeof manifest?.state === "string") state = manifest.state;
			} catch {
				state = null;
			}
			if (state !== null && FINISHED_STATES.includes(state)) continue;
			active.push({ run_id: id, worktree, state });
		}
	}
	return active;
}
