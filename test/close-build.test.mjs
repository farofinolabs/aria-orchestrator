// Spec 0031, R2 (one production build for the closing checks). Observed through
// `aria run close`, `aria run plan` and `aria validate config`. The build and
// check scripts note where they ran in a log outside the repository. Each test
// names the R#.# it proves.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { approvedRun, aria, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, git, workspace, writeFile } from "./helpers/workspace.mjs";

const show = (value) => JSON.stringify(value);
const BIN = join(import.meta.dirname, "..", "bin", "aria.mjs");

// --- The fixture -------------------------------------------------------------

// One task that writes nothing, so reaching `run close` takes one accept.
const TASKS = `# Tasks - close build fixture

**Spec ID:** 0001
**Status:** Approved

- [ ] **T1** Check the project (\`backend\`) \u2192 R1.1

  Body of task T1.

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths: []
  verification:
    - node tools/check.mjs
  \`\`\`
`;

function configWith({ build, checks = {}, closeChecks = Object.keys(checks), extra = {} } = {}) {
	return {
		...CONFIG,
		...(Object.keys(checks).length > 0 ? { checks } : {}),
		run: {
			...CONFIG.run,
			...(build === undefined ? {} : { closeBuild: build }),
			...(closeChecks.length > 0 ? { closeChecks } : {}),
		},
		...extra,
	};
}

// The start of every script: `note` appends one line of JSON to the log.
const prelude = (log) => [
	'import { execFileSync } from "node:child_process";',
	'import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";',
	`const note = (name, data = {}) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name, cwd: process.cwd(), ...data }) + "\\n");`,
	"const read = (path) => (existsSync(path) ? readFileSync(path, \"utf8\") : null);",
];

function scratchDir(t) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-close-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

const BUILD = [
	'note("build");',
	'mkdirSync("dist", { recursive: true });',
	'writeFileSync("dist/out.txt", "built\\n");',
];
const READS_BUILD = (name) => [`note(${JSON.stringify(name)}, { out: read("dist/out.txt") });`, 'if (read("dist/out.txt") !== "built\\n") process.exit(1);'];

// A repository whose `tools/<name>.mjs` are `scripts`, with the run approved,
// its task accepted and nothing left to commit.
async function readyToClose(t, { config, scripts = () => ({}), files = {}, prepare } = {}) {
	const scratch = scratchDir(t);
	const log = join(scratch, "log.jsonl");
	const root = workspace(t, { config, tasks: TASKS });
	for (const [name, body] of Object.entries(scripts({ scratch, root }))) {
		writeFile(root, `tools/${name}.mjs`, [...prelude(log), ...body, ""].join("\n"));
	}
	for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
	writeFile(root, ".gitignore", ".aria/\nnode_modules/\ndist/\n");
	prepare?.(root);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "tools"]);
	const runId = await approvedRun(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, started.stdout + started.stderr);
	const accepted = run(root, [
		"accept",
		runId,
		"T1",
		handoff(root, "t1.json", {
			task: "T1",
			agent: "backend",
			status: "completed",
			changed_files: [],
			requirements: { "R1.1": "ok" },
			evidence: { "R1.1": "node tools/check.mjs" },
		}),
	]);
	assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
	const notes = () =>
		existsSync(log)
			? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line))
			: [];
	return { root, runId, notes, scratch };
}

const evidenceDir = (root, runId) => join(root, ".aria/runs", runId, "evidence");
const closeRecords = (root, runId) => readdirSync(evidenceDir(root, runId)).filter((name) => name.startsWith("close")).sort();

function record(root, runId, id) {
	const path = join(evidenceDir(root, runId), `${id}.json`);
	assert.ok(existsSync(path), `evidence ${id} is missing; there is: ${readdirSync(evidenceDir(root, runId)).join(", ")}`);
	return JSON.parse(readFileSync(path, "utf8"));
}

const headTree = (root) => git(root, ["rev-parse", "HEAD^{tree}"]);
const stateOf = (root, runId) => run(root, ["status", runId]).json().state;
const names = (notes) => notes.map((note) => note.name);

function assertClosed(result) {
	assert.equal(result.code, 0, `expected the run to close: ${result.stdout}${result.stderr}`);
	assert.equal(result.json().state, "ready_for_review");
}

