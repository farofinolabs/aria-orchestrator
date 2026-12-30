// Spec 0032: what the tool guard allows to the `qa` agent
// (`aria-orchestrator:qa`), who may run the `run qa` commands, and the hook
// entry that runs the guard for every tool. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { decide } from "../hooks/tool-guard.mjs";
import { planContract, planDigest } from "../lib/run-state.mjs";
import { approvedRun, handoff, run } from "./helpers/run-cli.mjs";
import { SPEC, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const PLUGIN_ROOT = join(import.meta.dirname, "..");
const BIN = join(PLUGIN_ROOT, "bin", "aria.mjs");
const HOOK = join(PLUGIN_ROOT, "hooks", "tool-guard.mjs");
const HOST = "app.internal.test";
const NAVIGATE = "mcp__playwright__browser_navigate";
const SNAPSHOT = "mcp__playwright__browser_snapshot";
const FAKE_RUN = "20261127T120000Z-abcdef";
const OTHER_RUN = "20261127T130000Z-fedcba";

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA guard fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
`;

const JOURNEYS = `# Critical user journeys

## Driving the app

- Observe: \`node tools/observe.mjs\`
- Start: \`node tools/app.mjs\`
`;

function task(id, owner, depends, paths) {
	const allowed = paths.length === 0 ? "allowed_paths: []" : `allowed_paths:\n${paths.map((p) => `    - ${p}`).join("\n")}`;
	return `- [ ] **${id}** Task ${id} (\`${owner}\`) → R1.1

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${depends}]
  ${allowed}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

const TASKS = `# Tasks - QA guard fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${task("T1", "backend", "", [])}
${task("T8", "test", "T1", ["e2e/qa/**"])}
${task("T9", "backend", "T8", ["src/lib/**"])}
## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
  - observe: node tools/observe.mjs
browser_tools:
  - ${NAVIGATE}
  - ${SNAPSHOT}
scenarios:
  - S1: R1.1 | the order page shows the total
hosts:
  - ${HOST}
test_task: T8
fix_tasks: [T9]
\`\`\`
`;

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-qa-guard-")));
writeFileSync(join(scratch, "secret.txt"), "secret\n");
const roots = [];
after(() => {
	for (const dir of [scratch, ...roots]) rmSync(dir, { recursive: true, force: true });
});

function qaRoot() {
	const root = createWorkspace({ tasks: TASKS });
	roots.push(root);
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	writeFile(root, "e2e/JOURNEYS.md", JOURNEYS);
	writeFile(root, "tools/app.mjs", "setTimeout(() => {}, 1000);\n");
	writeFile(root, "tools/observe.mjs", 'console.log("ok");\n');
	writeFile(root, "src/lib/env.mjs", "export default 1;\n");
	writeFile(root, "docs/keys.md", "keys\n");
	writeFile(root, ".gitignore", ".aria/\nnode_modules/\n.env*\n.dev.vars*\n*.pem\n*.key\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa guard fixture"]);
	for (const path of [".env", ".ENV.local", "sub/.env.local", ".dev.vars", "certs/server.pem", "certs/SERVER.KEY"]) {
		writeFile(root, path, "secret\n");
	}
	symlinkSync(".env", join(root, "notes.txt"));
	symlinkSync(scratch, join(root, "outside"));
	return root;
}

// A run with its one ordinary task accepted, so that a round can open.
async function readyRun() {
	const root = qaRoot();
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
	return { root, runId };
}

// `open` has an open round; `idle` is approved with none. Tests share both and do not
// change them: a test that adds to one removes what it added.
let open;
let openProblem = "";
let idle;
before(async () => {
	idle = qaRoot();
	await approvedRun(idle);
	open = await readyRun();
	const started = spawnSync(process.execPath, [BIN, "run", "qa", "start", open.runId, "--json"], { cwd: open.root, encoding: "utf8", timeout: 30_000 });
	if (started.status !== 0) openProblem = `${started.stdout}${started.stderr}`;
});

function openRound() {
	assert.equal(openProblem, "", `aria run qa start did not open a round: ${openProblem}`);
	return open;
}

// --- Calls --------------------------------------------------------------------------

const QA = "aria-orchestrator:qa";
const call = (tool_name, tool_input = {}) => ({ tool_name, tool_input });
const bash = (command) => call("Bash", { command });
const browse = (url, extra = {}) => call(NAVIGATE, { url, ...extra });

function payload(root, request, agentType = QA) {
	return {
		hook_event_name: "PreToolUse",
		cwd: root,
		...(agentType === null ? {} : { agent_id: "agent-qa", agent_type: agentType }),
		...request,
	};
}

const denied = (root, request, agentType) =>
	decide(payload(root, request, agentType), { root })?.hookSpecificOutput?.permissionDecision === "deny";

const label = (request) => `${request.tool_name} ${JSON.stringify(request.tool_input)}`;

function assertDenied(root, requests, context = "") {
	const allowed = requests.filter((request) => !denied(root, request)).map(label);
	assert.deepEqual(allowed, [], `${context} expected the guard to refuse these calls of qa, and it allowed them`);
}

function assertAllowed(root, requests, context = "") {
	const refused = requests.flatMap((request) => {
		const verdict = decide(payload(root, request), { root })?.hookSpecificOutput;
		return verdict?.permissionDecision === "deny" ? [`${label(request)}: ${verdict.permissionDecisionReason}`] : [];
	});
	assert.deepEqual(refused, [], `${context} expected the guard to allow these calls of qa`);
}

const allowedCalls = (root, runId) => [
	call("Read", { file_path: join(root, "src/lib/old.txt") }),
	call("Read", { file_path: join(root, "src/lib/env.mjs") }),
	call("Read", { file_path: join(root, "docs/keys.md") }),
	call("Grep", { pattern: "old", path: "src" }),
	call("Grep", { pattern: "old", glob: "*.mjs" }),
	call("Glob", { pattern: "src/**/*.mjs" }),
	call("ToolSearch", { query: "select:mcp__playwright__browser_navigate" }),
	bash("cat src/lib/old.txt"),
	bash("head -n 5 src/lib/old.txt"),
	bash("ls -la src"),
	bash("grep -rn old src"),
	bash("rg -n old src"),
	bash(`aria run qa drive ${runId} observe`),
	bash(`aria run qa drive ${runId} start`),
];

const NEVER = [
	call("Write", { file_path: "src/lib/new.txt", content: "x" }),
	call("Edit", { file_path: "src/lib/old.txt", old_string: "a", new_string: "b" }),
	call("MultiEdit", { file_path: "src/lib/old.txt", edits: [] }),
	call("NotebookEdit", { notebook_path: "src/lib/n.ipynb" }),
	call("Agent", { prompt: "x" }),
	call("Task", { prompt: "x" }),
	call("Skill", { skill: "x" }),
	call("WebFetch", { url: "http://localhost:5173/" }),
	call("WebSearch", { query: "x" }),
	call("Workflow", { name: "aria-execute" }),
	call("Monitor", { command: "cat src/lib/old.txt" }),
	call("AToolThatDoesNotExist", {}),
	call("mcp__playwright__browser_click", { ref: "e1" }),
	call("mcp__db__run_sql", { value: "select 1" }),
];

// --- Allow list ------------------------------------------------------------------------

test("R1.1: with a round open and no task running, qa has Read, Grep, Glob, ToolSearch, its Bash commands and the plan's browser tools", () => {
	const { root, runId } = openRound();
	assertAllowed(root, [...allowedCalls(root, runId), browse("http://localhost:5173/orders"), call(SNAPSHOT, {})]);
});

test("R1.1: with no task running, every other tool is refused, one the guard does not know included", () => {
	assertDenied(idle, NEVER, "no round, no task:");
});

test("R1.1: with a round open, a tool outside the list and a browser tool the plan does not name are refused", () => {
	assertDenied(openRound().root, NEVER, "round open:");
});

test("R1.1: with a task running, the same calls are allowed and refused", (t) => {
	const { root, runId } = openRound();
	const plan = planContract(root, SPEC);
	const fake = `.aria/runs/${FAKE_RUN}`;
	writeFile(root, `${fake}/approved-plan.json`, JSON.stringify(plan));
	writeFile(root, `${fake}/manifest.json`, JSON.stringify({ run_id: FAKE_RUN, state: "running", spec: SPEC, approval: { digest: planDigest(plan) } }));
	writeFile(root, `${fake}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
	t.after(() => rmSync(join(root, fake), { recursive: true, force: true }));
	assertDenied(root, NEVER, "task running:");
	assertAllowed(root, [...allowedCalls(root, runId), browse("http://localhost:5173/")], "task running:");
});

test("R1.1, R1.7: with no open round, every MCP tool and drive are refused, and reading is not", () => {
	assertDenied(idle, [browse("http://localhost:5173/"), call(SNAPSHOT, {}), bash(`aria run qa drive ${FAKE_RUN} observe`)]);
	assertAllowed(idle, [call("Read", { file_path: "src/lib/old.txt" }), bash("cat src/lib/old.txt")]);
});

test("R1.1, R1.7: with two open rounds in the worktree, every MCP tool and drive are refused", (t) => {
	const { root, runId } = openRound();
	const copy = join(root, ".aria/runs", OTHER_RUN);
	cpSync(join(root, ".aria/runs", runId), copy, { recursive: true });
	t.after(() => rmSync(copy, { recursive: true, force: true }));
	const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
	writeFileSync(join(copy, "manifest.json"), JSON.stringify({ ...manifest, run_id: OTHER_RUN }));
	assertDenied(root, [browse("http://localhost:5173/"), call(SNAPSHOT, {}), bash(`aria run qa drive ${runId} observe`), bash(`aria run qa drive ${OTHER_RUN} observe`)]);
});

test("R1.1: a malformed open.json, manifest or aria.config.json refuses every call of qa, through the hook itself", (t) => {
	const { root, runId } = openRound();
	const requests = [call("Read", { file_path: "src/lib/old.txt" }), call("ToolSearch", { query: "x" }), bash("cat src/lib/old.txt"), browse("http://localhost:5173/"), call("Workflow", {})];
	for (const path of [`.aria/runs/${runId}/qa/open.json`, `.aria/runs/${runId}/manifest.json`, "aria.config.json"]) {
		const absolute = join(root, path);
		const saved = readFileSync(absolute);
		writeFileSync(absolute, "{ not json");
		try {
			const allowed = requests.filter((request) => {
				const result = spawnSync(process.execPath, [HOOK], {
					input: JSON.stringify(payload(root, request)),
					env: { ...process.env, CLAUDE_PROJECT_DIR: root },
					encoding: "utf8",
					timeout: 15_000,
				});
				return !(result.status === 2 || /"permissionDecision":"deny"/.test(result.stdout));
			});
			assert.deepEqual(allowed.map(label), [], `malformed ${path}: the guard allowed these calls of qa`);
		} finally {
			writeFileSync(absolute, saved);
		}
	}
});

test("R1.1: the rule is for aria-orchestrator:qa only; other actors keep their role", () => {
	const read = call("Read", { file_path: ".env" });
	const write = call("Write", { file_path: "docs/x.md", content: "x" });
	for (const [who, agentType] of [["the main session", null], ["a project agent named qa", "qa"], ["another plugin's qa", "other-plugin:qa"]]) {
		assert.equal(denied(idle, read, agentType), false, `${who}: a Read was refused`);
		assert.equal(denied(idle, write, agentType), false, `${who}: a Write with no task running was refused`);
	}
	assert.equal(denied(idle, read, "security"), false, "the security agent's Read was refused");
});

// --- Bash ---------------------------------------------------------------------------------

test("R1.1: sort is refused in every spelling, alone and after a pipe", () => {
	assertDenied(idle, [
		"sort src/lib/old.txt",
		"sort -o out.txt src/lib/old.txt",
		"sort -oout.txt src/lib/old.txt",
		"sort -ro out.txt src/lib/old.txt",
		"sort --output=out.txt src/lib/old.txt",
		"sort --output out.txt src/lib/old.txt",
		"sort --o=out.txt src/lib/old.txt",
		"sort --compress-program=sh src/lib/old.txt",
		"sort -T /tmp src/lib/old.txt",
		"/usr/bin/sort src/lib/old.txt",
		"cat src/lib/old.txt | sort -o out.txt",
		"cat src/lib/old.txt | sort",
	].map(bash));
});

test("R1.1: Bash is one plain read command or drive: no pipe, chain, redirection, substitution or other program", () => {
	const { root, runId } = openRound();
	assertDenied(root, [
		"cat src/lib/old.txt | head -1",
		"cat src/lib/old.txt; cat src/lib/old.txt",
		"cat src/lib/old.txt && ls",
		"cat src/lib/old.txt || ls",
		"cat src/lib/old.txt &",
		"cat src/lib/old.txt\nrm -r src",
		"cat src/lib/old.txt > copy.txt",
		"cat src/lib/old.txt >> copy.txt",
		"cat < src/lib/old.txt",
		"cat $(ls)",
		"cat `ls`",
		"FOO=1 cat src/lib/old.txt",
		"echo hello",
		"tail src/lib/old.txt",
		"wc -l src/lib/old.txt",
		"find src -name x",
		"sed -n 1p src/lib/old.txt",
		"git log",
		"node tools/observe.mjs",
		"curl http://localhost:5173/",
		"rg --pre=sh old src",
		"aria status",
		`aria run qa start ${runId}`,
		`aria run qa record ${runId} --file report.json`,
		`aria run qa route ${runId}`,
		`aria run close ${runId}`,
		`aria run qa drive ${runId} observe | cat`,
		`aria run qa drive ${runId} observe && ls`,
		`aria run qa drive ${runId} observe --root /tmp`,
		`aria run qa drive ${runId} observe extra`,
	].map(bash));
});

// --- R1.11 -----------------------------------------------------------------------------------

test("R1.11: Read refuses environment files and private keys, with case folded and links resolved, and paths outside the worktree", () => {
	const paths = [".env", ".ENV", ".ENV.local", "sub/.env.local", ".dev.vars", "certs/server.pem", "certs/SERVER.KEY", "notes.txt", "outside/secret.txt", "../secret.txt", "/etc/hosts"];
	assertDenied(idle, paths.map((path) => call("Read", { file_path: path.startsWith("/") || path.startsWith("..") ? path : join(idle, path) })));
	assertDenied(idle, [".env", ".Env", "notes.txt", "outside/secret.txt"].map((path) => call("Read", { file_path: path })), "relative:");
});

test("R1.11: Grep refuses a path or a glob that names an environment file, and a path outside the worktree", () => {
	assertDenied(idle, [
		...[".env", "certs/server.pem", "notes.txt", "outside", "/etc", ".."].map((path) => call("Grep", { pattern: "x", path })),
		...[".env*", ".e*", "**/.env", "{.env,x}", ".ENV*", "**/*.pem", "*.key", ".dev.vars*"].map((glob) => call("Grep", { pattern: "x", glob })),
	]);
});

test("R1.11: Glob refuses a pattern or a path outside the worktree, and one that names a secret file", () => {
	assertDenied(idle, [
		...["/etc/*", "../*", "src/../../*", "../../**/*.txt", "**/.env", ".env*", "**/*.pem"].map((pattern) => call("Glob", { pattern })),
		call("Glob", { pattern: "*", path: "/etc" }),
		call("Glob", { pattern: "*", path: ".." }),
		call("Glob", { pattern: "*", path: join(idle, "outside") }),
	]);
});

test("R1.11: a Bash read refuses secret files, globs, braces, ~, variables, links and paths outside the worktree", () => {
	assertDenied(idle, [
		"cat .env",
		"cat .ENV",
		"head .dev.vars",
		"cat certs/server.pem",
		"cat certs/SERVER.KEY",
		"cat notes.txt",
		"cat outside/secret.txt",
		"cat ../secret.txt",
		"cat /etc/hosts",
		"ls ..",
		"cat .e*",
		"cat .en?",
		"cat .[e]nv",
		"cat {.env,x}",
		"cat $F",
		"cat ${F}",
		"cat ~/x",
		"grep -r x /etc",
		"grep x .env",
		"rg x .env",
		"rg --hidden --glob=.env* .",
		"rg --hidden -g '.env*' .",
		"grep -r --include=.env* X .",
	].map(bash));
});

// --- R1.9 -----------------------------------------------------------------------------------------

test("R1.9: loopback addresses and a host of the plan are accepted", () => {
	const { root } = openRound();
	assertAllowed(root, [
		"http://localhost:5173/orders",
		"https://localhost/",
		"http://[::1]:5173/",
		"http://127.0.0.1:5173/",
		"http://127.0.0.2/",
		`http://${HOST}/orders`,
		`https://${HOST}:8443/`,
	].map((url) => browse(url)));
});

