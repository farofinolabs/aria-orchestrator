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

// R4.2: `run.closeChecks` runs in the same snapshot as a task's verification, so
// the text must name it as no place for a branch comparison.
const plain = (text) => text.replace(/[`*_]/g, "");
const NEGATION = /\b(not|never|neither|nor|no|cannot)\b|n't\b/i;

const RULES_OUT = [
	// "neither ... nor a run.closeChecks command", "never put it in run.closeChecks".
	/(\b(not|never|neither|nor|no|cannot)\b|n't\b)((?!\b(but|and|so|belongs|goes)\b)[^.;:,]|\.(?=\w)){0,60}run\.closeChecks/i,
	// "run.closeChecks is no place for it", "run.closeChecks cannot hold it".
	/run\.closeChecks\)?( commands?| checks?)?( \([^)]*\))?,? (cannot|can't|(is|are|does|will|would|can|must|should) ?(not|never|no\b|n't))/i,
	// "run.closeChecks runs in the same snapshot", "... runs there too".
	/run\.closeChecks\b[^;]{0,60}\bruns?\b[^.;]{0,30}\b(same snapshot|that snapshot|there too|without git|with no git)/i,
];

// A clause that sends a check to run.closeChecks, with no negation in it.
const offersCloseChecks = (paragraph) =>
	plain(paragraph)
		.split(/(?<=[.;:!?])\s+|,\s+|\s+but\s+/)
		.some(
			(clause) =>
				/run\.closeChecks/.test(clause) &&
				!NEGATION.test(clause) &&
				/\b(belongs?|goes|go|put|add|move|use|declare|list)\b.*run\.closeChecks|\b(is|as|becomes) a clos(ing|e) check\b/i.test(
					clause,
				),
		);

const term = (pattern) => ({ test: (paragraph) => pattern.test(plain(paragraph)) });

const SNAPSHOT = {
	"the snapshot": term(/snapshot/i),
	"no git repository": term(/\b(no|not a|without( a)?) git repository/i),
	verification: term(/verification/i),
	"a branch comparison": term(/branch/i),
	"run.closeChecks ruled out": {
		test: (paragraph) => RULES_OUT.some((pattern) => pattern.test(plain(paragraph))) && !offersCloseChecks(paragraph),
	},
	"the aria-review checks or a CI job": term(/aria-review|\bCI jobs?\b|\bjobs? (in|of) CI\b/i),
};

// Sample rules, so that the matcher itself is proven on each run: it accepts the
// wordings of `GOOD` and refuses those of `BAD`.
const GOOD = [
	"A check comparing against a branch is neither a task's verification nor a `run.closeChecks` command (spec 0021), which both run in that snapshot: it belongs in the `aria-review` checks or in a CI job.",
	"So never put a check that compares against a branch in a task's verification, nor in `run.closeChecks`; move it to a CI job.",
	"`run.closeChecks` runs in the same snapshot, so a branch comparison goes in the `aria-review` checks instead of any task's verification.",
	"A comparison with a branch cannot be a verification. `run.closeChecks` is no place for it either; use the `aria-review` checks.",
	"Do not add a branch comparison to `run.closeChecks` or to a task's verification. Put it in a CI job.",
	"Closing checks (`run.closeChecks`) cannot compare with a branch, and neither can a task's verification: add a job in CI.",
	"`run.closeChecks` (spec 0021) runs there too, so a branch check is not a verification of any kind and belongs in a CI job.",
	"A branch comparison does not belong in a verification and does not belong in `run.closeChecks`: run it as an `aria-review` check.",
];
const BAD = [
	"A check comparing against a branch is a closing check (`run.closeChecks`, spec 0021, or the `aria-review` checks), not a task's verification.",
	"A check comparing against a branch is a closing check (`run.closeChecks` or the `aria-review` checks) and not a task's verification.",
	"A branch comparison is not a task's verification: put it in `run.closeChecks` or a CI job.",
	"A branch comparison is not a task's verification, it belongs in `run.closeChecks` or the `aria-review` checks.",
	"A branch comparison is not a task's verification but a `run.closeChecks` command or a CI job.",
	"A branch comparison goes in `run.closeChecks`, not in a verification; a CI job also works.",
	"Never put a branch comparison in a verification. Use `run.closeChecks` or the `aria-review` checks.",
	"A branch comparison does not go in a verification and belongs in `run.closeChecks` or a CI job.",
	"A branch comparison is never a verification and `run.closeChecks` is the place for it, or a CI job.",
	"A branch comparison is no verification; use the `aria-review` checks or a CI job.",
	"A branch comparison is neither a verification nor a `run.closeChecks` command. Use a script.",
	"A branch comparison is neither a verification nor a `run.closeChecks` command; use a CI job. You may also add it to `run.closeChecks`.",
];

const lacking = (sample) => {
	const block = `Every verification runs in a snapshot with no git repository. ${sample}`;
	return Object.keys(SNAPSHOT).filter((name) => !SNAPSHOT[name].test(block));
};

test("R4.2: skills/spec/SKILL.md states that verification runs with no git repository", () => {
	for (const sample of GOOD) {
		assert.deepEqual(lacking(sample), [], `expected the matcher to accept: ${sample}`);
	}
	for (const sample of BAD) {
		assert.notDeepEqual(lacking(sample), [], `expected the matcher to refuse: ${sample}`);
	}
	const offering = paragraphs(read("skills/spec/SKILL.md")).filter(
		(block) => /branch/i.test(block) && offersCloseChecks(block),
	);
	assert.deepEqual(
		offering,
		[],
		`skills/spec/SKILL.md: expected no paragraph to send a branch comparison to run.closeChecks, got ${JSON.stringify(offering)}`,
	);
	assertParagraph("skills/spec/SKILL.md", "the snapshot rule (R4.2)", SNAPSHOT);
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
