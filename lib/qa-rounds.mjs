// The rounds of a QA loop (spec 0032): the copy a round runs on, the steps
// `drive` runs in it, the stored reports, the processes a round leaves, and
// what the loop does next. The task states stay with the run controller,
// which calls this module; nothing here imports it.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { loadConfig } from "./config.mjs";
import { pathFitsTerritory } from "./execution-graph.mjs";
import {
	ensureDir,
	evidencePassed,
	hardenedGit,
	materializeSnapshot,
	runVerification,
	snapshotBase,
	trackedBaseline,
	trackedChanges,
} from "./run-evidence.mjs";
import {
	TREE_ID,
	appendRunEvent,
	approvalStatus,
	approvedRunPlan,
	currentBatch,
	readManifest,
	runPath,
	saveManifest,
	sha256,
	writeJsonAtomic,
} from "./run-state.mjs";
import { shellTokens } from "./shell-tokens.mjs";
import { escapeControl } from "./terminal-text.mjs";
import { collectUsage, logFiles, sessionsDir } from "./token-usage.mjs";
import { FINDING_BUCKETS, citationFindings } from "./validate.mjs";

// R1.6: the limits of what a report puts in the run.
const MAX_TEXT = 2000;
const MAX_STEPS = 50;
const MAX_FINDINGS = 100;
// How long `drive start` waits for the first output of the app.
const START_WAIT_MS = 1000;
const STEP_TIMEOUT_MS = 10 * 60 * 1000;
// How long a process group has to end after each signal.
const STOP_WAIT_MS = 3000;
// R3.4.
const REPEATED_ROUNDS = 3;

const clip = (text) => escapeControl(text).slice(0, MAX_TEXT);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const qaDir = (root, runId) => join(runPath(root, runId), "qa");
const openPath = (root, runId) => join(qaDir(root, runId), "open.json");
const roundPath = (root, runId, round) => join(qaDir(root, runId), `round-${round}.json`);
const batchPath = (root, runId, batch) => join(qaDir(root, runId), `batch-${batch}.json`);

export const headTree = (root) => hardenedGit(root, ["rev-parse", "HEAD^{tree}"]).trim();

// R1.12: the run a `qa` command acts on, and the driver the owner approved.
export function requireQaRun(root, runId) {
	const manifest = readManifest(root, runId);
	if (manifest.state === "cancelled") throw new Error(`run ${runId} is cancelled`);
	if (!["approved", "running"].includes(manifest.state)) {
		throw new Error(`run in "${manifest.state}": a QA round needs a run that is approved or running`);
	}
	const approval = approvalStatus(root, manifest);
	if (!approval.valid) throw new Error(`approval not valid: ${approval.reasons.join("; ")}`);
	const driver = approvedRunPlan(root, manifest)?.qa;
	if (!driver) throw new Error("the approved plan has no QA driver (a qa-meta block in tasks.md)");
	return { manifest, driver };
}

// --- The open round -----------------------------------------------------------

// The open round, or null. A file that is there and is not one throws.
export function readOpenRound(root, runId) {
	const path = openPath(root, runId);
	if (!existsSync(path)) return null;
	let open;
	try {
		open = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		open = null;
	}
	const valid =
		isObject(open) &&
		Number.isInteger(open.round) &&
		open.round > 0 &&
		typeof open.tree === "string" &&
		TREE_ID.test(open.tree) &&
		typeof open.copy === "string" &&
		isObject(open.steps) &&
		Array.isArray(open.processes) &&
		open.processes.every(isObject);
	if (!valid) throw new Error("qa/open.json cannot be read: repair it from a terminal outside the session, or cancel the run");
	return open;
}

// Used by `run cancel` alone. An open.json that cannot be read is renamed, so
// that the guard, which reads every run of the worktree, is not refused by a
// run that never moves again. Returns the new name, or null when the file reads.
export function setAsideUnreadableRound(root, runId) {
	const path = openPath(root, runId);
	try {
		readOpenRound(root, runId);
		return null;
	} catch {
		const aside = `${path}.unreadable-${Date.now()}`;
		renameSync(path, aside);
		return basename(aside);
	}
}

// --- Stored rounds and batches ------------------------------------------------

