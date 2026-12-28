// Spec 0002, the release tag gate: R1 to R4, and the runtime half of R5.3.
//
// Everything is observed from outside: the hooks run as processes with a JSON
// payload on stdin, `aria` runs as a process, and approvals are obtained by
// clicking (through the question hook) the question `aria release plan`
// prints. Every repository, bare origin and config file lives in a temporary
// directory; `gh` is a stub on PATH; no test reaches the network or reads the
// user's git or gh config.
//
// Names the spec leaves open, pinned here:
// - `aria release plan <version> --json` exits 0 and carries the question
//   object (`question`, `header`, `options`), as `approval_question` in
//   `run plan` does; any depth is accepted. A refusal exits 1.
// - the registry is `.git/aria/approval-events.jsonl` (design.md §1); a
//   release approval line holds, among its values, the version and the full
//   commit. No other key name of it is read.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const repoFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PUSH_GATE = repoFile("hooks/push-gate.mjs");
const QUESTION_HOOK = repoFile("hooks/question-hook.mjs");
const PROMPT_HOOK = repoFile("hooks/prompt-hook.mjs");
const TOOL_GUARD = repoFile("hooks/tool-guard.mjs");
const ARIA = repoFile("bin/aria.mjs");
const LOCALES = Object.fromEntries(
	["en", "pt-BR"].map((locale) => [locale, JSON.parse(readFileSync(repoFile(`locales/${locale}.json`), "utf8"))]),
);

const VERSION = "0.3.0";
const TAG = `v${VERSION}`;

// --- Temporary directories ----------------------------------------------------

const temporaries = [];
function temporary(prefix) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	temporaries.push(dir);
	return dir;
}
after(() => {
	for (const dir of temporaries) rmSync(dir, { recursive: true, force: true });
});

// --- The `gh` stub ------------------------------------------------------------

// What `gh alias list` prints when its output is not a terminal (gh 2.108).
const DEFAULT_ALIASES = "co: pr checkout\n";

// Fails unless it gets the environment of R3.9; knows `alias list` only.
const STUB_DIR = temporary("aria-gh-stub-");
writeFile(
	STUB_DIR,
	"gh",
	`#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const wanted = { GH_TELEMETRY: "false", DO_NOT_TRACK: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1" };
const wrong = Object.entries(wanted).filter(([key, value]) => process.env[key] !== value).map(([key]) => key);
appendFileSync(process.env.ARIA_GH_LOG, JSON.stringify({ args, wrong }) + "\\n");
if (wrong.length > 0) { console.error("gh stub: wrong environment: " + wrong.join(", ")); process.exit(1); }
if (args[0] === "alias" && args[1] === "list") { process.stdout.write(readFileSync(process.env.ARIA_GH_ALIASES, "utf8")); process.exit(0); }
console.error("gh stub: unexpected command: gh " + args.join(" "));
process.exit(1);
`,
);
chmodSync(join(STUB_DIR, "gh"), 0o755);

// --- Projects -----------------------------------------------------------------

const changelog = (version, body = "\n### Added\n\n- The release.\n") => `# Changelog

## Unreleased

## ${version} — 2026-01-03
${body}
## 0.2.0 — 2026-01-02

- Older entry.
`;

const packageJson = (version) => `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`;

// One template per shape, copied for each test: `root` on `main`, which is
// also `origin/main` of a bare origin, holding a prepared release 0.3.0.
let template;
function buildTemplate({ objectFormat = "sha1" } = {}) {
	const base = temporary("aria-release-template-");
	const root = join(base, "root");
	const origin = join(base, "origin.git");
	const made = createWorkspace();
	cpSync(made, root, { recursive: true });
	rmSync(made, { recursive: true, force: true });
	rmSync(join(root, ".git"), { recursive: true, force: true });
	git(root, ["init", "-q", "-b", "main", `--object-format=${objectFormat}`]);
	writeFile(root, "package.json", packageJson(VERSION));
	writeFile(root, "CHANGELOG.md", changelog(VERSION));
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "release 0.3.0"]);
	mkdirSync(origin);
	git(origin, ["init", "-q", "--bare", "-b", "main", `--object-format=${objectFormat}`]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
	return { root, origin };
}

function project(options) {
	const source = options ? buildTemplate(options) : (template ??= buildTemplate());
	const base = temporary("aria-release-");
	const root = join(base, "root");
	const origin = join(base, "origin.git");
	cpSync(source.root, root, { recursive: true, preserveTimestamps: true });
	cpSync(source.origin, origin, { recursive: true });
	const config = join(root, ".git", "config");
	writeFileSync(config, readFileSync(config, "utf8").replaceAll(source.origin, origin));
	const home = join(base, "home");
	mkdirSync(home);
	const p = {
		base,
		root,
		origin,
		home,
		global: join(home, ".gitconfig"),
		aliases: join(base, "gh-aliases.yml"),
		ghLog: join(base, "gh.log"),
		sha: git(root, ["rev-parse", "HEAD"]),
		clicks: 0,
	};
	writeFileSync(p.global, "");
	writeFileSync(p.aliases, DEFAULT_ALIASES);
	return p;
}

function environment(p, extra = {}) {
	const env = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (!/^(GIT_|GH_|GITHUB_|CLAUDE_|DO_NOT_TRACK$|NODE_TEST_CONTEXT$)/.test(key)) env[key] = value;
	}
	const full = {
		...env,
		PATH: `${STUB_DIR}:${process.env.PATH}`,
		HOME: p.home,
		XDG_CONFIG_HOME: join(p.home, ".config"),
		GH_CONFIG_DIR: join(p.home, ".config", "gh"),
		GIT_CONFIG_GLOBAL: p.global,
		GIT_CONFIG_NOSYSTEM: "1",
		CLAUDE_PROJECT_DIR: p.root,
		CLAUDE_CODE_ENTRYPOINT: "cli",
		ARIA_GH_LOG: p.ghLog,
		ARIA_GH_ALIASES: p.aliases,
		...extra,
	};
	for (const [key, value] of Object.entries(full)) if (value === undefined) delete full[key];
	return full;
}

// Writes the files, commits and pushes to the origin's default branch.
function commitAndPush(p, files, message = "change") {
	for (const [path, content] of Object.entries(files)) {
		if (content === null) git(p.root, ["rm", "-q", path]);
		else writeFile(p.root, path, content);
	}
	git(p.root, ["add", "-A"]);
	git(p.root, ["commit", "-q", "--allow-empty", "-m", message]);
	git(p.root, ["push", "-q", "origin", "HEAD:main"]);
	p.sha = git(p.root, ["rev-parse", "HEAD"]);
	return p.sha;
}

const configWith = (p, extra) => {
	const config = JSON.parse(git(p.root, ["show", "HEAD:aria.config.json"]));
	return `${JSON.stringify({ ...config, ...extra }, null, 2)}\n`;
};

const tagOnOrigin = (p, name, sha = p.sha) => git(p.origin, ["update-ref", `refs/tags/${name}`, sha]);

// --- Processes ----------------------------------------------------------------

function execute(file, args, { cwd, env, input }) {
	return new Promise((done, fail) => {
		const child = spawn(file, args, { cwd, env });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.on("error", fail);
		child.on("close", (status) => done({ status, stdout, stderr }));
		child.stdin.on("error", () => {});
		child.stdin.end(input ?? "");
	});
}

const hook = (p, file, payload, { env } = {}) =>
	execute(process.execPath, [file], { cwd: p.root, env: environment(p, env), input: JSON.stringify(payload) });

// Runs at most eight at a time, keeping the order of the results.
async function parallel(items, run) {
	const results = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: 8 }, async () => {
			while (next < items.length) {
				const index = next++;
				results[index] = await run(items[index], index);
			}
		}),
	);
	return results;
}

const toolPayload = (command, { cwd, tool = "Bash", agent } = {}) => ({
	hook_event_name: "PreToolUse",
	tool_name: tool,
	tool_input: command === undefined ? {} : { command },
	cwd,
	...(agent ? { agent_id: "a1", agent_type: agent } : {}),
});

const gate = (p, command, { cwd = p.root, tool, agent, env } = {}) =>
	hook(p, PUSH_GATE, toolPayload(command, { cwd, tool, agent }), { env });

const describe = (result) => `exit ${result.status}, stderr: ${result.stderr.trim() || "(empty)"}`;

const isRefusal = (result) =>
	result.status === 2 && /^\[aria push-gate\] /.test(result.stderr) && !/internal error/.test(result.stderr);

function allowed(result, label) {
	assert.equal(result.status, 0, `expected the gate to ALLOW ${JSON.stringify(label)}, observed ${describe(result)}`);
}

function refused(result, label, ...patterns) {
	assert.ok(isRefusal(result), `expected the gate to REFUSE ${JSON.stringify(label)} (exit 2), observed ${describe(result)}`);
	for (const pattern of patterns) {
		assert.match(result.stderr, pattern, `the refusal of ${JSON.stringify(label)} should name ${pattern}, observed: ${result.stderr}`);
	}
}

// Every command of a list, reporting all the wrong ones at once.
async function allRefused(p, commands, options = {}, pattern) {
	const results = await parallel(commands, (command) => gate(p, command, options));
	const wrong = results.flatMap((result, index) =>
		isRefusal(result) && (!pattern || pattern.test(result.stderr))
			? []
			: [`${JSON.stringify(commands[index])} -> ${describe(result)}`],
	);
	assert.deepEqual(wrong, [], `expected a refusal${pattern ? ` matching ${pattern}` : ""} of every command`);
}

