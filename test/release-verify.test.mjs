// Spec 0003, R1: `aria release verify <version>`. Each test names the R#.# it
// proves.
//
// Everything is observed from outside: `aria` and the hooks run as processes,
// approvals are obtained by clicking the question `aria release plan` prints
// and are consumed by letting the push gate allow the exact tag push. Every
// repository, bare origin and config file is in a temporary directory; `gh` is
// a stub on PATH; no test reaches the network or reads the user's git or gh
// config.
//
// Pinned from the precedent of `release check` and `release plan`:
// `--json` prints `{ "ok": boolean, "findings": [string, ...] }`.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
	accessSync,
	chmodSync,
	constants,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const repoFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PUSH_GATE = repoFile("hooks/push-gate.mjs");
const QUESTION_HOOK = repoFile("hooks/question-hook.mjs");
const ARIA = repoFile("bin/aria.mjs");

const VERSION = "0.3.0";
const TAG = `v${VERSION}`;
const NOTES = "### Added\n\n- The release.\n- A second entry.";
const MARKER = "ARIA-STDERR-MARKER";
const SECRET = "ghp_fixturesecret123";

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

// State file: `{ releases: { <tag>: { isDraft, body } }, fail: null | { stderr,
// status } | "hang" }`. `alias list` and `release view` demand the environment
// of spec 0002 (R3.9), as design.md §1 step 5 requires.
const STUB_DIR = temporary("aria-gh-stub-");
writeFile(
	STUB_DIR,
	"gh",
	`#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const wanted = { GH_TELEMETRY: "false", DO_NOT_TRACK: "1", GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1" };
const wrong = Object.entries(wanted).filter(([key, value]) => process.env[key] !== value).map(([key]) => key);
const redirects = ["GH_REPO", "GH_HOST"].filter((key) => process.env[key] !== undefined);
appendFileSync(process.env.ARIA_GH_LOG, JSON.stringify({ args, wrong, redirects }) + "\\n");
const file = process.env.ARIA_GH_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const fail = (stderr, status = 1) => { process.stderr.write(stderr + "\\n"); process.exit(status); };
if (args[0] === "release" && args[1] === "create") {
	const notes = readFileSync(args[args.indexOf("--notes-file") + 1], "utf8");
	state.releases[args[2]] = { isDraft: false, body: notes };
	writeFileSync(file, JSON.stringify(state));
	process.exit(0);
}
if (wrong.length > 0) fail("gh stub: wrong environment: " + wrong.join(", "));
if (args[0] === "alias" && args[1] === "list") { process.stdout.write("co: pr checkout\\n"); process.exit(0); }
if (args[0] !== "release" || args[1] !== "view") fail("gh stub: unexpected command: gh " + args.join(" "));
const answer = () => {
	const release = state.releases[args[2]];
	if (!release) fail("release not found");
	process.stdout.write(JSON.stringify(release) + "\\n");
	process.exit(0);
};
if (state.fail === "hang") {
	// Answers well after the limit: a lookup with no limit gets a good release.
	setTimeout(answer, 100000);
} else if (state.fail) {
	fail(state.fail.stderr, state.fail.status);
} else answer();
`,
);
chmodSync(join(STUB_DIR, "gh"), 0o755);

// The real git, for the wrapper that records calls and for a PATH without gh.
function which(name) {
	for (const dir of process.env.PATH.split(delimiter)) {
		try {
			accessSync(join(dir, name), constants.X_OK);
			return join(dir, name);
		} catch {
			// Not in this directory.
		}
	}
	throw new Error(`${name} is not on PATH`);
}
const GIT = which("git");

// --- Projects -----------------------------------------------------------------

const changelog = (version, notes = NOTES) => `# Changelog

## Unreleased

## ${version} — 2026-01-03

${notes}

## 0.2.0 — 2026-01-02

- Older entry.
`;

const packageJson = (version) => `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`;

const defaultFiles = () => ({ "package.json": packageJson(VERSION), "CHANGELOG.md": changelog(VERSION) });

// `root` on `main`, also `origin/main` of a bare origin, holding `files`. Each
// project is built with git from nothing: no `.git` directory is ever copied
// or removed here, because `cpSync` of a new one failed at random with ENOENT.
function project(files = defaultFiles()) {
	const base = temporary("aria-verify-");
	const origin = join(base, "origin.git");
	// Already a repository on `main`; this project's files go on top.
	const root = createWorkspace();
	temporaries.push(root);
	for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "release files"]);
	mkdirSync(origin);
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
	const home = join(base, "home");
	mkdirSync(home);
	const p = {
		base,
		root,
		origin,
		home,
		global: join(home, ".gitconfig"),
		ghLog: join(base, "gh.log"),
		ghState: join(base, "gh-state.json"),
		sha: git(root, ["rev-parse", "HEAD"]),
		clicks: 0,
	};
	writeFileSync(p.global, "");
	writeFileSync(p.ghLog, "");
	writeFileSync(p.ghState, JSON.stringify({ releases: {}, fail: null }));
	return p;
}

