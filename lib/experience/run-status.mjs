// `aria status`: the run view as terminal lines. Real state only — the view
// comes from `buildRunView`; this file only chooses symbols, colours and how
// much to show.
//
// Verbosity: `minimal` (default) shows what needs attention; `standard`
// lists every task; `debug` adds digests and paths. A pending or voided
// approval and the last failure show at every level.

import {
	agentDetail,
	barCells,
	dormantLines,
	listedAgents,
	titleText,
	withIcon,
	withTintedIcon,
} from "./run-view.mjs";

export function renderRunStatus(view, { summary, theme, icons, verbosity = "minimal", terminal, runDir }) {
	const mark = (status, text) => `${theme.status(status, theme.symbol(status))} ${text}`;
	const heading = (key, text) => `  ${theme.bold(withTintedIcon(theme, key, theme.cyan(text)))}`;
	const { words, progress } = view;
	const lines = [
		`${theme.bold(theme.brand(withIcon(theme, "aria", "ARIA")))} · ${titleText(view)}`,
		`  ${theme.muted(`spec ${view.spec} · run ${view.runId}`)}`,
	];

	if (progress) {
		const [on, off] = barCells(progress, icons);
		lines.push(
			`  ${withTintedIcon(theme, "progress", words.progress)}  ${theme.lavender(on)}${theme.muted(off)}  ${progress.accepted}/${progress.total}`,
		);
	}

	const agents = listedAgents(view, verbosity);
	if (agents.length > 0) {
		lines.push(heading("agents", words.agents));
		const width = Math.max(...agents.map((agent) => agent.owner.length));
		for (const agent of agents) {
			const detail = agentDetail(agent, { words, verbosity });
			const text = `${agent.owner.padEnd(width)}  ${agent.id}  ${detail}`.trimEnd();
			lines.push(`  ${mark(agent.status, text)}`);
		}
	}
	if (view.skills.length > 0) {
		lines.push(heading("skills", words.skills));
		for (const skill of view.skills) lines.push(`  ${skill}`);
	}
	if (view.activity.length > 0) {
		lines.push(heading("activity", words.activity));
		for (const { time, status, task, owner, word, duration } of view.activity) {
			const glyph = theme.status(status, theme.symbol(status));
			const took = duration === null ? "" : ` · ${duration}`;
			lines.push(`  ${theme.muted(time)} ${glyph} ${task}  ${owner}  ${words[word]}${took}`);
		}
	}

	const { approval, failure } = view;
	if (!approval.recorded) {
		lines.push(mark("awaiting_approval", `approval needed · prefix ${approval.prefix}`));
	} else if (!approval.valid) {
		lines.push(mark("warning", `approval not valid: ${approval.reasons.join("; ")}`));
	} else if (verbosity !== "minimal") {
		lines.push(mark("success", "approval valid"));
	}

	if (failure) {
		const requirement = failure.requirement ? ` (${failure.requirement})` : "";
		const attempts = failure.attempts === null ? "" : `, ${failure.attempts} attempt${failure.attempts === 1 ? "" : "s"}`;
		lines.push(mark("error", `last failure: ${failure.task} ${failure.category}${attempts}${requirement}`));
	}

	if (verbosity === "debug") {
		lines.push(theme.muted(`plan digest ${summary.plan_digest}`));
		lines.push(theme.muted(`run directory ${runDir}`));
		lines.push(
			theme.muted(`terminal: colour ${terminal.color ? "on" : "off"}, Unicode ${terminal.unicode ? "on" : "off"}`),
		);
	}
	lines.push(`${theme.bold("Next:")} ${view.next}`, ...dormantLines(view));
	return lines;
}
