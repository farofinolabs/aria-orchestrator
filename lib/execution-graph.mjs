// Execution graph of a spec: one node per task, with owner, dependencies,
// territory and verification. Shared by every tool that needs "the graph",
// so they never disagree about it.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, FALLBACK_VERIFICATION, ownerTerritories, ownerVerification } from "./config.mjs";
import { qaPlan } from "./qa-plan.mjs";
import { normalizeDifferential, parseDependencyGraphSection, parseTaskBlocks } from "./spec-parsing.mjs";

function hasPathTraversal(path) {
	return path.split("/").includes("..");
}

// A path fits a territory when, after rejecting `..`, it equals an exact
// pattern (no `**`) or starts with the base of a glob (`dir/**` → `dir/`,
// which carries the directory boundary). A pattern without `**` never matches
// by prefix: `config.json-evil` does not fit `config.json`. `!pattern`
// entries carve exclusions out of the positives.
export function pathFitsTerritory(path, territory) {
	if (territory.length === 0 || hasPathTraversal(path)) return false;
	const matches = (pattern) => {
		if (pattern === path) return true;
		if (!pattern.includes("**")) return false;
		const base = pattern.replace(/\*\*.*$/, "");
		return path.startsWith(base);
	};
	const positives = territory.filter((pattern) => !pattern.startsWith("!"));
	const negatives = territory
		.filter((pattern) => pattern.startsWith("!"))
		.map((pattern) => pattern.slice(1));
	return positives.some(matches) && !negatives.some(matches);
}

// Directory base of a glob, to compare two territories with each other. A
// pattern without `**` is an exact file (its base is itself).
function globBase(pattern) {
	return pattern.includes("**") ? pattern.replace(/\*\*.*$/, "") : pattern;
}

// Two patterns collide when one lies inside the other. Comparing raw strings
// fails when `**` sits at different depths (`src/components/**` contains
// `src/components/schedule/**`, yet neither string is a prefix of the other).
export function globsOverlap(patternA, patternB) {
	if (patternA.startsWith("!") || patternB.startsWith("!")) return false;
	const baseA = globBase(patternA);
	const baseB = globBase(patternB);
	return baseA === baseB || baseA.startsWith(baseB) || baseB.startsWith(baseA);
}

// --- Owner `lead` (the main session) ----------------------------------------------

export const LEAD = "lead";

// Paths a `lead` task never reaches. `.claude/**` covers every control file
// of the run state; the file `aria.config.json` is compared exactly. Segment
// rules (`.env*`, `.dev.vars*`, `*.pem`) are checked apart. All lower-case:
// the paths are folded before the comparison.
const LEAD_SENSITIVE = [".aria/**", ".git/**", ".claude/**", "node_modules/**"];
const LEAD_SENSITIVE_SEGMENTS = [/^\.env/, /^\.dev\.vars/, /\.pem$/];

export function unnormalisedPath(path) {
	if (path.startsWith("/") || path.startsWith("./") || path.includes("\\")) return true;
	return path
		.split("/")
		.some(
			(segment) =>
				segment === "" ||
				segment === "." ||
				segment === ".." ||
				segment.endsWith(".") ||
				segment.endsWith(" ") ||
				segment.includes(":"),
		);
}

// A segment with `**` stands for any text after what precedes it. It is
// sensitive when that text can grow into a name that starts with `.env` or
// `.dev.vars`, or ends with `.pem` (a prefix of `.pem` that begins with `.p`).
// A segment that is only `**` is left to the overlap rules.
function globSegmentSensitive(segment) {
	if (!segment.includes("**")) return false;
	const before = segment.slice(0, segment.indexOf("**"));
	if (before === "") return false;
	if ([".env", ".dev.vars"].some((name) => name.startsWith(before) || before.startsWith(name))) return true;
	return [".p", ".pe", ".pem"].some((part) => before.endsWith(part));
}

function touchesSensitive(path) {
	const config = CONFIG_FILE.toLowerCase();
	if (path === config || pathFitsTerritory(config, [path])) return true;
	if (path.split("/").some(globSegmentSensitive)) return true;
	if (LEAD_SENSITIVE.some((pattern) => globsOverlap(path, pattern))) return true;
	return path.split("/").some((segment) => LEAD_SENSITIVE_SEGMENTS.some((rule) => rule.test(segment)));
}

