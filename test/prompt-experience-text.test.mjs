// Spec 0027: the text of the skills, of the brand identity, of the presentation
// guide and of the README (R2.9, R5, R7, R8.16, R9).
// The checks match what the text must say, not one wording of it. Each test
// names the R#.# it proves.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

// A section runs from its heading to the next heading of the same or a higher level.
function sections(text) {
	const lines = text.split("\n");
	const headings = lines.flatMap((line, index) => {
		const match = /^(#{1,6}) (.*)$/.exec(line);
		return match ? [{ index, level: match[1].length, title: match[2] }] : [];
	});
	return headings.map((heading) => {
		const next = headings.find((other) => other.index > heading.index && other.level <= heading.level);
		return { ...heading, body: lines.slice(heading.index + 1, next?.index).join("\n") };
	});
}

// Paragraphs and list items, each on one line.
const blocks = (text) =>
	text
		.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.) )/)
		.map((block) => block.replace(/\s+/g, " ").trim())
		.filter(Boolean);

const sentences = (text) => blocks(text).flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z`*~([])/));
const NEGATED = /\b(no|not|never|neither|nor|without|don't|doesn't)\b/i;

function assertSays(haystack, patterns, label) {
	for (const pattern of patterns) assert.match(haystack, pattern, `${label}: expected ${pattern} in: ${haystack}`);
}

const someOf = (list, patterns, label) => {
	const found = list.find((entry) => patterns.every((pattern) => pattern.test(entry)));
	assert.ok(found, `${label}: no passage holds all of ${patterns.join(" ")} among:\n${list.join("\n")}`);
	return found;
};

// --- R5: skills/orchestrate/SKILL.md ----------------------------------------------

function presentation() {
	const found = sections(read("skills/orchestrate/SKILL.md")).find((section) => /presentation/i.test(section.title));
	assert.ok(found, 'skills/orchestrate/SKILL.md must have a "Presentation" section');
	return found.body;
}

test("R5.1: each of the twelve steps opens with one ARIA title line, in the owner's language", () => {
	const body = presentation().replace(/\s+/g, " ");
	assertSays(
		body,
		[
			/\*\*[^*]{0,40}ARIA · Step N of 12 — [^*]{1,40}\*\*/,
			/twelve steps|each (of the )?(12 )?steps?|every step/i,
			/before any (other )?text|first line|before anything else/i,
			/owner'?s language|language of the owner/i,
		],
		"R5.1",
	);
});

test("R5.2: aria status --markdown at steps 4, 6 and 11 and after every accepted handoff", () => {
	someOf(blocks(presentation()), [/aria status --markdown/, /\b4\b/, /\b6\b/, /\b11\b/, /accepted handoff|handoff[^.]*accept/i], "R5.2");
});

test("R5.3: a Decision needed block before every question; the approval question stays as the template gives it", () => {
	const body = presentation().replace(/\s+/g, " ");
	assertSays(
		body,
		[
			/\*\*[^*]{0,40}Decision needed\*\*/,
			/before (every|each|any)[^.]{0,80}(AskUserQuestion|question)/i,
			/AskUserQuestion/,
			/(asked |question )?(in|as) (plain )?text/i,
			/question in bold|bold(ed)? question/i,
		],
		"R5.3",
	);
	someOf(
		sentences(presentation()),
		[/approval question/i, /option/i, /verbatim|exactly|unchanged|as the (approval )?template|never (change|edit)|not (change|edit)/i],
		"R5.3: the approval question",
	);
});

// Amended by R9.5: the line starts with the mark of the status, which the rows
// draw, and no longer with the glyph of the owner's icon set.
test("R5.4, R9.5: each dispatch and each handoff is one line that starts with the mark: agent, task id, what it does or did", () => {
	const block = someOf(
		blocks(presentation()),
		[/dispatch/i, /handoff/i, /(one|a single) line/i, /\bmark\b/i, /agent/i, /task id/i, /does|did/i],
		"R5.4",
	);
	assert.match(block, /(start|begin|open)[^.]{0,40}\bmark\b|\bmark\b[^.]{0,20}first/i, `R9.5: the line starts with the mark: ${block}`);
	for (const sentence of sentences(block)) {
		if (/glyph/i.test(sentence)) assert.match(sentence, NEGATED, `R9.5: no glyph of the owner's icon set: ${sentence}`);
	}
	const examples = presentation()
		.split("\n")
		.filter((line) => /· T\d+ ·/.test(line));
	assert.ok(examples.length >= 2, `an example of a dispatch and of a handoff: ${examples.join(" / ")}`);
	for (const line of examples) assert.match(line, /^[◎✓✗→○!?] /, `R9.5: the example starts with a mark: ${line}`);
});

