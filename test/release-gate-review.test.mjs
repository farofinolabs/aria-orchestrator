// Spec 0002, the findings of the final review: R2.13, R2.14, R3.10 and R4.3.
//
// The hooks run as processes with a JSON payload on stdin. The repository, its
// bare origin and the config files live in a temporary directory; `gh` is a
// stub on PATH that only knows `alias list`; no test reaches the network or
// reads the user's git or gh config. Nothing here writes to the fixture from a
// hook, so one template is copied per test.
//
// The printed forms of R2.14 are recognised as follows: the tag form is
// `git push origin <…>:refs/tags/`, the branch form `git push … origin HEAD`.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const repoFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PUSH_GATE = repoFile("hooks/push-gate.mjs");
const TOOL_GUARD = repoFile("hooks/tool-guard.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";

// --- Fixture ------------------------------------------------------------------

const temporaries = [];
function temporary(prefix) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	temporaries.push(dir);
	return dir;
}
after(() => {
	for (const dir of temporaries) rmSync(dir, { recursive: true, force: true });
});

const STUB_DIR = temporary("aria-gh-stub-");
writeFile(
	STUB_DIR,
	"gh",
	`#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "alias" && args[1] === "list") { process.stdout.write("co: pr checkout\\n"); process.exit(0); }
console.error("gh stub: unexpected command: gh " + args.join(" "));
process.exit(1);
`,
);
chmodSync(join(STUB_DIR, "gh"), 0o755);

let template;
function buildTemplate() {
	const base = temporary("aria-review-template-");
	const root = join(base, "root");
	const origin = join(base, "origin.git");
	const made = createWorkspace();
	cpSync(made, root, { recursive: true });
	rmSync(made, { recursive: true, force: true });
	mkdirSync(origin);
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
	return { root, origin };
}

function project() {
	template ??= buildTemplate();
	const base = temporary("aria-review-");
	const root = join(base, "root");
	const origin = join(base, "origin.git");
	cpSync(template.root, root, { recursive: true, preserveTimestamps: true });
	cpSync(template.origin, origin, { recursive: true });
	const config = join(root, ".git", "config");
	writeFileSync(config, readFileSync(config, "utf8").replaceAll(template.origin, origin));
	const home = join(base, "home");
	mkdirSync(home);
	const p = { base, root, origin, home, global: join(home, ".gitconfig") };
	writeFileSync(p.global, "");
	return p;
}

function environment(p) {
	const env = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (!/^(GIT_|GH_|GITHUB_|CLAUDE_|DO_NOT_TRACK$|NODE_TEST_CONTEXT$)/.test(key)) env[key] = value;
	}
	return {
		...env,
		PATH: `${STUB_DIR}:${process.env.PATH}`,
		HOME: p.home,
		XDG_CONFIG_HOME: join(p.home, ".config"),
		GH_CONFIG_DIR: join(p.home, ".config", "gh"),
		GIT_CONFIG_GLOBAL: p.global,
		GIT_CONFIG_NOSYSTEM: "1",
		CLAUDE_PROJECT_DIR: p.root,
		CLAUDE_CODE_ENTRYPOINT: "cli",
	};
}

// --- Hooks as processes -------------------------------------------------------

function hook(p, file, command, { agent, cwd = p.root } = {}) {
	const payload = {
		hook_event_name: "PreToolUse",
		tool_name: "Bash",
		tool_input: { command },
		cwd,
		...(agent ? { agent_id: "a1", agent_type: agent } : {}),
	};
	return new Promise((done, fail) => {
		const child = spawn(process.execPath, [file], { cwd: p.root, env: environment(p) });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.on("error", fail);
		child.on("close", (status) => done({ status, stdout, stderr }));
		child.stdin.on("error", () => {});
		child.stdin.end(JSON.stringify(payload));
	});
}

// At most eight at a time, in order.
async function parallel(items, run) {
	const results = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: 8 }, async () => {
			while (next < items.length) {
				const index = next++;
				results[index] = await run(items[index]);
			}
		}),
	);
	return results;
}

const describe = (result) =>
	`exit ${result.status}, stderr: ${result.stderr.trim() || "(empty)"}, stdout: ${result.stdout.trim() || "(empty)"}`;

// A refusal by rule: exit 2 and a reason. A crash or internal error is not one.
const gateRefused = (result) =>
	result.status === 2 && /^\[aria push-gate\] /.test(result.stderr) && !/internal error/.test(result.stderr);