// The path lies inside an exclusion of the agent: equal to it, or under an
// exclusion that ends in `/**` (the base keeps the directory boundary).
function insideExclusion(path, exclusions) {
	return exclusions.some((exclusion) => {
		if (path === exclusion) return true;
		return exclusion.endsWith("/**") && globBase(path).startsWith(globBase(exclusion));
	});
}

// The fold every path check uses: it maps U+017F and U+212A to "s" and "k",
// and every sigma to one, whatever its position in the word (spec 0026).
export function foldCase(text) {
	return String(text).toUpperCase().toLowerCase().replaceAll("ς", "σ");
}

// Files whose change after approval voids the approval: they decide which
// hooks run and therefore which channel can approve. Paths are relative to
// the repository root, or absolute (files shipped inside the plugin). Kept
// here rather than in run-state, which the config loader does not import.
export const CONTROL_FILES = {
	settings: ".claude/settings.json",
};

// The control file whose fold equals the fold of `path`, or null.
export function controlFileFor(path) {
	const folded = foldCase(path);
	return Object.values(CONTROL_FILES).find((file) => foldCase(file) === folded) ?? null;
}

// Does `path` lie under a `tests.protected` entry (spec 0020)? An entry is an
// exact path or one trailing `/**`; an exact entry also covers what lies under
// it as a directory, so `e2e` protects what `e2e/**` does. Case is folded on
// both sides, as for territory (spec 0017).
export function pathIsProtected(path, protectedPatterns) {
	const folded = foldCase(path);
	return protectedPatterns.some((pattern) => {
		const entry = foldCase(pattern);
		if (entry.endsWith("/**")) return pathFitsTerritory(folded, [entry]);
		return folded === entry || folded.startsWith(`${entry}/`);
	});
}

// One message per breach of the rules for a `lead` task. `declared` says
// whether the task-meta declared `allowed_paths` and `verification` (the node
// alone cannot tell an omitted key from a declared one).
export function leadTaskProblems(task, config, declared) {
	const problems = [];
	if (!declared.allowedPaths) problems.push(`${task.id}: a lead task must declare a non-empty allowed_paths`);
	if (!declared.verification) problems.push(`${task.id}: a lead task must declare a non-empty verification`);
	const territories = ownerTerritories(config);
	for (const original of task.allowed_paths) {
		if (original.startsWith("!")) continue;
		// Read the original path: case folding would turn U+212A into ASCII "k".
		if (/[^ -~]/.test(original)) {
			problems.push(`${task.id}: lead path "${original}" holds a character outside printable ASCII`);
			continue;
		}
		const path = original.toLowerCase();
		if (unnormalisedPath(path)) {
			problems.push(`${task.id}: lead path "${original}" is absolute or not normalised`);
		}
		if (touchesSensitive(path)) {
			problems.push(`${task.id}: lead path "${original}" overlaps the sensitive set`);
		}
		for (const [agent, territory] of Object.entries(territories)) {
			const folded = territory.map((pattern) => pattern.toLowerCase());
			const exclusions = folded.filter((pattern) => pattern.startsWith("!")).map((pattern) => pattern.slice(1));
			const index = folded.findIndex((pattern) => !pattern.startsWith("!") && globsOverlap(path, pattern));
			if (index === -1 || insideExclusion(path, exclusions)) continue;
			problems.push(`${task.id}: lead path "${original}" overlaps the territory of "${agent}" (${territory[index]})`);
		}
	}
	return problems;
}

// `modifies_protected` joins the node only when the task declares entries, so
// the node and digest of every other task stay as they were. The task-meta
// parser keeps the quotes of `- "path"`; a pair around an entry is dropped.
function modifiesProtected(task) {
	const entries = task.taskMeta?.modifies_protected;
	if (!Array.isArray(entries) || entries.length === 0) return {};
	return { modifies_protected: entries.map((entry) => entry.replace(/^"(.*)"$/, "$1")) };
}

// `allows_shortcuts` (spec 0031, R1.4) joins the node only when declared, as
// `modifies_protected` does.
function allowsShortcuts(task) {
	const entries = task.taskMeta?.allows_shortcuts;
	if (!Array.isArray(entries) || entries.length === 0) return {};
	return { allows_shortcuts: entries.map((entry) => entry.replace(/^"(.*)"$/, "$1")) };
}