// Refused, and the run did not move to `state` other than the one given.
function assertRefused(root, runId, result, state = "running") {
	assert.equal(result.code, 1, `expected close to refuse: ${result.stdout}${result.stderr}`);
	assert.equal(result.json().ok, false);
	assert.equal(stateOf(root, runId), state);
	return result.stdout;
}

// --- R2.1 ----------------------------------------------------------------------

test("R2.1, R2.3: the build runs once on the committed HEAD and every closing check runs after it, in the same snapshot", async (t) => {
	const config = configWith({
		build: "node tools/build.mjs",
		checks: { unit: ["node tools/one.mjs", "node tools/two.mjs"], e2e: ["node tools/three.mjs"] },
	});
	const { root, runId, notes } = await readyToClose(t, {
		config,
		scripts: () => ({
			build: [...BUILD, 'writeFileSync("dist/where.txt", process.cwd());', 'writeFileSync("dist/src.txt", read("src/lib/old.txt"));'],
			one: READS_BUILD("one"),
			two: [...READS_BUILD("two"), 'if (read("dist/where.txt") !== process.cwd() || read("dist/src.txt") !== "old\\n") process.exit(1);'],
			three: READS_BUILD("three"),
		}),
	});
	// Never the working tree: this edit is not committed.
	writeFile(root, "src/lib/old.txt", "not committed\n");

	assertClosed(run(root, ["close", runId]));
	const ran = notes();
	assert.deepEqual(names(ran), ["build", "one", "two", "three"], "the build runs once, before the checks");
	for (const note of ran) assert.equal(note.cwd, ran[0].cwd, `${note.name} ran in another snapshot than the build`);
	assert.notEqual(ran[0].cwd, root, "the build ran in the worktree");

	const build = record(root, runId, "closebuild-a1");
	assert.equal(build.kind, "build");
	assert.equal(build.command, "node tools/build.mjs");
	assert.equal(build.exit_code, 0);
	assert.equal(build.tree, headTree(root));
	for (const id of ["close-unit-a1-c1", "close-unit-a1-c2", "close-e2e-a1-c1"]) {
		const check = record(root, runId, id);
		assert.equal(check.tree, headTree(root), `${id}: the tree that was built`);
		assert.equal(check.build_check_id, "closebuild-a1", `${id}: the id of the build's record`);
	}
});

test("R2.1: each check starts from the state after the build, whatever the one before wrote, also through relative links", async (t) => {
	const config = configWith({
		build: "node tools/build.mjs",
		checks: { unit: ["node tools/dirty.mjs", "node tools/clean.mjs", "node tools/clean.mjs"] },
	});
	const look = [
		"const seen = {",
		'\tout: read("dist/out.txt"), throughLink: read("dist/current"), kept: read("dist/kept.txt"), extra: existsSync("dist/extra.txt"),',
		'\tmodule: read("node_modules/dep/value.txt"), bin: read("node_modules/.bin/value"), added: existsSync("node_modules/dep/added.txt"),',
		'\toutLink: readlinkSync("dist/current"), binLink: readlinkSync("node_modules/.bin/value"),',
		"};",
	];
	const { root, runId, notes } = await readyToClose(t, {
		config,
		scripts: () => ({
			build: [
				...BUILD,
				'writeFileSync("dist/kept.txt", "kept\\n");',
				'symlinkSync("out.txt", "dist/current");',
				'writeFileSync("node_modules/dep/value.txt", "after the build\\n");',
			],
			dirty: [
				// Through the links first, then everything else.
				'writeFileSync("dist/current", "written through the link\\n");',
				'writeFileSync("node_modules/.bin/value", "written through the link\\n");',
				'writeFileSync("dist/extra.txt", "extra\\n");',
				'writeFileSync("node_modules/dep/added.txt", "added\\n");',
				'unlinkSync("dist/kept.txt");',
				'note("dirty");',
			],
			clean: [...look, 'note("clean", { seen });', 'writeFileSync("dist/current", "again\\n");', 'writeFileSync("node_modules/.bin/value", "again\\n");'],
		}),
		prepare: (repo) => {
			writeFile(repo, "node_modules/dep/value.txt", "installed\n");
			writeFile(repo, "node_modules/.bin/.keep", "");
			symlinkSync("../dep/value.txt", join(repo, "node_modules/.bin/value"));
		},
	});

	assertClosed(run(root, ["close", runId]));
	const clean = notes().filter((note) => note.name === "clean");
	assert.equal(clean.length, 2, show(notes()));
	for (const note of clean) {
		assert.deepEqual(note.seen, {
			out: "built\n",
			throughLink: "built\n",
			kept: "kept\n",
			extra: false,
			module: "after the build\n",
			bin: "after the build\n",
			added: false,
			outLink: "out.txt",
			binLink: "../dep/value.txt",
		});
		assert.equal(note.cwd, notes()[0].cwd, "a restored snapshot keeps its path");
	}
	assert.equal(readFileSync(join(root, "node_modules/dep/value.txt"), "utf8"), "installed\n", "the worktree's node_modules changed");
});

