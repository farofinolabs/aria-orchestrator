// Spec 0027 (R8): the pure part of the conversation rows. It splits a message
// into Markdown and list items, reads marks and notices and formats text for a
// row. It imports nothing and reaches nothing.

// The same characters as lib/terminal-text.mjs, which a hooks module does not
// load: C0, DEL, C1 and the bidi embeddings, overrides and isolates.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

export function escapeControl(text) {
	return String(text).replace(CONTROL_CHARACTERS, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

// Markdown draws no control character but a tab and a newline, and one drawing
// holds 100000 characters.
export function isDrawable(text) {
	return typeof text === "string" && text.length > 0 && text.length <= 100_000 && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text);
}

// --- Marks (the R8 table) ------------------------------------------------------

const MARKS = new Map([
	["◎", ["icon", "search"]],
	["✓", ["status", "success"]],
	["✗", ["status", "error"]],
	["→", ["status", "running"]],
	["○", ["status", "pending"]],
	["!", ["status", "warning"]],
	["?", ["icon", "decision"]],
]);

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const isDelimiter = (line) => line !== undefined && line.includes("|") && DELIMITER.test(line);

// The first line belongs to a table or to a heading underlined below it, so it
// reaches Markdown as it is (R8.5).
function opensTableOrHeading(text) {
	const lines = text.split("\n");
	if (isDelimiter(lines[1])) return true;
	for (const line of lines.slice(1)) {
		if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(line)) return true;
		if (line.trim() === "" || /^\s*(?:[-*+>|#]|\d{1,9}[.)]|```|~~~)/.test(line)) return false;
	}
	return false;
}

// `{ mark, rest }` when the text starts with a mark and one space. `mark` is
// the token it stands for. A list item may start with a checkbox too.
export function readMark(text, { checkbox = false } = {}) {
	const none = { mark: null, rest: text };
	if (opensTableOrHeading(text)) return none;
	const box = checkbox ? /^\[([ xX])\] (?=\s*\S)/.exec(text) : null;
	if (box) return { mark: MARKS.get(box[1] === " " ? "○" : "✓"), rest: text.slice(box[0].length) };
	const found = /^(\S) (?=\s*\S)/.exec(text);
	const mark = found ? MARKS.get(found[1]) : undefined;
	return mark ? { mark, rest: text.slice(found[0].length) } : none;
}

// --- Blocks ----------------------------------------------------------------------

const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\S.*)$/;
const THEMATIC = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^[ \t]*#{1,6}(?:\s|$)/;
const QUOTE = /^[ \t]*>/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s*\S/m;

const columns = (space) => space.replace(/\t/g, "    ").length;
const indentOf = (line) => columns(/^[ \t]*/.exec(line)[0]);
const dedent = (line, by) => line.slice(Math.min(by, /^ */.exec(line)[0].length));

function fenceOpening(text) {
	const found = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(text);
	if (!found || (found[1][0] === "`" && found[2].includes("`"))) return null;
	return found[1];
}

function closesFence(line, fence) {
	const found = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line);
	return found !== null && found[1].startsWith(fence);
}

// The blocks of a message, in order: `{ kind: "markdown", text, depth, gap }`
// and `{ kind: "item", text, depth, gap, bullet }`. Only a list bullet is taken
// out; a fence, a table and a heading stay as they were written (R8.5).
export function blocksOf(text) {
	// A reference definition serves links in other blocks: splitting would lose it.
	if (DEFINITION.test(text)) return [{ kind: "markdown", text, depth: 0, gap: false }];

	const lines = text.split("\n");
	const blocks = [];
	// The content column of each list item that is still open.
	const open = [];
	let current = null;
	let fence = null;
	let blank = 0;

	const start = (kind, line, extra) => {
		current = { kind, lines: [line], column: 0, depth: 0, gap: blank > 0 && blocks.length > 0, ...extra };
		blocks.push(current);
	};
	const append = (line) => {
		for (; blank > 0; blank -= 1) current.lines.push("");
		current.lines.push(line);
	};

	for (const [index, line] of lines.entries()) {
		if (fence !== null) {
			const leftItem = line.trim() !== "" && indentOf(line) < current.column;
			if (!leftItem) {
				const inside = dedent(line, current.column);
				current.lines.push(inside);
				if (closesFence(inside, fence)) fence = null;
				continue;
			}
			fence = null;
		}
		if (line.trim() === "") {
			blank += 1;
			continue;
		}

		const indent = indentOf(line);
		const inList = open.length > 0;
		// Four spaces outside a list are code, or a paragraph going on.
		if (!inList && indent >= 4) {
			if (current) append(line);
			else start("markdown", line);
			blank = 0;
			continue;
		}

		const delimiter = isDelimiter(line) && current?.lines.at(-1).includes("|");
		let item = delimiter || THEMATIC.test(line) ? null : ITEM.exec(line);
		if (item && inList && blank > 0 && indent >= open.at(-1) + 4) item = null;
		// Only a list that starts at 1 may interrupt a paragraph.
		if (item && !inList && current && blank === 0 && /^\d/.test(item[2]) && Number.parseInt(item[2], 10) !== 1) {
			if (!HEADING.test(current.lines.at(-1))) item = null;
		}

		if (item) {
			while (open.length > 0 && indent < open.at(-1)) open.pop();
			const space = columns(item[3]);
			const column = indent + item[2].length + (space > 4 ? 1 : space);
			start("item", item[4], { bullet: item[2], column, depth: open.length });
			open.push(column);
			fence = fenceOpening(item[4]);
			blank = 0;
			continue;
		}

		const opening = fenceOpening(line);
		const interrupts =
			opening !== null ||
			HEADING.test(line) ||
			QUOTE.test(line) ||
			THEMATIC.test(line) ||
			line.trimStart().startsWith("|") ||
			(line.includes("|") && isDelimiter(lines[index + 1]));

		if (current && current.column > 0) {
			if (indent >= current.column) append(dedent(line, current.column));
			else if (blank === 0 && !interrupts) append(line.trimStart());
			else {
				while (open.length > 0 && indent < open.at(-1)) open.pop();
				const column = open.at(-1) ?? 0;
				start("markdown", dedent(line, column), { column, depth: open.length });
			}
		} else if (current && current.kind === "markdown") {
			append(line);
		} else {
			open.length = 0;
			start("markdown", line);
		}
		fence = opening;
		blank = 0;
	}

	return blocks.map(({ lines: kept, column, ...block }) => ({ ...block, text: kept.join("\n") }));
}

// --- Notices (R8.6, R8.7) ------------------------------------------------------

// Each sentence is matched up to its end, so a name may hold anything.
const NOTICES = [
	["completed", /^Background command "([\s\S]*)" completed \(exit code (\d+)(?:: [^()"]*)?\)$/],
	["failed", /^Background command "([\s\S]*)" failed with exit code (\d+)$/],
	["killed", /^Background command "([\s\S]*)" was stopped$/],
	["completed", /^Agent "([\s\S]*)" finished$/],
	["killed", /^Agent "([\s\S]*)" was stopped by (?:user|Claude)$/],
];

// `{ name, exitCode }`, or null when the sentence has another form or says
// another status than the notice.
export function readNotice(text, status) {
	for (const [says, form] of NOTICES) {
		const found = form.exec(text);
		if (found) return says === status ? { name: found[1], exitCode: found[2] } : null;
	}
	return null;
}

// R8.6: under 60 s in seconds, from 60 s in whole minutes, rounded.
export function duration(milliseconds) {
	const seconds = milliseconds / 1000;
	return seconds < 60 ? `${Math.floor(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

// --- Tools (R8.9, R8.10) ---------------------------------------------------------

// The kind of each tool drawn, the input that says what a call acts on, and the
// word that counts the kind in a group.
export const TOOLS = new Map([
	["Bash", { kind: "terminal", field: "command", group: "groupTerminal" }],
	["Read", { kind: "file", field: "file_path", group: "groupFile" }],
	["Write", { kind: "file", field: "file_path", group: "groupFile" }],
	["Edit", { kind: "file", field: "file_path", group: "groupFile" }],
	["Glob", { kind: "search", field: "pattern", group: "groupSearch" }],
	["Grep", { kind: "search", field: "pattern", group: "groupSearch" }],
	["Agent", { kind: "agent", field: "description", group: "groupAgent" }],
	["WebFetch", { kind: "web", field: "url", group: "groupWeb" }],
	["WebSearch", { kind: "web", field: "query", group: "groupWeb" }],
]);

// The first line, escaped, and how many more there are.
export function firstLine(value) {
	if (typeof value !== "string") return "";
	const [first, ...more] = value.replace(/\n+$/, "").split("\n");
	const shown = escapeControl(first);
	return more.length > 0 ? `${shown} (+${more.length} lines)` : shown;
}

// --- Icons and colours ---------------------------------------------------------

const ICON_FIELD = { unicode: "symbol", nerd: "nerd", ascii: "ascii" };

// R1.4 and R1.2: a valid ARIA_ICONS, else `display.icons`, else unicode.
export function iconSet(fromEnvironment, fromConfig) {
	return [fromEnvironment, fromConfig].find((value) => Object.hasOwn(ICON_FIELD, value)) ?? "unicode";
}

// The icons and colours of the brand tokens, in one icon set. A token that is
// missing throws, and the row is left to Claude Code.
export function themeOf(tokens, set) {
	const field = ICON_FIELD[set];
	const color = (name) => (tokens.color[name] ?? tokens.status[name]).value;
	const status = (name) => ({ icon: tokens.status[name][field], color: color(name) });
	const icon = (name) => ({ icon: tokens.icon[name][field], color: color(tokens.icon[name].color) });
	return {
		color,
		status,
		icon,
		mark: ([group, name]) => (group === "status" ? status(name) : icon(name)),
		// The brand's mark; the ascii set has none, so its symbol stands in.
		brand: () => ({ icon: tokens.icon.aria[field] || tokens.icon.aria.symbol, color: color("violet") }),
	};
}
