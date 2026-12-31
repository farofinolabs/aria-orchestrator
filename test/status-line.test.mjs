// Spec 0027: `aria statusline` (R2). The real command is spawned, with the
// status-line JSON on its standard input and an environment built here.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { HANDOFF_T1, approvedRun, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, PARALLEL_TASKS, workspace, writeFile } from "./helpers/workspace.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = join(REPO, "bin", "aria.mjs");
const readRepoJson = (relative) => JSON.parse(readFileSync(join(REPO, relative), "utf8"));
const TOKENS = readRepoJson("assets/brand/brand-tokens.json");

const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(";");
const VIOLET = rgb(TOKENS.color.violet.value);
const MUTED = rgb(TOKENS.color.muted.value);
const RUNNING = rgb(TOKENS.status.running.value);
const AWAITING = rgb(TOKENS.status.awaiting_approval.value);
const CYAN = rgb(TOKENS.color.cyan.value);

const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");

// The true colour in force where `needle` starts.
function colourAt(line, needle) {
	const at = line.indexOf(needle);
	assert.ok(at >= 0, `expected ${JSON.stringify(needle)} in ${JSON.stringify(line)}`);
	const codes = [...line.slice(0, at).matchAll(/\x1b\[(?:38;2;(\d+;\d+;\d+)|39)m/g)];
	return codes.at(-1)?.[1] ?? null;
}

function temporary(t, prefix = "aria-statusline-") {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

// Nothing of the developer's environment but PATH. NO_COLOR unless `env` says
// otherwise, set to undefined to leave it out.
function environment(home, env) {
	const merged = {
		PATH: process.env.PATH,
		HOME: home,
		TERM: "xterm-256color",
		WT_SESSION: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_CONFIG_NOSYSTEM: "1",
		NO_COLOR: "1",
		...env,
	};
	return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}

// Spawns `aria statusline` and returns its one line. Exit 0, an empty stderr
// and exactly one line are checked on every call.
function statusline(t, { input, cwd, env } = {}) {
	const home = temporary(t, "aria-home-");
	const result = spawnSync(process.execPath, [BIN, "statusline"], {
		cwd: cwd ?? home,
		input: input ?? "",
		env: environment(home, env),
		encoding: "utf8",
		timeout: 20_000,
	});
	assert.equal(result.status, 0, `exit ${result.status}: ${result.stdout}${result.stderr}`);
	assert.equal(result.stderr, "", `stderr: ${result.stderr}`);
	assert.match(result.stdout, /^[^\n]*\n$/, `exactly one line, got ${JSON.stringify(result.stdout)}`);
	return result.stdout.slice(0, -1);
}

const inWorkspace = (t, root, env) =>
	statusline(t, { input: JSON.stringify({ workspace: { current_dir: root } }), env });

const segments = (line, separator = "│") => strip(line).split(separator).map((part) => part.trim());

const HEAD = (step) => ["◆ ARIA", "0001", `◆ ${step}/12`];
const PENDING = "◆ approval pending";

function assertNoActiveRun(line, words = "no active run") {
	assert.match(strip(line), new RegExp(`^◆ ARIA\\b.*${words}$`), `expected the no-active-run line, got ${JSON.stringify(line)}`);
	assert.doesNotMatch(line, /\/12/);
}

const runsDir = (root) => join(root, ".aria", "runs");
const manifestPath = (root, runId) => join(runsDir(root), runId, "manifest.json");
const readManifest = (root, runId) => JSON.parse(readFileSync(manifestPath(root, runId), "utf8"));
const writeManifest = (root, runId, manifest) =>
	writeFileSync(manifestPath(root, runId), `${JSON.stringify(manifest, null, 2)}\n`);
const setState = (root, runId, state) => writeManifest(root, runId, { ...readManifest(root, runId), state });

// A planned or presented run, renamed to a chosen id and creation instant, so
// that which run is the newest never depends on the clock.
function runAt(root, day, { presented = false } = {}) {
	const runId = create(root);
	if (presented) assert.equal(run(root, ["plan", runId]).code, 0);
	const id = `202601${day}T000000Z-aaaaaa`;
	renameSync(join(runsDir(root), runId), join(runsDir(root), id));
	writeManifest(root, id, { ...readManifest(root, id), run_id: id, created_at: `2026-01-${day}T00:00:00.000Z` });
	return id;
}

const start = (root, runId, taskId) => {
	const result = run(root, ["start", runId, taskId]);
	assert.equal(result.code, 0, `start ${taskId}: ${result.stdout}${result.stderr}`);
};

// --- R2.1 -------------------------------------------------------------------------

test("R2.1: the project root is workspace.current_dir, else cwd, else the process's directory", (t) => {
	const root = workspace(t);
	runAt(root, "01", { presented: true });
	const other = temporary(t);
	const expected = [...HEAD(4), PENDING];
	const of = (json, cwd) => segments(statusline(t, { input: JSON.stringify(json), cwd }));
	assert.deepEqual(of({ workspace: { current_dir: root }, cwd: other }, other), expected, "current_dir wins");
	assert.deepEqual(of({ cwd: root }, other), expected, "cwd");
	assert.deepEqual(of({ model: { id: "x" } }, root), expected, "the process's directory");
	// A current_dir without aria.config.json is not replaced by cwd (R2.7).
	const elsewhere = statusline(t, { input: JSON.stringify({ workspace: { current_dir: other } }), cwd: root });
	if (elsewhere !== "") assertNoActiveRun(elsewhere);
});

// --- R2.3, R2.4 -------------------------------------------------------------------

test("R2.3, R2.4: planned is 3/12 without approval pending; awaiting_approval is 4/12 with it", (t) => {
	const root = workspace(t);
	const runId = create(root);
	assert.deepEqual(segments(inWorkspace(t, root)), HEAD(3));
	assert.equal(run(root, ["plan", runId]).code, 0);
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), PENDING]);
});

