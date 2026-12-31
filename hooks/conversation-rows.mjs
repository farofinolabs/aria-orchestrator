// Spec 0027 (R8): the rows of the conversation, drawn with an icon that says
// what each row is. A Claude Code hooks module: it hooks only `ui.render` and
// only reads, so it can neither allow, deny nor change anything (R8.13). Every
// hook ends in `.catch`, so a failure leaves the row to Claude Code (R8.12).

import { blocksOf, duration, escapeControl, firstLine, iconSet, isDrawable, readMark, readNotice, themeOf, TOOLS } from "./conversation-blocks.mjs";

// The locales ARIA ships. No other value is made part of a path (R8.11).
const LOCALES = ["en", "pt-BR"];

// What the rows of one session directory are drawn with, or null when it is not
// an ARIA project. The config is the only file read from the project.
async function load($, directory) {
	const config = JSON.parse(await $.fs.read(`${directory}/aria.config.json`));
	if (config === null || typeof config !== "object" || Array.isArray(config)) return null;
	const locale = config.locale ?? "en";
	if (!LOCALES.includes(locale)) return null;
	const tokens = JSON.parse(await $.fs.read(`${$.plugin.root}/assets/brand/brand-tokens.json`));
	const chosen = JSON.parse(await $.fs.read(`${$.plugin.root}/locales/${locale}.json`)).experience.words;
	// A word the locale lacks is taken from `en` (R6.3).
	const fallback = locale === "en" ? chosen : JSON.parse(await $.fs.read(`${$.plugin.root}/locales/en.json`)).experience.words;
	const set = iconSet(await $.env.get("ARIA_ICONS"), config.display?.icons);
	return { theme: themeOf(tokens, set), words: { ...fallback, ...chosen } };
}

// The column of a row that holds its icon.
function column(Box, Text, look, { bold = false } = {}) {
	const icon = look?.icon ?? "";
	const width = icon === "" ? 2 : [...icon].length + 1;
	return h(Box, { width, flexShrink: 0 }, h(Text, { color: look?.color, bold }, icon || " "));
}

const body = (Box, ...children) => h(Box, { flexDirection: "column", flexGrow: 1, flexShrink: 1 }, ...children);

function itemRow({ Box, Text, Markdown }, theme, block) {
	const { mark, rest } = readMark(block.text, { checkbox: true });
	const numbered = /^\d/.test(block.bullet);
	let look;
	if (mark) look = theme.mark(mark);
	else if (numbered) look = { icon: block.bullet, color: theme.color("cyan") };
	else look = { icon: "•", color: theme.color("lavender") };
	return h(
		Box,
		{ flexDirection: "row", paddingLeft: block.depth * 2, marginTop: block.gap ? 1 : 0 },
		column(Box, Text, look, { bold: numbered && !mark }),
		body(Box, h(Markdown, { text: rest })),
	);
}

// R8.2 to R8.5.
function messageRow($, e, next, { theme }) {
	const { text, isFirstOfReply } = e.props;
	if (!isDrawable(text)) return next(e);

	let look = null;
	let rest = text;
	if (text.startsWith("**◆ ARIA")) {
		look = theme.brand();
		rest = text.replace("**◆ ARIA", "**ARIA");
	} else {
		const read = readMark(text);
		if (read.mark) {
			look = theme.mark(read.mark);
			rest = read.rest;
		} else if (isFirstOfReply) look = theme.icon("message");
	}

	const blocks = blocksOf(rest);
	if (!look && !blocks.some((block) => block.kind === "item")) return next(e);

	const elements = $.ui.resolve(e);
	const { Box, Text, Markdown } = elements;
	return h(
		Box,
		{ flexDirection: "row" },
		column(Box, Text, look),
		body(
			Box,
			...blocks.map((block) =>
				block.kind === "item"
					? itemRow(elements, theme, block)
					: h(Box, { paddingLeft: block.depth * 2, marginTop: block.gap ? 1 : 0 }, h(Markdown, { text: block.text })),
			),
		),
	);
}

// R8.6, R8.7.
function noticeRow($, e, next, { theme, words }) {
	const { text, origin, isExpanded, task } = e.props;
	if (origin?.kind !== "task-notification" || isExpanded) return next(e);
	const notice = readNotice(text, task?.status);
	if (!notice) return next(e);

	const [state, word] = {
		completed: ["success", words.completed],
		failed: ["error", words.failed],
		killed: ["skipped", words.stopped],
	}[task.status];
	const details = [word];
	if (notice.exitCode !== undefined && notice.exitCode !== "0") details.push(`${words.exitCode} ${notice.exitCode}`);
	if (typeof task.durationMs === "number") details.push(duration(task.durationMs));

	const { Box, Text } = $.ui.resolve(e);
	return h(
		Box,
		{ flexDirection: "row" },
		column(Box, Text, theme.status(state)),
		body(
			Box,
			h(
				Text,
				null,
				h(Text, { bold: true }, escapeControl(notice.name)),
				h(Text, { color: theme.color("muted") }, ` · ${details.join(" · ")}`),
			),
		),
	);
}

