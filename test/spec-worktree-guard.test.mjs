// Spec 0028 R1: while a run is unfinished in a worktree, the tool guard keeps
// the main session from switching its branch or writing another spec there.
// Every case goes through the hook (`decide`, or the script itself), on a
// temporary repository whose `specs.dir` is `docs/specs`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide } from "../hooks/tool-guard.mjs";
import { CONFIG, git, workspace, writeFile } from "./helpers/workspace.mjs";

const HOOK = fileURLToPath(new URL("../hooks/tool-guard.mjs", import.meta.url));
const RUN = "20261227T120000Z-abcdef";
const OTHER_RUN = "20261227T130000Z-123456";

const write = (file_path, actor = {}) => ({ ...actor, tool_name: "Write", tool_input: { file_path } });
const edit = (file_path) => ({ tool_name: "Edit", tool_input: { file_path } });
const multiEdit = (file_path) => ({ tool_name: "MultiEdit", tool_input: { file_path } });
const bash = (command, actor = {}) => ({ ...actor, tool_name: "Bash", tool_input: { command } });

function fixture(t, { specsDir = "docs/specs" } = {}) {
	const root = workspace(t, { config: { ...CONFIG, specs: { dir: specsDir } } });
	writeFile(root, `${specsDir}/0001-x/tasks.md`, "# Tasks\n");
	return root;
}

function setRun(root, { id = RUN, state = "running", spec = "0001-x" } = {}) {
	writeFile(root, `.aria/runs/${id}/manifest.json`, JSON.stringify({ state, spec }));
}

function decision(root, payload) {
	try {
		const output = decide({ cwd: root, ...payload }, { root })?.hookSpecificOutput;
		return { denied: output?.permissionDecision === "deny", reason: output?.permissionDecisionReason ?? "" };
	} catch (error) {
		return { denied: "threw", reason: error.message };
	}
}

const describe = (payload) => `${payload.tool_name} ${payload.tool_input.command ?? payload.tool_input.file_path}`;

// Every case is evaluated, so a failure lists all the wrong decisions.
function expectAllowed(root, payloads) {
	const wrong = [];
	for (const payload of payloads) {
		const { denied, reason } = decision(root, payload);
		if (denied !== false) wrong.push(`${JSON.stringify(describe(payload))}: expected allowed, got ${denied === true ? "denied" : denied}: ${reason}`);
	}
	assert.deepEqual(wrong, [], wrong.join("\n"));
}

function expectDenied(root, payloads, reasonParts = []) {
	const wrong = [];
	for (const payload of payloads) {
		const { denied, reason } = decision(root, payload);
		const label = JSON.stringify(describe(payload));
		if (denied !== true) {
			wrong.push(`${label}: expected denied, got ${denied === false ? "allowed" : `${denied}: ${reason}`}`);
			continue;
		}
		for (const part of reasonParts) {
			if (!reason.includes(part)) wrong.push(`${label}: expected the reason to contain "${part}", got "${reason}"`);
		}
	}
	assert.deepEqual(wrong, [], wrong.join("\n"));
}

const NAMED = [RUN, "aria spec worktree"];

const HEAD_CHANGES = [
	"git switch -c spec-0002-y",
	"git switch main",
	"git switch -",
	"git checkout main",
	"git checkout -",
	"git checkout -f main",
	"git checkout -b x",
	"git checkout -b x --",
	"git checkout main --",
	"git checkout --",
	"git checkout lib/a.mjs",
	// N5: a redirection is not a path after `--`.
	"git checkout main -- 2>/dev/null",
	"git checkout main -- > out.txt",
];

const DISGUISED_HEAD_CHANGES = [
	"git --no-pager checkout main",
	"git --git-dir=.git switch main",
	"git --git-dir .git switch main",
	"git --work-tree . switch main",
	"git -C . switch main",
	"git -c advice.detachedHead=false checkout main",
	"/usr/bin/git switch main",
	"A=1 git switch main",
	"env git switch main",
	"env A=1 git switch main",
	"command git switch main",
	"(git switch main)",
	"bash -c 'git switch main'",
	"if true; then git switch main; fi",
	"git status\ngit switch main",
	"ls && git checkout main",
];