test("R5.5: the skill asks for no colour and no emoji in the Lead's messages", () => {
	const body = presentation();
	for (const sentence of sentences(read("skills/orchestrate/SKILL.md"))) {
		if (!/\b(colou?r(ed|s)?|emojis?)\b/i.test(sentence)) continue;
		assert.match(sentence, NEGATED, `a sentence about colour or emojis must forbid them: ${sentence}`);
	}
	assert.doesNotMatch(body, /\p{Extended_Pictographic}/u, "no emoji in the Presentation section");
	assert.doesNotMatch(body, /\x1b|\\x1b|\\u001b|\\033/, "no escape code in the Presentation section");
});

// --- R2.9: skills/setup/SKILL.md --------------------------------------------------

const setup = () => read("skills/setup/SKILL.md");
const COMMAND = /node\s+\\?"[^\n"]*bin\/aria\.mjs[^\n"]{0,3}\\?"\s+statusline/;

test("R2.9: setup writes node <absolute bin/aria.mjs> statusline to .claude/settings.local.json, keeping other keys", () => {
	const text = setup();
	const flat = text.replace(/\s+/g, " ");
	assertSays(flat, [/\.claude\/settings\.local\.json/, /statusLine/, /absolute/i], "R2.9");
	assert.match(text, COMMAND, 'R2.9: the command form node "<absolute path>/bin/aria.mjs" statusline');
	assert.match(flat, /"type"\s*:\s*"command"|type `?command`?/i, "R2.9: an entry of type command");
	assert.match(flat, /(every|all)( the)? other keys?|keep(s|ing)?[^.]{0,30}other keys?|other keys?[^.]{0,30}(kept|unchanged)/i, "R2.9: keep every other key");
	assert.match(flat, /remove[^.]{0,80}(statusLine|status line|entry|key)|(statusLine|status line|entry|key)[^.]{0,80}remov/i, "R2.9: how to remove it");
});

test("R2.9: setup never writes the committed or the global settings file", () => {
	const all = sentences(setup());
	for (const [label, pattern] of [
		["~/.claude/settings.json", /~\/\.claude\/settings\.json|global (settings )?file/i],
		[".claude/settings.json", /(?<!~\/)\.claude\/settings\.json/],
	]) {
		const naming = all.filter((sentence) => pattern.test(sentence));
		assert.ok(naming.length > 0, `R2.9: the skill must say it never writes ${label}`);
		for (const sentence of naming) assert.match(sentence, NEGATED, `R2.9: ${label} only to forbid it: ${sentence}`);
	}
});

test("R2.9: check-ignore first, ask before replacing a statusLine, run setup again after an upgrade", () => {
	const flat = setup().replace(/\s+/g, " ");
	assertSays(
		flat,
		[
			/git check-ignore/,
			/not (yet )?ignored|isn'?t ignored/i,
			/(write nothing|do not write|not write|nothing is written|before writing|only (after|when|once|if))/i,
			/(already|existing)[^.]{0,60}statusLine|statusLine[^.]{0,60}(already|exists)/i,
			/ask[^.]{0,80}(before )?replac|replac[^.]{0,80}ask/i,
			/(again|re-?run)[^.]{0,80}upgrad|upgrad[^.]{0,80}(again|re-?run)/i,
		],
		"R2.9",
	);
});

test("R2.9: refreshing the status line is its own step, open when aria.config.json exists, without Write or Replace", () => {
	const step = sections(setup()).find((section) => /status[ -]?line/i.test(section.title));
	assert.ok(step, "R2.9: a heading of its own for the status line");
	const flat = `${step.title}. ${step.body}`.replace(/\s+/g, " ");
	assertSays(
		flat,
		[
			/aria\.config\.json[^.]{0,60}(already|exist)|(already|existing|exists)[^.]{0,60}aria\.config\.json|(already|even)[^.]{0,40}\bconfig/i,
			/refresh|again|upgrad|update/i,
		],
		"R2.9: the status line step",
	);
	someOf(
		sentences(`${step.body}`),
		[NEGATED, /\bWrite\b|\bReplace\b|aria init|[Rr]eplac(e|es|ing) (the |your |an )?(existing )?(config|`?aria\.config)/],
		"R2.9: the step needs neither Write nor Replace",
	);
	for (const sentence of sentences(step.body)) {
		if (/aria init[^`]*--replace|--replace/.test(sentence)) {
			assert.match(sentence, NEGATED, `R2.9: the status line step never runs aria init --replace: ${sentence}`);
		}
	}
	assert.doesNotMatch(step.body, /^\s*(\$ )?aria init\b.*--replace/m, "no aria init --replace command in the step");
});

// Each numbered item of the status line step, on one line.
const statusLineItem = (pattern) => {
	const step = sections(setup()).find((section) => /status[ -]?line/i.test(section.title));
	return someOf(
		step.body.split(/\n(?=\d+\. )|\n\s*\n(?!\s)/).map((item) => item.replace(/\s+/g, " ").trim()),
		[pattern],
		"R2.9: the status line step",
	);
};

test("SEC-0027-F1: setup stops, writing nothing, when the settings file is still not ignored after the second check", () => {
	const item = statusLineItem(/git check-ignore/);
	const stop = someOf(sentences(item), [/still/i, /not ignored/i], "SEC-0027-F1");
	assertSays(stop, [/write nothing/i, /stop/i], "SEC-0027-F1");
	assertSays(item, [/track(s|ed)\b/i, /git rm --cached/], "SEC-0027-F1: the cause and the owner's way out");
});

test("SEC-0027-F2: a path taken from PATH is shown, and confirmed by the owner, before anything is written", () => {
	const item = statusLineItem(/command -v aria/);
	const confirm = someOf(sentences(item), [/show/i, /path/i, /ask|confirm/i], "SEC-0027-F2");
	assertSays(confirm, [/before/i], "SEC-0027-F2");
	assertSays(item, [/(if not|on no|otherwise|do(es)? not confirm)[^.]{0,40}write nothing/i], "SEC-0027-F2: a refusal writes nothing");
});

// --- R7: docs/brand/identity.md ---------------------------------------------------

const identity = () => read("docs/brand/identity.md");
const tokens = () => JSON.parse(read("assets/brand/brand-tokens.json"));
const code = (glyph) => `U+${glyph.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;

test("R7.1: the identity lists symbol, Nerd Font code point and ASCII fallback per status and section icon", () => {
	const rows = identity()
		.split("\n")
		.filter((line) => line.trim().startsWith("|"))
		.map((line) => ({ line, cells: line.split("|").slice(1, -1).map((cell) => cell.replace(/[`*]/g, "").trim()) }));
	const { status, icon } = tokens();
	const every = [...Object.entries(status).map((e) => ["status", ...e]), ...Object.entries(icon).map((e) => ["icon", ...e])];
	for (const [group, name, entry] of every) {
		const named = rows.filter(
			({ line, cells }) => [name, `${group}.${name}`, `${name} icon`].includes(cells[0]?.toLowerCase()) && /U\+[0-9A-F]{4}/i.test(line),
		);
		assert.ok(named.length > 0, `R7.1: no table row with a code point for ${group}.${name}`);
		for (const { line, cells } of named) {
			assert.deepEqual(line.match(/U\+[0-9A-F]{4}/gi), [code(entry.nerd)], `R7.1: ${name} is ${code(entry.nerd)}: ${line}`);
			for (const field of ["symbol", "ascii"]) {
				if (entry[field] === "") continue;
				assert.ok(cells.slice(1).some((cell) => cell.includes(entry[field])), `R7.1: ${name} ${field} ${entry[field]}: ${line}`);
			}
			// Amended: the colour of each section icon, by its token name or value.
			if (group === "icon") {
				assert.ok(entry.color, `R7.1: the token icon.${name} has no color`);
				const value = (tokens().color[entry.color] ?? status[entry.color]).value;
				const wanted = [entry.color.toLowerCase(), value.toLowerCase()];
				assert.ok(
					cells.slice(1).some((cell) => wanted.includes(cell.toLowerCase())),
					`R7.1: ${name} is drawn in ${entry.color} (${value}): ${line}`,
				);
			}
		}
	}
	const listed = new Set((identity().match(/U\+F[0-9A-F]{3}/gi) ?? []).map((value) => value.toUpperCase()));
	const known = new Set(every.map(([, , entry]) => code(entry.nerd)));
	assert.deepEqual([...listed].filter((value) => !known.has(value) && value !== "U+F2E0" && value !== "U+F000"), []);
});