// Each entry is an exact path the task may write. `aria validate graph` and
// `aria run create` both call it.
export function allowsShortcutsProblems(node) {
	const problems = [];
	for (const entry of node.allows_shortcuts ?? []) {
		if (entry.startsWith("!") || entry.includes("*") || unnormalisedPath(entry)) {
			problems.push(
				`${node.id}: allows_shortcuts "${entry}" must be an exact file path, normalised and relative to the repository (no *, no leading !, no .. segment)`,
			);
		} else if (!pathFitsTerritory(entry, node.allowed_paths)) {
			problems.push(`${node.id}: allows_shortcuts "${entry}" is outside the task's allowed_paths`);
		}
	}
	return problems;
}

// --- Commands a check may run ------------------------------------------------

// Here, and not in run-evidence, because the config loader checks
// `run.closeBuild` with it and run-evidence already imports the loader.
const SAFE_ARG = /^[A-Za-z0-9_./:@=+,-]+$/;
export const VERIFICATION_EXECUTABLES = ["npm", "node", "npx"];

// The command comes from the plan (task-meta `verification`), never from the
// handoff. Plain tokens only: no shell, no metacharacter, no redirection.
export function parseVerificationCommand(command) {
	const argv = command.trim().split(/\s+/);
	for (const token of argv) {
		if (!SAFE_ARG.test(token)) {
			throw new Error(`verification command with a disallowed token: "${token}"`);
		}
	}
	if (!VERIFICATION_EXECUTABLES.includes(argv[0])) {
		throw new Error(`verification executable not allowed: "${argv[0]}"`);
	}
	return argv;
}

// `check:<layer>` entries of `verification` and `expect_red` stand for the
// commands of that layer of `config.checks`, in order (spec 0021, R3.2). A
// layer the config does not define stays as written, for the graph validation
// to report (R3.3).
export const CHECK_PREFIX = "check:";

export function expandChecks(commands, config) {
	const checks = config?.checks !== null && typeof config?.checks === "object" ? config.checks : {};
	return commands.flatMap((command) => {
		if (typeof command !== "string" || !command.startsWith(CHECK_PREFIX)) return [command];
		const layer = command.slice(CHECK_PREFIX.length);
		return Object.hasOwn(checks, layer) && Array.isArray(checks[layer]) ? [...checks[layer]] : [command];
	});
}

// `expect_red` and `repeat` join the node only when the task declares them
// (spec 0021, R1.10), so the node and digest of every other task stay as they
// were. A `repeat` that is an integer from 1 to 5 becomes that number; any
// other value stays as written, for the validation to report (R2.2).
function redAndRepeat(task, config) {
	const meta = task.taskMeta;
	const entries = meta?.expect_red;
	const raw = meta?.repeat;
	return {
		...(Array.isArray(entries) && entries.length > 0 ? { expect_red: expandChecks(entries, config) } : {}),
		...(raw !== undefined ? { repeat: typeof raw === "string" && /^[1-5]$/.test(raw) ? Number(raw) : raw } : {}),
	};
}

// `differential` joins the node only when the task declares the block (spec
// 0022, R1.11), with its own problems key, so the node and digest of every
// other task stay as they were. The block is rebuilt key by key: nothing the
// task-meta held beyond command, baseline and approved reaches the node.
function differentialNode(task) {
	if (!task.taskMeta || !Object.hasOwn(task.taskMeta, "differential")) return {};
	const { differential, problems } = normalizeDifferential(task.taskMeta.differential);
	return {
		differential: {
			command: differential.command,
			baseline: differential.baseline,
			approved: differential.approved.map((entry) => ({ case: entry.case, reason: entry.reason })),
		},
		differentialProblems: problems,
	};
}

export function listSpecDirs(specsDir) {
	return readdirSync(specsDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && /^\d{4}-/.test(entry.name))
		.map((entry) => entry.name)
		.sort();
}

export function resolveSpec(specsDir, arg) {
	const names = listSpecDirs(specsDir);
	const matches = names.filter((name) => name === arg || name.startsWith(`${arg}-`));
	if (matches.length !== 1) return { matches };
	return { name: matches[0], matches };
}

function readRequirements(dir) {
	try {
		return readFileSync(join(dir, "requirements.md"), "utf8");
	} catch {
		return "";
	}
}