const NOT_A_HEAD_CHANGE = [
	"git checkout -- lib/a.mjs",
	"git checkout main -- lib/a.mjs",
	"git checkout HEAD~1 -- src/lib/old.txt tools/check.mjs",
	'git commit -m "docs; git switch main"',
	"git commit -m 'git checkout main'",
	'echo "git switch main"',
	"git commit -F - <<'EOF'\ngit switch main\nEOF",
	"git status",
	"git log --grep switch",
	"git -c alias.a=switch status",
	"git branch -a",
];

test("R1.1: every git command that changes HEAD is denied while a run is unfinished, naming the run and `aria spec worktree`", (t) => {
	for (const state of ["running", "awaiting_approval"]) {
		const root = fixture(t);
		setRun(root, { state });
		expectDenied(root, HEAD_CHANGES.map((command) => bash(command)), NAMED);
	}
});

test("R1.1: a global option, a path-qualified git, an assignment, a wrapper or a later line does not hide it", (t) => {
	const root = fixture(t);
	setRun(root);
	expectDenied(root, DISGUISED_HEAD_CHANGES.map((command) => bash(command)), NAMED);
});

test("R1.1: a checkout of paths after `--` and a quoted mention are not denied", (t) => {
	const root = fixture(t);
	setRun(root);
	expectAllowed(root, NOT_A_HEAD_CHANGE.map((command) => bash(command)));
});

