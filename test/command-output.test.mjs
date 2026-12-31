// Spec 0027 (amendment): icons and colour of the `aria` commands in a terminal
// (R11). Each test names the R#.# it proves.
//
// "A terminal" is the `terminal` that `main` of bin/aria.mjs takes
// (`{ env, isTTY, platform }`), the way the run and status tests already give
// one. One test spawns the real binary and marks its standard output as a
// terminal with a preload (`process.stdout.isTTY = true`), which needs no
// pseudo terminal and works the same on macOS and Linux.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { escapeControl } from "../lib/terminal-text.mjs";
import { HANDOFF_T1, aria, approvedRun, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

for (const key of ["NO_COLOR", "FORCE_COLOR", "ARIA_ICONS", "COLORTERM"]) delete process.env[key];

const REPO = fileURLToPath(new URL("../", import.meta.url));
const BIN = join(REPO, "bin", "aria.mjs");
const readRepoJson = (relative) => JSON.parse(readFileSync(join(REPO, relative), "utf8"));
const TOKENS = readRepoJson("assets/brand/brand-tokens.json");

const PIPE = { env: {}, isTTY: false, platform: "darwin" };
const TTY = { env: { COLORTERM: "truecolor" }, isTTY: true, platform: "darwin" };
const tty = (env) => ({ ...TTY, env: { ...TTY.env, ...env } });
const pipe = (env) => ({ ...PIPE, env });

const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(";");
const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const show = (value) => JSON.stringify(value);
const GLYPHS = [...new Set([...Object.values(TOKENS.status), ...Object.values(TOKENS.icon)].map((entry) => entry.symbol))]
	.filter(Boolean)
	.concat(["◌", "❯", "◇", "◎", "◈", "◉", "≡", "•"]);

// The words of an output, without escape codes and without the glyph a line
// opens with (R11.3).
const wordsOf = (text) =>
	strip(text)
		.split("\n")
		.map((line) => line.replace(new RegExp(`^(\\s*)(${GLYPHS.map(escapeRegex).join("|")})(?=\\s)`), "$1"))
		.join("\n")
		.split(/\s+/)
		.filter(Boolean);

// Every word of `plain` is in `decorated`, in the same order.
function keepsWords(decorated, plain, label) {
	const found = wordsOf(decorated);
	let at = 0;
	for (const word of wordsOf(plain)) {
		const next = found.indexOf(word, at);
		assert.ok(next >= 0, `${label}: the word ${show(word)} of the plain output is missing or out of order in\n${strip(decorated)}`);
		at = next + 1;
	}
}

// The true colour in force where `needle` starts.
function colourAt(line, needle) {
	const at = line.indexOf(needle);
	assert.ok(at >= 0, `expected ${show(needle)} in ${show(line)}`);
	const codes = [...line.slice(0, at).matchAll(/\x1b\[(?:38;2;(\d+;\d+;\d+)|39)m/g)];
	return codes.at(-1)?.[1] ?? null;
}

// The one line of `text` whose words, without escapes, match `pattern`.
function lineOf(text, pattern) {
	const found = text.split("\n").find((line) => pattern.test(strip(line)));
	assert.ok(found !== undefined, `expected a line matching ${pattern} in:\n${strip(text)}`);
	return found;
}

// The line opens with the status's glyph, in its colour.
function opensWith(text, pattern, status) {
	const line = lineOf(text, pattern);
	const { symbol, value } = TOKENS.status[status];
	assert.match(
		strip(line),
		new RegExp(`^\\s*${escapeRegex(symbol)}\\s`),
		`expected the line to open with the ${status} glyph ${show(symbol)}, got ${show(strip(line))}`,
	);
	assert.equal(colourAt(line, symbol), rgb(value), `expected the ${status} colour ${value} on ${show(line)}`);
	return line;
}

// Runs one command in a pipe and in a terminal.
function both(root, argv, { terminal = TTY } = {}) {
	const plain = aria(argv, { cwd: root, terminal: PIPE });
	const seen = aria(argv, { cwd: root, terminal });
	assert.equal(seen.code, plain.code, `aria ${argv.join(" ")}: the exit code changed in a terminal`);
	const output = (result) => ({ code: result.code, out: result.stdout, err: result.stderr });
	return { plain: output(plain), seen: output(seen) };
}

const temporary = (t, prefix = "aria-output-") => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
};

const start = (root, runId, taskId) => {
	const result = run(root, ["start", runId, taskId]);
	assert.equal(result.code, 0, `start ${taskId}: ${result.stdout}${result.stderr}`);
};

function acceptT1(root, runId) {
	start(root, runId, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const result = run(root, ["accept", runId, "T1", handoff(root, "t1.json", HANDOFF_T1)]);
	assert.equal(result.code, 0, `accept T1: ${result.stdout}${result.stderr}`);
}

// A run with T1 accepted, T3 failed once and T2 pending.
async function mixedRun(t, options) {
	const root = workspace(t, options);
	const runId = await approvedRun(root);
	acceptT1(root, runId);
	start(root, runId, "T3");
	assert.equal(run(root, ["fail", runId, "T3", "--category", "other", "--repro", "gave up"]).code, 0);
	return { root, runId };
}

function releaseProject(t, { config = CONFIG } = {}) {
	const root = workspace(t, { config });
	writeFile(root, "package.json", '{ "name": "demo", "version": "0.3.0" }\n');
	writeFile(
		root,
		"CHANGELOG.md",
		"# Changelog\n\n## Unreleased\n\n### Added\n\n- The next thing.\n\n## 0.3.0 — 2026-01-02\n\n### Added\n\n- A thing. The app prints:\n\n" +
			"  pass  login works\n  fail  nothing\n\n## 0.2.0 — 2026-01-01\n\n- First.\n",
	);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "release files"]);
	const origin = temporary(t, "aria-origin-");
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
	return root;
}

