// Spec 0030: the gaps of the push gate (R3) and of the tool guard (R4). Each
// test names the R#.# it proves. Every repository lives in a temporary
// directory; nothing is run from the commands under test.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide } from "../hooks/tool-guard.mjs";
import { appendRejection, resolveCommonDir } from "../lib/approval-registry.mjs";
import { gate, subagentReleaseProblem } from "../lib/push-gate.mjs";
import { planContract, planDigest } from "../lib/run-state.mjs";
import { SPEC, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

// The gate reads the effective git config: never the developer's own.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const PUSH_GATE = fileURLToPath(new URL("../hooks/push-gate.mjs", import.meta.url));
const TOOL_GUARD = fileURLToPath(new URL("../hooks/tool-guard.mjs", import.meta.url));

const cleanup = [];
after(() => {
	for (const root of cleanup) rmSync(root, { recursive: true, force: true });
});

function repository() {
	const root = createWorkspace();
	cleanup.push(root);
	return root;
}

function temporary() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-guard-")));
	cleanup.push(dir);
	return dir;
}

// A workspace on branch `feature/x` with an `origin/HEAD`, built once: the
// gate only reads it.
let pushed;
function pushRepo() {
	if (pushed) return pushed;
	pushed = repository();
	git(pushed, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
	git(pushed, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
	git(pushed, ["checkout", "-q", "-b", "feature/x"]);
	return pushed;
}

const gated = (command) => {
	const root = pushRepo();
	return gate({ command, cwd: root, projectDir: root });
};

async function assertGate(commands, allow) {
	const wrong = [];
	for (const command of commands) {
		const result = await gated(command);
		const subagent = subagentReleaseProblem(command);
		if (result.allow !== allow) wrong.push(`${JSON.stringify(command)} -> gate ${result.allow ? "allowed" : `refused: ${result.message}`}`);
		if ((subagent === null) !== allow) wrong.push(`${JSON.stringify(command)} -> subagent ${subagent === null ? "allowed" : `refused: ${subagent}`}`);
	}
	assert.deepEqual(wrong, [], `expected every command to be ${allow ? "ALLOWED" : "REFUSED"}`);
}

// --- R3.1 ----------------------------------------------------------------------

test("R3.1: the spec's examples of a shell under an unknown program are refused", async () => {
	await assertGate(
		[
			"poetry run bash -c 'git push --tags'",
			"gtimeout 60 bash -c 'gh release create v0.3.0'",
			"gtimeout 60 bash <<< 'git push --tags'",
			"poetry run --with git bash -c 'gh release create v1'",
		],
		false,
	);
});

test("R3.1: each of the six shells is read, with or without a path", async () => {
	await assertGate(
		["sh", "bash", "zsh", "dash", "ksh", "fish"].flatMap((shell) => [
			`gtimeout 60 ${shell} -c 'git push --tags'`,
			`gtimeout 60 /usr/local/bin/${shell} -c 'git push --tags'`,
		]),
		false,
	);
});

test("R3.1: a git or gh word before the shell does not hide it", async () => {
	await assertGate(
		[
			"poetry run --with git bash -c 'git push --tags'",
			"poetry run --with gh zsh -c 'gh release create v1'",
			"uvx --from git sh -c 'git push --tags'",
			"devbox run -- /bin/bash -lc 'git push --tags'",
		],
		false,
	);
});

test("R3.1: what a git or gh word did before the shell still holds", async () => {
	await assertGate(["poetry run git push --tags", "poetry run git push --tags -- bash -c 'npm test'"], false);
});

// --- R3.2 ----------------------------------------------------------------------

test("R3.2: a wrapped command with no gated operation is answered as today", async () => {
	await assertGate(
		[
			"poetry run bash -c 'npm test'",
			"poetry run --with git bash -c 'npm test'",
			"gtimeout 60 bash -c 'git status'",
			"gtimeout 60 bash -c 'gh release view v1'",
			"gtimeout 60 bash <<< 'npm test'",
			"poetry run bash scripts/test.sh",
			"which bash",
			"brew install zsh fish",
			"grep -r dash docs",
		],
		true,
	);
});

// --- R3.3 ----------------------------------------------------------------------

const TOO_DEEP = /deeply nested|too (deeply|deep|long|nested)/i;
const nestedFind = (count) => `find . ${"-exec find . ".repeat(count - 1)}-exec true \\;`;
const DEEP = {
	"40 nested find -exec": nestedFind(40),
	"30 nested eval": `${"eval ".repeat(30)}ls`,
	"40 nested xargs": `${"xargs ".repeat(40)}ls`,
	"20,000 commands in one call": "true; ".repeat(20000),
};

// In a process of its own with a time limit, so that a reading that never ends
// fails this test instead of hanging the file.
function hook(script, command, { agent, root = pushRepo() } = {}) {
	const started = performance.now();
	const result = spawnSync(process.execPath, [script], {
		input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: root, ...agent }),
		env: { ...process.env, CLAUDE_PROJECT_DIR: root },
		encoding: "utf8",
		timeout: 8000,
	});
	return { ...result, elapsed: performance.now() - started };
}