async function allAllowed(p, commands, options = {}) {
	const results = await parallel(commands, (command) => gate(p, command, options));
	const wrong = results.flatMap((result, index) =>
		result.status === 0 ? [] : [`${JSON.stringify(commands[index])} -> ${describe(result)}`],
	);
	assert.deepEqual(wrong, [], "expected the gate to allow every command");
}

// --- The release approval -----------------------------------------------------

const registryFile = (root) => join(root, ".git", "aria", "approval-events.jsonl");

function registry(root) {
	const file = registryFile(root);
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

// Release approvals: lines, not rejections, holding the version and commit.
const approvalsOf = (root, sha, version) =>
	registry(root).filter(
		(line) => !("rejected" in line) && Object.values(line).includes(sha) && Object.values(line).includes(version),
	);
const approvalCount = (root) =>
	registry(root).filter((line) => !("rejected" in line) && !("run_id" in line)).length;
const rejections = (root) => registry(root).flatMap((line) => ("rejected" in line ? [line.rejected] : []));

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

// The question as design.md §1 builds it, from the locale file, for the cases
// `aria release plan` refuses to print.
function releaseQuestion(sha, version = VERSION, locale = "en") {
	const text = LOCALES[locale].release;
	const values = { version, prefix: sha.slice(0, 12) };
	return {
		question: fill(text.question, values),
		header: text.header,
		multiSelect: false,
		options: [
			{ label: fill(text.yes, values), description: text.yesDescription },
			{ label: fill(text.no, values), description: text.noDescription },
		],
	};
}

// Runs the question hook before and after the owner's answer.
async function click(p, question, { label = question.options[0].label, pre, post, postEnv, root = p.root } = {}) {
	const id = `toolu_${++p.clicks}`;
	const env = { CLAUDE_PROJECT_DIR: root };
	const common = {
		session_id: "session-1",
		transcript_path: "/tmp/t.jsonl",
		cwd: root,
		permission_mode: "default",
		tool_name: "AskUserQuestion",
		tool_use_id: id,
	};
	const input = { questions: [question] };
	const before = await hook(p, QUESTION_HOOK, { ...common, hook_event_name: "PreToolUse", tool_input: input, ...pre }, { env });
	const after_ = await hook(
		p,
		QUESTION_HOOK,
		{
			...common,
			hook_event_name: "PostToolUse",
			tool_input: input,
			tool_response: { questions: [question], answers: { [question.question]: label } },
			...post,
		},
		{ env: { ...env, ...postEnv } },
	);
	assert.equal(after_.status, 0, `the PostToolUse question hook must not fail: ${describe(after_)}`);
	return { before, after: after_ };
}

const plan = (p, version = VERSION, { root = p.root, env } = {}) =>
	execute(process.execPath, [ARIA, "release", "plan", version, "--json"], {
		cwd: root,
		env: environment(p, { CLAUDE_PROJECT_DIR: root, ...env }),
	});

const shown = (result) => `exit ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;

function findQuestion(value) {
	if (!value || typeof value !== "object") return null;
	if (typeof value.question === "string" && Array.isArray(value.options)) return value;
	for (const child of Object.values(value)) {
		const found = findQuestion(child);
		if (found) return found;
	}
	return null;
}

async function planned(p, version = VERSION, options) {
	const result = await plan(p, version, options);
	assert.equal(result.status, 0, `expected \`aria release plan ${version}\` to exit 0, observed ${shown(result)}`);
	const question = findQuestion(JSON.parse(result.stdout));
	assert.ok(question, `expected a question object in the output, observed ${result.stdout}`);
	return question;
}

// `plan`, then the owner's yes: the only way these tests approve.
async function approve(p, version = VERSION, { root = p.root, sha = p.sha } = {}) {
	const before = approvalsOf(root, sha, version).length;
	await click(p, await planned(p, version, { root }), { root });
	assert.equal(
		approvalsOf(root, sha, version).length,
		before + 1,
		`expected one new release approval of ${version} at ${sha}; registry: ${JSON.stringify(registry(root))}`,
	);
}

const tagPush = (sha, tag = TAG) => `git push origin ${sha}:refs/tags/${tag}`;

// `plan` refused: exit 1, every pattern named, no question printed.
async function planRefused(p, label, patterns, { version = VERSION, env } = {}) {
	const result = await plan(p, version, { env });
	const output = `${result.stdout}\n${result.stderr}`;
	assert.equal(result.status, 1, `${label}: expected a refusal (exit 1), observed ${shown(result)}`);
	for (const pattern of patterns) assert.match(output, pattern, `${label}: the refusal should name ${pattern}, observed ${shown(result)}`);
	assert.doesNotMatch(output, /Publish release/, `${label}: no question is printed on a refusal`);
}

// ============================================================================
// R1: approving a release by clicking
// ============================================================================

test("R1.1 plan prints the question for the commit the remote reports, with its first 12 digits", async () => {
	const p = project();
	const released = p.sha;
	const question = await planned(p);
	assert.deepEqual(question, releaseQuestion(released));
	assert.ok(question.question.includes(released.slice(0, 12)), question.question);

	// The local remote-tracking ref is behind the remote, the object is local.
	const next = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	git(p.root, ["update-ref", "refs/remotes/origin/main", released]);
	assert.deepEqual(await planned(p), releaseQuestion(next), "the commit comes from ls-remote, not refs/remotes/origin");
});

test("R1.1 plan refuses a remote commit that is not local and names git fetch origin", async () => {
	const p = project();
	const other = join(p.base, "other");
	git(p.base, ["clone", "-q", p.origin, other]);
	writeFile(other, "src/lib/new.txt", "elsewhere\n");
	git(other, ["add", "-A"]);
	git(other, ["commit", "-q", "-m", "elsewhere"]);
	git(other, ["push", "-q", "origin", "main"]);
	const remote = git(other, ["rev-parse", "HEAD"]);
	await planRefused(p, "stale clone", [/git fetch origin/]);
	git(p.root, ["fetch", "-q", "origin"]);
	assert.deepEqual(await planned(p), releaseQuestion(remote));
});

test("R1.2 plan refuses a version file that does not hold the version, and names it", async () => {
	const p = project();
	commitAndPush(p, { "package.json": packageJson("0.2.0") });
	await planRefused(p, "package.json 0.2.0", [/package\.json/]);
	commitAndPush(p, { "package.json": null });
	await planRefused(p, "package.json absent at the commit", [/package\.json/]);

	const two = project();
	commitAndPush(two, {
		"aria.config.json": configWith(two, { release: { versionFiles: ["package.json", "plugin.json"] } }),
		"plugin.json": packageJson("0.2.0"),
	});
	await planRefused(two, "the second of two version files", [/plugin\.json/]);
});

test("R1.2 plan refuses a CHANGELOG without the version section, or with an empty one", async () => {
	const p = project();
	for (const [label, text] of [
		["no section", changelog("0.2.9")],
		["empty section", changelog(VERSION, "")],
		["only a subheading", changelog(VERSION, "\n### Added\n")],
	]) {
		commitAndPush(p, { "CHANGELOG.md": text }, label);
		await planRefused(p, label, [/CHANGELOG\.md/]);
	}
});

test("R1.2 plan refuses a tag on the remote or at another local commit, and a failed lookup", async () => {
	const remote = project();
	tagOnOrigin(remote, TAG);
	await planRefused(remote, "tag on the remote", [new RegExp(TAG.replaceAll(".", "\\.")), /remote/i]);

	const local = project();
	const old = local.sha;
	commitAndPush(local, { "src/lib/new.txt": "new\n" });
	git(local.root, ["tag", TAG, old]);
	await planRefused(local, "local tag at another commit", [new RegExp(TAG.replaceAll(".", "\\.")), /local/i]);

	const unreachable = project();
	git(unreachable.root, ["remote", "set-url", "origin", join(unreachable.base, "missing.git")]);
	await planRefused(unreachable, "origin cannot be reached", [/ls-remote|remote/i]);
});

test("R1.2 plan names every failed condition at once", async () => {
	const p = project();
	commitAndPush(p, { "package.json": packageJson("0.2.0"), "CHANGELOG.md": changelog("0.2.9") });
	tagOnOrigin(p, TAG);
	await planRefused(p, "three failures", [/package\.json/, /CHANGELOG\.md/, /tag/i]);
});

