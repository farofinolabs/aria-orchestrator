// Spec 0002, R5: the README's "Hooks" section discloses every hook. The table
// has one row per entry of hooks/hooks.json, with a column for the event, the
// matcher, the script, what it can deny and what it writes (design.md §1),
// found here by the words "Event", "Matcher", "Script", "Den…" and "Write…"
// in the header. An entry without a matcher has an empty, "—", "-" or "none"
// matcher cell.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const COLUMNS = { event: /event/i, matcher: /matcher/i, script: /script/i, denies: /den(y|ie|ial)/i, writes: /write/i };

function hooksSection(readme) {
	const lines = readme.split("\n");
	const start = lines.findIndex((line) => /^## Hooks\s*$/.test(line));
	assert.notEqual(start, -1, 'the README has a "## Hooks" section');
	const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
	return lines.slice(start + 1, end === -1 ? lines.length : end).join("\n");
}

// The cells of a table line; `\|` is a literal pipe.
const cells = (line) =>
	line
		.trim()
		.replace(/^\||\|$/g, "")
		.split(/(?<!\\)\|/)
		.map((cell) => cell.replaceAll("\\|", "|").replaceAll("`", "").trim());

function table(readme) {
	const lines = hooksSection(readme)
		.split("\n")
		.filter((line) => line.trim().startsWith("|"));
	const header = cells(lines[0] ?? "");
	const at = Object.fromEntries(Object.entries(COLUMNS).map(([name, pattern]) => [name, header.findIndex((cell) => pattern.test(cell))]));
	const missing = Object.keys(at).filter((name) => at[name] === -1);
	assert.deepEqual(missing, [], `the Hooks table needs these columns; observed header: ${header.join(" | ")}`);
	return lines.slice(2).map((line) => {
		const row = cells(line);
		return Object.fromEntries(Object.entries(at).map(([name, index]) => [name, row[index] ?? ""]));
	});
}

const wiring = (json) =>
	Object.entries(json.hooks).flatMap(([event, groups]) =>
		groups.flatMap((group) =>
			group.hooks.map((hook) => ({ event, matcher: group.matcher ?? "", script: hook.command.match(/[\w-]+\.mjs/)[0] })),
		),
	);

const key = ({ event, matcher, script }) => {
	const bare = /^(—|–|-|\(?none\)?|n\/a)$/i.test(matcher) ? "" : matcher;
	return `${event} [${bare}] ${script.replace(/^.*\//, "")}`;
};

// Both directions, counting repeats: what one side has and the other does not.
function drift(entries, rows) {
	const left = rows.map(key);
	const problems = [];
	for (const entry of entries.map(key)) {
		const found = left.indexOf(entry);
		if (found === -1) problems.push(`hooks.json entry without a row: ${entry}`);
		else left.splice(found, 1);
	}
	return [...problems, ...left.map((row) => `README row not in hooks.json: ${row}`)];
}

const entries = () => wiring(JSON.parse(read("hooks/hooks.json")));
const rows = () => table(read("README.md"));
const rowsOf = (script) => {
	const found = rows().filter((row) => row.script.endsWith(script));
	assert.ok(found.length > 0, `the Hooks table has a row for ${script}`);
	return found;
};

test("R5.1 R5.4 the Hooks table has exactly one row per hooks.json entry: event, matcher, script", () => {
	assert.deepEqual(drift(entries(), rows()), []);
});

test("R5.4 a missing row, an extra row and a wrong cell are each named", () => {
	const actual = rows();
	const real = entries();
	assert.deepEqual(drift(real, actual), [], "the README matches before anything is changed");
	const [first, ...others] = actual;
	assert.deepEqual(drift(real, others), [`hooks.json entry without a row: ${key(first)}`]);
	const extra = { event: "PreCompact", matcher: "Bash", script: "ghost.mjs" };
	assert.deepEqual(drift(real, [...actual, extra]), [`README row not in hooks.json: ${key(extra)}`]);
	assert.deepEqual(drift(real, [...actual, first]), [`README row not in hooks.json: ${key(first)}`]);
	for (const column of ["event", "matcher", "script"]) {
		const wrong = { ...first, [column]: "Wrong" };
		assert.equal(drift(real, [wrong, ...others]).length, 2, `a wrong ${column} is named on both sides`);
	}
});

test("R5.2 every row says what the hook can deny and what it writes", () => {
	const empty = rows().flatMap((row) =>
		["denies", "writes"].filter((column) => !/[a-z]{3,}/i.test(row[column])).map((column) => `${key(row)}: ${column}`),
	);
	assert.deepEqual(empty, [], "no denies or writes cell is left empty");
});

test("R5.2 the writing hooks name their paths, and the tool guard writes nothing", () => {
	const registry = /\.git\/aria\/approval-events\.jsonl/;
	const expect = (row, pattern) =>
		assert.match(row.writes, pattern, `${key(row)}: its writes cell should name ${pattern}, observed "${row.writes}"`);
	for (const row of rowsOf("question-hook.mjs")) {
		expect(row, registry);
		if (row.event === "PreToolUse") expect(row, /pre-check/i);
	}
	for (const row of rowsOf("push-gate.mjs")) {
		expect(row, registry);
		expect(row, /consumed\//);
	}
	for (const row of rowsOf("prompt-hook.mjs")) expect(row, registry);
	for (const row of rowsOf("tool-guard.mjs")) expect(row, /\bnothing\b/i);
});

test("R5.3 the Hooks section states the only network request a hook makes", () => {
	const section = hooksSection(read("README.md")).replace(/\s+/g, " ");
	for (const pattern of [
		/only network request/i,
		/git ls-remote/,
		/\borigin\b/,
		/gh release create/,
		// A failed lookup refuses the command.
		/(fail[^.]*(refus|den))|((refus|den)[^.]*fail)/i,
	]) {
		assert.match(section, pattern, `the "Hooks" section should say ${pattern}`);
	}
});