// R8.8: a line above the dialog, which Claude Code draws with its own props.
// The questions are counted and never read.
async function questionRow($, e, next, { theme, words }) {
	const dialog = await next(e);
	const count = e.props.questions.length;
	const { Box, Text } = $.ui.resolve(e);
	const look = theme.icon("decision");
	// A tree above this dialog may give nothing a size or a place.
	return h(
		Box,
		{ flexDirection: "column" },
		h(
			Text,
			null,
			h(Text, { color: theme.color("warning"), bold: true }, `${look.icon} ${words.decisionNeeded}`),
			h(Text, { color: theme.color("muted") }, ` · ${count} ${count === 1 ? words.question : words.questions}`),
		),
		dialog,
	);
}

// R8.9.
function toolRow($, e, next, { theme }) {
	const { tool, input, isRunning, isErrored, isInterrupted, isExpanded } = e.props;
	const known = TOOLS.get(tool);
	if (!known || isExpanded) return next(e);

	let state = "success";
	if (isInterrupted) state = "skipped";
	else if (isErrored) state = "error";
	else if (isRunning) state = "running";
	const shown = firstLine(input?.[known.field]);

	const { Box, Text } = $.ui.resolve(e);
	return h(
		Box,
		{ flexDirection: "row" },
		column(Box, Text, { icon: theme.icon(known.kind).icon, color: theme.color(state) }),
		body(Box, h(Text, null, h(Text, { bold: true }, tool), shown === "" ? null : h(Text, null, ` ${shown}`))),
	);
}

// R8.10. A call of another tool, or one that did not end well, leaves the group
// to Claude Code, so that the counts never hide it.
function groupRow($, e, next, { theme, words }) {
	const { calls, isActive, isExpanded, isCallsOnly } = e.props;
	if (isCallsOnly !== true || isActive || isExpanded || calls.length === 0) return next(e);
	if (calls.some((call) => !TOOLS.has(call.tool) || call.isRunning || call.isErrored || call.isInterrupted)) return next(e);

	const counts = new Map();
	for (const call of calls) {
		const { group } = TOOLS.get(call.tool);
		counts.set(group, (counts.get(group) ?? 0) + 1);
	}

	const { Box, Text } = $.ui.resolve(e);
	const look = { icon: theme.icon(TOOLS.get(calls[0].tool).kind).icon, color: theme.color("success") };
	return h(
		Box,
		{ flexDirection: "row" },
		column(Box, Text, look),
		body(Box, h(Text, null, [...counts].map(([group, count]) => `${words[group]}: ${count}`).join(" · "))),
	);
}

// What to draw with, or null when this row is Claude Code's (R8.1, R8.16).
// `loaded` keeps what each session directory was read into.
async function settingsFor($, e, loaded) {
	if (e.surface !== "terminal") return null;
	if ((await $.env.get("ARIA_ROWS")) === "off") return null;
	const directory = await $.session.cwd();
	if (!loaded.has(directory)) loaded.set(directory, load($, directory).catch(() => null));
	return loaded.get(directory);
}

export function register(on, options) {
	const loaded = new Map();

	on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
		const settings = await settingsFor($, e, loaded);
		return settings ? messageRow($, e, next, settings) : next(e);
	}).catch(($, e, next) => next(e));

	on("ui.render", { component: "UserMessage" }, async ($, e, next) => {
		const settings = await settingsFor($, e, loaded);
		return settings ? noticeRow($, e, next, settings) : next(e);
	}).catch(($, e, next) => next(e));

	on("ui.render", { component: "AskUserQuestion" }, async ($, e, next) => {
		const settings = await settingsFor($, e, loaded);
		return settings ? questionRow($, e, next, settings) : next(e);
	}).catch(($, e, next) => next(e));

	on("ui.render", { component: "ToolUse" }, async ($, e, next) => {
		const settings = await settingsFor($, e, loaded);
		return settings ? toolRow($, e, next, settings) : next(e);
	}).catch(($, e, next) => next(e));

	on("ui.render", { component: "ToolGroup" }, async ($, e, next) => {
		const settings = await settingsFor($, e, loaded);
		return settings ? groupRow($, e, next, settings) : next(e);
	}).catch(($, e, next) => next(e));
}
