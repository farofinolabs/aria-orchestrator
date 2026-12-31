// Spec 0027 (amendment): the rows of the conversation (R8), drawn by the hooks
// module hooks/conversation-rows.mjs. Each test names the R#.# it proves.
//
// Claude Code is stubbed, following the module API's types: `h` calls a
// function tag with its props (children among them); `$.ui.resolve(e)` is
// synchronous; `$.fs.read`, `$.env.get` and `$.session.cwd` return promises; a
// relative path of `$.fs.read` is taken from the session's directory; a hook
// that fails without `.catch` is absent, so the row is Claude Code's own.
//
// Every session has a directory and a plugin root of its own, so nothing a
// module keeps from one test reaches another. The plugin root serves this
// repository's tokens and locales.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { escapeControl } from "../lib/terminal-text.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const ROWS = "hooks/conversation-rows.mjs";
const BLOCKS = "hooks/conversation-blocks.mjs";
const readRepo = (relative) => readFileSync(`${REPO}${relative}`, "utf8");
const TOKENS = JSON.parse(readRepo("assets/brand/brand-tokens.json"));
const WORDS = (locale) => {
	const words = JSON.parse(readRepo(`locales/${locale}.json`)).experience.words;
	return new Proxy(words, {
		get(target, key) {
			assert.ok(typeof target[key] === "string", `locales/${locale}.json has no experience.words.${String(key)}`);
			return target[key];
		},
	});
};
const show = (value) => JSON.stringify(value);
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const colourValue = (name) => (TOKENS.color[name] ?? TOKENS.status[name]).value.toUpperCase();
const statusLook = (name, field = "symbol") => ({ icon: TOKENS.status[name][field], color: colourValue(name) });
function iconLook(name, field = "symbol") {
	const entry = TOKENS.icon[name];
	assert.ok(entry && entry.color, `brand-tokens.json has no icon.${name} with a color (R1.1)`);
	return { icon: entry[field], color: colourValue(entry.color) };
}

// The R8 table of marks.
const MARKS = [
	["◎", () => iconLook("search")],
	["✓", () => statusLook("success")],
	["✗", () => statusLook("error")],
	["→", () => statusLook("running")],
	["○", () => statusLook("pending")],
	["!", () => statusLook("warning")],
	["?", () => ({ icon: iconLook("decision").icon, color: colourValue("warning") })],
];

// --- The stub of Claude Code -----------------------------------------------------

const element = (el) => (props) => ({ el, props: props ?? {} });
const Box = element("Box");
const Text = element("Text");
const Markdown = element("Markdown");
globalThis.h = (type, props, ...children) => {
	const all = { ...(props ?? {}), ...(children.length > 0 ? { children } : {}) };
	return typeof type === "function" ? type(all) : { el: String(type), props: all };
};
globalThis.Fragment = element("Fragment");

async function rowsModule() {
	assert.ok(existsSync(`${REPO}${ROWS}`), `${ROWS} is missing (spec 0027, R8)`);
	const module = await import(pathToFileURL(`${REPO}${ROWS}`).href);
	assert.equal(typeof module.register, "function", `${ROWS} must export register(on, options)`);
	return module;
}

let sessions = 0;
const CONFIG = { version: 1, agents: {} };

// `config`: an object, a string (the file's bytes) or null (no file).
// `plugin`: files of the plugin that replace the repository's (null: missing).
// `project`: more files of the session's directory.
async function session({ config = CONFIG, env = {}, plugin = {}, project = {} } = {}) {
	const module = await rowsModule();
	const number = (sessions += 1);
	const directory = `/work/project-${number}`;
	const root = `/installed/plugin-${number}`;
	const reads = [];
	const violations = [];
	const registrations = [];
	const projectFiles = { ...project };
	if (config !== null) projectFiles["aria.config.json"] = typeof config === "string" ? config : JSON.stringify(config);
	const broken = { resolve: false };

	const read = async (path) => {
		const absolute = posix.resolve(directory, String(path));
		reads.push({ path: String(path), absolute });
		const missing = () => Object.assign(new Error(`ENOENT: ${absolute}`), { code: "ENOENT" });
		if (absolute.startsWith(`${root}/`)) {
			const relative = absolute.slice(root.length + 1);
			if (Object.hasOwn(plugin, relative)) {
				if (plugin[relative] === null) throw missing();
				return plugin[relative];
			}
			if (!existsSync(`${REPO}${relative}`)) throw missing();
			return readRepo(relative);
		}
		const relative = posix.relative(directory, absolute);
		if (Object.hasOwn(projectFiles, relative)) return projectFiles[relative];
		throw missing();
	};

	// Only what R8.13 allows; anything else is recorded.
	const only = (path, members) =>
		new Proxy(members, {
			get(target, key) {
				if (typeof key === "symbol") return undefined;
				if (!Object.hasOwn(target, key)) violations.push(`${path}.${key}`);
				return target[key];
			},
			set(_target, key) {
				violations.push(`${path}.${String(key)} =`);
				return true;
			},
		});
	const $ = only("$", {
		plugin: only("$.plugin", { root }),
		ui: only("$.ui", {
			resolve: () => {
				if (broken.resolve) throw new Error("drawing failed");
				return { Box, Text, Markdown };
			},
		}),
		fs: only("$.fs", { read }),
		env: only("$.env", { get: async (name) => env[name] }),
		session: only("$.session", { cwd: async () => directory }),
	});

	const on = (event, matcher, hook) => {
		const registration = { event, matcher: typeof matcher === "function" ? null : matcher, hook: hook ?? matcher, failed: null };
		registrations.push(registration);
		return {
			catch: (handler) => {
				registration.failed = handler;
			},
		};
	};
	await module.register(on, {});

	const matches = (matcher, component) => {
		const wanted = matcher?.component;
		if (wanted === undefined) return true;
		if (wanted instanceof RegExp) return wanted.test(component);
		return [wanted].flat().includes(component);
	};

	async function render(component, props, { surface = "terminal" } = {}) {
		const e = { component, surface, props, requestId: `row-${number}` };
		const engine = { el: "Engine", props: {} };
		const passed = [];
		const next = async (argument) => {
			passed.push(argument);
			return engine;
		};
		const hooks = registrations.filter((entry) => entry.event === "ui.render" && matches(entry.matcher, component));
		assert.ok(hooks.length <= 1, `one hook per component, ${component} has ${hooks.length}`);
		let out = engine;
		let failure = null;
		if (hooks.length === 1) {
			const [{ hook, failed }] = hooks;
			try {
				out = await hook($, e, next);
			} catch (error) {
				failure = error;
				const again = async (argument) => (passed.length > 0 ? engine : next(argument));
				Object.assign(again, { error, called: passed.length > 0 });
				out = failed ? await failed($, e, again) : engine;
			}
		}
		out ??= engine;
		assert.deepEqual(violations, [], "R8.13: the module reached something of $ it may not");
		return { out, engine, passed, e, failure, segments: segmentsOf(out) };
	}

	return { render, registrations, reads, directory, root, broken, violations };
}