test("R7.1: the aria row gives the brand's mark as its Nerd Font glyph", () => {
	const row = identity()
		.split("\n")
		.find((line) => /^\|\s*`?(icon\.)?aria`?\s*\|/.test(line));
	assert.ok(row, "R7.1: no table row for the aria icon");
	assert.match(row, /U\+25C6/, row);
	assert.match(row, /◆/, row);
	assert.doesNotMatch(row, /U\+F0E7/, `the bolt is gone: ${row}`);
});

test("R7.2: the Nerd Font set is an opt-in for semantic icons only, ARIA ships no font and emojis stay excluded", () => {
	// One section below the page title says all of it.
	const found = sections(identity())
		.filter((section) => section.level > 1 && /nerd font/i.test(`${section.title}\n${section.body}`))
		.map((section) => section.body.replace(/\s+/g, " "));
	assert.ok(found.length > 0, "R7.2: no section of identity.md mentions the Nerd Font set");
	const rules = [
		/opt-?in/i,
		/semantic/i,
		/(ships|bundles|includes|distributes) no (font|glyph)|no font is (shipped|bundled|included|distributed)|does not (ship|bundle) (a |any )?font/i,
		/emojis?[^.]{0,60}(excluded|not|never)|(no|never|excluded?)[^.]{0,30}emojis?/i,
	];
	const best = found.find((body) => rules.every((rule) => rule.test(body))) ?? found[0];
	assertSays(best, rules, "R7.2");
});

