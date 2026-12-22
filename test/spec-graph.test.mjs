import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/config.mjs";
import {
	buildExecutionGraph,
	globsOverlap,
	pathFitsTerritory,
	resolveSpec,
} from "../lib/execution-graph.mjs";
import {
	definedRequirements,
	expandRequirementTokens,
	extractHeader,
	parseDependencyGraphSection,
	parseTaskBlocks,
} from "../lib/spec-parsing.mjs";
import { CONFIG, SPEC, TASKS, workspace, writeFile } from "./helpers/workspace.mjs";

test("requirement ranges expand to individual ids", () => {
	assert.deepEqual([...expandRequirementTokens("covers R1.2–R1.4 and R2.1")], [
		"R1.2",
		"R1.3",
		"R1.4",
		"R2.1",
	]);
	assert.deepEqual([...expandRequirementTokens("R3.1-3.2")], ["R3.1", "R3.2"]);
});

test("header and defined requirements", () => {
	const source = "# Req\n\n**Spec ID:** 0007\n**Status:** Approved (2026-11-27)\n\n- **R1.1** a\n- **R1.2** b\n";
	assert.deepEqual(extractHeader(source), {
		id: "0007",
		statusText: "Approved (2026-11-27)",
		category: "Approved",
	});
	assert.deepEqual([...definedRequirements(source)], ["R1.1", "R1.2"]);
});

test("task blocks carry owner, requirements and task-meta", () => {
	const { tasks } = parseTaskBlocks(TASKS);
	assert.deepEqual(
		tasks.map((t) => t.id),
		["T1", "T2", "T3"],
	);
	assert.equal(tasks[1].owner, "backend");
	assert.deepEqual([...tasks[1].requirements], ["R1.2"]);
	assert.deepEqual(tasks[1].taskMeta.depends_on, ["T1"]);
	assert.deepEqual(tasks[2].taskMeta.allowed_paths, []);
});

test("manual verification section collects exceptions in both locales", () => {
	for (const heading of ["## Manual/external verification", "## Verificação manual/externa"]) {
		const { tasks, manualExceptions } = parseTaskBlocks(
			`- [x] **T1** Do (\`backend\`) → R1.1\n\n${heading}\n\n- R1.2 checked by hand\n`,
		);
		assert.equal(tasks.length, 1);
		assert.equal(tasks[0].done, true);
		assert.deepEqual([...manualExceptions], ["R1.2"]);
	}
});

test("dependency graph section: arrows and one-level tree, prose ignored", () => {
	const source = [
		"## Dependency graph",
		"",
		"```text",
		"T1 ──► T2 ──► T3",
		"T4",
		"├── T5",
		"└── T6",
		"```",
		"",
		"T9 depends on nothing; this prose mentions T8 and T7.",
	].join("\n");
	assert.deepEqual(parseDependencyGraphSection(source), {
		T2: ["T1"],
		T3: ["T2"],
		T5: ["T4"],
		T6: ["T4"],
	});
	assert.equal(parseDependencyGraphSection("no graph here"), null);
});

test("pathFitsTerritory: exact, glob, exclusion and traversal", () => {
	const territory = ["src/app/**", "!src/app/api/**", "config.json"];
	assert.ok(pathFitsTerritory("src/app/page.tsx", territory));
	assert.ok(!pathFitsTerritory("src/app/api/route.ts", territory));
	assert.ok(pathFitsTerritory("config.json", territory));
	assert.ok(!pathFitsTerritory("config.json-evil", territory));
	assert.ok(!pathFitsTerritory("src/app/../../etc/passwd", territory));
	assert.ok(!pathFitsTerritory("src/application.ts", territory));
	assert.ok(!pathFitsTerritory("src/app/page.tsx", []));
});

test("globsOverlap compares directory bases at any depth", () => {
	assert.ok(globsOverlap("src/components/**", "src/components/schedule/**"));
	assert.ok(globsOverlap("src/lib/**", "src/lib/**"));
	assert.ok(!globsOverlap("src/lib/**", "src/app/**"));
	assert.ok(!globsOverlap("!src/lib/**", "src/lib/**"));
});

test("resolveSpec needs exactly one match", (t) => {
	const root = workspace(t);
	writeFile(root, "specs/0002-other/tasks.md", "");
	const specsDir = join(root, "specs");
	assert.equal(resolveSpec(specsDir, "0001").name, SPEC);
	assert.equal(resolveSpec(specsDir, SPEC).name, SPEC);
	assert.equal(resolveSpec(specsDir, "000").name, undefined);
});

