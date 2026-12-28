// Spec 0003, R2 and R3: the `release` skill, the `orchestrate` reminder, the
// notices and the README's install section. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const path = (relative) => new URL(`../${relative}`, import.meta.url);

function read(relative) {
	assert.ok(existsSync(path(relative)), `${relative} does not exist`);
	return readFileSync(path(relative), "utf8");
}

function skill() {
	const match = read("skills/release/SKILL.md").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	assert.ok(match, "skills/release/SKILL.md has no frontmatter");
	return { frontmatter: match[1], body: match[2] };
}

const flat = (text) => text.replace(/\s+/g, " ");

// Paragraphs, list items and table rows, each on one line.
const blocks = (text) =>
	text
		.split(/\n\s*\n|\n(?=\s*(?:[-*|]|\d+[.)]|#)\s)/)
		.map(flat)
		.filter((block) => block.trim());

// Sentences and clauses of the blocks.
const clauses = (text) => blocks(text).flatMap((block) => block.split(/(?<=[.;])\s+/));

function section(text, title) {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => title.test(line));
	assert.ok(at >= 0, `no heading matching ${title}`);
	const level = lines[at].match(/^#+/)[0].length;
	const rest = lines.slice(at + 1);
	const end = rest.findIndex((line) => /^#+\s/.test(line) && line.match(/^#+/)[0].length <= level);
	return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

test("R2.1: the plugin ships a release skill that passes aria validate contracts", () => {
	const { frontmatter } = skill();
	assert.match(frontmatter, /^name:\s*release\s*$/m);
	const root = fileURLToPath(path("."));
	assert.doesNotThrow(
		() =>
			execFileSync(process.execPath, [fileURLToPath(path("bin/aria.mjs")), "validate", "contracts"], {
				cwd: root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			}),
		"`aria validate contracts` failed",
	);
});

// R2.2: the command or words that mark each step, searched one after the other.
const STEPS = [
	["step 1", "aria release check"],
	["step 2", /recommended/i],
	["step 3", "aria release prepare <version>"],
	["step 4", /`pr`\s+agent|\bpr\s+agent/],
	["step 5", /merge/i],
	["step 6, the fetch", "git fetch origin"],
	["step 6", "aria release plan <version>"],
	["step 7", /12\s+digits/],
	["step 8", "git push origin <full commit>:refs/tags/<tag>"],
	["step 9", "aria release notes <version>"],
	["step 10", "gh release create <tag> --verify-tag --title <tag> --notes-file <file>"],
	["step 11", "aria release verify <version>"],
];

// The position of each marker, in order, starting at step 1.
function positions() {
	const text = flat(skill().body);
	const found = new Map();
	let from = 0;
	for (const [label, marker] of STEPS) {
		const rest = text.slice(from);
		const at = typeof marker === "string" ? rest.indexOf(marker) : rest.search(marker);
		assert.ok(at >= 0, `R2.2: ${label} (${marker}) is missing or out of order`);
		found.set(label, from + at);
		from += at + 1;
	}
	return { text, found };
}

test("R2.2: the steps of the table are there, by their commands, in order", () => {
	const { text } = positions();
	const first = ["step 8", "step 9", "step 10", "step 11"].map((label) => {
		const marker = STEPS.find(([name]) => name === label)[1];
		return [label, text.indexOf(marker)];
	});
	assert.deepEqual(
		[...first].sort((a, b) => a[1] - b[1]).map(([label]) => label),
		first.map(([label]) => label),
		`R2.2: the first mentions of steps 8 to 11 are out of order: ${JSON.stringify(first)}`,
	);
});

test("R2.2: each step says who decides and how the command is run", () => {
	const { text, found } = positions();
	const between = (a, b) => text.slice(found.get(a), b === undefined ? undefined : found.get(b));
	const step2 = text.slice(found.get("step 1"), found.get("step 3"));
	assert.match(step2, /owner/i, "step 2: the owner picks the version");
	assert.match(step2, /propos/i, "step 2: the proposed version is the recommended option");
	// The branch may be named before or after the command of step 3.
	assert.ok(
		text.slice(found.get("step 2"), found.get("step 4")).includes("release/<version>"),
		"step 3: expected the branch `release/<version>` beside `release prepare`",
	);
	const step4 = between("step 3", "step 5");
	assert.match(step4, /commit/i, "step 4: the Lead commits the files");
	assert.match(step4, /push/i, "step 4: the branch is pushed");
	assert.match(step4, /pull request/i, "step 4: the pr agent opens the pull request");
	const step5 = between("step 4", "step 6, the fetch");
	assert.match(step5, /owner merges|merge[sd]? (it )?by the owner/i, "step 5: the owner merges it");
	assert.match(step5, /never/i, "step 5: the Lead never merges");
	const step7 = between("step 6", "step 8");
	assert.match(step7, /exactly as (it is )?printed/i, "step 7: the question is asked exactly as printed");
	assert.match(step7, /compare/i, "step 7: the owner compares the digits");
	assert.match(step7, /default branch/i, "step 7: with the default branch");
	assert.match(step7, /GitHub/, "step 7: on GitHub");
	assert.match(between("step 8", "step 9"), /alone in its (own )?Bash call/i, "step 8: alone in its Bash call");
	const step9 = text.slice(found.get("step 8"), found.get("step 10"));
	assert.match(step9, /approved commit/i, "step 9: the approved commit is checked out");
	assert.match(step9, /checked out|check out/i, "step 9: the approved commit is checked out");
	assert.match(step9, /outside the repository/i, "step 9: the notes go to a file outside the repository");
	assert.match(between("step 10", "step 11"), /alone in its (own )?Bash call/i, "step 10: alone in its Bash call");
});

test("R2.3: a refusal stops the release and is reported, not worked around", () => {
	const block = blocks(skill().body).find((b) => /refus/i.test(b) && /stops the release/i.test(b));
	assert.ok(block, "R2.3: no paragraph says a refusal stops the release");
	for (const source of [/\bcheck\b/, /\bprepare\b/, /\bplan\b/, /push[- ]gate/i, /\bverify\b/]) {
		assert.match(block, source, `R2.3: the statement does not name ${source}: ${block}`);
	}
	assert.match(block, /report/i, block);
	assert.match(block, /work(ing|s)? around|workaround/i, block);
});

test("R2.4: the versioning rules", () => {
	const text = flat(skill().body);
	assert.match(text, /bump match(es)? what consumers can observe/i);
	assert.match(text, /doubtful change (counts|is treated|is) (as )?breaking/i);
	assert.match(text, /CHANGELOG entry is written with the change, not at release time/i);
});

test("R2.7: a failed tag push spent its approval, and ls-remote decides what comes next", () => {
	const { body } = skill();
	const all = clauses(body);
	assert.ok(
		all.some((c) => /fail/i.test(c) && /spent|used up|consumed/i.test(c) && /approval/i.test(c)),
		"R2.7: no statement that a failed tag push has already spent its approval",
	);
	assert.ok(
		flat(body).includes("git ls-remote --tags origin refs/tags/<tag>"),
		"R2.7: the command `git ls-remote --tags origin refs/tags/<tag>` is missing",
	);
	const branch = (label, ...patterns) =>
		assert.ok(
			all.some((c) => patterns.every((pattern) => pattern.test(c))),
			`R2.7: no statement for ${label} matching ${patterns.join(" and ")}`,
		);
	branch("the tag at the approved commit", /approved commit/i, /step 9\b/i);
	branch("the tag absent", /absent|not there|missing/i, /step 6\b/i, /click/i);
	branch("the tag at another commit", /(another|different) commit/i, /stop/i, /report/i);
	branch("a failed lookup", /lookup (itself )?fails|failed lookup|lookup failed/i, /stop/i, /report/i);
});

test("R2.8: before step 1, the skill stops where CI publishes or the project forbids it by hand", () => {
	const { body } = skill();
	const step1 = body.indexOf("aria release check");
	assert.ok(step1 >= 0, "no step 1");
	const before = flat(body.slice(0, step1));
	assert.match(before, /\bCI\b[^.]*creates[^.]*(tags|releases)/i, "R2.8: CI creating tags or releases");
	assert.match(before, /CLAUDE\.md/);
	assert.match(before, /AGENTS\.md/);
	assert.match(before, /forbids?[^.]*by hand/i, "R2.8: a rule against creating them by hand");
	assert.match(before, /\bstops\b/i, "R2.8: the Lead stops");
	assert.match(before, /project['’]s own release process/i);
});

// R2.11: what the check before the tag push says. The words are loose; the
// commands, the expected output and the stop are not.
const GH_RESOLVED = /git config --get-regexp\s+(['"])\^remote\\\.\.\*\\\.gh-resolved\$\1/;
const TAG_PUSH = /git push origin <full commit>:refs\/tags\/<tag>/;
const MARK = /remote\.origin\.gh-resolved[ =]base/;
const ORIGIN_ALONE =
	/only remote|only (has |have )?`?origin`?(?![\w.])|`?origin`? (is )?(alone|only)\b|just `?origin`?(?![\w.])|(one|single) remote/i;
const OTHER_REMOTES =
	/(other|another|second|more|several|additional) remotes?\b|more than (one remote|`?origin`?(?![\w.]))|remotes? (besides|other than|beyond) `?origin/i;
const NO_OUTPUT = /no output|nothing|empty|prints none|no lines?\b/i;
const STOP = /\bstops?\b/i;

test("R2.11: before the tag push the Lead checks gh's default repository, and stops on anything else", () => {
	const { body } = skill();
	const command = body.search(GH_RESOLVED);
	assert.ok(command >= 0, "R2.11: expected `git config --get-regexp '^remote\\..*\\.gh-resolved$'` in the skill, observed none");
	const push = body.search(TAG_PUSH);
	assert.ok(push >= 0, "R2.11: no tag push command in the skill");
	assert.ok(command < push, `R2.11: expected the check before the tag push, observed it at ${command} and the push at ${push}`);

	// The step that holds the check, up to the push command.
	const region = body.slice(Math.max(body.lastIndexOf("\n### ", command), 0), push);
	const all = clauses(region);
	const expect = (list, what, ...patterns) =>
		assert.ok(
			list.some((item) => patterns.every((pattern) => pattern.test(item))),
			`R2.11: expected ${what} (${patterns.join(" and ")}), observed ${JSON.stringify(list)}`,
		);

	assert.match(
		region,
		/(`|^[ \t]*)git remote( -v)?[ \t]*(`|#|$)/m,
		"R2.11 (SEC-0003-P19): expected the Lead to run `git remote` alongside",
	);
	expect(all, "the output allowed with `origin` alone: none, or the mark", ORIGIN_ALONE, NO_OUTPUT, MARK);
	expect(all, "the output allowed with other remotes: only the mark", OTHER_REMOTES, MARK, /\bonly\b|exactly|nothing else|\balone\b/i);
	expect(all, "that other remotes with no output is a stop", OTHER_REMOTES, NO_OUTPUT, STOP);
	expect(
		blocks(region),
		"a stop before the push on anything else",
		/(anything|any) else|any(thing)? other|other output|otherwise|differs?\b|does not match/i,
		STOP,
		/before (the |this |that )?(tag )?push|before pushing|(not|never) push|without pushing/i,
	);
	expect(blocks(region), "that the owner runs `gh repo set-default`", /\bowner\b/i, /gh repo set-default/);
});

test("R2.10: the skill is started by a person only and pre-approves no tool", () => {
	const { frontmatter } = skill();
	assert.match(frontmatter, /^disable-model-invocation:\s*true\s*$/m);
	assert.doesNotMatch(frontmatter, /^allowed-tools\s*:/m);
});

test("R2.5: the orchestrate close-out reminds of the Unreleased entry and no longer says to leave the CHANGELOG alone", () => {
	const text = flat(read("skills/orchestrate/SKILL.md"));
	assert.doesNotMatch(text, /leave versions and the CHANGELOG alone/i, "R2.5: the old sentence is still there");
	assert.match(text, /versions and (the )?(CHANGELOG'?s? )?released (CHANGELOG )?sections/i, "R2.5: not narrowed");
	const reminder = clauses(read("skills/orchestrate/SKILL.md")).find(
		(c) => /consumers can observe/i.test(c) && /CHANGELOG/.test(c) && c.includes("## Unreleased"),
	);
	assert.ok(reminder, "R2.5: no reminder of a CHANGELOG entry under `## Unreleased` for an observable change");
});

test("R2.6: the notices list the release skill with its two sources and what was adapted", () => {
	const notices = read("THIRD_PARTY_NOTICES.md");
	const row = notices.split("\n").find((line) => line.startsWith("|") && line.includes("`skills/release`"));
	assert.ok(row, "R2.6: no row for `skills/release`");
	assert.match(row, /git-workflow-and-versioning/);
	assert.match(row, /shipping-and-launch/);
	const adapted = row.split("|").map((cell) => cell.trim()).filter(Boolean)[2] ?? "";
	assert.ok(adapted.length >= 20, `R2.6: the row does not say what was adapted: ${row}`);
	assert.ok(notices.indexOf(row) < notices.indexOf("## License"), "R2.6: the row is not in the addyosmani table");
});

const install = () => section(read("README.md"), /^##\s+Install\b/);
const PINNED = "/plugin marketplace add farofinolabs/aria-orchestrator#v<version>";

test("R3.1: the install section gives the pinned command, the latest release, the install command and the update", () => {
	const text = install();
	const add = text.indexOf(PINNED);
	assert.ok(add >= 0, `R3.1: missing "${PINNED}"`);
	assert.ok(text.indexOf("/plugin install aria-orchestrator@aria") > add, "R3.1: the install command does not follow");
	assert.match(text, /github\.com\/farofinolabs\/aria-orchestrator\/releases\/latest/, "R3.1: no link to the latest release");
	assert.match(flat(text), /newer (release|version)|to update|to upgrade|updating/i, "R3.1: how to move to a newer release");
});

test("R3.2: the install section says ARIA is not in the Anthropic Directory, and why", () => {
	const text = flat(install());
	assert.match(text, /not (in|listed in|on) the Anthropic Directory/i);
	assert.match(text, /Verified organi[sz]ations/i, "R3.2: the reason names Verified organizations");
});

test("R3.4: the install section holds the placeholder and no literal version number", () => {
	const text = install();
	assert.ok(text.includes("#v<version>"), "R3.4: no <version> placeholder");
	assert.deepEqual(text.match(/\bv?\d+\.\d+(\.\d+)?\b/g) ?? [], [], "R3.4: literal version numbers");
});