// Written once and never edited: the manifest keeps each file's digest.
function storeNumbered(root, runId, key, number, path, data) {
	ensureDir(qaDir(root, runId));
	const text = `${JSON.stringify(data, null, 2)}\n`;
	writeFileSync(path, text, { flag: "wx" });
	const manifest = readManifest(root, runId);
	saveManifest(root, { ...manifest, [key]: { ...manifest[key], [number]: sha256(text) } });
}

function readNumbered(path, digest, label) {
	let text = null;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		// Reported below.
	}
	if (text === null || sha256(text) !== digest) {
		throw new Error(`${label} was edited or is missing: its digest differs from the one in the manifest`);
	}
	return JSON.parse(text);
}

// Every stored round of the run, in order, abandoned ones included.
export function readRounds(root, runId) {
	const manifest = readManifest(root, runId);
	const listed = manifest.qa_rounds ?? {};
	const dir = qaDir(root, runId);
	for (const name of existsSync(dir) ? readdirSync(dir) : []) {
		const match = name.match(/^round-(\d+)\.json$/);
		if (match && !Object.hasOwn(listed, match[1])) throw new Error(`round ${match[1]} is not in the manifest`);
	}
	return Object.keys(listed)
		.map(Number)
		.sort((a, b) => a - b)
		.map((round) => readNumbered(roundPath(root, runId, round), listed[round], `round ${round}`));
}

// The latest batch as `qa route` wrote it, or null.
export function readBatch(root, runId) {
	const current = currentBatch(root, runId);
	if (!current) return null;
	const digest = readManifest(root, runId).qa_batches?.[current.batch];
	return readNumbered(batchPath(root, runId, current.batch), digest, `batch ${current.batch}`);
}

export function storeBatch(root, runId, data) {
	storeNumbered(root, runId, "qa_batches", data.batch, batchPath(root, runId, data.batch), data);
}

function storeRound(root, runId, data) {
	storeNumbered(root, runId, "qa_rounds", data.round, roundPath(root, runId, data.round), data);
}

// --- Processes and the copy (R1.8) --------------------------------------------

function ps(args) {
	return execFileSync("ps", args, {
		encoding: "utf8",
		env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
		stdio: ["ignore", "pipe", "ignore"],
		timeout: 10_000,
	});
}

// The group, state and start time of a process, or null when there is none.
function processInfo(pid) {
	try {
		const match = ps(["-o", "pgid=,stat=,lstart=", "-p", String(pid)]).match(/^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/m);
		return match ? { pgid: Number(match[1]), ended: match[2].startsWith("Z"), started: match[3] } : null;
	} catch {
		return null;
	}
}

// Whether a group still holds a process. What cannot be told counts as yes.
function groupAlive(pgid) {
	try {
		process.kill(-pgid, 0);
	} catch (error) {
		if (error.code === "ESRCH") return false;
	}
	try {
		return ps(["-A", "-o", "pgid=,stat="])
			.split("\n")
			.map((line) => line.trim().split(/\s+/))
			.some(([group, state]) => Number(group) === pgid && !state.startsWith("Z"));
	} catch {
		return true;
	}
}

// The leader of a group is the process `drive` started, and still the same one.
function isStartedProcess({ pgid, start_time: started }) {
	if (!Number.isInteger(pgid) || pgid <= 1) return false;
	const info = processInfo(pgid);
	return info !== null && !info.ended && info.pgid === pgid && info.started === started;
}

function waitForGroup(pgid) {
	const end = Date.now() + STOP_WAIT_MS;
	while (groupAlive(pgid)) {
		if (Date.now() >= end) return false;
		sleep(50);
	}
	return true;
}

// Why a group could not be stopped, or null. A group that is not verified is
// never signalled.
function stopGroup(entry) {
	const { pgid } = entry;
	if (!Number.isInteger(pgid) || pgid <= 1) {
		return `process group "${escapeControl(String(pgid)).slice(0, 40)}" is not one drive can have started: not signalled`;
	}
	if (!groupAlive(pgid)) return null;
	if (!isStartedProcess(entry)) {
		return `process group ${pgid} is still running and its leader is not the process drive started: not signalled`;
	}
	for (const signal of ["SIGTERM", "SIGKILL"]) {
		try {
			process.kill(-pgid, signal);
		} catch {
			// Judged by the wait below.
		}
		if (waitForGroup(pgid)) return null;
	}
	return `process group ${pgid} could not be stopped`;
}