test("graph: explicit empty allowed_paths means no writes; a missing key inherits the territory", (t) => {
	const tasks = [
		"- [ ] **T1** Empty (`backend`) → R1.1",
		"",
		"  ```yaml task-meta",
		"  depends_on: []",
		"  allowed_paths: []",
		"  ```",
		"",
		"- [ ] **T2** Inherit (`frontend`) → R1.2",
		"",
		"- [ ] **T3** Narrow (`frontend`) → R1.3",
		"",
		"  ```yaml task-meta",
		"  allowed_paths: [src/app/**]",
		"  ```",
		"",
		"- [ ] **T4** Ghost (`ghost`) → R1.1",
		"",
	].join("\n");
	const root = workspace(t, { tasks });
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	const [t1, t2, t3, t4] = graph.tasks;
	assert.deepEqual(t1.allowed_paths, []);
	assert.deepEqual(t2.allowed_paths, ["src/app/**", "src/components/**", "!src/app/api/**"]);
	// The owner's exclusion carries over to a narrowed list.
	assert.deepEqual(t3.allowed_paths, ["src/app/**", "!src/app/api/**"]);
	// No explicit graph: file order is the fallback dependency.
	assert.deepEqual(t2.depends_on, ["T1"]);
	assert.deepEqual(t2.inputs, [
		`specs/${SPEC}/requirements.md`,
		`specs/${SPEC}/design.md`,
		`specs/${SPEC}/tasks.md`,
	]);
	assert.deepEqual(t2.verification, ["node tools/check.mjs"]);
	assert.equal(t4.unknownOwner, true);
	assert.deepEqual(t4.allowed_paths, []);
	assert.deepEqual(t4.verification, ["npm test"]);
});

test("graph: an owner named like an Object prototype key is unknown", (t) => {
	const root = workspace(t, { tasks: "- [ ] **T1** Proto (`constructor`) → R1.1\n" });
	const [node] = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root)).tasks;
	assert.equal(node.unknownOwner, true);
	assert.deepEqual(node.verification, ["npm test"]);
});

// --- Spec 0009, R1: a plan whose full-suite check would deadlock ------------------

const BIN = fileURLToPath(new URL("../bin/aria.mjs", import.meta.url));

function ariaCli(args, cwd) {
	const result = spawnSync(process.execPath, [BIN, ...args], {
		cwd,
		encoding: "utf8",
		env: { ...process.env, NO_COLOR: "1" },
	});
	return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function planTask(id, title, owner, requirement, dependsOn, allowedPaths, verification) {
	return `- [ ] **${id}** ${title} (\`${owner}\`) → ${requirement}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${dependsOn.join(", ")}]
  allowed_paths:
${allowedPaths.map((path) => `    - ${path}`).join("\n")}
  verification:
${verification.map((command) => `    - ${command}`).join("\n")}
  \`\`\`
`;
}

const PLAN_HEADER = "# Tasks - deadlock fixture\n\n**Spec ID:** 0001\n**Status:** Approved\n\n";
const CHECK = ["node tools/check.mjs"];
const FULL_SUITE = ["npm test"];

// The shape of the cancelled 0007 run: T1 (test, R1.1) feeds T2, which runs
// the whole suite, while T3 also cites R1.1 and is not an ancestor of T2.
function deadlockPlan({ t2DependsOn = ["T1"], t2Verification = FULL_SUITE } = {}) {
	return (
		PLAN_HEADER +
		[
			planTask("T1", "Failing tests", "test", "R1.1", [], ["e2e/**"], CHECK),
			planTask("T2", "Runs the suite", "backend", "R1.2", t2DependsOn, ["src/server/**"], t2Verification),
			planTask("T3", "Makes them pass", "backend", "R1.1", ["T1"], ["src/lib/**"], CHECK),
		].join("\n")
	);
}

const namesAll = (output, ...words) =>
	output.split("\n").some((line) => words.every((word) => line.includes(word)));

test("R1.1, R1.2: a full-suite task that holds a test task red until a later writer is a finding and exits 1", (t) => {
	const root = workspace(t, { tasks: deadlockPlan() });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T2", "T1", "T3", "R1.1"), `no finding names T2, T1, T3 and R1.1:\n${stdout}${stderr}`);
});

test("R1.1: an ancestor test task reached through another task still counts", (t) => {
	const tasks =
		PLAN_HEADER +
		[
			planTask("T1", "Failing tests", "test", "R1.1", [], ["e2e/**"], CHECK),
			planTask("T2", "Middle", "backend", "R1.2", ["T1"], ["src/server/**"], CHECK),
			planTask("T3", "Makes them pass", "backend", "R1.1", ["T1"], ["src/lib/**"], CHECK),
			planTask("T4", "Runs the suite", "backend", "R1.3", ["T2"], ["src/db/**"], FULL_SUITE),
		].join("\n");
	const root = workspace(t, { tasks });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T4", "T1", "T3", "R1.1"), `${stdout}${stderr}`);
});

test("R1.3: no finding when every writer of the test task's requirements is T or an ancestor of T", (t) => {
	const root = workspace(t, { tasks: deadlockPlan({ t2DependsOn: ["T1", "T3"] }) });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 0, stdout + stderr);
	assert.match(stdout, /0 findings/);
});

