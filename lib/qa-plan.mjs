// The QA driver of a plan (spec 0032): the `yaml qa-meta` block of tasks.md,
// parsed strictly and checked against the spec, the graph and the journeys
// registry. Pure reads: nothing here writes a file. The execution graph calls
// it, so `validate graph` and `run create` refuse the same things.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { definedRequirements, splitQaMeta } from "./spec-parsing.mjs";

export const DEFAULT_JOURNEYS = "e2e/JOURNEYS.md";
export const QA_STEPS = ["start", "observe", "stop"];
export const BROWSER_TOOL_PATTERN = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)$/;
// Design 2: a floor, matched against the tool part with case folded.
export const FORBIDDEN_TOOL_WORDS = [
	"evaluate",
	"run_code",
	"javascript",
	"script",
	"upload",
	"file",
	"install",
	"drop",
	"exec",
	"eval",
	"sql",
	"shell",
	"command",
	"terminal",
	"delete",
	"write",
];

const LIST_KEYS = ["steps", "browser_tools", "scenarios", "hosts", "not_observable", "fix_tasks"];
const KEYS = [...LIST_KEYS, "test_task"];
const REQUIRED_KEYS = ["steps", "scenarios", "test_task", "fix_tasks"];
const TASK_ID = /^(?:T\d+|TN)$/;
const HOST_PATTERN = /^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/;
// Control and bidi characters could hide part of what the owner approves.
const HIDDEN_CHARACTER = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

// One list item of the block into the driver, or the reason it is not one.
const ITEM_READERS = {
	steps(driver, text) {
		const match = text.match(/^([a-z]+):\s*(\S.*)$/);
		if (!match || !QA_STEPS.includes(match[1])) return `a step is "- ${QA_STEPS.join("|")}: <command>"`;
		if (Object.hasOwn(driver.steps, match[1])) return `the step ${match[1]} is written twice`;
		driver.steps[match[1]] = match[2];
		return null;
	},
	browser_tools(driver, text) {
		if (driver.browser_tools.includes(text)) return `browser_tools: "${text}" is written twice`;
		driver.browser_tools.push(text);
		return null;
	},
	scenarios(driver, text) {
		const match = text.match(/^(S\d+):\s*(R\d+\.\d+|J\d+)\s*\|\s*(\S.*)$/);
		if (!match) return 'a scenario is "- S<n>: <R#.# or J#> | <expected text>"';
		const [, id, criterion, expected] = match;
		if (driver.scenarios.some((scenario) => scenario.id === id)) return `the scenario ${id} is written twice`;
		driver.scenarios.push({ id, criterion, expected });
		return null;
	},
	hosts(driver, text) {
		if (!HOST_PATTERN.test(text)) return `hosts: "${text}" is not a lower-case host name with no scheme, port or path`;
		if (driver.hosts.includes(text)) return `hosts: "${text}" is written twice`;
		driver.hosts.push(text);
		return null;
	},
	not_observable(driver, text) {
		const match = text.match(/^(R\d+\.\d+):\s*(\S.*)$/);
		if (!match) return `not_observable is "- <R#.#>: <reason>", with a reason (found "${text}")`;
		const [, criterion, reason] = match;
		if (driver.not_observable.some((entry) => entry.criterion === criterion)) return `not_observable: ${criterion} is written twice`;
		driver.not_observable.push({ criterion, reason });
		return null;
	},
	fix_tasks(driver, text) {
		if (!TASK_ID.test(text)) return `fix_tasks: "${text}" is not a task id`;
		driver.fix_tasks.push(text);
		return null;
	},
};

