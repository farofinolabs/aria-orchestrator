// Shared parsing of `<specs>/NNNN-slug/{requirements,design,tasks}.md`.
// Pure reads: nothing here writes a file.
//
// Headings are recognised in English and in Portuguese, the two prompt
// locales the plugin supports.

export const STATUS_CATEGORIES = ["Draft", "Approved", "Implemented", "Superseded"];

const REQUIREMENT_RANGE_PATTERN = /R(\d+)\.(\d+)(?:\s*[–-]\s*R?(\d+)\.(\d+))?/g;
const TASK_START_PATTERN = /^-\s+\[([ xX])\]\s+\*\*(T\d+|TN)\b/;
const HEADING_PATTERN = /^#{1,6}\s/;
const OWNER_PATTERN = /\(`([a-zA-Z][a-zA-Z0-9_-]*)`\)/;
const TASK_META_FENCE_START = /^```ya?ml\s+task-meta\s*$/;
const TASK_META_FENCE_END = /^```\s*$/;
const DEPENDENCY_GRAPH_HEADING = /^##\s+(Dependency graph|Grafo de depend[eê]ncias)/i;
const MANUAL_SECTION_HEADING =
	/^##\s+(Manual\/external verification|Verifica[cç][aã]o manual\/externa)/i;

export function extractHeader(source) {
	const head = source.split("\n").slice(0, 12).join("\n");
	const idMatch = head.match(/\*\*Spec ID:\*\*\s*(\S+)/);
	const statusMatch = head.match(/\*\*Status:\*\*\s*(.+)/);
	const statusText = statusMatch ? statusMatch[1].trim() : null;
	const category = statusText
		? STATUS_CATEGORIES.find((c) => statusText.startsWith(c))
		: null;
	return { id: idMatch ? idMatch[1] : null, statusText, category };
}

// `R1.2`, `R1.2–R1.4` and `R1.2-1.4` all expand to the individual ids.
export function expandRequirementTokens(text) {
	const tokens = new Set();
	let match;
	REQUIREMENT_RANGE_PATTERN.lastIndex = 0;
	while ((match = REQUIREMENT_RANGE_PATTERN.exec(text)) !== null) {
		const [, story, fromMinor, , toMinor] = match;
		const from = Number(fromMinor);
		const to = toMinor !== undefined ? Number(toMinor) : from;
		for (let minor = from; minor <= to; minor += 1) {
			tokens.add(`R${story}.${minor}`);
		}
	}
	return tokens;
}

export function definedRequirements(requirementsSource) {
	const defined = new Set();
	for (const line of requirementsSource.split("\n")) {
		const match = line.match(/^-\s+\*\*(R\d+\.\d+)\*\*/);
		if (match) defined.add(match[1]);
	}
	return defined;
}

// --- The `differential` block of task-meta (spec 0022, R1.1, R1.16) ---------------
//
// The one nested form of the format. It opens at a line that holds only
// `differential:` (indented with spaces) and closes at the first line indented
// at or above that level. Inside, keys sit two columns deeper, `- case:` items
// four, and the item's `reason:` six. A line the format does not define becomes
// a problem, named by its position; the parser never guesses where the block
// ends and never lets a key of the block out.
const DIFFERENTIAL_OPENER = /^( *)differential:\s*$/;
const DIFFERENTIAL_KEYS = ["command", "baseline", "approved"];
export const DIFFERENTIAL_CASE_PATTERN = /^[A-Za-z0-9._:/-]{1,200}$/;

// A plain scalar, or a double-quoted JSON string; null when the quotes are bad.
function differentialScalar(text) {
	const value = text.trim();
	if (!value.startsWith('"')) return value;
	try {
		const parsed = JSON.parse(value);
		return typeof parsed === "string" ? parsed : null;
	} catch {
		return null;
	}
}