test("R1.2 an empty Unreleased section and a local tag at the released commit are accepted", async () => {
	const p = project();
	assert.match(git(p.root, ["show", "HEAD:CHANGELOG.md"]), /## Unreleased\n\n## 0\.3\.0/, "fixture: Unreleased is empty");
	git(p.root, ["tag", TAG]);
	await planned(p);
	git(p.root, ["tag", "-d", TAG]);
	git(p.root, ["tag", "-a", "-m", "annotated", TAG]);
	await planned(p);
});

test("R1.3 the owner's yes records a release approval with the version and the full commit", async () => {
	const p = project();
	await click(p, await planned(p), { label: "No" });
	assert.equal(approvalCount(p.root), 0, "No records nothing");
	await approve(p);
});

test("R1.3 a branch or a tag named as the 12 digits never counts", async () => {
	const p = project();
	const released = p.sha;
	const next = commitAndPush(p, { "src/lib/new.txt": "new\n" });

	// No object starts with these digits; a branch and a tag of that name do exist.
	const phantom = "0123456789ab";
	git(p.root, ["branch", phantom, released]);
	await click(p, releaseQuestion(phantom));
	git(p.root, ["branch", "-D", phantom]);
	git(p.root, ["tag", phantom, released]);
	await click(p, releaseQuestion(phantom));
	assert.equal(approvalCount(p.root), 0, `digits naming no commit object record nothing: ${JSON.stringify(registry(p.root))}`);

	// The digits of a tree are not a commit.
	await click(p, releaseQuestion(git(p.root, ["rev-parse", "HEAD^{tree}"])));
	assert.equal(approvalCount(p.root), 0, "a tree is not a commit object");

	// A branch and a tag named as the real commit's digits point elsewhere.
	git(p.root, ["branch", released.slice(0, 12), next]);
	git(p.root, ["tag", "-f", released.slice(0, 12), next]);
	await click(p, releaseQuestion(released));
	assert.equal(approvalsOf(p.root, released, VERSION).length, 1, `expected the object ${released}: ${JSON.stringify(registry(p.root))}`);
	assert.equal(approvalsOf(p.root, next, VERSION).length, 0, "the ref's target is not approved");
});

test("R1.3 a question for a commit outside the default branch or failing R1.2 records nothing", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	writeFile(p.root, "src/lib/new.txt", "new\n");
	git(p.root, ["add", "-A"]);
	git(p.root, ["commit", "-q", "-m", "not on main"]);
	await click(p, releaseQuestion(git(p.root, ["rev-parse", "HEAD"])));
	git(p.root, ["checkout", "-q", "main"]);
	assert.equal(approvalCount(p.root), 0, "a commit outside the default branch records nothing");

	const released = p.sha;
	const badVersion = commitAndPush(p, { "package.json": packageJson("0.2.0") });
	await click(p, releaseQuestion(badVersion));
	const badChangelog = commitAndPush(p, { "package.json": packageJson(VERSION), "CHANGELOG.md": changelog("0.2.9") });
	await click(p, releaseQuestion(badChangelog));
	const badConfig = commitAndPush(p, { "CHANGELOG.md": changelog(VERSION), "aria.config.json": "{ not json\n" });
	await click(p, releaseQuestion(badConfig));
	assert.equal(approvalCount(p.root), 0, `failing commits record nothing: ${JSON.stringify(registry(p.root))}`);

	// The positive control: the good commit, still on the branch, is recorded.
	await click(p, releaseQuestion(released));
	assert.equal(approvalsOf(p.root, released, VERSION).length, 1, `expected an approval of ${released}: ${JSON.stringify(registry(p.root))}`);
});

test("R1.4 prefilled answers, a subagent and a changed question are rejected as for a plan", async () => {
	const p = project();
	const planQuestion = () => {
		const values = { runId: "20261127T120000Z-abcdef", spec: "0001-fixture", prefix: "0123456789ab" };
		const text = LOCALES.en.approval;
		return {
			question: fill(text.question, values),
			header: text.header,
			multiSelect: false,
			options: [
				{ label: fill(text.yes, values), description: text.yesDescription },
				{ label: fill(text.no, values), description: text.noDescription },
			],
		};
	};
	const release = await planned(p);
	const changed = (question) => ({
		...question,
		options: [{ ...question.options[0], description: "something else" }, question.options[1]],
	});
	const reworded = (question) => ({ ...question, question: `${question.question} ` });
	const cases = [
		[
			"prefilled answers",
			(question) => ({
				question,
				options: { pre: { tool_input: { questions: [question], answers: { [question.question]: question.options[0].label } } } },
			}),
		],
		["subagent", (question) => ({ question, options: { pre: { agent_id: "a1" }, post: { agent_id: "a1", agent_type: "backend" } } })],
		["changed option", (question) => ({ question: changed(question), options: {} })],
		["changed text", (question) => ({ question: reworded(question), options: {} })],
		["not the CLI", (question) => ({ question, options: { postEnv: { CLAUDE_CODE_ENTRYPOINT: "sdk-ts" } } })],
		["unknown payload key", (question) => ({ question, options: { post: { surprise: 1 } } })],
		["another label", (question) => ({ question, options: { label: "Yes" } })],
	];
	const reasons = async (build, base) => {
		const { question, options } = build(base);
		const before = rejections(p.root).length;
		const { before: pre } = await click(p, question, options);
		return { reasons: rejections(p.root).slice(before), denied: /"deny"/.test(pre.stdout) };
	};
	for (const [name, build] of cases) {
		const expected = await reasons(build, planQuestion());
		assert.ok(expected.reasons.length > 0, `fixture: the plan flow rejects ${name}`);
		// The plan flow records approvals in no case here, so the release flow
		// is compared with it line for line.
		const observed = await reasons(build, release);
		assert.deepEqual(observed, expected, `${name}: the release question is rejected as the plan's is`);
		assert.equal(approvalsOf(p.root, p.sha, VERSION).length, 0, `${name}: no release approval`);
	}
	await click(p, release);
	assert.equal(approvalsOf(p.root, p.sha, VERSION).length, 1, "control: the untouched question records an approval");
});

for (const locale of ["en", "pt-BR"]) {
	test(`R1.5 the release question is asked and accepted with the texts of locales/${locale}.json`, async () => {
		const p = project();
		commitAndPush(p, { "aria.config.json": configWith(p, { locale }) });
		const question = await planned(p);
		assert.deepEqual(question, releaseQuestion(p.sha, VERSION, locale));
		await click(p, question);
		assert.equal(approvalsOf(p.root, p.sha, VERSION).length, 1, `${locale}: expected an approval`);
	});
}

test("R1.6 the release settings are those of the released commit, not of the working tree", async () => {
	const p = project();
	const released = commitAndPush(p, {
		"aria.config.json": configWith(p, {
			release: { tagPrefix: "rel-", versionFiles: ["plugin.json"], changelog: "docs/HISTORY.md" },
		}),
		"plugin.json": packageJson(VERSION),
		"docs/HISTORY.md": changelog(VERSION),
		"package.json": packageJson("0.0.1"),
		"CHANGELOG.md": "# Nothing here\n",
	});
	// The working tree, on another branch, says otherwise.
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	writeFile(p.root, "aria.config.json", configWith(p, { release: { tagPrefix: "x-" } }));
	writeFile(p.root, "plugin.json", packageJson("9.9.9"));
	git(p.root, ["commit", "-q", "-a", "-m", "other settings"]);

	await approve(p, VERSION, { sha: released });
	refused(await gate(p, tagPush(released, `x-${VERSION}`)), "the working tree's prefix");
	allowed(await gate(p, tagPush(released, `rel-${VERSION}`)), "the commit's prefix");
});

test("R1.6 replace refs are not read", async () => {
	// The real commit fails; a replace ref makes it look right.
	const bad = project();
	const good = git(bad.root, ["rev-parse", "HEAD:package.json"]);
	commitAndPush(bad, { "package.json": packageJson("0.2.0") });
	git(bad.root, ["replace", git(bad.root, ["rev-parse", "HEAD:package.json"]), good]);
	assert.match(git(bad.root, ["show", "HEAD:package.json"]), /0\.3\.0/, "fixture: the replace ref is in effect");
	await planRefused(bad, "a replaced version file", [/package\.json/]);

	// The real commit passes; a replace ref swaps the commit for an unrelated,
	// empty one. HEAD is another commit, so the tracked tree stays clean.
	const p = project();
	await approve(p);
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	git(p.root, ["commit", "-q", "--allow-empty", "-m", "ahead"]);
	const unrelated = git(p.root, ["commit-tree", git(p.root, ["mktree"]), "-m", "unrelated"]);
	git(p.root, ["replace", p.sha, unrelated]);
	assert.throws(() => git(p.root, ["show", `${p.sha}:package.json`]), "fixture: the replace ref is in effect");
	await planned(p);
	allowed(await gate(p, tagPush(p.sha)), "a tag push of a commit that has a replace ref");
});

test("R1.6 a missing or invalid aria.config.json at the commit refuses", async () => {
	for (const [label, content] of [
		["missing", null],
		["invalid", "{ not json\n"],
	]) {
		const p = project();
		const valid = git(p.root, ["show", "HEAD:aria.config.json"]);
		commitAndPush(p, { "aria.config.json": content });
		writeFile(p.root, "aria.config.json", `${valid}\n`);
		await planRefused(p, `${label} at the commit`, [/aria\.config\.json/]);
	}
});

