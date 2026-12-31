// Spec 0031, R1 (added shortcuts) and the R2.8 part about guardRails.shortcuts.
// Everything is observed through `aria run plan`, `accept` and `close` on
// temporary repositories. The text the rules look for is built from parts, so
// this file holds none of it. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { snapshotTree, treeDelta } from "../lib/run-evidence.mjs";
import { planContract } from "../lib/run-state.mjs";
import { escapeControl } from "../lib/terminal-text.mjs";
import { approvedRun, aria, create, handoff, presentAndClick, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

const j = (...parts) => parts.join("");
const lines = (...all) => `${all.join("\n")}\n`;
const show = (value) => JSON.stringify(value, null, 1);

// --- The forms of the two rules ---------------------------------------------

const ONLY = j(".on", "ly(");
const SKIP = j(".sk", "ip(");
const XIT = j("x", "it(");
const FIT = j("f", "it(");
const SKIP_KEY = j("sk", "ip:");
const ONLY_KEY = j("on", "ly:");
const TODO_KEY = j("to", "do:");
const IGNORE = j("@ts-", "ignore");
const LINT_OFF = j("eslint-", "disable");

const CALL_FORMS = [
	j("it", ONLY, '"a", f);'),
	j("it", SKIP, '"b", f);'),
	j("it", ".skip", "If(", "cond)", '("c", f);'),
	j("test", ".fix", "me(", '"d", f);'),
	j("test", ".to", "do(", '"e");'),
	j(XIT, '"f", f);'),
	j("x", "test(", '"g", f);'),
	j("x", "describe(", '"h", f);'),
	j(FIT, '"i", f);'),
	j("f", "describe(", '"j", f);'),
];
const KEY_FORMS = [
	j("it('k', { ", SKIP_KEY, " true }, f);"),
	j('it("l", { "', "sk", 'ip": true }, f);'),
	j("it('m', { '", "sk", "ip': 1 }, f);"),
	j("\t", ONLY_KEY, " true,"),
	j('\t"', "on", 'ly": true,'),
	j("\t'", "on", "ly': true,"),
	j("\t", TODO_KEY, ' "later",'),
	j('{"', "to", 'do": "later"}'),
	j("('n', {", SKIP_KEY, "why}, f);"),
];
const PYTEST = j("@pytest.mark.", "skip");

const SILENCERS = [
	j("// ", LINT_OFF, "-next-line no-console"),
	j("// ox", "lint-", "disable-line"),
	j("// bio", "me-", "ignore lint: reason"),
	j("// ", IGNORE),
	j("// @ts-", "expect-error"),
	j("// @ts-", "nocheck"),
	j("x = 1  # ", "no", "qa"),
	j("x = 2  #", "no", "qa"),
	j("x = 3  # type: ", "ignore"),
	j("git commit --no-", "verify"),
];

// --- The fixture -------------------------------------------------------------

const BASE_CONFIG = {
	...CONFIG,
	agents: {
		backend: { ...CONFIG.agents.backend, allowedPaths: ["src/**", "qa/**", "guarded/**", "docs/**"] },
		test: { ...CONFIG.agents.test, allowedPaths: ["qa/**"] },
		security: CONFIG.agents.security,
	},
	tests: { protected: ["guarded/**"] },
};
const withShortcuts = (value) => ({ ...BASE_CONFIG, guardRails: { shortcuts: value } });

function tasksFile(meta = []) {
	return lines(
		"# Tasks - shortcuts fixture",
		"",
		"**Spec ID:** 0001",
		"**Status:** Approved",
		"",
		"- [ ] **T1** Change the code (`backend`) \u2192 R1.1",
		"",
		"  Body of task T1.",
		"",
		"  ```yaml task-meta",
		"  id: T1",
		"  depends_on: []",
		"  allowed_paths:",
		"    - src/**",
		"    - qa/**",
		"    - guarded/**",
		"    - docs/**",
		"  verification:",
		"    - node tools/check.mjs",
		...meta.map((line) => `  ${line}`),
		"  ```",
	);
}

const allows = (...paths) => [j("allows_", "shortcuts:"), ...paths.map((path) => `  - ${path}`)];

function commitAll(root, message) {
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "--allow-empty", "-m", message]);
}

function writeAll(root, files) {
	for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
}

// A repository with `seed` committed before the run is created.
function fixture(t, { config = BASE_CONFIG, meta, seed = {} } = {}) {
	const root = workspace(t, { config, tasks: tasksFile(meta) });
	if (Object.keys(seed).length > 0) {
		writeAll(root, seed);
		commitAll(root, "seed");
	}
	return root;
}