for (const [name, command] of Object.entries(DEEP)) {
	test(`R3.3: the push gate refuses ${name}, whatever words it holds`, () => {
		const result = hook(PUSH_GATE, command);
		assert.equal(result.status, 2, `expected exit 2, observed ${result.status} (${result.signal ?? "no signal"}) after ${Math.round(result.elapsed)} ms: ${result.stderr.slice(0, 300)}`);
		assert.match(result.stderr, TOO_DEEP, `observed: ${result.stderr.slice(0, 300)}`);
	});

	test(`R3.3: the tool guard refuses a subagent's ${name}`, () => {
		const result = hook(TOOL_GUARD, command, { agent: { agent_id: "a1", agent_type: "backend" } });
		assert.equal(result.status, 0, `expected a decision, observed ${result.status} (${result.signal ?? "no signal"}) after ${Math.round(result.elapsed)} ms: ${result.stderr.slice(0, 300)}`);
		assert.match(result.stdout, /"permissionDecision":\s*"deny"/, `expected a denial, observed ${JSON.stringify(result.stdout.slice(0, 300))}`);
		assert.match(result.stdout, TOO_DEEP, `observed: ${result.stdout.slice(0, 300)}`);
	});
}

test("R3.3: 40 nested find -exec are refused in under 2 seconds", () => {
	const result = hook(PUSH_GATE, nestedFind(40));
	assert.ok(
		result.status === 2 && result.elapsed < 2000,
		`expected exit 2 in under 2000 ms, observed exit ${result.status} (${result.signal ?? "no signal"}) after ${Math.round(result.elapsed)} ms`,
	);
});

test("R3.3: a few levels of nesting and a long call of ordinary size are still allowed", async () => {
	await assertGate([nestedFind(2), "eval eval eval ls", "xargs xargs ls", "true; ".repeat(200)], true);
});

// --- R4: the fixture -------------------------------------------------------------

let channel;
function channelRepo() {
	if (channel) return channel;
	const root = repository();
	for (const file of [
		"hooks/prompt-hook.mjs",
		"hooks/question-hook.mjs",
		"hooks/tool-guard.mjs",
		"lib/approval-registry.mjs",
		"lib/run-state.mjs",
		"site/page.mjs",
		"test/quick.test.mjs",
		"README.md",
	]) {
		writeFile(root, file, "// fixture\n");
	}
	appendRejection(resolveCommonDir(root), { source: "UserPromptSubmit", reason: "subagent" });
	channel = root;
	return root;
}

const reasonOf = (result) => result?.hookSpecificOutput?.permissionDecisionReason ?? "";
const denied = (result) => result?.hookSpecificOutput?.permissionDecision === "deny";

function assertDecisions(root, commands, deny, { cwd = root, actor = {} } = {}) {
	const wrong = [];
	for (const command of commands) {
		const result = decide({ ...actor, cwd, tool_name: "Bash", tool_input: { command } }, { root });
		if (denied(result) !== deny) wrong.push(`${command} -> ${denied(result) ? `denied: ${reasonOf(result)}` : "allowed"}`);
	}
	assert.deepEqual(wrong, [], `expected the tool guard to ${deny ? "DENY" : "ALLOW"} every command`);
}

// --- R4.1 ------------------------------------------------------------------------

test("R4.1: the spec's examples of a short glob of a channel file are denied", () => {
	assertDecisions(channelRepo(), ["node hooks/q*", "node hooks/[q]*", "node hooks/{q,x}*"], true);
});

test("R4.1: any glob that matches a channel file is denied, however short its fixed text", () => {
	const root = channelRepo();
	assertDecisions(
		root,
		[
			"node hooks/p*",
			"node hooks/q*.mjs",
			"node hooks/*k.mjs",
			"node hooks/?????????????????",
			"node hooks/[!a-o]*",
			"node hooks/Q*",
			"node ./hooks/q*",
			`node ${join(root, "hooks")}/q*`,
			"cat lib/a*",
			"cat lib/[a]*.mjs",
			"cat .git/aria/a*",
		],
		true,
	);
	assertDecisions(root, ["node q*", "node [p]*"], true, { cwd: join(root, "hooks") });
	assertDecisions(root, ["node hooks/q*"], true, { actor: { agent_id: "a1", agent_type: "backend" } });
});