test("R2.3, R2.4: approved is 5/12, running 6/12 with one entry per running task, blocked 10/12", async (t) => {
	const root = workspace(t, { tasks: PARALLEL_TASKS });
	const runId = await approvedRun(root);
	assert.deepEqual(segments(inWorkspace(t, root)), HEAD(5));
	start(root, runId, "T1");
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(6), "→ backend T1"]);
	start(root, runId, "T3");
	const running = ["→ backend T1", "→ frontend T3"];
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(6), ...running]);

	// R2.3: an approval that is recorded but not valid is pending, last.
	const settings = readFileSync(join(root, ".claude", "settings.json"), "utf8");
	writeFile(root, ".claude/settings.json", '{ "hooks": { "changed": true } }\n');
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(6), ...running, PENDING]);
	writeFile(root, ".claude/settings.json", settings);

	setState(root, runId, "blocked");
	assert.deepEqual(segments(inWorkspace(t, root))[2], "◆ 10/12");
	assert.ok(!segments(inWorkspace(t, root)).includes(PENDING), "the approval is still valid");
});

test("R2.4, R2.5: ready_for_review, failed and cancelled runs are finished: no active run", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	for (const state of ["ready_for_review", "failed", "cancelled"]) {
		setState(root, runId, state);
		assertNoActiveRun(inWorkspace(t, root));
	}
});

