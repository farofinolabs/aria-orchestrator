// `aria statusline` (spec 0027, R2): one line for Claude Code's status line.
// It only reads: no controller command that snapshots the tree (git objects)
// or creates a directory is called here (R2.8, SEC-0027-P4).

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { RUN_ID_PATTERN } from "../approval-registry.mjs";
import { loadConfig } from "../config.mjs";
import { FINISHED_STATES, approvalStatus, readManifest, runContract, runPath, runsDir, stateDir } from "../run-state.mjs";
import { escapeControl } from "../terminal-text.mjs";
import { buildRunView, withIcon, withTintedIcon } from "./run-view.mjs";
import { loadStrings } from "./strings.mjs";
import { createTheme, detectTerminal, resolveIconSet } from "./terminal.mjs";

const STDIN_CAP_MS = 200;
// Far above any status-line JSON: an endless input is cut, never buffered whole.
const STDIN_CAP_BYTES = 1024 * 1024;

// What standard input holds within the caps. A terminal is never waited for,
// and a pipe left open is dropped, so that it cannot keep the process alive.
export function readStatusInput() {
	return new Promise((done) => {
		const stream = process.stdin;
		if (stream.isTTY) return done("");
		const chunks = [];
		const finish = () => {
			clearTimeout(timer);
			stream.destroy();
			done(Buffer.concat(chunks).toString("utf8"));
		};
		const timer = setTimeout(finish, STDIN_CAP_MS);
		let size = 0;
		const read = (chunk) => {
			chunks.push(chunk);
			size += chunk.length;
			if (size > STDIN_CAP_BYTES) finish();
		};
		stream.on("data", read).on("end", finish).on("error", finish);
	});
}

// The status-line JSON, or null when the input is not a JSON object.
function parsed(input) {
	try {
		const value = JSON.parse(input);
		return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

const path = (value) => (typeof value === "string" && value !== "" ? value : null);

// The manifest of a run that can be read and is not finished, else null. One
// run's error never hides another run.
function unfinished(root, runId) {
	try {
		const manifest = readManifest(root, runId);
		return FINISHED_STATES.includes(manifest.state) ? null : manifest;
	} catch {
		return null;
	}
}

function loopTarget(root) {
	try {
		const { run_id: runId } = JSON.parse(readFileSync(join(stateDir(root), "loop-target.json"), "utf8"));
		return unfinished(root, runId);
	} catch {
		return null;
	}
}

// R2.2: the loop target, else the most recently created unfinished run.
function activeRun(root) {
	const target = loopTarget(root);
	if (target) return target;
	const at = (manifest) => Date.parse(manifest.created_at) || 0;
	const runs = readdirSync(runsDir(root))
		.filter((id) => RUN_ID_PATTERN.test(id))
		.map((id) => unfinished(root, id))
		.filter(Boolean)
		.sort((a, b) => at(a) - at(b) || a.run_id.localeCompare(b.run_id));
	return runs.at(-1) ?? null;
}

// Read directly: the controller's reader creates the `tasks` directory. A
// missing or unreadable file is a pending task.
function taskState(root, runId, taskId) {
	try {
		return JSON.parse(readFileSync(join(runPath(root, runId), "tasks", `${taskId}.json`), "utf8")).state ?? "pending";
	} catch {
		return "pending";
	}
}

// The part of `summaryCommand`'s summary the line needs, without its writes.
function viewOf(root, manifest, strings) {
	const contract = runContract(root, manifest);
	const recorded = manifest.approval !== null;
	return buildRunView(
		{
			run_id: manifest.run_id,
			spec: manifest.spec,
			state: manifest.state,
			approval: { recorded, valid: recorded && approvalStatus(root, manifest).valid },
			tasks: contract.nodes.map((node) => ({
				id: node.id,
				owner: node.owner,
				state: taskState(root, manifest.run_id, node.id),
			})),
		},
		{ contract, strings, root, activity: false },
	);
}

function renderStatusLine(view, { theme, icons }) {
	const parts = [
		theme.brand(withIcon(theme, "aria", "ARIA")),
		theme.muted(view.spec.slice(0, 4)),
		withTintedIcon(theme, "step", theme.muted(`${view.step}/12`)),
		...view.agents
			.filter((agent) => agent.state === "running")
			.map((agent) => theme.status("running", `${theme.symbol("running")} ${agent.owner} ${agent.id}`)),
	];
	if (view.approvalPending) {
		const text = `${theme.symbol("awaiting_approval")} ${view.words.approvalPending}`;
		parts.push(theme.status("awaiting_approval", text));
	}
	return parts.join(` ${theme.muted(icons === "ascii" ? "|" : "│")} `);
}

// The line for the input read, never a throw (R2.7): the no-active-run line
// when the input or the run state cannot be used, and an empty one when not
// even the config can be read. `cwd` is null when there is none to read.
export function statusLine(input, { cwd, terminal }) {
	try {
		const json = parsed(input);
		const root = resolve(path(json?.workspace?.current_dir) ?? path(json?.cwd) ?? cwd);
		const config = loadConfig(root);
		const { env } = terminal;
		const { unicode } = detectTerminal(terminal);
		const icons = resolveIconSet({ config, env, terminal: { unicode } });
		// Standard output is a pipe here: NO_COLOR alone decides (R2.6).
		const color = !env.NO_COLOR;
		const theme = createTheme({ color, truecolor: color, unicode, icons });
		const strings = loadStrings(config.locale);
		try {
			const manifest = json && activeRun(root);
			if (manifest) return renderStatusLine(viewOf(root, manifest, strings), { theme, icons });
		} catch {
			// Unreadable run state: the line below.
		}
		const name = theme.brand(withIcon(theme, "aria", "ARIA"));
		return `${name} ${theme.muted(escapeControl(strings.words.noActiveRun))}`;
	} catch {
		return "";
	}
}
