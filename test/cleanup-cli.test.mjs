// `aria cleanup`: lists the local assets the plugin duplicates and removes
// only what the owner confirmed and git can restore. Spec 0019, R3.1 to R4.11.
//
// Every case runs against a repository under os.tmpdir(), always through the
// working directory (`cwd`), never through `--root`, except R4.11 where
// `--root` is the very thing under test. This repository is the plugin root
// and is never the target: the `after` hook proves it was left untouched.
// Every git and file operation on fixture names goes through `execFileSync`
// or `fs`, never a shell string.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	linkSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { main } from "../bin/aria.mjs";
import { git } from "./helpers/workspace.mjs";

const PLUGIN_ROOT = join(import.meta.dirname, "..");
const PLAIN = { env: {}, isTTY: false, platform: "darwin" };

// --- This repository must come out of the suite as it went in --------------------------------
// The verification snapshot of `aria run accept` is not a git work tree: there
// only the SHA-256 and the listings are compared and git is never called (not
// even at load).

const sha256 = (path) => (existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null);
const THIS_IS_A_WORK_TREE = existsSync(join(PLUGIN_ROOT, ".git"));
const thisStatus = () => execFileSync("git", ["status", "--porcelain", "--ignored"], { cwd: PLUGIN_ROOT, encoding: "utf8" });

function listTree(dir, base = dir, out = []) {
	let names;
	try {
		names = readdirSync(dir).sort();
	} catch {
		return out;
	}
	for (const name of names) {
		const path = join(dir, name);
		out.push(path.slice(base.length));
		if (lstatSync(path).isDirectory()) listTree(path, base, out);
	}
	return out;
}

const runIds = () => {
	try {
		return readdirSync(join(PLUGIN_ROOT, ".aria", "runs")).sort();
	} catch {
		return [];
	}
};

const thisState = () => ({
	settings: sha256(join(PLUGIN_ROOT, ".claude", "settings.json")),
	claudeDir: listTree(join(PLUGIN_ROOT, ".claude")),
	runs: runIds(),
});
const THIS_BEFORE = thisState();
const THIS_STATUS_BEFORE = THIS_IS_A_WORK_TREE ? thisStatus() : null;

after(() => {
	assert.deepEqual(thisState(), THIS_BEFORE, "this repository's .claude/ or run ids changed");
	if (THIS_IS_A_WORK_TREE) assert.equal(thisStatus(), THIS_STATUS_BEFORE, "this repository's git status changed");
	const stray = execFileSync("find", [PLUGIN_ROOT, "-name", "pwned", "-not", "-path", "*/node_modules/*"], { encoding: "utf8" });
	assert.equal(stray.trim(), "", "a file named pwned exists in this repository");
});

// --- Fixture ---------------------------------------------------------------------------------

const OLD = "old-guard.mjs";
const SECRET = "secret-scan.sh";
const SHARED = "shared-guard.mjs";
const MATCHER = "matcher-guard.mjs";
const PLUGIN_MATCHER = "Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__.*";
const ID = /^(hooks|skills|agents|workflows|scripts|other):[0-9a-f]{12}$/;

const script = (name) => ({
	type: "command",
	command: name.endsWith(".sh") ? `bash "$CLAUDE_PROJECT_DIR/scripts/${name}"` : `node "$CLAUDE_PROJECT_DIR/scripts/${name}"`,
});

const baseSettings = () => ({
	permissions: { allow: ["Bash(ls:*)"] },
	hooks: {
		PreToolUse: [
			{ matcher: "Bash", hooks: [script(OLD), script(SECRET)] },
			{ matcher: "Bash", hooks: [script(SHARED)] },
			{ matcher: "Write|Edit", hooks: [script(SHARED)] },
			{ matcher: PLUGIN_MATCHER, hooks: [script(MATCHER)] },
		],
		Notification: [{ hooks: [{ type: "command", command: "echo notified" }] }],
		Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }],
	},
});

const baseConfig = () => ({
	version: 1,
	agents: {
		backend: { mode: "write", category: "implementation", allowedPaths: ["src/**"], defaultVerification: ["npm test"] },
		test: { mode: "write", category: "test", allowedPaths: ["e2e/**"], defaultVerification: ["npm test"] },
		security: { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] },
	},
});

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const baseFiles = () => ({
	"aria.config.json": json(baseConfig()),
	"agents.config.json": json({ version: 1, agents: {} }),
	".gitignore": ".aria/\n.env\n.claude/settings.local.json\n",
	"package.json": `{\n  "scripts": {\n    "guard": "node scripts/${OLD}"\n  }\n}\n`,
	"specs/0001-x/design.md": `The guard lives in scripts/${OLD}.\n`,
	[`scripts/${OLD}`]: "console.log('old');\n",
	[`scripts/${SECRET}`]: "echo scan\n",
	[`scripts/${SHARED}`]: "console.log('shared');\n",
	[`scripts/${MATCHER}`]: "console.log('matcher');\n",
	".github/CODEOWNERS": "* @owner\n",
	".claude/settings.json": json(baseSettings()),
	".claude/notes.md": `Run scripts/${OLD} before a push.\n`,
	".claude/workflows/old-plan.js": `run("scripts/${OLD}");\n`,
	".claude/workflows/x$(touch pwned).js": `run("scripts/${OLD}");\n`,
	".claude/skills/spec/SKILL.md": "# spec\n",
	".claude/skills/spec/.env": "SECRET=1\n",
	".claude/skills/spec/helper.md": `scripts/${OLD}\n`,
	".claude/skills/retro/SKILL.md": "# retro\n",
	".claude/skills/security/SKILL.md": `# security\nscripts/${OLD}\n`,
	".claude/skills/frontend/SKILL.md": "# frontend\n",
	".claude/agents/controller.md": "# controller\n",
	".claude/agents/backend.md": `# backend\nscripts/${OLD}\n`,
	".claude/agents/extra.md": "# extra\n",
});

// A repository `repo` inside a container, plus a sibling `outside`. `files`
// overrides or adds entries (a string, `{ link }` for a symbolic link, `null`
// to leave one out); `before` runs before the commit; `after` runs once it is
// done. Nothing runs git after `config` is set but the CLI under test.
function fixture(t, { files = {}, before, after: afterCommit, config = [] } = {}) {
	const container = realpathSync(mkdtempSync(join(tmpdir(), "aria-cleanup-")));
	t.after(() => {
		try {
			const stray = execFileSync("find", [container, "-name", "pwned"], { encoding: "utf8" });
			assert.equal(stray.trim(), "", "a file named pwned exists after the test");
		} finally {
			rmSync(container, { recursive: true, force: true });
		}
	});
	const root = join(container, "repo");
	const outside = join(container, "outside");
	mkdirSync(root);
	mkdirSync(outside);
	writeFileSync(join(outside, "target.txt"), "outside\n");
	git(root, ["init", "-q", "-b", "main"]);
	const all = { ...baseFiles(), ...files };
	for (const [path, body] of Object.entries(all)) {
		if (body === null) continue;
		mkdirSync(dirname(join(root, path)), { recursive: true });
		if (typeof body === "object") symlinkSync(body.link, join(root, path));
		else writeFileSync(join(root, path), body);
	}
	before?.({ root, outside, container });
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "fixture"]);
	afterCommit?.({ root, outside, container });
	for (const [key, value] of config) git(root, ["config", key, value]);
	return { container, root, outside };
}