function start(root, runId) {
	const result = run(root, ["start", runId, "T1"]);
	assert.equal(result.code, 0, result.stdout + result.stderr);
}

async function started(t, options = {}) {
	const root = fixture(t, options);
	options.prepare?.(root);
	const runId = await approvedRun(root);
	start(root, runId);
	return { root, runId };
}

// The handoff of T1 that declares exactly what changed since `start`.
function handoffOf(root, runId) {
	const state = JSON.parse(readFileSync(join(root, ".aria/runs", runId, "tasks/T1.json"), "utf8"));
	return handoff(root, "t1.json", {
		task: "T1",
		agent: "backend",
		status: "completed",
		changed_files: treeDelta(root, state.start_tree, snapshotTree(root)).paths,
		requirements: { "R1.1": "ok" },
		evidence: { "R1.1": "node tools/check.mjs" },
		understood: { "R1.1": "The library does the first thing." },
	});
}

const accept = (root, runId) => run(root, ["accept", runId, "T1", handoffOf(root, runId)]);

// `shortcut added: <path>:<line> <rule>` findings, parsed.
function shortcutsIn(findings) {
	return findings.flatMap((finding) => {
		const match = /^shortcut added: (.*):(\d+) (\S.*)$/s.exec(finding);
		return match ? [{ path: match[1], line: Number(match[2]), rule: match[3] }] : [];
	});
}

const places = (entries) => entries.map(({ path, line }) => `${path}:${line}`).sort();

// The accept was refused for shortcuts and nothing else, at exactly `expected`.
function assertRefused(result, expected) {
	assert.equal(result.code, 1, `expected a refusal for ${show(expected)}, got exit ${result.code}: ${result.stdout}${result.stderr}`);
	const body = result.json();
	const found = shortcutsIn(body.findings);
	assert.deepEqual(places(found), [...expected].sort(), `findings were ${show(body.findings)}`);
	assert.equal(found.length, body.findings.length, `expected only shortcut findings, got ${show(body.findings)}`);
	return { body, found };
}

function assertAccepted(result) {
	assert.equal(result.code, 0, `expected the task to be accepted: ${result.stdout}${result.stderr}`);
	assert.deepEqual(result.json().findings, []);
}

const at = (path, count, from = 1) => Array.from({ length: count }, (_, index) => `${path}:${index + from}`);

// --- R1.1 ----------------------------------------------------------------------

test("R1.1: each form that focuses or skips a test, added to a test file, refuses the task with file, line and rule", async (t) => {
	const { root, runId } = await started(t);
	writeAll(root, {
		"src/calls.test.js": lines(...CALL_FORMS),
		"src/keys.test.js": lines(...KEY_FORMS),
		"src/test_mark.py": lines("import pytest", "", PYTEST, "def test_a(): pass"),
		"src/again.test.js": lines("// header", CALL_FORMS[0]),
	});
	const { found } = assertRefused(accept(root, runId), [
		...at("src/calls.test.js", CALL_FORMS.length),
		...at("src/keys.test.js", KEY_FORMS.length),
		"src/test_mark.py:3",
		"src/again.test.js:2",
	]);
	const ruleAt = (place) => found.find((entry) => `${entry.path}:${entry.line}` === place).rule;
	assert.equal(ruleAt("src/again.test.js:2"), ruleAt("src/calls.test.js:1"), "one form has one rule name in every file");
	assert.notEqual(ruleAt("src/calls.test.js:1"), ruleAt("src/calls.test.js:2"), "a focus and a skip are not named by the same rule");
});

test("R1.1: a test file is one of a test agent's territory, one tests.protected covers, or one with a usual test name", async (t) => {
	const testFiles = [
		"qa/flow.js",
		"guarded/helper.js",
		"src/a.test.js",
		"src/b.spec.ts",
		"src/c.cy.js",
		"src/d_test.go",
		"src/test_e.py",
		"src/__tests__/f.js",
		"src/G.TEST.JS",
		// Its own directory: on a case-insensitive disk `src/__TESTS__` is `src/__tests__`.
		"src/upper/__TESTS__/h.js",
	];
	const otherFiles = ["src/app.js", "src/contest.js", "src/mytest_i.py", "src/tests.js", "docs/example.txt"];
	const { root, runId } = await started(t);
	for (const path of [...testFiles, ...otherFiles]) writeFile(root, path, lines(CALL_FORMS[0]));
	assertRefused(accept(root, runId), testFiles.map((path) => `${path}:1`));
});

