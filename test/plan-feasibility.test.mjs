// Spec 0024, R1 to R3: the plan feasibility rules, proven through the
// `validate spec`, `validate graph` and `gate` commands of `bin/aria.mjs` on
// fixture specs under os.tmpdir(). Only the gate cases need git, and they
// create their own repository.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { escapeControl } from "../lib/terminal-text.mjs";
import { git, writeFile } from "./helpers/workspace.mjs";

const BIN = fileURLToPath(new URL("../bin/aria.mjs", import.meta.url));
const SPEC = "0001-fixture";
const PLAN = `docs/specs/${SPEC}/tasks.md`;

const ENV = { ...process.env, NO_COLOR: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function aria(args, cwd) {
	const result = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: ENV });
	return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

// --- Fixtures --------------------------------------------------------------------

const writer = (category, allowedPaths) => ({
	mode: "write",
	category,
	allowedPaths,
	defaultVerification: ["node tools/check.mjs"],
});

function configOf({ specsDir = "docs/specs", checks } = {}) {
	return {
		version: 1,
		agents: {
			engine: writer("implementation", ["src/**"]),
			ci: writer("implementation", [".github/**"]),
			content: writer("content", ["docs/**"]),
			security: { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] },
		},
		specs: { dir: specsDir },
		...(checks ? { checks } : {}),
	};
}

const list = (key, values) =>
	values === undefined ? [] : values.length === 0 ? [`${key}: []`] : [`${key}:`, ...values.map((v) => `  - ${v}`)];

// `paths: null` omits `allowed_paths`; a string `verification` is written on
// the key's own line, as a careless author would.
function taskBlock({
	id = "T1",
	owner = "engine",
	dependsOn = [],
	paths = ["src/**"],
	verification = ["node tools/check.mjs"],
	expectRed,
}) {
	const meta = [
		`id: ${id}`,
		`depends_on: [${dependsOn.join(", ")}]`,
		...(paths === null ? [] : list("allowed_paths", paths)),
		...list("expect_red", expectRed),
		...(typeof verification === "string" ? [`verification: ${verification}`] : list("verification", verification)),
	];
	return [
		`- [ ] **${id}** Fixture task (\`${owner}\`) → R1.1`,
		"",
		"  ```yaml task-meta",
		...meta.map((line) => `  ${line}`),
		"  ```",
		"",
	].join("\n");
}

function writeSpec(root, name, tasks, status) {
	const header = `**Spec ID:** ${name.slice(0, 4)}\n**Status:** ${status}\n`;
	const dir = `docs/specs/${name}`;
	writeFile(root, `${dir}/requirements.md`, `# Requirements\n\n${header}\n- **R1.1** The system does the thing.\n`);
	writeFile(root, `${dir}/design.md`, `# Design\n\n${header}`);
	writeFile(root, `${dir}/tasks.md`, `# Tasks\n\n${header}\n## Tasks\n\n${tasks.map(taskBlock).join("\n")}`);
}

function tempRoot(t) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "aria-feasibility-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}

function fixture(t, { tasks, status = "Draft", ...config }) {
	const root = tempRoot(t);
	writeFile(root, "aria.config.json", JSON.stringify(configOf(config), null, 2));
	writeSpec(root, SPEC, tasks, status);
	return root;
}

// Runs one validate command with --json.
function validate(root, what) {
	const args = what === "spec" ? ["validate", "spec", "0001"] : ["validate", "graph", "0001"];
	const run = aria([...args, "--root", root, "--json"], root);
	let body;
	try {
		body = JSON.parse(run.stdout);
	} catch {
		assert.fail(`aria validate ${what}: expected one JSON object, got exit ${run.code}: ${run.stdout}${run.stderr}`);
	}
	return { code: run.code, findings: body.findings, info: body.info };
}

const observed = (result) => JSON.stringify(result, null, 2);

// How each rule's finding is recognised.
const R1 = /no git repository/;
const R2 = /npm test/;
const R3 = /edit.*tasks\.md/;

function assertNone(result, rule, label) {
	const lines = [...result.findings, ...result.info].filter((line) => rule.test(line));
	assert.deepEqual(lines, [], `${label}: expected no ${rule} entry, got ${observed(result)}`);
}