// --- Reading a tree ------------------------------------------------------------------

// The texts of a tree in the order they are drawn, each with the colour, weight
// and horizontal offset it is drawn with.
function segmentsOf(tree) {
	const found = [];
	const walk = (node, style, offset) => {
		if (node === null || node === undefined || typeof node === "boolean") return;
		if (Array.isArray(node)) {
			for (const child of node) walk(child, style, offset);
			return;
		}
		if (typeof node !== "object") {
			const text = String(node);
			found.push({ kind: "text", text, ...style, offset: offset + (text.length - text.trimStart().length) });
			return;
		}
		const { el, props } = node;
		if (el === "Engine") {
			found.push({ kind: "engine", text: "", ...style, offset });
			return;
		}
		if (el === "Markdown") {
			found.push({ kind: "markdown", text: String(props.text), ...style, offset });
			return;
		}
		if (el === "Text") {
			const own = {
				color: props.color ?? style.color,
				bold: props.bold ?? style.bold,
				dim: props.dimColor ?? style.dim,
			};
			walk(props.children, own, offset);
			return;
		}
		let inside = offset + (props.paddingLeft ?? props.paddingX ?? props.padding ?? 0) + (props.marginLeft ?? props.marginX ?? 0);
		const children = [props.children].flat(Infinity);
		const isRow = !String(props.flexDirection ?? "row").startsWith("column");
		for (const child of children) {
			walk(child, style, inside);
			if (!isRow || child === null || typeof child !== "object") continue;
			// A fixed column, or blank text, pushes what follows it to the right.
			if (child.el === "Box" && typeof child.props.width === "number") inside += child.props.width;
			const own = child.el === "Text" ? [child.props.children].flat(Infinity).join("") : null;
			if (own !== null && own.length > 0 && own.trim() === "") inside += own.length;
		}
	};
	walk(tree, { color: undefined, bold: false, dim: false }, 0);
	return found;
}

const visible = (segments) => segments.filter((segment) => segment.kind !== "engine" && segment.text.trim() !== "");
const drawnText = (segments) =>
	segments
		.filter((segment) => segment.kind === "text")
		.map((segment) => segment.text)
		.join("")
		.replace(/\s+/g, " ");
const markdownOf = (segments) => segments.filter((segment) => segment.kind === "markdown").map((segment) => segment.text);
const colourOf = (segment) => String(segment.color).toUpperCase();

// Each Markdown part with the text drawn just before it: its icon or bullet.
function itemsOf(segments) {
	const items = [];
	let icon = null;
	for (const segment of visible(segments)) {
		if (segment.kind === "text") icon = segment;
		else {
			if (icon) items.push({ icon: icon.text.trim(), color: colourOf(icon), bold: icon.bold, offset: icon.offset, md: segment.text.trim() });
			icon = null;
		}
	}
	return items;
}

// The list bullets: the message's own icon may be a dot too, in Muted.
const bulletsOf = (segments) =>
	visible(segments).filter(
		(segment) => segment.kind === "text" && segment.text.trim() === "•" && colourOf(segment) === colourValue("lavender"),
	);

function assertLead(segments, { icon, color }, label) {
	const [first] = visible(segments);
	assert.ok(first, `${label}: the row draws nothing of its own`);
	assert.equal(first.kind, "text", `${label}: the row must open with an icon, got ${show(first.text)}`);
	assert.ok(first.text.trim().startsWith(icon), `${label}: expected the icon ${show(icon)}, got ${show(first.text)}`);
	assert.equal(colourOf(first), color, `${label}: the colour of ${show(icon)}`);
}

// Claude Code draws the row, as if the module were not there.
function assertEngine(result, label) {
	assert.equal(result.out, result.engine, `${label}: expected Claude Code's own row, got ${show(result.segments.map((s) => s.text))}`);
	for (const argument of result.passed) assert.deepEqual(argument, result.e, `${label}: next must get the event unchanged`);
}

const message = (text, isFirstOfReply = true) => ["AssistantMessage", { text, isFirstOfReply }];
const notice = (text, status, { durationMs, isExpanded = false } = {}) => [
	"UserMessage",
	{ text, origin: { kind: "task-notification" }, isExpanded, task: { status, ...(durationMs === undefined ? {} : { durationMs }) } },
];
const toolUse = (tool, input, state = {}) => [
	"ToolUse",
	{ tool_use_id: "toolu_1", tool, input, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, ...state },
];
const call = (tool, input) => ({ tool_use_id: `toolu_${tool}`, tool, input, isRunning: false, isErrored: false, isInterrupted: false });
const group = (calls, state = {}) => ["ToolGroup", { calls, isActive: false, isExpanded: false, isCallsOnly: true, ...state }];
const question = (count) => [
	"AskUserQuestion",
	{
		tool: "AskUserQuestion",
		questions: Array.from({ length: count }, (_, index) => ({
			question: `SENTINEL-question ${index}?`,
			header: `SENTINEL-header ${index}`,
			options: [{ label: "SENTINEL-yes", description: "SENTINEL-description" }],
			multiSelect: false,
		})),
	},
];

// One row of each component the module draws.
const SAMPLES = () => [
	message("✓ Done."),
	notice('Background command "Run tests" completed (exit code 0)', "completed", { durationMs: 1000 }),
	question(1),
	toolUse("Bash", { command: "npm test" }),
	group([call("Read", { file_path: "a" })]),
];

async function assertAllEngine(rows, label, options) {
	for (const [component, props] of SAMPLES()) {
		assertEngine(await rows.render(component, props, options), `${label}, ${component}`);
	}
}

async function assertAllDrawn(rows, label) {
	for (const [component, props] of SAMPLES()) {
		const result = await rows.render(component, props);
		assert.equal(result.failure, null, `${label}, ${component}: ${result.failure?.message}`);
		assert.notEqual(result.out, result.engine, `${label}, ${component}: the module must draw this row`);
	}
}

test("the tree reader: order, inherited colour and weight, and the offset of a column or a padding", () => {
	const tree = Box({
		flexDirection: "row",
		children: [
			Box({ width: 2, children: Text({ color: "#aaaaaa", children: "§" }) }),
			Box({
				flexDirection: "column",
				children: [
					Box({ paddingLeft: 0, children: [Box({ width: 2, children: Text({ children: "•" }) }), Markdown({ text: "one" })] }),
					Box({ paddingLeft: 2, children: [Text({ bold: true, color: "#bbbbbb", children: ["•", Text({ children: " x" })] }), Markdown({ text: "two" })] }),
				],
			}),
		],
	});
	const segments = segmentsOf(tree);
	assert.deepEqual(segments.map((segment) => segment.text), ["§", "•", "one", "•", " x", "two"]);
	assert.deepEqual([segments[3].color, segments[4].color, segments[4].bold], ["#bbbbbb", "#bbbbbb", true]);
	assert.ok(segments[3].offset > segments[1].offset, "the second bullet is further in");
	assert.deepEqual(itemsOf(segments).map((item) => [item.icon, item.md]), [["•", "one"], ["x", "two"]]);
});