function parseDifferentialBlock(body, indent) {
	const block = {};
	const problems = [];
	let entry = null;
	let inApproved = false;
	body.forEach((rawLine, index) => {
		const position = index + 1;
		const undefinedLine = () => {
			problems.push(`line ${position} of the block has an indentation or key the format does not define`);
		};
		const leading = rawLine.match(/^[ \t]*/)[0];
		if (leading.includes("\t")) return undefinedLine();
		const depth = leading.length - indent;
		const text = rawLine.trim();
		if (depth === 2) {
			entry = null;
			inApproved = false;
			const match = text.match(/^([A-Za-z_]+):\s*(.*)$/);
			if (!match || !DIFFERENTIAL_KEYS.includes(match[1])) return undefinedLine();
			const [, key, rest] = match;
			if (Object.hasOwn(block, key)) {
				problems.push(`the key ${key} is written twice`);
				return;
			}
			if (key === "approved") {
				if (rest !== "" && rest.trim() !== "[]") return undefinedLine();
				block.approved = [];
				inApproved = true;
				return;
			}
			const value = differentialScalar(rest);
			if (value === null) return undefinedLine();
			block[key] = value;
			return;
		}
		if (depth === 4 && inApproved) {
			const match = text.match(/^- case:\s*(.*)$/);
			const value = match ? differentialScalar(match[1]) : null;
			if (value === null) return undefinedLine();
			entry = { case: value };
			block.approved.push(entry);
			return;
		}
		if (depth === 6 && entry !== null) {
			const match = text.match(/^reason:\s*(.*)$/);
			const value = match && !Object.hasOwn(entry, "reason") ? differentialScalar(match[1]) : null;
			if (value === null) return undefinedLine();
			entry.reason = value;
			return;
		}
		undefinedLine();
	});
	if (problems.length > 0) block.problems = problems;
	return block;
}

// Takes the `differential` blocks out of the task-meta lines. What is left goes
// through the parser below exactly as it did before the block existed.
function splitDifferential(lines) {
	const rest = [];
	let found = null;
	for (let index = 0; index < lines.length; index += 1) {
		const opener = lines[index].match(DIFFERENTIAL_OPENER);
		if (!opener) {
			rest.push(lines[index]);
			continue;
		}
		const body = [];
		let next = index + 1;
		for (; next < lines.length; next += 1) {
			const line = lines[next];
			if (!line.trim()) continue;
			const leading = line.match(/^[ \t]*/)[0];
			if (!leading.includes("\t") && leading.length <= opener[1].length) break;
			body.push(line);
		}
		const block = parseDifferentialBlock(body, opener[1].length);
		if (found === null) {
			found = block;
		} else {
			found.problems = [...(found.problems ?? []), "differential is written twice"];
		}
		index = next - 1;
	}
	return { rest, differential: found };
}

// One normaliser for `differential`, used by the graph and the plan node. It
// returns the block with every key present (`approved` defaults to an empty
// list) and the problems, as text that names no value the block holds.
export function normalizeDifferential(raw) {
	const problems = [];
	const isBlock = raw !== null && typeof raw === "object" && !Array.isArray(raw);
	if (!isBlock) problems.push("must be a block with the keys command, baseline and approved");
	const text = (value) => (typeof value === "string" ? value : "");
	if (isBlock && Array.isArray(raw.problems)) {
		for (const problem of raw.problems) if (typeof problem === "string") problems.push(problem);
	}
	const command = text(isBlock ? raw.command : "");
	if (command.trim() === "") problems.push("has no command");
	const baseline = text(isBlock ? raw.baseline : "");
	if (baseline.trim() === "") problems.push("has no baseline");
	const entries = isBlock && Array.isArray(raw.approved) ? raw.approved : [];
	const seen = new Set();
	const approved = entries.map((item, index) => {
		const entryCase = text(item?.case);
		const reason = text(item?.reason);
		const position = `approved entry ${index + 1}`;
		if (entryCase === "") problems.push(`${position} has an empty case`);
		else if (!DIFFERENTIAL_CASE_PATTERN.test(entryCase)) problems.push(`${position} has a case outside ^[A-Za-z0-9._:/-]{1,200}$`);
		else if (seen.has(entryCase)) problems.push(`${position} repeats the case of an earlier entry`);
		seen.add(entryCase);
		if (reason.trim() === "") problems.push(`${position} has an empty reason`);
		return { case: entryCase, reason };
	});
	return { differential: { command, baseline, approved }, problems };
}