// --- Control ---------------------------------------------------------------------

test("control: a clean Draft fixture has no finding in validate spec and validate graph", (t) => {
	const root = fixture(t, { tasks: [{}] });
	for (const what of ["spec", "graph"]) {
		const result = validate(root, what);
		assert.deepEqual(result.findings, [], `validate ${what}: expected a clean fixture, got ${observed(result)}`);
	}
});

// --- R1: a command that names a git ref ------------------------------------------

function assertRefFinding(result, { task = "T1", command, argument }, label) {
	const hit = result.findings.find(
		(line) =>
			R1.test(line) &&
			new RegExp(`\\b${task}\\b`).test(line) &&
			line.includes(command) &&
			line.replace(command, "").includes(argument),
	);
	assert.ok(
		hit,
		`${label}: expected a finding naming ${task}, "${command}", the argument ${argument} and "no git repository", got ${observed(result)}`,
	);
	assert.equal(result.code, 1, `${label}: expected exit 1, got ${result.code}`);
}

const REF_COMMANDS = [
	["node .github/scripts/release-version.mjs check --base origin/main", "origin/main"],
	["git-ish refs/heads/x", "refs/heads/x"],
	["node tools/check.mjs HEAD", "HEAD"],
	["node tools/check.mjs HEAD~1", "HEAD~1"],
	["node tools/check.mjs HEAD^", "HEAD^"],
];

for (const [command, argument] of REF_COMMANDS) {
	for (const what of ["spec", "graph"]) {
		test(`R1.1: validate ${what} reports ${argument} in a verification`, (t) => {
			const root = fixture(t, { tasks: [{ verification: [command] }] });
			assertRefFinding(validate(root, what), { command, argument }, `validate ${what}`);
		});
	}
}

for (const what of ["spec", "graph"]) {
	test(`R1.1: validate ${what} reports a git ref in expect_red`, (t) => {
		const command = "node tools/check.mjs --base origin/main";
		const root = fixture(t, {
			tasks: [{ expectRed: [command] }, { id: "T2", dependsOn: ["T1"] }],
		});
		assertRefFinding(validate(root, what), { command, argument: "origin/main" }, `validate ${what}`);
	});

	test(`R1.1: validate ${what} reports a git ref behind check:<layer>`, (t) => {
		const command = "node tools/check.mjs --base origin/main";
		const root = fixture(t, { checks: { base: [command] }, tasks: [{ verification: ["check:base"] }] });
		assertRefFinding(validate(root, what), { command, argument: "origin/main" }, `validate ${what}`);
	});

	test(`R1.1: validate ${what} reports the ref of a later command of a later task`, (t) => {
		const command = "node tools/check.mjs refs/tags/v1";
		const root = fixture(t, {
			tasks: [{}, { id: "T2", dependsOn: ["T1"], verification: ["npm test", command] }],
		});
		assertRefFinding(validate(root, what), { task: "T2", command, argument: "refs/tags/v1" }, `validate ${what}`);
	});

	for (const command of [
		"node .github/scripts/release-version.mjs publish-info /dev/null",
		"npm test",
		"node tools/check.mjs HEAD.md HEADLINE docs/refs/a.md my-origin/main origin",
	]) {
		test(`R1.2: validate ${what} does not report "${command}"`, (t) => {
			const root = fixture(t, { tasks: [{ verification: [command] }] });
			const result = validate(root, what);
			assertNone(result, R1, `validate ${what}`);
			assert.deepEqual(result.findings, [], `validate ${what}: expected no finding, got ${observed(result)}`);
		});
	}
}

// --- R2: a task that writes a workflow ---------------------------------------------

const ciTask = (paths, verification = ["node --test test/x.test.mjs"]) => ({ owner: "ci", paths, verification });

function assertWorkflowFinding(result, label) {
	assert.ok(
		result.findings.some((line) => R2.test(line) && /\bT1\b/.test(line)),
		`${label}: expected a finding naming T1 and npm test, got ${observed(result)}`,
	);
	assert.equal(result.code, 1, `${label}: expected exit 1, got ${result.code}`);
}