// --- R8.1 -------------------------------------------------------------------------

test("R8.1: in a terminal, in a project with aria.config.json, each kind of row is drawn", async () => {
	await assertAllDrawn(await session(), "terminal");
});

test("R8.1: on another surface every row is Claude Code's", async () => {
	const rows = await session();
	for (const surface of ["desktop", "vscode", "mobile"]) await assertAllEngine(rows, surface, { surface });
});

test("R8.1: without an aria.config.json every row is Claude Code's", async () => {
	await assertAllEngine(await session({ config: null }), "no config");
});

// --- R8.2, R8.3 -------------------------------------------------------------------

test("R8.2: a message that starts with a mark opens with its icon and colour, without the mark", async () => {
	const rows = await session();
	for (const [mark, look] of MARKS) {
		for (const isFirstOfReply of [true, false]) {
			const { segments } = await rows.render(...message(`${mark} Looked at the thing.`, isFirstOfReply));
			assertLead(segments, look(), `mark ${mark}, first ${isFirstOfReply}`);
			assert.deepEqual(markdownOf(segments).map((text) => text.trim()), ["Looked at the thing."], `mark ${mark}`);
		}
	}
});

test("R8.2: the title line opens with ◆ in Violet and keeps every other character", async () => {
	const rows = await session();
	const title = "**◆ ARIA · Step 4 of 12 — Plan and approval**";
	const { segments } = await rows.render(...message(`${title}\n\nThe plan is ready.`));
	assertLead(segments, { icon: "◆", color: colourValue("violet") }, "title line");
	const markdown = markdownOf(segments).join("\n");
	assert.ok(markdown.includes("**ARIA · Step 4 of 12 — Plan and approval**"), show(markdown));
	assert.ok(markdown.includes("The plan is ready."), show(markdown));
});

test("R8.3: an unmarked message that opens a reply gets the neutral icon and keeps its text", async () => {
	const rows = await session();
	for (const text of ["Plain words.", "✓Done", "!important", "A ✓ inside.", "✓", "◆ a diamond", "**◆ other** words", "-5 degrees", "1.5 times"]) {
		const { segments } = await rows.render(...message(text));
		assertLead(segments, iconLook("message"), show(text));
		assert.deepEqual(markdownOf(segments), [text], `the text of ${show(text)}`);
	}
});

test("R8.3: an unmarked block that does not open the reply gets no neutral icon", async () => {
	const rows = await session();
	const result = await rows.render(...message("More words.", false));
	if (result.out !== result.engine) {
		assert.ok(!drawnText(result.segments).includes(iconLook("message").icon), show(drawnText(result.segments)));
		assert.deepEqual(markdownOf(result.segments), ["More words."]);
	}
});

// --- R8.4 -------------------------------------------------------------------------

const bullet = () => ({ icon: "•", color: colourValue("lavender") });

test("R8.4: a list item that starts with a mark or a checkbox opens with that icon; others with a lavender •", async () => {
	const rows = await session();
	const text = `Results:\n\n${MARKS.map(([mark]) => `- ${mark} item ${mark.codePointAt(0)}`).join("\n")}\n- [ ] open box\n- [x] ticked box\n- plain item\n* star item\n+ plus item\n- ✓glued mark`;
	const { segments } = await rows.render(...message(text));
	const expected = [
		...MARKS.map(([mark, look]) => ({ ...look(), md: `item ${mark.codePointAt(0)}` })),
		{ ...statusLook("pending"), md: "open box" },
		{ ...statusLook("success"), md: "ticked box" },
		{ ...bullet(), md: "plain item" },
		{ ...bullet(), md: "star item" },
		{ ...bullet(), md: "plus item" },
		{ ...bullet(), md: "✓glued mark" },
	];
	const items = itemsOf(segments).filter((item) => item.md !== "Results:");
	assert.deepEqual(
		items.map(({ icon, color, md }) => ({ icon, color, md })),
		expected,
		"one row per item: icon, colour and text",
	);
});

test("R8.4: a numbered item opens with its own number in bold Cyan, or with its mark's icon", async () => {
	const rows = await session();
	const { segments } = await rows.render(...message("Steps:\n\n3. third\n4. fourth\n5. ✓ fifth"));
	const items = itemsOf(segments).filter((item) => item.md !== "Steps:");
	assert.deepEqual(
		items.map(({ icon, color, md }) => ({ icon, color, md })),
		[
			{ icon: "3.", color: colourValue("cyan"), md: "third" },
			{ icon: "4.", color: colourValue("cyan"), md: "fourth" },
			{ ...statusLook("success"), md: "fifth" },
		],
	);
	assert.deepEqual(items.slice(0, 2).map((item) => item.bold), [true, true], "the numbers are bold");
});

test("R8.4: nesting is kept", async () => {
	const rows = await session();
	const { segments } = await rows.render(...message("- one\n  - two\n    - three\n- four\n\n1. five\n   - six"));
	const offset = Object.fromEntries(itemsOf(segments).map((item) => [item.md, item.offset]));
	assert.deepEqual(Object.keys(offset), ["one", "two", "three", "four", "five", "six"], show(offset));
	assert.ok(offset.two > offset.one, `two is inside one: ${show(offset)}`);
	assert.ok(offset.three > offset.two, `three is inside two: ${show(offset)}`);
	assert.equal(offset.four, offset.one, `four is beside one: ${show(offset)}`);
	assert.ok(offset.six > offset.five, `six is inside five: ${show(offset)}`);
});

test("R8.4, R8.5: a wrapped item is one item with all its lines, and text after the list is not one", async () => {
	const rows = await session();
	const { segments } = await rows.render(...message("- first line\n  second line\n- next\n\nAfter the list."));
	assert.equal(bulletsOf(segments).length, 2, `two items: ${show(drawnText(segments))}`);
	const [first] = itemsOf(segments);
	assert.match(first.md, /first line\s+second line/);
	assert.ok(markdownOf(segments).some((text) => text.includes("After the list.")));
});

// --- R8.5 -------------------------------------------------------------------------

const INSIDE = `- ✓ not a list\n1. nor this\n${MARKS.map(([mark]) => `${mark} nor this`).join("\n")}\n[ ] box\n\n- [x] last`;

