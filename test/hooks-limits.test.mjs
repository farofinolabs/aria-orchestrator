// Spec 0002, R5.5: the statements the README's "Hooks" section makes about
// what the hooks refuse and what they do not cover. One test per statement.
// A statement is one paragraph or list item that holds every word pattern;
// table rows do not count, and the limits of the gate are read only from the
// part that says what it does "not cover".

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function hooksSection() {
	const lines = readFileSync(new URL("../README.md", import.meta.url), "utf8").split("\n");
	const start = lines.findIndex((line) => /^## Hooks\s*$/.test(line));
	assert.notEqual(start, -1, 'the README has a "## Hooks" section');
	const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
	return lines.slice(start + 1, end === -1 ? lines.length : end);
}

// Paragraphs and list items, one line each, without backticks and emphasis.
function blocks(lines) {
	const found = [""];
	for (const line of lines) {
		if (line.trim() === "" || /^\s*(\||#)/.test(line)) found.push("");
		else if (/^\s*([-*]|\d+\.)\s/.test(line)) found.push(line);
		else found[found.length - 1] += ` ${line}`;
	}
	return found.map((block) => block.replace(/[`*]/g, "").replace(/\s+/g, " ").trim()).filter(Boolean);
}

// From the line that says "not cover" to the next heading.
function notCovered() {
	const lines = hooksSection();
	const start = lines.findIndex((line) => /(not|n't) cover/i.test(line));
	assert.notEqual(start, -1, 'the "Hooks" section says what the gate does not cover');
	const end = lines.findIndex((line, index) => index > start && /^#/.test(line));
	return blocks(lines.slice(/^#/.test(lines[start]) ? start + 1 : start, end === -1 ? lines.length : end));
}

function states(found, statement, patterns) {
	const best = found
		.map((block) => ({ block, missing: patterns.filter((pattern) => !pattern.test(block)) }))
		.sort((a, b) => a.missing.length - b.missing.length)[0];
	assert.ok(
		best && best.missing.length === 0,
		`the README's "Hooks" section does not state: ${statement}\n  expected one paragraph or item matching ${patterns.join(" and ")}\n  closest one misses ${best?.missing.join(", ")}: "${best?.block}"`,
	);
}

const REFUSES = /refus|den(y|ie)/i;

test("R5.5 GIT_NO_LAZY_FETCH works from git 2.45", () => {
	states(blocks(hooksSection()), "GIT_NO_LAZY_FETCH works from git 2.45", [/GIT_NO_LAZY_FETCH/, /\bgit\b[^.]*\b2\.45\b|\b2\.45\b[^.]*\bgit\b/i]);
});

test("R5.5 an older git may fetch a missing object in a partial clone", () => {
	states(blocks(hooksSection()), "an older git may fetch a missing object in a partial clone", [
		/older|earlier|before 2\.45|below 2\.45/i,
		/\bmay\b|\bcan\b|might|still/i,
		/fetch/i,
		/missing/i,
		/partial clone/i,
	]);
});

test("R5.5 the gate refuses a git subcommand it cannot identify", () => {
	states(blocks(hooksSection()), "the gate refuses a git subcommand it cannot identify", [
		REFUSES,
		/git (sub)?command/i,
		/identif|unknown|recogni[sz]|neither/i,
	]);
});

test("R5.5 the gate refuses a command naming git or gh that it cannot parse", () => {
	states(blocks(hooksSection()), "the gate refuses a command naming git or gh that it cannot parse", [REFUSES, /\bgit\b/, /\bgh\b/, /pars(e|able|ed|ing)/i]);
});

test("R5.5 the gate refuses a gh command other than release and api when it cannot list the aliases", () => {
	states(blocks(hooksSection()), "the gate refuses a gh command other than release and api when it cannot list the aliases", [
		REFUSES,
		/\bgh\b/,
		/\brelease\b/,
		/\bapi\b/,
		/alias/i,
		/(cannot|can't|can not|could not|unable to|fails? to)( be)? (list|read)/i,
	]);
});

test("R5.5 a release click that fails the local checks records nothing", () => {
	states(blocks(hooksSection()), "a release click that fails the local checks records nothing", [
		/click/i,
		/release/i,
		/check/i,
		/records? (nothing|no approval)|nothing is recorded|no approval is recorded|is not recorded/i,
	]);
});

const LIMITS = [
	["a request to GitHub's API by another client (curl)", [/\bcurl\b/i, /\bAPI\b/]],
	["text piped to a shell", [/pip(e|ed|es|ing)\b/i, /\bshell\b|\| ?sh\b/i]],
	["a git or gh config file written directly", [/\bgit\b/, /\bgh\b/, /config/i, /\bfile\b/i, /writ(e|es|ten|ing)|edit(s|ed|ing)?/i, /direct|by hand/i]],
	["an existing git alias redefined and used in the same call", [/\bgit\b/, /alias/i, /redefin|chang|overwrit/i, /same (call|command)/i]],
	["a PowerShell tool", [/PowerShell/i]],
	["gh release edit in a fork's clone whose gh default is the parent", [/gh release edit/, /\bfork/i, /default/i, /parent/i]],
	["the deletion of a remote tag, which is allowed", [/delet/i, /remote tag|tag (on|from) the remote/i, /allow/i]],
];

for (const [statement, patterns] of LIMITS) {
	test(`R5.5 under what the gate does not cover: ${statement}`, () => {
		states(notCovered(), statement, patterns);
	});
}