for (const [label, task] of [
	["a workflow file with only its own test", ciTask([".github/workflows/x.yml"])],
	["the .github/** glob", ciTask([".github/**"])],
	["a case variant of the workflows directory", ciTask([".GitHub/workflows/x.yml"])],
	["npm test with arguments, not exactly npm test", ciTask([".github/workflows/x.yml"], ["npm test -- test/x.test.mjs"])],
	["another npm script", ciTask([".github/workflows/x.yml"], ["npm run test"])],
]) {
	test(`R2.1: validate graph reports ${label}`, (t) => {
		const root = fixture(t, { tasks: [task] });
		assertWorkflowFinding(validate(root, "graph"), label);
	});
}

test("R2.1: npm test in expect_red only does not count as verification", (t) => {
	const root = fixture(t, {
		tasks: [
			{ ...ciTask([".github/workflows/x.yml"]), expectRed: ["npm test"] },
			{ id: "T2", dependsOn: ["T1"], verification: ["npm test"] },
		],
	});
	assertWorkflowFinding(validate(root, "graph"), "expect_red only");
});

for (const [label, config] of [
	["npm test added to the verification", { tasks: [ciTask([".github/workflows/x.yml"], ["node --test test/x.test.mjs", "npm test"])] }],
	["npm test added with .github/**", { tasks: [ciTask([".github/**"], ["npm test"])] }],
	["npm test through check:<layer>", { checks: { all: ["npm test"] }, tasks: [ciTask([".github/workflows/x.yml"], ["check:all"])] }],
]) {
	test(`R2.2: validate graph does not report ${label}`, (t) => {
		const root = fixture(t, config);
		const result = validate(root, "graph");
		assertNone(result, R2, label);
		assert.deepEqual(result.findings, [], `${label}: expected no finding, got ${observed(result)}`);
	});
}

for (const [label, paths] of [
	[".github/** with the workflows excluded", [".github/**", "!.github/workflows/**"]],
	["a script under .github/scripts", [".github/scripts/x.mjs"]],
]) {
	test(`R2.1: validate graph does not report ${label}`, (t) => {
		const root = fixture(t, { tasks: [ciTask(paths)] });
		assertNone(validate(root, "graph"), R2, label);
	});
}

// SEC-0024-F2: an exclusion without `**` names a file, so it excludes no
// workflow.
test("R2.1: validate graph reports .github/** with an exclusion that has no **", (t) => {
	const root = fixture(t, { tasks: [ciTask([".github/**", "!.github/workflows/"])] });
	assertWorkflowFinding(validate(root, "graph"), "!.github/workflows/");
});

// --- R3: a task that can write its own spec's tasks.md ---------------------------

const contentTask = (paths) => ({ owner: "content", paths });

function assertPlanFinding(result, entry, label) {
	assert.ok(
		result.findings.some((line) => R3.test(line) && /\bT1\b/.test(line) && line.includes(entry)),
		`${label}: expected a finding naming T1, the entry ${entry} and tasks.md, got ${observed(result)}`,
	);
	assert.equal(result.code, 1, `${label}: expected exit 1, got ${result.code}`);
}

for (const [label, paths, entry, config] of [
	["a glob over the spec directory", [`docs/specs/${SPEC}/**`], `docs/specs/${SPEC}/**`],
	["the exact path of tasks.md", [PLAN], PLAN],
	["a wide glob", ["docs/**"], "docs/**"],
	["the territory inherited without allowed_paths", null, "docs/**"],
	["a case variant of the path", ["docs/specs/0001-Fixture/TASKS.md"], "docs/specs/0001-Fixture/TASKS.md"],
	["a specs.dir written ./docs/specs", [PLAN], PLAN, { specsDir: "./docs/specs" }],
	[
		"an exclusion that does not cover tasks.md",
		[`docs/specs/${SPEC}/**`, `!docs/specs/${SPEC}/notes.md`],
		`docs/specs/${SPEC}/**`,
	],
]) {
	test(`R3.1: validate graph reports ${label}`, (t) => {
		const root = fixture(t, { ...config, tasks: [contentTask(paths)] });
		assertPlanFinding(validate(root, "graph"), entry, label);
	});
}