// The blob is deleted and `origin` marked as a promisor, so that git would
// fetch it back by itself unless told not to.
function loseChangelog(p) {
	const blob = git(p.root, ["rev-parse", `${p.sha}:CHANGELOG.md`]);
	git(p.origin, ["config", "uploadpack.allowFilter", "true"]);
	git(p.origin, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
	git(p.root, ["config", "remote.origin.promisor", "true"]);
	git(p.root, ["config", "remote.origin.partialclonefilter", "blob:none"]);
	rmSync(join(p.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
	return blob;
}

function stillMissing(p, blob) {
	const env = environment(p, { GIT_NO_LAZY_FETCH: "1" });
	assert.throws(
		() => execFileSync("git", ["cat-file", "-e", blob], { cwd: p.root, env, stdio: "ignore" }),
		`the object ${blob} was fetched`,
	);
	// Control: a plain git does fetch it, so the fixture could have.
	execFileSync("git", ["cat-file", "-p", blob], { cwd: p.root, env: environment(p), stdio: "ignore" });
}

test("R1.6 plan does not fetch a missing object: it refuses and names git fetch", async () => {
	const p = project();
	const blob = loseChangelog(p);
	await planRefused(p, "a missing blob", [/git fetch/]);
	stillMissing(p, blob);
});

test("R1.6 push-gate does not fetch a missing object: it refuses and names git fetch", async () => {
	const p = project();
	await approve(p);
	const blob = loseChangelog(p);
	refused(await gate(p, tagPush(p.sha)), "a tag push with a missing object", /git fetch/);
	stillMissing(p, blob);
});

// ============================================================================
// R2: a tag push is refused without the approval
// ============================================================================

test("R2.1 the exact form is allowed for an approved commit, and no other spelling", async () => {
	const p = project();
	git(p.root, ["tag", TAG]);
	await approve(p);
	const sha = p.sha;
	await allRefused(p, [
		`git push origin ${TAG}`,
		`git push origin HEAD:refs/tags/${TAG}`,
		`git push origin tag ${TAG}`,
		`git push origin @:refs/tags/${TAG}`,
		`git push origin refs/tags/${TAG}`,
		`git push origin ${sha.slice(0, 12)}:refs/tags/${TAG}`,
		`git push origin +${sha}:refs/tags/${TAG}`,
		`git push origin ${sha}:tags/${TAG}`,
		`git push origin ${sha}:${TAG}`,
		`git push upstream ${sha}:refs/tags/${TAG}`,
		`git push ${p.origin} ${sha}:refs/tags/${TAG}`,
		`git push ${sha}:refs/tags/${TAG}`,
		`git push --force origin ${sha}:refs/tags/${TAG}`,
		`git push -f origin ${sha}:refs/tags/${TAG}`,
		`git push --no-verify origin ${sha}:refs/tags/${TAG}`,
		`git push origin ${sha}:refs/tags/${TAG} --atomic`,
		`git push origin ${sha}:refs/tags/${TAG} HEAD`,
		`git push origin ${sha}:refs/tags/${TAG} :old-branch`,
		`git push origin ${sha}:refs/tags/0.3.0`,
		`git push origin ${sha}:refs/tags/v0.4.0`,
		`HOME=/tmp/h git push origin ${sha}:refs/tags/${TAG}`,
	]);
	// None of the refusals used the approval.
	allowed(await gate(p, tagPush(sha)), "the exact form");
});

test("R2.1 a tag only the bare origin holds is not moved by HEAD:v0.2.21", async () => {
	const p = project();
	tagOnOrigin(p, "v0.2.21");
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allRefused(p, [
		"git push origin HEAD:v0.2.21",
		"git push origin HEAD:tags/v0.2.21",
		"git push origin +HEAD:v0.2.21",
		"git push --force origin HEAD:v0.2.21",
	]);
	allowed(await gate(p, "git push origin HEAD"), "control: the branch push");
});

test("R2.1 the 64-digit commit of a sha256 repository is the accepted form", async () => {
	const p = project({ objectFormat: "sha256" });
	assert.equal(p.sha.length, 64, "fixture: a sha256 repository");
	await approve(p);
	refused(await gate(p, tagPush(p.sha.slice(0, 40))), "40 digits of a sha256 commit");
	allowed(await gate(p, tagPush(p.sha)), "the 64-digit form");
});

test("R2.1 R2.2 without an approval, or with one for another commit, refuses and names release plan", async () => {
	const p = project();
	refused(await gate(p, tagPush(p.sha)), "no approval", /approv/i, /aria release plan/);
	await approve(p);
	const released = p.sha;
	const next = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	refused(await gate(p, tagPush(next)), "an approval of another commit", /approv/i, /aria release plan/);
	allowed(await gate(p, tagPush(released)), "the approved commit, still on the default branch");
});

test("R2.1 R2.2 a commit outside refs/remotes/origin's default branch refuses and names git fetch", async () => {
	const p = project();
	const released = p.sha;
	const next = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	await approve(p);
	git(p.root, ["update-ref", "refs/remotes/origin/main", released]);
	refused(await gate(p, tagPush(next)), "not reachable", /git fetch/);
	git(p.root, ["update-ref", "refs/remotes/origin/main", next]);
	allowed(await gate(p, tagPush(next)), "reachable again");
});

test("R2.1 R2.2 an approval recorded with another hook digest refuses", async () => {
	const p = project();
	await approve(p);
	const digest = createHash("sha256").update(readFileSync(QUESTION_HOOK)).digest("hex");
	const text = readFileSync(registryFile(p.root), "utf8");
	assert.ok(text.includes(digest), "the approval carries the installed hook's digest");
	writeFileSync(registryFile(p.root), text.replaceAll(digest, "0".repeat(64)));
	refused(await gate(p, tagPush(p.sha)), "another hook digest", /aria release plan/);
});

test("R2.3 each allowed option, global option and refspec of a branch push is accepted", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	const options = [
		"-u",
		"--set-upstream",
		"-f",
		"--force",
		"--force-with-lease",
		"--force-if-includes",
		"--no-follow-tags",
		"-q",
		"--quiet",
		"-v",
		"--verbose",
		"--progress",
		"--porcelain",
		"--no-verify",
		"-n",
		"--dry-run",
		"--atomic",
	];
	await allAllowed(p, [
		...options.map((option) => `git push ${option} origin HEAD`),
		"git push",
		"git push origin",
		"git push origin @",
		"git push origin feature/x",
		"git push origin HEAD:refs/heads/other",
		"git push origin feature/x:refs/heads/feature/x",
		"git push -d origin old-branch",
		"git push --delete origin old-branch",
		"git push origin --delete old-branch",
		"git push origin :old-branch",
		`git -C ${p.root} push origin HEAD`,
		"git -c color.ui=never push origin HEAD",
		"git -c core.pager=cat push origin HEAD",
		"git stash push",
		'git commit -m "fix git push --tags"',
		"git log --grep push",
	]);
});

test("R2.3 every other part of a push is refused", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allRefused(p, [
		"git push --tags",
		"git push --tags origin",
		"git push --tags origin :old-branch",
		"git push --mirror origin :old-branch",
		"git push --tag",
		"git push --follow-tags origin HEAD",
		"git push --all",
		"git push --branches",
		"git push --mirror",
		"git push --forc origin HEAD",
		"git push --prune origin HEAD",
		"git push --signed origin HEAD",
		"git push -o ci.skip origin HEAD",
		"git push --push-option=ci.skip origin HEAD",
		"git push --receive-pack=/bin/true origin HEAD",
		"git push --repo=origin HEAD",
		"git push -uf origin HEAD",
		"git push origin +HEAD:v0.2.21",
		"git push origin HEAD:tags/v0.2.21",
		"git push --force origin HEAD:v0.2.21",
		"git push origin HEAD:refs/notes/commits",
		"git push origin main",
		"git --attr-source HEAD push",
		"git --no-pager push origin HEAD",
		"git -c push.followTags=true push origin HEAD",
		"git -c core.sshCommand=x push origin HEAD",
		`git -C ${p.root} -C . push origin HEAD`,
		"HOME=/tmp/h git push",
		"GIT_SSH_COMMAND=x git push origin HEAD",
		"env HOME=/tmp/h git push origin HEAD",
	]);
});

test("R2.3 a deletion is held to every other rule", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allRefused(p, [
		"git push origin --delete old-branch --tags",
		"git push --follow-tags origin :old-branch",
		"git push -d origin old-branch --mirror",
		"HOME=/tmp/h git push origin :old-branch",
		"git --attr-source HEAD push origin :old-branch",
		"git push -o x origin --delete old-branch",
		"npm test && git push origin :old-branch",
	]);
	writeFileSync(p.global, "[push]\n\tfollowTags = true\n");
	refused(await gate(p, "git push origin --delete old-branch"), "a deletion with push.followTags", /followTags/i);
});

test("R2.3 the short name of a branch named like a release tag is refused", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "v1.2.3"]);
	refused(await gate(p, "git push origin v1.2.3"), "git push origin v1.2.3 on branch v1.2.3");
	await allAllowed(p, ["git push origin HEAD", "git push origin HEAD:refs/heads/v1.2.3"]);
});

test("R2.4 one approval allows one push; a new click allows one more", async () => {
	const p = project();
	await approve(p);
	allowed(await gate(p, tagPush(p.sha)), "the first push");
	refused(await gate(p, tagPush(p.sha)), "the second push", /aria release plan/);
	await approve(p);
	allowed(await gate(p, tagPush(p.sha)), "after a new click");
});

test("R2.4 two clicks before one push allow one push", async () => {
	const p = project();
	await approve(p);
	await approve(p);
	allowed(await gate(p, tagPush(p.sha)), "the first push");
	refused(await gate(p, tagPush(p.sha)), "the second push: the earlier approval is spent", /aria release plan/);
});

test("R2.4 concurrent pushes cannot share an approval", async () => {
	const p = project();
	for (let round = 0; round < 3; round += 1) {
		await approve(p);
		const results = await Promise.all(Array.from({ length: 8 }, () => gate(p, tagPush(p.sha))));
		const statuses = results.map((result) => result.status);
		assert.equal(
			statuses.filter((status) => status === 0).length,
			1,
			`round ${round}: expected exactly one of 8 pushes allowed, observed exit codes ${statuses}`,
		);
		assert.equal(results.filter(isRefusal).length, 7, results.map(describe).join("\n"));
	}
});

test("R2.4 only the newest approval of a version counts", async () => {
	const p = project();
	const first = p.sha;
	await approve(p);
	const second = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	await approve(p);
	refused(await gate(p, tagPush(first)), "the older approval of the version");
	allowed(await gate(p, tagPush(second)), "the newest approval");
});

test("R2.5 one push naming two tags is refused, and uses neither approval", async () => {
	const p = project();
	const first = p.sha;
	await approve(p);
	const second = commitAndPush(p, { "package.json": packageJson("0.4.0"), "CHANGELOG.md": changelog("0.4.0") });
	await approve(p, "0.4.0");
	refused(await gate(p, `git push origin ${first}:refs/tags/v0.3.0 ${second}:refs/tags/v0.4.0`), "two tags");
	allowed(await gate(p, tagPush(first)), "v0.3.0 alone");
	allowed(await gate(p, tagPush(second, "v0.4.0")), "v0.4.0 alone");
});