// Amended by R12.2: the brand's mark and name are Violet, the words stay Muted.
test("R2.5, R12.2: with no run, ARIA and its mark are Violet and the words Muted", (t) => {
	const root = workspace(t);
	assertNoActiveRun(inWorkspace(t, root));
	const coloured = inWorkspace(t, root, { NO_COLOR: undefined });
	const colours = [...coloured.matchAll(/\x1b\[38;2;(\d+;\d+;\d+)m/g)].map((match) => match[1]);
	assert.deepEqual([...new Set(colours)].sort(), [VIOLET, MUTED].sort(), `Violet and Muted: ${JSON.stringify(coloured)}`);
	for (const text of ["◆", "ARIA"]) assert.equal(colourAt(coloured, text), VIOLET, `${text}: ${JSON.stringify(coloured)}`);
	assert.equal(colourAt(coloured, "no active run"), MUTED, JSON.stringify(coloured));
});

test("R12.1: the step icon is Cyan and the step's number stays Muted", (t) => {
	const root = workspace(t);
	runAt(root, "01", { presented: true });
	const line = inWorkspace(t, root, { NO_COLOR: undefined });
	// The second ◆ of the line is the step's icon: the first is ARIA's.
	const step = line.slice(line.indexOf("0001"));
	assert.equal(colourAt(step, "◆"), CYAN, `the step icon: ${JSON.stringify(line)}`);
	assert.equal(colourAt(line, "4/12"), MUTED, `the step number: ${JSON.stringify(line)}`);
	assert.equal(colourAt(line, "◆"), VIOLET, `ARIA's mark: ${JSON.stringify(line)}`);
});

// --- R2.2 -------------------------------------------------------------------------

test("R2.2: without a loop target, the most recently created unfinished run", (t) => {
	const root = workspace(t);
	runAt(root, "01");
	const presented = runAt(root, "02", { presented: true });
	const newest = runAt(root, "03");
	setState(root, newest, "cancelled");
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), PENDING], "the newest unfinished one");
	setState(root, presented, "failed");
	assert.deepEqual(segments(inWorkspace(t, root)), HEAD(3));
});

test("R2.2: the loop target wins while unfinished, and is passed over once finished or absent", (t) => {
	const root = workspace(t);
	const older = runAt(root, "01");
	runAt(root, "02", { presented: true });
	assert.equal(run(root, ["select", older]).code, 0);
	assert.deepEqual(segments(inWorkspace(t, root)), HEAD(3), "the loop target, though older");
	for (const state of ["cancelled", "failed", "ready_for_review"]) {
		setState(root, older, state);
		assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), PENDING], `target ${state}`);
	}
	rmSync(join(runsDir(root), older), { recursive: true });
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), PENDING], "target gone");
});

test("R2.2, R2.7: a corrupted older run does not hide a newer one", (t) => {
	const root = workspace(t);
	const older = runAt(root, "01");
	runAt(root, "02", { presented: true });
	writeFileSync(manifestPath(root, older), "{ not json");
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), PENDING]);
});

test("R2.2, R2.7, R3.10: a loop target naming an invalid run id is passed over", (t) => {
	const root = workspace(t);
	runAt(root, "01", { presented: true });
	for (const target of ['{"run_id":"not-a-run"}', '{"run_id":"../../x"}', JSON.stringify({ run_id: "\u001b]52;c;Zm9v\u0007" }), "{ not json", "null"]) {
		writeFile(root, ".aria/loop-target.json", target);
		const line = inWorkspace(t, root);
		assert.doesNotMatch(line, /[\u001b\u0007]|Zm9v/, `${target}: ${JSON.stringify(line)}`);
		assert.deepEqual(segments(line), [...HEAD(4), PENDING], `loop target ${target}`);
	}
});

// --- R2.6 -------------------------------------------------------------------------

test("R2.6: true colour from the tokens without a TTY or FORCE_COLOR; NO_COLOR removes every escape", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	writeFile(root, ".claude/settings.json", '{ "hooks": { "changed": true } }\n');
	const line = inWorkspace(t, root, { NO_COLOR: undefined });
	assert.equal(colourAt(line, "ARIA"), VIOLET, JSON.stringify(line));
	const separators = [...line.matchAll(/│/g)];
	assert.equal(separators.length, 4, JSON.stringify(line));
	for (const { index } of separators) {
		const codes = [...line.slice(0, index).matchAll(/\x1b\[(?:38;2;(\d+;\d+;\d+)|39)m/g)];
		assert.equal(codes.at(-1)?.[1], MUTED, `separator at ${index}: ${JSON.stringify(line)}`);
	}
	assert.equal(colourAt(line, "backend T1"), RUNNING, `running entry: ${JSON.stringify(line)}`);
	assert.equal(colourAt(line, "approval pending"), AWAITING, `approval entry: ${JSON.stringify(line)}`);
	assert.equal(colourAt(line, "0001"), MUTED, `metadata: ${JSON.stringify(line)}`);
	const plain = inWorkspace(t, root, { NO_COLOR: "1", FORCE_COLOR: "1", COLORTERM: "truecolor" });
	assert.doesNotMatch(plain, /\x1b/);
	assert.equal(plain, strip(line), "colour adds nothing but escape codes");
});