// The tool guard denies by JSON on stdout, exit 0.
function guardReason(result) {
	if (result.status !== 0 || !result.stdout) return null;
	const output = JSON.parse(result.stdout).hookSpecificOutput;
	return output?.permissionDecision === "deny" ? output.permissionDecisionReason : null;
}

async function gateRefuses(p, commands, pattern, options) {
	const results = await parallel(commands, (command) => hook(p, PUSH_GATE, command, options));
	const wrong = results.flatMap((result, index) =>
		gateRefused(result) && (!pattern || pattern.test(result.stderr)) ? [] : [`${JSON.stringify(commands[index])} -> ${describe(result)}`],
	);
	assert.deepEqual(wrong, [], `expected the push gate to REFUSE every command${pattern ? `, saying ${pattern}` : ""}`);
}

async function guardDenies(p, commands, pattern, options) {
	const results = await parallel(commands, (command) => hook(p, TOOL_GUARD, command, options));
	const wrong = results.flatMap((result, index) => {
		const reason = guardReason(result);
		return reason && !/internal error/.test(reason) && (!pattern || pattern.test(reason))
			? []
			: [`${JSON.stringify(commands[index])} -> ${describe(result)}`];
	});
	assert.deepEqual(wrong, [], `expected the tool guard to DENY every command${pattern ? `, saying ${pattern}` : ""} (${options?.agent})`);
}

