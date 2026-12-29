// Spec 0031: what the `orchestrate` and `setup` skills tell the Lead. A rule is
// found in one paragraph or one list item, so that terms spread over a file do
// not pass for it. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (skill) => readFileSync(new URL(`../skills/${skill}/SKILL.md`, import.meta.url), "utf8");

// Paragraphs, list items and table rows, each on one line.
const blocks = (body) =>
	body
		.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)|\n(?=\|)/)
		.map((block) => block.replace(/\s+/g, " ").trim());

// Some block holds every pattern. The failure names what the closest one lacks.
function rule(skill, patterns) {
	let closest = { missing: patterns, block: "" };
	for (const block of blocks(read(skill))) {
		const missing = patterns.filter((pattern) => !pattern.test(block));
		if (missing.length === 0) return block;
		if (missing.length < closest.missing.length) closest = { missing, block };
	}
	assert.fail(
		`skills/${skill}/SKILL.md has no paragraph or list item with ${patterns.join(" ")}; ` +
			`the closest lacks ${closest.missing.join(" ")}: ${JSON.stringify(closest.block.slice(0, 400))}`,
	);
}

const beforeTheQuestion = (body, word) => {
	const at = body.indexOf(word);
	assert.ok(at >= 0, `${word} is not named`);
	assert.ok(at < body.indexOf("approval_question"), `${word} is not named before the approval question`);
};

test("R1.4: the orchestrate skill shows the allows_shortcuts paths of the plan under their own heading before the question", () => {
	const body = read("orchestrate");
	beforeTheQuestion(body, "allows_shortcuts");
	const headings = body.split("\n").filter((line) => /^\s*(#{1,6}\s|\*\*)/.test(line));
	assert.ok(
		headings.some((line) => /shortcut/i.test(line)),
		`no heading for the exempt paths among ${JSON.stringify(headings)}`,
	);
	rule("orchestrate", [/allows_shortcuts/, /heading/i]);
});

test("R1.7: the setup skill says when the lint config has no import-boundary rule, and changes nothing", () => {
	rule("setup", [
		/import[- ]boundar/i,
		/lint/i,
		/\b(say|says|tell|tells|report|reports|warn|warns)\b/i,
		/(change|write|edit)s? nothing|nothing (is )?(changed|written)|(do|does) not (change|write|edit)|never (change|write|edit)/i,
	]);
});

test("R1.8: the orchestrate skill has the Lead show the close's shortcuts to the owner and name them in the pull request", () => {
	rule("orchestrate", [/shortcuts?/i, /aria run close|run close/i, /\bshow/i, /owner/i, /pull request/i]);
});

test("R2.6: the setup skill proposes run.closeBuild and a checks layer for a build script or an end-to-end config, and writes them only after approval", () => {
	rule("setup", [
		/run\.closeBuild/,
		/build script/i,
		/end-to-end|e2e/i,
		/`checks`|checks layer|layer of checks/i,
		/propos/i,
		/(only|not) (after|when|until|before)[^.]*(owner|approv)/i,
	]);
});

test("R2.8: the orchestrate skill shows guardRails.shortcuts off and run.closeBuild before the approval", () => {
	beforeTheQuestion(read("orchestrate"), "guardRails.shortcuts");
	beforeTheQuestion(read("orchestrate"), "run.closeBuild");
	rule("orchestrate", [/guardRails\.shortcuts/, /\boff\b/, /run\.closeBuild/, /\bshow/i, /approv/i]);
});

test("R3.3: a BUG inside a criterion of the approved plan goes to the owner of the failing path, never to the one the finding names, with no new approval", () => {
	rule("orchestrate", [
		/\bBUG\b/,
		/criterion/i,
		/approved plan/i,
		/owner of the failing path/i,
		/aria\.config\.json/,
		/never[^.]*\bfinding names\b|not the one the finding names/i,
		/fail/i,
		/task (that )?cover/i,
		/(no|without( a)?) new approval/i,
	]);
});

test("R3.4: a SPEC finding stops and goes to the owner; no spec and no plan changes by itself", () => {
	rule("orchestrate", [
		/`SPEC`/,
		/\bstops?\b/i,
		/owner/i,
		/(change|edit)s? no spec|no spec[^.]*(change|edit)|(never|not) (change|edit)s?[^.]*spec/i,
		/\bplan\b/i,
	]);
});

test("R3.5: for an UPSTREAM finding the Lead drafts the text of an issue and posts nothing", () => {
	rule("orchestrate", [/\bUPSTREAM\b/, /draft/i, /issue/i, /posts? nothing|never posts?|(do|does) not post|not posted/i]);
});

test("R3.6: a finding with no bucket is handled as before", () => {
	rule("orchestrate", [/(no|without a) `?bucket`?/i, /as (today|before|usual)|unchanged|same as/i]);
});

test("R3.7: an INTENDED finding with a valid citation is shown to the owner with it before the close-out", () => {
	rule("orchestrate", [/\bINTENDED\b/, /citation/i, /\bshow/i, /owner/i, /before[^.]*(close-?out|closing|aria run close)/i]);
});

test("R3.7: no bucket turns a failure into a pass, skips a check or approves anything", () => {
	rule("orchestrate", [/no bucket|bucket (never|does not)/i, /fail\w*[^.]*\bpass/i, /skip\w*[^.]*check/i, /approv/i]);
});

test("R3.8: the orchestrate skill has the Lead run aria validate handoff on every handoff that has findings", () => {
	rule("orchestrate", [/aria validate handoff/, /(every|each) handoff/i, /findings/i]);
});