// --- R2.7 -------------------------------------------------------------------------

test("R2.7: bad input, a root without config and unreadable state print the no-run line or nothing", (t) => {
	const root = workspace(t);
	runAt(root, "01", { presented: true });
	const none = (line) => {
		if (line !== "") assertNoActiveRun(line);
	};
	const empty = temporary(t);
	for (const input of ["", "not json", "{"]) none(statusline(t, { input, cwd: root }));
	for (const input of ["null", "[]", '"x"', '{"workspace":{"current_dir":123}}', '{"workspace":null}']) {
		const line = statusline(t, { input, cwd: empty });
		none(line);
	}
	none(statusline(t, { input: JSON.stringify({ cwd: join(empty, "missing") }), cwd: empty }));
	none(inWorkspace(t, empty));

	const badConfig = workspace(t);
	writeFile(badConfig, "aria.config.json", "{ not json");
	none(inWorkspace(t, badConfig));

	const badState = workspace(t);
	writeFile(badState, ".aria/runs", "a file, not a directory\n");
	none(inWorkspace(t, badState));
});

// --- R1.6, R1.7 -------------------------------------------------------------------

test("R1.4, R1.5, R1.6, R1.7: the status line prints the glyphs, icons and separator of the set", async (t) => {
	const root = workspace(t, { config: { ...CONFIG, display: { icons: "nerd" } } });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	writeFile(root, ".claude/settings.json", '{ "hooks": { "changed": true } }\n');
	const { status, icon } = TOKENS;
	const nerd = [
		`${icon.aria.nerd} ARIA`,
		"0001",
		`${icon.step.nerd} 6/12`,
		`${status.running.nerd} backend T1`,
		`${status.awaiting_approval.nerd} approval pending`,
	];
	const unicode = ["◆ ARIA", "0001", "◆ 6/12", "→ backend T1", PENDING];
	const ascii = ["ARIA", "0001", ">> 6/12", "[>] backend T1", "[?] approval pending"];
	assert.deepEqual(segments(inWorkspace(t, root)), nerd);
	assert.deepEqual(segments(inWorkspace(t, root, { ARIA_ICONS: "unicode" })), unicode);
	assert.deepEqual(segments(inWorkspace(t, root, { ARIA_ICONS: "bogus" })), nerd);
	assert.deepEqual(segments(inWorkspace(t, root, { ARIA_ICONS: "ascii" }), "|"), ascii);
	// The Linux console (TERM=linux) and the legacy Windows console (no
	// WT_SESSION) have no Unicode.
	const bare = inWorkspace(t, root, { TERM: "linux", WT_SESSION: undefined, ARIA_ICONS: "nerd" });
	assert.deepEqual(segments(bare, "|"), ascii, `no Unicode: ${bare}`);
	assert.doesNotMatch(bare, /[^\x20-\x7e]/, "ascii only");
});

// --- R6.2 -------------------------------------------------------------------------

test("R6.2: the status line in pt-BR", (t) => {
	const root = workspace(t, { config: { ...CONFIG, locale: "pt-BR" } });
	const words = () => {
		const found = readRepoJson("locales/pt-BR.json").experience?.words;
		assert.ok(found, "locales/pt-BR.json has no experience.words");
		return found;
	};
	assertNoActiveRun(inWorkspace(t, root), words().noActiveRun);
	runAt(root, "01", { presented: true });
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(4), `◆ ${words().approvalPending}`]);
});