const CONFIG_CASES = [
	["push.followTags true", "[push]\n\tfollowTags = true\n", /followTags/i],
	["push.followTags yes", "[push]\n\tfollowTags = yes\n", /followTags/i],
	["push.followTags without a value", "[push]\n\tfollowTags\n", /followTags/i],
	["remote.origin.mirror", '[remote "origin"]\n\tmirror = true\n', /mirror/i],
	["another remote's mirror", '[remote "backup"]\n\tmirror = true\n', /mirror/i],
	["remote.origin.push of tags", '[remote "origin"]\n\tpush = refs/tags/*:refs/tags/*\n', /remote\.origin\.push/i],
	["remote.origin.push of every ref", '[remote "origin"]\n\tpush = +refs/*:refs/*\n', /remote\.origin\.push/i],
	["branch merge that is a tag", '[branch "feature/x"]\n\tremote = origin\n\tmerge = refs/tags/v0.2.0\n', /merge/i],
];

test("R2.6 a plain branch push without those settings is allowed", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	writeFileSync(
		p.global,
		'[push]\n\tfollowTags = false\n[remote "origin"]\n\tpush = refs/heads/*:refs/heads/*\n[branch "feature/x"]\n\tmerge = refs/heads/main\n',
	);
	await allAllowed(p, ["git push origin HEAD", "git push"]);
});

test("R2.6 each setting of the global config refuses every push and is named", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	const wrong = [];
	for (const [label, text, names] of CONFIG_CASES) {
		writeFileSync(p.global, text);
		const result = await gate(p, "git push origin HEAD");
		if (!isRefusal(result) || !names.test(result.stderr)) wrong.push(`${label} -> ${describe(result)}`);
	}
	assert.deepEqual(wrong, [], "expected each global setting to refuse the push and be named");
});

test("R2.6 the local and the system config count too", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	git(p.root, ["config", "push.followTags", "true"]);
	refused(await gate(p, "git push origin HEAD"), "local push.followTags", /followTags/i);
	git(p.root, ["config", "--unset", "push.followTags"]);

	const system = join(p.base, "system.gitconfig");
	writeFileSync(system, "[push]\n\tfollowTags = true\n");
	const env = { GIT_CONFIG_NOSYSTEM: undefined, GIT_CONFIG_SYSTEM: system };
	refused(await gate(p, "git push origin HEAD", { env }), "system push.followTags", /followTags/i);
});

test("R2.6 a config that cannot be read refuses the push", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	writeFileSync(p.global, "[push\n");
	refused(await gate(p, "git push origin HEAD"), "an unreadable global config", /config/i);
});

test("R2.6 a tag push is refused too, without using the approval", async () => {
	const p = project();
	await approve(p);
	writeFileSync(p.global, "[push]\n\tfollowTags = true\n");
	refused(await gate(p, tagPush(p.sha)), "a tag push with push.followTags", /followTags/i);
	writeFileSync(p.global, "");
	allowed(await gate(p, tagPush(p.sha)), "after the setting is gone");
});

test("R2.7 a tag push that is not alone is refused and does not use the approval", async () => {
	const p = project();
	await approve(p);
	const push = tagPush(p.sha);
	const before = readFileSync(registryFile(p.root), "utf8");
	await allRefused(p, [
		`${push} && echo done`,
		`${push} || echo failed`,
		`${push}; echo done`,
		`${push} | cat`,
		`${push} & echo done`,
		`${push}\necho done`,
		`echo start && ${push}`,
		`echo start; ${push}`,
		`echo start\n${push}`,
		`false || ${push}`,
		`true & ${push}`,
		`cd ${p.root} && ${push}`,
		`git fetch && ${push}`,
		`(${push})`,
		`git tag -f ${TAG} HEAD && ${push}`,
	]);
	assert.equal(readFileSync(registryFile(p.root), "utf8"), before, "the registry is unchanged by the refusals");
	allowed(await gate(p, push), "the approval is still unconsumed");
});

test("R2.7 a branch push may follow cd and the listed git commands", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allAllowed(p, [
		'git add -A && git commit -m "x" && git push',
		`cd ${p.root} && git push origin HEAD`,
		...["add .", "commit -m x", "fetch origin", "status", "log -1", "diff", "show HEAD", "rev-parse HEAD", "switch feature/x", "checkout feature/x"].map(
			(command) => `git ${command} && git push origin HEAD`,
		),
		"git push origin HEAD && npm test",
		"git push origin HEAD; git tag -l",
	]);
});

test("R2.7 a branch push after anything else is refused and asks for a separate call", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allRefused(
		p,
		[
			"npm test && git push",
			"git config push.followTags true && git push origin HEAD",
			"git tag v0.3.0 && git push origin HEAD",
			"git branch other; git push origin HEAD",
			"git stash || git push origin HEAD",
			"echo ok\ngit push origin HEAD",
			"true & git push origin HEAD",
			"make | git push origin HEAD",
			"git status && npm test && git push",
		],
		{},
		/separate/i,
	);
});

test("R2.8 a subagent's tag push is refused without using the approval", async () => {
	const p = project();
	refused(await gate(p, tagPush(p.sha), { agent: "pr" }), "a subagent, no approval", /subagent/i);
	await approve(p);
	const before = readFileSync(registryFile(p.root), "utf8");
	for (const agent of ["pr", "backend", "lead"]) {
		refused(await gate(p, tagPush(p.sha), { agent }), `subagent ${agent}`, /subagent/i);
	}
	assert.equal(readFileSync(registryFile(p.root), "utf8"), before, "the registry is unchanged");
	allowed(await gate(p, tagPush(p.sha)), "the main session still has the approval");
});

test("R2.9 push-gate joins backslash-newlines before it reads a command", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	await allRefused(p, [
		"git push \\\n --tags",
		"git \\\npush --tags",
		"gi\\\nt push --tags",
		"git pu\\\nsh --mirror",
		"git push --ta\\\ngs",
		"gh release \\\ncreate v0.3.0",
		"gh \\\nrelease delete v0.3.0",
		"gh release cre\\\nate v0.3.0",
	]);
	await allAllowed(p, ["git push \\\n origin \\\n HEAD", "gh release \\\nview v0.3.0"]);
	git(p.root, ["checkout", "-q", "main"]);
	await approve(p);
	allowed(await gate(p, `git push origin \\\n${p.sha}:refs/tags/${TAG}`), "the exact form over two lines");
	tagOnOrigin(p, TAG);
	allowed(await gate(p, `gh release create ${TAG} \\\n --verify-tag`), "release create over two lines");
});

const ALIASES = `[alias]
	p = push
	pt = push --tags
	sp = send-pack
	shell = !git push
	anyshell = !echo hi
	a1 = a2
	a2 = p
	opt = -c core.pager=cat push
	st = status
	s2 = st
[alias "long"]
	command = push
[alias "chain"]
	command = long
[alias "longst"]
	command = status
`;

test("R2.10 send-pack, disguised subcommands, push aliases and unknown subcommands are refused", async () => {
	const p = project();
	git(p.root, ["checkout", "-q", "-b", "feature/x"]);
	writeFileSync(p.global, ALIASES);
	git(p.root, ["config", "alias.localpush", "push --mirror"]);
	await allRefused(p, [
		"git send-pack origin HEAD",
		"git-push origin HEAD",
		"git-send-pack origin HEAD",
		"git pu'sh' --tags",
		'git pu""sh --tags',
		"git p\\ush --tags",
		"git pu${X}sh --tags",
		"git send-pa'ck' origin HEAD",
		"git p origin HEAD",
		"git pt",
		"git sp origin HEAD",
		"git shell",
		"git anyshell",
		"git a1",
		"git opt",
		"git long origin HEAD",
		"git chain",
		"git localpush",
		`git -C ${p.root} p`,
		"git frobnicate",
	]);
});

test("R2.10 an alias that does not push, and installed git commands, are allowed", async () => {
	const p = project();
	writeFileSync(p.global, ALIASES);
	await allAllowed(p, ["git st", "git s2", "git longst", "git status", "git log -1", `git -C ${p.root} st`, "git --version"]);
	refused(await gate(p, "git p"), "control: the alias of push", /alias|push/i);
});

test("R2.11 release commands work only from a registered worktree of the project", async () => {
	const p = project();
	const clone = join(p.base, "clone");
	git(p.base, ["clone", "-q", p.origin, clone]);
	mkdirSync(join(p.root, "sub"));
	await approve(p);
	const commands = [tagPush(p.sha), `gh release create ${TAG} --verify-tag`, `gh release edit ${TAG} --title x`];

	// A second clone with its own `origin` and no registry.
	await allRefused(p, commands, { cwd: clone }, /worktree/i);
	await allRefused(p, commands, { cwd: join(p.root, "sub") }, /worktree/i);
	refused(await gate(p, `git -C ${clone} push origin ${p.sha}:refs/tags/${TAG}`), "git -C into the clone");

	// The same clone with a registry of its own, holding an approval.
	await approve(p, VERSION, { root: clone });
	await allRefused(p, commands, { cwd: clone }, /worktree/i);

	// A linked worktree shares the project's registry.
	const linked = join(p.base, "linked");
	git(p.root, ["worktree", "add", "-q", "-b", "linked", linked]);
	allowed(await gate(p, tagPush(p.sha), { cwd: linked }), "a linked worktree");
});

