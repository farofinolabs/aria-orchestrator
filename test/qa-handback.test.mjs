// Spec 0032 (R1.14): the hand-back tool of a subagent is the one exception to
// the allow list of the `qa` agent, in every state the guard can be in. Every
// call goes through the hook itself (`hooks/tool-guard.mjs` as a process).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approvedRun, handoff, run } from "./helpers/run-cli.mjs";
import { SPEC, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const PLUGIN_ROOT = join(import.meta.dirname, "..");
const BIN = join(PLUGIN_ROOT, "bin", "aria.mjs");
const HOOK = join(PLUGIN_ROOT, "hooks", "tool-guard.mjs");

const VERDICTS = {
	SubagentHandback: "allow",
	subagenthandback: "deny",
	SubagentHandback2: "deny",
	mcp__x__SubagentHandback: "deny",
	Workflow: "deny",
};

const TASKS = `# Tasks - QA hand-back fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

- [ ] **T1** Task T1 (\`backend\`) → R1.1

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths: []
  verification:
    - node tools/check.mjs
  \`\`\`

- [ ] **T8** Task T8 (\`test\`) → R1.1

  \`\`\`yaml task-meta
  id: T8
  depends_on: [T1]
  allowed_paths:
    - e2e/qa/**
  verification:
    - node tools/check.mjs
  \`\`\`

- [ ] **T9** Task T9 (\`backend\`) → R1.1

  \`\`\`yaml task-meta
  id: T9
  depends_on: [T8]
  allowed_paths:
    - src/lib/**
  verification:
    - node tools/check.mjs
  \`\`\`

## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
scenarios:
  - S1: R1.1 | the order page shows the total
test_task: T8
fix_tasks: [T9]
\`\`\`
`;

function qaRoot(t) {
	const root = createWorkspace({ tasks: TASKS });
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFile(root, `specs/${SPEC}/requirements.md`, "# Requirements - QA hand-back fixture\n\n**Spec ID:** 0001\n**Status:** Approved\n\n- **R1.1** The order page shows the total.\n");
	writeFile(root, "e2e/JOURNEYS.md", "# Critical user journeys\n\n## Driving the app\n\n- Start: `node tools/app.mjs`\n");
	writeFile(root, "tools/app.mjs", "setTimeout(() => {}, 1000);\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa hand-back fixture"]);
	return root;
}

function verdict(root, toolName) {
	const result = spawnSync(process.execPath, [HOOK], {
		input: JSON.stringify({
			hook_event_name: "PreToolUse",
			cwd: root,
			agent_id: "agent-qa",
			agent_type: "aria-orchestrator:qa",
			tool_name: toolName,
			tool_input: toolName === "Workflow" ? { name: "aria-execute" } : { message: "the report" },
		}),
		env: { ...process.env, CLAUDE_PROJECT_DIR: root },
		encoding: "utf8",
		timeout: 15_000,
	});
	assert.equal(result.error, undefined, `the hook did not end for ${toolName}: ${result.error}`);
	if (result.status === 2 || /"permissionDecision":\s*"deny"/.test(result.stdout)) return "deny";
	return result.status === 0 ? "allow" : `exit ${result.status}: ${result.stderr}`;
}

function assertHandback(root, state) {
	const observed = Object.fromEntries(Object.keys(VERDICTS).map((name) => [name, verdict(root, name)]));
	assert.deepEqual(observed, VERDICTS, `${state}: verdicts of the hook for qa, expected ${JSON.stringify(VERDICTS)}, observed ${JSON.stringify(observed)}`);
}

test("R1.14: with no run, only the exact SubagentHandback is allowed to qa", (t) => {
	assertHandback(qaRoot(t), "no run");
});

test("R1.14: with a task running, only the exact SubagentHandback is allowed to qa", async (t) => {
	const root = qaRoot(t);
	const runId = await approvedRun(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, `start T1: ${started.stdout}${started.stderr}`);
	assertHandback(root, "a task running");
});

test("R1.14: with an open round, only the exact SubagentHandback is allowed to qa", async (t) => {
	const root = qaRoot(t);
	const runId = await approvedRun(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, `start T1: ${started.stdout}${started.stderr}`);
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
	assert.equal(accepted.code, 0, `accept T1: ${accepted.stdout}${accepted.stderr}`);
	const round = spawnSync(process.execPath, [BIN, "run", "qa", "start", runId, "--json"], { cwd: root, encoding: "utf8", timeout: 30_000 });
	assert.equal(round.status, 0, `qa start: expected exit 0, got ${round.status}: ${round.stdout}${round.stderr}`);
	assertHandback(root, "an open round");
});

for (const file of ["open.json", "manifest.json", "aria.config.json"]) {
	test(`R1.14: with a malformed ${file}, only the exact SubagentHandback is allowed to qa`, async (t) => {
		const root = qaRoot(t);
		const runId = await approvedRun(root);
		const runDir = join(root, ".aria/runs", runId);
		const path = {
			"open.json": join(runDir, "qa", "open.json"),
			"manifest.json": join(runDir, "manifest.json"),
			"aria.config.json": join(root, "aria.config.json"),
		}[file];
		if (file === "open.json") writeFile(root, join(".aria/runs", runId, "qa", "open.json"), "{ not json");
		else writeFileSync(path, "{ not json");
		assertHandback(root, `a malformed ${file}`);
	});
}