for (const [label, task] of [
	["another file of the spec directory", contentTask([`docs/specs/${SPEC}/notes.md`])],
	["the tasks.md of another spec", contentTask(["docs/specs/0002-other/**"])],
	["an exclusion that covers tasks.md", contentTask([`docs/specs/${SPEC}/**`, `!${PLAN}`])],
]) {
	test(`R3.1: validate graph does not report ${label}`, (t) => {
		const root = fixture(t, { tasks: [task] });
		const result = validate(root, "graph");
		assertNone(result, R3, label);
		assert.deepEqual(result.findings, [], `${label}: expected no finding, got ${observed(result)}`);
	});
}

test("R3.2: validate graph does not report a lead task with the glob over its spec", (t) => {
	const root = fixture(t, { tasks: [{ owner: "lead", paths: [`docs/specs/${SPEC}/**`] }] });
	assertNone(validate(root, "graph"), R3, "lead task");
});

// --- Status ------------------------------------------------------------------------

const BREAKING = [
	{
		rule: R1,
		id: "R1.1",
		what: ["spec", "graph"],
		tasks: [{ verification: ["node tools/check.mjs --base origin/main"] }],
	},
	{ rule: R2, id: "R2.1", what: ["graph"], tasks: [ciTask([".github/workflows/x.yml"])] },
	{ rule: R3, id: "R3.1", what: ["graph"], tasks: [contentTask([PLAN])] },
];

for (const { rule, id, what, tasks } of BREAKING) {
	for (const command of what) {
		test(`${id}: validate ${command} reports an Approved spec as it reports a Draft one`, (t) => {
			const draft = validate(fixture(t, { tasks, status: "Draft" }), command);
			const approved = validate(fixture(t, { tasks, status: "Approved" }), command);
			const lines = draft.findings.filter((line) => rule.test(line));
			assert.notEqual(lines.length, 0, `Draft: expected a ${rule} finding, got ${observed(draft)}`);
			assert.deepEqual(
				approved.findings.filter((line) => rule.test(line)),
				lines,
				`Approved: expected the Draft findings, got ${observed(approved)}`,
			);
		});

		test(`${id}: validate ${command} puts the text of an Implemented spec in info`, (t) => {
			const result = validate(fixture(t, { tasks, status: "Implemented" }), command);
			assert.ok(
				result.info.some((line) => rule.test(line) && /\bT1\b/.test(line)),
				`expected a ${rule} entry in info, got ${observed(result)}`,
			);
			assert.deepEqual(result.findings, [], `expected no finding, got ${observed(result)}`);
			assert.equal(result.code, 0, `expected exit 0, got ${result.code}`);
		});
	}
}

// --- A graph that cannot be built ----------------------------------------------------