// Minimal parser for the ```yaml task-meta block. Not a general YAML parser:
// only scalars, inline lists (`[a, b]`) and one `- item` per line, plus the one
// nested `differential` block above.
function parseTaskMetaBlock(allLines) {
	const { rest: lines, differential } = splitDifferential(allLines);
	const meta = parseFlatTaskMeta(lines);
	if (differential !== null) {
		if (Object.hasOwn(meta, "differential")) {
			differential.problems = [...(differential.problems ?? []), "differential is written twice"];
		}
		meta.differential = differential;
	}
	return meta;
}

function parseFlatTaskMeta(lines) {
	const meta = {};
	let currentKey = null;
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) continue;
		const keyMatch = line.match(/^([a-z_]+):\s*(.*)$/);
		if (keyMatch) {
			const [, key, rest] = keyMatch;
			currentKey = key;
			if (rest) {
				const inline = rest.match(/^\[(.*)\]$/);
				meta[key] = inline
					? inline[1]
							.split(",")
							.map((s) => s.trim())
							.filter(Boolean)
					: rest.trim();
			} else {
				meta[key] = []; // items follow on the next lines, as `- item`
			}
			continue;
		}
		const itemMatch = line.match(/^-\s+(.+)$/);
		if (itemMatch && currentKey) {
			if (!Array.isArray(meta[currentKey])) meta[currentKey] = [];
			meta[currentKey].push(itemMatch[1].trim());
		}
	}
	return meta;
}

// --- The `qa-meta` block (spec 0032) --------------------------------------------

// Any fence whose info string names qa-meta opens the block, so a mistyped
// opener is reported and never drops the driver in silence.
const QA_META_OPENER = /^([ \t]*)(`{3,}|~{3,})[ \t]*[\w-]*[ \t]*qa-meta\b[^`]*$/;
const QA_META_EXACT = /^[ \t]*```ya?ml\s+qa-meta\s*$/;

// Takes the qa-meta blocks out of a tasks.md: their lines are neither task
// text nor graph. A block with no closing fence stays, so it swallows no task.
export function splitQaMeta(source) {
	const lines = source.split("\n");
	const rest = [];
	const blocks = [];
	for (let index = 0; index < lines.length; index += 1) {
		const opener = lines[index].trimEnd().match(QA_META_OPENER);
		if (!opener) {
			rest.push(lines[index]);
			continue;
		}
		const [, indent, fence] = opener;
		let end = index + 1;
		while (end < lines.length) {
			const text = lines[end].trim();
			if (text.startsWith(fence) && text === fence[0].repeat(text.length)) break;
			end += 1;
		}
		const closed = end < lines.length;
		blocks.push({
			body: lines.slice(index + 1, end),
			indent: indent.length,
			wellOpened: QA_META_EXACT.test(lines[index].trimEnd()),
			closed,
		});
		if (closed) index = end;
		else rest.push(lines[index]);
	}
	return { rest: rest.join("\n"), blocks };
}

// Each task is a block, from its `- [ ] **T#** ...` line to the next task or
// heading: requirement ids may be cited in prose inside the block, not only
// after an arrow on the first line.
export function parseTaskBlocks(tasksSource) {
	const lines = splitQaMeta(tasksSource).rest.split("\n");
	const tasks = [];
	const manualExceptions = new Set();
	let current = null; // { id, done, textLines, taskMetaLines, inTaskMeta }
	let inManualSection = false;

	const flush = () => {
		if (!current) return;
		const bodyText = current.textLines.join("\n");
		const taskMeta = current.taskMetaLines.length
			? parseTaskMetaBlock(current.taskMetaLines)
			: null;
		tasks.push({
			id: current.id,
			done: current.done,
			owner: taskMeta?.owner ?? (bodyText.match(OWNER_PATTERN) || [])[1] ?? null,
			requirements: expandRequirementTokens(bodyText),
			taskMeta,
			bodyText,
		});
		current = null;
	};

	for (const line of lines) {
		if (MANUAL_SECTION_HEADING.test(line)) {
			flush();
			inManualSection = true;
			continue;
		}
		if (inManualSection) {
			if (HEADING_PATTERN.test(line)) {
				inManualSection = false;
			} else {
				for (const token of expandRequirementTokens(line)) manualExceptions.add(token);
				continue;
			}
		}

		if (current) {
			if (current.inTaskMeta) {
				if (TASK_META_FENCE_END.test(line.trim())) {
					current.inTaskMeta = false;
				} else {
					current.taskMetaLines.push(line);
				}
				continue;
			}
			if (TASK_META_FENCE_START.test(line.trim())) {
				current.inTaskMeta = true;
				continue;
			}
		}

		const taskStart = line.match(TASK_START_PATTERN);
		if (taskStart) {
			flush();
			current = {
				id: taskStart[2],
				done: /[xX]/.test(taskStart[1]),
				textLines: [line],
				taskMetaLines: [],
				inTaskMeta: false,
			};
			continue;
		}
		if (HEADING_PATTERN.test(line)) {
			flush();
			continue;
		}
		if (current) current.textLines.push(line);
	}
	flush();

	return { tasks, manualExceptions };
}