test("R2.1: the build runs when run.closeChecks is empty", async (t) => {
	const { root, runId, notes } = await readyToClose(t, {
		config: configWith({ build: "node tools/build.mjs" }),
		scripts: () => ({ build: BUILD }),
	});
	assertClosed(run(root, ["close", runId]));
	assert.deepEqual(names(notes()), ["build"]);
	assert.equal(record(root, runId, "closebuild-a1").kind, "build");
});

test("R2.1, R2.3: a layer named build keeps its own record beside the build's", async (t) => {
	const { root, runId, notes } = await readyToClose(t, {
		config: configWith({ build: "node tools/build.mjs", checks: { build: ["node tools/one.mjs"] } }),
		scripts: () => ({ build: BUILD, one: READS_BUILD("one") }),
	});
	assertClosed(run(root, ["close", runId]));
	assert.deepEqual(names(notes()), ["build", "one"]);
	assert.equal(record(root, runId, "closebuild-a1").command, "node tools/build.mjs");
	const check = record(root, runId, "close-build-a1-c1");
	assert.equal(check.command, "node tools/one.mjs");
	assert.equal(check.build_check_id, "closebuild-a1");
});

// --- R2.2 ----------------------------------------------------------------------

for (const [label, fail] of [
	["fails", "process.exit(3);"],
	["is killed, as by a timeout", 'process.kill(process.pid, "SIGKILL");'],
]) {
	test(`R2.2, R2.3: a build that ${label} refuses the close, runs no check, is named, and keeps the record of each attempt`, async (t) => {
		const { root, runId, notes } = await readyToClose(t, {
			config: configWith({ build: "node tools/build.mjs", checks: { unit: ["node tools/one.mjs"] } }),
			scripts: () => ({ build: [...BUILD, fail], one: READS_BUILD("one") }),
		});
		for (const attempt of [1, 2]) {
			const output = assertRefused(root, runId, run(root, ["close", runId]));
			assert.match(output, /closeBuild|tools\/build\.mjs/, `attempt ${attempt} does not name the build: ${output}`);
		}
		assert.deepEqual(names(notes()), ["build", "build"], "a closing check ran after a failed build");
		assert.deepEqual(closeRecords(root, runId), ["closebuild-a1.json", "closebuild-a2.json"]);
		assert.notEqual(record(root, runId, "closebuild-a1").exit_code, 0);
		const text = aria(["run", "close", runId], { cwd: root });
		assert.equal(text.code, 1);
		assert.match(text.stdout, /closeBuild|tools\/build\.mjs/, `the plain output does not name the build: ${text.stdout}`);
	});
}

test("R2.2: a failed build refuses also with no closing check", async (t) => {
	const { root, runId } = await readyToClose(t, {
		config: configWith({ build: "node tools/build.mjs" }),
		scripts: () => ({ build: [...BUILD, "process.exit(1);"] }),
	});
	assert.match(assertRefused(root, runId, run(root, ["close", runId])), /closeBuild|tools\/build\.mjs/);
});

// --- R2.3 ----------------------------------------------------------------------