// Never invents a task, requirement or owner absent from the spec and the
// config; defaults apply only where the task did not set its own value.
export function buildExecutionGraph(specsDir, name, config) {
	const territories = ownerTerritories(config);
	const verifications = ownerVerification(config);
	const dir = join(specsDir, name);
	const tasksSource = readFileSync(join(dir, "tasks.md"), "utf8");

	const { tasks } = parseTaskBlocks(tasksSource);
	const graphEdges = parseDependencyGraphSection(tasksSource);
	const orderedIds = tasks.map((t) => t.id);

	const nodes = tasks.map((task, index) => {
		const owner = (task.owner ?? "unknown").toLowerCase();
		const territory = Object.hasOwn(territories, owner) ? territories[owner] : null;

		// `depends_on: []` (a root on purpose) differs from a missing key: only
		// the missing key falls back to the graph section or to file order.
		let dependsOn;
		if (task.taskMeta && Array.isArray(task.taskMeta.depends_on)) {
			dependsOn = task.taskMeta.depends_on;
		} else if (graphEdges) {
			dependsOn = graphEdges[task.id] ?? [];
		} else {
			dependsOn = index > 0 ? [orderedIds[index - 1]] : [];
		}

		const isLead = owner === LEAD;
		const node = {
			id: task.id,
			owner,
			requirements: [...task.requirements].sort(),
			depends_on: dependsOn,
			inputs: task.taskMeta?.inputs?.length
				? task.taskMeta.inputs
				: [
						`${config.specs.dir}/${name}/requirements.md`,
						`${config.specs.dir}/${name}/design.md`,
						`${config.specs.dir}/${name}/tasks.md`,
					],
			// An explicit `allowed_paths: []` means "no writes", not "the
			// owner's whole territory": task-meta only narrows a territory,
			// never widens it. The owner's exclusions (`!pattern`) carry over to
			// a non-empty narrowed list. Only a missing key inherits the
			// territory.
			// `lead` has no territory: only what its task-meta declares.
			allowed_paths: isLead
				? Array.isArray(task.taskMeta?.allowed_paths)
					? [...task.taskMeta.allowed_paths]
					: []
				: Array.isArray(task.taskMeta?.allowed_paths)
				? [
						...task.taskMeta.allowed_paths,
						...(territory ?? []).filter(
							(pattern) =>
								task.taskMeta.allowed_paths.length > 0 &&
								pattern.startsWith("!") &&
								!task.taskMeta.allowed_paths.includes(pattern),
						),
					]
				: (territory ?? []),
			verification: expandChecks(
				isLead
					? Array.isArray(task.taskMeta?.verification)
						? [...task.taskMeta.verification]
						: []
					: task.taskMeta?.verification?.length
					? task.taskMeta.verification
					: Object.hasOwn(verifications, owner)
						? verifications[owner]
						: FALLBACK_VERIFICATION,
				config,
			),
			produces: task.taskMeta?.produces ?? [],
			...modifiesProtected(task),
			...allowsShortcuts(task),
			...redAndRepeat(task, config),
			...differentialNode(task),
			unknownOwner: territory === null && !isLead,
			ownerProblems: [],
		};
		if (isLead) {
			node.ownerProblems = leadTaskProblems(node, config, {
				allowedPaths: node.allowed_paths.length > 0,
				verification: node.verification.length > 0,
			});
		}
		// One spelling of a control file (spec 0026, R4.4). Only what the
		// task-meta declares: the territory is the config loader's to report.
		for (const entry of task.taskMeta?.allowed_paths ?? []) {
			const control = controlFileFor(entry);
			if (control !== null && control !== entry) {
				node.ownerProblems.push(
					`${task.id}: allowed_paths: "${entry}" is a case variant of the control file "${control}"; spell it exactly`,
				);
			}
		}
		return node;
	});

	// The repository root, from `specsDir` = root + `specs.dir`.
	const up = config.specs.dir
		.split(/[\\/]/)
		.filter((segment) => segment !== "" && segment !== ".")
		.map(() => "..");
	// The key exists only for a plan with a `qa-meta` block (spec 0032).
	const qa = qaPlan({
		root: join(specsDir, ...up),
		config,
		tasksSource,
		requirementsSource: readRequirements(dir),
		nodes,
	});

	return {
		specId: name,
		usedExplicitDependencyGraph: graphEdges !== null,
		tasks: nodes,
		...(qa ? { qa } : {}),
	};
}