// --- R11.2: status lines and last lines -------------------------------------------

test("R11.2: a fail line of validate opens with the error glyph, and so does the last line of a refused result", (t) => {
	const root = workspace(t);
	const stray = handoff(root, "stray.json", { ...HANDOFF_T1, changed_files: ["docs/outside.md"] });
	const { seen } = both(root, ["validate", "handoff", SPEC, stray]);
	assert.equal(seen.code, 1);
	opensWith(seen.out, /\bfail\b.*docs\/outside\.md/, "error");
	opensWith(seen.out, /: \d+ findings?\.$/, "error");
});

test("R11.2: the last line of a result that succeeded opens with the success glyph", async (t) => {
	const root = releaseProject(t);
	const runId = create(root);
	const cases = [
		[["validate", "config"], /aria\.config\.json is valid/],
		[["validate", "spec"], /1 spec: 0 findings\./],
		[["release", "check"], /release check: 0 findings\./],
		[["scope", "--base", "HEAD~1", "--head", "HEAD"], /changed since/],
		[["classify", "--base", "HEAD~1", "--head", "HEAD"], /^\W*required: /],
		[["run", "ready", runId], /dispatchable:/],
	];
	for (const [argv, last] of cases) {
		const { seen } = both(root, argv);
		assert.equal(seen.code, 0, `${argv.join(" ")}: ${seen.out}${seen.err}`);
		opensWith(seen.out, last, "success");
	}
});

test("R11.2: pass lines of gate open with the success glyph", (t) => {
	const root = releaseProject(t);
	const { plain, seen } = both(root, ["gate"]);
	assert.equal(plain.code, 0, `fixture: the gate must pass: ${plain.out}${plain.err}`);
	opensWith(seen.out, /\bpass\b\s+validate config/, "success");
	opensWith(seen.out, /\bpass\b\s+classify/, "success");
	opensWith(seen.out, /gate: \d+ checks passed\./, "success");
});