// --- R1.2 ----------------------------------------------------------------------

test("R1.2: each silencer refuses the task in every kind of file except Markdown", async (t) => {
	const { root, runId } = await started(t);
	const others = ["src/conf.yml", "src/Dockerfile", "src/run.sh", "src/a.test.js", "docs/page.html", "qa/q.py"];
	writeAll(root, {
		"src/silencers.js": lines(...SILENCERS),
		"docs/guide.md": lines(...SILENCERS),
		"src/README.md": lines(...SILENCERS),
	});
	for (const path of others) writeFile(root, path, lines("first", SILENCERS[3]));
	const { found } = assertRefused(accept(root, runId), [
		...at("src/silencers.js", SILENCERS.length),
		...others.map((path) => `${path}:2`),
	]);
	for (const entry of found) assert.ok(entry.rule.trim(), `no rule named for ${entry.path}:${entry.line}`);
});

// --- R1.3 ----------------------------------------------------------------------

test("R1.3: an old, moved, removed, renamed or CRLF line is not reported; more copies than were removed are", async (t) => {
	const old = j("it", SKIP, '"old", f);');
	const other = j("it", SKIP, '"other", f);');
	const silenced = j("// ", IGNORE, " old");
	const body = (name) => lines(old, `const ${name}1 = 1;`, `const ${name}2 = 2;`, `const ${name}3 = 3;`, `const ${name}4 = 4;`);
	const { root, runId } = await started(t, {
		seed: {
			"src/stay.test.js": body("stay"),
			"src/move.test.js": body("move"),
			"src/removed.test.js": body("removed"),
			"src/old-name.test.js": body("renamed"),
			"src/old-edited.test.js": body("edited"),
			"src/crlf.test.js": body("crlf"),
			"src/lib-silenced.js": lines(silenced, "const s = 1;"),
			"src/more.test.js": lines(old, "const more = 1;"),
			"src/swap.test.js": lines(old, "const swap = 1;", "const swap2 = 2;"),
			"src/changed.test.js": lines(old, "const changed = 1;"),
			"src/from.test.js": lines(other, "const from = 1;"),
			"src/to.test.js": lines("const to = 1;"),
		},
	});
	writeFile(root, "src/stay.test.js", body("stay").replace("stay3 = 3", "stay3 = 33"));
	writeFile(root, "src/move.test.js", lines(...body("move").trimEnd().split("\n").slice(1), old));
	writeFile(root, "src/removed.test.js", body("removed").replace(`${old}\n`, ""));
	renameSync(join(root, "src/old-name.test.js"), join(root, "src/new-name.test.js"));
	unlinkSync(join(root, "src/old-edited.test.js"));
	writeFile(root, "src/new-edited.test.js", `${body("edited")}const more = 5;\n`);
	writeFile(root, "src/crlf.test.js", body("crlf").replaceAll("\n", "\r\n"));
	renameSync(join(root, "src/lib-silenced.js"), join(root, "src/lib-renamed.js"));
	writeFile(root, "src/more.test.js", lines(old, "const more = 1;", old));
	writeFile(root, "src/swap.test.js", lines("const swap = 1;", old, "const swap2 = 2;", old));
	writeFile(root, "src/changed.test.js", lines(j("it", SKIP, '"new", f);'), "const changed = 1;"));
	writeFile(root, "src/from.test.js", lines("const from = 1;"));
	writeFile(root, "src/to.test.js", lines("const to = 1;", other));

	const result = accept(root, runId);
	assert.equal(result.code, 1, `expected a refusal: ${result.stdout}`);
	const { findings } = result.json();
	const found = shortcutsIn(findings);
	assert.equal(found.length, findings.length, `expected only shortcut findings, got ${show(findings)}`);
	assert.deepEqual(
		[...new Set(found.map((entry) => entry.path))].sort(),
		["src/changed.test.js", "src/more.test.js", "src/swap.test.js", "src/to.test.js"],
		`findings were ${show(findings)}`,
	);
	const linesOf = (path) => found.filter((entry) => entry.path === path).map((entry) => entry.line);
	assert.deepEqual(linesOf("src/changed.test.js"), [1]);
	assert.deepEqual(linesOf("src/to.test.js"), [2]);
	// Which of two equal copies is named is not fixed; a copy must be.
	for (const [path, copies] of [["src/more.test.js", [1, 3]], ["src/swap.test.js", [2, 4]]]) {
		const named = linesOf(path);
		assert.ok(named.length > 0 && named.every((line) => copies.includes(line)), `${path}: expected lines among ${copies}, got ${named}`);
	}
});