function environment(p, extra = {}) {
	const env = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (!/^(GIT_|GH_|GITHUB_|CLAUDE_|DO_NOT_TRACK$|NODE_TEST_CONTEXT$)/.test(key)) env[key] = value;
	}
	const full = {
		...env,
		PATH: `${STUB_DIR}${delimiter}${process.env.PATH}`,
		HOME: p.home,
		XDG_CONFIG_HOME: join(p.home, ".config"),
		GH_CONFIG_DIR: join(p.home, ".config", "gh"),
		GIT_CONFIG_GLOBAL: p.global,
		GIT_CONFIG_NOSYSTEM: "1",
		CLAUDE_PROJECT_DIR: p.root,
		CLAUDE_CODE_ENTRYPOINT: "cli",
		ARIA_GH_LOG: p.ghLog,
		ARIA_GH_STATE: p.ghState,
		...extra,
	};
	for (const [key, value] of Object.entries(full)) if (value === undefined) delete full[key];
	return full;
}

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

const shown = (result) => `exit ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;

const aria = (p, args, env) => execute(process.execPath, [ARIA, ...args], { cwd: p.root, env: environment(p, env) });

async function ariaOk(p, args) {
	const result = await aria(p, args);
	assert.equal(result.status, 0, `expected \`aria ${args.join(" ")}\` to exit 0, observed ${shown(result)}`);
	return result;
}

const hook = (p, file, payload) =>
	execute(process.execPath, [file], { cwd: p.root, env: environment(p), input: JSON.stringify(payload) });

async function gateAllows(p, command) {
	const result = await hook(p, PUSH_GATE, {
		hook_event_name: "PreToolUse",
		tool_name: "Bash",
		tool_input: { command },
		cwd: p.root,
	});
	assert.equal(result.status, 0, `expected the push gate to allow "${command}", observed ${shown(result)}`);
}

function findQuestion(value) {
	if (!value || typeof value !== "object") return null;
	if (typeof value.question === "string" && Array.isArray(value.options)) return value;
	for (const child of Object.values(value)) {
		const found = findQuestion(child);
		if (found) return found;
	}
	return null;
}

// --- Approving and releasing ---------------------------------------------------

// `release plan`, then the owner's yes. The approval is not yet consumed.
async function approve(p, version = VERSION) {
	const result = await ariaOk(p, ["release", "plan", version, "--json"]);
	const question = findQuestion(JSON.parse(result.stdout));
	assert.ok(question, `expected a question object, observed ${result.stdout}`);
	const input = { questions: [question] };
	const common = {
		session_id: "session-1",
		transcript_path: "/tmp/t.jsonl",
		cwd: p.root,
		permission_mode: "default",
		tool_name: "AskUserQuestion",
		tool_use_id: `toolu_${++p.clicks}`,
		tool_input: input,
	};
	await hook(p, QUESTION_HOOK, { ...common, hook_event_name: "PreToolUse" });
	const post = await hook(p, QUESTION_HOOK, {
		...common,
		hook_event_name: "PostToolUse",
		tool_response: { questions: [question], answers: { [question.question]: question.options[0].label } },
	});
	assert.equal(post.status, 0, `the question hook must not fail, observed ${shown(post)}`);
}

// Approve the current commit and let the push gate consume the approval. The
// tag itself is not pushed.
async function consume(p, version = VERSION, tag = `v${version}`) {
	await approve(p, version);
	await gateAllows(p, `git push origin ${p.sha}:refs/tags/${tag}`);
}

const tagOnOrigin = (p, sha = p.sha, tag = TAG) => git(p.origin, ["update-ref", `refs/tags/${tag}`, sha]);

function ghState(p, change) {
	const state = JSON.parse(readFileSync(p.ghState, "utf8"));
	change(state);
	writeFileSync(p.ghState, JSON.stringify(state));
}

const publish = (p, release = {}, tag = TAG) =>
	ghState(p, (state) => (state.releases[tag] = { isDraft: false, body: NOTES, ...release }));

// A release that came out whole.
async function released(files) {
	const p = project(files);
	await consume(p);
	tagOnOrigin(p);
	publish(p);
	return p;
}