test("R11.2: info and warn lines open with their glyph", (t) => {
	const root = workspace(t);
	writeFile(root, "specs/0001-fixture/requirements.md", "# Old\n\n**Spec ID:** 0001\n**Status:** Superseded\n");
	const info = both(root, ["validate", "graph", SPEC]);
	assert.match(info.plain.out, /^ {2}info {2}/m, `fixture: an info line: ${info.plain.out}`);
	opensWith(info.seen.out, /\binfo\b\s+0001-fixture: Status Superseded/, "info");

	const other = workspace(t);
	writeFile(other, ".claude/settings.json", "{ not json");
	const warn = both(other, ["cleanup"]);
	assert.match(warn.plain.out, /^ {2}warn {2}/m, `fixture: a warn line: ${warn.plain.out}`);
	opensWith(warn.seen.out, /\bwarn\b\s+\.claude\/settings\.json/, "warning");
});

test("R11.2: a task's line opens with the glyph of its state, in run plan, ready and resume", async (t) => {
	const planned = workspace(t);
	const id = create(planned);
	const plan = both(planned, ["run", "plan", id]);
	for (const task of ["T1", "T2", "T3"]) opensWith(plan.seen.out, new RegExp(`\\b${task}\\s+backend\\s+depends on`), "pending");

	const { root, runId } = await mixedRun(t);
	const resumed = both(root, ["run", "resume", runId]);
	opensWith(resumed.seen.out, /\bT1\s+completed\b/, "success");
	opensWith(resumed.seen.out, /\bT2\s+pending\b/, "pending");
	opensWith(resumed.seen.out, /\bT3\s+failed\b/, "error");
	start(root, runId, "T3");
	const ready = both(root, ["run", "ready", runId]);
	opensWith(ready.seen.out, /^\W*T1\b/, "success");
	opensWith(ready.seen.out, /^\W*T3\b/, "running");
});

test("R11.2: run verify and run accept mark pass, fail and their verdict", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const passed = both(root, ["run", "verify", runId, "T1"]);
	opensWith(passed.seen.out, /\bpass\b\s+node tools\/check\.mjs/, "success");
	opensWith(passed.seen.out, /T1: verification passed\./, "success");

	writeFile(root, "src/lib/flag.txt", "FAIL\n");
	const failed = both(root, ["run", "verify", runId, "T1"]);
	opensWith(failed.seen.out, /\bfail\b\s+node tools\/check\.mjs/, "error");
	opensWith(failed.seen.out, /T1: verification failed\./, "error");

	const whole = { ...HANDOFF_T1, changed_files: ["src/lib/flag.txt", "src/lib/new.txt"] };
	const refused = aria(["run", "accept", runId, "T1", handoff(root, "t1.json", whole)], { cwd: root, terminal: TTY });
	assert.equal(refused.code, 1, refused.stdout);
	opensWith(refused.stdout, /\bfail\b\s+verification failed: node/, "error");
	opensWith(refused.stdout, /T1 refused:/, "error");
});

test("R11.2: the real binary decorates a standard output that is a terminal", (t) => {
	const root = workspace(t);
	const spawned = (args, env = {}) => {
		const result = spawnSync(process.execPath, [...args, BIN, "validate", "config"], {
			cwd: root,
			encoding: "utf8",
			env: { PATH: process.env.PATH, HOME: root, TERM: "xterm-256color", WT_SESSION: "1", COLORTERM: "truecolor", ...env },
		});
		assert.equal(result.status, 0, result.stdout + result.stderr);
		return result.stdout;
	};
	const terminal = spawned(["--import", "data:text/javascript,process.stdout.isTTY=true"]);
	opensWith(terminal, /is valid/, "success");
	const piped = spawned([], { FORCE_COLOR: "1", ARIA_ICONS: "nerd" });
	assert.equal(
		piped,
		"aria.config.json is valid: 5 agents (4 write, 1 read-only), 0 impact rules, specs in specs/, locale en.\n",
	);
});

// --- R11.1 ------------------------------------------------------------------------