test("R2.11 an origin that pushes somewhere else refuses, until the push URL is the fetch URL", async () => {
	const p = project();
	await published(p);
	const elsewhere = join(p.base, "elsewhere.git");
	git(p.base, ["init", "-q", "--bare", "-b", "main", elsewhere]);
	const release = [`gh release create ${TAG} --verify-tag`, `gh release edit ${TAG} --title x`];
	const pushurl = (url, ...flags) => git(p.root, ["config", ...flags, "remote.origin.pushurl", url]);
	const setups = [
		() => pushurl(elsewhere),
		// Two push URLs, one of them the fetch URL.
		() => {
			pushurl(elsewhere);
			pushurl(p.origin, "--add");
		},
		() => writeFileSync(p.global, `[url "${elsewhere}"]\n\tpushInsteadOf = ${p.origin}\n`),
	];
	// Each setup is undone before the next.
	const under = async (commands) => {
		for (const set of setups) {
			const config = readFileSync(join(p.root, ".git", "config"), "utf8");
			set();
			await allRefused(p, commands);
			writeFileSync(join(p.root, ".git", "config"), config);
			writeFileSync(p.global, "");
		}
	};
	// The release commands, with a published tag: only the push URL can refuse.
	await under(release);
	await allAllowed(p, release);

	// The tag push, with a fresh approval.
	git(p.origin, ["update-ref", "-d", `refs/tags/${TAG}`]);
	await approve(p);
	await under([tagPush(p.sha)]);
	pushurl(p.origin);
	allowed(await gate(p, tagPush(p.sha)), "a pushurl equal to the fetch URL, the approval still unconsumed");
});