// Points the recorded, consumed approval at another commit. The question hook
// refuses to approve a commit whose files are wrong, so only an edited
// registry reaches R1.3 and R1.6 (the precedent: release-gate.test.mjs, R2.1).
function retarget(p, sha) {
	const file = join(p.root, ".git", "aria", "approval-events.jsonl");
	const text = readFileSync(file, "utf8");
	assert.ok(text.includes(p.sha), "fixture: the registry holds the approved commit");
	writeFileSync(file, text.replaceAll(p.sha, sha));
	tagOnOrigin(p, sha);
}

// --- Running verify -------------------------------------------------------------

const verify = (p, { version = VERSION, env, json = false } = {}) =>
	aria(p, ["release", "verify", version, ...(json ? ["--json"] : [])], env);

async function passes(p, label, options) {
	const result = await verify(p, options);
	assert.equal(result.status, 0, `${label}: expected \`release verify\` to exit 0, observed ${shown(result)}`);
	return result;
}

// Exit 1 and the findings of `--json`; `count` is how many there must be.
async function findingsOf(p, label, { count, ...options } = {}) {
	const result = await verify(p, { ...options, json: true });
	assert.equal(result.status, 1, `${label}: expected exit 1, observed ${shown(result)}`);
	let report;
	assert.doesNotThrow(() => (report = JSON.parse(result.stdout)), `${label}: expected JSON, observed ${shown(result)}`);
	assert.equal(report.ok, false, `${label}: expected "ok": false, observed ${result.stdout}`);
	assert.ok(Array.isArray(report.findings), `${label}: expected a "findings" array, observed ${result.stdout}`);
	if (count !== undefined) {
		assert.equal(report.findings.length, count, `${label}: expected ${count} finding(s), observed ${JSON.stringify(report.findings)}`);
	}
	return report.findings;
}

function names(finding, label, ...patterns) {
	for (const pattern of patterns) {
		assert.match(finding, pattern, `${label}: expected the finding to match ${pattern}, observed "${finding}"`);
	}
}

const TAG_NAME = /v0\.3\.0/;
const ABSENT = /not on the remote|is not on|does not exist|doesn't exist|not found|missing|absent|no tag|no release|there is no|is not there/i;
const TAG_MISSING = /tag[^;\n]{0,60}(is not on|not on the remote|does not exist|not found|missing|absent)|no (such )?tag/i;
// "gh ... not found" is about the program, not the release.
const RELEASE_MISSING = /release(?! view)(?:(?!\bgh\b)[^;\n]){0,60}(does not exist|is missing|not found|is absent)|no (github )?release (for|named|exists)/i;
const FAILED = /cannot|could not|can't|unable|fail|did not|timed? ?out|time limit|no answer|not installed|error/i;