// The part that must arrive whole, and the number of list items outside it.
const UNCHANGED = [
	["a fence", `Run:\n\n\`\`\`\n${INSIDE}\n\`\`\``, `\`\`\`\n${INSIDE}\n\`\`\``, 0],
	["a fence that opens the message", "```js\n* a\n```", "```js\n* a\n```", 0],
	["a tilde fence", "~~~\n- a\n~~~", "~~~\n- a\n~~~", 0],
	["a fence of four holding one of three", "````\n```\n- a\n```\n- b\n````", "````\n```\n- a\n```\n- b\n````", 0],
	["a fence never closed", "```\n- a\n1. b", "```\n- a\n1. b", 0],
	["a fence after a marked line", "✓ Done\n\n```\n✓ x\n- y\n```", "```\n✓ x\n- y\n```", 0],
	["a table", "| m | note |\n|---|---|\n| ✓ | - x |\n| [ ] | 1. y |", "| m | note |\n|---|---|\n| ✓ | - x |\n| [ ] | 1. y |", 0],
	["a table without outer pipes", "a | b\n--|--\n✓ | x", "a | b\n--|--\n✓ | x", 0],
	["a heading with a mark", "## ✓ Done\n\nWords.", "## ✓ Done", 0],
	["a heading that looks like an item", "Intro.\n\n# - not an item", "# - not an item", 0],
	["a heading right after an item", "- a\n## ✗ Title", "## ✗ Title", 1],
];

for (const [name, text, part, items] of UNCHANGED) {
	test(`R8.5: ${name} reaches Markdown unchanged`, async () => {
		const rows = await session();
		const { segments } = await rows.render(...message(text));
		assert.ok(markdownOf(segments).join("\n").includes(part), `expected ${show(part)} in ${show(markdownOf(segments))}`);
		const icons = visible(segments).filter((segment) => segment.kind === "text");
		// The message's own icon, and one per real item.
		assert.ok(icons.length <= 1 + items, `no icon for a line inside: ${show(icons.map((segment) => segment.text))}`);
	});
}

test("R8.5: a fence inside an item keeps its lines and makes no item", async () => {
	const rows = await session();
	const { segments } = await rows.render(...message("- item\n\n  ```\n  - inside\n  1. also\n  ```"));
	const markdown = markdownOf(segments).join("\n");
	for (const line of ["```", "- inside", "1. also"]) assert.ok(markdown.includes(line), `${show(line)} in ${show(markdown)}`);
	assert.equal(bulletsOf(segments).length, 1, show(drawnText(segments)));
});

// Messages made from a seeded generator: no word of one is ever lost.
test("R8.5: no character but a mark, a checkbox or a bullet is left out (seeded messages)", async () => {
	const rows = await session();
	let seed = 20261231;
	const random = (below) => {
		seed = (seed * 48271) % 2147483647;
		return seed % below;
	};
	const pick = (list) => list[random(list.length)];
	let word = 0;
	const words = () => Array.from({ length: 1 + random(3) }, () => `w${(word += 1)}`).join(" ");
	const block = () => {
		const mark = pick(MARKS)[0];
		return pick([
			() => [words(), words()],
			() => [`${mark} ${words()}`],
			() => [`- ${words()}`, `  - ${mark} ${words()}`, `  ${words()}`],
			() => [`- [${pick([" ", "x"])}] ${words()}`, `- ✓${words()}`],
			() => [`${1 + random(9)}. ${words()}`, `${1 + random(9)}. [link](http://e/${words().replaceAll(" ", "")}) ${words()}`],
			() => ["```", `- ${words()}`, `${mark} ${words()}`, "```"],
			() => ["| a | b |", "|---|---|", `| ${mark} | ${words()} |`],
			() => [`## ${mark} ${words()}`],
		])();
	};
	// The words that are not a mark, a checkbox or a bullet.
	const expected = (text) => {
		let fenced = false;
		return text.split("\n").flatMap((line) => {
			if (line.startsWith("```")) fenced = !fenced;
			const prose = fenced || line.startsWith("|") || line.startsWith("#") || line.startsWith("```");
			const kept = prose ? line : line.replace(/^\s*(?:(?:[-*+]|\d+\.)\s+)?(?:\[[ x]\] |[◎✓✗→○!?] )?/, "");
			return kept.split(/\s+/).filter(Boolean);
		});
	};
	for (let round = 0; round < 80; round += 1) {
		const text = Array.from({ length: 1 + random(5) }, () => block().join("\n")).join("\n\n");
		const result = await rows.render(...message(text));
		assert.equal(result.failure, null, `${show(text)}: ${result.failure?.message}`);
		const drawn = visible(result.segments).flatMap((segment) => segment.text.split(/\s+/).filter(Boolean));
		let at = 0;
		for (const wanted of expected(text)) {
			const next = drawn.indexOf(wanted, at);
			assert.ok(next >= 0, `round ${round}: ${show(wanted)} is lost from ${show(text)}: drawn ${show(drawn)}`);
			at = next + 1;
		}
	}
});

// --- R8.6 -------------------------------------------------------------------------

// A notice's row: the icon, the name in bold, the details in Muted.
function assertNotice(result, look, name, details, label) {
	const { segments } = result;
	assert.equal(result.failure, null, `${label}: ${result.failure?.message}`);
	assertLead(segments, look, label);
	const bold = segments.filter((segment) => segment.kind === "text" && segment.bold).map((segment) => segment.text).join("");
	assert.equal(bold.trim(), name, `${label}: the name, in bold`);
	// Whatever separates them: R8.6 fixes the details and their order.
	const words = (text) => text.replace(/[·,;|()—–]/g, " ").replace(/\s+/g, " ").trim();
	const muted = segments
		.filter((segment) => segment.kind === "text" && !segment.bold && colourOf(segment) === colourValue("muted"))
		.map((segment) => segment.text)
		.join(" ");
	assert.equal(words(muted), words(details.join(" ")), `${label}: the details, in Muted`);
}

const en = () => WORDS("en");

test("R8.6: a completed, a failed and a stopped command", async () => {
	const rows = await session();
	const cases = [
		['Background command "Run tests" completed (exit code 0)', "completed", "success", "Run tests", () => [en().completed, "12 s"]],
		['Background command "Run tests" failed with exit code 1', "failed", "error", "Run tests", () => [en().failed, `${en().exitCode} 1`, "12 s"]],
		['Background command "grep x" completed (exit code 1: No matches found)', "completed", "success", "grep x", () => [en().completed, `${en().exitCode} 1`, "12 s"]],
		['Background command "serve" was stopped', "killed", "skipped", "serve", () => [en().stopped, "12 s"]],
		['Agent "Final review" finished', "completed", "success", "Final review", () => [en().completed, "12 s"]],
		['Agent "Final review" was stopped by user', "killed", "skipped", "Final review", () => [en().stopped, "12 s"]],
		['Agent "Final review" was stopped by Claude', "killed", "skipped", "Final review", () => [en().stopped, "12 s"]],
	];
	for (const [text, status, look, name, details] of cases) {
		const result = await rows.render(...notice(text, status, { durationMs: 12_000 }));
		assertNotice(result, statusLook(look), name, details(), text);
	}
});