// Commits a new file on HEAD's branch and leaves the working tree and the index
// as they are, so that no comparison of the worktree sees anything.
const moveHead = (root, scratch) => [
	`const env = { ...process.env, GIT_INDEX_FILE: ${JSON.stringify(join(scratch, "index"))} };`,
	`const git = (...args) => execFileSync("git", ["--git-dir=${join(root, ".git")}", "-c", "user.name=F", "-c", "user.email=f@example.test", ...args], { env, encoding: "utf8", input: args.includes("--stdin") ? "moved\\n" : undefined }).trim();`,
	'git("read-tree", "HEAD");',
	'const blob = git("hash-object", "-w", "--stdin");',
	'git("update-index", "--add", "--cacheinfo", "100644," + blob + ",moved.txt");',
	'const commit = git("commit-tree", git("write-tree"), "-p", "HEAD", "-m", "moved");',
	'git("update-ref", "HEAD", commit);',
];

test("R2.3: HEAD moved during a check refuses the close and keeps the records", async (t) => {
	const { root, runId, notes } = await readyToClose(t, {
		config: configWith({ build: "node tools/build.mjs", checks: { unit: ["node tools/move.mjs"] } }),
		scripts: ({ root: repo, scratch }) => ({ build: BUILD, move: [...moveHead(repo, scratch), 'note("move");'] }),
	});
	const before = headTree(root);
	const result = run(root, ["close", runId]);
	assert.notEqual(headTree(root), before, "the fixture did not move HEAD");
	assertRefused(root, runId, result);
	assert.deepEqual(names(notes()), ["build", "move"]);
	assert.deepEqual(closeRecords(root, runId), ["close-unit-a1-c1.json", "closebuild-a1.json"]);
	assert.equal(record(root, runId, "close-unit-a1-c1").tree, before);
});

test("R2.3: a run cancelled during a check is not moved to ready for review, and keeps the records", async (t) => {
	const { root, runId, notes, scratch } = await readyToClose(t, {
		config: configWith({ build: "node tools/build.mjs", checks: { unit: ["node tools/cancel.mjs"] } }),
		scripts: ({ root: repo, scratch: dir }) => ({
			build: BUILD,
			cancel: [
				`const id = read(${JSON.stringify(join(dir, "run-id"))});`,
				`execFileSync(process.execPath, [${JSON.stringify(BIN)}, "run", "cancel", id, "--reason", "meanwhile"], { cwd: ${JSON.stringify(repo)}, stdio: "ignore" });`,
				'note("cancel");',
			],
		}),
	});
	writeFile(scratch, "run-id", runId);
	assertRefused(root, runId, run(root, ["close", runId]), "cancelled");
	assert.deepEqual(names(notes()), ["build", "cancel"]);
	assert.deepEqual(closeRecords(root, runId), ["close-unit-a1-c1.json", "closebuild-a1.json"]);
});

// --- R2.4 ----------------------------------------------------------------------

test("R2.4: without run.closeBuild each closing check has its own snapshot and no build record", async (t) => {
	const { root, runId, notes } = await readyToClose(t, {
		config: configWith({ checks: { unit: ["node tools/write.mjs", "node tools/look.mjs"] } }),
		scripts: () => ({
			write: ['mkdirSync("dist", { recursive: true });', 'writeFileSync("dist/out.txt", "x");', 'note("write");'],
			look: ['note("look", { out: read("dist/out.txt") });'],
		}),
	});
	assertClosed(run(root, ["close", runId]));
	const [wrote, looked] = notes();
	assert.notEqual(wrote.cwd, looked.cwd, "the two checks shared a snapshot");
	assert.equal(looked.out, null);
	assert.deepEqual(closeRecords(root, runId), ["close-unit-a1-c1.json", "close-unit-a1-c2.json"]);
	assert.equal(record(root, runId, "close-unit-a1-c1").build_check_id, undefined);
});

// --- R2.5 ----------------------------------------------------------------------

const CHANGES = {
	"edits": ['writeFileSync("src/lib/old.txt", "changed\\n");'],
	"deletes": ['unlinkSync("src/lib/old.txt");'],
	"changes the mode of": ['chmodSync("src/lib/old.txt", 0o755);'],
	// The file reads the same, but its directory is now a link.
	"swaps for a link the directory of": [
		'cpSync("src/lib", "copy", { recursive: true });',
		'rmSync("src/lib", { recursive: true });',
		'symlinkSync("../copy", "src/lib");',
	],
};