test("R11.1: a pipe gets the plain bytes, whatever FORCE_COLOR, ARIA_ICONS and display.icons say", async (t) => {
	const root = releaseProject(t, { config: { ...CONFIG, display: { icons: "nerd" } } });
	const runId = await approvedRun(root);
	acceptT1(root, runId);
	const forced = pipe({ FORCE_COLOR: "1", ARIA_ICONS: "nerd", COLORTERM: "truecolor" });
	for (const argv of [
		["validate", "config"],
		["validate", "spec"],
		["gate"],
		["release", "check"],
		["release", "notes", "0.3.0"],
		["release", "plan", "0.3.0"],
		["cleanup"],
		["run", "plan", runId],
		["run", "status", runId],
		["run", "ready", runId],
		["run", "resume", runId],
		["run", "verify", runId, "T1"],
		["retro", runId],
	]) {
		const got = aria(argv, { cwd: root, terminal: forced });
		const output = got.stdout + got.stderr;
		assert.doesNotMatch(output, /\x1b|[\uE000-\uF8FF✓✗○■]/, `aria ${argv.join(" ")}: decorated in a pipe: ${show(output)}`);
		assert.doesNotMatch(output, /can start/, `aria ${argv.join(" ")}: a pipe keeps the plain words`);
	}
	const ready = aria(["run", "ready", runId], { cwd: root, terminal: forced }).stdout;
	assert.equal(
		ready,
		[
			"  T1  completed",
			"  T2  pending",
			"  T3  pending",
			`Run ${runId}: running; dispatchable: T2, T3.`,
		].join("\n"),
	);
});

test("R11.1: --json in a terminal is the same bytes as in a pipe", async (t) => {
	const root = releaseProject(t);
	const runId = await approvedRun(root);
	for (const argv of [
		["validate", "config", "--json"],
		["validate", "spec", "--json"],
		["gate", "--json"],
		["release", "check", "--json"],
		["release", "plan", "0.3.0", "--json"],
		["cleanup", "--json"],
		["run", "ready", runId, "--json"],
		["run", "status", runId, "--json"],
	]) {
		const { plain, seen } = both(root, argv, { terminal: tty({ FORCE_COLOR: "1", ARIA_ICONS: "nerd" }) });
		assert.equal(seen.out, plain.out, `aria ${argv.join(" ")}`);
		assert.equal(seen.err, plain.err, `aria ${argv.join(" ")}`);
		JSON.parse(seen.out);
	}
});

// --- R11.3, R11.6 -----------------------------------------------------------------

test("R11.3: the terminal output holds every word of the plain output, in the same order", async (t) => {
	const root = releaseProject(t);
	const runId = await approvedRun(root);
	acceptT1(root, runId);
	writeFile(root, ".claude/skills/demo/SKILL.md", "---\nname: demo\ndescription: demo\n---\n");
	const stray = handoff(root, "stray.json", { ...HANDOFF_T1, changed_files: ["docs/outside.md"] });
	for (const argv of [
		["validate", "config"],
		["validate", "spec"],
		["validate", "graph", SPEC],
		["validate", "handoff", SPEC, stray],
		["validate", "run", runId],
		["validate", "contracts"],
		["validate", "workflows"],
		["spec", "next"],
		["scope", "--base", "HEAD~1", "--head", "HEAD"],
		["classify", "--base", "HEAD~1", "--head", "HEAD"],
		["cleanup"],
		["gate"],
		["release", "check"],
		["release", "notes", "0.3.0"],
		["release", "plan", "0.3.0"],
		["release", "plan", "9.9.9"],
		["run", "plan", runId],
		["run", "status", runId],
		["run", "resume", runId],
		["run", "verify", runId, "T1"],
		["run", "close", runId],
		["retro", runId],
	]) {
		const { plain, seen } = both(root, argv);
		keepsWords(seen.out, plain.out, `aria ${argv.join(" ")}`);
		keepsWords(seen.err, plain.err, `aria ${argv.join(" ")} (stderr)`);
	}
});