test("R4.1: only `*` with an optional extension stays allowed, and a variable follows today's rule", () => {
	assertDecisions(channelRepo(), ["ls hooks/*", "ls hooks/*.mjs", "cat hooks/$FILE", "cat $FILE"], false);
});

// --- R4.3, R4.4 ------------------------------------------------------------------

test("R4.4: a glob that matches only files outside the channel is not denied", () => {
	assertDecisions(
		channelRepo(),
		["node --test test/q*.test.mjs", "ls hooks/t*", "ls hooks/t{o,x}*", "ls hooks/z*", "ls site/p*", "ls site/{p,q}*", "ls lib/r*"],
		false,
	);
});

test("R4.3: a glob in a directory that cannot be read is denied", () => {
	assert.notEqual(process.getuid?.(), 0, "this test needs a user that a 000 directory stops");
	const root = channelRepo();
	const locked = join(root, "locked");
	mkdirSync(locked, { recursive: true });
	chmodSync(locked, 0o000);
	try {
		assertDecisions(root, ["ls locked/q*", "cd locked && ls q*"], true);
	} finally {
		chmodSync(locked, 0o700);
	}
});

test("R4.3: a directory that does not exist is no reason to deny", () => {
	assertDecisions(channelRepo(), ["ls nowhere/q*", "ls README.md/q*", "cd nowhere && ls q*"], false);
});

// --- R4.5 ------------------------------------------------------------------------

test("R4.5: a literal cd or pushd says which directory the glob is read in", () => {
	const root = channelRepo();
	assertDecisions(
		root,
		[
			"cd hooks && node q*",
			"cd hooks; node [q]*",
			"pushd hooks && node q*",
			"cd site && cd ../hooks && node p*",
			`cd ${join(root, "hooks")} && node q*`,
		],
		true,
	);
	assertDecisions(root, ["cd site && ls p*", "cd hooks && ls t*", "cd test && node --test q*.test.mjs"], false);
});

// This repository has no `hooks/` directory: a denial here reads nothing.
let bare;
const bareRepo = () => (bare ??= repository());

test("R4.5: an expansion or `~` in the directory denies a glob that matches a channel name", () => {
	const root = bareRepo();
	assert.equal(existsSync(join(root, "hooks")), false);
	assertDecisions(
		root,
		[
			"node h*/q*",
			"node $CLAUDE_PLUGIN_ROOT/hooks/q*",
			"node ${ARIA_ROOT}/hooks/p*",
			"node ~/aria/hooks/q*",
			"cd $CLAUDE_PLUGIN_ROOT/hooks && node q*",
			"cd ~/aria/hooks && node q*",
			'pushd "$ARIA_ROOT" && node p*',
		],
		true,
	);
});

test("R4.5: an expansion in the directory with a glob that matches no channel name is allowed", () => {
	assertDecisions(
		bareRepo(),
		["node $ARIA_ROOT/site/z*", "ls ~/docs/z*", "cd $ARIA_ROOT && ls z*", "node --test $ARIA_ROOT/test/q*.test.mjs"],
		false,
	);
});

// --- R4.2 ------------------------------------------------------------------------

const RUN = "20261127T120000Z-abcdef";
const BACKEND = { agent_id: "a1", agent_type: "backend" };