function aria(argv, cwd) {
	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const code = main(argv, out, { cwd, pluginRoot: PLUGIN_ROOT, terminal: PLAIN });
	return {
		code,
		stdout: stdout.join("\n"),
		stderr: stderr.join("\n"),
		text: `${stdout.join("\n")}\n${stderr.join("\n")}`,
		json: () => JSON.parse(stdout.join("\n")),
	};
}

const list = (root) => {
	const result = aria(["cleanup", "--dry-run", "--json"], root);
	assert.equal(result.code, 0, result.text);
	return result.json();
};
const remove = (root, ids, extra = []) => aria(["cleanup", "--remove", ...ids, ...extra], root);
const byPath = (output, path, category) =>
	output.candidates.find((c) => c.path.replace(/\/$/, "") === path && (category === undefined || c.category === category));
const hookWith = (output, needle) => output.candidates.find((c) => c.category === "hooks" && c.command.includes(needle));
const need = (candidate, what) => {
	assert.ok(candidate, `candidate expected: ${what}`);
	return candidate;
};

// Every entry under `dir` with its kind and bytes (or link target), ignoring
// git's own directory.
function snapshot(dir, base = dir, out = {}) {
	for (const name of readdirSync(dir).sort()) {
		const path = join(dir, name);
		const key = path.slice(base.length);
		if (key === "/repo/.git") continue;
		const stat = lstatSync(path);
		if (stat.isSymbolicLink()) out[key] = `link:${readlinkSync(path)}`;
		else if (stat.isDirectory()) {
			out[key] = "dir";
			snapshot(path, base, out);
		} else out[key] = `file:${readFileSync(path).toString("base64")}`;
	}
	return out;
}

// The index digest first: a plain `git status` would refresh the index.
const indexDigest = (root) => sha256(join(root, ".git", "index"));
const gitRead = (root, args) =>
	execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
		cwd: root,
		encoding: "utf8",
		env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
	});
const porcelain = (root) => gitRead(root, ["status", "--porcelain"]);

function assertRefused(container, root, argv, mention) {
	const before = snapshot(container);
	const result = aria(argv, root);
	assert.equal(result.code, 1, result.text);
	assert.deepEqual(snapshot(container), before, "a refusal must leave the tree unchanged");
	if (mention) assert.ok(result.text.includes(mention), `output should name ${mention}: ${result.text}`);
	return result;
}

function writeRun(root, id, state, { raw } = {}) {
	const dir = join(root, ".aria", "runs", id);
	mkdirSync(dir, { recursive: true });
	if (state === undefined) return;
	writeFileSync(join(dir, "manifest.json"), raw ?? JSON.stringify({ run_id: id, state }));
}

const RUN = "20261215T120000Z-0a1b2c";

// --- R3: the list ----------------------------------------------------------------------------

test("0019 R3.1: --dry-run --json prints { ok, candidates, references, warnings } and writes nothing", (t) => {
	const { container, root } = fixture(t);
	const before = snapshot(container);
	const digest = indexDigest(root);
	const status = porcelain(root);
	const result = aria(["cleanup", "--dry-run", "--json"], root);
	assert.equal(result.code, 0, result.text);
	const output = result.json();
	assert.deepEqual(Object.keys(output).sort(), ["candidates", "ok", "references", "warnings"]);
	assert.equal(output.ok, true);
	assert.ok(Array.isArray(output.references) && Array.isArray(output.warnings));
	assert.ok(output.candidates.length > 0);
	const categories = new Set(["hooks", "skills", "agents", "workflows", "scripts", "other"]);
	for (const candidate of output.candidates) {
		for (const key of ["id", "category", "path", "reason", "selected", "blocked"]) {
			assert.ok(key in candidate, `candidate lacks ${key}: ${JSON.stringify(candidate)}`);
		}
		assert.ok(categories.has(candidate.category), candidate.category);
		assert.equal(typeof candidate.selected, "boolean");
		assert.ok(candidate.blocked === null || typeof candidate.blocked === "string");
		assert.equal("command" in candidate, candidate.category === "hooks", `command only on hooks: ${candidate.path}`);
	}
	assert.deepEqual(snapshot(container), before, "--dry-run must write nothing");
	assert.equal(indexDigest(root), digest);
	assert.equal(porcelain(root), status);
});

test("0019 R3.1: `aria cleanup` with neither flag behaves as --dry-run, and --dry-run with --remove is refused", (t) => {
	const { container, root } = fixture(t);
	const before = snapshot(container);
	const bare = aria(["cleanup", "--json"], root);
	assert.equal(bare.code, 0, bare.text);
	assert.ok(bare.json().candidates.length > 0);
	const id = need(byPath(list(root), ".claude/agents/extra.md"), "extra.md").id;
	const both = aria(["cleanup", "--dry-run", "--remove", id], root);
	assert.notEqual(both.code, 0, "--dry-run and --remove are exclusive");
	assert.deepEqual(snapshot(container), before);
});

test("0019 R3.2: a hook with the event and matcher of a plugin hook is listed unselected, with its command", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const hooks = output.candidates.filter((c) => c.category === "hooks");
	for (const needle of [OLD, SECRET, SHARED, MATCHER]) {
		const hook = need(hookWith(output, needle), needle);
		assert.equal(hook.path, ".claude/settings.json");
		assert.equal(hook.selected, false, "a hook is never preselected");
		assert.equal(hook.blocked, null);
		assert.match(hook.reason, /same event and matcher as a plugin hook/);
	}
	// A hook with no matcher (Stop) matches the plugin's Stop hook, which has none.
	const stop = need(hooks.find((c) => c.command === "echo stop"), "Stop hook without matcher");
	assert.equal(stop.selected, false);
	// A Notification hook and a Write|Edit hook have no plugin counterpart.
	assert.equal(hooks.find((c) => c.command === "echo notified"), undefined, "Notification is not a plugin event");
	const writeEdit = hooks.filter((c) => c.command.includes(SHARED));
	assert.equal(writeEdit.length, 1, "only the Bash group's hook names the shared guard as a candidate; the Write|Edit one is kept");
});

test("0019 R3.2: a hook is one command inside a group: both commands of a two-command group are separate candidates", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const old = need(hookWith(output, OLD), OLD);
	const secret = need(hookWith(output, SECRET), SECRET);
	assert.notEqual(old.id, secret.id);
});

test("0019 R3.3: a script a hook names through $CLAUDE_PROJECT_DIR is listed unselected", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	for (const name of [OLD, SECRET, MATCHER]) {
		const candidate = need(byPath(output, `scripts/${name}`, "scripts"), name);
		assert.equal(candidate.selected, false);
		assert.equal(candidate.blocked, null, `scripts/${name} is named by no kept hook`);
	}
});

test("0019 R3.3: a script a kept hook also names is blocked, and the kept hook is in references", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const shared = need(byPath(output, `scripts/${SHARED}`, "scripts"), SHARED);
	assert.ok(shared.blocked, "named by the kept Write|Edit hook");
	assert.match(shared.blocked, /PreToolUse/);
	assert.match(shared.blocked, /Write\|Edit/);
	const reference = output.references.find((r) => r.target === `scripts/${SHARED}` && r.path === ".claude/settings.json");
	assert.ok(reference, `the kept hook is a reference: ${JSON.stringify(output.references)}`);
	assert.equal(typeof reference.line, "number");
});