// --- R3.10 ------------------------------------------------------------------------

test("R3.10: a plan owner with control characters prints escaped", async (t) => {
	const owner = "x\u001b]52;c;Zm9v\u0007";
	const tasks =
		"# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n- [ ] **T1** Task (`backend`) → R1.1\n\n" +
		`  \`\`\`yaml task-meta\n  id: T1\n  owner: ${owner}\n  depends_on: []\n  allowed_paths:\n    - src/lib/**\n` +
		"  verification:\n    - node tools/check.mjs\n  ```\n";
	const config = { ...CONFIG, agents: { ...CONFIG.agents, [owner.toLowerCase()]: CONFIG.agents.backend } };
	const root = workspace(t, { tasks, config });
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	const escaped = "x\\u001b]52;c;zm9v\\u0007";
	assert.deepEqual(segments(inWorkspace(t, root)), [...HEAD(6), `→ ${escaped} T1`]);
	const coloured = inWorkspace(t, root, { NO_COLOR: undefined });
	assert.doesNotMatch(coloured, /\x1b\]|\x07/, JSON.stringify(coloured));
	assert.ok(coloured.includes(escaped), JSON.stringify(coloured));
});

// --- R2.8 -------------------------------------------------------------------------

// Every file and directory under `root`, `.git` included, with its content.
function treeState(root, relative = "") {
	const entries = [];
	for (const name of readdirSync(join(root, relative)).sort()) {
		const path = join(relative, name);
		const found = lstatSync(join(root, path));
		if (found.isDirectory()) entries.push(`${path}/`, ...treeState(root, path));
		else if (found.isSymbolicLink()) entries.push(`${path} -> ${readlinkSync(join(root, path))}`);
		else entries.push(`${path} ${createHash("sha256").update(readFileSync(join(root, path))).digest("hex")}`);
	}
	return entries;
}

test("R2.8: 50 runs in under 500 ms, writing nothing in the worktree or in .git", async (t) => {
	const root = workspace(t);
	const active = await approvedRun(root);
	start(root, active, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const accepted = run(root, ["accept", active, "T1", handoff(root, "t1.json", HANDOFF_T1)]);
	assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
	const manifest = readManifest(root, active);
	const plan = readFileSync(join(runsDir(root), active, "plan.json"));
	for (let index = 1; index <= 49; index += 1) {
		const id = `20260101T0000${String(index).padStart(2, "0")}Z-bbbbbb`;
		mkdirSync(join(runsDir(root), id));
		writeFileSync(join(runsDir(root), id, "plan.json"), plan);
		writeManifest(root, id, {
			...manifest,
			run_id: id,
			state: "planned",
			approval: null,
			lock_refs: [],
			created_at: `2026-01-01T00:00:${String(index).padStart(2, "0")}.000Z`,
		});
	}
	assert.equal(readdirSync(runsDir(root)).length, 50);
	// Content git has never seen: any snapshot of the tree would store it.
	writeFile(root, "src/lib/never-seen.txt", "never seen by git\n");

	const before = treeState(root);
	const elapsed = [];
	for (let call = 0; call < 3; call += 1) {
		const began = performance.now();
		const line = inWorkspace(t, root);
		elapsed.push(performance.now() - began);
		assert.deepEqual(segments(line), HEAD(6), "the active run, not one of the older ones");
	}
	// The fastest of three calls, so that a busy machine does not decide.
	assert.ok(Math.min(...elapsed) < 500, `expected under 500 ms, got ${elapsed.map(Math.round).join(", ")} ms`);
	const after = treeState(root);
	assert.deepEqual(
		{ added: after.filter((entry) => !before.includes(entry)), removed: before.filter((entry) => !after.includes(entry)) },
		{ added: [], removed: [] },
		"aria statusline wrote or removed something",
	);
});