test("R8.6: under 60 s in seconds, from 60 s in whole minutes, rounded", async () => {
	const rows = await session();
	for (const [durationMs, shown] of [
		[1000, "1 s"],
		[45_000, "45 s"],
		[59_000, "59 s"],
		[60_000, "1 min"],
		[89_000, "1 min"],
		[90_000, "2 min"],
		[480_000, "8 min"],
		[undefined, null],
	]) {
		const result = await rows.render(...notice('Background command "x" completed (exit code 0)', "completed", { durationMs }));
		assertNotice(result, statusLook("success"), "x", [en().completed, ...(shown ? [shown] : [])], `${durationMs} ms`);
	}
});

test("R8.6: the name and the exit code are read from the end of the sentence", async () => {
	const rows = await session();
	const trap = 'grep "a" completed (exit code 0)';
	const failed = await rows.render(...notice(`Background command "${trap}" failed with exit code 2`, "failed"));
	assertNotice(failed, statusLook("error"), trap, [en().failed, `${en().exitCode} 2`], trap);
	const other = 'echo "b" failed with exit code 9';
	const passed = await rows.render(...notice(`Background command "${other}" completed (exit code 0)`, "completed"));
	assertNotice(passed, statusLook("success"), other, [en().completed], other);
});

test("R8.6, R8.11: a notice in pt-BR and in the nerd set", async () => {
	const rows = await session({ config: { ...CONFIG, locale: "pt-BR", display: { icons: "nerd" } } });
	const pt = WORDS("pt-BR");
	const result = await rows.render(...notice('Background command "x" failed with exit code 1', "failed", { durationMs: 480_000 }));
	assertNotice(result, statusLook("error", "nerd"), "x", [pt.failed, `${pt.exitCode} 1`, "8 min"], "pt-BR");
});

// --- R8.7 -------------------------------------------------------------------------

test("R8.7: another form, another status, a disagreement or a row in full is Claude Code's", async () => {
	const rows = await session();
	const done = 'Background command "x" completed (exit code 0)';
	const failed = 'Background command "x" failed with exit code 1';
	for (const [label, row] of [
		["an unknown status", notice(done, "paused")],
		["no status", notice(done, undefined)],
		["a status named like an object's member", notice(done, "constructor")],
		["another sentence", notice("Something else happened", "completed")],
		["another verb", notice('Background command "x" exploded', "failed")],
		["a waiting agent", notice('Agent "x" is waiting on its own background work', "completed")],
		["completed sentence, failed status", notice(done, "failed")],
		["completed sentence, killed status", notice(done, "killed")],
		["failed sentence, completed status", notice(failed, "completed")],
		["stopped sentence, completed status", notice('Background command "x" was stopped', "completed")],
		["finished agent, failed status", notice('Agent "x" finished', "failed")],
		["a row in full", notice(done, "completed", { isExpanded: true })],
		["a prompt the owner typed", ["UserMessage", { text: done, origin: { kind: "composer" }, isExpanded: false }]],
	]) {
		assertEngine(await rows.render(...row), label);
	}
});

// --- R8.8 -------------------------------------------------------------------------

test("R8.8: a line with the decision icon, Decision needed and the number of questions above the dialog", async () => {
	for (const locale of ["en", "pt-BR"]) {
		const rows = await session({ config: { ...CONFIG, locale } });
		const words = WORDS(locale);
		for (const [count, word] of [[1, words.question], [3, words.questions]]) {
			const [component, props] = question(count);
			const before = structuredClone(props);
			const read = [];
			const watched = props.questions.map(
				(entry, index) =>
					new Proxy(entry, {
						get(target, key) {
							read.push(`questions[${index}].${String(key)}`);
							return target[key];
						},
					}),
			);
			const given = { ...props, questions: watched };
			const result = await rows.render(component, given);
			assert.deepEqual(read, [], "R8.8: the module must not read the questions");
			assert.equal(result.passed.length, 1, "next is called once");
			assert.equal(result.passed[0].props, given, "next gets the same props object");
			assert.equal(result.passed[0].props.questions, watched, "and the same questions");
			assert.deepEqual(props, before, "the props are unchanged");

			const { segments } = result;
			assert.equal(segments.filter((segment) => segment.kind === "engine").length, 1, "the dialog is drawn once");
			assert.equal(segments.at(-1).kind, "engine", "the line is above the dialog");
			assertLead(segments, { icon: iconLook("decision").icon, color: colourValue("warning") }, `${locale} ${count}`);
			const line = drawnText(segments);
			assert.ok(line.includes(words.decisionNeeded), `${locale}: ${show(line)}`);
			assert.match(line, new RegExp(`(?<!\\d)${count} ${escapeRegex(word)}(?![\\p{L}])`, "u"), line);
			assert.doesNotMatch(line, /SENTINEL/);
		}
	}
});

// --- R8.9 -------------------------------------------------------------------------

const TOOLS = [
	["Bash", { command: "npm test", description: "Run the suite" }, "terminal", "npm test"],
	["Read", { file_path: "/repo/src/a.txt" }, "file", "/repo/src/a.txt"],
	["Write", { file_path: "/repo/src/b.txt", content: "SENTINEL" }, "file", "/repo/src/b.txt"],
	["Edit", { file_path: "/repo/src/c.txt", old_string: "SENTINEL", new_string: "SENTINEL" }, "file", "/repo/src/c.txt"],
	["Glob", { pattern: "src/**/*.mjs" }, "search", "src/**/*.mjs"],
	["Grep", { pattern: "needle" }, "search", "needle"],
	["Agent", { description: "Review the diff", prompt: "SENTINEL", subagent_type: "security" }, "agent", "Review the diff"],
	["WebFetch", { url: "https://example.test/page", prompt: "SENTINEL" }, "web", "https://example.test/page"],
	["WebSearch", { query: "nerd fonts" }, "web", "nerd fonts"],
];