test("0019 R3.3: a kept hook naming the script as \"$CLAUDE_PROJECT_DIR\"/scripts/... blocks it and is in references", (t) => {
	const { root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse[2].hooks = [{ type: "command", command: `node "$CLAUDE_PROJECT_DIR"/scripts/${SHARED}` }];
					return settings;
				})(),
			),
		},
	});
	const output = list(root);
	assert.ok(need(byPath(output, `scripts/${SHARED}`, "scripts"), SHARED).blocked);
	assert.ok(output.references.some((r) => r.target === `scripts/${SHARED}` && r.path === ".claude/settings.json"));
});

test("0019 R3.3: a kept hook that runs `cd \"$CLAUDE_PROJECT_DIR\" && node scripts/...` blocks the script and is in references", (t) => {
	const { root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse[2].hooks = [
						{ type: "command", command: `cd "$CLAUDE_PROJECT_DIR" && node scripts/${SHARED}` },
					];
					return settings;
				})(),
			),
		},
	});
	const output = list(root);
	assert.ok(need(byPath(output, `scripts/${SHARED}`, "scripts"), SHARED).blocked);
	assert.ok(output.references.some((r) => r.target === `scripts/${SHARED}` && r.path === ".claude/settings.json"));
});

test("0019 R3.3: a match that is not a regular file inside the top level is ignored with a warning", (t) => {
	const { container, root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/scripts/missing.mjs"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/../x"' },
					] });
					return settings;
				})(),
			),
		},
		before: ({ container: dir }) => writeFileSync(join(dir, "x"), "outside the repository\n"),
	});
	const output = list(root);
	assert.equal(byPath(output, "scripts/missing.mjs"), undefined);
	assert.ok(!output.candidates.some((c) => c.path.includes("..")), "no candidate escapes the top level");
	assert.ok(output.warnings.length > 0, "the ignored matches are reported");
	assert.equal(readFileSync(join(container, "x"), "utf8"), "outside the repository\n");
});

test("0019 R3.4: a skill directory named like a plugin skill is listed, preselected unless it is an agent of the config", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const retro = need(byPath(output, ".claude/skills/retro", "skills"), "retro");
	assert.equal(retro.selected, true);
	assert.equal(retro.blocked, null);
	const security = need(byPath(output, ".claude/skills/security", "skills"), "security (a configured agent)");
	assert.equal(security.selected, false);
	assert.equal(byPath(output, ".claude/skills/frontend"), undefined, "frontend is not a plugin skill");
});

test("0019 R3.5: an agent file is listed when its name is not an agent of the config, preselected only for a plugin agent", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const controller = need(byPath(output, ".claude/agents/controller.md", "agents"), "controller (plugin agent)");
	assert.equal(controller.selected, true);
	assert.equal(controller.blocked, null);
	const extra = need(byPath(output, ".claude/agents/extra.md", "agents"), "extra");
	assert.equal(extra.selected, false);
	assert.equal(byPath(output, ".claude/agents/backend.md", "agents"), undefined, "backend is an agent of aria.config.json");
});

test("0019 R3.6: files that name a script are workflows or other candidates, unselected; agent and skill files never", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const plan = need(byPath(output, ".claude/workflows/old-plan.js", "workflows"), "old-plan.js");
	assert.equal(plan.selected, false);
	assert.equal(plan.blocked, null);
	const notes = need(byPath(output, ".claude/notes.md", "other"), "notes.md");
	assert.equal(notes.selected, false);
	assert.equal(notes.blocked, null);
	for (const path of [
		".claude/settings.json",
		".claude/settings.local.json",
		".claude/agents/backend.md",
		".claude/skills/security/SKILL.md",
		".claude/skills/spec/helper.md",
	]) {
		assert.equal(
			output.candidates.some(
				(c) => c.path === path && c.category !== "hooks",
			),
			false,
			`${path} is never a non-hooks candidate of its own`,
		);
	}
});

test("0019 R3.6: .claude/settings.local.json that names a script is never listed", (t) => {
	const { root } = fixture(t, {
		files: { ".claude/settings.local.json": `{ "note": "scripts/${OLD}" }\n` },
	});
	const output = list(root);
	assert.equal(output.candidates.some((c) => c.path === ".claude/settings.local.json"), false);
});

test("0019 R3.7: agents.config.json beside an aria.config.json is an unselected `other` candidate", (t) => {
	const { root } = fixture(t);
	const candidate = need(byPath(list(root), "agents.config.json", "other"), "agents.config.json");
	assert.equal(candidate.selected, false);
	assert.equal(candidate.blocked, null);
});

test("0019 R3.8: untracked, modified, staged, linked and flagged files are blocked and unselected", (t) => {
	const { root } = fixture(t, {
		files: {
			".claude/agents/m-modified.md": "# m\n",
			".claude/agents/s-staged.md": "# s\n",
			".claude/agents/k-skip.md": "# k\n",
			".claude/agents/a-assume.md": "# a\n",
			".claude/agents/l-link.md": { link: "extra.md" },
		},
		before: ({ root: repo, outside }) => linkSync(join(outside, "target.txt"), join(repo, ".claude/agents/h-hard.md")),
		after: ({ root: repo }) => {
			writeFileSync(join(repo, ".claude/agents/u-untracked.md"), "# u\n");
			writeFileSync(join(repo, ".claude/agents/m-modified.md"), "# m changed\n");
			writeFileSync(join(repo, ".claude/agents/s-staged.md"), "# s changed\n");
			git(repo, ["add", ".claude/agents/s-staged.md"]);
			writeFileSync(join(repo, ".claude/agents/controller.md"), "# controller changed\n");
			git(repo, ["update-index", "--skip-worktree", ".claude/agents/k-skip.md"]);
			git(repo, ["update-index", "--assume-unchanged", ".claude/agents/a-assume.md"]);
		},
	});
	const output = list(root);
	const expect = {
		"u-untracked": /untracked/i,
		"m-modified": /modified/i,
		"s-staged": /staged/i,
		"l-link": /symbolic link/i,
		"h-hard": /hard link/i,
		"k-skip": /skip-worktree/i,
		"a-assume": /assume-unchanged/i,
		controller: /modified/i,
	};
	for (const [name, pattern] of Object.entries(expect)) {
		const candidate = need(byPath(output, `.claude/agents/${name}.md`, "agents"), name);
		assert.equal(candidate.selected, false, `${name} must not stay selected`);
		assert.match(candidate.blocked ?? "", pattern, `${name}: ${candidate.blocked}`);
	}
});