// The copy of a round is a real directory directly under `.aria/snapshots`
// (SEC-0032-P14).
function isRoundCopy(root, copy) {
	try {
		if (typeof copy !== "string" || !isAbsolute(copy) || !basename(copy).startsWith("snapshot-")) return false;
		const stat = lstatSync(copy);
		if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
		const base = realpathSync(snapshotBase(root));
		return realpathSync(dirname(copy)) === base && realpathSync(copy) === join(base, basename(copy));
	} catch {
		return false;
	}
}

function removeCopy(root, copy) {
	try {
		lstatSync(copy);
	} catch (error) {
		if (error.code === "ENOENT") return null;
	}
	const shown = escapeControl(String(copy)).slice(0, 300);
	if (!isRoundCopy(root, copy)) return `the copy ${shown} is not a directory directly under .aria/snapshots: not removed`;
	try {
		rmSync(copy, { recursive: true, force: true });
		return null;
	} catch (error) {
		return `the copy ${shown} could not be removed: ${error.code ?? "error"}`;
	}
}

// Stops what the open round started, removes its copy and closes it. Returns
// what could not be done.
function endRound(root, runId, open) {
	const problems = [...open.processes.map(stopGroup), removeCopy(root, open.copy)].filter(Boolean);
	rmSync(openPath(root, runId), { force: true });
	if (problems.length > 0) appendRunEvent(root, runId, { type: "qa_cleanup_failed", round: open.round, problems });
	return problems;
}

// The open round, if any, stored as `abandoned`. Returns the cleanup problems,
// or null when no round was open.
export function abandonRound(root, runId) {
	const open = readOpenRound(root, runId);
	if (!open) return null;
	if (!existsSync(roundPath(root, runId, open.round))) {
		storeRound(root, runId, { round: open.round, tree: open.tree, abandoned: true, recorded_at: new Date().toISOString() });
		appendRunEvent(root, runId, { type: "qa_round_abandoned", round: open.round });
	}
	return endRound(root, runId, open);
}

// --- Limits (R3.3) ------------------------------------------------------------

// The tokens of the run's branch in the session logs, or null when they cannot
// be counted.
function branchTokens(root, branch) {
	try {
		const usage = collectUsage(logFiles(sessionsDir(root)), { branch });
		return usage.totals.messages > 0 ? usage.totals.total : null;
	} catch {
		return null;
	}
}

// The tokens spent since the first round opened, or null.
function loopTokens(root, runId) {
	const manifest = readManifest(root, runId);
	const now = branchTokens(root, manifest.branch);
	const baseline = manifest.qa_tokens_baseline ?? 0;
	return now === null || !Number.isInteger(baseline) || now < baseline ? null : now - baseline;
}

// Why a limit of the config stops the loop, or null. `strict`: a set token
// limit that cannot be counted stops it too.
function limitReason(root, runId, used, { strict = true } = {}) {
	const { maxRounds, tokenLimit } = loadConfig(root).qa;
	if (used >= maxRounds) return `qa.maxRounds is reached: ${used} of ${maxRounds} rounds`;
	if (tokenLimit === undefined) return null;
	const tokens = loopTokens(root, runId);
	if (tokens === null) return strict ? "qa.tokenLimit is set and the tokens cannot be counted (no token limit can be checked)" : null;
	return tokens >= tokenLimit ? `the token limit is reached: ${tokens} tokens of qa.tokenLimit ${tokenLimit}` : null;
}

// --- start --------------------------------------------------------------------

// A copy of `tree`, built when the config says so, or a throw with no copy left.
function roundCopy(root, runId, tree) {
	const snapshot = materializeSnapshot(root, tree);
	const build = loadConfig(root).run.closeBuild;
	try {
		if (build !== undefined) {
			const baseline = trackedBaseline(root, tree, snapshot.dir);
			const evidence = runVerification(root, { tree, command: build, runId, snapshot });
			if (!evidencePassed(evidence)) {
				const why = evidence.error ?? (evidence.signal ? `signal ${evidence.signal}` : `exit ${evidence.exit_code}`);
				throw new Error(`run.closeBuild failed: ${build} (${why}); no round was opened`);
			}
			if (trackedChanges(snapshot.dir, baseline).length > 0) {
				throw new Error(`run.closeBuild changed a file that git tracks: ${build}; no round was opened`);
			}
		}
		return snapshot.dir;
	} catch (error) {
		rmSync(snapshot.dir, { recursive: true, force: true });
		throw error;
	}
}