// --- R9: templates/presentation.md and the six skills -----------------------------

const guide = () => {
	const file = new URL("../templates/presentation.md", import.meta.url);
	assert.ok(existsSync(file), "R9.1: templates/presentation.md is missing");
	return readFileSync(file, "utf8");
};

const MARKS = [
	["◎", /look|check/i],
	["✓", /done|seen to pass/i],
	["✗", /fail/i],
	["→", /start|dispatch/i],
	["○", /not (yet )?started/i],
	["!", /attention/i],
	["?", /decid|decision/i],
];

test("R9.1: the guide holds the table of marks", () => {
	const rows = guide()
		.split("\n")
		.filter((line) => line.trim().startsWith("|"))
		.map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
	for (const [mark, meaning] of MARKS) {
		const row = rows.find((cells) => cells[0]?.replaceAll("`", "") === mark);
		assert.ok(row, `R9.1: no table row for the mark ${mark}`);
		assert.match(row.slice(1).join(" "), meaning, `R9.1: the meaning of ${mark}: ${row.join(" | ")}`);
	}
});

test("R9.1: the guide gives the form of a result: title line, marked items, notes in a table, one next step", () => {
	const text = guide();
	assert.match(text, /\*\*◆ ARIA · [^*\n]+ — [^*\n]+\*\*/, "the title line");
	const flat = text.replace(/\s+/g, " ");
	assertSays(
		flat,
		[
			/marked (item|line)[^.]{0,80}(each|every|per)|(one|a) (marked )?(item|line)[^.]{0,40}(each|every|per) (thing|one)/i,
			/done[^.]{0,60}changed[^.]{0,60}(left alone|unchanged|not changed)/i,
			/notes?[^.]{0,60}table/i,
			/(one|a single) line[^.]{0,60}next step/i,
		],
		"R9.1",
	);
});

