// Read-only validators for specs, execution graphs, handoffs and runs. Each
// returns findings (plain strings); none writes a file or repairs anything.
// The CLI (`aria validate …`) prints them; hooks and the run controller call
// the same functions, so a check never has two versions.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { ownerTerritories } from "./config.mjs";
import {
	LEAD,
	allowsShortcutsProblems,
	buildExecutionGraph,
	foldCase,
	globsOverlap,
	parseVerificationCommand,
	pathFitsTerritory,
	pathIsProtected,
	unnormalisedPath,
} from "./execution-graph.mjs";
import { differentialProblems, hardenedGit } from "./run-evidence.mjs";
import {
	RUN_ID_PATTERN,
	approvalProvenanceProblems,
	manifestProblems,
	readJsonl,
	runsDir,
} from "./run-state.mjs";
import { definedRequirements, extractHeader, parseTaskBlocks } from "./spec-parsing.mjs";

function readIfExists(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

// Status of a spec from its requirements.md, or null when there is none.
export function specCategory(specsDir, name) {
	const source = readIfExists(join(specsDir, name, "requirements.md"));
	return source ? extractHeader(source).category : null;
}

// --- Spec ----------------------------------------------------------------------

const CONCURRENCY_HEADING = /^##\s+(?:Concurrency model|Modelo de concorr[eê]ncia)\s*$/i;

// The text of the `## Concurrency model` section of a design (or its pt-BR
// heading), or null when there is none. Headings inside a code fence are not
// headings.
function concurrencySection(designSource) {
	const lines = designSource.split("\n");
	let inFence = false;
	let start = -1;
	for (let index = 0; index < lines.length; index += 1) {
		if (/^\s*```/.test(lines[index])) inFence = !inFence;
		if (!inFence && CONCURRENCY_HEADING.test(lines[index])) {
			start = index;
			break;
		}
	}
	if (start === -1) return null;
	const body = [];
	inFence = false;
	for (const line of lines.slice(start + 1)) {
		if (/^\s*```/.test(line)) inFence = !inFence;
		if (!inFence && /^#{1,2}\s/.test(line)) break;
		body.push(line);
	}
	return body.join("\n");
}

// Checks one `<specs>/NNNN-slug/`:
// - requirements.md, design.md and tasks.md declare the same Spec ID and the
//   same Status category;
// - every task cites at least one requirement, and only requirements that
//   exist;
// - every requirement is covered by a task or by the manual/external
//   verification section.
// A spec with only requirements.md is a valid draft (reported as info). A
// Superseded spec was abandoned: only its header is checked, since nobody will
// implement the tasks it left open.
export function specFindings(specsDir, name) {
	const dir = join(specsDir, name);
	const findings = [];
	const info = [];

	const requirementsSource = readIfExists(join(dir, "requirements.md"));
	const designSource = readIfExists(join(dir, "design.md"));
	const tasksSource = readIfExists(join(dir, "tasks.md"));

	if (!requirementsSource) {
		findings.push(`${name}: requirements.md is missing; every spec needs one`);
		return { findings, info };
	}

	const header = extractHeader(requirementsSource);
	if (!header.id) findings.push(`${name}/requirements.md: no "Spec ID:" in the header`);
	if (!header.category) {
		findings.push(
			`${name}/requirements.md: Status "${header.statusText ?? "(missing)"}" does not start with Draft, Approved, Implemented or Superseded`,
		);
	}

	if (!designSource || !tasksSource) {
		info.push(
			`${name}: only requirements.md exists (Status ${header.statusText ?? "?"}); a valid draft, task coverage not checked`,
		);
		return { findings, info };
	}

	if (header.category === "Superseded") {
		info.push(`${name}: Status Superseded; task coverage not checked`);
		return { findings, info };
	}

	for (const [label, source] of [
		["design.md", designSource],
		["tasks.md", tasksSource],
	]) {
		const other = extractHeader(source);
		if (other.id && other.id !== header.id) {
			findings.push(
				`${name}/${label}: Spec ID "${other.id}" differs from requirements.md ("${header.id}")`,
			);
		}
		if (other.category && other.category !== header.category) {
			findings.push(
				`${name}/${label}: Status "${other.statusText}" differs from requirements.md ("${header.category}")`,
			);
		}
	}

	// R4.6 (0021): a `## Concurrency model` section names its invariants as
	// requirements. The section runs to the next heading of level 1 or 2.
	const concurrency = concurrencySection(designSource);
	if (concurrency !== null && !/R\d+\.\d+/.test(concurrency)) {
		findings.push(`${name}/design.md: the Concurrency model section cites no requirement (R#.#); each invariant needs one`);
	}

	const defined = definedRequirements(requirementsSource);
	const { tasks, manualExceptions } = parseTaskBlocks(tasksSource);
	const covered = new Set(manualExceptions);
	for (const task of tasks) {
		if (task.requirements.size === 0) {
			findings.push(`${name}/tasks.md: ${task.id} cites no requirement`);
			continue;
		}
		for (const token of task.requirements) {
			covered.add(token);
			if (!defined.has(token)) {
				findings.push(`${name}/tasks.md: ${task.id} cites ${token}, which requirements.md does not define`);
			}
		}
	}
	for (const token of defined) {
		if (!covered.has(token)) {
			findings.push(
				`${name}: ${token} has no task and no manual/external verification entry`,
			);
		}
	}
	return { findings, info };
}

// --- Execution graph -------------------------------------------------------------

function findCycle(nodesById) {
	const WHITE = 0;
	const GRAY = 1;
	const BLACK = 2;
	const color = new Map([...nodesById.keys()].map((id) => [id, WHITE]));
	const path = [];
	function visit(id) {
		color.set(id, GRAY);
		path.push(id);
		for (const dependency of nodesById.get(id)?.depends_on ?? []) {
			if (!nodesById.has(dependency)) continue; // reported as missing
			if (color.get(dependency) === GRAY) {
				return [...path.slice(path.indexOf(dependency)), dependency];
			}
			if (color.get(dependency) === WHITE) {
				const found = visit(dependency);
				if (found) return found;
			}
		}
		path.pop();
		color.set(id, BLACK);
		return null;
	}
	for (const id of nodesById.keys()) {
		if (color.get(id) === WHITE) {
			const cycle = visit(id);
			if (cycle) return cycle;
		}
	}
	return null;
}

// Spec 0021: check layers (R3.3), `repeat` (R2.2) and `expect_red` (R1.6,
// R1.7). The nodes hold the expanded commands, so a layer and its spelled-out
// commands are compared alike; a `check:<layer>` left in a node is a layer
// that `checks` does not define.
function redAndRepeatFindings(graph, nodesById) {
	const findings = [];
	const layerEntry = (command) => typeof command === "string" && command.startsWith("check:");
	const dependants = new Map();
	for (const task of graph.tasks) {
		for (const dependency of task.depends_on) {
			if (!dependants.has(dependency)) dependants.set(dependency, []);
			dependants.get(dependency).push(task.id);
		}
	}
	const downstream = (id) => {
		const found = new Set();
		const queue = [...(dependants.get(id) ?? [])];
		while (queue.length > 0) {
			const next = queue.pop();
			if (found.has(next) || !nodesById.has(next)) continue;
			found.add(next);
			queue.push(...(dependants.get(next) ?? []));
		}
		return found;
	};
	for (const task of graph.tasks) {
		for (const [field, commands] of [
			["verification", task.verification],
			["expect_red", task.expect_red ?? []],
		]) {
			for (const command of commands) {
				if (layerEntry(command)) {
					findings.push(`${task.id}: ${field} cites "${command}", a layer that checks does not define`);
				} else {
					try {
						parseVerificationCommand(command);
					} catch (error) {
						findings.push(`${task.id}: ${field} command "${command}" cannot run: ${error.message}`);
					}
				}
			}
		}
		if ("repeat" in task && !(Number.isInteger(task.repeat) && task.repeat >= 1 && task.repeat <= 5)) {
			findings.push(`${task.id}: repeat ${JSON.stringify(task.repeat)} must be an integer from 1 to 5`);
		}
		const proving = [...downstream(task.id)].map((id) => nodesById.get(id));
		for (const command of task.expect_red ?? []) {
			if (layerEntry(command)) continue;
			if (task.verification.includes(command)) {
				findings.push(`${task.id}: expect_red "${command}" is also in the task's own verification, so it cannot be both red and green`);
			}
			if (!proving.some((other) => other.verification.includes(command))) {
				findings.push(
					`${task.id}: expect_red "${command}" is never proven green: no task that depends on ${task.id} runs it in its verification`,
				);
			}
		}
	}
	return findings;
}

// Checks the graph built from a spec:
// - each owner is an agent in aria.config.json, each dependency exists, and
//   there is no cycle;
// - each task's allowed_paths lie inside its owner's territory;
// - two tasks of different owners with no dependency between them, in either
//   direction, do not write overlapping paths (they would race; serialize
//   them or let one freeze the contract first). Tasks of the same owner always
//   run one at a time, so they never race.
export function graphFindings(graph, config) {
	const findings = [];
	const territories = ownerTerritories(config);
	const nodesById = new Map(graph.tasks.map((task) => [task.id, task]));

	for (const task of graph.tasks) {
		const territory = Object.hasOwn(territories, task.owner) ? territories[task.owner] : null;
		const isLead = task.owner === LEAD;
		if (!territory && !isLead) {
			findings.push(`${task.id}: owner "${task.owner}" is not an agent in aria.config.json`);
		}
		findings.push(...(task.ownerProblems ?? []));
		findings.push(...allowsShortcutsProblems(task));
		for (const dependency of task.depends_on) {
			if (!nodesById.has(dependency)) {
				findings.push(`${task.id}: depends on "${dependency}", which is not in the graph`);
			}
		}
		if (territory && !isLead) {
			for (const path of task.allowed_paths) {
				if (path.startsWith("!")) continue;
				if (!pathFitsTerritory(path, territory)) {
					findings.push(`${task.id}: allowed path "${path}" is outside the territory of "${task.owner}"`);
				}
			}
		}
	}

	// `modifies_protected` (spec 0020, R6.3): each entry is an exact, normalised
	// file the task may write and that `tests.protected` covers, so the plan the
	// owner approves shows what it exempts and nothing wider.
	const protectedPatterns = config.tests?.protected ?? [];
	for (const task of graph.tasks) {
		for (const entry of task.modifies_protected ?? []) {
			if (entry.startsWith("!") || entry.includes("*") || unnormalisedPath(entry)) {
				findings.push(
					`${task.id}: modifies_protected "${entry}" must be an exact file path, normalised and relative to the repository (no *, no leading !, no .. segment)`,
				);
				continue;
			}
			if (!pathFitsTerritory(entry, task.allowed_paths)) {
				findings.push(`${task.id}: modifies_protected "${entry}" is outside the task's allowed_paths`);
			}
			if (!pathIsProtected(entry, protectedPatterns)) {
				findings.push(`${task.id}: modifies_protected "${entry}" matches no pattern of tests.protected`);
			}
		}
	}

	findings.push(...redAndRepeatFindings(graph, nodesById));

	// Spec 0022: the baseline, the command, the keys and the cases of a
	// `differential` (R1.2 to R1.4), and a harness the task itself could change
	// (R1.18). The same function `aria run create` calls on the plan.
	for (const task of graph.tasks) {
		if ("differential" in task) {
			findings.push(...differentialProblems(task, nodesById, task.differentialProblems ?? []));
		}
	}

	// Spec 0032: the QA driver (R1.2, R1.3, R1.7, R1.10). `graphProblems`
	// refuses the same list, so such a plan is never created.
	findings.push(...(graph.qa?.problems ?? []));

	const cycle = findCycle(nodesById);
	if (cycle) findings.push(`dependency cycle: ${cycle.join(" → ")}`);

	const dependsOn = (fromId, toId, seen = new Set()) => {
		if (fromId === toId) return true;
		if (seen.has(fromId)) return false;
		seen.add(fromId);
		return (nodesById.get(fromId)?.depends_on ?? []).some((dependency) =>
			dependsOn(dependency, toId, seen),
		);
	};
	for (let i = 0; i < graph.tasks.length; i += 1) {
		for (let j = i + 1; j < graph.tasks.length; j += 1) {
			const a = graph.tasks[i];
			const b = graph.tasks[j];
			if (a.owner === b.owner) continue;
			if (dependsOn(a.id, b.id) || dependsOn(b.id, a.id)) continue;
			const overlap = a.allowed_paths.some((pathA) =>
				b.allowed_paths.some((pathB) => globsOverlap(pathA, pathB)),
			);
			if (overlap) {
				findings.push(
					`${a.id} and ${b.id} do not depend on each other but write overlapping paths; serialize them or add a predecessor that freezes the contract`,
				);
			}
		}
	}
	return findings;
}

// --- Plan feasibility (spec 0024) ------------------------------------------------

// The rules block a spec that can still be planned. For any other status the
// same text is information, so closed specs keep validating clean.
function byStatus(category, lines) {
	const open = category === "Draft" || category === "Approved";
	return open ? { findings: lines, info: [] } : { findings: [], info: lines };
}

const GIT_REF = /^(origin\/|refs\/)|^HEAD([~^].*)?$/;

// R1: a command that names a git ref, which the snapshot cannot resolve. It
// splits on whitespace itself: `parseVerificationCommand` refuses `~` and `^`.
export function snapshotFindings(graph, category) {
	const lines = [];
	for (const task of graph.tasks) {
		for (const command of [...task.verification, ...(task.expect_red ?? [])]) {
			const ref = command.trim().split(/\s+/).slice(1).find((token) => GIT_REF.test(token));
			if (ref !== undefined) {
				lines.push(`${task.id}: "${command}" names the git ref ${ref}; checks run in a snapshot with no git repository`);
			}
		}
	}
	return byStatus(category, lines);
}

// R1 for `validate spec` and the gate, which start from the spec and not from a
// graph. A graph that cannot be built is reported on that spec, by its status
// as the rules are, so the other specs are still checked. A Superseded spec and
// one without tasks.md have no graph to check.
export function specSnapshotFindings(specsDir, name, config) {
	const category = specCategory(specsDir, name);
	if (category === "Superseded" || !existsSync(join(specsDir, name, "tasks.md"))) return { findings: [], info: [] };
	const inSpec = (line) => `${name}/tasks.md: ${line}`;
	let graph;
	try {
		graph = buildExecutionGraph(specsDir, name, config);
	} catch (error) {
		return byStatus(category, [inSpec(`the execution graph cannot be built: ${error.message}`)]);
	}
	const { findings, info } = snapshotFindings(graph, category);
	return { findings: findings.map(inSpec), info: info.map(inSpec) };
}

const WORKFLOWS_DIR = ".github/workflows/";

// The path of a spec's plan, as `allowed_paths` spells paths: relative to the
// repository and normalised.
export function planPath(config, name) {
	return posix.join(config.specs.dir, name, "tasks.md");
}

// R2 and R3. Both compare with case folded, as the territory check does.
export function planRuleFindings(graph, category, tasksPath) {
	const lines = [];
	const plan = foldCase(tasksPath);
	for (const task of graph.tasks) {
		const positives = task.allowed_paths.filter((path) => !path.startsWith("!"));
		const exclusions = task.allowed_paths.filter((path) => path.startsWith("!")).map(foldCase);

		// R2: a workflow is read by tests the task does not own.
		const workflow = positives.find((path) => globsOverlap(foldCase(path), `${WORKFLOWS_DIR}**`));
		// Only a glob takes the directory out: without `**` an exclusion names one file.
		const globs = exclusions.filter((path) => path.includes("**"));
		const excluded = !pathFitsTerritory(WORKFLOWS_DIR, ["**", ...globs]);
		if (workflow !== undefined && !excluded && !task.verification.some((command) => command.trim() === "npm test")) {
			lines.push(`${task.id}: writes ${workflow} but its verification does not run npm test`);
		}

		// R3: only the Lead may change the plan the owner approves.
		if (task.owner === LEAD) continue;
		for (const path of positives) {
			if (pathFitsTerritory(plan, [foldCase(path), ...exclusions])) {
				lines.push(`${task.id}: ${path} lets ${task.owner} edit this spec's tasks.md`);
			}
		}
	}
	return byStatus(category, lines);
}

// --- Handoff ---------------------------------------------------------------------

// The JSON a worker returns when it finishes a task.
export const HANDOFF_FIELDS = [
	"agent",
	"task",
	"status",
	"requirements",
	"changed_files",
	"verification",
	"findings",
	"blocked_by",
	"next",
];
export const HANDOFF_STATUSES = ["completed", "failed", "blocked"];
const FAILURE_FIELDS = ["requirement", "owner", "expected", "observed", "reproduction"];
// Spec 0031 (R3.1): what a finding means. Optional.
export const FINDING_BUCKETS = ["BUG", "SPEC", "INTENDED", "UPSTREAM"];

export function handoffShapeFindings(handoff) {
	const findings = [];
	if (typeof handoff !== "object" || handoff === null || Array.isArray(handoff)) {
		return ["the handoff must be a JSON object"];
	}
	for (const field of HANDOFF_FIELDS) {
		if (!(field in handoff)) findings.push(`required field "${field}" is missing`);
	}
	if ("status" in handoff && !HANDOFF_STATUSES.includes(handoff.status)) {
		findings.push(`status "${handoff.status}" is not one of ${HANDOFF_STATUSES.join(", ")}`);
	}
	if (!Array.isArray(handoff.changed_files)) {
		findings.push('"changed_files" must be an array, even when empty');
	}
	if (handoff.status === "failed") {
		const items = Array.isArray(handoff.findings) ? handoff.findings : [];
		if (items.length === 0) {
			findings.push('status "failed" needs at least one finding with an observable reproduction');
		}
		items.forEach((item, index) => {
			for (const field of FAILURE_FIELDS) {
				if (!(field in (item ?? {}))) findings.push(`findings[${index}] has no "${field}"`);
			}
		});
	}
	// Spec 0031 (R3.1): whatever the status. The value is never repeated back.
	if (Array.isArray(handoff.findings)) {
		handoff.findings.forEach((item, index) => {
			if (item !== null && typeof item === "object" && item.bucket !== undefined && !FINDING_BUCKETS.includes(item.bucket)) {
				findings.push(`findings[${index}] "bucket" is not one of ${FINDING_BUCKETS.join(", ")}`);
			}
		});
	}
	// Spec 0022 (R4.1, R4.2, R5.1): two optional fields, read when present. A
	// finding names the field and an entry's position, never what the worker wrote.
	if (handoff.understood !== undefined) {
		const understood = handoff.understood;
		if (typeof understood !== "object" || understood === null || Array.isArray(understood)) {
			findings.push('"understood" must be an object that maps each R#.# to one sentence');
		} else {
			Object.values(understood).forEach((sentence, index) => {
				if (!nonEmptyText(sentence)) findings.push(`understood entry ${index + 1} must be a non-empty sentence`);
			});
		}
	}
	if (handoff.plausible_wrong !== undefined) {
		if (!Array.isArray(handoff.plausible_wrong)) {
			findings.push('"plausible_wrong" must be a list of objects with requirement, implementation and caught_by');
		} else {
			handoff.plausible_wrong.forEach((entry, index) => {
				if (!wellFormedPlausible(entry)) {
					findings.push(`plausible_wrong entry ${index + 1} needs the non-empty strings requirement, implementation and caught_by`);
				}
			});
		}
	}
	return findings;
}

const nonEmptyText = (value) => typeof value === "string" && value.trim() !== "";

function wellFormedPlausible(entry) {
	return (
		entry !== null &&
		typeof entry === "object" &&
		!Array.isArray(entry) &&
		["requirement", "implementation", "caught_by"].every((key) => nonEmptyText(entry[key]))
	);
}

// The coverage of a completed write task's handoff (spec 0022, R4.3, R5.2): an
// `understood` sentence for each requirement the task cites and for no other,
// and, for a task with `expect_red`, a plausible wrong implementation for each
// one. `task` is a node of the graph or of the approved plan. A reason names
// only `R#.#` ids taken from the node, or an entry's position (SEC-0022-P19);
// `aria run accept` prefixes it with `handoff incomplete: `.
export function handoffCoverageProblems(handoff, task) {
	const cited = [...(task.requirements ?? [])];
	const writes = (task.allowed_paths ?? []).some((path) => !path.startsWith("!"));
	if (!writes) return [];
	const problems = [];
	const understood = handoff.understood;
	const isMap = typeof understood === "object" && understood !== null && !Array.isArray(understood);
	if (understood !== undefined && !isMap) problems.push("understood is not an object that maps each requirement to a sentence");
	const keys = isMap ? Object.keys(understood) : [];
	const allowed = new Set(cited);
	keys.forEach((key, index) => {
		if (!allowed.has(key)) problems.push(`understood entry ${index + 1} is for a requirement the task does not cite`);
		else if (!nonEmptyText(understood[key])) problems.push(`understood entry ${index + 1} is not a non-empty sentence`);
	});
	for (const requirement of cited) {
		if (!keys.includes(requirement)) problems.push(`no understood entry for ${requirement}`);
	}
	if ((task.expect_red ?? []).length > 0) {
		const entries = Array.isArray(handoff.plausible_wrong) ? handoff.plausible_wrong : [];
		for (const requirement of cited) {
			const covered = entries.some((entry) => wellFormedPlausible(entry) && entry.requirement === requirement);
			if (!covered) problems.push(`no plausible wrong implementation for ${requirement}`);
		}
	}
	return problems;
}

// The owner comes from the graph, never from the payload, and every changed
// file must lie inside the task's allowed_paths.
export function handoffOwnershipFindings(handoff, graph) {
	const task = graph.tasks.find((candidate) => candidate.id === handoff.task);
	if (!task) return [`task "${handoff.task}" is not in the graph of ${graph.specId}`];
	const findings = [];
	if (handoff.agent && handoff.agent !== task.owner) {
		findings.push(
			`handoff.agent ("${handoff.agent}") differs from the task's owner in the graph ("${task.owner}")`,
		);
	}
	for (const file of Array.isArray(handoff.changed_files) ? handoff.changed_files : []) {
		if (!pathFitsTerritory(file, task.allowed_paths)) {
			findings.push(
				`changed file "${file}" is outside the allowed_paths of ${task.id} (${task.allowed_paths.join(", ") || "none"})`,
			);
		}
	}
	// Spec 0022 (R4.3, R5.2): what a completed handoff of a write task must hold.
	if (handoff.status === "completed") {
		for (const problem of handoffCoverageProblems(handoff, task)) findings.push(`handoff incomplete: ${problem}`);
	}
	return findings;
}

// --- Citations (spec 0031, R3.2) ---------------------------------------------

const CRITERION_CITATION = /^(?:(\d{4}) )?(R\d+\.\d+)$/;

// The entry of `path` itself in the commit, taken literally, or null. A path
// outside the repository makes git fail, which is null too.
function treeEntryAt(root, tree, path) {
	try {
		const output = hardenedGit(root, ["ls-tree", "-z", tree, "--", path], { env: { GIT_LITERAL_PATHSPECS: "1" } });
		const entries = output.split("\0").filter(Boolean);
		if (entries.length !== 1) return null;
		const tab = entries[0].indexOf("\t");
		if (entries[0].slice(tab + 1) !== path) return null;
		const [mode, type, oid] = entries[0].slice(0, tab).split(" ");
		return { mode, type, oid };
	} catch {
		return null;
	}
}

// A file that is neither a link nor a directory nor a submodule.
const isRegularFile = (entry) => entry?.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");

// The `requirements.md` of the one spec directory of the commit that `named`
// takes, or null.
function committedRequirements(root, tree, specsDir, named) {
	const base = posix.join(specsDir, "/");
	let listed;
	try {
		listed = hardenedGit(root, ["ls-tree", "-d", "-z", "--name-only", tree, "--", base], {
			env: { GIT_LITERAL_PATHSPECS: "1" },
		});
	} catch {
		return null;
	}
	const matches = listed.split("\0").filter((path) => path !== "" && named(posix.basename(path)));
	if (matches.length !== 1) return null;
	const entry = treeEntryAt(root, tree, `${matches[0]}/requirements.md`);
	if (!isRegularFile(entry)) return null;
	return hardenedGit(root, ["cat-file", "blob", entry.oid]);
}

function citationResolves(root, { tree, specsDir, spec }, citation) {
	if (typeof citation !== "string" || citation === "" || citation.includes("\0")) return false;
	const criterion = CRITERION_CITATION.exec(citation);
	if (!criterion) return isRegularFile(treeEntryAt(root, tree, citation));
	const [, number, id] = criterion;
	const source = committedRequirements(root, tree, specsDir, (name) =>
		number === undefined ? name === spec : name.startsWith(`${number}-`),
	);
	return source !== null && definedRequirements(source).has(id);
}

// An `INTENDED` finding that nothing committed backs is a `BUG`, whatever the
// handoff's status. `tree` is the commit read, `null` when there is none.
export function citationFindings(root, handoff, { tree, specsDir, spec }) {
	const items = Array.isArray(handoff?.findings) ? handoff.findings : [];
	return items.flatMap((item, index) => {
		if (item?.bucket !== "INTENDED") return [];
		if (tree !== null && citationResolves(root, { tree, specsDir, spec }, item.citation)) return [];
		return [`findings[${index}] is INTENDED with no citation that resolves in the commit: treated as BUG`];
	});
}

// --- Run -------------------------------------------------------------------------

// Integrity of `.aria/runs/<run-id>/`: manifest shape and version, readable
// event lines, and an approval tied to an existing human event and to a plan
// that was actually presented. An invalid run is a recoverable block, never a
// success.
export function runFindings(root, runId) {
	if (!RUN_ID_PATTERN.test(runId)) return [`"${runId}" is not a run id`];
	const dir = join(runsDir(root), runId);
	const manifestPath = join(dir, "manifest.json");
	if (!existsSync(manifestPath)) return ["manifest.json is missing"];
	let manifest;
	try {
		manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	} catch {
		return ["manifest.json is not valid JSON"];
	}
	const findings = [...manifestProblems(manifest)];
	if (manifest.run_id !== runId) findings.push("manifest.run_id does not match the directory");
	const { entries, invalidLines } = readJsonl(join(dir, "events.jsonl"));
	if (invalidLines > 0) findings.push(`${invalidLines} invalid line(s) in events.jsonl`);
	if (!entries.some((event) => event.type === "created")) {
		findings.push('events.jsonl has no "created" event');
	}
	if (manifest.approval && manifest.run_id === runId) {
		findings.push(...approvalProvenanceProblems(root, manifest));
	}
	return findings;
}

export function listRunIds(root) {
	const dir = runsDir(root);
	return existsSync(dir) ? readdirSync(dir).sort() : [];
}