test("R1.1: a one-line verification is a finding of its spec, and the other specs are still checked", (t) => {
	const root = fixture(t, { tasks: [{ verification: "npm test" }] });
	writeSpec(root, "0002-other", [{ id: "T7", verification: ["node tools/check.mjs origin/main"] }], "Draft");
	const run = aria(["validate", "spec", "--root", root, "--json"], root);
	const seen = `exit ${run.code}: ${run.stdout}${run.stderr}`;
	assert.equal(run.code, 1, `expected exit 1 with findings, got ${seen}`);
	assert.match(run.stdout, /^\{/, `expected a JSON report, got ${seen}`);
	const { findings } = JSON.parse(run.stdout);
	assert.ok(findings.some((line) => line.includes(SPEC)), `expected a finding for ${SPEC}, got ${seen}`);
	assert.ok(
		findings.some((line) => R1.test(line) && /\bT7\b/.test(line)),
		`expected the R1.1 finding of 0002-other (T7), got ${seen}`,
	);
});

// SEC-0024-F4: the finding follows the status, as the rules do.
for (const status of ["Draft", "Approved", "Implemented"]) {
	test(`R1.1: a graph that cannot be built follows the status of an ${status} spec`, (t) => {
		const result = validate(fixture(t, { tasks: [{ verification: "npm test" }], status }), "spec");
		const closed = status === "Implemented";
		const isIt = (line) => line.includes(SPEC) && /graph cannot be built/.test(line);
		assert.ok(
			(closed ? result.info : result.findings).some(isIt),
			`${status}: expected the unbuildable graph in ${closed ? "info" : "findings"}, got ${observed(result)}`,
		);
		assert.ok(
			!(closed ? result.findings : result.info).some(isIt),
			`${status}: expected it in one list only, got ${observed(result)}`,
		);
		if (closed) assert.deepEqual(result.findings, [], `${status}: expected no finding, got ${observed(result)}`);
		assert.equal(result.code, closed ? 0 : 1, `${status}: expected exit ${closed ? 0 : 1}, got ${result.code}`);
	});
}

// --- Control characters in the text output ------------------------------------------

// SEC-0024-F6: a C0, a C1 and a bidi control, none of them whitespace, written
// here as escapes and raw only in the temporary fixture.
const CONTROLS = /[\u001b\u009b\u202e]/;
const UNSAFE_COMMAND = "node tools/check.mjs origin/main\u001b[2J\u009b\u202e";

for (const what of ["spec", "graph"]) {
	for (const [list, status, tag] of [
		["findings", "Draft", "fail"],
		["info", "Implemented", "info"],
	]) {
		test(`R1.1: validate ${what} escapes control characters of the ${list} in its text output`, (t) => {
			const root = fixture(t, { tasks: [{ verification: [UNSAFE_COMMAND] }], status });
			const run = aria(["validate", what, "0001", "--root", root], root);
			const seen = JSON.stringify(run.stdout + run.stderr);
			assert.ok(!CONTROLS.test(run.stdout + run.stderr), `expected no raw control character, got ${seen}`);
			const readable = escapeControl(UNSAFE_COMMAND);
			assert.ok(
				run.stdout.split("\n").some((line) => line.startsWith(`  ${tag}  `) && R1.test(line) && line.includes(readable)),
				`expected a "${tag}" line showing ${JSON.stringify(readable)}, got ${seen}`,
			);
		});
	}

	test(`R1.1: validate ${what} --json keeps the command as written`, (t) => {
		const result = validate(fixture(t, { tasks: [{ verification: [UNSAFE_COMMAND] }] }), what);
		assert.ok(
			result.findings.some((line) => R1.test(line) && line.includes(UNSAFE_COMMAND)),
			`expected the command unchanged in a finding, got ${observed(result)}`,
		);
	});
}

// --- The push gate -----------------------------------------------------------------

// A repository on `feature/x` whose only change against `origin/main` is the spec.
function pushed(t, { tasks, status = "Draft" }) {
	const root = tempRoot(t);
	writeFile(root, "aria.config.json", JSON.stringify(configOf(), null, 2));
	writeFile(root, ".gitignore", ".aria/\n");
	git(root, ["init", "-q", "-b", "main"]);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "base"]);
	git(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
	git(root, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
	git(root, ["checkout", "-q", "-b", "feature/x"]);
	writeSpec(root, SPEC, tasks, status);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "spec"]);
	return root;
}

function gateResult(root) {
	const run = aria(["gate", "--json"], root);
	try {
		return { code: run.code, ...JSON.parse(run.stdout) };
	} catch {
		assert.fail(`aria gate: expected one JSON object, got exit ${run.code}: ${run.stdout}${run.stderr}`);
	}
}

test("control: aria gate passes a changed Draft spec that breaks no rule", (t) => {
	const result = gateResult(pushed(t, { tasks: [{}] }));
	assert.equal(result.allow, true, `expected the gate to pass, got ${observed(result)}`);
	assert.ok(result.checks.includes(`validate graph ${SPEC}`), `expected the spec to be checked, got ${observed(result)}`);
});

for (const { rule, id, tasks } of BREAKING) {
	test(`${id}: aria gate refuses a changed Draft spec that breaks the rule`, (t) => {
		const result = gateResult(pushed(t, { tasks }));
		assert.equal(result.allow, false, `expected the gate to refuse, got ${observed(result)}`);
		assert.match(result.message, rule, `expected the ${rule} finding, got ${observed(result)}`);
		assert.equal(result.code, 1, `expected exit 1, got ${result.code}`);
	});

	test(`${id}: aria gate passes an Implemented spec that breaks the rule`, (t) => {
		const result = gateResult(pushed(t, { tasks, status: "Implemented" }));
		assert.equal(result.allow, true, `expected the gate to pass, got ${observed(result)}`);
	});
}