test("R1.9: every other address is refused, also nested", () => {
	const { root } = openRound();
	assertDenied(root, [
		...[
			"http://localhost.evil.example/",
			"http://127.0.0.1@evil.example/",
			"http://127.0.0.1.evil.example/",
			"http://user@localhost/",
			"http://:secret@localhost/",
			"http://128.0.0.1/",
			"http://10.0.0.1/",
			"http://evil.example/",
			`http://sub.${HOST}/`,
			`http://${HOST}.evil.example/`,
			"file:///etc/hosts",
			"ftp://localhost/",
			"data:text/html,x",
			"javascript:alert(1)",
			"view-source:http://localhost/",
			"localhost:5173",
			"//localhost/",
			"/orders",
			"not a url",
			"",
		].map((url) => browse(url)),
		browse("http://localhost/", { fields: [{ url: "http://evil.example/" }] }),
		call(NAVIGATE, { url: ["http://evil.example/"] }),
	]);
});

test("R1.9: an argument outside the allow list is refused at any depth and compared exactly; a listed one passes", () => {
	const { root } = openRound();
	assertAllowed(root, [
		call(SNAPSHOT, { element: "Total", ref: "e1", fullPage: true }),
		call(SNAPSHOT, { fields: [{ name: "q", type: "textbox", value: "a", ref: "e2" }], modifiers: ["Shift"] }),
		call(SNAPSHOT, { startElement: "a", startRef: "e1", endElement: "b", endRef: "e2", textGone: "x", time: 1, width: 800, height: 600 }),
	]);
	assertDenied(root, [
		call(SNAPSHOT, { filename: "shot.png" }),
		call(SNAPSHOT, { filePath: "/tmp/shot.png" }),
		browse("http://localhost/", { initScript: "alert(1)" }),
		call(SNAPSHOT, { FileName: "shot.png" }),
		call(SNAPSHOT, { Element: "Total" }),
		call(SNAPSHOT, { fields: [{ name: "q", filename: "x" }] }),
		call(SNAPSHOT, { values: [[{ filePath: "x" }]] }),
		call(SNAPSHOT, { anything: 1 }),
	]);
});