test("R11.6: with NO_COLOR in a terminal the glyphs show and no escape code does", async (t) => {
	const { root, runId } = await mixedRun(t);
	const terminal = tty({ NO_COLOR: "1", FORCE_COLOR: "1" });
	for (const [argv, glyph] of [
		[["validate", "config"], TOKENS.status.success.symbol],
		[["run", "resume", runId], TOKENS.status.error.symbol],
		[["run", "ready", runId], TOKENS.status.pending.symbol],
	]) {
		const { plain, seen } = both(root, argv, { terminal });
		assert.doesNotMatch(seen.out, /\x1b/, `aria ${argv.join(" ")}: ${show(seen.out)}`);
		assert.match(seen.out, new RegExp(`^\\s*${escapeRegex(glyph)}\\s`, "m"), `aria ${argv.join(" ")}: ${seen.out}`);
		keepsWords(seen.out, argv[1] === "ready" ? plain.out.replace(/ +\(blocked:.*\)/g, "") : plain.out, argv.join(" "));
	}
});

test("R11.2: the glyph is the one of the chosen icon set; a terminal without Unicode gets ascii", (t) => {
	const last = (config, terminal) => {
		const root = workspace(t, { config });
		return strip(aria(["validate", "config"], { cwd: root, terminal }).stdout).trim();
	};
	const { success } = TOKENS.status;
	const opens = (line, glyph) => assert.ok(line.startsWith(`${glyph} aria.config.json`), `expected ${show(glyph)}, got ${show(line)}`);
	opens(last(CONFIG, tty({ ARIA_ICONS: "nerd" })), success.nerd);
	opens(last({ ...CONFIG, display: { icons: "nerd" } }, TTY), success.nerd);
	opens(last({ ...CONFIG, display: { icons: "ascii" } }, TTY), success.ascii);
	opens(last(CONFIG, { ...TTY, platform: "win32" }), success.ascii);
});

// --- R11.4 ------------------------------------------------------------------------

const word = (locale, key) => {
	const found = readRepoJson(`locales/${locale}.json`).experience.words[key];
	assert.ok(typeof found === "string" && found !== "", `locales/${locale}.json has no experience.words.${key}`);
	return found;
};

const readyLine = (text, id) => strip(lineOf(text, new RegExp(`^\\W*${id}\\b`)));

for (const locale of ["en", "pt-BR"]) {
	test(`R11.4: run ready says "can start" or "waits for" the unfinished dependencies (${locale})`, async (t) => {
		const root = workspace(t, { config: { ...CONFIG, locale } });
		const canStart = word(locale, "canStart");
		const waits = word(locale, "waitsFor");
		const runId = create(root);
		// Not approved yet: T1 and T3 can be dispatched once it is.
		let out = aria(["run", "ready", runId], { cwd: root, terminal: TTY }).stdout;
		for (const id of ["T1", "T3"]) assert.ok(readyLine(out, id).includes(canStart), `${id}: ${readyLine(out, id)}`);
		const waiting = readyLine(out, "T2");
		assert.ok(waiting.includes(`${waits} T1`), `T2: ${waiting}`);
		assert.ok(!waiting.includes(canStart), `T2 cannot start: ${waiting}`);
		assert.doesNotMatch(waiting, /not completed/);
		assert.match(strip(out), /dispatchable: T1, T3\./);

		const approved = await approvedRun(root);
		acceptT1(root, approved);
		start(root, approved, "T3");
		out = aria(["run", "ready", approved], { cwd: root, terminal: TTY }).stdout;
		for (const id of ["T1", "T3"]) assert.ok(!readyLine(out, id).includes(canStart), `${id}: ${readyLine(out, id)}`);
		const blocked = readyLine(out, "T2");
		assert.ok(blocked.includes('T3 of the same owner "backend" is running'), `T2 keeps its reason in full: ${blocked}`);
		assert.ok(!blocked.includes(canStart), `T2 cannot start: ${blocked}`);
	});
}