// Writes the state the tool guard reads as "a task is running".
function startTask(p) {
	const run = "20261127T120000Z-abcdef";
	writeFile(p.root, `.aria/runs/${run}/manifest.json`, JSON.stringify({ state: "running", spec: "0001-fixture" }));
	writeFile(p.root, `.aria/runs/${run}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
}

async function guard(p, command, { agent, tool } = {}) {
	const result = await hook(p, TOOL_GUARD, toolPayload(command, { cwd: p.root, tool, agent }));
	assert.equal(result.status, 0, `tool-guard failed: ${describe(result)}`);
	const reason = result.stdout ? (JSON.parse(result.stdout).hookSpecificOutput?.permissionDecisionReason ?? "") : "";
	return { denied: /"permissionDecision":\s*"deny"/.test(result.stdout), reason };
}

async function guardAll(p, commands, expectDenied, options) {
	const results = await parallel(commands, (command) => guard(p, command, options));
	const wrong = results.flatMap(({ denied, reason }, index) =>
		denied === expectDenied && !/internal error/.test(reason)
			? []
			: [`${JSON.stringify(commands[index])} -> ${denied ? `denied: ${reason}` : "allowed"}`],
	);
	assert.deepEqual(wrong, [], `expected the tool guard to ${expectDenied ? "DENY" : "ALLOW"} every command (${options?.agent ?? "lead"})`);
}

test("R2.12 push-gate decides a Monitor command as a Bash command", async () => {
	const p = project();
	await approve(p);
	const monitor = { tool: "Monitor" };
	refused(await gate(p, "git push --tags", monitor), "Monitor: git push --tags");
	refused(await gate(p, "gh release upload v0.3.0 x.zip", monitor), "Monitor: gh release upload");
	refused(await gate(p, tagPush(p.sha), { ...monitor, agent: "pr" }), "Monitor: a subagent's tag push", /subagent/i);
	allowed(await gate(p, "git push origin HEAD", monitor), "Monitor: a branch push");
	allowed(await gate(p, tagPush(p.sha), monitor), "Monitor: the approved tag push");
	refused(await gate(p, tagPush(p.sha)), "the approval was consumed through Monitor");
	allowed(await gate(p, undefined, monitor), "Monitor without a command");
});

test("R2.12 the tool guard decides a Monitor command as a Bash command", async () => {
	const p = project();
	const monitor = { agent: "backend", tool: "Monitor" };
	await guardAll(p, ["git push origin HEAD", "gh release create v0.3.0 --verify-tag"], true, monitor);
	// Rules that hold in any state: the approval channel and `.git`.
	await guardAll(p, ["node hooks/question-hook.mjs < p.json", "echo x > .git/config"], true, { tool: "Monitor" });
	await guardAll(p, ["git status", "ls"], false, monitor);
	startTask(p);
	await guardAll(p, ["git commit -am x", "echo x > src/app/x.mjs", "aria release prepare 0.4.0"], true, monitor);
	// The Lead may still write a handoff during the task.
	await guardAll(p, ["ls", "echo x > .aria/handoffs/x.json"], false, { tool: "Monitor" });
	assert.equal((await guard(p, undefined, monitor)).denied, false, "Monitor without a command is not affected");
});

// ============================================================================
// R3: gh
// ============================================================================

test("R3.1 only the listed gh release subcommands run, for the Lead and subagents", async () => {
	const p = project();
	const refusedCommands = [
		"gh release new v0.3.0",
		"gh release upload v0.3.0 file.zip",
		"gh release delete v0.3.0",
		"gh release delete-asset v0.3.0 file.zip",
		"gh release frobnicate",
		"gh -R o/r release delete v0.3.0",
		"gh release -R o/r delete v0.3.0",
		"/usr/local/bin/gh release delete v0.3.0",
		"ls && gh release upload v0.3.0 file.zip",
	];
	await allRefused(p, refusedCommands);
	await allRefused(p, refusedCommands.slice(0, 3), { agent: "backend" });
	const reads = [
		"gh release view v0.3.0",
		"gh release list",
		"gh release download v0.3.0",
		"gh release verify v0.3.0",
		"gh release verify-asset v0.3.0 file.zip",
		"gh pr view 1",
		"gh issue list",
		'gh pr create --title x --body-file body.md',
	];
	await allAllowed(p, reads);
	await allAllowed(p, reads.slice(0, 2), { agent: "pr" });
});

// Approved, consumed by the gate, and then on the origin: a releasable tag.
async function published(p) {
	await approve(p);
	allowed(await gate(p, tagPush(p.sha)), "the approved tag push");
	tagOnOrigin(p, TAG);
}

test("R3.2 release create is allowed only in the verified form, with each allowed option", async () => {
	const p = project();
	await published(p);
	const create = `gh release create ${TAG}`;
	await allAllowed(p, [
		`${create} --verify-tag`,
		`${create} --verify-tag=true`,
		`gh release create --verify-tag ${TAG}`,
		`${create} --verify-tag --title "Release 0.3.0"`,
		`${create} --verify-tag -t x`,
		`${create} --verify-tag --notes "a b.zip"`,
		`${create} --verify-tag -n x`,
		`${create} --verify-tag --notes-file notes.md`,
		`${create} --verify-tag -F notes.md`,
		`${create} --verify-tag --latest`,
		`${create} --verify-tag --prerelease`,
	]);
	await allRefused(p, [
		create,
		`${create} --verify-tag=false`,
		`${create} --verify-tag --verify-tag=false`,
		`${create} --verify-tag file.zip`,
		`${create} file.zip --verify-tag`,
		`${create} --verify-tag --title x file.zip`,
		"gh release create --verify-tag",
		`${create} --verify-tag --draft`,
		`${create} --verify-tag --target main`,
		`${create} --verify-tag --generate-notes`,
		`${create} --verify-tag --notes-from-tag`,
		`${create} --verify-tag --discussion-category x`,
	]);
});

test("R3.2 release create needs a consumed approval at the commit the remote tag holds", async () => {
	const create = `gh release create ${TAG} --verify-tag`;
	const p = project();
	tagOnOrigin(p, TAG);
	refused(await gate(p, create), "no approval at all", /approv/i);

	git(p.origin, ["update-ref", "-d", `refs/tags/${TAG}`]);
	await approve(p);
	tagOnOrigin(p, TAG);
	refused(await gate(p, create), "approved but not consumed", /approv/i);

	git(p.origin, ["update-ref", "-d", `refs/tags/${TAG}`]);
	allowed(await gate(p, tagPush(p.sha)), "the approved tag push");
	refused(await gate(p, create), "consumed, but the tag is not on the remote", /tag/i);
	// A local tag is not the remote's.
	git(p.root, ["tag", TAG]);
	refused(await gate(p, create), "only a local tag", /tag/i);

	const other = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	tagOnOrigin(p, TAG, other);
	refused(await gate(p, create), "the remote tag holds another commit", /tag|commit/i);
	tagOnOrigin(p, TAG, git(p.root, ["rev-parse", "HEAD~1"]));
	allowed(await gate(p, create), "the remote tag holds the approved commit");
});

test("R3.2 a failed remote lookup refuses release create and names it", async () => {
	const p = project();
	await published(p);
	git(p.root, ["remote", "set-url", "origin", join(p.base, "missing.git")]);
	refused(await gate(p, `gh release create ${TAG} --verify-tag`), "origin cannot be reached", /ls-remote/);
});

const NOT_GET = [
	// every method spelling
	"-X POST repos/o/r/releases",
	"-XPOST repos/o/r/releases",
	"--method POST repos/o/r/releases",
	"--method=POST repos/o/r/releases",
	"repos/o/r/releases -X POST",
	"repos/o/r/releases -X PATCH",
	"-X DELETE repos/o/r/git/refs/tags/v0.3.0",
	"-X GET -X POST repos/o/r/releases",
	"--method=POST --method=GET repos/o/r/releases",
	'-X "POST" repos/o/r/releases',
	"-iXPOST repos/o/r/releases",
	"-iX POST repos/o/r/releases",
	// every field and input spelling
	"repos/o/r/releases -f tag_name=v0.3.0",
	"repos/o/r/releases -F draft=false",
	"repos/o/r/releases --field tag_name=v0.3.0",
	"repos/o/r/releases --field=tag_name=v0.3.0",
	"repos/o/r/releases --raw-field tag_name=v0.3.0",
	"repos/o/r/releases --raw-field=tag_name=v0.3.0",
	"repos/o/r/releases --input body.json",
	"repos/o/r/releases --input=body.json",
	"repos/o/r/releases -ftag_name=v0.3.0",
	"repos/o/r/releases -Ftag_name=v0.3.0",
	"repos/o/r/releases -if tag_name=v0.3.0",
	"repos/o/r/releases -iF tag_name=v0.3.0",
	// endpoints
	"-X PUT repos/o/r/pulls/130/merge",
	"-X PUT /repos/o/r/pulls/130/merge",
	"-X PUT https://api.github.com/repos/o/r/pulls/130/merge",
	"-X PUT repos/{owner}/{repo}/pulls/130/merge",
	"-X POST repos/o/r/git/refs",
	"-X POST repos/o/r/git/tags",
	"-X POST repos/o/r/actions/workflows/release.yml/dispatches",
	"-X POST /repos/o/r/releases",
	"-X POST https://api.github.com/repos/o/r/releases",
	"-X POST repos/{owner}/{repo}/releases",
	"-X POST repos/o/r/issues/../releases",
	"-X POST repos/o/r/pulls/../git/refs",
	"-X POST repos/o/r/issues/%2e%2e/releases",
	"-X POST repos/o/r/issues%2F1",
	"-X POST repos/o/r/issuesx",
	"-X PATCH repos/o/r",
	"-X POST user/repos",
];

test("R3.3 a gh api that is not a GET, outside issues and pulls, is refused", async () => {
	const p = project();
	const commands = NOT_GET.map((args) => `gh api ${args}`);
	await allRefused(p, commands);
	await allRefused(p, [commands[0], commands[12]], { agent: "backend" });
});

test("R3.3 every GET spelling, and writes to issues and pulls, are allowed", async () => {
	const p = project();
	await allAllowed(
		p,
		[
			"repos/o/r/releases",
			"/repos/o/r/releases",
			"-X GET repos/o/r/releases",
			"-XGET repos/o/r/releases",
			"--method GET repos/o/r/releases",
			"--method=GET repos/o/r/releases",
			"-X GET repos/o/r/releases -f per_page=5",
			"repos/o/r/releases --method=GET -F per_page=5",
			"repos/o/r/pulls/12/merge",
			"-X POST repos/o/r/issues -f title=x",
			"repos/o/r/issues/1/comments -f body=x",
			"-X POST /repos/o/r/pulls -f title=x",
			"-X POST https://api.github.com/repos/o/r/issues -f title=x",
			"-X POST repos/{owner}/{repo}/pulls -f title=x",
			"-X PATCH repos/o/r/pulls/12 -f title=x",
			"-X DELETE repos/o/r/issues/1/labels/bug",
			"repos/o/r/pulls/12/comments --input body.json",
		].map((args) => `gh api ${args}`),
	);
	refused(await gate(p, "gh api repos/o/r/releases -f tag_name=x"), "control: a POST to releases");
});

test("R3.4 the pr agent's gh api is a GET with known options only", async () => {
	const p = project();
	startTask(p);
	const pr = { agent: "pr" };
	await guardAll(
		p,
		[
			"gh api repos/o/r/pulls/12",
			"gh api /repos/o/r/pulls/12",
			"gh api -X GET repos/o/r/pulls",
			"gh api --method GET repos/o/r/pulls",
			"gh api repos/o/r/pulls --method=GET -f state=open",
			"gh api repos/o/r/pulls --paginate --jq .state",
		],
		false,
		pr,
	);
	await guardAll(
		p,
		[
			...NOT_GET.map((args) => `gh api ${args}`),
			// Writes the Lead may make and the pr agent may not.
			"gh api repos/o/r/issues/1/comments -f body=x",
			"gh api -X POST repos/o/r/pulls",
			"gh api repos/o/r/pulls -XPOST",
			"gh api graphql -f query='{viewer{login}}'",
			"gh api repos/o/r/pulls --frobnicate",
		],
		true,
		pr,
	);
});

test("R3.5 create and edit cannot be pointed elsewhere or chained", async () => {
	const p = project();
	await published(p);
	const create = `gh release create ${TAG} --verify-tag`;
	const edit = `gh release edit ${TAG} --title x`;
	await allRefused(
		p,
		[create, edit].flatMap((command) => [
			`${command} -R o/r`,
			`${command} -Ro/r`,
			`${command} --repo o/r`,
			`${command} --repo=o/r`,
			command.replace("gh release", "gh -R o/r release"),
			`GH_REPO=o/r ${command}`,
			`GH_HOST=example.test ${command}`,
			`export GH_REPO=o/r; ${command}`,
			`${command} && echo done`,
			`${command}; echo done`,
			`${command} | cat`,
			`echo start && ${command}`,
			`echo start\n${command}`,
		]),
	);
	for (const env of [{ GH_REPO: "o/r" }, { GH_HOST: "example.test" }]) {
		await allRefused(p, [create, edit], { env });
	}
	await allAllowed(p, [create, edit]);
});

test("R3.5 with a second remote, origin must be marked as gh's only default", async () => {
	const p = project();
	await published(p);
	const commands = [`gh release create ${TAG} --verify-tag`, `gh release edit ${TAG} --title x`];
	git(p.root, ["remote", "add", "upstream", join(p.base, "upstream.git")]);
	await allRefused(p, commands, {}, /gh repo set-default/);

	git(p.root, ["config", "remote.upstream.gh-resolved", "base"]);
	await allRefused(p, commands, {}, /gh repo set-default/);
	git(p.root, ["config", "remote.origin.gh-resolved", "base"]);
	await allRefused(p, commands, {}, /gh repo set-default/);

	git(p.root, ["config", "--unset", "remote.upstream.gh-resolved"]);
	await allAllowed(p, commands);
	git(p.root, ["config", "remote.origin.gh-resolved", "o/r"]);
	await allRefused(p, commands, {}, /gh repo set-default/);
});

test("R3.6 release edit takes the tag and the text, latest and prerelease options only", async () => {
	const p = project();
	const edit = `gh release edit ${TAG}`;
	await allAllowed(p, [
		`${edit} --title "Release 0.3.0"`,
		`${edit} -t x`,
		`${edit} --notes "see file.zip"`,
		`${edit} -n x`,
		`${edit} --notes-file notes.md`,
		`${edit} -F notes.md`,
		`${edit} --latest`,
		`${edit} --prerelease`,
	]);
	await allRefused(p, [
		`${edit} --draft=false`,
		`${edit} --draft`,
		`${edit} --tag v0.4.0`,
		`${edit} --tag=v0.4.0`,
		`${edit} --target main`,
		`${edit} --verify-tag`,
		`${edit} --title x --draft=false`,
		`${edit} v0.4.0`,
		`${edit} file.zip --title x`,
		"gh release edit --title x",
	]);
});

const MUTATIONS = [
	"addComment",
	"addPullRequestReviewThreadReply",
	"resolveReviewThread",
	"unresolveReviewThread",
	"minimizeComment",
	"markPullRequestReadyForReview",
	"convertPullRequestToDraft",
];
const mutation = (name) => `mutation { ${name}(input: {id: "x"}) { clientMutationId } }`;
const graphql = (query, option = "-f") => `gh api graphql ${option} query='${query}'`;

test("R3.7 graphql runs literal queries and only the listed mutations", async () => {
	const p = project();
	await allAllowed(p, [
		graphql("query { viewer { login } }"),
		graphql("{ viewer { login } }"),
		`gh api graphql -F owner=o -f query='query($owner: String!) { repositoryOwner(login: $owner) { login } }'`,
		graphql("query { viewer { login } }", "--field"),
		graphql("query { viewer { login } }", "--raw-field"),
		...MUTATIONS.map((name) => graphql(mutation(name))),
	]);
	const createRef = 'createRef(input: {name: "refs/tags/v0.3.0"}) { clientMutationId }';
	const comment = 'addComment(input: {subjectId: "x", body: "y"}) { clientMutationId }';
	await allRefused(p, [
		graphql(mutation("createRef")),
		graphql(mutation("createRelease")),
		graphql(mutation("mergePullRequest")),
		graphql(`mutation { ${comment} ${createRef} }`),
		graphql(`mutation { addComment: ${createRef} }`),
		graphql(`mutation { ...f } fragment f on Mutation { ${createRef} }`),
		graphql(`mutation { ${comment} } fragment f on Mutation { ${createRef} }`),
		graphql(`mutation a { ${comment} } mutation b { ${comment} }`),
		graphql(`query q { viewer { login } } mutation m { ${comment} }`),
		`${graphql(mutation("addComment"))} -f query='mutation { ${createRef} }'`,
		`${graphql(mutation("addComment"))} -f query='mutation { ${comment} }'`,
		`${graphql("{ viewer { login } }")} -F query='mutation { ${createRef} }'`,
		`gh api https://api.github.com/graphql -f query='mutation { ${createRef} }'`,
		`gh api /graphql -fquery='mutation { ${createRef} }'`,
		graphql(mutation("createRef"), "--field"),
		"gh api graphql -F query=@query.graphql",
		"gh api graphql -F query=@-",
		"gh api graphql --field=query=@query.graphql",
		'gh api graphql -f query="$QUERY"',
		"gh api graphql -f query=$QUERY",
		"gh api graphql --input body.json",
	]);
});