test("R1.1: it also applies while a task of the run is running", (t) => {
	const root = fixture(t);
	setRun(root);
	writeFile(root, `.aria/runs/${RUN}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
	expectDenied(root, [bash("git switch main"), bash("git checkout main"), write("docs/specs/0002-y/requirements.md")], NAMED);
});

test("R1.1: a finished run beside an unfinished one does not lift the rule, in either order", (t) => {
	for (const [finished, unfinished] of [[OTHER_RUN, RUN], [RUN, OTHER_RUN]]) {
		const root = fixture(t);
		setRun(root, { id: finished, state: "cancelled", spec: "0009-done" });
		setRun(root, { id: unfinished, state: "awaiting_approval" });
		expectDenied(
			root,
			[bash("git switch main"), write("docs/specs/0009-done/a.md")],
			[unfinished, "aria spec worktree"],
		);
	}
});

test("R1.1: the hook script itself denies a switch during an unfinished run", (t) => {
	const root = fixture(t);
	setRun(root, { state: "awaiting_approval" });
	const result = spawnSync(process.execPath, [HOOK], {
		cwd: root,
		encoding: "utf8",
		env: { ...process.env, CLAUDE_PROJECT_DIR: root },
		input: JSON.stringify({ hook_event_name: "PreToolUse", cwd: root, ...bash("git switch main") }),
	});
	assert.equal(result.status, 0, `hook exit ${result.status}: ${result.stderr}`);
	assert.match(result.stdout, /"permissionDecision":"deny"/, `expected a denial, got ${JSON.stringify(result.stdout)}`);
});

const FOREIGN_WRITES = [
	write("docs/specs/0002-y/requirements.md"),
	edit("docs/specs/0002-y/requirements.md"),
	multiEdit("docs/specs/0002-y/requirements.md"),
	write("docs/specs/0002-y/deep/a.md"),
	write("docs/specs/0001-x-other/a.md"),
	write("docs/specs/0001-x/../0002-y/a.md"),
	bash("echo x > docs/specs/0002-y/r.md"),
	bash("echo x >> docs/specs/0002-y/r.md"),
	bash("echo x 2> docs/specs/0002-y/r.md"),
	bash("echo x &> docs/specs/0002-y/r.md"),
	bash('cat > "docs/specs/0002-y/requirements.md"'),
	bash("cat > 'docs/specs/0002-y/requirements.md'"),
	// N5: `>|` redirects too, and a subshell does not hide `mkdir`.
	bash("cat >| docs/specs/0002-y/r.md"),
	bash("(mkdir -p docs/specs/0002-y)"),
	bash("mkdir -p docs/specs/0002-y"),
	bash("mkdir docs/specs/0002-y"),
	bash('mkdir -p "docs/specs/0002-y"'),
	bash("ls\nmkdir -p docs/specs/0002-y/notes"),
];

test("R1.2: a write under another spec's directory is denied, naming the run and `aria spec worktree`", (t) => {
	const root = fixture(t);
	setRun(root);
	expectDenied(root, [...FOREIGN_WRITES, write(join(root, "docs/specs/0002-y/a.md"))], NAMED);
});

test("R1.2: the configured specs.dir is the one guarded, not a fixed path", (t) => {
	const root = fixture(t, { specsDir: "planning" });
	setRun(root);
	expectDenied(root, [write("planning/0002-y/a.md")], NAMED);
	expectAllowed(root, [write("docs/specs/0002-y/a.md"), write("planning/0001-x/a.md"), write("planning-old/0002-y/a.md")]);
});

test("R1.2: a run whose manifest names no spec makes every spec directory foreign", (t) => {
	const root = fixture(t);
	writeFile(root, `.aria/runs/${RUN}/manifest.json`, JSON.stringify({ state: "running" }));
	expectDenied(root, [write("docs/specs/0001-x/a.md"), write("docs/specs/0002-y/a.md")], NAMED);
});

test("R1.2: with two unfinished runs, both specs are allowed and a third is denied", (t) => {
	const root = fixture(t);
	setRun(root);
	setRun(root, { id: OTHER_RUN, state: "blocked", spec: "0003-z" });
	expectAllowed(root, [write("docs/specs/0001-x/a.md"), write("docs/specs/0003-z/a.md")]);
	expectDenied(root, [write("docs/specs/0002-y/a.md")], ["aria spec worktree"]);
});

test("R1.2: a file directly under specs.dir, removals, a mv source, reads and other paths are as before", (t) => {
	const root = fixture(t);
	setRun(root, { state: "awaiting_approval" });
	expectAllowed(root, [
		write("docs/specs/README.md"),
		bash("echo x > docs/specs/README.md"),
		bash("rm -rf docs/specs/0002-y"),
		bash("rmdir docs/specs/0002-y"),
		bash("mv docs/specs/0002-y docs/specs/0001-x/old"),
		bash("cat docs/specs/0002-y/requirements.md"),
		bash("ls docs/specs/0002-y 2>/dev/null"),
		write("docs/specs-old/0002-y/a.md"),
		write("README.md"),
	]);
});

test("R1.3: writes under the unfinished run's own spec are allowed", (t) => {
	const root = fixture(t);
	setRun(root);
	expectAllowed(root, [
		write("docs/specs/0001-x/tasks.md"),
		edit("docs/specs/0001-x/tasks.md"),
		multiEdit("docs/specs/0001-x/design.md"),
		bash("echo x > docs/specs/0001-x/notes.md"),
		bash('echo x >> "docs/specs/0001-x/notes.md"'),
		bash("mkdir -p docs/specs/0001-x/notes"),
	]);
});

const WORKTREE_ADD = "git worktree add ../repo-0002 -b spec-0002-y origin/main";

test("R1.4: `git worktree add` is allowed while every manifest is readable", (t) => {
	for (const state of ["running", "awaiting_approval", "blocked"]) {
		const root = fixture(t);
		setRun(root, { state });
		expectAllowed(root, [bash(WORKTREE_ADD), bash("git worktree list")]);
	}
});

test("R1.4: with an unreadable manifest `git worktree add` stays denied", (t) => {
	const root = fixture(t);
	setRun(root);
	writeFile(root, `.aria/runs/${OTHER_RUN}/manifest.json`, "{");
	expectDenied(root, [bash(WORKTREE_ADD), bash("git worktree add ../repo-0002 -b spec-0002-y")]);
});

test("R1.5: with no run, or only finished runs, the commands are decided as before", (t) => {
	for (const state of [null, "cancelled", "failed", "ready_for_review"]) {
		const root = fixture(t);
		if (state) setRun(root, { state });
		expectAllowed(root, [
			bash("git switch -c spec-0002-y"),
			bash("git switch main"),
			bash("git checkout main"),
			write("docs/specs/0002-y/requirements.md"),
			bash("mkdir -p docs/specs/0002-y"),
			bash("cat >| docs/specs/0002-y/r.md"),
		]);
	}
});

test("R1.6: a missing or unparseable manifest closes, and the reason says which directory to repair or remove", (t) => {
	const manifests = {
		missing: (root) => writeFile(root, `.aria/runs/${RUN}/events.jsonl`, ""),
		"not JSON": (root) => writeFile(root, `.aria/runs/${RUN}/manifest.json`, "{"),
		empty: (root) => writeFile(root, `.aria/runs/${RUN}/manifest.json`, ""),
	};
	for (const create of Object.values(manifests)) {
		const root = fixture(t);
		create(root);
		expectDenied(
			root,
			[
				bash("git switch main"),
				bash("git checkout main"),
				write("docs/specs/0001-x/a.md"),
				write("docs/specs/0002-y/a.md"),
				bash("mkdir -p docs/specs/0002-y"),
			],
			[RUN, "aria spec worktree", `.aria/runs/${RUN}`],
		);
	}
});

test("R1.1: a state outside the finished ones counts as unfinished", (t) => {
	const root = fixture(t);
	setRun(root, { state: "paused_by_something_new" });
	expectDenied(root, [bash("git switch main"), write("docs/specs/0002-y/a.md")], NAMED);
});

test("R1.7: a run unfinished only in another worktree does not restrict this one", (t) => {
	const root = fixture(t);
	const container = realpathSync(mkdtempSync(join(tmpdir(), "aria-guard-wt-")));
	t.after(() => rmSync(container, { recursive: true, force: true }));
	const linked = join(container, "linked");
	git(root, ["worktree", "add", "-q", linked, "-b", "other"]);
	writeFile(linked, "docs/specs/0001-x/tasks.md", "# Tasks\n");
	const cases = [bash("git switch main"), write("docs/specs/0002-y/a.md"), bash("mkdir -p docs/specs/0002-y")];

	setRun(linked);
	expectAllowed(root, cases);
	expectDenied(linked, cases, NAMED);

	rmSync(join(linked, ".aria"), { recursive: true, force: true });
	setRun(root);
	expectAllowed(linked, cases);
	expectDenied(root, cases, NAMED);
});

test("R1.8: the spec's directory and specs.dir are compared case-folded", (t) => {
	const root = fixture(t);
	setRun(root);
	expectAllowed(root, [write("Docs/Specs/0001-x/a.md"), write("docs/specs/0001-X/a.md"), bash("echo x > DOCS/SPECS/0001-x/a.md")]);
	expectDenied(
		root,
		[
			write("docs/specs/0002-y/a.md"),
			write("Docs/Specs/0002-y/a.md"),
			bash("echo x > DOCS/specs/0002-y/a.md"),
			bash("mkdir -p Docs/Specs/0002-y"),
		],
		NAMED,
	);
});

const WORKTREE_FORMS = [
	"aria spec worktree 0002-y",
	"node bin/aria.mjs spec worktree 0002-y",
	"env aria spec worktree 0002-y",
	"aria --root . spec worktree 0002-y",
	"aria spec worktree 0002-y --json",
	"ls && aria spec worktree 0002-y",
	"bash -c 'aria spec worktree 0002-y'",
];

const SUBAGENTS = [
	{ agent_id: "a1", agent_type: "backend" },
	{ agent_id: "a2", agent_type: "aria-orchestrator:controller" },
	{ agent_id: "a3", agent_type: "controller" },
];

const RUN_STATES = {
	"no run": () => {},
	"a finished run": (root) => setRun(root, { state: "ready_for_review" }),
	"an unfinished run": (root) => setRun(root, { state: "awaiting_approval" }),
	"a running task": (root) => {
		setRun(root);
		writeFile(root, `.aria/runs/${RUN}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
	},
};

for (const [name, arrange] of Object.entries(RUN_STATES)) {
	test(`R1.9: a subagent cannot run \`aria spec worktree\`, with ${name}`, (t) => {
		const root = fixture(t);
		arrange(root);
		expectDenied(
			root,
			SUBAGENTS.flatMap((actor) => WORKTREE_FORMS.map((command) => bash(command, actor))),
		);
		expectAllowed(
			root,
			SUBAGENTS.flatMap((actor) => [bash("aria spec next", actor), bash("node bin/aria.mjs spec next", actor)]),
		);
	});
}

test("R1.9: the main session may run `aria spec worktree` during an unfinished run", (t) => {
	const root = fixture(t);
	setRun(root);
	expectAllowed(root, [bash("aria spec worktree 0002-y"), bash("aria spec next")]);
});

const BROKEN_CONFIGS = {
	"not JSON": (root) => writeFile(root, "aria.config.json", "{"),
	"a config the validator refuses": (root) => writeFile(root, "aria.config.json", '{ "version": 99 }\n'),
	missing: (root) => rmSync(join(root, "aria.config.json")),
};

for (const [name, breakConfig] of Object.entries(BROKEN_CONFIGS)) {
	test(`R1.10: with aria.config.json ${name}, a HEAD change is still denied`, (t) => {
		const root = fixture(t);
		setRun(root, { state: "awaiting_approval" });
		breakConfig(root);
		expectDenied(root, [bash("git switch main"), bash("git checkout main"), bash("env git switch main")], NAMED);
	});

	test(`R1.10: with aria.config.json ${name}, other writes inside the checkout are denied, naming the file`, (t) => {
		const root = fixture(t);
		setRun(root, { state: "awaiting_approval" });
		breakConfig(root);
		expectDenied(
			root,
			[
				write("README.md"),
				edit("src/lib/old.txt"),
				multiEdit("src/lib/old.txt"),
				write("src/aria.config.json"),
				write(join(root, "notes.md")),
				// N1: R1.10 wins over R1.3, the run's own spec is denied too.
				write("docs/specs/0001-x/tasks.md"),
				bash("mkdir -p docs/specs/0001-x/notes"),
				bash("echo x > notes.txt"),
				bash('echo x >> "src/lib/old.txt"'),
				bash("mkdir newdir"),
			],
			["aria.config.json"],
		);
	});

	test(`R1.10: with aria.config.json ${name}, it can still be repaired and targets outside the checkout are as before`, (t) => {
		const root = fixture(t);
		setRun(root, { state: "awaiting_approval" });
		breakConfig(root);
		expectAllowed(root, [
			write("aria.config.json"),
			edit("aria.config.json"),
			write(join(root, "aria.config.json")),
			bash("echo '{}' > aria.config.json"),
			bash("ls 2>/dev/null"),
			bash("echo x > /dev/null"),
			write(join(tmpdir(), "aria-guard-outside.txt")),
			bash("git status"),
			bash("git checkout -- src/lib/old.txt"),
			bash(WORKTREE_ADD),
		]);
	});
}

test("R1.10: with every run finished, an invalid config restricts nothing", (t) => {
	const root = fixture(t);
	setRun(root, { state: "cancelled" });
	writeFile(root, "aria.config.json", "{");
	expectAllowed(root, [bash("git switch main"), write("README.md")]);
});