// Opens the next round on the committed tree. The controller has checked that
// every task is accepted and committed.
export function startRound(root, runId) {
	const previous = readOpenRound(root, runId);
	const rounds = readRounds(root, runId);
	const used = rounds.length + (previous ? 1 : 0);
	// Before the first round nothing has been spent, so a token limit that
	// cannot be counted only stops the ones after it (R3.3).
	const limit = limitReason(root, runId, used, { strict: used > 0 });
	if (limit) throw new Error(`${limit}; no round was opened: the owner decides`);
	const cleanup = abandonRound(root, runId) ?? [];
	const tree = headTree(root);
	const manifest = readManifest(root, runId);
	if (manifest.qa_tokens_baseline === undefined) {
		saveManifest(root, { ...manifest, qa_tokens_baseline: branchTokens(root, manifest.branch) ?? 0 });
	}
	const round = 1 + Math.max(0, ...Object.keys(readManifest(root, runId).qa_rounds ?? {}).map(Number));
	const copy = roundCopy(root, runId, tree);
	ensureDir(qaDir(root, runId));
	writeJsonAtomic(openPath(root, runId), {
		round,
		tree,
		copy,
		started_at: new Date().toISOString(),
		steps: {},
		processes: [],
	});
	appendRunEvent(root, runId, { type: "qa_round_started", round, tree });
	const { tokenLimit } = loadConfig(root).qa;
	const limits =
		tokenLimit === undefined
			? {}
			: { token_limit: { limit: tokenLimit, counted: loopTokens(root, runId) !== null } };
	return { ok: true, run_id: runId, round, tree, copy, cleanup, ...limits };
}

// --- drive --------------------------------------------------------------------

function outputTail(path) {
	try {
		const text = readFileSync(path, "utf8").slice(-4000);
		return text.split("\n").slice(-40).map(escapeControl).join("\n");
	} catch {
		return "";
	}
}

// Runs the approved command of one step in the round's copy, without a shell
// and in its own process group (R1.2).
export function driveCommand(root, { runId, step }) {
	const { driver } = requireQaRun(root, runId);
	const open = readOpenRound(root, runId);
	if (!open) throw new Error(`no round is open: aria run qa start ${runId}`);
	if (!Object.hasOwn(driver.steps, step)) {
		throw new Error(`the approved plan has no step "${escapeControl(step).slice(0, 40)}"; it has: ${Object.keys(driver.steps).join(", ")}`);
	}
	if (!isRoundCopy(root, open.copy)) throw new Error("the round's copy is not a directory directly under .aria/snapshots");
	const command = driver.steps[step];
	const [program, ...args] = shellTokens(command);
	const log = join(qaDir(root, runId), `${step}-${open.round}.log`);
	const options = {
		cwd: open.copy,
		// git inside the copy does not climb up to the real repository.
		env: { ...process.env, GIT_CEILING_DIRECTORIES: snapshotBase(root) },
		detached: true,
	};
	const driven = { ok: true, run_id: runId, round: open.round, step, command };
	const note = (entry, processes = []) => {
		// Read again: a step can take minutes, and the round may have ended.
		const now = readOpenRound(root, runId);
		if (now?.round !== open.round) throw new Error(`round ${open.round} ended while the step ran`);
		writeJsonAtomic(openPath(root, runId), {
			...now,
			steps: { ...now.steps, [step]: { at: new Date().toISOString(), ...entry } },
			processes: [...now.processes, ...processes],
		});
		appendRunEvent(root, runId, { type: "qa_step_driven", round: open.round, step });
	};

	if (step === "start") {
		if (open.steps.start && isStartedProcess(open.steps.start)) throw new Error("the start step of this round is still running");
		const output = openSync(log, "w");
		let child;
		try {
			child = spawn(program, args, { ...options, stdio: ["ignore", output, output] });
		} finally {
			closeSync(output);
		}
		child.on("error", () => {});
		if (!Number.isInteger(child.pid) || child.pid <= 1) throw new Error(`the start step could not be started: ${command}`);
		const started = processInfo(child.pid)?.started ?? null;
		if (started === null && groupAlive(child.pid)) {
			// Its own child, just started: without a start time it could never be
			// verified later.
			process.kill(-child.pid, "SIGKILL");
			throw new Error("the start time of the process cannot be read: the step was stopped");
		}
		child.unref();
		const entry = { pgid: child.pid, start_time: started };
		try {
			note(entry, [entry]);
		} catch (error) {
			stopGroup(entry);
			throw error;
		}
		sleep(START_WAIT_MS);
		return { ...driven, output: outputTail(log) };
	}

	const output = openSync(log, "w");
	let result;
	try {
		result = spawnSync(program, args, { ...options, stdio: ["ignore", output, output], timeout: STEP_TIMEOUT_MS });
	} finally {
		closeSync(output);
	}
	// What the step left behind ends with it: the group was made just now, and
	// an id is not used again while its group has a process.
	if (result.pid > 1 && groupAlive(result.pid)) {
		try {
			process.kill(-result.pid, "SIGKILL");
		} catch {
			// It ended meanwhile.
		}
	}
	const exitCode = typeof result.status === "number" ? result.status : null;
	note({ exit_code: exitCode });
	return {
		...driven,
		ok: exitCode === 0,
		exit_code: exitCode,
		...(result.error ? { error: result.error.code ?? "spawn_error" } : {}),
		output: outputTail(log),
	};
}

