// Icons and colour of the `aria` commands in a terminal (spec 0027, R11). The
// renderers of bin/aria.mjs keep producing the plain lines and this decorates
// them where they are printed. Decoration is opt-in: only a line a renderer
// marked gets a glyph, and the text of a line never decides it (R11.2).
// Presentation only: nothing here reads run state.

import { escapeControl } from "../terminal-text.mjs";

// A line that carries ARIA's own status, one of the tokens' status names.
export const marked = (status, text) => ({ status, text });

// An approval line: the same bytes in a terminal as in a pipe (R11.5).
export const verbatim = (text) => ({ verbatim: true, text });

export const verdict = (ok, text) => marked(ok ? "success" : "error", text);

const TASK_STATUS = {
	pending: "pending",
	running: "running",
	completed: "success",
	failed: "error",
	blocked: "blocked",
};

// The status of a task's state; a state not in the table (`unknown`) warns.
export const stateStatus = (state) => (Object.hasOwn(TASK_STATUS, state) ? TASK_STATUS[state] : "warning");

// The same line with `change` applied to its text.
export const withText = (line, change) =>
	typeof line === "string" ? change(line) : { ...line, text: change(line.text) };

// The string to print for a line. Without a theme (a pipe, `--json`) it is the
// line's own text, byte for byte. With one, control characters are shown, never
// run, whatever file the text came from (R3.10); line breaks and tabs stay.
export function decorate(line, theme) {
	const text = line?.text ?? line;
	if (!theme || line?.verbatim) return text;
	const safe = String(text).replace(/[^\n\t]+/g, (run) => escapeControl(run));
	if (!line?.status) return safe;
	const indent = /^ */.exec(safe)[0];
	const glyph = theme.status(line.status, theme.symbol(line.status));
	return `${indent}${glyph} ${safe.slice(indent.length)}`;
}

// `aria run ready` in a terminal (R11.4). A pending task "can start" or "waits
// for" its unfinished dependencies; every other block reason is in full.
export function readyLines(result, words) {
	const waiting = new Map(result.tasks.map((task) => [`${task.id} not completed`, task.id]));
	return [
		...result.tasks.map((task) => {
			const reasons = [...task.blockers, ...task.conflicts];
			const dependencies = reasons.filter((reason) => waiting.has(reason)).map((reason) => waiting.get(reason));
			const why = [
				...(dependencies.length > 0 ? [`${words.waitsFor} ${dependencies.join(", ")}`] : []),
				...reasons.filter((reason) => !waiting.has(reason)),
			];
			if (task.defect_blocked) why.push("attempt limit reached");
			if (why.length === 0 && task.state === "pending" && result.dispatchable.includes(task.id)) why.push(words.canStart);
			return marked(
				stateStatus(task.state),
				`  ${task.id}  ${task.state}${why.length > 0 ? `  ${why.join("; ")}` : ""}`,
			);
		}),
		marked("success", `Run ${result.run_id}: ${result.state}; dispatchable: ${result.dispatchable.join(", ") || "none"}.`),
	];
}