// Not refused by either hook: both exit 0 and say nothing. A hook that crashes
// exits non-zero, or (tool guard) denies with "internal error" for a
// subagent or a running task, so neither passes here.
async function notRefused(p, commands, options = {}) {
	const runs = commands.flatMap((command) => [
		{ name: "push-gate", file: PUSH_GATE, command },
		{ name: "tool-guard", file: TOOL_GUARD, command },
	]);
	const results = await parallel(runs, ({ file, command }) => hook(p, file, command, options));
	const wrong = results.flatMap((result, index) =>
		result.status === 0 && result.stdout === "" && !/\[aria|Error/.test(result.stderr)
			? []
			: [`${runs[index].name} ${JSON.stringify(runs[index].command)} -> ${describe(result)}`],
	);
	assert.deepEqual(wrong, [], `expected neither hook to refuse any command (${options.agent ?? "main session"})`);
}

// Writes the state the tool guard reads as "a task is running".
function startTask(p) {
	const run = "20261127T120000Z-abcdef";
	writeFile(p.root, `.aria/runs/${run}/manifest.json`, JSON.stringify({ state: "running", spec: "0001-fixture" }));
	writeFile(p.root, `.aria/runs/${run}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
}

// ============================================================================
// R2.13: commands that run commands
// ============================================================================

const RUNNER_PUSHES = [
	"git submodule foreach 'git push --tags'",
	"git submodule foreach git push --tags",
	"git submodule --quiet foreach --recursive 'git push --tags'",
	"git rebase -x 'git push --tags' main",
	"git rebase --exec='git push --tags' main",
	"git bisect run git push --tags",
	"git bisect run sh -c 'git push --tags'",
];
const RUNNER_RELEASES = [
	"git submodule foreach 'gh release create v0.3.0'",
	"git bisect run gh release create v0.3.0",
];
const APPENDED = ["echo push --tags | xargs git", "echo release create v0.3.0 | xargs gh"];
// The same rule for the other appending runners of the criterion.
const APPENDED_OTHER = ["echo push --tags | parallel git", "find . -name push -exec git {} +", "find . -name x -okdir gh {} ';'"];
const RUNNER_ALLOWED = [
	"git submodule foreach 'git fetch'",
	"git submodule update --init vendor/git docs",
	"git rebase --exec 'npm test' main",
	"git rebase -i main",
	"git ls-files | xargs git add",
	"git ls-files | xargs grep -l git",
	"find . -name git -type f",
	"find . -exec git add {} +",
];
// Words that only mention git or gh, and a wrapped read R3.8 does not refuse.
const RUNNER_MENTIONS = [
	"find . -name gh -exec grep -l git {} +",
	"ls | xargs -I {} grep gh {}",
	"git submodule foreach 'gh release view v0.3.0'",
];

test("R2.13 push gate refuses a push run by submodule foreach, rebase --exec or bisect run, as a wrapped one", async () => {
	await gateRefuses(project(), RUNNER_PUSHES, /wrap/i);
});

test("R2.13 push gate refuses a gh release or gh api write run by those commands, as a wrapped one", async () => {
	await gateRefuses(project(), [...RUNNER_RELEASES, "git rebase -x 'gh api -X POST repos/o/r/releases' main"], /wrap/i);
});

test("R2.13 push gate refuses git or gh under xargs when the text holds no subcommand", async () => {
	await gateRefuses(project(), APPENDED);
});

test("R2.13 push gate refuses git or gh under parallel or find when the text holds no subcommand", async () => {
	await gateRefuses(project(), APPENDED_OTHER);
});

test("R2.13 tool guard denies a subagent a push run by submodule foreach, rebase --exec or bisect run", async () => {
	await guardDenies(project(), RUNNER_PUSHES, /push/i, { agent: "backend" });
});

test("R2.13 tool guard denies a subagent a gh release run by those commands (R4.1)", async () => {
	await guardDenies(project(), RUNNER_RELEASES, /release/i, { agent: "backend" });
});

test("R2.13 tool guard denies a subagent git or gh under xargs, parallel or find without a subcommand", async () => {
	await guardDenies(project(), [...APPENDED, ...APPENDED_OTHER], undefined, { agent: "backend" });
});

test("R2.13 the allowed examples are refused by neither hook, for the main session and a subagent", async () => {
	const p = project();
	// Control: both hooks are live in this fixture.
	await gateRefuses(p, ["git push --tags"]);
	await guardDenies(p, ["git push"], undefined, { agent: "backend" });
	await guardDenies(p, ["echo x > .git/config"]);
	await notRefused(p, [...RUNNER_ALLOWED, ...RUNNER_MENTIONS]);
	await notRefused(p, [...RUNNER_ALLOWED, ...RUNNER_MENTIONS], { agent: "backend" });
});

// ============================================================================
// R2.14: the refusal prints the accepted form
// ============================================================================

const TAG_FORM = /git push origin (<[^>\n]+>|[0-9a-f]{40}):refs\/tags\//;
const BRANCH_FORM = /git push[^\n`]*\borigin HEAD(?![:\w])/;
// The branch form offered as the accepted one, not merely named in a reason.
const OFFERED_BRANCH = /accepted:[^\n]*\borigin HEAD|origin --delete <branch>/;

// Each case: `[command, options]`; every one must be refused with that form.
async function printsForm(p, form, cases) {
	const results = await parallel(cases, (entry) => {
		const [command, options] = Array.isArray(entry) ? entry : [entry];
		return hook(p, PUSH_GATE, command, options);
	});
	const wrong = results.flatMap((result, index) => {
		const right =
			form === "tag"
				? TAG_FORM.test(result.stderr) && !OFFERED_BRANCH.test(result.stderr)
				: BRANCH_FORM.test(result.stderr) && !TAG_FORM.test(result.stderr);
		return gateRefused(result) && right ? [] : [`${JSON.stringify(cases[index])} -> ${describe(result)}`];
	});
	assert.deepEqual(wrong, [], `expected a refusal printing the ${form} form (and not the other) for every command`);
}

test("R2.14 a refusal by form prints the branch form when no argument names a tag", async () => {
	await printsForm(project(), "branch", [
		"git push --mirror origin",
		"git push --all origin",
		"git push origin HEAD:tags/v0.2.21",
		"git push --force origin HEAD:v0.2.21",
		"git push origin v0.3.0-rc1",
		"git push origin v0.3",
		"HOME=/tmp/h git push",
		"git --attr-source HEAD push",
	]);
});

test("R2.14 a refusal by form prints the tag form for --tags, --tag, --follow-tags, refs/tags/ or a version source", async () => {
	await printsForm(project(), "tag", [
		"git push --tags",
		"git push --tag origin",
		"git push --follow-tags origin HEAD",
		"git push origin HEAD:refs/tags/v0.3.0",
		"git push origin v0.3.0",
		"git push origin tag v0.3.0",
		"git push origin v0.3.0:refs/heads/release",
		`git push --force origin ${SHA}:refs/tags/v0.3.0`,
	]);
});

test("R2.14 a refusal because of the directory prints the branch or the tag form", async () => {
	const p = project();
	await printsForm(p, "branch", [`git -C ${p.base} push origin HEAD`, 'git -C "$DIR" push origin HEAD', ["git push", { cwd: p.base }]]);
	await printsForm(p, "tag", [
		`git -C ${p.base} push --tags`,
		'git -C "$DIR" push origin v0.3.0',
		[`git push origin ${SHA}:refs/tags/v0.3.0`, { cwd: p.base }],
	]);
});

test("R2.14 a refusal because of wrapping prints the branch or the tag form", async () => {
	const p = project();
	await printsForm(p, "branch", ["sh -c 'git push'", "timeout 60 git push origin HEAD", "echo $(git push)"]);
	await printsForm(p, "tag", ["sh -c 'git push --tags'", "timeout 60 git push origin v0.3.0", "echo $(git push origin refs/tags/v0.3.0)"]);
});

test("R2.14 a refusal because of preceding commands prints the branch form, even when a commit message names --tags", async () => {
	await printsForm(project(), "branch", [
		'git commit -m "document --tags" && npm test && git push',
		"npm test && git push origin HEAD",
		"git log refs/tags/v0.2.0 && npm test && git push",
	]);
});

test("R2.14 a refusal because of preceding commands prints the tag form when the push names a tag", async () => {
	await printsForm(project(), "tag", [
		"git tag -f v0.3.0 HEAD && git push origin v0.3.0",
		"npm test && git push --follow-tags",
		`npm test && git push origin ${SHA}:refs/tags/v0.3.0`,
	]);
});

test("R2.14 a refusal because of the git config prints the branch or the tag form", async () => {
	for (const setting of ["[push]\n\tfollowTags = true\n", '[remote "origin"]\n\tmirror = true\n']) {
		const p = project();
		writeFileSync(p.global, setting);
		await printsForm(p, "branch", ["git push origin HEAD", "git push"]);
		await printsForm(p, "tag", ["git push origin v0.3.0", "git push --tags"]);
	}
});

test("R2.14 the tag prefix comes from the working tree's config", async () => {
	const p = project();
	const config = JSON.parse(readFileSync(join(p.root, "aria.config.json"), "utf8"));
	writeFile(p.root, "aria.config.json", JSON.stringify({ ...config, release: { tagPrefix: "rel-" } }));
	await printsForm(p, "tag", ["npm test && git push origin rel-0.3.0"]);
	await printsForm(p, "branch", ["npm test && git push origin v0.3.0"]);
});

test("R2.14 the prefix is v when the working tree's config cannot be read", async () => {
	const p = project();
	writeFile(p.root, "aria.config.json", "{ not json");
	await printsForm(p, "tag", ["npm test && git push origin v0.3.0"]);
	await printsForm(p, "branch", ["npm test && git push origin rel-0.3.0"]);
});

test("R2.14 a refusal by an aria gate check prints that check's own finding, not an accepted form", async () => {
	const p = project();
	writeFile(p.root, "aria.config.json", "{ not json");
	git(p.root, ["commit", "-q", "-a", "-m", "broken config"]);
	const result = await hook(p, PUSH_GATE, "git push origin HEAD");
	assert.ok(gateRefused(result), `expected a refusal, observed ${describe(result)}`);
	assert.match(result.stderr, /validate config failed/, `expected the check's finding, observed ${result.stderr}`);
	assert.match(result.stderr, /reproduce: aria validate config/, `expected the reproduce command, observed ${result.stderr}`);
	assert.doesNotMatch(result.stderr, TAG_FORM, `expected no tag form, observed ${result.stderr}`);
	assert.doesNotMatch(result.stderr, /accepted:/, `expected no accepted form, observed ${result.stderr}`);
});

// ============================================================================
// R3.10: gh's aliases and config in the same call
// ============================================================================

test("R3.10 a call that defines a gh alias and runs another gh command is refused, in either order", async () => {
	const commands = [
		"gh alias set pub 'release create' && gh pub v0.3.0",
		"gh alias import aliases.yml && gh pr view 1",
		"gh pr view 1; gh alias set pv 'pr view'",
		"gh pr view 1 && gh alias import aliases.yml",
	];
	const p = project();
	await gateRefuses(p, commands, /alias/i);
	await gateRefuses(p, commands, /alias/i, { agent: "backend" });
});

test("R3.10 a call that runs gh and moves its config by prefix, env or export is refused", async () => {
	const commands = [
		"GH_CONFIG_DIR=/tmp/x gh pr view 1",
		"XDG_CONFIG_HOME=/tmp/x gh pr view 1",
		"HOME=/tmp/x gh pr view 1",
		"env GH_CONFIG_DIR=/tmp/x gh pr view 1",
		"env XDG_CONFIG_HOME=/tmp/x gh pr view 1",
		"env HOME=/tmp/x gh co 12",
		"export GH_CONFIG_DIR=/tmp/x && gh pr view 1",
		"export XDG_CONFIG_HOME=/tmp/x; gh pr view 1",
		"export HOME=/tmp/x; gh pr view 1",
		"gh pr view 1 && export HOME=/tmp/x",
	];
	await gateRefuses(project(), commands, /GH_CONFIG_DIR|config/i);
});

test("R3.10 gh alias set alone stays allowed, as do gh and those variables apart", async () => {
	const p = project();
	await gateRefuses(p, ["gh alias set pub 'release create' && gh pub v0.3.0"]);
	const commands = [
		"gh alias set pub 'release create'",
		"gh alias set pv 'pr view'",
		"gh pr view 1",
		"gh pr view 1 && gh issue list",
		"HOME=/tmp/x ls",
		"export HOME=/tmp/x && ls",
	];
	await notRefused(p, commands);
	await notRefused(p, commands, { agent: "backend" });
});

// ============================================================================
// R4.3: one command for the pr agent, no second command for a reader
// ============================================================================

const NEWLINE_OR_AMPERSAND = [
	"cat README.md\ngit commit -am x",
	"cat README.md & git commit -am x",
	"git log --oneline\ngit commit -am x",
	"ls &git commit -am x",
	"git status | head -n 1\ngit commit -am x",
];

// Allowed to the pr agent and to a read-only auditor alike.
const READS = [
	"cat README.md | head -n 5",
	"git log --oneline | grep fix | wc -l",
	'grep -n "a & b" README.md',
	'echo "line one\nline two"',
	"cat README.md\n",
	"cat \\\nREADME.md",
];

test("R4.3 the pr agent's gh allowance does not cover a second command after a newline or &", async () => {
	const p = project();
	startTask(p);
	await guardDenies(
		p,
		[
			"gh pr view 1\ngit commit -am x",
			"gh issue view 1\ngit commit -am x",
			"gh pr create --title x\ngit commit -am x",
			'gh pr comment 1 --body "line one\nline two"\ngit commit -am x',
			"gh pr view 1 & git commit -am x",
		],
		/\bpr: /,
		{ agent: "pr" },
	);
});

test("R4.3 the pr agent's gh allowance does not cover a process substitution", async () => {
	const p = project();
	startTask(p);
	await guardDenies(
		p,
		[
			"gh pr view 1 <(git commit -am x)",
			"gh pr comment 1 --body-file <(cat notes.md)",
			"gh pr create --title x --body-file <(git log -1)",
			"gh pr diff 1 >(cat)",
		],
		/\bpr: /,
		{ agent: "pr" },
	);
});

test("R4.3 the pr agent's read rules refuse a second command after a newline or &", async () => {
	const p = project();
	startTask(p);
	await guardDenies(p, NEWLINE_OR_AMPERSAND, /\bpr: /, { agent: "pr" });
});

test("R4.3 a read-only auditor's read rules refuse a second command after a newline or &", async () => {
	const p = project();
	startTask(p);
	await guardDenies(p, NEWLINE_OR_AMPERSAND, /read-only auditor: /, { agent: "security" });
});

test("R4.3 a quoted body of several lines and one continued gh command stay allowed to the pr agent", async () => {
	const p = project();
	startTask(p);
	// Control: the pr rules are in force in this fixture.
	await guardDenies(p, ["git commit -am x"], /\bpr: /, { agent: "pr" });
	await notRefused(
		p,
		[
			'gh pr create --title x --body "line one\nline two"',
			"gh pr comment 1 --body 'first\n\nlast'",
			'gh pr edit 1 --body "a\nb\nc"',
			"gh pr view \\\n1",
			"gh issue view 1",
		],
		{ agent: "pr" },
	);
});

test("R4.3 pipes between read commands stay allowed to the pr agent and a read-only auditor", async () => {
	const p = project();
	startTask(p);
	for (const agent of ["pr", "security"]) {
		await guardDenies(p, ["git commit -am x"], undefined, { agent });
		await notRefused(p, READS, { agent });
	}
});