test("R1.3, R1.9: a rename reports the lines its old name did not put under the rule", async (t) => {
	const notes = lines("# Notes", "Some text of the notes.", "More text of the notes.", SILENCERS[3], CALL_FORMS[1]);
	const app = lines("const a = 1;", "const b = 2;", "const c = 3;", CALL_FORMS[0], SILENCERS[0]);
	const { root, runId } = await started(t, { seed: { "src/notes.md": notes, "src/app.js": app } });
	renameSync(join(root, "src/notes.md"), join(root, "src/notes.test.js"));
	renameSync(join(root, "src/app.js"), join(root, "src/app.test.js"));
	// The silencer of app.js applied to the old name; its focus form did not.
	assertRefused(accept(root, runId), ["src/notes.test.js:4", "src/notes.test.js:5", "src/app.test.js:4"]);
});

// --- R1.4 ----------------------------------------------------------------------

test("R1.4: a path listed in allows_shortcuts is not refused, and only that exact path", async (t) => {
	const { root, runId } = await started(t, { meta: allows("src/a.test.js", "src/tool.js") });
	const both = lines(CALL_FORMS[0], SILENCERS[3]);
	writeAll(root, {
		"src/a.test.js": both,
		"src/tool.js": lines(SILENCERS[0]),
		"src/a.test.js.bak": both,
		"src/sub/a.test.js": lines(CALL_FORMS[0]),
		"src/tool.js2": lines(SILENCERS[0]),
	});
	assertRefused(accept(root, runId), [
		"src/a.test.js.bak:1",
		"src/a.test.js.bak:2",
		"src/sub/a.test.js:1",
		"src/tool.js2:1",
	]);
});

test("R1.4: a task whose only shortcuts are in allowed paths is accepted", async (t) => {
	const { root, runId } = await started(t, { meta: allows("src/a.test.js") });
	writeFile(root, "src/a.test.js", lines(CALL_FORMS[0], SILENCERS[3]));
	assertAccepted(accept(root, runId));
});

test("R1.4: the exemption comes from the approved plan, not from a tasks.md edited after it", async (t) => {
	const { root, runId } = await started(t);
	writeFile(root, "src/a.test.js", lines(CALL_FORMS[0]));
	writeFile(root, `specs/${SPEC}/tasks.md`, tasksFile(allows("src/a.test.js")));
	const result = accept(root, runId);
	assert.equal(result.code, 1, result.stdout);
	assert.deepEqual(places(shortcutsIn(result.json().findings)), ["src/a.test.js:1"], show(result.json().findings));
});

test("R1.4: the plan shows allows_shortcuts and its digests cover it; a task without it is unchanged", (t) => {
	const key = j("allows_", "shortcuts");
	const paths = ["src/a.test.js", "src/tool.js"];
	const withList = fixture(t, { meta: allows(...paths) });
	const without = fixture(t);

	const listed = planContract(withList, SPEC);
	const plain = planContract(without, SPEC);
	assert.deepEqual(listed.nodes[0][key], paths, "the plan node holds the exempt paths");
	assert.equal(Object.hasOwn(plain.nodes[0], key), false, "the key joins the node only when declared");
	assert.notEqual(listed.nodes[0].node_digest, plain.nodes[0].node_digest, "the node digest covers the paths");
	const narrower = planContract(fixture(t, { meta: allows(paths[0]) }), SPEC);
	assert.notEqual(listed.nodes[0].node_digest, narrower.nodes[0].node_digest, "another list is another node digest");

	const runId = create(withList);
	const shown = run(withList, ["plan", runId]).json();
	assert.deepEqual(shown.tasks[0][key], paths, `the plan output names the paths: ${show(shown.tasks[0])}`);
	const text = aria(["run", "plan", runId], { cwd: withList }).stdout;
	for (const path of paths) assert.ok(text.includes(path), `the plain plan output does not show ${path}: ${text}`);
	const plainShown = run(without, ["plan", create(without)]).json();
	assert.equal(Object.hasOwn(plainShown.tasks[0], key), false);
});

// --- R1.5, R2.8 ---------------------------------------------------------------