// --- R2.5 ----------------------------------------------------------------------------------------

test("R2.5: only the Lead and the controller agent may run qa start, qa record and qa route", () => {
	const commands = [
		`aria run qa start ${FAKE_RUN}`,
		`aria run qa record ${FAKE_RUN} --file report.json`,
		`aria run qa route ${FAKE_RUN}`,
		`node /plugin/bin/aria.mjs run qa route ${FAKE_RUN}`,
		`aria --json run qa start ${FAKE_RUN}`,
	];
	const wrong = [];
	for (const command of commands) {
		for (const agentType of ["backend", "test", "general-purpose", "security", QA]) {
			if (!denied(idle, bash(command), agentType)) wrong.push(`${agentType} was allowed: ${command}`);
		}
		for (const agentType of [null, "aria-orchestrator:controller"]) {
			if (denied(idle, bash(command), agentType)) wrong.push(`${agentType ?? "the Lead"} was refused: ${command}`);
		}
	}
	assert.deepEqual(wrong, []);
});

// --- The hook entry --------------------------------------------------------------------------------

const preToolUse = () => JSON.parse(readFileSync(join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse;

function everyToolHook() {
	const matching = preToolUse().filter((group) => group.matcher === "*");
	assert.equal(matching.length, 1, `expected one PreToolUse entry with matcher *, observed ${JSON.stringify(preToolUse().map((group) => group.matcher))}`);
	return matching[0];
}

function wired(root, request, agentType) {
	const [hook] = everyToolHook().hooks;
	return spawnSync("sh", ["-c", hook.command], {
		input: JSON.stringify(payload(root, request, agentType)),
		env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDE_PROJECT_DIR: root },
		encoding: "utf8",
		timeout: 15_000,
	});
}

test("R1.1: hooks.json runs the guard for every tool with one entry, after the existing ones, that fails closed", () => {
	const entry = everyToolHook();
	const matchers = preToolUse().map((group) => group.matcher);
	assert.deepEqual(matchers, ["Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__.*|Monitor", "Bash|Monitor", "AskUserQuestion", "*"]);
	assert.equal(entry.hooks.length, 1);
	assert.match(entry.hooks[0].command, /\/hooks\/tool-guard\.mjs" \|\| exit 2$/);
});

test("R1.1: the wired command lets a main-session Read pass with no output, and another actor's before any state is read", (t) => {
	const root = qaRoot();
	const main = wired(root, call("Read", { file_path: "src/lib/old.txt" }), null);
	assert.deepEqual([main.status, main.stdout, main.stderr], [0, "", ""]);
	writeFile(root, `.aria/runs/${FAKE_RUN}/manifest.json`, "{ not json");
	t.after(() => rmSync(join(root, ".aria"), { recursive: true, force: true }));
	const other = wired(root, call("Read", { file_path: "src/lib/old.txt" }), "security");
	assert.deepEqual([other.status, other.stdout], [0, ""], other.stderr);
});

test("R1.1: the wired command denies a tool of qa outside the existing matcher", () => {
	const result = wired(idle, call("Workflow", {}), QA);
	assert.match(result.stdout, /"permissionDecision":"deny"/, `exit ${result.status}, output ${result.stdout}`);
});