test("0019 R3.8: a modified skip-worktree file and a modified assume-unchanged file are blocked and survive --remove", (t) => {
	const { container, root } = fixture(t, {
		files: { ".claude/agents/k-skip.md": "# k\n", ".claude/agents/a-assume.md": "# a\n" },
		after: ({ root: repo }) => {
			git(repo, ["update-index", "--skip-worktree", ".claude/agents/k-skip.md"]);
			git(repo, ["update-index", "--assume-unchanged", ".claude/agents/a-assume.md"]);
			writeFileSync(join(repo, ".claude/agents/k-skip.md"), "# my local edit\n");
			writeFileSync(join(repo, ".claude/agents/a-assume.md"), "# my other edit\n");
		},
	});
	const output = list(root);
	const skip = need(byPath(output, ".claude/agents/k-skip.md"), "k-skip");
	const assume = need(byPath(output, ".claude/agents/a-assume.md"), "a-assume");
	assert.ok(skip.blocked && assume.blocked);
	const before = snapshot(container);
	const result = remove(root, [skip.id]);
	assert.equal(result.code, 1, result.text);
	assert.equal(remove(root, [assume.id]).code, 1);
	assert.deepEqual(snapshot(container), before);
	assert.equal(readFileSync(join(root, ".claude/agents/k-skip.md"), "utf8"), "# my local edit\n");
	assert.equal(readFileSync(join(root, ".claude/agents/a-assume.md"), "utf8"), "# my other edit\n");
});

test("0019 R3.8: a file name with a character outside A-Z a-z 0-9 . _ - / @ + is blocked as an unsafe file name, and $(...) never runs", (t) => {
	const { container, root } = fixture(t);
	const output = list(root);
	const unsafe = need(
		output.candidates.find((c) => c.category === "workflows" && c.path.includes("$(")),
		"the $(...) workflow",
	);
	assert.match(unsafe.blocked ?? "", /unsafe file name/);
	assert.equal(unsafe.selected, false);
	assert.equal(existsSync(join(container, "pwned")), false);
	assert.equal(existsSync(join(root, "pwned")), false);
	const result = remove(root, [unsafe.id]);
	assert.equal(result.code, 1, result.text);
	assert.ok(existsSync(join(root, unsafe.path)), "the unsafe file survives");
	assert.equal(existsSync(join(root, "pwned")), false);
});

test("0019 R3.8: a hook argument with a . or .. segment never makes a file removable", (t) => {
	const { container, root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/../scripts/old-guard.mjs"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/./scripts/secret-scan.sh"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/../x"' },
					] });
					return settings;
				})(),
			),
		},
		before: ({ container: dir }) => writeFileSync(join(dir, "x"), "outside\n"),
	});
	const output = list(root);
	for (const candidate of output.candidates.filter((c) => /(^|\/)\.\.?(\/|$)/.test(c.path))) {
		assert.match(candidate.blocked ?? "", /unsafe file name/, candidate.path);
		assert.equal(candidate.selected, false);
	}
	assert.equal(readFileSync(join(container, "x"), "utf8"), "outside\n");
});

test("0019 R3.9: references list every tracked file outside the candidates and the specs dir that names a candidate path", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const pkg = output.references.find((r) => r.path === "package.json" && r.target === `scripts/${OLD}`);
	assert.ok(pkg, JSON.stringify(output.references));
	assert.equal(pkg.line, 3, "the script is named on line 3 of package.json");
	assert.ok(
		output.references.some((r) => r.path === ".claude/agents/backend.md" && r.target === `scripts/${OLD}`),
		"a configured agent's file is a reference, not a candidate",
	);
	assert.ok(
		!output.references.some((r) => r.path.startsWith("specs/")),
		"<specs.dir> is left out of references",
	);
	assert.ok(
		!output.references.some((r) => r.path === ".claude/workflows/old-plan.js"),
		"a candidate is not its own reference",
	);
});

test("0019 R3.9: a candidate name with * does not hide references to other files", (t) => {
	const { root } = fixture(t, {
		files: {
			"scripts/o*.mjs": "console.log('glob');\n",
			"scripts/ox.mjs": "// see scripts/o*.mjs\n",
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/scripts/o*.mjs"' },
					] });
					return settings;
				})(),
			),
		},
	});
	const output = list(root);
	assert.ok(byPath(output, "scripts/o*.mjs", "scripts"), "the glob-named script is a candidate");
	assert.ok(
		output.references.some((r) => r.path === "scripts/ox.mjs" && r.target === "scripts/o*.mjs"),
		`the * must not be read as a glob: ${JSON.stringify(output.references)}`,
	);
});

test("0019 R3.10: without aria.config.json the command exits 1 naming /aria-orchestrator:setup and writes nothing", (t) => {
	const { container, root } = fixture(t, { files: { "aria.config.json": null } });
	assertRefused(container, root, ["cleanup", "--dry-run"], "/aria-orchestrator:setup");
	assertRefused(container, root, ["cleanup", "--remove", "agents:000000000000"], "/aria-orchestrator:setup");
});

test("0019 R3.11: the text output groups candidates by category and shows reason, blocked and command", (t) => {
	const { root } = fixture(t);
	const result = aria(["cleanup", "--dry-run"], root);
	assert.equal(result.code, 0, result.text);
	for (const category of ["hooks", "skills", "agents", "workflows", "scripts", "other"]) {
		assert.ok(result.stdout.includes(category), `a ${category} group`);
	}
	assert.ok(result.stdout.includes("same event and matcher as a plugin hook"), "the reason");
	assert.ok(result.stdout.includes(`scripts/${OLD}`), "a script path");
	assert.ok(result.stdout.includes(`node "$CLAUDE_PROJECT_DIR/scripts/${OLD}"`), "a hook's command");
	assert.match(result.stdout, /unsafe file name/, "a blocked reason");
	assert.ok(
		result.stdout.indexOf("hooks") < result.stdout.indexOf(".claude/skills/retro"),
		"groups follow one another, not interleaved",
	);
});

test("0019 R3.11: control characters in a file name, a command and a warning are escaped in the text output", (t) => {
	const esc = "\u001b[31m";
	const { root } = fixture(t, {
		files: {
			[`.claude/agents/bad${esc}name.md`]: "# bad\n",
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: `echo ‮${esc}evil "$CLAUDE_PROJECT_DIR/scripts/${OLD}"` },
						{ type: "command", command: `node "$CLAUDE_PROJECT_DIR/scripts/miss${esc}.mjs"` },
					] });
					return settings;
				})(),
			),
		},
	});
	const result = aria(["cleanup", "--dry-run"], root);
	assert.equal(result.code, 0, result.text);
	assert.ok(!result.text.includes("\u001b"), "no raw escape reaches the terminal");
	assert.ok(!result.text.includes("‮"), "no raw bidi control reaches the terminal");
	assert.ok(result.stdout.includes("\\u001b"), "the escape is shown as \\u001b");
	assert.ok(result.stdout.includes("\\u202e"), "the bidi control is shown as \\u202e");
});

test("0019 R3.11: the --json output is printed through jsonText: DEL, C1 and bidi controls are escaped", (t) => {
	const { root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: `echo ‮\u0085\u007f "$CLAUDE_PROJECT_DIR/scripts/${OLD}"` },
					] });
					return settings;
				})(),
			),
		},
	});
	const result = aria(["cleanup", "--dry-run", "--json"], root);
	assert.equal(result.code, 0, result.text);
	for (const raw of ["‮", "\u0085", "\u007f"]) assert.ok(!result.stdout.includes(raw), `raw U+${raw.charCodeAt(0).toString(16)} in the JSON`);
	for (const shown of ["\\u202e", "\\u0085", "\\u007f"]) assert.ok(result.stdout.includes(shown), shown);
	const hook = result.json().candidates.find((c) => c.category === "hooks" && c.command.includes("evil") === false && c.command.includes("‮"));
	assert.ok(hook, "the parsed JSON still holds the original characters");
});