test("R8.9: a tool row opens with the icon of its kind, then the name in bold and what it acts on", async () => {
	const rows = await session();
	for (const [tool, input, kind, shown] of TOOLS) {
		const { segments, failure } = await rows.render(...toolUse(tool, input));
		assert.equal(failure, null, `${tool}: ${failure?.message}`);
		assertLead(segments, { icon: iconLook(kind).icon, color: colourValue("success") }, tool);
		const name = segments.find((segment) => segment.kind === "text" && segment.bold);
		assert.equal(name?.text.trim(), tool, `${tool}: the name in bold`);
		const line = drawnText(segments);
		assert.ok(line.indexOf(shown) > line.indexOf(tool), `${tool}: expected ${show(shown)} after the name in ${show(line)}`);
		assert.doesNotMatch(line, /SENTINEL|\(\+/, `${tool}: ${line}`);
	}
});

test("R8.9: the icon's colour is the state of the call", async () => {
	const rows = await session();
	for (const [label, state, status] of [
		["running", { isRunning: true }, "running"],
		["success", {}, "success"],
		["error", { isErrored: true }, "error"],
		["interrupted", { isInterrupted: true }, "skipped"],
		["interrupted, which also errored", { isInterrupted: true, isErrored: true }, "skipped"],
	]) {
		const { segments } = await rows.render(...toolUse("Bash", { command: "sleep 1" }, state));
		assertLead(segments, { icon: iconLook("terminal").icon, color: colourValue(status) }, label);
	}
	const absent = toolUse("Bash", { command: "ls" });
	delete absent[1].isExpanded;
	const { segments } = await rows.render(...absent);
	assertLead(segments, { icon: iconLook("terminal").icon, color: colourValue("success") }, "isExpanded absent");
});

test("R8.9: only the first line, and how many more there are", async () => {
	const rows = await session();
	const three = drawnText((await rows.render(...toolUse("Bash", { command: "cat <<EOF\nrm -rf /tmp/x\nEOF" }))).segments);
	assert.ok(three.includes("cat <<EOF"), three);
	assert.ok(three.includes("(+2 lines)"), `three lines: ${three}`);
	assert.doesNotMatch(three, /rm -rf/, three);
	const two = drawnText((await rows.render(...toolUse("Bash", { command: "echo a\necho b" }))).segments);
	assert.match(two, /echo a.*\(\+1 lines?\)/, two);
	const described = drawnText((await rows.render(...toolUse("Agent", { description: "One\nTwo\nThree" }))).segments);
	assert.match(described, /One.*\(\+2 lines\)/, described);
	assert.doesNotMatch(described, /Two/);
	const long = `echo ${"x".repeat(300)}`;
	const whole = drawnText((await rows.render(...toolUse("Bash", { command: long }))).segments);
	assert.ok(whole.includes(long), "a long line of one is shown whole");
});

test("R8.9: any other tool and a row drawn in full are Claude Code's", async () => {
	const rows = await session();
	for (const tool of ["TodoWrite", "NotebookEdit", "mcp__server__Bash", "bash", "constructor", "toString", "__proto__"]) {
		assertEngine(await rows.render(...toolUse(tool, { command: "x" })), tool);
	}
	for (const [tool, input] of TOOLS) {
		assertEngine(await rows.render(...toolUse(tool, input, { isExpanded: true })), `${tool} in full`);
	}
});

test("R8.9, R8.12: a call with no input of its own never shows undefined", async () => {
	const rows = await session();
	for (const input of [{}, undefined, null, { command: 3 }]) {
		const { segments } = await rows.render(...toolUse("Bash", input));
		assert.doesNotMatch(drawnText(segments), /undefined|null|\[object/, show(input));
	}
});

// --- R8.10 ------------------------------------------------------------------------

// The name of a kind next to its count, in either order.
const counted = (line, count, name) =>
	new RegExp(`(?<!\\d)${count}\\s*×?\\s*${escapeRegex(name)}|${escapeRegex(name)}\\s*[:×(]?\\s*${count}(?!\\d)`, "u").test(line);

test("R8.10: a finished group of calls opens with the icon of its first call and counts the calls by kind", async () => {
	const calls = [
		call("Read", { file_path: "a" }),
		call("Grep", { pattern: "b" }),
		call("Write", { file_path: "c" }),
		call("Bash", { command: "d" }),
		call("Edit", { file_path: "e" }),
		call("Glob", { pattern: "f" }),
		call("WebSearch", { query: "g" }),
		call("Agent", { description: "h" }),
	];
	for (const locale of ["en", "pt-BR"]) {
		const rows = await session({ config: { ...CONFIG, locale } });
		const words = WORDS(locale);
		for (const [list, first] of [[calls, "file"], [[calls[3], ...calls.slice(0, 3)], "terminal"]]) {
			const { segments, failure } = await rows.render(...group(list));
			assert.equal(failure, null, failure?.message);
			const [lead] = visible(segments);
			assert.ok(lead?.text.trim().startsWith(iconLook(first).icon), `the first call's icon: ${show(lead?.text)}`);
			assert.ok(lead.color, "the icon has a colour");
			assert.notEqual(colourOf(lead), colourValue("muted"), "a finished group is not Muted");
		}
		const line = drawnText((await rows.render(...group(calls))).segments);
		for (const [count, key] of [[3, "groupFile"], [2, "groupSearch"], [1, "groupTerminal"], [1, "groupWeb"], [1, "groupAgent"]]) {
			assert.ok(counted(line, count, words[key]), `${locale}: expected ${count} ${words[key]} in ${show(line)}`);
		}
	}
});

test("R8.10: any other group is Claude Code's", async () => {
	const rows = await session();
	const calls = [call("Read", { file_path: "a" })];
	const absent = group(calls);
	delete absent[1].isCallsOnly;
	for (const [label, row] of [
		["more than calls", group(calls, { isCallsOnly: false })],
		["isCallsOnly absent", absent],
		["drawn in full", group(calls, { isExpanded: true })],
		["still active", group(calls, { isActive: true })],
	]) {
		assertEngine(await rows.render(...row), label);
	}
});

// --- R8.11 ------------------------------------------------------------------------

test("R8.11: the icon set follows display.icons and ARIA_ICONS", async () => {
	for (const [config, env, field] of [
		[CONFIG, {}, "symbol"],
		[{ ...CONFIG, display: { icons: "nerd" } }, {}, "nerd"],
		[{ ...CONFIG, display: { icons: "ascii" } }, {}, "ascii"],
		[{ ...CONFIG, display: { icons: "nerd" } }, { ARIA_ICONS: "unicode" }, "symbol"],
		[CONFIG, { ARIA_ICONS: "nerd" }, "nerd"],
		[{ ...CONFIG, display: { icons: "nerd" } }, { ARIA_ICONS: "bogus" }, "nerd"],
	]) {
		const rows = await session({ config, env });
		const label = `display.icons ${config.display?.icons}, ARIA_ICONS ${env.ARIA_ICONS}`;
		const marked = await rows.render(...message("✓ Done."));
		assertLead(marked.segments, statusLook("success", field), label);
		const tool = await rows.render(...toolUse("Read", { file_path: "a" }));
		assertLead(tool.segments, { icon: iconLook("file", field).icon, color: colourValue("success") }, label);
	}
});

const OTHER_TOKENS = () => {
	const tokens = structuredClone(TOKENS);
	tokens.status.success = { ...tokens.status.success, symbol: "§", value: "#010203" };
	return JSON.stringify(tokens);
};
const OTHER_WORDS = () => {
	const locale = JSON.parse(readRepo("locales/en.json"));
	locale.experience.words.decisionNeeded = "Zed decides";
	return JSON.stringify(locale);
};

test("R8.11: the tokens and the words come from the plugin's directory, never from a copy of its own", async () => {
	const rows = await session({ plugin: { "assets/brand/brand-tokens.json": OTHER_TOKENS(), "locales/en.json": OTHER_WORDS() } });
	const marked = await rows.render(...message("✓ Done."));
	assertLead(marked.segments, { icon: "§", color: "#010203" }, "the plugin's tokens");
	assert.ok(drawnText((await rows.render(...question(1))).segments).includes("Zed decides"));
});

test("R8.11: the same paths in the project change nothing, and only aria.config.json is read from it", async () => {
	const rows = await session({
		project: { "assets/brand/brand-tokens.json": OTHER_TOKENS(), "locales/en.json": OTHER_WORDS() },
	});
	const marked = await rows.render(...message("✓ Done."));
	assertLead(marked.segments, statusLook("success"), "the plugin's tokens, not the project's");
	assert.ok(drawnText((await rows.render(...question(1))).segments).includes(en().decisionNeeded));
	await assertAllDrawn(rows, "with decoys");
	const ofProject = rows.reads.filter(({ absolute }) => !absolute.startsWith(`${rows.root}/`));
	assert.deepEqual([...new Set(ofProject.map(({ absolute }) => absolute))], [`${rows.directory}/aria.config.json`]);
});

test("R8.11: a config, tokens or locale that cannot be read, or an unknown locale, leaves every row to Claude Code", async () => {
	for (const [label, options] of [
		["a broken config", { config: "{ not json" }],
		["locale fr", { config: { ...CONFIG, locale: "fr" } }],
		["locale ../../x", { config: { ...CONFIG, locale: "../../x" } }],
		["a locale that is not a string", { config: { ...CONFIG, locale: 3 } }],
		["no tokens", { plugin: { "assets/brand/brand-tokens.json": null } }],
		["broken tokens", { plugin: { "assets/brand/brand-tokens.json": "{ not json" } }],
		["no locale file", { plugin: { "locales/en.json": null } }],
		["a broken locale file", { plugin: { "locales/en.json": "{ not json" } }],
	]) {
		const rows = await session(options);
		await assertAllEngine(rows, label);
		for (const { path } of rows.reads) {
			assert.doesNotMatch(path, /\.\.|(^|\/)x(\.json)?$/, `${label}: ${path} was made part of a path`);
		}
	}
});

// --- R8.12 ------------------------------------------------------------------------

test("R8.12: a drawing that throws gives Claude Code's row, and the next row is drawn", async () => {
	const rows = await session();
	assert.ok(rows.registrations.length > 0);
	for (const { matcher, failed } of rows.registrations) {
		assert.equal(typeof failed, "function", `the hook on ${matcher?.component} has no .catch`);
	}
	for (const [component, props] of SAMPLES()) {
		rows.broken.resolve = true;
		const thrown = await rows.render(component, props);
		assert.notEqual(thrown.failure, null, `fixture: ${component} must have thrown`);
		assertEngine(thrown, `${component} that throws`);
		rows.broken.resolve = false;
		const after = await rows.render(component, props);
		assert.notEqual(after.out, after.engine, `${component} is drawn again afterwards`);
	}
});

// --- R8.13 ------------------------------------------------------------------------

test("R8.13: the module hooks only ui.render", async () => {
	const rows = await session();
	assert.deepEqual([...new Set(rows.registrations.map((entry) => entry.event))], ["ui.render"]);
	assert.deepEqual(
		rows.registrations.map((entry) => entry.matcher?.component).flat().sort(),
		["AskUserQuestion", "AssistantMessage", "ToolGroup", "ToolUse", "UserMessage"],
	);
});

// The code of a source file without its comments; each string literal is
// replaced by `"§n"`, the text of a template or a regular expression is left
// out, and the expressions of a template stay.
function codeOf(source) {
	const strings = [];
	let code = "";
	let index = 0;
	const templates = [];
	let depth = 0;
	const regexMayStart = () => {
		const before = code.trimEnd();
		return before === "" || /[(,=:[!&|?{};+\-*%<>~^}]$/.test(before) || /\b(return|typeof|case|in|of|new|delete|void|throw|await|yield|else|do)$/.test(before);
	};
	const template = () => {
		for (; index < source.length; index += 1) {
			if (source[index] === "\\") index += 1;
			else if (source[index] === "`") {
				index += 1;
				code += "`";
				return;
			} else if (source.startsWith("${", index)) {
				index += 2;
				code += " (";
				templates.push(depth);
				return;
			}
		}
	};
	while (index < source.length) {
		const char = source[index];
		if (source.startsWith("//", index)) {
			while (index < source.length && source[index] !== "\n") index += 1;
		} else if (source.startsWith("/*", index)) {
			const end = source.indexOf("*/", index + 2);
			index = end < 0 ? source.length : end + 2;
			code += " ";
		} else if (char === '"' || char === "'") {
			let text = "";
			for (index += 1; index < source.length && source[index] !== char; index += 1) {
				if (source[index] === "\\") index += 1;
				text += source[index];
			}
			index += 1;
			code += `"§${strings.push(text) - 1}"`;
		} else if (char === "`") {
			code += "`";
			index += 1;
			template();
		} else if (char === "/" && regexMayStart()) {
			let inClass = false;
			for (index += 1; index < source.length; index += 1) {
				if (source[index] === "\\") index += 1;
				else if (source[index] === "[") inClass = true;
				else if (source[index] === "]") inClass = false;
				else if (source[index] === "/" && !inClass) break;
			}
			index += 1;
			while (/[a-z]/.test(source[index] ?? "")) index += 1;
			code += "0";
		} else if (char === "}" && templates.length > 0 && templates.at(-1) === depth) {
			templates.pop();
			code += ") ";
			index += 1;
			template();
		} else {
			if (char === "{") depth += 1;
			if (char === "}") depth -= 1;
			code += char;
			index += 1;
		}
	}
	return { code, strings };
}

// What a file of the module may not hold (R8.13, SEC-0027-P12, P26).
function sourceProblems(source, { usesDollar }) {
	const { code, strings } = codeOf(source);
	const problems = [];
	const text = (placeholder) => strings[Number(placeholder)];
	for (const [, name] of code.matchAll(/(?<![\w$.])(fetch|WebSocket|XMLHttpRequest|process|globalThis|eval|Function|require)(?![\w$])/g)) {
		problems.push(`uses ${name}`);
	}
	if (/(?<![\w$.])import\s*\(/.test(code)) problems.push("a dynamic import()");
	for (const [, at] of code.matchAll(/(?<![\w$.])(?:from|import)\s*"§(\d+)"/g)) {
		if (text(at) !== "./conversation-blocks.mjs") problems.push(`imports ${text(at)}`);
	}
	for (const found of code.matchAll(/(?<![\w$])\$(?![\w$])/g)) {
		const before = code.slice(0, found.index).trimEnd();
		const after = code.slice(found.index + 1).trimStart();
		const allowed =
			/^\??\.\s*(ui\s*\??\.\s*resolve|fs\s*\??\.\s*read|env\s*\??\.\s*get|session\s*\??\.\s*cwd)\s*\(/.test(after) ||
			/^\??\.\s*plugin\s*\??\.\s*root(?![\w$])/.test(after) ||
			(/[(,]$/.test(before) && /^[,)]/.test(after)) ||
			after.startsWith("=>");
		if (!usesDollar) problems.push("names $");
		else if (!allowed) problems.push(`another use of $, or an alias of it: …${before.slice(-25)}$${after.slice(0, 25)}…`);
	}
	for (const found of code.matchAll(/(?<![\w$.])on(?![\w$])/g)) {
		const before = code.slice(0, found.index).trimEnd();
		const after = code.slice(found.index + 2).trimStart();
		const call = /^\(\s*"§(\d+)"/.exec(after);
		if (call) {
			if (text(call[1]) !== "ui.render") problems.push(`hooks ${text(call[1])}`);
		} else if (!(/[(,]$/.test(before) && /^[,)]/.test(after))) {
			problems.push(`another use of on, or an alias of it: …${before.slice(-25)}on${after.slice(0, 25)}…`);
		}
	}
	return problems;
}

test("R8.13: the source check passes allowed code and words in comments and strings", () => {
	const clean = [
		'import { blocksOf } from "./conversation-blocks.mjs";',
		"// fetch, process and eval are only words here; $.tool.call too",
		"/* globalThis.WebSocket, import() and Function */",
		'const words = ["fetch", \'process\', `eval ${1} Function import(`, /WebSocket\\$$/];',
		"export function register(on, options) {",
		'\ton("ui.render", { component: "ToolUse" }, async ($, e, next) => {',
		"\t\tconst root = $.plugin.root;",
		"\t\tconst file = await $.fs.read(`${root}/x`);",
		"\t\tconst cwd = await $.session.cwd(), rows = await $.env.get(\"ARIA_ROWS\");",
		"\t\tconst { Box } = $.ui.resolve(e);",
		"\t\treturn load($, cwd);",
		"\t}).catch(($, e, next) => next(e));",
		"}",
	].join("\n");
	assert.deepEqual(sourceProblems(clean, { usesDollar: true }), []);
});

test("R8.13: the source check refuses each forbidden form", () => {
	for (const bad of [
		'fetch("x")',
		"new WebSocket(url)",
		"process.env.HOME",
		"globalThis.x = 1",
		'eval("1")',
		'Function("return 1")()',
		'await import("./other.mjs")',
		'import x from "node:fs";',
		'export * from "./other.mjs";',
		'$.tool.call("Bash")',
		"$.fs.write(a, b)",
		"$.plugin.name",
		'$["fs"]',
		"const alias = $;",
		"const { fs } = $;",
		"const box = { a: $ };",
		"`${$.turn.abort()}`",
		'on("tool.call", hook)',
		"const hook = on;",
	]) {
		assert.notDeepEqual(sourceProblems(bad, { usesDollar: true }), [], `the check must refuse ${bad}`);
	}
});

test("R8.13: both files of the module pass the source check", () => {
	for (const [file, usesDollar] of [[ROWS, true], [BLOCKS, false]]) {
		assert.ok(existsSync(`${REPO}${file}`), `${file} is missing (design.md §1, "Pure part")`);
		assert.deepEqual(sourceProblems(readRepo(file), { usesDollar }), [], file);
	}
});

// --- R8.14 ------------------------------------------------------------------------

const command = (script, timeout, guard = true) => ({
	type: "command",
	command: `node "\${CLAUDE_PLUGIN_ROOT}/hooks/${script}"${guard ? " || exit 2" : ""}`,
	timeout,
});
const HOOKS = {
	UserPromptSubmit: [{ hooks: [command("prompt-hook.mjs", 10, false)] }],
	PreToolUse: [
		{ matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__.*|Monitor", hooks: [command("tool-guard.mjs", 15)] },
		{ matcher: "Bash|Monitor", hooks: [command("push-gate.mjs", 300)] },
		{ matcher: "AskUserQuestion", hooks: [command("question-hook.mjs", 10)] },
		{ matcher: "*", hooks: [command("tool-guard.mjs", 15)] },
	],
	PostToolUse: [{ matcher: "AskUserQuestion", hooks: [command("question-hook.mjs", 10, false)] }],
	Stop: [{ hooks: [command("tool-guard.mjs", 15, false)] }],
	SubagentStop: [{ hooks: [command("tool-guard.mjs", 15, false)] }],
};

test("R8.14: hooks.json names the module and keeps its hooks object byte for byte", () => {
	const wiring = JSON.parse(readRepo("hooks/hooks.json"));
	assert.equal(JSON.stringify(wiring.hooks), JSON.stringify(HOOKS), "the hooks object changed");
	assert.deepEqual(wiring.modules, ["./conversation-rows.mjs"], "hooks.json names the module");
	assert.deepEqual(Object.keys(wiring).sort(), ["description", "hooks", "modules"]);
});

// --- R8.15 ------------------------------------------------------------------------

// Every character the pattern of `escapeControl` covers.
const CONTROLS = [
	[0x00, 0x1f],
	[0x7f, 0x9f],
	[0x202a, 0x202e],
	[0x2066, 0x2069],
].flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => String.fromCharCode(from + index)));

test("R8.15: control characters in a command, a path, a notice and an agent's name are drawn escaped", async () => {
	assert.equal(CONTROLS.length, 74);
	const rows = await session();
	for (const char of CONTROLS) {
		const value = `x${char}y`;
		const places = [
			["a notice's name", notice(`Background command "${value}" completed (exit code 0)`, "completed")],
			["an agent's name", notice(`Agent "${value}" finished`, "completed")],
			// A line feed starts a new line of a command, a path or a description (R8.9).
			...(char === "\n"
				? []
				: [
						["a command", toolUse("Bash", { command: value })],
						["a path", toolUse("Read", { file_path: value })],
						["a description", toolUse("Agent", { description: value })],
					]),
		];
		for (const [place, row] of places) {
			const label = `${place} with U+${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
			const { segments, failure } = await rows.render(...row);
			assert.equal(failure, null, `${label}: ${failure?.message}`);
			const texts = segments.map((segment) => segment.text).join("");
			assert.ok(texts.includes(escapeControl(value)), `${label}: expected ${show(escapeControl(value))} in ${show(texts)}`);
			assert.ok(!texts.includes(char), `${label}: the raw character is drawn: ${show(texts)}`);
		}
	}
});

// --- R8.16 ------------------------------------------------------------------------

test("R8.16: with ARIA_ROWS=off every row is Claude Code's", async () => {
	await assertAllEngine(await session({ env: { ARIA_ROWS: "off" } }), "ARIA_ROWS=off");
});

test("R8.16: any other value of ARIA_ROWS, or none, leaves the rows on", async () => {
	for (const value of [undefined, "on", "", "OFF", "0", "false", "off "]) {
		await assertAllDrawn(await session({ env: value === undefined ? {} : { ARIA_ROWS: value } }), `ARIA_ROWS=${show(value)}`);
	}
});