// Best effort: reads the fenced block under `## Dependency graph` (or its
// Portuguese heading), if present, and returns explicit edges — arrows
// (`──►`/`-->`) and a one-level tree (`├──`/`└──`). A merge drawn as a box,
// with no `T#` on the connector line, is not reconstructed; such a task needs
// `depends_on` in its task-meta block.
export function parseDependencyGraphSection(tasksSource) {
	const lines = splitQaMeta(tasksSource).rest.split("\n");
	const start = lines.findIndex((l) => DEPENDENCY_GRAPH_HEADING.test(l));
	if (start === -1) return null;

	// Only the fenced block counts; prose after it, before the next heading,
	// is not part of the graph even when it cites `T#`.
	let fenceStart = -1;
	let fenceEnd = -1;
	for (let i = start + 1; i < lines.length; i += 1) {
		if (HEADING_PATTERN.test(lines[i])) break;
		if (/^```/.test(lines[i].trim())) {
			if (fenceStart === -1) {
				fenceStart = i;
			} else {
				fenceEnd = i;
				break;
			}
		}
	}
	if (fenceStart === -1 || fenceEnd === -1) return null;
	const block = lines.slice(fenceStart + 1, fenceEnd);
	const edges = new Map(); // taskId -> Set(dependsOn)
	const addEdge = (child, parent) => {
		if (!child || !parent || child === parent) return;
		if (!edges.has(child)) edges.set(child, new Set());
		edges.get(child).add(parent);
	};

	let currentRoot = null;
	for (const rawLine of block) {
		const ids = rawLine.match(/T(?:\d+|N(?![A-Za-z0-9]))/g);
		if (!ids || ids.length === 0) continue;

		if (ids.length > 1) {
			for (let i = 1; i < ids.length; i += 1) addEdge(ids[i], ids[i - 1]);
		}

		const isTreeChild = /^[\s│]*[├└]──/.test(rawLine);
		if (isTreeChild) {
			addEdge(ids[0], currentRoot);
			continue;
		}
		if (ids.length === 1) {
			currentRoot = ids[0];
		}
	}

	const result = {};
	for (const [child, parents] of edges) result[child] = [...parents];
	return result;
}