const ghCalls = (p) =>
	readFileSync(p.ghLog, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
const releaseViews = (p) => ghCalls(p).filter(({ args }) => args[0] === "release" && args[1] === "view");

// Every test has its own repository, origin, git config and stub state, so they
// run concurrently.
describe("aria release verify", { concurrency: 8 }, () => {
// ============================================================================
// R1.1
// ============================================================================

test("R1.1: check, prepare, merge, plan, click, tag push, release and verify exit 0", async () => {
	const p = project({
		"package.json": packageJson("0.2.0"),
		"CHANGELOG.md": `# Changelog\n\n## Unreleased\n\n${NOTES}\n\n## 0.2.0 — 2026-01-02\n\n- Older entry.\n`,
	});
	await ariaOk(p, ["release", "check"]);
	git(p.root, ["checkout", "-q", "-b", `release/${VERSION}`]);
	await ariaOk(p, ["release", "prepare", VERSION]);
	git(p.root, ["commit", "-q", "-am", `release ${VERSION}`]);
	git(p.root, ["push", "-q", "origin", `release/${VERSION}`]);
	// The owner's merge.
	git(p.root, ["checkout", "-q", "main"]);
	git(p.root, ["merge", "-q", "--no-ff", "-m", "merge the release", `release/${VERSION}`]);
	git(p.root, ["push", "-q", "origin", "main"]);
	git(p.root, ["fetch", "-q", "origin"]);
	p.sha = git(p.root, ["rev-parse", "HEAD"]);

	await consume(p);
	git(p.root, ["push", "-q", "origin", `${p.sha}:refs/tags/${TAG}`]);
	const notes = await ariaOk(p, ["release", "notes", VERSION]);
	const file = join(p.base, "notes.md");
	writeFileSync(file, notes.stdout);
	const create = `gh release create ${TAG} --verify-tag --title ${TAG} --notes-file ${file}`;
	await gateAllows(p, create);
	const made = await execute(join(STUB_DIR, "gh"), create.split(" ").slice(1), { cwd: p.root, env: environment(p) });
	assert.equal(made.status, 0, `the stub release failed: ${shown(made)}`);

	await passes(p, "the whole sequence");
	assert.equal(releaseViews(p).length, 1, `expected one \`gh release view\`, observed ${JSON.stringify(ghCalls(p))}`);
	const report = JSON.parse((await passes(p, "with --json", { json: true })).stdout);
	assert.deepEqual({ ok: report.ok, findings: report.findings }, { ok: true, findings: [] });
});

// ============================================================================
// R1.2
// ============================================================================

test("R1.2: no approval in the registry is a finding about the approval", async () => {
	const p = project();
	tagOnOrigin(p);
	publish(p);
	const [finding] = await findingsOf(p, "no approval", { count: 1 });
	names(finding, "no approval", /approv/i);
});

test("R1.2: an approval that was not consumed is a finding about the approval", async () => {
	const p = project();
	await approve(p);
	tagOnOrigin(p);
	publish(p);
	const [finding] = await findingsOf(p, "approval not consumed", { count: 1 });
	names(finding, "approval not consumed", /approv/i);
});

test("R1.2: a consumed approval of another version does not count", async () => {
	const p = project();
	await consume(p);
	commitAndPush(p, { "package.json": packageJson("0.4.0"), "CHANGELOG.md": changelog("0.4.0") });
	tagOnOrigin(p, p.sha, "v0.4.0");
	publish(p, {}, "v0.4.0");
	const [finding] = await findingsOf(p, "approval of 0.3.0 only", { version: "0.4.0", count: 1 });
	names(finding, "approval of 0.3.0 only", /approv/i);
});

test("R1.2: a tag that is not on the remote is named as missing, even if it exists locally", async () => {
	const p = project();
	await consume(p);
	publish(p);
	git(p.root, ["tag", TAG]);
	// Another ref that ends in the tag's name is not the tag.
	tagOnOrigin(p, p.sha, `old/${TAG}`);
	const [finding] = await findingsOf(p, "missing tag", { count: 1 });
	names(finding, "missing tag", TAG_NAME, /tag/i, ABSENT);
});

test("R1.2: a tag at another commit is a finding about the commit", async () => {
	const p = project();
	const other = p.sha;
	commitAndPush(p, { "src/lib/new.txt": "new\n" });
	await consume(p);
	tagOnOrigin(p, other);
	publish(p);
	const [finding] = await findingsOf(p, "tag at another commit", { count: 1 });
	names(finding, "tag at another commit", TAG_NAME, /commit/i);
	assert.doesNotMatch(finding, TAG_MISSING, `a tag that is there is not missing, observed "${finding}"`);
});

test("R1.2: an annotated tag at the approved commit is a finding", async () => {
	const p = project();
	await consume(p);
	publish(p);
	git(p.origin, ["tag", "-a", "-m", "annotated", TAG, p.sha]);
	const [finding] = await findingsOf(p, "annotated tag", { count: 1 });
	names(finding, "annotated tag", TAG_NAME, /annotated|commit/i);
	assert.doesNotMatch(finding, TAG_MISSING, `an annotated tag is not missing, observed "${finding}"`);
});

test("R1.2: of two consumed approvals of a version only the newest counts", async () => {
	const p = project();
	const first = p.sha;
	await consume(p);
	const second = commitAndPush(p, { "src/lib/new.txt": "new\n" });
	await consume(p);
	publish(p);
	tagOnOrigin(p, first);
	const [finding] = await findingsOf(p, "tag at the older approved commit", { count: 1 });
	names(finding, "tag at the older approved commit", TAG_NAME, /commit/i);
	tagOnOrigin(p, second);
	await passes(p, "tag at the newest approved commit");
});

test("R1.2: a newer approval that was not consumed does not replace the consumed one", async () => {
	const p = await released();
	commitAndPush(p, { "src/lib/new.txt": "new\n" });
	git(p.origin, ["update-ref", "-d", `refs/tags/${TAG}`]);
	const consumed = git(p.root, ["rev-parse", "HEAD~1"]);
	await approve(p);
	tagOnOrigin(p, consumed);
	await passes(p, "tag at the consumed commit, a newer unconsumed approval elsewhere");
});

// ============================================================================
// R1.3, R1.6
// ============================================================================

test("R1.3: a version file at the approved commit that holds another version is named", async () => {
	const p = await released();
	const bad = commitAndPush(p, { "package.json": packageJson("0.2.9") });
	p.sha = git(p.root, ["rev-parse", "HEAD~1"]);
	retarget(p, bad);
	// The working tree is right again; only the approved commit is wrong.
	writeFile(p.root, "package.json", packageJson(VERSION));
	const [finding] = await findingsOf(p, "package.json 0.2.9 at the commit", { count: 1 });
	names(finding, "package.json 0.2.9 at the commit", /package\.json/);
});

test("R1.3: the second of two version files is checked and named", async () => {
	const config = JSON.parse(git(project().root, ["show", "HEAD:aria.config.json"]));
	config.release = { versionFiles: ["package.json", "plugin.json"] };
	const p = await released({
		"aria.config.json": `${JSON.stringify(config, null, 2)}\n`,
		"package.json": packageJson(VERSION),
		"plugin.json": packageJson(VERSION),
		"CHANGELOG.md": changelog(VERSION),
	});
	const bad = commitAndPush(p, { "plugin.json": packageJson("0.2.9") });
	p.sha = git(p.root, ["rev-parse", "HEAD~1"]);
	retarget(p, bad);
	const [finding] = await findingsOf(p, "plugin.json 0.2.9", { count: 1 });
	names(finding, "plugin.json 0.2.9", /plugin\.json/);
});

test("R1.6: the config, version file and CHANGELOG are read at the approved commit, not the working tree or HEAD", async () => {
	const config = JSON.parse(git(project().root, ["show", "HEAD:aria.config.json"]));
	config.release = { tagPrefix: "rel-" };
	const p = project({
		"aria.config.json": `${JSON.stringify(config, null, 2)}\n`,
		"package.json": packageJson(VERSION),
		"CHANGELOG.md": changelog(VERSION),
	});
	const tag = `rel-${VERSION}`;
	await consume(p, VERSION, tag);
	tagOnOrigin(p, p.sha, tag);
	publish(p, {}, tag);
	await passes(p, "a release with the tag prefix rel-");

	const changed = { ...config, release: { tagPrefix: "x", versionFiles: ["gone.json"] } };
	const later = {
		"aria.config.json": `${JSON.stringify(changed, null, 2)}\n`,
		"package.json": packageJson("9.9.9"),
		"CHANGELOG.md": changelog(VERSION, "- Rewritten after the release."),
	};
	commitAndPush(p, later);
	await passes(p, "a later commit changed all three");
	for (const path of Object.keys(later)) writeFile(p.root, path, "not json, not a changelog\n");
	await passes(p, "the working tree changed all three");
});

test("R1.6: replace refs are not read", async () => {
	const p = await released();
	const approved = p.sha;
	writeFile(p.root, "package.json", packageJson("0.2.9"));
	git(p.root, ["commit", "-q", "-am", "replacement"]);
	git(p.root, ["replace", approved, git(p.root, ["rev-parse", "HEAD"])]);
	await passes(p, "a replace ref over the approved commit");
});

test("R1.6: a file that cannot be read at the approved commit is a finding that names it", async () => {
	for (const [path, content] of [
		["aria.config.json", "not json\n"],
		["aria.config.json", null],
		["package.json", null],
		["CHANGELOG.md", null],
	]) {
		const label = `${path} ${content === null ? "absent" : "invalid"} at the commit`;
		const p = await released();
		const approved = p.sha;
		const before = readFileSync(join(p.root, path), "utf8");
		const bad = commitAndPush(p, { [path]: content });
		writeFile(p.root, path, before);
		p.sha = approved;
		retarget(p, bad);
		const findings = await findingsOf(p, label);
		assert.ok(
			findings.some((finding) => finding.includes(path)),
			`${label}: expected a finding naming ${path}, observed ${JSON.stringify(findings)}`,
		);
	}
});

test("R1.6: an object that is not here is a finding that names the file, not a crash", async () => {
	const p = await released();
	const oid = git(p.root, ["rev-parse", "HEAD:CHANGELOG.md"]);
	rmSync(join(p.root, ".git", "objects", oid.slice(0, 2), oid.slice(2)), { force: true });
	const findings = await findingsOf(p, "CHANGELOG.md object missing");
	assert.ok(
		findings.some((finding) => finding.includes("CHANGELOG.md")),
		`expected a finding naming CHANGELOG.md, observed ${JSON.stringify(findings)}`,
	);
});

// ============================================================================
// R1.4, R1.5
// ============================================================================

test("R1.4: a release that does not exist is a finding", async () => {
	const p = await released();
	ghState(p, (state) => delete state.releases[TAG]);
	const [finding] = await findingsOf(p, "no release", { count: 1 });
	names(finding, "no release", /release/i, ABSENT);
});

test("R1.4: a draft release is a finding even with the right body", async () => {
	const p = await released();
	publish(p, { isDraft: true });
	const [finding] = await findingsOf(p, "draft", { count: 1 });
	names(finding, "draft", /release|draft/i);
});

test("R1.4: a body that differs beyond surrounding whitespace is a finding", async () => {
	const p = await released();
	for (const [label, body] of [
		["an added line", `${NOTES}\n- Added by hand.`],
		["a removed line", "### Added\n\n- The release."],
		["whitespace inside changed", NOTES.replace("\n\n", "\n")],
		["empty", ""],
		["the heading of the section added", `## ${VERSION} — 2026-01-03\n\n${NOTES}`],
	]) {
		publish(p, { body });
		const [finding] = await findingsOf(p, label, { count: 1 });
		names(finding, label, /release|body|notes/i);
	}
});

test("R1.4: a body that differs only in surrounding whitespace passes", async () => {
	const p = await released();
	publish(p, { body: `\n\n  ${NOTES}\n\n\n` });
	await passes(p, "surrounding whitespace");
});

test("R1.5: two broken conditions give two findings, both listed, and exit 1", async () => {
	const p = project();
	await consume(p);
	publish(p, { body: "edited" });
	const findings = await findingsOf(p, "missing tag and edited body", { count: 2 });
	assert.ok(findings.some((f) => TAG_MISSING.test(f)), `no finding for the tag: ${JSON.stringify(findings)}`);
	assert.ok(findings.some((f) => /release|body|notes/i.test(f) && !TAG_MISSING.test(f)), `no finding for the body: ${JSON.stringify(findings)}`);
	const text = await verify(p);
	assert.equal(text.status, 1, `expected exit 1, observed ${shown(text)}`);
	for (const finding of findings) {
		assert.ok(text.stdout.includes(finding), `the text output should list "${finding}", observed ${shown(text)}`);
	}
});

// ============================================================================
// R1.7
// ============================================================================

// Neither form of the output holds stderr text or the remote's URL.
async function noLeak(p, label, forbidden, env) {
	for (const json of [false, true]) {
		const result = await verify(p, { env, json });
		const output = `${result.stdout}\n${result.stderr}`;
		for (const text of forbidden) {
			assert.ok(!output.includes(text), `${label}${json ? " (--json)" : ""}: the output holds "${text}": ${shown(result)}`);
		}
	}
}

test("R1.7: an unreachable origin is a failed tag lookup, not a missing tag, and its URL is not printed", async () => {
	const p = await released();
	const url = join(p.base, `x-access-token:${SECRET}@host`, "missing.git");
	git(p.root, ["remote", "set-url", "origin", url]);
	const [finding] = await findingsOf(p, "unreachable origin", { count: 1 });
	names(finding, "unreachable origin", /ls-remote|tag/i, FAILED);
	assert.doesNotMatch(finding, TAG_MISSING, `a failed lookup must not report a missing tag: "${finding}"`);
	await noLeak(p, "unreachable origin", [SECRET, url, "fatal:", "does not appear to be a git repository"]);
});

test("R1.7: a gh failure is a failed release lookup, not a missing release, and its stderr is not printed", async () => {
	const p = await released();
	for (const [label, status, stderr] of [
		["not authenticated", 4, `To get started with GitHub CLI, please run: gh auth login ${MARKER}`],
		["bad credentials", 1, `HTTP 401: Bad credentials (https://x:${SECRET}@api.github.com/) ${MARKER}`],
		["network", 1, `error connecting to api.github.com ${MARKER}`],
		["a 404 that is not the release", 1, `HTTP 404: Not Found (https://api.github.com/repos/o/r) ${MARKER}`],
	]) {
		ghState(p, (state) => (state.fail = { status, stderr }));
		const [finding] = await findingsOf(p, label, { count: 1 });
		names(finding, label, /gh|release/i, FAILED);
		assert.doesNotMatch(finding, RELEASE_MISSING, `${label}: a failed lookup must not report a missing release: "${finding}"`);
		await noLeak(p, label, [MARKER, SECRET, p.origin]);
	}
});

test("R1.7: no gh on PATH is a failed release lookup", async () => {
	const p = await released();
	const bin = temporary("aria-no-gh-");
	symlinkSync(GIT, join(bin, "git"));
	const [finding] = await findingsOf(p, "no gh", { count: 1, env: { PATH: bin } });
	names(finding, "no gh", /\bgh\b/, FAILED);
	assert.doesNotMatch(finding, RELEASE_MISSING, `a missing gh must not report a missing release: "${finding}"`);
});

// Waits for the command's own limit (30 s in design.md §1); the stub answers
// with a good release after 100 s, so a lookup with no limit passes and fails
// this test.
test("R1.7: a gh that does not answer within the limit is a failed release lookup", { timeout: 150_000 }, async () => {
	const p = await released();
	ghState(p, (state) => (state.fail = "hang"));
	const [finding] = await findingsOf(p, "gh hangs", { count: 1 });
	names(finding, "gh hangs", /gh|release/i, FAILED);
	assert.doesNotMatch(finding, RELEASE_MISSING, `a time limit must not report a missing release: "${finding}"`);
});

// ============================================================================
// R1.8
// ============================================================================

test("R1.8: a version that is not MAJOR.MINOR.PATCH is refused before any lookup", async () => {
	const p = await released();
	const bin = temporary("aria-git-log-");
	const log = join(bin, "git.log");
	writeFileSync(log, "");
	writeFile(bin, "git", `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexec "${GIT}" "$@"\n`);
	chmodSync(join(bin, "git"), 0o755);
	const env = { PATH: `${bin}${delimiter}${STUB_DIR}${delimiter}${process.env.PATH}` };
	writeFileSync(p.ghLog, "");
	for (const version of ["0.3", "v0.3.0", "0.3.0-rc.1", "0.3.0+build", "00.3.0", "0.3.0.0", " 0.3.0", "latest"]) {
		const result = await verify(p, { version, env });
		assert.equal(result.status, 1, `"${version}": expected exit 1, observed ${shown(result)}`);
		assert.match(`${result.stdout}${result.stderr}`, /MAJOR\.MINOR\.PATCH/, `"${version}": ${shown(result)}`);
	}
	assert.deepEqual(ghCalls(p), [], "gh was called for a refused version");
	const lookups = readFileSync(log, "utf8").split("\n").filter((line) => /\bls-remote\b/.test(line));
	assert.deepEqual(lookups, [], "git ls-remote ran for a refused version");
});

// ============================================================================
// R1.9
// ============================================================================

// Sets exactly these `gh-resolved` values.
function resolved(p, values) {
	for (const remote of ["origin", "upstream"]) {
		try {
			git(p.root, ["config", "--unset-all", `remote.${remote}.gh-resolved`]);
		} catch {
			// It was not set.
		}
	}
	for (const [remote, value] of Object.entries(values)) git(p.root, ["config", `remote.${remote}.gh-resolved`, value]);
}

async function defaultCase(p, label, values, ok, env) {
	resolved(p, values);
	writeFileSync(p.ghLog, "");
	if (ok) {
		await passes(p, label, { env });
		assert.equal(releaseViews(p).length, 1, `${label}: the release should be read, observed ${JSON.stringify(ghCalls(p))}`);
		return;
	}
	const [finding] = await findingsOf(p, label, { count: 1, env });
	names(finding, label, /gh repo set-default/);
	assert.deepEqual(releaseViews(p), [], `${label}: the release must not be read`);
}

test("R1.9: with origin as the only remote, gh-resolved is unset or base", async () => {
	const p = await released();
	await defaultCase(p, "unmarked", {}, true);
	await defaultCase(p, "base", { origin: "base" }, true);
	await defaultCase(p, "another repository", { origin: "parent/repo" }, false);
});

test("R1.9: with another remote, only origin marked base passes", async () => {
	const p = await released();
	git(p.root, ["remote", "add", "upstream", join(p.base, "upstream.git")]);
	await defaultCase(p, "origin marked", { origin: "base" }, true);
	await defaultCase(p, "upstream marked", { upstream: "base" }, false);
	await defaultCase(p, "both marked", { origin: "base", upstream: "base" }, false);
	await defaultCase(p, "none marked", {}, false);
	await defaultCase(p, "upstream marked with a repository", { origin: "base", upstream: "owner/repo" }, false);
	await defaultCase(p, "origin marked with another repository", { origin: "parent/repo" }, false);
});

test("R1.9, R1.7: a finding about gh's default repository holds no remote URL", async () => {
	const p = await released();
	const url = `https://x-access-token:${SECRET}@example.invalid/o/r.git`;
	git(p.root, ["remote", "add", "upstream", url]);
	await defaultCase(p, "none marked", {}, false);
	await noLeak(p, "a second remote with a credential in its URL", [SECRET, url]);
});

test("R1.9: remotes and gh-resolved of the user's global git config count", async () => {
	const p = await released();
	// Only the temporary global config of this test, never the user's.
	const upstream = (mark) =>
		`[remote "upstream"]\n\turl = ${join(p.base, "upstream.git")}\n${mark ? `\tgh-resolved = ${mark}\n` : ""}`;
	const originMark = `[remote "origin"]\n\tgh-resolved = parent/repo\n`;
	for (const [label, global, local, ok] of [
		["a second remote and its mark only in the global config", upstream("base"), {}, false],
		["a second remote only in the global config, none marked", upstream(), {}, false],
		["origin marked, a global second remote marked too", upstream("base"), { origin: "base" }, false],
		["origin marked with another repository only in the global config", originMark, {}, false],
		["origin marked, a global second remote unmarked", upstream(), { origin: "base" }, true],
	]) {
		writeFileSync(p.global, global);
		await defaultCase(p, label, local, ok);
	}
});

// SEC-0003-P18: the effective config is what git itself reads, not a file at a
// known path.
test("R1.9: a second remote marked only in the file GIT_CONFIG_GLOBAL names, not $HOME/.gitconfig, counts", async () => {
	const p = await released();
	const elsewhere = join(p.base, "elsewhere.gitconfig");
	writeFileSync(elsewhere, `[remote "upstream"]\n\turl = ${join(p.base, "upstream.git")}\n\tgh-resolved = base\n`);
	assert.equal(readFileSync(p.global, "utf8"), "", "fixture: $HOME/.gitconfig defines nothing");
	const env = { GIT_CONFIG_GLOBAL: elsewhere };
	await defaultCase(p, "control: origin marked, the other file not named", { origin: "base" }, true);
	await defaultCase(p, "origin marked, a second remote marked in the named file", { origin: "base" }, false, env);
	await defaultCase(p, "origin unmarked, a second remote marked in the named file", {}, false, env);
});

test("R1.9: a second remote and its mark given only by GIT_CONFIG_COUNT, KEY_n and VALUE_n count", async () => {
	const p = await released();
	const env = {
		GIT_CONFIG_COUNT: "2",
		GIT_CONFIG_KEY_0: "remote.upstream.url",
		GIT_CONFIG_VALUE_0: join(p.base, "upstream.git"),
		GIT_CONFIG_KEY_1: "remote.upstream.gh-resolved",
		GIT_CONFIG_VALUE_1: "base",
	};
	const seen = await execute(GIT, ["config", "--get", "remote.upstream.gh-resolved"], { cwd: p.root, env: environment(p, env) });
	assert.equal(seen.stdout.trim(), "base", `fixture: expected git to see the mark from the environment, observed ${shown(seen)}`);
	await defaultCase(p, "control: origin marked, no variables", { origin: "base" }, true);
	await defaultCase(p, "origin marked, a second remote marked by the environment", { origin: "base" }, false, env);
	await defaultCase(p, "origin unmarked, a second remote marked by the environment", {}, false, env);
});

test("R1.9: a git config that cannot be read is a finding that names the read, and git's stderr is not printed", async () => {
	const p = await released();
	// Broken only now: every git command and hook of the fixture has run.
	const url = `https://x-access-token:${SECRET}@example.invalid/o/r.git`;
	writeFileSync(p.global, `[remote "upstream"\n\turl = ${url}\n# ${MARKER}\n`);
	const broken = await execute(GIT, ["config", "--list"], { cwd: p.root, env: environment(p) });
	assert.notEqual(broken.status, 0, `fixture: expected git to refuse the global config, observed ${shown(broken)}`);
	writeFileSync(p.ghLog, "");
	const findings = await findingsOf(p, "malformed global config");
	assert.ok(
		findings.some((finding) => /git (config|remote)|git configuration/i.test(finding) && FAILED.test(finding)),
		`expected a finding naming the failed read of the git config, observed ${JSON.stringify(findings)}`,
	);
	await noLeak(p, "malformed global config", ["fatal:", "bad config", p.home, SECRET, MARKER]);
	assert.deepEqual(releaseViews(p), [], "the release must not be read when the git config cannot be read");
});

test("R1.9: GH_REPO and GH_HOST of the environment do not reach gh (design.md §1, step 5)", async () => {
	const p = await released();
	writeFileSync(p.ghLog, "");
	await passes(p, "GH_REPO and GH_HOST set", { env: { GH_REPO: "other/repo", GH_HOST: "other.example" } });
	const views = releaseViews(p);
	assert.equal(views.length, 1, `expected one release view, observed ${JSON.stringify(ghCalls(p))}`);
	assert.deepEqual(views[0].redirects, [], "gh saw variables that redirect it");
});
}); // describe