test("R1.5: with guardRails.shortcuts off, neither rule applies", async (t) => {
	const { root, runId } = await started(t, { config: withShortcuts("off") });
	writeAll(root, { "src/a.test.js": lines(...CALL_FORMS), "src/b.js": lines(...SILENCERS) });
	assertAccepted(accept(root, runId));
});

test("R1.5: guardRails.shortcuts refuse, written out, refuses as the default does", async (t) => {
	const { root, runId } = await started(t, { config: withShortcuts("refuse") });
	writeAll(root, { "src/a.test.js": lines(CALL_FORMS[0]), "src/b.js": lines(SILENCERS[0]) });
	assertRefused(accept(root, runId), ["src/a.test.js:1", "src/b.js:1"]);
});

test("R2.8: run plan shows that guardRails.shortcuts is off", (t) => {
	const root = fixture(t, { config: withShortcuts("off") });
	const runId = create(root);
	const json = run(root, ["plan", runId]);
	assert.equal(json.code, 0, json.stdout + json.stderr);
	assert.match(json.stdout, /shortcuts[^,}\]]{0,20}off/i, "the JSON plan output does not show that the rule is off");
	const text = aria(["run", "plan", runId], { cwd: root }).stdout;
	assert.match(text, /shortcuts[^\n]{0,30}\boff\b/i, `the plain plan output does not show that the rule is off: ${text}`);
});

// --- R1.6 ----------------------------------------------------------------------

test("R1.6: the refusal is a shortcut_added defect routed to the task's owner, and no check runs", async (t) => {
	const { root, runId } = await started(t);
	// A path that reads like another category's finding changes nothing.
	const path = "src/sensitive set outside the allowed_paths.test.js";
	writeFile(root, path, lines(CALL_FORMS[0]));
	const { body } = assertRefused(accept(root, runId), [`${path}:1`]);
	assert.equal(body.routing.category, "shortcut_added", show(body.routing));
	assert.equal(body.routing.owner, "backend");
	assert.equal(body.routing.decision, "route_to_owner");
	assert.equal(body.verification, null);
});

test("R1.6: the same shortcut on a shifted line is the same defect", async (t) => {
	const { root, runId } = await started(t);
	writeFile(root, "src/a.test.js", lines(CALL_FORMS[0]));
	const first = assertRefused(accept(root, runId), ["src/a.test.js:1"]).body.routing;
	assert.equal(first.category, "shortcut_added", show(first));
	// The second attempt starts without the file, so its line is added again.
	unlinkSync(join(root, "src/a.test.js"));
	start(root, runId);
	writeFile(root, "src/a.test.js", lines("// one", "// two", CALL_FORMS[0]));
	const second = assertRefused(accept(root, runId), ["src/a.test.js:3"]).body.routing;
	assert.equal(second.defect_key, first.defect_key, `expected one defect, got ${show([first, second])}`);
	assert.equal(second.attempts, 2);
});

// --- R1.9 ----------------------------------------------------------------------

test("R1.9: no attribute, byte, file name or git config of the repository hides an added line", async (t) => {
	const line = CALL_FORMS[0];
	const odd = "src/[x] caf\u00e9 -a.test.js";
	const { root, runId } = await started(t, {
		seed: { ".gitattributes": "src/nodiff.test.js -diff\nsrc/binary.test.js binary\n" },
		prepare: (repo) => {
			git(repo, ["config", "color.ui", "always"]);
			git(repo, ["config", "color.diff", "always"]);
			git(repo, ["config", "diff.noprefix", "true"]);
			git(repo, ["config", "diff.mnemonicPrefix", "true"]);
		},
	});
	writeAll(root, {
		"src/nodiff.test.js": lines(line),
		"src/binary.test.js": lines(line),
		"src/nul.test.js": lines("const a = '\u0000';", line),
		"src/header.test.js": lines("++ b/docs/x.md", line),
		"src/bytes.test.js": Buffer.concat([Buffer.from([0xff, 0xfe, 0x0a]), Buffer.from(lines(line))]),
		[odd]: lines(line),
		"src/plain.test.js": lines(line),
	});
	assertRefused(accept(root, runId), [
		"src/nodiff.test.js:1",
		"src/binary.test.js:1",
		"src/nul.test.js:2",
		"src/header.test.js:2",
		"src/bytes.test.js:2",
		`${odd}:1`,
		"src/plain.test.js:1",
	]);
});