test("0019 R3.12: ids are <category>:<12 hex>, stable while the tree is, and carry no path, matcher or shell character", (t) => {
	const { root } = fixture(t);
	const first = list(root);
	const second = list(root);
	assert.deepEqual(
		first.candidates.map((c) => c.id),
		second.candidates.map((c) => c.id),
		"the same tree gives the same ids",
	);
	const ids = first.candidates.map((c) => c.id);
	assert.equal(new Set(ids).size, ids.length, "ids are unique");
	for (const candidate of first.candidates) {
		assert.match(candidate.id, ID, candidate.id);
		assert.equal(candidate.id.split(":")[0], candidate.category);
		assert.ok(!candidate.id.includes("/") && !candidate.id.includes("|") && !candidate.id.includes("$"));
	}
});

test("0019 R3.12: an id taken before a committed change to its file stops matching", (t) => {
	const { root } = fixture(t);
	const old = need(byPath(list(root), `scripts/${OLD}`, "scripts"), OLD);
	writeFileSync(join(root, `scripts/${OLD}`), "console.log('changed');\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "change the script"]);
	const now = need(byPath(list(root), `scripts/${OLD}`, "scripts"), OLD);
	assert.notEqual(now.id, old.id, "the blob is part of the id");
	assert.ok(existsSync(join(root, `scripts/${OLD}`)));
	const before = porcelain(root);
	const result = remove(root, [old.id]);
	assert.equal(result.code, 1, result.text);
	assert.equal(porcelain(root), before);
	assert.ok(existsSync(join(root, `scripts/${OLD}`)));
});

test("0019 R3.12: an id taken before the hooks of a group are reordered is refused by --remove", (t) => {
	const { container, root } = fixture(t);
	const old = need(hookWith(list(root), OLD), OLD);
	const settings = baseSettings();
	settings.hooks.PreToolUse[0].hooks = [script(SECRET), script(OLD)];
	writeFileSync(join(root, ".claude/settings.json"), json(settings));
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "reorder"]);
	const now = need(hookWith(list(root), OLD), OLD);
	assert.notEqual(now.id, old.id, "the hook index is part of the id");
	assertRefused(container, root, ["cleanup", "--remove", old.id], old.id);
});

test("0019 R3.13: a hook argument naming a governance file is a blocked scripts candidate, never removable", (t) => {
	const { container, root } = fixture(t, {
		files: {
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.github/CODEOWNERS"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/agents/backend.md"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/aria.config.json"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/package.json"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/skills/security/SKILL.md"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/../x"' },
					] });
					return settings;
				})(),
			),
		},
		before: ({ container: dir }) => writeFileSync(join(dir, "x"), "outside\n"),
	});
	const output = list(root);
	for (const path of [
		".github/CODEOWNERS",
		".claude/agents/backend.md",
		"aria.config.json",
		"package.json",
		".claude/skills/security/SKILL.md",
	]) {
		const candidate = need(byPath(output, path, "scripts"), path);
		assert.match(candidate.blocked ?? "", /protected file/, `${path}: ${candidate.blocked}`);
		assert.equal(candidate.selected, false);
		const result = remove(root, [candidate.id]);
		assert.equal(result.code, 1, `${path}: ${result.text}`);
		assert.ok(existsSync(join(root, path)), `${path} survives`);
	}
	assert.equal(byPath(output, ".claude/agents/backend.md", "agents"), undefined);
	assert.equal(readFileSync(join(container, "x"), "utf8"), "outside\n");
});

test("0019 R3.13: scripts under .claude/hooks/, workflows under .claude/workflows/ and unconfigured agents are not protected", (t) => {
	const { root } = fixture(t, {
		files: {
			".claude/hooks/old.mjs": "console.log('hook');\n",
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/old.mjs"' },
					] });
					return settings;
				})(),
			),
		},
	});
	const output = list(root);
	assert.equal(need(byPath(output, ".claude/hooks/old.mjs", "scripts"), "hooks/old.mjs").blocked, null);
	assert.equal(need(byPath(output, ".claude/workflows/old-plan.js", "workflows"), "old-plan.js").blocked, null);
	assert.equal(need(byPath(output, ".claude/agents/extra.md", "agents"), "extra.md").blocked, null);
});