// The lines of one block. A line the format does not define is a problem,
// never a guess.
function parseBlock({ body, indent }) {
	const driver = {
		steps: {},
		browser_tools: [],
		scenarios: [],
		hosts: [],
		not_observable: [],
		test_task: null,
		fix_tasks: [],
	};
	const problems = [];
	const seen = new Set();
	let list = null;
	body.forEach((rawLine, index) => {
		const refuse = (reason) => problems.push(`qa-meta line ${index + 1}: ${reason}`);
		const line = rawLine.trimEnd();
		if (line === "") return;
		const leading = line.match(/^[ \t]*/)[0];
		const text = line.slice(leading.length);
		if (leading.includes("\t") || HIDDEN_CHARACTER.test(text)) return refuse("a tab or a control character");
		const depth = leading.length - indent;
		if (depth === 0) {
			list = null;
			const match = text.match(/^([a-z_]+):\s*(.*)$/);
			if (!match || !KEYS.includes(match[1])) return refuse(`not a key of the format: "${text}"`);
			const [, key, rest] = match;
			if (seen.has(key)) return refuse(`the key ${key} is written twice`);
			seen.add(key);
			if (key === "test_task") {
				if (!TASK_ID.test(rest)) return refuse(`test_task: "${rest}" is not a task id`);
				driver.test_task = rest;
				return;
			}
			if (rest === "") {
				list = key;
				return;
			}
			const inline = key === "fix_tasks" ? rest.match(/^\[(.*)\]$/) : null;
			if (inline) {
				for (const item of inline[1].split(",").map((value) => value.trim()).filter(Boolean)) {
					const reason = ITEM_READERS.fix_tasks(driver, item);
					if (reason) refuse(reason);
				}
				return;
			}
			if (rest !== "[]") return refuse(`${key} takes its items on the following lines, or []`);
			return;
		}
		const item = depth === 2 && list !== null ? text.match(/^-\s+(\S.*)$/) : null;
		if (!item) return refuse("an indentation or line the format does not define");
		const reason = ITEM_READERS[list](driver, item[1]);
		if (reason) refuse(reason);
	});
	for (const key of REQUIRED_KEYS) {
		if (!seen.has(key)) problems.push(`qa-meta: the key ${key} is missing`);
	}
	return { driver, problems };
}