test("R1.9: a replace ref hides no added line", async (t) => {
	const clean = lines("const clean = 1;");
	const { root, runId } = await started(t, { seed: { "src/old.test.js": lines("const before = 1;") } });
	const blob = (path) => git(root, ["hash-object", "-w", path]);
	// The new blob is replaced by a clean one.
	writeFile(root, "src/new.test.js", lines(CALL_FORMS[0]));
	writeFile(root, ".aria/clean.txt", clean);
	git(root, ["replace", blob("src/new.test.js"), blob(".aria/clean.txt")]);
	// The old blob is replaced by one that already held the line.
	const before = blob("src/old.test.js");
	writeFile(root, "src/old.test.js", lines(CALL_FORMS[1]));
	git(root, ["replace", before, blob("src/old.test.js")]);
	assertRefused(accept(root, runId), ["src/new.test.js:1", "src/old.test.js:1"]);
});

test("R1.9: a finding holds the file name with control characters escaped, and never the text of the line", async (t) => {
	const { root, runId } = await started(t);
	const path = "src/a\tb\u001b[31m\u007f.test.js";
	const marker = "MARKER-OF-THE-LINE";
	writeFile(root, path, lines(j("it", SKIP, `"${marker}", f);`), j("// ", LINT_OFF, ` ${marker}`)));
	const result = accept(root, runId);
	const { body, found } = assertRefused(result, [`${escapeControl(path)}:1`, `${escapeControl(path)}:2`]);
	for (const finding of body.findings) {
		assert.doesNotMatch(finding, /[\u0000-\u001f\u007f-\u009f]/, `raw control character in ${JSON.stringify(finding)}`);
		assert.ok(!finding.includes(marker), `the finding holds the text of the line: ${finding}`);
	}
	for (const entry of found) assert.ok(!entry.rule.includes(marker));
	const stored = readFileSync(join(root, ".aria/runs", runId, "tasks/T1.json"), "utf8");
	assert.ok(!stored.includes(marker), "the task state holds the text of the line");
});

test("R1.9: a submodule is left out and the other added lines are still reported", async (t) => {
	const { root, runId } = await started(t);
	writeFile(root, "src/vendor/inner.test.js", lines(CALL_FORMS[0]));
	git(join(root, "src/vendor"), ["init", "-q", "-b", "main"]);
	commitAll(join(root, "src/vendor"), "nested");
	writeFile(root, "src/outer.test.js", lines(CALL_FORMS[0]));
	assertRefused(accept(root, runId), ["src/outer.test.js:1"]);
});

test("R1.9: a line of 1 MB is read in linear time and its shortcut is reported", async (t) => {
	const { root, runId } = await started(t);
	const chunk = 100_000;
	const long = j(
		" ".repeat(2 * chunk),
		"#",
		" ".repeat(2 * chunk),
		'"',
		"sk",
		'ip"',
		" ".repeat(2 * chunk),
		".sk ".repeat(chunk / 2),
		"# type:".repeat(chunk / 2),
		" ",
		IGNORE,
	);
	assert.ok(long.length >= 1_000_000, `the line has ${long.length} characters`);
	writeFile(root, "src/long.test.js", lines("const a = 1;", long));
	// A child process, so that a super-linear pattern fails here instead of
	// hanging the file. The bound is generous on purpose.
	const bin = join(import.meta.dirname, "..", "bin", "aria.mjs");
	const result = spawnSync(process.execPath, [bin, "run", "accept", runId, "T1", handoffOf(root, runId), "--json"], {
		cwd: root,
		encoding: "utf8",
		timeout: 90_000,
		maxBuffer: 16 * 1024 * 1024,
	});
	assert.equal(result.error, undefined, `accept did not finish within 90 s: ${result.error?.code}`);
	assert.equal(result.status, 1, `expected a refusal, got exit ${result.status}: ${result.stdout.slice(0, 500)}${result.stderr.slice(0, 500)}`);
	const { findings } = JSON.parse(result.stdout);
	assert.deepEqual(places(shortcutsIn(findings)), ["src/long.test.js:2"], show(findings).slice(0, 500));
});