// The state the guard reads as "T1 is running", with its approved plan.
function startTask(root) {
	const plan = planContract(root, SPEC);
	writeFile(root, `.aria/runs/${RUN}/approved-plan.json`, JSON.stringify(plan));
	writeFile(root, `.aria/runs/${RUN}/manifest.json`, JSON.stringify({ state: "running", spec: SPEC, approval: { digest: planDigest(plan) } }));
	writeFile(root, `.aria/runs/${RUN}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
}

let running;
function runningRepo() {
	if (running) return running;
	const root = repository();
	writeFile(root, "README.md", "# fixture\n");
	mkdirSync(join(root, "sub", ".git"), { recursive: true });
	symlinkSync(join(root, ".git"), join(root, "gitlink"));
	startTask(root);
	running = root;
	return root;
}

test("R4.2: a subagent's operand or option value into `.git` is denied while a task runs", () => {
	const root = runningRepo();
	assertDecisions(
		root,
		[
			"somewriter .git/config",
			"somewriter .git",
			"tar -xf a.tar -C .git",
			"rsync -a src/lib/ .git/hooks/",
			"somewriter --out .git/x",
			"somewriter --log-file=.git/x",
			"somewriter -o.git/x",
			"somewriter sub/.git/x",
			`somewriter ${join(root, ".git", "config")}`,
			"somewriter gitlink/config",
			"somewriter gitlink",
		],
		true,
		{ actor: BACKEND },
	);
});

test("R4.2: `sort -o`, `git diff --output` and the writing command of a chain are not exempt", () => {
	assertDecisions(
		runningRepo(),
		[
			"sort -o .git/x README.md",
			"git diff --output=.git/x",
			"ls .git && somewriter .git/x",
			"cat .git/HEAD; somewriter -o.git/x",
			"cat .git/HEAD | somewriter --log-file=.git/x",
		],
		true,
		{ actor: BACKEND },
	);
});

test("R4.2: a redirection into `.git` is denied for every program", () => {
	assertDecisions(runningRepo(), ["cat README.md > .git/x", "somewriter >> .git/config", "ls > gitlink/x"], true, { actor: BACKEND });
});

test("R4.2: a command that only reads is exempt", () => {
	assertDecisions(
		runningRepo(),
		[
			"cat .git/HEAD",
			"ls .git",
			"head -1 .git/HEAD",
			"wc -l .git/config",
			"grep -r main .git/config",
			"rg -n main .git/config",
			"find .git -name HEAD",
			"ls .git | wc -l",
			"ls gitlink",
			"git diff --stat",
		],
		false,
		{ actor: BACKEND },
	);
});

test("R4.2: operands outside `.git`, the main session and a worktree with no task are not denied", () => {
	const root = runningRepo();
	assertDecisions(
		root,
		[
			"somewriter src/lib/a.mjs",
			"somewriter .gitignore",
			"somewriter .github/workflows/x.yml",
			"somewriter --log-file=src/lib/x.log",
			"somewriter -osrc/lib/x",
		],
		false,
		{ actor: BACKEND },
	);
	assertDecisions(root, ["somewriter .git/x"], false);
	assertDecisions(channelRepo(), ["somewriter .git/x", "somewriter -o.git/x"], false, { actor: BACKEND });
});

test("R4.2: a git dir with no `.git` component is protected too", () => {
	const root = repository();
	const store = join(temporary(), "store");
	git(root, ["init", "-q", `--separate-git-dir=${store}`]);
	startTask(root);
	assertDecisions(root, [`somewriter ${store}/config`, `somewriter --log-file=${store}/x`, `somewriter ${store}`], true, { actor: BACKEND });
	assertDecisions(root, ["somewriter src/lib/a.mjs", `cat ${store}/config`], false, { actor: BACKEND });
});

test("R4.2: a worktree inside its bare common dir: its own paths are free, the common dir is not", () => {
	const store = join(temporary(), "project.repo");
	git(repository(), ["clone", "-q", "--bare", ".", store]);
	const root = join(store, "wt");
	git(store, ["worktree", "add", "-q", "-b", "work", root]);
	startTask(root);
	assertDecisions(root, ["somewriter src/lib/a.mjs", `somewriter ${root}/src/lib/a.mjs`, "somewriter --log-file=src/lib/x"], false, { actor: BACKEND });
	assertDecisions(
		root,
		["somewriter ../config", `somewriter ${store}/config`, "somewriter --log-file=../x", `somewriter ${store}/worktrees/wt/index`, "echo x > ../config"],
		true,
		{ actor: BACKEND },
	);
});

// --- R4.6: a lone `-` is an operand of `uniq` ------------------------------------

const AUDITOR = { agent_id: "a2", agent_type: "security" };

test("R4.6: `uniq - .git/x` and its spellings are denied to a subagent while a task runs", () => {
	assertDecisions(
		runningRepo(),
		["uniq - .git/x", "uniq -c - .git/x", "uniq -- - .git/x", "cat README.md | uniq - .git/x"],
		true,
		{ actor: BACKEND },
	);
});

test("R4.6: a second operand of `uniq` is a write to a read-only agent: a lone `-`, a word after an operand or after `--`", () => {
	// The read-only rules apply while a task runs.
	assertDecisions(
		runningRepo(),
		["uniq - out", "uniq -c - out", "uniq -- - out", "uniq a -c", "uniq -- -a -b", "sort a | uniq - out"],
		true,
		{ actor: AUDITOR },
	);
});

test("R4.6: the value of an option of `uniq` is not skipped", () => {
	assertDecisions(runningRepo(), ["uniq -f1 a out", "uniq -f 1 a"], true, { actor: AUDITOR });
});

test("R4.6: `uniq` with one operand stays allowed", () => {
	const allowed = ["uniq -c a", "uniq -", "uniq -c -", "uniq -- a", "sort a | uniq -c"];
	assertDecisions(runningRepo(), allowed, false, { actor: AUDITOR });
	assertDecisions(runningRepo(), [...allowed, "uniq -c .git/config", "cat .git/HEAD | uniq -c"], false, { actor: BACKEND });
});
