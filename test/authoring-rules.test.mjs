// Spec 0024, R4: the authoring rules are written where an author reads them.
// The assertions look for the rule's terms together in one paragraph or list,
// not for a sentence, so the wording stays free.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Paragraphs (blank-line separated), with their line breaks folded to spaces.
const paragraphs = (text) => text.split(/\n\s*\n/).map((block) => block.replace(/\s+/g, " "));

// Some paragraph holds every term.
function assertParagraph(path, rule, terms) {
	const blocks = paragraphs(read(path));
	const missing = blocks
		.map((block) => Object.keys(terms).filter((name) => !terms[name].test(block)))
		.reduce((best, current) => (current.length < best.length ? current : best), Object.keys(terms));
	assert.deepEqual(
		missing,
		[],
		`${path}: expected one paragraph stating ${rule}; the closest paragraph still lacks: ${missing.join(", ")}`,
	);
}

const CLOSE_OUT = {
	"the Lead": /\bLead\b/,
	"the version": /\bversion/i,
	"the CHANGELOG": /CHANGELOG/,
	"the Status: lines": /Status:/,
	"after aria run close": /aria run close/,
	"not by a task": /\b(not|never|no)\b[^.]{0,40}\btasks?\b/i,
};

for (const path of ["skills/spec/SKILL.md", "templates/spec/tasks.md"]) {
	test(`R4.1: ${path} states that the close-out is the Lead's and not a task's`, () => {
		assertParagraph(path, "the close-out rule (R4.1)", CLOSE_OUT);
	});
}

test("R4.2: skills/spec/SKILL.md states that verification runs with no git repository", () => {
	assertParagraph("skills/spec/SKILL.md", "the snapshot rule (R4.2)", {
		"the snapshot": /snapshot/i,
		"no git repository": /\b(no|not a|without( a)?) git repository/i,
		verification: /verification/i,
		"a branch comparison": /branch/i,
		"run.closeChecks": /run\.closeChecks/,
		"the aria-review checks": /aria-review/,
	});
});

// The lines under the checklist's heading, up to the next heading of the same
// or a higher level.
function checklist() {
	const lines = read("templates/spec/design.md").split("\n");
	const start = lines.findIndex((line) => /^#{2,4} .*CI pipeline checklist/i.test(line));
	assert.notEqual(start, -1, 'templates/spec/design.md: expected a heading "CI pipeline checklist", found none');
	const level = lines[start].indexOf(" ");
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => /^#+ /.test(line) && line.indexOf(" ") <= level);
	return rest.slice(0, end === -1 ? rest.length : end);
}

// One entry per list item, table row or sub-heading, with its continuation.
function items(lines) {
	const found = [];
	for (const line of lines) {
		if (/^\s{0,1}([-*] |\d+\. |\||#{3,} )/.test(line)) found.push(line);
		else if (found.length > 0 && line.trim() !== "") found[found.length - 1] += ` ${line.trim()}`;
	}
	return found;
}

test("R4.3: the CI pipeline checklist says it is for a file under .github/workflows/", () => {
	const text = checklist().join("\n");
	assert.match(text, /\.github\/workflows/, `expected the section to name .github/workflows/, got:\n${text}`);
});

for (const [name, terms] of [
	["the triggers", [/trigger/i]],
	["the job condition", [/job condition|job[^|]*\bif\b/i]],
	["permissions", [/permissions/]],
	["an Environment for secrets", [/Environment/, /secret/i]],
	["SHA pins with a version comment", [/\bSHA\b/, /version comment/i]],
	["persist-credentials: false", [/persist-credentials: false/]],
	["step-scoped tokens", [/token/i, /step[- ]scoped|scoped to[^|.]*step|per step/i]],
	["no ${{ }} inside run:", [/\$\{\{/, /run:/]],
]) {
	test(`R4.3: the CI pipeline checklist lists ${name}, with a decision line`, () => {
		const all = items(checklist());
		const item = all.find((candidate) => terms.every((term) => term.test(candidate)));
		assert.ok(item, `expected a checklist item for ${name}, got items: ${JSON.stringify(all)}`);
		assert.match(item, /Decision:/, `expected a "Decision:" line for ${name}, got: ${item}`);
	});
}

test("R4.4: skills/test/SKILL.md forbids replacing the process writers under node:test", () => {
	assertParagraph("skills/test/SKILL.md", "the output capture rule (R4.4)", {
		"process.stdout.write": /process\.stdout\.write/,
		"process.stderr.write": /process\.stderr\.write/,
		"node:test": /node:test/,
		"a prohibition of replacing": /\b(not|never|no)\b[^.]{0,60}\breplac|replac[^.]{0,120}\b(not|never)\b/i,
		"console.*": /console\./,
		"an injected writer": /inject/i,
	});
});