test("R1.6, R1.9: at most 50 findings are listed, then a count", async (t) => {
	const { root, runId } = await started(t);
	writeFile(root, "src/many.js", lines(...Array.from({ length: 60 }, (_, index) => j("// ", IGNORE, ` ${index}`))));
	const result = accept(root, runId);
	assert.equal(result.code, 1, result.stdout);
	const { findings, routing } = result.json();
	const found = shortcutsIn(findings);
	assert.equal(found.length, 50, `expected 50 listed findings, got ${found.length} of ${findings.length}`);
	const rest = findings.filter((finding) => shortcutsIn([finding]).length === 0);
	assert.equal(rest.length, 1, `expected one count line, got ${show(rest)}`);
	assert.match(rest[0], /\b(10|60)\b/, "the count line says how many there are");
	assert.equal(routing.category, "shortcut_added", show(routing));
});

// --- R1.10 ---------------------------------------------------------------------

test("R1.10: the end of a longer name or a method of another object is not reported", async (t) => {
	const { root, runId } = await started(t);
	const harmless = [
		"process.exit(1);",
		"benefit(2);",
		"model.fit(data);",
		j("no", SKIP_KEY, " true,"),
		"outfit(3);",
		j("my_", XIT, "4);"),
		j("$", FIT, "5);"),
		j("obj.", XIT, "6);"),
		j("auto", TODO_KEY, " 7,"),
		j("read_", ONLY_KEY, " 8,"),
	];
	const real = [j("  ", FIT, '"a", f);'), j("run(", XIT, '"b", f));'), j("{", SKIP_KEY, "true}"), j("test", ONLY, '"c", f);')];
	writeFile(root, "src/words.test.js", lines(...harmless, ...real));
	assertRefused(accept(root, runId), at("src/words.test.js", real.length, harmless.length + 1));
});

// --- R1.8 ----------------------------------------------------------------------

const setDefaultBranch = (root, commit = "HEAD") => git(root, ["update-ref", "refs/remotes/origin/main", commit]);

// Accepts a clean change of T1 and commits everything.
function acceptClean(root, runId) {
	writeFile(root, "src/lib/clean.txt", "clean\n");
	assertAccepted(accept(root, runId));
	commitAll(root, "accepted change");
}

function close(root, runId) {
	const result = run(root, ["close", runId]);
	assert.equal(result.code, 0, `close refuses nothing for a shortcut: ${result.stdout}${result.stderr}`);
	assert.equal(result.json().state, "ready_for_review");
	return result.json();
}

function assertListed(body, expected) {
	const listed = body.shortcuts ?? [];
	assert.deepEqual(places(listed), [...expected].sort(), `close returned shortcuts ${show(body.shortcuts)}`);
	for (const entry of listed) assert.ok(typeof entry.rule === "string" && entry.rule.length > 0, `no rule in ${show(entry)}`);
}

test("R1.8: close lists what the branch added since the merge base, without exempt paths and without what a merge of main brought", async (t) => {
	const root = fixture(t, { meta: allows("src/exempt.test.js"), seed: { "src/on-main.test.js": lines(CALL_FORMS[0]) } });
	setDefaultBranch(root);
	writeAll(root, {
		"src/carried.test.js": lines("// a", CALL_FORMS[0]),
		"src/silenced.js": lines(SILENCERS[0]),
		"src/exempt.test.js": lines(CALL_FORMS[0]),
		"docs/page.md": lines(SILENCERS[0]),
		"src/not-a-test.js": lines(CALL_FORMS[0]),
	});
	commitAll(root, "work before the run");
	const runId = await approvedRun(root);
	start(root, runId);
	acceptClean(root, runId);

	git(root, ["checkout", "-q", "-b", "upstream", "refs/remotes/origin/main"]);
	writeFile(root, "src/from-main.test.js", lines(CALL_FORMS[0]));
	commitAll(root, "main moves");
	setDefaultBranch(root);
	git(root, ["checkout", "-q", "main"]);
	git(root, ["merge", "-q", "--no-ff", "-m", "merge main", "upstream"]);

	assertListed(close(root, runId), ["src/carried.test.js:2", "src/silenced.js:1"]);
});

test("R1.8: without a default branch, close starts at the run's base commit and lists a shortcut already in the tree at start", async (t) => {
	const root = fixture(t, { seed: { "src/before-run.test.js": lines(CALL_FORMS[0]) } });
	const runId = await approvedRun(root);
	writeFile(root, "src/at-start.test.js", lines(CALL_FORMS[0]));
	start(root, runId);
	acceptClean(root, runId);
	const text = aria(["run", "close", runId], { cwd: root });
	assert.equal(text.code, 0, text.stdout + text.stderr);
	assert.match(text.stdout, /src\/at-start\.test\.js:1\b/, `the plain close output does not list it: ${text.stdout}`);
	assert.doesNotMatch(text.stdout, /before-run/, "a line older than the run's base commit is listed");
});