// The driving commands of a registry: the text of each code span in an item of
// `## Driving the app`. An item with no code span counts as `none yet`.
export function drivingCommands(source) {
	const items = [];
	let inSection = false;
	let inFence = false;
	let inItem = false;
	for (const line of source.split("\n")) {
		if (/^\s*```/.test(line)) {
			inFence = !inFence;
			inItem = false;
			continue;
		}
		if (inFence) continue;
		if (/^#{1,2}\s/.test(line)) {
			inSection = /^##\s+Driving the app\s*$/.test(line);
			inItem = false;
			continue;
		}
		if (!inSection) continue;
		if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
			items.push(line.trim());
			inItem = true;
		} else if (inItem && /^\s+\S/.test(line)) {
			items[items.length - 1] += ` ${line.trim()}`;
		} else {
			inItem = false;
		}
	}
	const spans = items.flatMap((item) => [...item.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim()));
	return new Set(spans.filter((span) => span !== "" && span !== "none yet"));
}

function stepProblems(driver, root, config) {
	const path = config.tests?.journeys ?? DEFAULT_JOURNEYS;
	let commands = new Set();
	let absent = "";
	try {
		commands = drivingCommands(readFileSync(join(root, path), "utf8"));
	} catch {
		absent = "; the registry cannot be read";
	}
	const problems = [];
	for (const [name, command] of Object.entries(driver.steps)) {
		if (commands.has(command)) continue;
		problems.push(
			`qa-meta: the step ${name} "${command}" is not a code span of an item of "## Driving the app" in ${path} (a step with no code span there is "none yet")${absent}`,
		);
	}
	if (driver.browser_tools.length > 0 && !Object.hasOwn(driver.steps, "start")) {
		problems.push("qa-meta: a driver with a browser tool needs a start step");
	}
	return problems;
}

function toolProblems(driver) {
	const problems = [];
	for (const name of driver.browser_tools) {
		const match = name.match(BROWSER_TOOL_PATTERN);
		if (!match) {
			problems.push(`qa-meta: browser_tools "${name}" is not an exact MCP tool name, mcp__<server>__<tool>`);
			continue;
		}
		const tool = match[2].toLowerCase();
		const word = FORBIDDEN_TOOL_WORDS.find((entry) => tool.includes(entry));
		if (word !== undefined) {
			problems.push(`qa-meta: browser_tools "${name}" is refused: a tool named "${word}" may run code, change or upload a file`);
		}
	}
	return problems;
}

function scenarioProblems(driver, requirementsSource) {
	const defined = definedRequirements(requirementsSource);
	const problems = [];
	const observed = new Set(driver.scenarios.map((scenario) => scenario.criterion));
	const unobserved = new Set(driver.not_observable.map((entry) => entry.criterion));
	for (const { id, criterion } of driver.scenarios) {
		if (criterion.startsWith("R") && !defined.has(criterion)) {
			problems.push(`qa-meta: scenario ${id} cites ${criterion}, which requirements.md does not define`);
		}
	}
	for (const criterion of unobserved) {
		if (!defined.has(criterion)) {
			problems.push(`qa-meta: not_observable cites ${criterion}, which requirements.md does not define`);
		} else if (observed.has(criterion)) {
			problems.push(`qa-meta: ${criterion} has a scenario and is also listed as not observable`);
		}
	}
	for (const criterion of defined) {
		if (!observed.has(criterion) && !unobserved.has(criterion)) {
			problems.push(`qa-meta: ${criterion} has no scenario and is not in not_observable`);
		}
	}
	return problems;
}

// The ids of the plan's QA tasks: the test task, then the fix tasks.
export function qaTaskIds(driver) {
	if (!driver) return [];
	return [...new Set([driver.test_task, ...driver.fix_tasks])].filter((id) => typeof id === "string");
}

// R1.10.
function taskProblems(driver, nodes, config) {
	const problems = [];
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const testTask = byId.get(driver.test_task);
	if (driver.test_task !== null && !testTask) {
		problems.push(`qa-meta: test_task ${driver.test_task} is not a task of the plan`);
	}
	if (testTask) {
		const agent = Object.hasOwn(config.agents, testTask.owner) ? config.agents[testTask.owner] : null;
		if (agent?.category !== "test") {
			problems.push(`qa-meta: test_task ${testTask.id} must belong to an agent of category "test", not "${testTask.owner}"`);
		}
	}
	const owners = new Map();
	for (const id of driver.fix_tasks) {
		const node = byId.get(id);
		if (!node) {
			problems.push(`qa-meta: fix_tasks names ${id}, which is not a task of the plan`);
			continue;
		}
		if (id === driver.test_task) problems.push(`qa-meta: ${id} cannot be both the QA test task and a QA fix task`);
		if (node.owner === "lead") problems.push(`qa-meta: ${id} is a QA fix task of "lead"; a fix task needs an agent`);
		if (owners.has(node.owner)) {
			problems.push(`qa-meta: ${owners.get(node.owner)} and ${id} are two QA fix tasks of "${node.owner}"; one per owner`);
		}
		owners.set(node.owner, id);
	}
	const qa = new Set(qaTaskIds(driver));
	const ordinary = nodes.filter((node) => !qa.has(node.id));
	for (const node of ordinary) {
		for (const dependency of node.depends_on) {
			if (qa.has(dependency)) {
				problems.push(`qa-meta: ${node.id} depends on ${dependency}, a QA task that is dormant until a batch opens it`);
			}
		}
	}
	const covered = new Set(ordinary.flatMap((node) => node.requirements));
	const alone = new Set(nodes.filter((node) => qa.has(node.id)).flatMap((node) => node.requirements));
	for (const criterion of alone) {
		if (!covered.has(criterion)) {
			problems.push(`qa-meta: only QA tasks cite ${criterion}; an ordinary task must cite it too`);
		}
	}
	return problems;
}

// The driver of a plan and why it is refused, or null for a tasks.md with no
// qa-meta block. `nodes` is the execution graph's task list.
export function qaPlan({ root, config, tasksSource, requirementsSource, nodes }) {
	const { blocks } = splitQaMeta(tasksSource);
	if (blocks.length === 0) return null;
	const [block] = blocks;
	const { driver, problems } = parseBlock(block);
	if (blocks.length > 1) problems.push("qa-meta: a plan has at most one qa-meta block");
	if (!block.wellOpened) problems.push("qa-meta: the block must open with ```yaml qa-meta");
	if (!block.closed) problems.push("qa-meta: the block is not closed");
	problems.push(
		...stepProblems(driver, root, config),
		...toolProblems(driver),
		...scenarioProblems(driver, requirementsSource),
		...taskProblems(driver, nodes, config),
	);
	return { driver, problems };
}