test("0019 R3.13: .claude/settings.local.json, .git/ and .aria/ named by a hook are never removable", (t) => {
	const { container, root } = fixture(t, {
		files: {
			".claude/settings.local.json": "{}\n",
			".claude/settings.json": json(
				(() => {
					const settings = baseSettings();
					settings.hooks.PreToolUse.push({ matcher: "Bash", hooks: [
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/settings.local.json"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.git/config"' },
						{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.aria/notes.txt"' },
					] });
					return settings;
				})(),
			),
		},
		before: ({ root: repo }) => {
			mkdirSync(join(repo, ".aria"), { recursive: true });
			writeFileSync(join(repo, ".aria/notes.txt"), "{}\n");
		},
	});
	const output = list(root);
	for (const candidate of output.candidates.filter((c) => /^\.(git|aria)\//.test(c.path) || c.path === ".claude/settings.local.json")) {
		assert.ok(candidate.blocked, `${candidate.path} must be blocked`);
		assert.equal(candidate.selected, false);
	}
	const before = snapshot(container);
	const ids = output.candidates.filter((c) => c.blocked === null && c.category !== "hooks").map((c) => c.id);
	assert.ok(ids.length > 0);
	const gitConfig = readFileSync(join(root, ".git/config"), "utf8");
	remove(root, ids);
	assert.equal(readFileSync(join(root, ".git/config"), "utf8"), gitConfig);
	assert.ok(existsSync(join(root, ".aria/notes.txt")));
	assert.ok(existsSync(join(root, ".claude/settings.local.json")));
	assert.notDeepEqual(snapshot(container), before, "the unblocked candidates were removed");
});

test("0019 R3.14: every hooks candidate is blocked when .claude/settings.json is modified", (t) => {
	const { container, root } = fixture(t, {
		after: ({ root: repo }) => writeFileSync(join(repo, ".claude/settings.json"), `${json(baseSettings())}\n`),
	});
	const output = list(root);
	const hooks = output.candidates.filter((c) => c.category === "hooks");
	assert.ok(hooks.length > 0);
	for (const hook of hooks) {
		assert.match(hook.blocked ?? "", /modified/i, hook.command);
		assert.equal(hook.selected, false);
	}
	assertRefused(container, root, ["cleanup", "--remove", hooks[0].id], hooks[0].id);
});

test("0019 R3.14: every hooks candidate is blocked when .claude/settings.json is staged", (t) => {
	const { container, root } = fixture(t, {
		after: ({ root: repo }) => {
			writeFileSync(join(repo, ".claude/settings.json"), `${json(baseSettings())}\n`);
			git(repo, ["add", ".claude/settings.json"]);
		},
	});
	const hooks = list(root).candidates.filter((c) => c.category === "hooks");
	assert.ok(hooks.length > 0);
	for (const hook of hooks) assert.match(hook.blocked ?? "", /staged/i, hook.command);
	assertRefused(container, root, ["cleanup", "--remove", hooks[0].id], hooks[0].id);
});

test("0019 R3.14: a skip-worktree or assume-unchanged .claude/settings.json blocks every hooks candidate", (t) => {
	for (const [flag, pattern] of [["--skip-worktree", /skip-worktree/i], ["--assume-unchanged", /assume-unchanged/i]]) {
		const { container, root } = fixture(t, {
			after: ({ root: repo }) => {
				git(repo, ["update-index", flag, ".claude/settings.json"]);
				const settings = baseSettings();
				settings.permissions.allow.push("Bash(pwd:*)");
				writeFileSync(join(repo, ".claude/settings.json"), json(settings));
			},
		});
		const hooks = list(root).candidates.filter((c) => c.category === "hooks");
		assert.ok(hooks.length > 0, flag);
		for (const hook of hooks) assert.match(hook.blocked ?? "", pattern, `${flag}: ${hook.command}`);
		assertRefused(container, root, ["cleanup", "--remove", hooks[0].id], hooks[0].id);
		assert.match(readFileSync(join(root, ".claude/settings.json"), "utf8"), /Bash\(pwd:\*\)/, "the local edit survives");
	}
});

test("0019 R3.14: an untracked .claude/settings.json blocks every hooks candidate", (t) => {
	const { root } = fixture(t, {
		files: { ".claude/settings.json": null },
		after: ({ root: repo }) => writeFileSync(join(repo, ".claude/settings.json"), json(baseSettings())),
	});
	const hooks = list(root).candidates.filter((c) => c.category === "hooks");
	assert.ok(hooks.length > 0);
	for (const hook of hooks) assert.match(hook.blocked ?? "", /untracked/i);
});

test("0019 R3.14: a symbolic-link or hard-linked .claude/settings.json blocks every hooks candidate", (t) => {
	const linked = fixture(t, {
		files: { ".claude/settings.json": { link: "../real-settings.json" }, "real-settings.json": json(baseSettings()) },
	});
	const hooksOfLink = list(linked.root).candidates.filter((c) => c.category === "hooks");
	assert.ok(hooksOfLink.length > 0);
	for (const hook of hooksOfLink) assert.match(hook.blocked ?? "", /symbolic link/i);

	const hard = fixture(t, {
		files: { ".claude/settings.json": null },
		before: ({ root, outside }) => {
			writeFileSync(join(outside, "settings.json"), json(baseSettings()));
			linkSync(join(outside, "settings.json"), join(root, ".claude/settings.json"));
		},
	});
	const hooksOfHard = list(hard.root).candidates.filter((c) => c.category === "hooks");
	assert.ok(hooksOfHard.length > 0);
	for (const hook of hooksOfHard) assert.match(hook.blocked ?? "", /hard link/i);
});

// --- R4: removal -----------------------------------------------------------------------------

test("0019 R4.1: --remove deletes exactly the candidates named, exits 0 and prints each path removed", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const picked = [
		need(byPath(output, ".claude/skills/retro", "skills"), "retro"),
		need(byPath(output, ".claude/agents/controller.md", "agents"), "controller"),
		need(byPath(output, ".claude/workflows/old-plan.js", "workflows"), "old-plan"),
		need(byPath(output, `scripts/${OLD}`, "scripts"), OLD),
		need(byPath(output, ".claude/notes.md", "other"), "notes"),
	];
	const result = remove(root, picked.map((c) => c.id));
	assert.equal(result.code, 0, result.text);
	for (const candidate of picked) {
		assert.ok(result.stdout.includes(candidate.path), `prints ${candidate.path}`);
		assert.equal(existsSync(join(root, candidate.path)), false, `${candidate.path} is gone`);
	}
	for (const kept of [
		".claude/skills/spec/SKILL.md",
		".claude/agents/extra.md",
		`scripts/${SECRET}`,
		`scripts/${SHARED}`,
		".claude/skills/security/SKILL.md",
		"agents.config.json",
		"package.json",
	]) {
		assert.ok(existsSync(join(root, kept)), `${kept} is untouched`);
	}
});

test("0019 R4.2: an id that does not match the format, is not a current candidate or names a blocked one exits 1 and removes nothing", (t) => {
	const { container, root } = fixture(t);
	const output = list(root);
	const good = need(byPath(output, ".claude/agents/controller.md", "agents"), "controller").id;
	const blocked = need(
		output.candidates.find((c) => c.blocked !== null),
		"a blocked candidate",
	);
	const cases = [
		"controller",
		"agents:123",
		"agents:0123456789ABC",
		"agents:0123456789abcdef0",
		"AGENTS:0123456789ab",
		"other2:0123456789ab",
		"agents:0123456789ab",
		"agents:000000000000",
		blocked.id,
	];
	for (const id of cases) {
		assertRefused(container, root, ["cleanup", "--remove", id], id);
		assertRefused(container, root, ["cleanup", "--remove", good, id], id);
	}
	assert.ok(existsSync(join(root, ".claude/agents/controller.md")));
});

test("0019 R4.2: an id holding $( or | exits 1, removes nothing and runs nothing", (t) => {
	const { container, root } = fixture(t);
	for (const id of ["agents:$(touch pwned)", "agents:0123456789ab|touch pwned", "$(touch pwned)", "agents:`touch pwned`", "agents:0123456789ab;touch pwned"]) {
		assertRefused(container, root, ["cleanup", "--remove", id]);
	}
	assert.equal(existsSync(join(root, "pwned")), false);
	assert.equal(existsSync(join(container, "pwned")), false);
});

test("0019 R4.2: --remove with no id after it exits non-zero and removes nothing", (t) => {
	const { container, root } = fixture(t);
	const before = snapshot(container);
	const result = aria(["cleanup", "--remove"], root);
	assert.notEqual(result.code, 0);
	assert.doesNotMatch(result.text, /unknown command/, "cleanup is a command of the CLI");
	assert.ok(list(root).candidates.length > 0, "the command works without --remove");
	assert.deepEqual(snapshot(container), before);
});

test("0019 R4.3: removing one hook from a two-command group keeps the other and every other key", (t) => {
	const { root } = fixture(t);
	const old = need(hookWith(list(root), OLD), OLD);
	const result = remove(root, [old.id]);
	assert.equal(result.code, 0, result.text);
	const text = readFileSync(join(root, ".claude/settings.json"), "utf8");
	const settings = JSON.parse(text);
	const expected = baseSettings();
	expected.hooks.PreToolUse[0].hooks = [script(SECRET)];
	assert.deepEqual(settings, expected);
	assert.equal(text, json(expected), "two-space indentation and a trailing newline");
	assert.ok(existsSync(join(root, `scripts/${OLD}`)), "a hook removal does not delete the script");
});

test("0019 R4.3: removing every hook of a group removes the group, an empty event array and an empty hooks object", (t) => {
	const settings = {
		permissions: { allow: ["Bash(ls:*)"] },
		env: { A: "1" },
		hooks: {
			Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }],
			PreToolUse: [
				{ matcher: "Bash", hooks: [script(OLD), script(SECRET)] },
				{ matcher: "Write|Edit", hooks: [script(SHARED)] },
			],
		},
	};
	const { root } = fixture(t, { files: { ".claude/settings.json": json(settings) } });
	const output = list(root);
	// Both commands of the Bash group go in one call: indexes are removed from the highest down.
	const first = remove(root, [need(hookWith(output, OLD), OLD).id, need(hookWith(output, SECRET), SECRET).id]);
	assert.equal(first.code, 0, first.text);
	assert.deepEqual(JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8")), {
		permissions: settings.permissions,
		env: settings.env,
		hooks: { Stop: settings.hooks.Stop, PreToolUse: [settings.hooks.PreToolUse[1]] },
	});
	// The rewrite is the owner's to commit: hooks are blocked while settings.json is modified.
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "owner commits the cleanup"]);
	// The Stop hook was the only one of its event: the event goes with it.
	const stop = need(list(root).candidates.find((c) => c.category === "hooks" && c.command === "echo stop"), "Stop hook");
	assert.equal(remove(root, [stop.id]).code, 0);
	const afterStop = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"));
	assert.ok(!("Stop" in afterStop.hooks), "an event array left empty is removed");
	assert.deepEqual(afterStop.permissions, settings.permissions);
});