test("R1.8: when the merge base is HEAD itself, close starts at the run's base commit", async (t) => {
	const root = fixture(t, { seed: { "src/before-run.test.js": lines(CALL_FORMS[0]) } });
	const runId = await approvedRun(root);
	writeFile(root, "src/in-run.js", lines(SILENCERS[0]));
	start(root, runId);
	acceptClean(root, runId);
	setDefaultBranch(root);
	assertListed(close(root, runId), ["src/in-run.js:1"]);
});

test("R1.8: a shortcut committed before a carried run was created is listed at its close", async (t) => {
	// A second task, which writes nothing: the carried run has one to start.
	const second_task = lines(
		"",
		"- [ ] **T2** Check the change (`backend`) \u2192 R1.2",
		"",
		"  Body of task T2.",
		"",
		"  ```yaml task-meta",
		"  id: T2",
		"  depends_on: [T1]",
		"  allowed_paths: []",
		"  verification:",
		"    - node tools/check.mjs",
		"  ```",
	);
	const root = workspace(t, { config: BASE_CONFIG, tasks: tasksFile() + second_task });
	setDefaultBranch(root);
	const first = await approvedRun(root);
	writeFile(root, "src/earlier.test.js", lines(CALL_FORMS[0]));
	start(root, first);
	acceptClean(root, first);
	assert.equal(run(root, ["cancel", first, "--reason", "re-plan"]).code, 0);

	const created = run(root, ["create", SPEC, "--carry", first]);
	assert.equal(created.code, 0, created.stdout + created.stderr);
	const second = created.json().run.run_id;
	await presentAndClick(root, second);
	assert.equal(run(root, ["record-approval", second]).code, 0);
	const restarted = run(root, ["start", second, "T2"]);
	assert.equal(restarted.code, 0, restarted.stdout);
	const t2 = handoff(root, "t2.json", {
		task: "T2",
		agent: "backend",
		status: "completed",
		changed_files: [],
		requirements: { "R1.2": "ok" },
		evidence: { "R1.2": "node tools/check.mjs" },
	});
	assertAccepted(run(root, ["accept", second, "T2", t2]));
	assertListed(close(root, second), ["src/earlier.test.js:1"]);
});

test("R1.5, R1.8: with guardRails.shortcuts off, close lists nothing", async (t) => {
	const root = fixture(t, { config: withShortcuts("off") });
	setDefaultBranch(root);
	writeAll(root, { "src/a.test.js": lines(CALL_FORMS[0]), "src/b.js": lines(SILENCERS[0]) });
	commitAll(root, "work before the run");
	const runId = await approvedRun(root);
	start(root, runId);
	acceptClean(root, runId);
	assertListed(close(root, runId), []);
});

test("R1.8, R1.9: at close too, no attribute, byte, file name or replace ref hides a line, and none of its text is shown", async (t) => {
	const root = fixture(t, { seed: { ".gitattributes": "src/nodiff.test.js -diff\n" } });
	setDefaultBranch(root);
	const marker = "MARKER-OF-THE-LINE";
	const line = j("it", SKIP, `"${marker}", f);`);
	const odd = "src/a\tb.test.js";
	writeAll(root, {
		"src/nodiff.test.js": lines(line),
		"src/nul.test.js": lines("const a = '\u0000';", line),
		"src/replaced.test.js": lines(line),
		[odd]: lines(line),
	});
	commitAll(root, "work before the run");
	writeFile(root, ".aria/clean.txt", "const clean = 1;\n");
	git(root, ["replace", git(root, ["hash-object", "-w", "src/replaced.test.js"]), git(root, ["hash-object", "-w", ".aria/clean.txt"])]);
	const runId = await approvedRun(root);
	start(root, runId);
	acceptClean(root, runId);

	const result = aria(["run", "close", runId], { cwd: root });
	assert.equal(result.code, 0, result.stdout + result.stderr);
	for (const place of ["src/nodiff.test.js:1", "src/nul.test.js:2", "src/replaced.test.js:1", `${escapeControl(odd)}:1`]) {
		assert.ok(result.stdout.includes(place), `${place} is not listed: ${JSON.stringify(result.stdout)}`);
	}
	assert.ok(!result.stdout.includes("\t"), "a raw tab of a file name reached the terminal");
	assert.ok(!result.stdout.includes(marker), "the text of a line was printed");
});
