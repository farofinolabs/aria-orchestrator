// Real delta, sensitive set and evidence bound to a snapshot.
//
// Principles:
// - the delta comes from git with fixed flags (`core.fsmonitor`,
//   `core.hooksPath`, `core.excludesFile` neutralised) and ignores
//   `.git/info/exclude`, so local config cannot hide a changed file;
// - the handoff is a claim; the delta is an observation. `changed_files` must
//   be exactly the delta, and the delta must fit `allowed_paths`;
// - the ignored sensitive set (run state, local settings, git config and
//   hooks, env files, node_modules) is compared by digest; a secret enters
//   only as presence + digest, never as content;
// - verification runs in a disposable copy built from a synthetic index (the
//   exact tree verified), without a shell, only with commands from the plan;
//   the evidence records the tree and the digest of the command's resolved
//   chain.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, normalize, relative } from "node:path";
import {
	EVENT_ID_PATTERN,
	REGISTRY_DIR,
	RUN_ID_PATTERN,
	isApprovalLine,
	isRejectionLine,
	readRegistry,
	registryPath,
} from "./approval-registry.mjs";
import { STATE_DIR, loadConfig } from "./config.mjs";
import {
	VERIFICATION_EXECUTABLES,
	foldCase,
	globsOverlap,
	parseVerificationCommand,
	pathFitsTerritory,
} from "./execution-graph.mjs";
import { defaultBase } from "./push-gate.mjs";
import { TREE_ID, sha256 } from "./run-state.mjs";
import { DIFFERENTIAL_CASE_PATTERN } from "./spec-parsing.mjs";

export const HARDENED_GIT_FLAGS = [
	"-c",
	"core.fsmonitor=false",
	"-c",
	"core.hooksPath=/dev/null",
	"-c",
	"core.excludesFile=",
	"-c",
	"diff.external=",
	"-c",
	"core.attributesFile=",
	"--no-pager",
];

// Global and system config stay out (global clean/smudge filters would run
// on the snapshot's `git add`).
// A replace ref would swap one object for another in what is read (spec 0031,
// R1.9), so none is followed.
const HARDENED_GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1" };

export function hardenedGit(root, args, { env = {}, input, encoding = "utf8", maxBuffer = 64 * 1024 * 1024 } = {}) {
	return execFileSync("git", [...HARDENED_GIT_FLAGS, ...args], {
		cwd: root,
		encoding,
		env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", ...HARDENED_GIT_ENV, ...env },
		input,
		stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		maxBuffer,
	});
}

// --- Snapshot as a git tree (synthetic index) --------------------------------

// Local files that never enter a snapshot (nor a verification archive), even
// when the repository's `.gitignore` does not cover them —
// `settings.local.json` is often ignored only by a user's global ignore. They
// are tracked by digest in `sensitiveSnapshot`.
const NEVER_SNAPSHOT = [
	/^\.claude\/settings\.local\.json$/,
	/(^|\/)\.env[^/]*$/,
	/(^|\/)\.dev\.vars$/,
	/\.pem$/,
];

function neverSnapshot(path) {
	return NEVER_SNAPSHOT.some((pattern) => pattern.test(path));
}

// Secret-bearing files at the repository root: presence + digest only.
function isRootSecret(name) {
	return name === ".dev.vars" || name.startsWith(".env") || name.endsWith(".pem");
}