for (const who of ["build", "check"]) {
	for (const [verb, change] of Object.entries(CHANGES)) {
		test(`R2.5: a ${who} that ${verb} a tracked file refuses the close and names the file`, async (t) => {
			const config = configWith({ build: "node tools/build.mjs", checks: { unit: ["node tools/one.mjs"] } });
			const { root, runId, notes } = await readyToClose(t, {
				config,
				scripts: () => ({
					build: who === "build" ? [...BUILD, ...change] : BUILD,
					one: ['note("one");', ...(who === "check" ? change : [])],
				}),
			});
			const output = assertRefused(root, runId, run(root, ["close", runId]));
			assert.match(output, /src\/lib/, `the refusal does not name the file: ${output}`);
			assert.equal(notes()[0]?.name, "build", `the build did not run: ${output}`);
			assert.equal(readFileSync(join(root, "src/lib/old.txt"), "utf8"), "old\n", "the worktree was changed");
		});
	}
}

test("R2.5: a snapshot that differs from the tree as created (export-ignore, eol=crlf, a generated input) refuses nothing", async (t) => {
	const config = configWith({
		build: "node tools/build.mjs",
		checks: { unit: ["node tools/one.mjs"] },
		extra: { evidence: { generatedInputs: ["generated.txt"] } },
	});
	const { root, runId, notes } = await readyToClose(t, {
		config,
		scripts: () => ({
			build: BUILD,
			one: ['note("one", { ignored: existsSync("docs/left-out.txt"), crlf: read("docs/win.txt"), generated: read("generated.txt") });'],
		}),
		files: {
			".gitattributes": "docs/left-out.txt export-ignore\ndocs/win.txt text eol=crlf\n",
			"docs/left-out.txt": "left out\n",
			"docs/win.txt": "a\nb\n",
			"generated.txt": "committed\n",
		},
	});
	writeFile(root, "generated.txt", "regenerated, not committed\n");
	assertClosed(run(root, ["close", runId]));
	const seen = notes().find((note) => note.name === "one");
	// The fixture does differ from the tree, or this test proves nothing.
	assert.deepEqual(
		{ ignored: seen.ignored, crlf: seen.crlf, generated: seen.generated },
		{ ignored: false, crlf: "a\r\nb\r\n", generated: "regenerated, not committed\n" },
	);
	assert.equal(record(root, runId, "close-unit-a1-c1").build_check_id, "closebuild-a1");
});

// --- R2.7 ----------------------------------------------------------------------

function validateConfig(t, build) {
	const root = workspace(t, { config: configWith({ build }) });
	const result = aria(["validate", "config", "--json"], { cwd: root });
	return { code: result.code, body: result.json() };
}

test("R2.7: validate config accepts a closeBuild that a verification may run", (t) => {
	for (const build of ["npm run build", "node tools/build.mjs", "npx vite build --mode=production"]) {
		const { code, body } = validateConfig(t, build);
		assert.equal(code, 0, `${show(build)} was refused: ${show(body)}`);
	}
});

test("R2.7: validate config reports a closeBuild that a verification may not run", (t) => {
	for (const build of ["bash build.sh", "rm -rf dist", "npm run build && echo done", "node build.mjs > log", "npm run $TARGET", "", "   ", 7, ["npm run build"]]) {
		const { code, body } = validateConfig(t, build);
		assert.equal(code, 1, `${show(build)} was accepted: ${show(body)}`);
		const problems = show(body.problems);
		assert.match(problems, /run\.closeBuild/, `${show(build)}: the problem does not name run.closeBuild: ${problems}`);
		assert.doesNotMatch(problems, /unknown key/, `${show(build)}: run.closeBuild is not a known key: ${problems}`);
	}
});

// --- R2.8 ----------------------------------------------------------------------

test("R2.8: run plan shows run.closeBuild before the approval", (t) => {
	const root = workspace(t, { config: configWith({ build: "node tools/the-build.mjs" }), tasks: TASKS });
	const runId = create(root);
	const json = run(root, ["plan", runId]);
	assert.equal(json.code, 0, json.stdout + json.stderr);
	assert.match(json.stdout, /node tools\/the-build\.mjs/, `the JSON plan output does not show the build: ${json.stdout}`);
	const text = aria(["run", "plan", runId], { cwd: root });
	assert.match(text.stdout, /closeBuild[^\n]*node tools\/the-build\.mjs/, `the plain plan output does not show the build: ${text.stdout}`);
});