test("0019 R4.3: removing the last hook of the file drops the hooks object and keeps every other key", (t) => {
	const settings = {
		permissions: { allow: ["Bash(ls:*)"] },
		model: "opus",
		hooks: { Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }] },
	};
	const { root } = fixture(t, { files: { ".claude/settings.json": json(settings) } });
	const stop = need(list(root).candidates.find((c) => c.category === "hooks"), "Stop hook");
	const result = remove(root, [stop.id]);
	assert.equal(result.code, 0, result.text);
	const text = readFileSync(join(root, ".claude/settings.json"), "utf8");
	assert.deepEqual(JSON.parse(text), { permissions: settings.permissions, model: settings.model });
	assert.ok(text.endsWith("}\n"));
});

test("0019 R4.4: a skill directory with a git-ignored file is blocked and the file survives", (t) => {
	const { container, root } = fixture(t);
	const spec = need(byPath(list(root), ".claude/skills/spec", "skills"), "spec");
	assert.ok(spec.blocked, "the ignored .env makes the whole directory blocked");
	assert.equal(spec.selected, false);
	assertRefused(container, root, ["cleanup", "--remove", spec.id], spec.id);
	assert.equal(readFileSync(join(root, ".claude/skills/spec/.env"), "utf8"), "SECRET=1\n");
});

test("0019 R4.4: a skill directory holding an untracked, modified or linked entry is blocked", (t) => {
	const states = {
		retro: ({ repo }) => writeFileSync(join(repo, ".claude/skills/retro/new.md"), "untracked\n"),
		setup: ({ repo }) => writeFileSync(join(repo, ".claude/skills/setup/SKILL.md"), "# edited\n"),
		help: ({ repo }) => symlinkSync("SKILL.md", join(repo, ".claude/skills/help/link.md")),
	};
	const { root } = fixture(t, {
		files: {
			".claude/skills/setup/SKILL.md": "# setup\n",
			".claude/skills/help/SKILL.md": "# help\n",
		},
		after: ({ root: repo }) => {
			for (const run of Object.values(states)) run({ repo });
		},
	});
	const output = list(root);
	for (const name of Object.keys(states)) {
		const skill = need(byPath(output, `.claude/skills/${name}`, "skills"), name);
		assert.ok(skill.blocked, `${name} has an entry git cannot restore`);
		assert.equal(skill.selected, false);
	}
});

test("0019 R4.4: a clean skill directory is deleted whole, nested directories included", (t) => {
	const { root } = fixture(t, {
		files: { ".claude/skills/retro/nested/deep/file.md": "deep\n" },
	});
	const retro = need(byPath(list(root), ".claude/skills/retro", "skills"), "retro");
	assert.equal(retro.blocked, null);
	const result = remove(root, [retro.id]);
	assert.equal(result.code, 0, result.text);
	assert.equal(existsSync(join(root, ".claude/skills/retro")), false);
	assert.ok(existsSync(join(root, ".claude/skills/frontend/SKILL.md")), "a sibling skill stays");
});

test("0019 R4.5: a run in a state other than cancelled, failed or ready_for_review makes --remove exit 1 naming it", (t) => {
	for (const state of ["planned", "awaiting_approval", "approved", "running", "blocked"]) {
		const { container, root } = fixture(t);
		writeRun(root, RUN, state);
		const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
		assertRefused(container, root, ["cleanup", "--remove", id], RUN);
		assert.ok(existsSync(join(root, ".claude/agents/controller.md")), `${state}: nothing removed`);
	}
});

test("0019 R4.5: a finished run (cancelled, failed, ready_for_review) lets --remove through", (t) => {
	for (const state of ["cancelled", "failed", "ready_for_review"]) {
		const { root } = fixture(t);
		writeRun(root, RUN, state);
		const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
		const result = remove(root, [id]);
		assert.equal(result.code, 0, `${state}: ${result.text}`);
		assert.equal(existsSync(join(root, ".claude/agents/controller.md")), false);
	}
});

test("0019 R4.5: a run with no manifest, an unreadable one or an unknown state counts as active", (t) => {
	const cases = {
		"no manifest": () => {},
		"unparseable manifest": (root) => writeRun(root, RUN, "x", { raw: "{ nope" }),
		"unknown state": (root) => writeRun(root, RUN, "mystery"),
	};
	for (const [name, prepare] of Object.entries(cases)) {
		const { container, root } = fixture(t);
		if (name === "no manifest") writeRun(root, RUN, undefined);
		else prepare(root);
		const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
		assertRefused(container, root, ["cleanup", "--remove", id], RUN);
	}
});

test("0019 R4.5: a running run in a second worktree of the repository refuses --remove", (t) => {
	const { container, root } = fixture(t);
	const second = join(container, "second");
	git(root, ["worktree", "add", "-q", "-b", "other", second]);
	writeRun(second, RUN, "running");
	const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
	assertRefused(container, root, ["cleanup", "--remove", id], RUN);
});

test("0019 R4.5: --dry-run still lists while a run is active", (t) => {
	const { root } = fixture(t);
	writeRun(root, RUN, "running");
	assert.ok(list(root).candidates.length > 0);
});

test("0019 R4.6: every check runs before the first removal: a stale or blocked id among valid ones removes nothing", (t) => {
	const { container, root } = fixture(t);
	const output = list(root);
	const controller = need(byPath(output, ".claude/agents/controller.md"), "controller");
	const retro = need(byPath(output, ".claude/skills/retro"), "retro");
	// The file changes between the dry-run and --remove: the re-run of R3.8 blocks it.
	writeFileSync(join(root, ".claude/agents/controller.md"), "# edited after the dry-run\n");
	const before = snapshot(container);
	const result = remove(root, [retro.id, controller.id]);
	assert.equal(result.code, 1, result.text);
	assert.deepEqual(snapshot(container), before, "the valid skill was not removed either");
	assert.ok(existsSync(join(root, ".claude/skills/retro/SKILL.md")));
});

test("0019 R4.6: an active run found after the ids are valid still removes nothing, whatever the id order", (t) => {
	const { container, root } = fixture(t);
	const output = list(root);
	const ids = [".claude/agents/controller.md", ".claude/skills/retro", ".claude/workflows/old-plan.js"].map(
		(path) => need(byPath(output, path), path).id,
	);
	writeRun(root, RUN, "approved");
	assertRefused(container, root, ["cleanup", "--remove", ...ids], RUN);
	assertRefused(container, root, ["cleanup", "--remove", ...[...ids].reverse()], RUN);
});

