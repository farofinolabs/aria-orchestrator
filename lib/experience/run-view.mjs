// What the presentation surfaces show of a run (spec 0027), as data. This is
// the one place that reads file-derived strings, so every one of them leaves
// here escaped (R3.10); the renderers only add glyphs and colour of their own.
// Read-only: it never calls the controller's commands.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escapeControl } from "../terminal-text.mjs";
import { readActivity } from "./activity.mjs";

// The step of the orchestrate skill each run state is in (R2.4).
export const RUN_STATE_STEP = {
	planned: 3,
	awaiting_approval: 4,
	approved: 5,
	running: 6,
	blocked: 10,
	ready_for_review: 12,
};

const TASK_STATE_STATUS = {
	pending: "pending",
	running: "running",
	completed: "success",
	failed: "error",
	unknown: "warning",
};

const BAR_CELLS = 24;
// Skill names and models that may be shown (R3.11).
const AGENT_VALUE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/;
// An owner that names a file: nothing that could leave the agents directory.
const AGENT_NAME = /^[a-z][a-z0-9_-]*$/;
const PLUGIN_PREFIX = "aria-orchestrator:";

// The `model` and `skills` of an agent file's front matter (a scalar and a
// block list, the only shapes agent files use); `{}` on any error (R3.7).
export function readAgentFrontmatter(path) {
	try {
		const [first, ...rest] = readFileSync(path, "utf8").split(/\r?\n/);
		const end = rest.indexOf("---");
		if (first !== "---" || end < 0) return {};
		const value = (text) => text.trim().replace(/^(["'])(.*)\1$/s, "$2");
		const found = {};
		let key = null;
		for (const line of rest.slice(0, end)) {
			const item = /^\s*-(?:\s+(.*))?$/s.exec(line);
			if (item) {
				if (key === "skills") found.skills.push(value(item[1] ?? ""));
				continue;
			}
			const field = /^([A-Za-z_-]+):(.*)$/s.exec(line);
			if (!field) continue;
			key = field[1];
			if (key === "model") found.model = value(field[2]);
			if (key === "skills") found.skills = [];
		}
		return found;
	} catch {
		return {};
	}
}

// The definition of the agent type that runs a task: the project's own, or the
// plugin's for `aria-orchestrator:<owner>`. `lead` is the main session.
function agentDefinition(agentType, { root, pluginRoot }) {
	const type = String(agentType ?? "");
	const fromPlugin = type.startsWith(PLUGIN_PREFIX);
	const name = fromPlugin ? type.slice(PLUGIN_PREFIX.length) : type;
	const base = fromPlugin ? pluginRoot : join(root, ".claude");
	if (!base || name === "lead" || !AGENT_NAME.test(name)) return {};
	return readAgentFrontmatter(join(base, "agents", `${name}.md`));
}

const escaped = (group) => Object.fromEntries(Object.entries(group).map(([key, text]) => [key, escapeControl(text)]));

// `summary` is what `summaryCommand` returns, or the part of it a caller can
// read without it: `run_id`, `spec`, `state`, `approval` and `tasks` (`id`,
// `owner`, `agent_type`, `state`). `reasons`, `minutes`, `stalled`,
// `last_failure`, `next` and `dormant` are optional. `contract` is the run's plan
// contract and `strings` is what `loadStrings` returns. `activity: false` leaves
// the run's events unread (the status line).
export function buildRunView(summary, { contract, strings, root, pluginRoot = null, activity = true }) {
	const words = escaped(strings.words);
	const step = Object.hasOwn(RUN_STATE_STEP, summary.state) ? RUN_STATE_STEP[summary.state] : null;
	const completed = new Set(summary.tasks.filter((task) => task.state === "completed").map((task) => task.id));
	const dependsOn = new Map((contract?.nodes ?? []).map((node) => [node.id, node.depends_on ?? []]));
	// Spec 0032: a dormant QA task is no work of the open batch, so nothing waits for it.
	const dormant = summary.dormant ?? [];
	const skills = new Set();
	// The owner is the plan's: an event names only the task.
	const owners = new Map([...summary.tasks, ...(contract?.nodes ?? [])].map((task) => [task.id, task.owner]));

	const agents = summary.tasks.map((task) => {
		const deps = dependsOn.get(task.id) ?? [];
		// A dependency is told by "waits for", not as a block reason (R3.5).
		const waiting = new Set(deps.map((dep) => `${dep} not completed`));
		const reasons = (task.reasons ?? []).filter((reason) => !waiting.has(reason));
		let model = null;
		if (task.state === "running") {
			const definition = agentDefinition(task.agent_type, { root, pluginRoot });
			if (AGENT_VALUE.test(definition.model ?? "")) model = definition.model;
			for (const skill of definition.skills ?? []) {
				if (AGENT_VALUE.test(skill)) skills.add(skill);
			}
		}
		return {
			id: escapeControl(task.id),
			owner: escapeControl(task.owner),
			state: task.state,
			status: reasons.length > 0 ? "blocked" : (TASK_STATE_STATUS[task.state] ?? "warning"),
			model,
			minutes: task.minutes,
			source: task.progress_source,
			stalled: Boolean(task.stalled),
			waits:
				task.state === "pending"
					? deps.filter((dep) => !completed.has(dep) && !dormant.includes(dep)).map(escapeControl)
					: [],
			reasons: reasons.map(escapeControl),
		};
	});

	const total = summary.tasks.length;
	const { approval, last_failure: failure } = summary;
	return {
		words,
		step,
		stepName: step === null ? null : escapeControl(strings.steps[step]),
		// Shown in place of the step: a failed or cancelled run has none. Any
		// other state without a step is the manifest's own text.
		stateWord: ["failed", "cancelled"].includes(summary.state) ? words[summary.state] : null,
		unknownState:
			step === null && !["failed", "cancelled"].includes(summary.state) ? escapeControl(summary.state) : null,
		spec: escapeControl(summary.spec),
		runId: escapeControl(summary.run_id),
		progress:
			total === 0
				? null
				: { accepted: completed.size, total, filled: Math.round((completed.size / total) * BAR_CELLS) },
		agents,
		skills: [...skills],
		activity: (activity ? readActivity(root, summary.run_id) : []).map((attempt) => ({
			...attempt,
			task: escapeControl(attempt.task),
			owner: escapeControl(owners.get(attempt.task) ?? "?"),
		})),
		dormant: dormant.map(escapeControl),
		approval: { ...approval, reasons: (approval.reasons ?? []).map(escapeControl) },
		approvalPending: summary.state === "awaiting_approval" || Boolean(approval.recorded && !approval.valid),
		failure: failure
			? {
					task: escapeControl(failure.task ?? "?"),
					category: escapeControl(failure.category),
					attempts: failure.attempts,
					requirement: failure.requirement ? escapeControl(failure.requirement) : null,
				}
			: null,
		next: summary.next === undefined ? null : escapeControl(summary.next),
	};
}

// --- Shared by the renderers ------------------------------------------------------

// A section icon before its text; some icons are empty (R1.6).
export const withIcon = (theme, key, text) => (theme.icon(key) === "" ? text : `${theme.icon(key)} ${text}`);

// The same, the icon in its token's colour and the text as given (R12.1).
export const withTintedIcon = (theme, key, text) => (theme.icon(key) === "" ? text : `${theme.tinted(key)} ${text}`);

// The filled and empty cells of the progress bar (R3.3).
export function barCells({ filled }, icons) {
	const [on, off] = icons === "ascii" ? ["#", "."] : ["█", "░"];
	return [on.repeat(filled), off.repeat(BAR_CELLS - filled)];
}

// The tasks listed at a verbosity: accepted ones only when asked (R3.5).
export const listedAgents = (view, verbosity) =>
	view.agents.filter((agent) => verbosity !== "minimal" || agent.state !== "completed");

// What follows the owner and the id on a task's line. `value` marks the parts
// that were read from a file.
export function agentDetail(agent, { words, verbosity, value = (text) => text }) {
	const parts = [];
	if (agent.model !== null) parts.push(value(agent.model));
	if (agent.minutes !== undefined && agent.state === "running") {
		const source = verbosity === "minimal" ? "" : ` (${agent.source})`;
		parts.push(`${agent.minutes} min${source}`);
	}
	if (agent.waits.length > 0) parts.push(`${words.waitsFor} ${agent.waits.map(value).join(", ")}`);
	if (agent.stalled) parts.push(`stalled ${agent.minutes} min`);
	if (agent.reasons.length > 0) parts.push(`blocked: ${agent.reasons.map(value).join("; ")}`);
	return parts.join(" · ");
}

// The QA tasks no open batch holds, as lines: one, or none (spec 0032).
export const dormantLines = ({ dormant }, value = (text) => text) =>
	dormant.length === 0 ? [] : [`Dormant QA tasks: ${dormant.map(value).join(", ")}.`];

// The title, without decoration: the step, or the state that replaces it.
export const titleText = ({ words, step, stepName, stateWord, unknownState }) =>
	step === null ? (stateWord ?? unknownState) : `${words.step} ${step} ${words.of} 12 — ${stepName}`;