test("R11.4: a task at its attempt limit says so and never can start", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		start(root, runId, "T3");
		writeFile(root, "src/lib/attempt.txt", `${attempt}\n`);
		run(root, ["fail", runId, "T3", "--category", "other", "--repro", "flaky"]);
	}
	const line = readyLine(aria(["run", "ready", runId], { cwd: root, terminal: TTY }).stdout, "T3");
	assert.ok(line.includes("attempt limit reached"), line);
	assert.ok(!line.includes(word("en", "canStart")), line);
});

test("R11.4, R3.10: an owner with control characters is escaped in the reason of run ready", async (t) => {
	const owner = "x\u001b]52;c;Zm9v\u0007";
	const block = (id) =>
		`- [ ] **${id}** Task ${id} (\`backend\`) → R1.1\n\n  \`\`\`yaml task-meta\n  id: ${id}\n  owner: ${owner}\n` +
		"  depends_on: []\n  allowed_paths:\n    - src/lib/**\n  verification:\n    - node tools/check.mjs\n  ```\n";
	const root = workspace(t, {
		tasks: `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${block("T1")}\n${block("T2")}`,
		config: { ...CONFIG, agents: { ...CONFIG.agents, [owner.toLowerCase()]: CONFIG.agents.backend } },
	});
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	for (const terminal of [TTY, tty({ NO_COLOR: "1" })]) {
		const out = aria(["run", "ready", runId], { cwd: root, terminal }).stdout;
		assert.doesNotMatch(out, /\x1b\]|\x07/, `raw bytes of the owner: ${show(out)}`);
		assert.ok(out.includes(`same owner "${escapeControl(owner.toLowerCase())}"`), `the reason, escaped: ${show(out)}`);
	}
});

// --- R11.5 ------------------------------------------------------------------------

const questionLine = (text) => {
	const found = text.split("\n").filter((line) => line.includes("AskUserQuestion, exactly:"));
	assert.equal(found.length, 1, `one line with the approval question in ${show(text)}`);
	return found[0];
};

test("R11.5: the line with the approval question of run plan is the same bytes in a terminal", (t) => {
	for (const locale of ["en", "pt-BR"]) {
		const root = workspace(t, { config: { ...CONFIG, locale } });
		const runId = create(root);
		const { plain, seen } = both(root, ["run", "plan", runId]);
		assert.equal(questionLine(seen.out), questionLine(plain.out), `run plan in ${locale}`);
		assert.notEqual(seen.out, plain.out, "the other lines of run plan are decorated");
	}
});

test("R11.5: the line with the approval question of release plan is the same bytes in a terminal", (t) => {
	for (const locale of ["en", "pt-BR"]) {
		const root = releaseProject(t, { config: { ...CONFIG, locale } });
		const { plain, seen } = both(root, ["release", "plan", "0.3.0"]);
		assert.equal(plain.code, 0, `fixture: ${plain.out}${plain.err}`);
		assert.equal(questionLine(seen.out), questionLine(plain.out), `release plan in ${locale}`);
	}
});

// --- R11.2: quoted text -----------------------------------------------------------

test("R11.2: the output of a failed check gets no glyph and no colour", async (t) => {
	const root = workspace(t);
	writeFile(
		root,
		"tools/check.mjs",
		['  pass  login works', 'fail  checkout', 'warn  disk', 'info  build', 'T1: verification passed.']
			.map((line) => `console.log(${show(line)});\n`)
			.join("") + "process.exit(1);\n",
	);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const quoted = (text) => text.split("\n").filter((line) => /login works|checkout|disk|build|T1: verification passed/.test(line));
	const { plain, seen } = both(root, ["run", "verify", runId, "T1"]);
	assert.equal(quoted(plain.out).length, 5, `fixture: the check's output: ${plain.out}`);
	assert.deepEqual(quoted(seen.out), quoted(plain.out), "quoted lines must be byte for byte the plain ones");
	opensWith(seen.out, /\bfail\b\s+node tools\/check\.mjs/, "error");

	const accepted = aria(["run", "accept", runId, "T1", handoff(root, "t1.json", HANDOFF_T1)], { cwd: root, terminal: TTY });
	assert.equal(accepted.code, 1, accepted.stdout);
	assert.deepEqual(quoted(accepted.stdout), quoted(plain.out), "run accept quotes the output the same way");
});

