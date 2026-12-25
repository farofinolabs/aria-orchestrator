// Spec 0026, R1 to R4: the sigma fold, the site build's impact rules, the
// handoffs exception of run state and the one spelling of a control file.
// Each test names the R#.# it proves. Greek letters are \u escapes so that no
// editor normalises them.

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decide } from "../hooks/tool-guard.mjs";
import { foldCase } from "../lib/execution-graph.mjs";
import { fileMatchesRule } from "../lib/impact.mjs";
import { approvalStatus, planDigest, readManifest } from "../lib/run-state.mjs";
import { aria, approvedRun, presentAndClick, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, workspace, writeFile } from "./helpers/workspace.mjs";

const SIGMA = "\u03A3";
const SMALL_SIGMA = "\u03C3";
const FINAL_SIGMA = "\u03C2";
const ALPHA = "\u0391";
const SMALL_ALPHA = "\u03B1";

// --- R1: the fold -----------------------------------------------------------

test("R1.1: foldCase turns every sigma into U+03C3, alone and at the end of a word", () => {
	for (const [input, expected] of [
		[SIGMA, SMALL_SIGMA],
		[SMALL_SIGMA, SMALL_SIGMA],
		[FINAL_SIGMA, SMALL_SIGMA],
		[`${ALPHA}${SIGMA}`, `${SMALL_ALPHA}${SMALL_SIGMA}`],
		[`${SMALL_ALPHA}${FINAL_SIGMA}`, `${SMALL_ALPHA}${SMALL_SIGMA}`],
		// Two sigmas: every occurrence, not only the first.
		[`${FINAL_SIGMA} ${FINAL_SIGMA}`, `${SMALL_SIGMA} ${SMALL_SIGMA}`],
	]) {
		assert.equal(foldCase(input), expected, `foldCase of ${escaped(input)} gave ${escaped(foldCase(input))}, expected ${escaped(expected)}`);
	}
});

const escaped = (text) =>
	[...text].map((char) => (char.codePointAt(0) < 128 ? char : `\\u${char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`)).join("");

test("R1.2: a positive rule with a sigma next to `*` matches, whatever sigma each side spells", () => {
	for (const [file, rule] of [
		[`docs/${ALPHA}${SIGMA}b.md`, `docs/${ALPHA}${SIGMA}*`],
		[`docs/${SMALL_ALPHA}${FINAL_SIGMA}b.md`, `docs/${SMALL_ALPHA}${FINAL_SIGMA}*`],
		[`docs/${ALPHA}${SIGMA}b.md`, `docs/${SMALL_ALPHA}${FINAL_SIGMA}*`],
	]) {
		assert.equal(fileMatchesRule(file, [rule]), true, `${escaped(file)} against ${escaped(rule)}: expected a match`);
	}
});

test("R1.3: the 0017 folds stay: long s, Kelvin and every printable ASCII string", () => {
	assert.equal(foldCase("\u017F"), "s");
	assert.equal(foldCase("\u212A"), "k");
	const printable = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).join("");
	for (const text of [printable, ...printable, "Docs/README.md", "SRC/**/*.PEM"]) {
		assert.equal(foldCase(text), text.toLowerCase(), JSON.stringify(text));
	}
});

test("R1.4: a `!` exclusion is compared as written, without the sigma fold", () => {
	const rule = ["docs/**", `!docs/${SMALL_ALPHA}${FINAL_SIGMA}*`];
	for (const [file, expected] of [
		[`docs/${ALPHA}${SIGMA}b.md`, true],
		[`docs/${SMALL_ALPHA}${SMALL_SIGMA}b.md`, true],
		[`docs/${SMALL_ALPHA}${FINAL_SIGMA}b.md`, false],
	]) {
		assert.equal(fileMatchesRule(file, rule), expected, `${escaped(file)}: expected ${expected}`);
	}
});

// --- R2: the repository's own impact rules ----------------------------------

const REPOSITORY = join(import.meta.dirname, "..");

