// `aria status --markdown` (spec 0027, R4): the run view for the Lead to put
// in the conversation. The theme it takes has colour off, so no escape code
// can come out (R4.2). Every value read from a file sits in a code span, so it
// is never read as a link or as markup (R4.5).

import { agentDetail, barCells, dormantLines, listedAgents, titleText, withIcon } from "./run-view.mjs";

// A backtick would close the span.
const code = (text) => `\`${String(text).replaceAll("`", "'")}\``;

export function renderRunMarkdown(view, { theme, icons, verbosity = "minimal" }) {
	const { words, progress } = view;
	const title = view.unknownState === null ? titleText(view) : code(view.unknownState);
	const lines = [
		`**${withIcon(theme, "aria", "ARIA")} · ${title}**`,
		"",
		`spec ${code(view.spec)} · run ${code(view.runId)}`,
	];
	const section = (key, text, items) => {
		if (items.length > 0) lines.push("", `**${withIcon(theme, key, text)}**`, "", ...items);
	};

	if (progress) {
		const bar = code(barCells(progress, icons).join(""));
		lines.push("", `${withIcon(theme, "progress", words.progress)} ${bar} ${progress.accepted}/${progress.total}`);
	}
	section(
		"agents",
		words.agents,
		listedAgents(view, verbosity).map((agent) => {
			const detail = agentDetail(agent, { words, verbosity, value: code });
			return `- ${theme.symbol(agent.status)} ${code(agent.owner)} ${code(agent.id)} ${detail}`.trimEnd();
		}),
	);
	section(
		"skills",
		words.skills,
		view.skills.map((skill) => `- ${code(skill)}`),
	);
	section(
		"activity",
		words.activity,
		view.activity.map(({ time, status, task, owner, word, duration }) => {
			const took = duration === null ? "" : ` · ${duration}`;
			return `- ${time} ${theme.symbol(status)} ${code(task)} ${code(owner)} ${words[word]}${took}`;
		}),
	);
	const dormant = dormantLines(view, code);
	if (dormant.length > 0) lines.push("", ...dormant);
	return lines;
}