test("R11.2, R3.10: a failed check's escape, carriage return and OSC 52 never reach the terminal", async (t) => {
	const hostile = "\u001b[31mred\u001b[0m\r\u001b]52;c;Zm9v\u0007done";
	const root = workspace(t);
	writeFile(root, "tools/check.mjs", `process.stdout.write(${show(`${hostile}\n`)});\nprocess.exitCode = 1;\n`);
	const runId = await approvedRun(root);
	start(root, runId, "T1");
	writeFile(root, "src/lib/new.txt", "new\n");
	const piped = aria(["run", "verify", runId, "T1"], { cwd: root, terminal: PIPE }).stdout;
	assert.ok(piped.includes("\u001b]52;c;Zm9v\u0007"), `R11.1: a pipe keeps the bytes it had: ${show(piped)}`);
	const check = (out, label) => {
		assert.doesNotMatch(out, /\r|\x07|\x1b\]|\x1b\[31m|\x1b\[0m/, `${label}: raw bytes of the check: ${show(out)}`);
		assert.ok(out.includes("\\u001b]52;c;Zm9v\\u0007"), `${label}: the sequence shows, escaped: ${show(out)}`);
	};
	check(aria(["run", "verify", runId, "T1"], { cwd: root, terminal: TTY }).stdout, "run verify");
	const plainTerminal = aria(["run", "verify", runId, "T1"], { cwd: root, terminal: tty({ NO_COLOR: "1" }) }).stdout;
	assert.doesNotMatch(plainTerminal, /\x1b/, show(plainTerminal));
	check(plainTerminal, "run verify with NO_COLOR");
	const accepted = aria(["run", "accept", runId, "T1", handoff(root, "t1.json", HANDOFF_T1)], { cwd: root, terminal: TTY });
	check(accepted.stdout, "run accept");
});

test("R11.2: release notes get no glyph and no colour", (t) => {
	const root = releaseProject(t);
	const { plain, seen } = both(root, ["release", "notes", "0.3.0"]);
	assert.match(plain.out, /pass {2}login works/, `fixture: ${plain.out}`);
	assert.equal(seen.out, plain.out);
});

test("R11.2: a file named like a status line gets no glyph and no colour", (t) => {
	const root = workspace(t);
	for (const name of ["pass  security-review", "fail  x", "warn  y", "info  z"]) writeFile(root, name, "x\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "change"]);
	const { plain, seen } = both(root, ["scope", "--base", "HEAD~1", "--head", "HEAD"]);
	const files = (text) => text.split("\n").filter((line) => /security-review|fail {2}x|warn {2}y|info {2}z/.test(line));
	assert.equal(files(plain.out).length, 4, `fixture: ${plain.out}`);
	assert.deepEqual(files(seen.out), files(plain.out), "a file's name is not ARIA's verdict");
});

// --- A QA driver (spec 0032): driven output, dormant tasks ------------------------

const OBSERVE = "node tools/observe.mjs";

function qaProject(t) {
	const block = (id, owner, requirements, depends, paths) =>
		`- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements}\n\n  \`\`\`yaml task-meta\n  id: ${id}\n` +
		`  depends_on: [${depends}]\n  allowed_paths:\n    - ${paths}\n  verification:\n    - node tools/check.mjs\n  \`\`\`\n`;
	const tasks =
		"# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n## Tasks\n\n" +
		[
			block("T1", "backend", "R1.1, R1.3", "", "src/lib/**"),
			block("T2", "frontend", "R1.2", "", "src/app/**"),
			block("T8", "test", "R1.1, R1.2", "T1, T2", "e2e/qa/**"),
			block("T9", "backend", "R1.1", "T8", "src/lib/**"),
			block("T10", "frontend", "R1.2", "T8", "src/app/**"),
		].join("\n") +
		"\n## QA driver\n\n```yaml qa-meta\nsteps:\n  - start: node tools/app.mjs\n" +
		`  - observe: ${OBSERVE}\nscenarios:\n  - S1: R1.1 | pass  login works\n  - S2: R1.2 | the cart lists the items\n` +
		"not_observable:\n  - R1.3: fail  a database constraint\ntest_task: T8\nfix_tasks: [T9, T10]\n```\n";
	const root = workspace(t, { tasks });
	writeFile(root, "e2e/JOURNEYS.md", `# Journeys\n\n## Driving the app\n\n- Start: \`node tools/app.mjs\`\n- Observe: \`${OBSERVE}\`\n`);
	writeFile(root, "tools/app.mjs", "console.log('started');\n");
	writeFile(root, "tools/observe.mjs", "console.log('  pass  login works');\nconsole.log('fail  checkout');\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa fixture"]);
	return root;
}

test("R11.2, R11.4: a driven app gets no glyph; a dormant task keeps its reason", async (t) => {
	const root = qaProject(t);
	const runId = await approvedRun(root);

	const ready = aria(["run", "ready", runId], { cwd: root, terminal: TTY }).stdout;
	const dormant = readyLine(ready, "T9");
	assert.ok(dormant.includes("dormant until a QA batch opens it"), `T9 keeps its reason in full: ${dormant}`);
	assert.ok(!dormant.includes(word("en", "canStart")), dormant);

	const planned = both(root, ["run", "plan", runId]);
	const scenario = (text) => strip(text).split("\n").find((line) => line.includes("login works"));
	assert.ok(scenario(planned.plain.out), `fixture: run plan prints the scenarios: ${planned.plain.out}`);
	assert.doesNotMatch(
		scenario(planned.seen.out),
		/^\s*[✓✗!i]\s/,
		`a scenario's text is read from a file: ${show(scenario(planned.seen.out))}`,
	);

	for (const [id, owner, path] of [["T1", "backend", "src/lib/new.txt"], ["T2", "frontend", "src/app/page.txt"]]) {
		start(root, runId, id);
		writeFile(root, path, `${id}\n`);
		const requirement = id === "T1" ? ["R1.1", "R1.3"] : ["R1.2"];
		const map = (value) => Object.fromEntries(requirement.map((key) => [key, value]));
		const body = { task: id, agent: owner, status: "completed", changed_files: [path], requirements: map("ok"), evidence: map("node tools/check.mjs"), understood: map("done") };
		const accepted = run(root, ["accept", runId, id, handoff(root, `${id}.json`, body)]);
		assert.equal(accepted.code, 0, `accept ${id}: ${accepted.stdout}${accepted.stderr}`);
	}
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "accepted"]);
	const opened = run(root, ["qa", "start", runId]);
	assert.equal(opened.code, 0, opened.stdout + opened.stderr);

	const { plain, seen } = both(root, ["run", "qa", "drive", runId, "observe"]);
	assert.equal(plain.code, 0, plain.out + plain.err);
	const quoted = (text) => text.split("\n").filter((line) => /login works|checkout/.test(line));
	assert.equal(quoted(plain.out).length, 2, `fixture: the app's output: ${plain.out}`);
	assert.deepEqual(quoted(seen.out), quoted(plain.out), "the app's output must be byte for byte the plain one");
	opensWith(seen.out, /Step observe of round 1/, "success");
});

// --- R11.7 ------------------------------------------------------------------------

test("R11.7: --help is the same in a terminal as in a pipe, with no glyph and no colour", (t) => {
	const root = workspace(t);
	for (const argv of [["--help"], ["-h"], ["run", "ready", "--help"]]) {
		const { plain, seen } = both(root, argv, { terminal: tty({ FORCE_COLOR: "1" }) });
		assert.equal(seen.out, plain.out, argv.join(" "));
		assert.doesNotMatch(seen.out, /\x1b|[✓✗○]/);
		assert.match(seen.out, /^Usage: aria <command> \[options\]\n/);
	}
});
