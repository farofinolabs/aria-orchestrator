// `aria validate workflows`: the static checks on workflow scripts, and the
// workflows the plugin ships.

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REQUIRED_WORKFLOWS, workflowProblems } from "../lib/workflow-check.mjs";
import { aria } from "./helpers/run-cli.mjs";
import { workspace, writeFile } from "./helpers/workspace.mjs";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";

const PLUGIN_ROOT = join(import.meta.dirname, "..");

const GOOD = `export const meta = {
	name: "demo",
	description: "A demo workflow",
	phases: [{ title: "Read" }, { title: "Check" }],
};

phase("Read");
const found = await agent("Read the spec", { schema: { type: "object" }, model: "sonnet", effort: "low" });
phase("Check");
return { ok: found !== null, found };
`;

test("a well-formed workflow has no problem", () => {
	assert.deepEqual(workflowProblems("demo", GOOD), []);
});

test("meta must open the file and be a plain literal", () => {
	assert.match(workflowProblems("demo", `const x = 1;\n${GOOD}`).join(), /must open the file/);
	assert.match(workflowProblems("demo", "phase('x');\n").join(), /no `export const meta/);
	const computed = GOOD.replace('"A demo workflow"', "describe()");
	assert.match(workflowProblems("demo", computed).join(), /not a plain literal/);
	const spread = GOOD.replace('name: "demo",', 'name: "demo", ...extra,');
	assert.match(workflowProblems("demo", spread).join(), /not a plain literal/);
	const template = GOOD.replace('"A demo workflow"', "`A ${kind}`");
	assert.match(workflowProblems("demo", template).join(), /not a plain literal/);
});

test("meta.name matches the file and description is present", () => {
	assert.match(workflowProblems("other", GOOD).join(), /meta.name "demo" differs from the file "other"/);
	const noDescription = GOOD.replace('description: "A demo workflow",', "");
	assert.match(workflowProblems("demo", noDescription).join(), /meta.description is missing/);
});

test("each phase listed in meta is opened with the same title", () => {
	const renamed = GOOD.replace('phase("Check");', 'phase("Verify");');
	assert.match(workflowProblems("demo", renamed).join(), /phase "Check" is listed in meta but never opened/);
});

test("syntax errors are reported", () => {
	assert.match(workflowProblems("demo", GOOD.replace("return {", "return {{")).join(), /syntax/);
});

test("what the runtime refuses, or what hides a failure, is reported", () => {
	const cases = [
		['import { x } from "y";', /module import/],
		['const m = await import("y");', /module import/],
		['const fs = require("fs");', /require\(\)/],
		["const home = process.env.HOME;", /process/],
		['const out = execSync("ls");', /filesystem or shell/],
		["const now = Date.now();", /clock or randomness/],
		["const roll = Math.random();", /clock or randomness/],
		["const today = new Date();", /clock or randomness/],
		["const kept = [1, null].filter(Boolean);", /filter\(Boolean\) hides a null result/],
	];
	for (const [line, pattern] of cases) {
		const source = GOOD.replace('phase("Read");', `${line}\nphase("Read");`);
		assert.match(workflowProblems("demo", source).join(), pattern, line);
	}
	// A date built from a value the caller passed is deterministic.
	const fromArgs = GOOD.replace('phase("Read");', "const at = new Date(args.at);\nphase(\"Read\");");
	assert.deepEqual(workflowProblems("demo", fromArgs), []);
});

test("the shipped workflows pass and are the required set", () => {
	const result = aria(["validate", "workflows", "--json"], { cwd: PLUGIN_ROOT, pluginRoot: PLUGIN_ROOT });
	assert.equal(result.code, 0, result.stdout + result.stderr);
	const report = result.json();
	assert.equal(report.ok, true);
	for (const name of REQUIRED_WORKFLOWS) assert.deepEqual(report.workflows[`workflows/${name}.js`], [], name);
});

test("a consumer repository: the plugin's workflows and its own are checked", (t) => {
	const root = workspace(t);
	writeFile(root, ".claude/workflows/mine.js", GOOD.replace('name: "demo"', 'name: "other"'));
	const result = aria(["validate", "workflows", "--json"], { cwd: root, pluginRoot: PLUGIN_ROOT });
	assert.equal(result.code, 1);
	const report = result.json();
	assert.deepEqual(report.workflows[".claude/workflows/mine.js"], ['meta.name "other" differs from the file "mine"']);
	assert.deepEqual(report.workflows["workflows/aria-plan.js"], []);
});

test("a plugin missing a required workflow fails", (t) => {
	const plugin = realpathSync(mkdtempSync(join(tmpdir(), "aria-plugin-")));
	t.after(() => rmSync(plugin, { recursive: true, force: true }));
	writeFile(plugin, "workflows/aria-plan.js", GOOD.replace('name: "demo"', 'name: "aria-plan"'));
	const root = workspace(t);
	const result = aria(["validate", "workflows"], { cwd: root, pluginRoot: plugin });
	assert.equal(result.code, 1);
	assert.match(result.stdout, /workflows\/aria-execute\.js: file missing/);
	assert.match(result.stdout, /workflows\/aria-review\.js: file missing/);
});

// The model policy reaches the workflows: no agent() call falls back to the
// session's model.
test("every agent() names its model, directly or through a plugin agent", () => {
	const call = (options) => GOOD.replace('{ schema: { type: "object" }, model: "sonnet", effort: "low" }', options);
	assert.deepEqual(workflowProblems("demo", call('{ agentType: CONTROLLER, schema: {} }')), []);
	assert.deepEqual(workflowProblems("demo", call('{ agentType: "aria-orchestrator:security" }')), []);
	assert.deepEqual(workflowProblems("demo", call('{ agentType: "Explore", model: "sonnet", effort: "medium" }')), []);
	assert.match(workflowProblems("demo", call("{ schema: {} }")).join(), /agent\(\) at line 8 names no model/);
	assert.match(workflowProblems("demo", call('{ agentType: "Explore" }')).join(), /agent\(\) at line 8 uses the built-in "Explore" without a model/);
	assert.match(workflowProblems("demo", GOOD.replace('agent("Read the spec", { schema: { type: "object" }, model: "sonnet", effort: "low" })', 'agent("Read the spec")')).join(), /agent\(\) at line 8 names no model/);
});

// --- Spec 0017: what the plan workflow shows and when it asks for security ----------

const PLAN_RUN = "20261214T000000Z-abcdef";

// What a raw step returns: the command's stdout.
const out = (value) => ({ stdout: JSON.stringify(value) });

// Runs aria-plan against simulated agents. The impact agent runs the real
// `aria classify` in a fixture project; the plan step prints `tasks`.
async function planWith(t, tasks) {
	const root = workspace(t);
	const agentImpl = (prompt, { label = "", agentType }) => {
		if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
		if (label.startsWith("graph:")) return out({ ok: true, findings: [] });
		if (label.startsWith("create:")) return out({ ok: true, run: { run_id: PLAN_RUN } });
		if (label.startsWith("plan:")) {
			return out({
				ok: true,
				run_id: PLAN_RUN,
				state: "awaiting_approval",
				plan_digest: "0123456789ab".repeat(5).slice(0, 64),
				approval_prefix: "0123456789ab",
				approval_question: {},
				tasks,
			});
		}
		if (label.startsWith("impact:")) {
			const files = JSON.parse(prompt.match(/printf '%s' '(\[.*\])'/)[1]);
			const list = join(root, "classify-files.json");
			writeFileSync(list, JSON.stringify(files));
			return out(aria(["classify", "--files", list, "--json"], { cwd: root }).json());
		}
		if (label.startsWith("security:")) return { findings: [], blocks_dispatch: false };
		throw new Error(`unexpected agent call ${label}`);
	};
	return runWorkflow("aria-plan", { spec: "0001-fixture" }, agentImpl);
}

const planTask = (id, owner, allowed_paths) => ({
	id,
	owner,
	depends_on: [],
	allowed_paths,
	verification: ["node tools/check.mjs"],
});
const ranSecurity = (planned) => planned.calls.some((call) => call.label?.startsWith("security:"));

test("R2.6, R3.3 (0017): a lead task on .GitHub/workflows makes the plan high impact and runs the security step", async (t) => {
	const planned = await planWith(t, [planTask("T1", "lead", [".GitHub/workflows/x.yml"])]);
	assert.equal(planned.result.high_impact, true, JSON.stringify(planned.result));
	assert.equal(ranSecurity(planned), true);
	assert.ok(planned.phases.includes("Security"));
	// R2.6: the path goes to the classifier as written, and the classifier requires security.
	const impact = planned.calls.find((call) => call.label?.startsWith("impact:"));
	assert.ok(impact.prompt.includes('".GitHub/workflows/x.yml"'), impact.prompt);
	assert.deepEqual(planned.result.classifier?.required, ["security"]);
});

test("R2.6 (0017): a non-lead task on a case variant of a governance path is high impact through the classifier alone", async (t) => {
	const planned = await planWith(t, [planTask("T1", "backend", [".GitHub/workflows/x.yml"])]);
	assert.deepEqual(planned.result.classifier?.required, ["security"]);
	assert.equal(planned.result.high_impact, true);
	assert.equal(ranSecurity(planned), true);
});

test("R3.3 (0017): a plan with a lead task is always high impact, in any case of the owner", async (t) => {
	for (const owner of ["lead", "Lead", "LEAD"]) {
		const planned = await planWith(t, [planTask("T1", "backend", ["src/lib/a.mjs"]), planTask("T2", owner, ["docs/x.md"])]);
		assert.equal(planned.result.high_impact, true, owner);
		assert.equal(ranSecurity(planned), true, owner);
		assert.equal(planned.result.security_missing, false, owner);
	}
});

test("R3.3 (0017): an agents-only plan on a documentation path stays low impact", async (t) => {
	const planned = await planWith(t, [planTask("T1", "backend", ["docs/x.md"]), planTask("T2", "frontend", ["docs/y.md"])]);
	assert.equal(planned.result.high_impact, false, JSON.stringify(planned.result));
	assert.equal(ranSecurity(planned), false);
	assert.deepEqual(planned.phases, ["Reality check", "Graph"]);
});

test("R3.2 (0017): the plan workflow asks for each task's verification and returns it", async (t) => {
	const tasks = [planTask("T1", "backend", ["docs/x.md"])];
	const planned = await planWith(t, tasks);
	// Spec 0029, R3.1: the tasks come whole from the stdout of `run plan`.
	const step = planned.calls.find((call) => call.label?.startsWith("plan:"));
	assert.deepEqual(step.schema.properties, { stdout: { type: "string" } });
	assert.ok(step.prompt.includes(`aria run plan ${PLAN_RUN} --json`), step.prompt);
	assert.deepEqual(planned.result.plan.tasks[0].verification, ["node tools/check.mjs"]);
});