// Tree representing the current working tree: tracked files + untracked
// files not ignored by the repository's own `.gitignore` files (no
// info/exclude, no global excludesFile). The real index is not touched.
export function snapshotTree(root) {
	const scratch = mkdtempSync(join(tmpdir(), "aria-index-"));
	const indexFile = join(scratch, "index");
	try {
		const env = { GIT_INDEX_FILE: indexFile };
		hardenedGit(root, ["read-tree", "HEAD"], { env });
		// Against the synthetic index (= HEAD), not the real one: a new file
		// already staged also counts as outside HEAD.
		const untracked = hardenedGit(
			root,
			["ls-files", "-z", "--others", "--exclude-per-directory=.gitignore"],
			{ env },
		)
			.split("\0")
			.filter((path) => path && !neverSnapshot(path));
		hardenedGit(root, ["add", "-u", "--", "."], { env });
		if (untracked.length > 0) {
			hardenedGit(root, ["add", "--pathspec-from-file=-", "--pathspec-file-nul", "-f"], {
				env,
				input: `${untracked.join("\0")}\0`,
			});
		}
		return hardenedGit(root, ["write-tree"], { env }).trim();
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

// A tree id from run state is never handed to git unless it is a full
// hexadecimal object id (R3.1).
function requireTreeIds(...trees) {
	for (const tree of trees) {
		if (typeof tree !== "string" || !TREE_ID.test(tree)) throw new Error("invalid tree id");
	}
}

// Delta between two trees, with both sides of a rename.
export function treeDelta(root, fromTree, toTree) {
	requireTreeIds(fromTree, toTree);
	const output = hardenedGit(root, [
		"diff",
		"--no-ext-diff",
		"--no-textconv",
		"-z",
		"--name-status",
		"-M",
		"--end-of-options",
		fromTree,
		toTree,
	]);
	const tokens = output.split("\0").filter(Boolean);
	const entries = [];
	for (let i = 0; i < tokens.length; ) {
		const status = tokens[i];
		if (status.startsWith("R") || status.startsWith("C")) {
			entries.push({ status: status[0], from: tokens[i + 1], path: tokens[i + 2] });
			i += 3;
		} else {
			entries.push({ status, path: tokens[i + 1] });
			i += 2;
		}
	}
	const paths = new Set();
	for (const entry of entries) {
		paths.add(entry.path);
		if (entry.from) paths.add(entry.from);
	}
	return { entries, paths: [...paths].sort() };
}

// --- Ignored sensitive set ---------------------------------------------------

function digestPath(absolute) {
	if (!existsSync(absolute)) return null;
	const stat = lstatSync(absolute);
	if (stat.isSymbolicLink()) return `symlink:${readlinkSync(absolute)}`;
	if (stat.isFile()) return sha256(readFileSync(absolute));
	if (stat.isDirectory()) {
		const parts = readdirSync(absolute)
			.sort()
			.map((name) => `${name}=${digestPath(join(absolute, name))}`);
		return sha256(parts.join("\n"));
	}
	return null;
}

function gitDirs(root) {
	let output;
	try {
		output = hardenedGit(root, ["rev-parse", "--git-dir", "--git-common-dir"]);
	} catch (error) {
		// A common config git cannot parse stops every git command: the error
		// keeps git's own words, which name the file (spec 0030, R1.3).
		throw new Error(
			`sensitive set cannot be read, git refused the repository: ${String(error.stderr || error.message).trim()}`,
		);
	}
	const [gitDir, commonDir] = output
		.trim()
		.split("\n")
		.map((dir) => (isAbsolute(dir) ? dir : join(root, dir)));
	return { gitDir, commonDir };
}

// --- Shared git files (spec 0030, R1) ----------------------------------------
//
// Runs in sibling worktrees write the same git config and approval registry.
// The lists here say what is ignored, never what is dangerous: anything else
// is a change. Every entry is a string, because the record of the start is
// read back from JSON, and no config value is stored, only digests.

const REGISTRY_ENTRY = `git-common-dir/${REGISTRY_DIR}/approval-events.jsonl`;
const CONSUMED_ENTRY = `git-common-dir/${REGISTRY_DIR}/consumed`;
// The runs of this worktree, by name (R1.13).
const RUNS_ENTRY = `${STATE_DIR}/runs`;

// An entry that is not the kind of file expected is reported even when it did
// not change.
const IRREGULAR = "irregular:";

const BRANCH_KEYS = new Set(["remote", "merge", "rebase", "vscode-merge-base", "github-pr-owner-number"]);

function lstatOrNull(path) {
	try {
		return lstatSync(path);
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
		throw error;
	}
}

// The branch in the run's manifest, the one checked out here and the default
// branch, when `origin` says which one it is (R1.11).
function ownBranches(root, runId) {
	const names = new Set();
	if (runId) {
		try {
			const manifest = join(root, STATE_DIR, "runs", runId, "manifest.json");
			const { branch } = JSON.parse(readFileSync(manifest, "utf8"));
			if (typeof branch === "string" && branch !== "") names.add(branch);
		} catch {
			// The set then differs from one that has the branch, which refuses.
		}
	}
	try {
		const head = hardenedGit(root, ["symbolic-ref", "--quiet", "HEAD"]).trim();
		names.add(head.replace(/^refs\/heads\//, ""));
	} catch {
		// A detached HEAD names no branch.
	}
	const base = defaultBase(root);
	if (base) names.add(base.replace(/^refs\/remotes\/origin\//, ""));
	return [...names].sort();
}

// A digest of the own branches and of the file's pairs, in order, without the
// ignorable ones (R1.1 to R1.3). The pairs are read as latin1, so that two
// values that are not UTF-8 never compare equal.
function configDigest(root, path, own) {
	const stat = lstatOrNull(path);
	if (!stat) return null;
	if (!stat.isFile()) return `${IRREGULAR}${stat.isSymbolicLink() ? `symlink:${readlinkSync(path)}` : "not a file"}`;
	let output;
	try {
		output = hardenedGit(root, ["config", "--file", path, "--no-includes", "--list", "-z"], { encoding: "latin1" });
	} catch {
		return `unparsed:${sha256(readFileSync(path))}`;
	}
	const pairs = output
		.split("\0")
		.filter(Boolean)
		.map((entry) => {
			const cut = entry.indexOf("\n");
			return cut === -1 ? [entry, null] : [entry.slice(0, cut), entry.slice(cut + 1)];
		});
	const remotes = new Set();
	for (const [key] of pairs) {
		if (key.startsWith("remote.") && key.lastIndexOf(".") > "remote".length) {
			remotes.add(key.slice("remote.".length, key.lastIndexOf(".")));
		}
	}
	const owned = own.map((name) => Buffer.from(name, "utf8").toString("latin1"));
	const ignorable = ([key, value]) => {
		const dot = key.lastIndexOf(".");
		if (!key.startsWith("branch.") || dot <= "branch".length) return false;
		const variable = key.slice(dot + 1);
		if (!BRANCH_KEYS.has(variable) || owned.includes(key.slice("branch.".length, dot))) return false;
		if (variable === "remote") return value === "." || remotes.has(value);
		if (variable === "merge") return value !== null && value.startsWith("refs/heads/");
		return true;
	};
	return `config:${sha256(JSON.stringify({ own: owned, pairs: pairs.filter((pair) => !ignorable(pair)) }))}`;
}

// The registry only grows by appended lines, so its length and digest at the
// start are enough to prove that the old lines are untouched.
function registryDigest(path) {
	const stat = lstatOrNull(path);
	if (!stat) return null;
	if (!stat.isFile()) return `${IRREGULAR}${digestPath(path)}`;
	const bytes = readFileSync(path);
	return `registry:${bytes.length}:${sha256(bytes)}`;
}

function consumedEntryDigest(path) {
	return lstatSync(path).isFile() ? sha256(readFileSync(path)) : `other:${digestPath(path)}`;
}

function consumedDigest(path) {
	const stat = lstatOrNull(path);
	if (!stat) return null;
	if (!stat.isDirectory()) return `${IRREGULAR}${digestPath(path)}`;
	const list = readdirSync(path)
		.sort()
		.map((name) => [name, consumedEntryDigest(join(path, name))]);
	return `consumed:${JSON.stringify(list)}`;
}

// The names in `.aria/runs/` that are run ids (R1.13).
function runIds(root) {
	try {
		return readdirSync(join(root, STATE_DIR, "runs"))
			.filter((name) => RUN_ID_PATTERN.test(name))
			.sort();
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
		throw error;
	}
}

// The run ids a snapshot recorded, or null when it has no such entry.
function recordedRuns(snapshot) {
	const entry = snapshot[RUNS_ENTRY];
	if (entry === undefined) return null;
	const ids = entry.startsWith("runs:") ? JSON.parse(entry.slice("runs:".length)) : null;
	if (!Array.isArray(ids)) throw new Error("malformed list of runs");
	return ids;
}

// A run that has nothing at all under this worktree's `.aria/runs/`, and had
// nothing when any task of the run `ownRunId` started (R1.13). A task state
// that cannot be read throws, which the caller reports as a change.
function isSiblingRun(root, ownRunId, runId) {
	const runs = join(root, STATE_DIR, "runs");
	if (lstatOrNull(join(runs, runId)) !== null) return false;
	const tasks = join(runs, ownRunId, "tasks");
	return readdirSync(tasks)
		.filter((name) => name.endsWith(".json"))
		.every((name) => {
			const state = JSON.parse(readFileSync(join(tasks, name), "utf8"));
			if (state === null || typeof state !== "object" || Array.isArray(state)) {
				throw new Error("corrupted task state");
			}
			const record = state.sensitive_before;
			return record === undefined || !recordedRuns(record)?.includes(runId);
		});
}

// Does the registry hold what it held at the start (`before`), followed only
// by rejections and approvals of sibling runs (R1.4, R1.5)? `seen` is the
// entry taken now, which the file read here must still begin with. Returns the
// approvals ignored, or null when the file is a change.
function registryOnlyGrew(path, before, seen, { root, runId }) {
	const form = /^registry:(\d+):([0-9a-f]{64})$/;
	const start = form.exec(before ?? "");
	const now = form.exec(seen ?? "");
	if (!start || !now) return null;
	const read = () => {
		if (!lstatSync(path).isFile()) throw new Error("not a file");
		return readFileSync(path);
	};
	let bytes = read();
	// A line still being written is read once more (R1.12).
	if (bytes.length > 0 && bytes[bytes.length - 1] !== 10) bytes = read();
	const begins = ([, length, digest]) =>
		bytes.length >= Number(length) && sha256(bytes.subarray(0, Number(length))) === digest;
	const length = Number(start[1]);
	if (!begins(start) || !begins(now)) return null;
	// An old line with no newline would be changed by what follows it.
	if (length > 0 && bytes[length - 1] !== 10) return null;
	// Nothing after the old lines means that what `seen` added is gone.
	if (bytes.length === length || bytes[bytes.length - 1] !== 10) return null;
	const approvals = [];
	for (const raw of bytes.subarray(length, bytes.length - 1).toString("utf8").split("\n")) {
		let line;
		try {
			line = JSON.parse(raw);
		} catch {
			return null;
		}
		if (isRejectionLine(line)) continue;
		if (!isApprovalLine(line) || !isSiblingRun(root, runId, line.run_id)) return null;
		approvals.push({ event_id: line.id, run_id: line.run_id });
	}
	return approvals;
}

// Are the old consumed entries unchanged, and is each new one the claim of a
// sibling run's approval (R1.6)? Returns the new claims, or null.
function consumedOnlyGrew(commonDir, before, seen, { root, runId: ownRunId }) {
	if (!before?.startsWith("consumed:") || !seen?.startsWith("consumed:")) return null;
	const old = new Map(JSON.parse(before.slice("consumed:".length)));
	const later = JSON.parse(seen.slice("consumed:".length)).map(([name]) => name);
	const dir = join(commonDir, REGISTRY_DIR, "consumed");
	const present = new Set(readdirSync(dir));
	if ([...old.keys(), ...later].some((name) => !present.has(name))) return null;
	for (const [name, digest] of old) {
		if (consumedEntryDigest(join(dir, name)) !== digest) return null;
	}
	const claims = [];
	for (const name of [...present].sort()) {
		if (old.has(name)) continue;
		const eventId = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
		const path = join(dir, name);
		if (!EVENT_ID_PATTERN.test(eventId) || !lstatSync(path).isFile()) return null;
		let text = readFileSync(path, "utf8");
		// An entry just created and not yet written is read once more (R1.12).
		if (text === "") text = readFileSync(path, "utf8");
		const entry = JSON.parse(text);
		if (entry === null || typeof entry !== "object" || Object.keys(entry).join() !== "run_id") return null;
		const runId = entry.run_id;
		if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId) || !isSiblingRun(root, ownRunId, runId)) return null;
		const approved = readRegistry(commonDir).approvals.some((line) => line.id === eventId && line.run_id === runId);
		if (!approved) return null;
		claims.push({ event_id: eventId, run_id: runId });
	}
	// The entry differs from the one at the start, yet nothing new is here.
	return claims.length > 0 ? claims : null;
}

// The whole of `node_modules` by metadata (path, size, mtime and ctime of
// each entry). Reading contents would be expensive, but any write changes
// the ctime, which `touch` cannot restore.
function nodeModulesDigest(root) {
	const base = join(root, "node_modules");
	if (!existsSync(base)) return null;
	const hash = createHash("sha256");
	const walk = (dir) => {
		const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
			a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
		);
		for (const entry of entries) {
			const path = join(dir, entry.name);
			const stat = lstatSync(path, { bigint: true });
			hash.update(`${path}\0${stat.size}\0${stat.mtimeNs}\0${stat.ctimeNs}\n`);
			if (entry.isDirectory()) walk(path);
		}
	};
	walk(realpathSync(base));
	return hash.digest("hex");
}

export function sensitiveSnapshot(root, { runId, dependsOn = [] } = {}) {
	const config = loadConfig(root);
	const { gitDir, commonDir } = gitDirs(root);
	const entries = {
		".claude/settings.local.json": digestPath(join(root, ".claude/settings.local.json")),
		node_modules: nodeModulesDigest(root),
	};
	// The approval registry and its consumptions live in the common dir; a
	// task never writes to them.
	entries[REGISTRY_ENTRY] = registryDigest(registryPath(commonDir));
	entries[CONSUMED_ENTRY] = consumedDigest(join(commonDir, REGISTRY_DIR, "consumed"));
	entries[RUNS_ENTRY] = `runs:${JSON.stringify(runIds(root))}`;
	// Generated, ignored files that enter the verification copy.
	for (const name of config.evidence.generatedInputs) {
		entries[name] = digestPath(join(root, name));
	}
	if (runId) {
		const runDir = join(root, STATE_DIR, "runs", runId);
		entries[`${STATE_DIR}/runs/${runId}/manifest.json`] = digestPath(
			join(runDir, "manifest.json"),
		);
		// State and evidence of dependencies already completed do not change
		// during this task; an indirect write to them shows up at `accept`.
		const evidenceDir = join(runDir, "evidence");
		const evidenceFiles = existsSync(evidenceDir) ? readdirSync(evidenceDir) : [];
		for (const dep of dependsOn) {
			entries[`${STATE_DIR}/runs/${runId}/tasks/${dep}.json`] = digestPath(
				join(runDir, "tasks", `${dep}.json`),
			);
			for (const name of evidenceFiles.filter((file) => file.startsWith(`${dep}-`))) {
				entries[`${STATE_DIR}/runs/${runId}/evidence/${name}`] = digestPath(
					join(evidenceDir, name),
				);
			}
		}
	}
	const own = ownBranches(root, runId);
	for (const [label, dir] of [
		["git-dir", gitDir],
		["git-common-dir", commonDir],
	]) {
		entries[`${label}/config`] = configDigest(root, join(dir, "config"), own);
		for (const name of ["config.worktree", "hooks", "info"]) {
			entries[`${label}/${name}`] = digestPath(join(dir, name));
		}
	}
	for (const name of readdirSync(root)) {
		// Presence + digest; the content never leaves this process.
		if (isRootSecret(name)) entries[name] = digestPath(join(root, name));
	}
	return entries;
}

// The labels of what changed. The registry, the consumed approvals and the list
// of runs need more than equality: with a `context` that names the run (`root`,
// `runId`, `ignored`, which collects `{ event_id, run_id }`, and `missing`,
// which collects the run ids that are gone), what sibling runs add to the first
// two is not a change, and neither is a new run. Without one, nothing there is
// ignored (R1.7).
export function sensitiveChanges(before, after, context) {
	const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
	const changed = (key) => {
		if ([before[key], after[key]].some((value) => typeof value === "string" && value.startsWith(IRREGULAR))) {
			return true;
		}
		if (before[key] === after[key]) return false;
		if (!context?.runId || ![REGISTRY_ENTRY, CONSUMED_ENTRY, RUNS_ENTRY].includes(key)) return true;
		if (key === RUNS_ENTRY) {
			let gone;
			try {
				const now = new Set(recordedRuns(after));
				// A record with no such entry has no list to filter, which throws.
				gone = recordedRuns(before).filter((id) => !now.has(id));
			} catch {
				return true;
			}
			context.missing?.push(...gone);
			return gone.length > 0;
		}
		let ignored;
		try {
			const { commonDir } = gitDirs(context.root);
			ignored =
				key === REGISTRY_ENTRY
					? registryOnlyGrew(registryPath(commonDir), before[key], after[key], context)
					: consumedOnlyGrew(commonDir, before[key], after[key], context);
		} catch {
			// What cannot be read or parsed is a change.
			return true;
		}
		if (ignored === null) return true;
		for (const event of ignored) {
			const listed = (seen) => seen.event_id === event.event_id && seen.run_id === event.run_id;
			if (context.ignored && !context.ignored.some(listed)) {
				context.ignored.push(event);
			}
		}
		return false;
	};
	return [...keys].filter(changed).sort();
}

// --- Handoff against the observed delta --------------------------------------

export function compareHandoffToDelta(handoff, delta, task) {
	const findings = [];
	const declared = new Set(handoff.changed_files ?? []);
	const observed = new Set(delta.paths);
	for (const path of observed) {
		if (!declared.has(path)) findings.push(`changed file missing from the handoff: ${path}`);
	}
	for (const path of declared) {
		if (!observed.has(path))
			findings.push(`handoff declares a file with no real change: ${path}`);
	}
	const territory = task.allowed_paths;
	for (const path of observed) {
		if (!pathFitsTerritory(path, territory)) {
			findings.push(`change outside the allowed_paths of ${task.id}: ${path}`);
		}
	}
	const taskRequirements = new Set(task.requirements);
	for (const [requirement, verdict] of Object.entries(handoff.requirements ?? {})) {
		if (!taskRequirements.has(requirement)) {
			findings.push(`handoff marks ${requirement}, which does not belong to ${task.id}`);
		}
		if (verdict === "ok" && !handoff.evidence?.[requirement]) {
			const stray = Object.keys(handoff.evidence ?? {}).filter(
				(key) => !taskRequirements.has(key),
			);
			findings.push(
				`${requirement} = ok without an evidence reference` +
					(stray.length > 0 ? ` (evidence keys not in ${task.id}: ${stray.join(", ")})` : ""),
			);
		}
	}
	return findings;
}

// --- Running a verification --------------------------------------------------

export { VERIFICATION_EXECUTABLES, parseVerificationCommand };

// A script path that stays inside the snapshot.
function isContainedScript(path) {
	return !isAbsolute(path) && !path.split("/").includes("..");
}

// Digest of the chain the command resolves to in the snapshot: npm script
// bodies, the files they run with `node`, and `package.json`. Redefining a
// script changes the digest.
export function commandChainDigest(snapshotDir, argv) {
	const parts = [`argv=${argv.join(" ")}`];
	const packagePath = join(snapshotDir, "package.json");
	const packageJson = existsSync(packagePath)
		? JSON.parse(readFileSync(packagePath, "utf8"))
		: { scripts: {} };
	parts.push(`package.json=${digestPath(packagePath)}`);
	const visit = (scriptName, depth) => {
		const body = packageJson.scripts?.[scriptName];
		parts.push(`script:${scriptName}=${body ?? "(missing)"}`);
		if (!body || depth > 5) return;
		for (const nested of body.matchAll(/npm run(?: -s)? ([A-Za-z0-9:_-]+)/g)) {
			visit(nested[1], depth + 1);
		}
		for (const file of body.matchAll(/node ([A-Za-z0-9_./-]+\.[cm]?[jt]s)\b/g)) {
			if (!isContainedScript(file[1])) continue;
			parts.push(`file:${file[1]}=${digestPath(join(snapshotDir, file[1]))}`);
		}
	};
	if (argv[0] === "npm" && argv[1] === "run") visit(argv[2], 0);
	if (argv[0] === "node" && argv[1] && isContainedScript(argv[1])) {
		parts.push(`file:${argv[1]}=${digestPath(join(snapshotDir, argv[1]))}`);
	}
	return sha256(parts.join("\n"));
}

// The copy lives in `<worktree>/.aria/snapshots/`, with no symlink on the
// way and no fallback to the system tmp dir.
export function snapshotBase(root) {
	const state = join(root, STATE_DIR);
	const base = join(state, "snapshots");
	// Each level is checked before it is created, so nothing is created
	// through a symlink pointing outside the worktree.
	for (const path of [state, base]) {
		let stat = null;
		try {
			stat = lstatSync(path);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
		if (stat?.isSymbolicLink()) throw new Error(`${path} is a symlink`);
		if (stat && !stat.isDirectory()) throw new Error(`${path} is not a directory`);
		if (!stat) mkdirSync(path);
	}
	if (realpathSync(base) !== join(realpathSync(root), STATE_DIR, "snapshots")) {
		throw new Error("snapshot base outside the worktree");
	}
	return base;
}

export function materializeSnapshot(root, tree) {
	const config = loadConfig(root);
	const dir = mkdtempSync(join(snapshotBase(root), "snapshot-"));
	try {
		const archive = execFileSync("git", [...HARDENED_GIT_FLAGS, "archive", tree], {
			cwd: root,
			env: { ...process.env, ...HARDENED_GIT_ENV },
			maxBuffer: 512 * 1024 * 1024,
		});
		execFileSync("tar", ["-x", "-C", dir], { input: archive });
		const generated = {};
		for (const name of config.evidence.generatedInputs) {
			const source = join(root, name);
			if (existsSync(source)) {
				mkdirSync(join(dir, name, ".."), { recursive: true });
				cpSync(source, join(dir, name));
				generated[name] = digestPath(source);
			}
		}
		// A real copy. Some build tools resolve a symlinked `node_modules` to
		// its target and leave the snapshot; a hardlink would change the
		// originals' ctime, which is part of the sensitive `node_modules`
		// digest. A `node_modules` that is itself a symlink is copied from its
		// real target: a `.gitignore` entry `node_modules/` does not ignore the
		// link, which then arrives through `git archive` and is removed first
		// (`rmSync` does not follow it).
		if (existsSync(join(root, "node_modules"))) {
			rmSync(join(dir, "node_modules"), { recursive: true, force: true });
			cpSync(realpathSync(join(root, "node_modules")), join(dir, "node_modules"), {
				recursive: true,
				verbatimSymlinks: true,
				preserveTimestamps: true,
			});
		}
		return { dir, generated };
	} catch (error) {
		// A failure halfway through leaves nothing behind.
		rmSync(dir, { recursive: true, force: true });
		throw error;
	}
}

// --- One snapshot for the build and the closing checks (spec 0031, R2) -------

// Links as written and times as they were, so that no copy of a relative link
// points into the copy it was made from.
const SNAPSHOT_COPY = { recursive: true, verbatimSymlinks: true, preserveTimestamps: true };

// A second copy of a snapshot, beside it. The caller removes it.
export function keepSnapshot(root, dir) {
	const kept = mkdtempSync(join(snapshotBase(root), "kept-"));
	try {
		cpSync(dir, kept, SNAPSHOT_COPY);
	} catch (error) {
		rmSync(kept, { recursive: true, force: true });
		throw error;
	}
	return kept;
}

// Puts `kept` back at the same path: build output can hold absolute paths.
export function restoreSnapshot(root, kept, dir) {
	// Refuses a snapshot base that a command turned into a link.
	snapshotBase(root);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { mode: 0o700 });
	cpSync(kept, dir, SNAPSHOT_COPY);
}

// The type, mode and digest of one path of a snapshot. Each component is read
// with `lstat`, so a directory swapped for a link counts. `path` holds one
// character for each byte of the name.
function pathFingerprint(dir, path) {
	const segments = path.split("/");
	let absolute = Buffer.from(dir);
	let stat = null;
	for (let index = -1; index < segments.length; index += 1) {
		if (index >= 0) absolute = Buffer.concat([absolute, Buffer.from("/"), Buffer.from(segments[index], "latin1")]);
		try {
			stat = lstatSync(absolute);
		} catch (error) {
			if (error.code === "ENOENT" || error.code === "ENOTDIR") return "missing";
			throw error;
		}
		if (index < segments.length - 1 && !stat.isDirectory()) return `not a directory at component ${index + 1}`;
	}
	if (stat.isSymbolicLink()) return `symlink:${readlinkSync(absolute, "latin1")}`;
	if (stat.isFile()) return `file:${(stat.mode & 0o7777).toString(8)}:${sha256(readFileSync(absolute))}`;
	return stat.isDirectory() ? "directory" : "other";
}

// The paths git tracks in `tree`, as the snapshot at `dir` holds them now.
// This, and not the tree, is what later states are compared with:
// `export-ignore`, `eol` and generated inputs make a correct snapshot differ.
export function trackedBaseline(root, tree, dir) {
	requireTreeIds(tree);
	const paths = hardenedGit(root, ["ls-tree", "-r", "-z", "--full-tree", "--name-only", tree], {
		encoding: "latin1",
		maxBuffer: 512 * 1024 * 1024,
	})
		.split("\0")
		.filter(Boolean);
	return new Map(paths.map((path) => [path, pathFingerprint(dir, path)]));
}

export function trackedChanges(dir, baseline) {
	return [...baseline]
		.filter(([path, before]) => pathFingerprint(dir, path) !== before)
		.map(([path]) => Buffer.from(path, "latin1").toString("utf8"));
}

// What the verification must not change in the real worktree: the tree, the
// sensitive set and all of `.aria/` except the snapshots themselves (runs,
// handoffs, loop target).
function worktreeState(root, runId) {
	const state = join(root, STATE_DIR);
	const stateEntries = existsSync(state)
		? readdirSync(state)
				.filter((name) => name !== "snapshots")
				.sort()
				.map((name) => [name, digestPath(join(state, name))])
		: [];
	return {
		tree: snapshotTree(root),
		sensitive: sensitiveSnapshot(root, { runId }),
		state: Object.fromEntries(stateEntries),
	};
}

// Says what changed, so `accept` can show the reason.
function worktreeStateChanges(before, after, context) {
	return [
		...(before.tree === after.tree ? [] : ["tree"]),
		...sensitiveChanges(before.sensitive, after.sensitive, context).map(
			(key) => `sensitive:${key}`,
		),
		...sensitiveChanges(before.state, after.state).map((key) => `${STATE_DIR}/${key}`),
	];
}

// `keepStdout` (spec 0022, R1.10) adds the digest of the standard output to the
// record and hands the raw text back beside it, as a property no spread copies,
// so a caller that writes the record by spreading it never stores the output.
// `runId` names the run that verifies; without it the comparison around the
// command ignores nothing in the registry (spec 0030, R1.7).
// `snapshot`, what `materializeSnapshot` returned for `tree`, is used instead of
// a new one and is never removed here: it is the caller's (spec 0031, R2.1).
export function runVerification(
	root,
	{ tree, command, timeoutMs = 30 * 60 * 1000, keepStdout = false, runId, snapshot: given },
) {
	const argv = parseVerificationCommand(command);
	const startedAt = new Date().toISOString();
	let snapshot = given;
	try {
		snapshot ??= materializeSnapshot(root, tree);
	} catch (error) {
		// No snapshot, no evidence — and no fallback.
		return {
			command,
			argv,
			tree,
			chain_digest: null,
			generated_inputs: {},
			exit_code: null,
			signal: null,
			error: "snapshot_unavailable",
			duration_ms: 0,
			started_at: startedAt,
			finished_at: new Date().toISOString(),
			output_tail: error.message,
		};
	}
	const { dir, generated } = snapshot;
	try {
		const chainDigest = commandChainDigest(dir, argv);
		const before = worktreeState(root, runId);
		const clockStart = performance.now();
		const result = spawnSync(argv[0], argv.slice(1), {
			cwd: dir,
			encoding: "utf8",
			shell: false,
			timeout: timeoutMs,
			// git inside the snapshot does not climb up to the real repository.
			env: {
				...process.env,
				CI: process.env.CI ?? "",
				GIT_CEILING_DIRECTORIES: snapshotBase(root),
			},
			maxBuffer: 64 * 1024 * 1024,
		});
		const durationMs = Math.max(0, Math.round(performance.now() - clockStart));
		const stateChanges = worktreeStateChanges(before, worktreeState(root, runId), { root, runId });
		const tampered = stateChanges.length > 0;
		const exitCode =
			tampered || result.error || result.signal
				? null
				: typeof result.status === "number"
					? result.status
					: null;
		const record = {
			command,
			argv,
			tree,
			chain_digest: chainDigest,
			generated_inputs: generated,
			exit_code: exitCode,
			signal: result.signal ?? null,
			state_changes: stateChanges,
			error: tampered
				? `state changed by the verification: ${stateChanges.join(", ")}`
				: result.error
					? (result.error.code ?? "spawn_error")
					: null,
			duration_ms: durationMs,
			...(keepStdout ? { stdout_digest: sha256(result.stdout ?? "") } : {}),
			started_at: startedAt,
			finished_at: new Date().toISOString(),
			// Minimal diagnostics: only the last lines, never the environment.
			output_tail: `${result.stdout ?? ""}${result.stderr ?? ""}`
				.split("\n")
				.slice(-15)
				.join("\n"),
		};
		if (keepStdout) Object.defineProperty(record, "stdout", { value: result.stdout ?? "", enumerable: false });
		return record;
	} finally {
		if (!given) rmSync(dir, { recursive: true, force: true });
	}
}

// Only an observed exit 0 counts. Missing, null, signal or error = incomplete.
export function evidencePassed(evidence) {
	return (
		Boolean(evidence) && evidence.exit_code === 0 && !evidence.signal && !evidence.error
	);
}

// Evidence holds for the tree it ran on.
export function evidenceIsCurrent(evidence, currentTree) {
	return evidencePassed(evidence) && evidence.tree === currentTree;
}

export function safeRelative(root, path) {
	const normalized = normalize(path);
	if (isAbsolute(normalized) || normalized.startsWith("..")) {
		throw new Error(`path outside the root: ${path}`);
	}
	return relative(root, join(root, normalized));
}

export function ensureDir(path) {
	mkdirSync(path, { recursive: true });
	return path;
}

// For dependencies: a completion stays valid while the files the task
// changed are the same as in the tree where it was accepted.
export function pathsChangedSince(root, acceptedTree, currentTree, paths) {
	requireTreeIds(acceptedTree, currentTree);
	if (paths.length === 0 || acceptedTree === currentTree) return [];
	return hardenedGit(root, [
		"diff",
		"--no-ext-diff",
		"--no-textconv",
		"-z",
		"--name-only",
		"--end-of-options",
		acceptedTree,
		currentTree,
		"--",
		...paths,
	])
		.split("\0")
		.filter(Boolean);
}

// --- Differential check (spec 0022) ------------------------------------------

const SCRIPT_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SCRIPT_FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:mjs|js)$/;

// A differential command is exactly `node <file>` (R1.3, SEC-0022-P11, P22):
// one operand, a normalized repository-relative path to a .mjs or .js file
// whose every segment is plain, with no option and no `npm` or `npx` form.
// Returns the script path; throws the reason otherwise.
export function differentialScript(command) {
	if (typeof command !== "string") throw new Error("the command is not text");
	const argv = parseVerificationCommand(command);
	if (argv[0] !== "node" || argv.length !== 2) {
		throw new Error("a differential command is exactly node <file>, with no option and no other operand");
	}
	const script = argv[1];
	const segments = script.split("/");
	const plain = segments.every(
		(segment) =>
			SCRIPT_SEGMENT.test(segment) && !segment.startsWith("-") && !segment.startsWith(":") && segment !== "." && segment !== "..",
	);
	if (!plain || !SCRIPT_FILE.test(segments.at(-1))) {
		throw new Error("the operand must be a normalized .mjs or .js path of plain segments");
	}
	return script;
}

// The directory of the harness script; "" for a script at the root.
export function differentialDirectory(script) {
	return script.includes("/") ? script.slice(0, script.lastIndexOf("/")) : "";
}

// What a graph or a plan says wrong about the `differential` of `node` (R1.2,
// R1.3, R1.4, R1.18). `parseProblems` are the ones the normaliser found. The
// same function serves `aria validate graph` and `aria run create`.
export function differentialProblems(node, nodesById, parseProblems = []) {
	const id = node.id;
	const problems = parseProblems.map((problem) => `${id}: differential ${problem}`);
	const block = node.differential;
	if (block === null || typeof block !== "object") return problems;
	const ancestors = new Set();
	const queue = [...(node.depends_on ?? [])];
	while (queue.length > 0) {
		const next = queue.pop();
		if (ancestors.has(next)) continue;
		ancestors.add(next);
		queue.push(...(nodesById.get(next)?.depends_on ?? []));
	}
	if (typeof block.baseline === "string" && block.baseline !== "") {
		if (block.baseline === id || !nodesById.has(block.baseline) || !ancestors.has(block.baseline)) {
			problems.push(`${id}: differential baseline "${block.baseline}" is not a task that ${id} depends on`);
		}
	}
	if (typeof block.command === "string" && block.command.trim() !== "") {
		let script = null;
		try {
			script = differentialScript(block.command);
		} catch (error) {
			problems.push(`${id}: differential command "${block.command}" cannot run: ${error.message}`);
		}
		if (script !== null) {
			const directory = differentialDirectory(script);
			const guard = foldCase(directory === "" ? "**" : `${directory}/**`);
			for (const path of node.allowed_paths ?? []) {
				if (path.startsWith("!")) continue;
				if (globsOverlap(foldCase(path), guard)) {
					problems.push(`${id}: differential harness ${script} lies under allowed path "${path}" of ${id}, which would let it change the check that judges it`);
				}
			}
		}
	}
	return problems;
}

// Paths that differ between two trees under the harness directory (R1.17), both
// sides of a rename; a script at the root has the whole tree as its directory.
export function harnessChanges(root, baseTree, candidateTree, script) {
	const directory = foldCase(differentialDirectory(script));
	const { paths } = treeDelta(root, baseTree, candidateTree);
	return paths.filter((path) => {
		const folded = foldCase(path);
		return directory === "" || folded === directory || folded.startsWith(`${directory}/`);
	});
}

// The digest of the command chain of `node <script>` on a tree, from a copy that
// holds only `package.json` and the script (R1.17): what `commandChainDigest`
// reads of a snapshot, without the cost of a whole one.
export function treeChainDigest(root, tree, script) {
	requireTreeIds(tree);
	const wanted = ["package.json", script];
	const literal = { GIT_LITERAL_PATHSPECS: "1" };
	const present = hardenedGit(root, ["ls-tree", "-r", "-z", "--name-only", tree, "--", ...wanted], { env: literal })
		.split("\0")
		.filter(Boolean);
	const dir = mkdtempSync(join(snapshotBase(root), "chain-"));
	try {
		if (present.length > 0) {
			const archive = execFileSync("git", [...HARDENED_GIT_FLAGS, "archive", tree, "--", ...present], {
				cwd: root,
				env: { ...process.env, ...HARDENED_GIT_ENV, ...literal },
				maxBuffer: 64 * 1024 * 1024,
			});
			execFileSync("tar", ["-x", "-C", dir], { input: archive });
		}
		return commandChainDigest(dir, ["node", script]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

// One case per non-empty line, `<case><TAB><result>`, the case in the form of
// R1.4 and named once (R1.6, R1.7). The reason names a line, never its text.
export function parseCases(stdout) {
	const cases = new Map();
	const lines = String(stdout).split("\n");
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index];
		if (line === "") continue;
		const tab = line.indexOf("\t");
		if (tab === -1) return { error: `line ${index + 1} is not <case><TAB><result>` };
		const name = line.slice(0, tab);
		if (!DIFFERENTIAL_CASE_PATTERN.test(name)) return { error: `line ${index + 1} names a case outside the allowed form` };
		if (cases.has(name)) return { error: `line ${index + 1} repeats a case` };
		cases.set(name, line.slice(tab + 1));
	}
	return { cases };
}