test("R1.3: a task whose check is not the full suite is never a finding", (t) => {
	const root = workspace(t, { tasks: deadlockPlan({ t2Verification: CHECK }) });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 0, stdout + stderr);
});

// --- Spec 0020: modifies_protected in task-meta (R6.2, R6.3) ----------------------------

function protectedPlan(modifies, allowed = ["e2e/**"]) {
	const list = modifies.map((entry) => `    - ${JSON.stringify(entry)}`).join("\n");
	return `${PLAN_HEADER}- [ ] **T1** Change a protected test (\`test\`) → R1.1

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
${allowed.map((path) => `    - ${path}`).join("\n")}
  modifies_protected:
${list}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

const PROTECTED_CONFIG = { ...CONFIG, tests: { protected: ["e2e/**"] } };

function graphOf(t, modifies, allowed) {
	const root = workspace(t, { tasks: protectedPlan(modifies, allowed), config: PROTECTED_CONFIG });
	return ariaCli(["validate", "graph", "0001"], root);
}

test("R6.2: a modifies_protected list of exact protected files inside allowed_paths passes the graph", (t) => {
	const { code, stdout, stderr } = graphOf(t, ["e2e/a.spec.ts", "e2e/deep/b.spec.ts"]);
	assert.equal(code, 0, stdout + stderr);
	assert.match(stdout, /0 findings/);
});

test("R6.3: an entry outside allowed_paths is reported", (t) => {
	const { code, stdout, stderr } = graphOf(t, ["e2e/other/a.spec.ts"], ["e2e/specs/**"]);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T1", "e2e/other/a.spec.ts", "modifies_protected"), stdout + stderr);
});

test("R6.3: an entry that matches no tests.protected pattern is reported", (t) => {
	const root = workspace(t, { tasks: protectedPlan(["e2e/a.spec.ts"]), config: { ...CONFIG, tests: { protected: ["contract/**"] } } });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T1", "e2e/a.spec.ts", "modifies_protected"), stdout + stderr);
});

test("R6.3: with no tests.protected, any modifies_protected entry is reported", (t) => {
	const root = workspace(t, { tasks: protectedPlan(["e2e/a.spec.ts"]) });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T1", "e2e/a.spec.ts", "modifies_protected"), stdout + stderr);
});

test("R6.3: an entry with * is reported", (t) => {
	for (const entry of ["e2e/**/checkout.spec.ts", "e2e/*.spec.ts", "e2e/**"]) {
		const { code, stdout, stderr } = graphOf(t, [entry]);
		assert.equal(code, 1, `${entry}: ${stdout}${stderr}`);
		assert.ok(namesAll(stdout + stderr, "T1", entry, "modifies_protected"), `${entry}: ${stdout}${stderr}`);
	}
});

test("R6.3: an entry with .. or that is not normalised is reported", (t) => {
	for (const entry of ["e2e/../e2e/a.spec.ts", "../e2e/a.spec.ts", "./e2e/a.spec.ts", "/e2e/a.spec.ts", "e2e//a.spec.ts", "e2e\\a.spec.ts"]) {
		const { code, stdout, stderr } = graphOf(t, [entry]);
		assert.equal(code, 1, `${entry}: ${stdout}${stderr}`);
		assert.ok(namesAll(stdout + stderr, "T1", "modifies_protected"), `${entry}: ${stdout}${stderr}`);
	}
});

test("R6.3: an entry that starts with ! is reported", (t) => {
	const { code, stdout, stderr } = graphOf(t, ["!e2e/**"]);
	assert.equal(code, 1, stdout + stderr);
	assert.ok(namesAll(stdout + stderr, "T1", "!e2e/**", "modifies_protected"), stdout + stderr);
});

test("R6.2: a task without modifies_protected is unaffected", (t) => {
	const root = workspace(t, { config: PROTECTED_CONFIG });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	assert.equal(code, 0, stdout + stderr);
});