test("0019 R4.7: only deletions and the settings rewrite change the work tree; the index, refs and stash are untouched", (t) => {
	const { root } = fixture(t);
	const output = list(root);
	const ids = [
		need(byPath(output, ".claude/agents/controller.md"), "controller").id,
		need(byPath(output, ".claude/skills/retro"), "retro").id,
		need(hookWith(output, OLD), OLD).id,
	];
	const digest = indexDigest(root);
	const head = gitRead(root, ["rev-parse", "HEAD"]);
	const refs = gitRead(root, ["for-each-ref"]);
	const result = remove(root, ids);
	assert.equal(result.code, 0, result.text);
	assert.equal(indexDigest(root), digest, "the index file is byte-identical: nothing was staged");
	const lines = porcelain(root).split("\n").filter(Boolean).sort();
	assert.deepEqual(lines, [
		" D .claude/agents/controller.md",
		" D .claude/skills/retro/SKILL.md",
		" M .claude/settings.json",
	].sort());
	assert.equal(gitRead(root, ["rev-parse", "HEAD"]), head);
	assert.equal(gitRead(root, ["for-each-ref"]), refs);
	assert.equal(gitRead(root, ["stash", "list"]), "");
});

test("0019 R4.7: a dry-run leaves the index file byte-identical too", (t) => {
	const { root } = fixture(t);
	const digest = indexDigest(root);
	list(root);
	assert.equal(indexDigest(root), digest);
	assert.equal(porcelain(root), "");
});

test("0019 R4.8: the output lists the references of the removed paths and names git restore", (t) => {
	const { root } = fixture(t);
	const old = need(byPath(list(root), `scripts/${OLD}`, "scripts"), OLD);
	const result = remove(root, [old.id]);
	assert.equal(result.code, 0, result.text);
	assert.ok(result.stdout.includes("git restore"), result.stdout);
	assert.ok(result.stdout.includes("package.json"), "package.json still names the removed script");
	assert.ok(result.stdout.includes(`scripts/${OLD}`));
	assert.ok(existsSync(join(root, "package.json")), "references are listed, never edited");
	assert.match(readFileSync(join(root, "package.json"), "utf8"), /old-guard/);
});

test("0019 R4.9: a symbolic-link .claude/settings.json is refused on rewrite and the target is unchanged", (t) => {
	const { container, root } = fixture(t, {
		files: { ".claude/settings.json": { link: "../real-settings.json" }, "real-settings.json": json(baseSettings()) },
	});
	const hook = need(list(root).candidates.find((c) => c.category === "hooks"), "a hook");
	const before = snapshot(container);
	assertRefused(container, root, ["cleanup", "--remove", hook.id], hook.id);
	assert.deepEqual(snapshot(container), before);
	assert.equal(readlinkSync(join(root, ".claude/settings.json")), "../real-settings.json");
});

test("0019 R4.9: a hard-linked .claude/settings.json is refused on rewrite and the other link is unchanged", (t) => {
	const { container, root, outside } = fixture(t, {
		files: { ".claude/settings.json": null },
		before: ({ root: repo, outside: dir }) => {
			writeFileSync(join(dir, "settings.json"), json(baseSettings()));
			linkSync(join(dir, "settings.json"), join(repo, ".claude/settings.json"));
		},
	});
	const hook = need(list(root).candidates.find((c) => c.category === "hooks"), "a hook");
	const before = snapshot(container);
	assertRefused(container, root, ["cleanup", "--remove", hook.id], hook.id);
	assert.deepEqual(snapshot(container), before);
	assert.equal(readFileSync(join(outside, "settings.json"), "utf8"), json(baseSettings()));
});

test("0019 R4.9: a rewrite keeps the file's inode and one link: it is written in place, never replaced", (t) => {
	const { root } = fixture(t);
	const path = join(root, ".claude/settings.json");
	const before = statSync(path);
	const old = need(hookWith(list(root), OLD), OLD);
	assert.equal(remove(root, [old.id]).code, 0);
	const after = statSync(path);
	assert.equal(after.ino, before.ino);
	assert.equal(after.dev, before.dev);
	assert.equal(after.nlink, 1);
	assert.ok(lstatSync(path).isFile());
});

test("0019 R4.10: a repository's fsmonitor and diff.external never run during a listing or a removal", (t) => {
	let marker;
	const { container, root } = fixture(t, {
		before: ({ container: dir }) => {
			marker = join(dir, "pwned");
		},
		after: ({ root: repo }) => {
			// Make the plugin-named agent look stat-dirty so git has work to do.
			const stamp = new Date(Date.now() + 5000);
			utimesSync(join(repo, ".claude/agents/controller.md"), stamp, stamp);
		},
		config: [],
	});
	// Set last: from here on only the CLI under test and read-only helpers run git.
	execFileSync("git", ["config", "core.fsmonitor", `touch '${join(container, "pwned")}'`], { cwd: root });
	execFileSync("git", ["config", "diff.external", `touch '${join(container, "pwned")}'`], { cwd: root });
	execFileSync("git", ["config", "core.hooksPath", join(container, "hooks-that-run")], { cwd: root });
	mkdirSync(join(container, "hooks-that-run"));
	for (const hook of ["post-index-change", "post-checkout", "post-merge", "reference-transaction"]) {
		writeFileSync(join(container, "hooks-that-run", hook), `#!/bin/sh\ntouch '${join(container, "pwned")}'\n`, { mode: 0o755 });
	}
	assert.ok(marker.endsWith("pwned"));
	const output = list(root);
	assert.equal(existsSync(join(container, "pwned")), false, "a listing ran fsmonitor, diff.external or a hook");
	const controller = need(byPath(output, ".claude/agents/controller.md"), "controller");
	const result = remove(root, [controller.id]);
	assert.equal(result.code, 0, result.text);
	assert.equal(existsSync(join(container, "pwned")), false, "a removal ran fsmonitor, diff.external or a hook");
});

test("0019 R4.11: --remove with a --root that is not the git top level of the current directory exits 1 and changes nothing", (t) => {
	const first = fixture(t);
	const second = fixture(t);
	const id = need(byPath(list(first.root), ".claude/agents/controller.md"), "controller").id;
	const idSecond = need(byPath(list(second.root), ".claude/agents/controller.md"), "controller").id;
	for (const [cwd, root, wanted] of [
		[first.root, second.root, idSecond],
		[first.root, second.root, id],
		[second.root, first.root, id],
	]) {
		const before = [snapshot(first.container), snapshot(second.container)];
		const result = aria(["cleanup", "--remove", wanted, "--root", root], cwd);
		assert.equal(result.code, 1, result.text);
		assert.deepEqual([snapshot(first.container), snapshot(second.container)], before);
	}
	assert.ok(existsSync(join(first.root, ".claude/agents/controller.md")));
	assert.ok(existsSync(join(second.root, ".claude/agents/controller.md")));
});

test("0019 R4.11: --root equal to the git top level of the current directory is accepted", (t) => {
	const { root } = fixture(t);
	const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
	const result = aria(["cleanup", "--remove", id, "--root", root], root);
	assert.equal(result.code, 0, result.text);
	assert.equal(existsSync(join(root, ".claude/agents/controller.md")), false);
});

test("0019 R4.11: --root at a subdirectory of the repository is not the top level and exits 1", (t) => {
	const { container, root } = fixture(t);
	const id = need(byPath(list(root), ".claude/agents/controller.md"), "controller").id;
	assertRefused(container, root, ["cleanup", "--remove", id, "--root", join(root, "scripts")]);
});