const SKILLS = ["orchestrate", "setup", "release", "retro", "cleanup", "follow-run"];

test("R9.2: the six skills tell the reader to follow the plugin's guide in every message to the owner", () => {
	for (const name of SKILLS) {
		const text = read(`skills/${name}/SKILL.md`);
		const passages = blocks(text).filter((block) => block.includes("presentation.md"));
		assert.ok(passages.length > 0, `R9.2: skills/${name}/SKILL.md does not name presentation.md`);
		const passage = passages.join(" ");
		assertSays(
			passage,
			[
				// From the skill's base directory, skills/<name>/.
				/\.\.\/\.\.\/templates\/presentation\.md/,
				/base directory/i,
				/plugin/i,
				/(every|each) message/i,
				/owner/i,
				/mark/i,
				/title line/i,
			],
			`R9.2: skills/${name}`,
		);
		someOf(sentences(passage), [/project/i, NEGATED, /guide|file/i], `R9.2: skills/${name}, a project's file is not the guide`);
		assert.ok(
			existsSync(new URL("../../templates/presentation.md", new URL(`../skills/${name}/SKILL.md`, import.meta.url))),
			`R9.2: the path of skills/${name} leads to no file`,
		);
	}
});

test("R9.3: a check mark is only for something seen to pass", () => {
	const all = sentences(guide());
	someOf(all, [/✓/, /only/i, /seen to pass/i], "R9.3: ✓ only for something seen to pass");
	someOf(all, [/(not|never) (been )?checked|unchecked/i, /never|not/i, /✓/], "R9.3: what was not checked is never marked");
});

test("R9.4: the approval question and text to be read word for word are never touched", () => {
	const passage = someOf(
		blocks(guide()),
		[/approval question/i, /word for word/i, NEGATED, /marked|\bmark\b/i, /reformat/i, /translat/i],
		"R9.4",
	);
	assert.match(passage, /command/i, `R9.4: the text a command prints: ${passage}`);
});

// --- SEC-0027-P16, R8.16: README ---------------------------------------------------

function hooksSection() {
	const found = sections(read("README.md")).find((section) => section.level === 2 && section.title.trim() === "Hooks");
	assert.ok(found, 'README.md has a "## Hooks" section');
	return found.body.replace(/\s+/g, " ");
}

test("R8.16: the README's Hooks section discloses the module: its event, its calls, that it denies and writes nothing", () => {
	assertSays(
		hooksSection(),
		[
			/conversation-rows\.mjs/,
			/ui\.render/,
			/ui\.resolve/,
			/fs\.read/,
			/env\.get/,
			/session\.cwd/,
			/(denies|can deny)[^.]{0,20}nothing|nothing[^.]{0,30}den/i,
			/writes[^.]{0,20}nothing|nothing[^.]{0,30}writ/i,
		],
		"SEC-0027-P16",
	);
});

test("R8.16: ARIA_ROWS=off is the switch of the rows, next to the warning about disableAllHooks and the plugin", () => {
	const section = hooksSection();
	assert.match(section, /ARIA_ROWS=off/, "R8.16: the switch");
	const warning = someOf(
		sentences(hooksSection()),
		[/disableAllHooks/, /disabl\w* (the )?plugin|plugin[^.]{0,20}disabl/i, /guard/i],
		"R8.16: the warning",
	);
	assert.match(warning, /also|too/i, `R8.16: they also turn off the guards: ${warning}`);
	for (const sentence of sentences(read("README.md"))) {
		if (/disableAllHooks/.test(sentence)) assert.match(sentence, /guard/i, `R8.16: never offered as a switch alone: ${sentence}`);
	}
});