function classify(file) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-classify-")));
	try {
		const list = join(dir, "files.json");
		writeFileSync(list, JSON.stringify([file]));
		const result = aria(["classify", "--files", list, "--json"], { cwd: REPOSITORY });
		assert.equal(result.code, 0, result.stdout + result.stderr);
		return result.json();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const reasonFor = (result, rule) => result.reasons.find((entry) => entry.rule === rule);

test("R2.1: .nvmrc requires a security review, by the rule site-build", () => {
	const result = classify(".nvmrc");
	assert.ok(result.required.includes("security"), JSON.stringify(result));
	assert.deepEqual(reasonFor(result, "site-build"), { agent: "security", rule: "site-build", files: [".nvmrc"] });
});

test("R2.2: assets/brand/brand-tokens.json recommends a security review, by the rule site", () => {
	const file = "assets/brand/brand-tokens.json";
	const result = classify(file);
	assert.ok(result.recommended.includes("security"), JSON.stringify(result));
	assert.deepEqual(reasonFor(result, "site"), { agent: "security", rule: "site", files: [file] });
});

test("R2.3: site/src/styles.css requires no security review and site/scripts/build.mjs does", () => {
	const styles = classify("site/src/styles.css");
	assert.ok(!styles.required.includes("security"), JSON.stringify(styles));
	const build = classify("site/scripts/build.mjs");
	assert.ok(build.required.includes("security"), JSON.stringify(build));
});

// --- R3: only the exact handoffs directory leaves run state -----------------

const RUN = "20261127T120000Z-abcdef";
const backend = { agent_id: "a1", agent_type: "backend" };
const controller = { agent_id: "g4", agent_type: "aria-orchestrator:controller" };

const write = (file_path, actor = {}) => ({ ...actor, tool_name: "Write", tool_input: { file_path } });
const edit = (file_path, actor = {}) => ({ ...actor, tool_name: "Edit", tool_input: { file_path } });
const notebook = (notebook_path, actor = {}) => ({ ...actor, tool_name: "NotebookEdit", tool_input: { notebook_path } });
const bash = (command, actor = {}) => ({ ...actor, tool_name: "Bash", tool_input: { command } });

const reasonOf = (root, payload) => {
	const result = decide({ cwd: root, ...payload }, { root });
	return result?.hookSpecificOutput?.permissionDecision === "deny" ? result.hookSpecificOutput.permissionDecisionReason : null;
};

const RUN_STATE_REASON = /run state is not written by a subagent/;
const SENSITIVE = /is in the run's sensitive set/;

function assertDenied(root, payload, pattern) {
	const reason = reasonOf(root, payload);
	const what = `${payload.agent_type ?? "main session"} ${payload.tool_name} ${escaped(JSON.stringify(payload.tool_input))}`;
	assert.ok(reason !== null, `${what}: allowed, expected a denial matching ${pattern}`);
	assert.match(reason, pattern, what);
}

function assertAllowed(root, payload) {
	const what = `${payload.agent_type ?? "main session"} ${payload.tool_name} ${JSON.stringify(payload.tool_input)}`;
	assert.equal(reasonOf(root, payload), null, `${what}: denied, expected allowed`);
}

// A running task T1 whose approved plan gives `owner` the `paths`.
function startRunningTask(root, { owner = "backend", paths = ["src/lib/**"] } = {}) {
	const plan = { spec: SPEC, nodes: [{ id: "T1", owner, allowed_paths: paths }] };
	writeFile(root, `.aria/runs/${RUN}/approved-plan.json`, JSON.stringify(plan));
	writeFile(root, `.aria/runs/${RUN}/manifest.json`, JSON.stringify({ state: "running", spec: SPEC, approval: { digest: planDigest(plan) } }));
	writeFile(root, `.aria/runs/${RUN}/tasks/T1.json`, JSON.stringify({ task_id: "T1", state: "running" }));
}

const VARIANTS = [
	".aria/HANDOFFS/x.json",
	".aria/Handoffs/x.json",
	".aria/handoff\u017F/x.json",
	".ARIA/handoffs/x.json",
];

test("R3.1: with no task running, a subagent's Write or Edit of a case variant of the handoffs is denied as run state", (t) => {
	const root = workspace(t);
	for (const path of [...VARIANTS, ".aria/handoffs-x/y.json"]) {
		for (const actor of [backend, controller]) {
			assertDenied(root, write(path, actor), RUN_STATE_REASON);
			assertDenied(root, edit(path, actor), RUN_STATE_REASON);
		}
	}
});

test("R3.2: with no task running, a subagent's Bash write to a case variant of the handoffs is denied as run state", (t) => {
	const root = workspace(t);
	for (const path of VARIANTS) {
		assertDenied(root, bash(`echo x > ${path}`, backend), RUN_STATE_REASON);
		assertDenied(root, bash(`echo x | tee ${path}`, controller), RUN_STATE_REASON);
	}
	assertDenied(root, bash("mkdir -p .aria/HANDOFFS/x", backend), RUN_STATE_REASON);
});

test("R3.3: with a task running, a Write of a case variant of the handoffs is denied with the sensitive-set reason", (t) => {
	const root = workspace(t);
	startRunningTask(root);
	for (const path of VARIANTS) {
		for (const actor of [{}, backend, controller]) assertDenied(root, write(path, actor), SENSITIVE);
	}
});

test("R3.3: every run-state site of the guard denies a case variant to the main session, even inside its territory", (t) => {
	const root = workspace(t);
	// The territory names the variant itself, so only the sensitive set can deny.
	startRunningTask(root, { owner: "lead", paths: [".aria/HANDOFFS/**"] });
	assertDenied(root, write(".aria/HANDOFFS/x.json"), SENSITIVE);
	assertDenied(root, notebook(".aria/HANDOFFS/x"), SENSITIVE);
	assertDenied(root, bash("mkdir -p .aria/HANDOFFS"), SENSITIVE);
	assertDenied(root, bash("echo x > .aria/HANDOFFS/x"), SENSITIVE);
});

test("R3.5: every run-state site of the guard still denies .aria/runs, even inside the main session's territory", (t) => {
	const root = workspace(t);
	startRunningTask(root, { owner: "lead", paths: [".aria/runs/x/**"] });
	assertDenied(root, write(".aria/runs/x/y.json"), SENSITIVE);
	assertDenied(root, notebook(".aria/runs/x"), SENSITIVE);
	assertDenied(root, bash("mkdir -p .aria/runs/x"), SENSITIVE);
	assertDenied(root, notebook(".aria/runs/x", backend), RUN_STATE_REASON);
	assertDenied(root, bash("mkdir -p .aria/runs/x", backend), RUN_STATE_REASON);
});

test("R3.1, R3.2: a subagent's NotebookEdit and mkdir of a case variant of the handoffs are denied", (t) => {
	const root = workspace(t);
	assertDenied(root, notebook(".aria/HANDOFFS/x", backend), RUN_STATE_REASON);
	assertDenied(root, bash("mkdir -p .aria/HANDOFFS/x", backend), RUN_STATE_REASON);
});

test("R3.4: the exact .aria/handoffs/ is decided as before, with no task and with one running", (t) => {
	const idle = workspace(t);
	for (const actor of [backend, controller]) {
		assertAllowed(idle, write(".aria/handoffs/x.json", actor));
		assertAllowed(idle, edit(".aria/handoffs/sub/x.json", actor));
		assertAllowed(idle, bash("echo x > .aria/handoffs/x.json", actor));
		assertAllowed(idle, bash("mkdir -p .aria/handoffs", actor));
	}
	const busy = workspace(t);
	startRunningTask(busy);
	assertAllowed(busy, write(".aria/handoffs/x.json"));
	assertAllowed(busy, write(".aria/handoffs/x.json", controller));
	// A writer's territory never held the handoffs: that reason, not the sensitive set.
	assertDenied(busy, write(".aria/handoffs/x.json", backend), /is outside the running task's territory/);
});

test("R3.5: a subagent never writes .aria/runs in any case", (t) => {
	const root = workspace(t);
	for (const path of [".ARIA/RUNS/x", ".aria/Runs/x"]) {
		assertDenied(root, write(path, backend), RUN_STATE_REASON);
		assertDenied(root, edit(path, controller), RUN_STATE_REASON);
		assertDenied(root, bash(`echo x > ${path}`, backend), RUN_STATE_REASON);
	}
});

// --- R4: one spelling of a control file -------------------------------------

const CONTROL = ".claude/settings.json";

const withBackendPaths = (paths) => ({
	...CONFIG,
	agents: { ...CONFIG.agents, backend: { ...CONFIG.agents.backend, allowedPaths: paths } },
});

const oneTask = (path) => `# Tasks

**Spec ID:** 0001
**Status:** Approved

- [ ] **T1** Settings task (\`backend\`) → R1.1

  Body of task T1.

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - ${path}
  verification:
    - node tools/check.mjs
  \`\`\`
`;

const changeSettings = (root) => writeFile(root, CONTROL, '{ "hooks": {}, "changed": true }\n');

test("R4.1: approvalStatus tolerates a planned control edit whose fold equals the control file's", async (t) => {
	const root = workspace(t);
	const runId = await approvedRun(root);
	changeSettings(root);
	const manifest = readManifest(root, runId);
	const changed = `${CONTROL} changed after the approval`;
	for (const planned of [[], [".claude/settings.local.json"], ["src/lib/**"]]) {
		const { reasons } = approvalStatus(root, manifest, { plannedControlEdits: planned });
		assert.deepEqual(reasons, [changed], JSON.stringify(planned));
	}
	for (const planned of [[CONTROL], [".Claude/Settings.json"], [".CLAUDE/\u017FETTINGS.JSON"]]) {
		const status = approvalStatus(root, manifest, { plannedControlEdits: planned });
		assert.deepEqual(status, { valid: true, reasons: [] }, escaped(JSON.stringify(planned)));
	}
});

test("R4.2: a task that lists .claude/settings.json still starts after the file changes, one that does not is refused", async (t) => {
	const config = withBackendPaths([CONTROL, "src/lib/**"]);
	for (const [path, code] of [[CONTROL, 0], ["src/lib/**", 1]]) {
		const root = workspace(t, { tasks: oneTask(path), config });
		const runId = await approvedRun(root);
		changeSettings(root);
		const started = run(root, ["start", runId, "T1"]);
		assert.equal(started.code, code, `${path}: ${started.stdout}${started.stderr}`);
		if (code === 1) assert.match(started.json().error, /settings\.json changed after the approval/);
	}
});

// `run create` may also refuse the case variant (R4.4's rule); when it does
// not, the entry counts as a planned control edit at `start`.
test("R4.2: a task entry in another case counts as a planned control edit at start", async (t) => {
	const entry = ".Claude/Settings.json";
	const root = workspace(t, { tasks: oneTask(entry), config: withBackendPaths([".Claude/**"]) });
	const created = run(root, ["create", SPEC]);
	if (created.code !== 0) {
		assert.ok((created.stdout + created.stderr).includes(entry), created.stdout + created.stderr);
		return;
	}
	const runId = created.json().run.run_id;
	await presentAndClick(root, runId);
	const recorded = run(root, ["record-approval", runId]);
	assert.equal(recorded.code, 0, recorded.stdout + recorded.stderr);
	changeSettings(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, started.stdout + started.stderr);
});

test("R4.3: validate config reports a case variant of a control file, naming the agent, the entry and the exact spelling", (t) => {
	for (const entry of [".Claude/settings.json", ".CLAUDE/SETTINGS.JSON"]) {
		const root = workspace(t, { config: withBackendPaths(["src/lib/**", entry]) });
		const result = aria(["validate", "config", "--json"], { cwd: root });
		const output = result.stdout + result.stderr;
		assert.equal(result.code, 1, `${entry}: expected exit 1, got ${result.code}: ${output}`);
		for (const named of ["backend", entry, CONTROL]) assert.ok(output.includes(named), `${entry}: expected ${named} in ${output}`);
	}
});

test("R4.3: the exact spelling and names that are no control file stay valid", (t) => {
	for (const entry of [CONTROL, ".claude/Settings.local.json", "docs/Settings.json"]) {
		const root = workspace(t, { config: withBackendPaths(["src/lib/**", entry]) });
		const result = aria(["validate", "config", "--json"], { cwd: root });
		assert.equal(result.code, 0, `${entry}: ${result.stdout}${result.stderr}`);
	}
});

test("R4.4: validate graph reports a task listing a case variant of a control file, naming the task, the entry and the exact spelling", (t) => {
	const entry = ".Claude/settings.json";
	// The territory holds the variant, so only the new rule can report it.
	const config = withBackendPaths([".Claude/**", CONTROL]);
	const exact = workspace(t, { tasks: oneTask(CONTROL), config });
	const valid = aria(["validate", "graph", SPEC, "--json"], { cwd: exact });
	assert.equal(valid.code, 0, valid.stdout + valid.stderr);

	const root = workspace(t, { tasks: oneTask(entry), config });
	const result = aria(["validate", "graph", SPEC, "--json"], { cwd: root });
	const output = result.stdout + result.stderr;
	assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output}`);
	const finding = result.json().findings.find((text) => text.includes(entry));
	assert.ok(finding, `expected a finding naming ${entry}: ${output}`);
	assert.match(finding, /\bT1\b/);
	assert.ok(finding.includes(CONTROL), `expected the exact spelling in: ${finding}`);
});