// --- record -------------------------------------------------------------------

export const findingId = ({ id, criterion, expected }) => sha256(JSON.stringify([id, criterion, expected])).slice(0, 12);

// The findings of a round as they count: an `INTENDED` that nothing committed
// backs is a `BUG` (spec 0031, R3.2).
export function judgedFindings(root, runId, round) {
	const read = { tree: round.tree, specsDir: loadConfig(root).specs.dir, spec: readManifest(root, runId).spec };
	return (round.findings ?? []).map((finding) =>
		finding.bucket === "INTENDED" && citationFindings(root, { findings: [finding] }, read).length > 0
			? { ...finding, bucket: "BUG" }
			: finding,
	);
}

export const openFindings = (root, runId, round) =>
	judgedFindings(root, runId, round).filter((finding) => ["BUG", "SPEC"].includes(finding.bucket));

// The report as it is stored, or a throw naming what is wrong. A value of the
// report is never quoted back.
function readReport(file, driver) {
	let report;
	try {
		report = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`cannot read the report "${file}": ${error.code ?? "not valid JSON"}`);
	}
	const refuse = (reason) => {
		throw new Error(`the report is refused and nothing is stored: ${reason}`);
	};
	if (!isObject(report) || !Array.isArray(report.scenarios) || !Array.isArray(report.findings)) {
		refuse("it must be an object with the lists scenarios and findings");
	}
	const plan = new Map(driver.scenarios.map((scenario) => [scenario.id, scenario]));
	const results = new Map();
	report.scenarios.forEach((entry, index) => {
		if (!isObject(entry) || !plan.has(entry.id)) refuse(`scenarios[${index}] is not a scenario of the plan`);
		if (results.has(entry.id)) refuse(`the scenario ${entry.id} is written twice`);
		if (!["passed", "failed"].includes(entry.result)) refuse(`scenarios[${index}] "result" is not passed or failed`);
		results.set(entry.id, entry.result);
	});
	const missing = [...plan.keys()].filter((id) => !results.has(id));
	if (missing.length > 0) refuse(`the scenarios ${missing.join(", ")} of the plan are missing`);
	if (report.findings.length > MAX_FINDINGS) refuse(`more than ${MAX_FINDINGS} findings`);
	const findings = report.findings.map((finding, index) => {
		const at = `findings[${index}]`;
		if (!isObject(finding) || !plan.has(finding.scenario)) refuse(`${at} "scenario" is not a scenario of the plan`);
		const scenario = plan.get(finding.scenario);
		if (finding.criterion !== scenario.criterion) refuse(`${at} "criterion" is not the one of ${scenario.id} in the plan`);
		for (const field of ["expected", "observed"]) if (!isText(finding[field])) refuse(`${at} has no "${field}"`);
		const { steps, bucket, failing_path: failingPath, citation } = finding;
		if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS || !steps.every(isText)) {
			refuse(`${at} "steps" is not a list of 1 to ${MAX_STEPS} texts`);
		}
		if (!FINDING_BUCKETS.includes(bucket)) refuse(`${at} "bucket" is not one of ${FINDING_BUCKETS.join(", ")}`);
		if (bucket === "BUG" && !isText(failingPath)) refuse(`${at} is a BUG with no "failing_path"`);
		return {
			id: findingId(scenario),
			scenario: scenario.id,
			criterion: scenario.criterion,
			expected: clip(finding.expected),
			observed: clip(finding.observed),
			steps: steps.map(clip),
			bucket,
			...(isText(failingPath) ? { failing_path: clip(failingPath) } : {}),
			...(isText(citation) ? { citation: clip(citation) } : {}),
		};
	});
	const unexplained = [...results].filter(([id, result]) => result === "failed" && !findings.some((item) => item.scenario === id));
	if (unexplained.length > 0) refuse(`the scenario ${unexplained[0][0]} failed and has no finding`);
	return { scenarios: driver.scenarios.map(({ id }) => ({ id, result: results.get(id) })), findings };
}