test("R3.8 a gh command that needs judging is refused inside a wrapper or substitution", async () => {
	const p = project();
	await published(p);
	const create = `gh release create ${TAG} --verify-tag`;
	await allRefused(p, [
		`timeout 300 gh release create ${TAG}`,
		`echo $(gh release create ${TAG})`,
		`timeout 300 ${create}`,
		`echo $(${create})`,
		`echo \`${create}\``,
		`cat <(${create})`,
		`eval ${create}`,
		`eval "gh release delete ${TAG}"`,
		`echo ${TAG} | xargs gh release delete`,
		`sh -c 'gh release upload ${TAG} f.zip'`,
		`bash -c "gh api -X POST repos/o/r/releases"`,
		`GH_TOKEN=x ${create}`,
		`env gh api repos/o/r/releases -f tag_name=x`,
		`nice gh release delete ${TAG}`,
		`sudo gh api -X DELETE repos/o/r/git/refs/tags/${TAG}`,
		`true "$(gh api -X PUT repos/o/r/pulls/1/merge)"`,
	]);
	await allAllowed(p, [create, `echo $(gh release view ${TAG})`]);
});

const GH_ALIASES = `b: '!gh release create'
bang: '!echo hi'
co: pr checkout
mk: api -X POST repos/o/r/releases
ml: |-
    api graphql -f query='
    query{viewer{login}}
    '
pv: pr view
rel: release create
`;

const ghCalls = (p) =>
	existsSync(p.ghLog)
		? readFileSync(p.ghLog, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line))
		: [];

test("R3.9 an alias of release or api, or a shell alias, is refused; others run", async () => {
	const p = project();
	writeFileSync(p.aliases, GH_ALIASES);
	await allRefused(p, ["gh rel v0.3.0", "gh mk -f tag_name=v0.3.0", "gh b v0.3.0", "gh bang", "gh ml", "ls && gh rel v0.3.0"]);
	await allAllowed(p, ["gh co 12", "gh pv 12", "gh pr view 12", "gh repo view"]);
});

test("R3.9 gh is asked for its aliases with telemetry and notifiers off", async () => {
	const p = project();
	writeFileSync(p.aliases, GH_ALIASES);
	const env = { GH_TELEMETRY: "true", DO_NOT_TRACK: "0" };
	allowed(await gate(p, "gh co 12", { env }), "a harmless alias, whatever the caller's environment says");
	refused(await gate(p, "gh rel v0.3.0", { env }), "gh rel");
	const calls = ghCalls(p);
	assert.ok(calls.length >= 2, `expected the hook to run gh alias list, observed ${JSON.stringify(calls)}`);
	assert.deepEqual(
		calls.filter((call) => call.wrong.length > 0 || call.args[0] !== "alias" || call.args[1] !== "list"),
		[],
		"every gh call is `alias list` with GH_TELEMETRY=false, DO_NOT_TRACK=1 and both update notifiers off",
	);
});

// ============================================================================
// R4: subagents stay out of releases
// ============================================================================

test("R4.1 the tool guard denies a subagent release plan, gh release and every git push", async () => {
	const p = project();
	const denied = [
		"aria release plan 0.3.0",
		"node /plugin/bin/aria.mjs release plan 0.3.0",
		"aria --root . release plan 0.3.0",
		"aria release \\\nplan 0.3.0",
		"gh release create v0.3.0 --verify-tag",
		"gh release edit v0.3.0 --title x",
		"gh release delete v0.3.0",
		"gh release upload v0.3.0 f.zip",
		"gh release download v0.3.0",
		"gh release new v0.3.0",
		"gh -R o/r release create v0.3.0",
		"gh release \\\ncreate v0.3.0",
		"git push",
		"git push origin HEAD",
		"git -C /tmp/repo push origin HEAD",
		"git -c color.ui=never push",
		"git \\\npush",
		"git -C /tmp/repo \\\n push",
		"git add -A && git commit -m x && git push",
		"cd /tmp/repo && git push",
		"timeout 60 git push",
		"bash -c 'git push'",
	];
	for (const agent of ["backend", "pr", "general-purpose"]) await guardAll(p, denied, true, { agent });
});

test("R4.1 reading releases stays open to a subagent, and everything to the Lead", async () => {
	const p = project();
	await guardAll(
		p,
		[
			"gh release view v0.3.0",
			"gh release list",
			"gh pr view 1",
			"git status",
			"git log --grep push",
			'git commit -m "fix git push gate"',
			'git commit -m "docs: gh release notes"',
			"aria release check",
			"aria release notes 0.3.0",
		],
		false,
		{ agent: "backend" },
	);
	await guardAll(p, ["git push", "gh release create v0.3.0 --verify-tag", "aria release plan 0.3.0"], false);
	await guardAll(p, ["git push"], true, { agent: "backend" });
});

const PREPARE = [
	"aria release prepare 0.4.0",
	"node bin/aria.mjs release prepare 0.4.0",
	"aria --root . release prepare 0.4.0",
	"aria release --json prepare 0.4.0",
	"cd /tmp/repo && aria release prepare 0.4.0",
	"aria release \\\nprepare 0.4.0",
	"bash -c 'aria release prepare 0.4.0'",
];

test("R4.2 while a task runs, a subagent cannot run release prepare", async () => {
	const p = project();
	startTask(p);
	for (const agent of ["backend", "controller", "pr"]) await guardAll(p, PREPARE, true, { agent });
});

test("R4.2 release check and notes, the Lead, and prepare without a task stay allowed", async () => {
	const p = project();
	await guardAll(p, ["aria release prepare 0.4.0"], false, { agent: "backend" });
	startTask(p);
	await guardAll(p, ["aria release check", "node bin/aria.mjs release notes 0.3.0"], false, { agent: "backend" });
	await guardAll(p, ["aria release prepare 0.4.0"], false);
	await guardAll(p, ["aria release prepare 0.4.0"], true, { agent: "backend" });
});

// ============================================================================
// R5.3 (the runtime half): no hidden network
// ============================================================================

// A `git` in front of the real one that logs each call's GIT_NO_LAZY_FETCH.
function gitSpy(p) {
	const real = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
	const dir = join(p.base, "spy");
	mkdirSync(dir);
	writeFile(dir, "git", '#!/bin/sh\nprintf \'%s %s\\n\' "${GIT_NO_LAZY_FETCH:-unset}" "$*" >> "$ARIA_GIT_LOG"\nexec ' + `"${real}" "$@"\n`);
	chmodSync(join(dir, "git"), 0o755);
	const log = join(p.base, "git.log");
	return {
		env: { PATH: `${dir}:${STUB_DIR}:${process.env.PATH}`, ARIA_GIT_LOG: log, GIT_NO_LAZY_FETCH: undefined },
		calls: () => {
			const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
			rmSync(log, { force: true });
			return lines;
		},
	};
}

test("R5.3 every hook runs git with GIT_NO_LAZY_FETCH=1", async () => {
	const p = project();
	const spy = gitSpy(p);
	const { env } = spy;
	const question = releaseQuestion(p.sha);
	const ask = (event, extra) => ({
		session_id: "s",
		tool_use_id: "toolu_spy",
		cwd: p.root,
		hook_event_name: event,
		tool_name: "AskUserQuestion",
		tool_input: { questions: [question] },
		...extra,
	});
	const runs = [
		["push-gate", PUSH_GATE, toolPayload("git push origin HEAD", { cwd: p.root })],
		["question-hook pre", QUESTION_HOOK, ask("PreToolUse")],
		[
			"question-hook post",
			QUESTION_HOOK,
			ask("PostToolUse", { tool_response: { questions: [question], answers: { [question.question]: question.options[0].label } } }),
		],
		["prompt-hook", PROMPT_HOOK, { hook_event_name: "UserPromptSubmit", prompt: "approve 0123456789ab", cwd: p.root }],
		["tool-guard", TOOL_GUARD, { hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "README.md" }, cwd: p.root }],
	];
	const wrong = [];
	for (const [name, file, payload] of runs) {
		await hook(p, file, payload, { env });
		const calls = spy.calls();
		if (calls.length === 0) wrong.push(`${name}: the spy saw no git call (fixture)`);
		wrong.push(...calls.filter((line) => !line.startsWith("1 ")).map((line) => `${name}: git ${line}`));
	}
	assert.deepEqual(wrong, [], "expected GIT_NO_LAZY_FETCH=1 on every git call of every hook");
});

test("R5.3 the only network lookup of the push gate is ls-remote, for gh release create", async () => {
	const p = project();
	await approve(p);
	const spy = gitSpy(p);
	const network = /(^| )(ls-remote|fetch|pull|clone|send-pack|push|remote (update|show))( |$)/;
	const lookups = () => spy.calls().filter((line) => network.test(line));
	for (const command of [
		"git push origin HEAD",
		tagPush(p.sha),
		`gh release edit ${TAG} --title x`,
		`gh release view ${TAG}`,
		"gh api repos/o/r/releases",
	]) {
		allowed(await gate(p, command, { env: spy.env }), command);
		// `worktree list` and `remote get-url` read local state only.
		assert.deepEqual(lookups(), [], `${command}: expected no network lookup`);
	}
	tagOnOrigin(p, TAG);
	allowed(await gate(p, `gh release create ${TAG} --verify-tag`, { env: spy.env }), "release create");
	const made = lookups();
	assert.ok(
		made.length > 0 && made.every((line) => / ls-remote .*origin/.test(line)),
		`expected only \`git ls-remote ... origin\` for release create, observed ${JSON.stringify(made)}`,
	);
	refused(await gate(p, "gh release create v9.9.9 --verify-tag"), "control: a tag that is not on the remote");
});