export function recordRoundCommand(root, { runId, file }) {
	const { driver } = requireQaRun(root, runId);
	const open = readOpenRound(root, runId);
	if (!open) throw new Error(`no round is open: aria run qa start ${runId}`);
	if (headTree(root) !== open.tree) {
		throw new Error(`HEAD moved since round ${open.round} started: its tree is no longer the one of the copy; start a new round`);
	}
	if (Object.hasOwn(driver.steps, "start")) {
		if (!open.steps.start) throw new Error(`the start step was not driven in round ${open.round}: aria run qa drive ${runId} start`);
		if (!isStartedProcess(open.steps.start)) {
			throw new Error(`the process of the start step of round ${open.round} has ended: nothing shows the app ran`);
		}
	}
	const report = readReport(file, driver);
	const before = readRounds(root, runId).filter((round) => !round.abandoned).at(-1);
	const data = { round: open.round, tree: open.tree, recorded_at: new Date().toISOString(), tokens: loopTokens(root, runId), ...report };
	storeRound(root, runId, data);
	appendRunEvent(root, runId, { type: "qa_round_recorded", round: open.round, findings: report.findings.length });
	const cleanup = endRound(root, runId, open);
	const now = [...new Set(report.findings.map((finding) => finding.id))];
	const then = new Set((before?.findings ?? []).map((finding) => finding.id));
	return {
		ok: true,
		run_id: runId,
		round: data.round,
		tree: data.tree,
		tokens: data.tokens,
		clean: openFindings(root, runId, data).length === 0,
		findings: report.findings.map(({ id, scenario, bucket }) => ({ id, scenario, bucket })),
		new: now.filter((id) => !then.has(id)),
		repeated: now.filter((id) => then.has(id)),
		resolved: [...then].filter((id) => !now.includes(id)),
		cleanup,
	};
}

// --- The loop (R3) ------------------------------------------------------------

// A relative path with no empty, `.` or `..` component.
const isPlainPath = (path) =>
	typeof path === "string" && !isAbsolute(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

// What `qa route` does with the last round: `{ stop, open }`, the reason the
// loop stops and the ids still open, or `{ round, tasks, findings }`, the batch
// to open.
export function routeVerdict(root, runId, contract) {
	const rounds = readRounds(root, runId);
	const last = rounds.at(-1);
	const stop = (reason, open = []) => ({ stop: reason, open });
	if (!last) return stop("no round is recorded");
	if (last.abandoned) return stop(`round ${last.round} was abandoned: run a new one`);
	if (last.tree !== headTree(root)) return stop(`round ${last.round} was made on another tree: run a new one`);
	const batch = readBatch(root, runId);
	if (batch?.round === last.round) return stop(`round ${last.round} is already routed, as batch ${batch.batch}`);
	const findings = openFindings(root, runId, last);
	const ids = [...new Set(findings.map((finding) => finding.id))];
	if (findings.length === 0) return stop("nothing to route: the last round has no BUG and no SPEC");
	if (findings.some((finding) => finding.bucket === "SPEC")) return stop("a SPEC finding: the owner decides", ids);

	const driver = contract.qa;
	const fixTasks = driver.fix_tasks.map((id) => contract.nodes.find((node) => node.id === id));
	const routed = [];
	for (const finding of findings) {
		const path = finding.failing_path;
		const task = isPlainPath(path) ? fixTasks.find((node) => pathFitsTerritory(path, node.allowed_paths)) : undefined;
		if (!task) {
			return stop(`the failing path of ${finding.id} is in no QA fix task's allowed_paths: the owner decides`, ids);
		}
		routed.push({ finding, task: task.id });
	}
	const limit = limitReason(root, runId, rounds.length);
	if (limit) return stop(`${limit}: the owner decides`, ids);
	const recorded = rounds.filter((round) => !round.abandoned).slice(-REPEATED_ROUNDS);
	const repeated = ids.filter(
		(id) => recorded.length === REPEATED_ROUNDS && recorded.every((round) => openFindings(root, runId, round).some((item) => item.id === id)),
	);
	if (repeated.length > 0) {
		return stop(`${repeated.join(", ")} is open in ${REPEATED_ROUNDS} rounds in a row: the owner decides`, ids);
	}
	return {
		round: last.round,
		tasks: [driver.test_task, ...driver.fix_tasks.filter((id) => routed.some((entry) => entry.task === id))],
		// R1.6: the instruction is the plan's text; what the agent saw is quoted
		// data beside it.
		findings: routed.map(({ finding, task }) => ({
			id: finding.id,
			scenario: finding.scenario,
			criterion: finding.criterion,
			expected: driver.scenarios.find((scenario) => scenario.id === finding.scenario).expected,
			task,
			failing_path: finding.failing_path,
			reported: { expected: finding.expected, observed: finding.observed, steps: finding.steps },
		})),
	};
}

// Why the rounds do not yet let the run close (R4), or null.
export function closeRoundsProblem(root, runId, driver) {
	try {
		const open = readOpenRound(root, runId);
		if (open) return `QA round ${open.round} is open: record it, or cancel the run`;
		const { cleanRounds } = loadConfig(root).qa;
		const rounds = readRounds(root, runId);
		const last = rounds.slice(-cleanRounds);
		const need = `the last ${cleanRounds} QA round(s) must be clean and made on the committed HEAD`;
		if (last.length < cleanRounds) return `${need}: ${last.length} recorded`;
		const tree = headTree(root);
		for (const round of last) {
			if (round.abandoned) return `${need}: round ${round.round} was abandoned`;
			if (round.tree !== tree) return `${need}: round ${round.round} was made on another tree`;
			const covered = new Set(round.scenarios.map((scenario) => scenario.id));
			if (!driver.scenarios.every((scenario) => covered.has(scenario.id))) {
				return `${need}: round ${round.round} does not cover every scenario`;
			}
			if (openFindings(root, runId, round).length > 0) return `${need}: round ${round.round} has a BUG or a SPEC`;
		}
		return null;
	} catch (error) {
		return `the QA rounds cannot be read: ${error.message}`;
	}
}

// R4.5: what the rounds that counted leave for the owner to read.
export function countedFindings(root, runId) {
	const rounds = readRounds(root, runId).slice(-loadConfig(root).qa.cleanRounds);
	return {
		rounds: rounds.map((round) => round.round),
		listed: rounds.flatMap((round) =>
			judgedFindings(root, runId, round)
				.filter((finding) => ["INTENDED", "UPSTREAM"].includes(finding.bucket))
				.map(({ id, bucket, scenario, observed, citation }) => ({
					round: round.round,
					id,
					bucket,
					scenario,
					observed,
					...(citation ? { citation } : {}),
				})),
		),
		note: "A QA round is the agent's judgement and not a check.",
	};
}

// The next step of the loop when no task is left to dispatch: `round`,
// `route`, `close`, or `stop` for the owner (R3.5: from the stored files only).
export function loopStep(root, runId, contract) {
	const open = readOpenRound(root, runId);
	if (open) return { step: "round", reason: `round ${open.round} is open: drive it and record it` };
	const rounds = readRounds(root, runId);
	const last = rounds.at(-1);
	const tree = headTree(root);
	if (last && !last.abandoned && last.tree === tree && readBatch(root, runId)?.round !== last.round) {
		if (openFindings(root, runId, last).length > 0) {
			const verdict = routeVerdict(root, runId, contract);
			return verdict.stop
				? { step: "stop", reason: verdict.stop }
				: { step: "route", reason: `round ${last.round} has findings inside the approved plan: aria run qa route ${runId}` };
		}
		if (closeRoundsProblem(root, runId, contract.qa) === null) {
			return { step: "close", reason: `the rounds are clean: aria run close ${runId}` };
		}
	}
	const limit = rounds.length > 0 ? limitReason(root, runId, rounds.length) : null;
	if (limit) return { step: "stop", reason: `${limit}: the owner decides` };
	return { step: "round", reason: `commit what was accepted, then: aria run qa start ${runId}` };
}
