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

// --- Spec 0021: expect_red, repeat and check layers in the graph (R1.1, R1.6, R1.7, R2.2, R3.2, R3.3) ---

const RED_CHECK = "node tools/exit.mjs 1";
const P21_CONFIG = { ...CONFIG, checks: { red: [RED_CHECK, "node tools/exit.mjs 2"], unit: ["node tools/check.mjs", "node tools/exit.mjs 0"] } };

function redTask({ id, dependsOn = [], red, repeat, verification = CHECK, requirement = "R1.1" }) {
	const list = (key, items) => (items === undefined ? "" : `  ${key}:\n${items.map((item) => `    - ${item}`).join("\n")}\n`);
	return `- [ ] **${id}** Task ${id} (\`backend\`) → ${requirement}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${dependsOn.join(", ")}]
  allowed_paths:
    - src/lib/**
${list("expect_red", red)}${repeat === undefined ? "" : `  repeat: ${repeat}\n`}${list("verification", verification)}  \`\`\`
`;
}

const redPlan = (...tasks) => PLAN_HEADER + tasks.join("\n");

function redGraph(t, tasks, config = CONFIG) {
	const root = workspace(t, { tasks: redPlan(...tasks), config });
	const { code, stdout, stderr } = ariaCli(["validate", "graph", "0001"], root);
	return { code, text: stdout + stderr };
}

const mentions = (text, ...words) => namesAll(text, ...words);

test("R1.1, R3.2: a task's node carries expect_red and expands check:<layer> in expect_red and verification, in order", (t) => {
	const root = workspace(t, {
		config: P21_CONFIG,
		tasks: redPlan(
			redTask({ id: "T1", red: ["check:red"], verification: ["check:unit", "node tools/last.mjs"] }),
			redTask({ id: "T2", dependsOn: ["T1"], red: [RED_CHECK], verification: ["check:ghost"], requirement: "R1.2" }),
		),
	});
	let graph;
	assert.doesNotThrow(() => {
		graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	}, "the config with checks loads");
	assert.deepEqual(parseTaskBlocks(redPlan(redTask({ id: "T1", red: [RED_CHECK] }))).tasks[0].taskMeta.expect_red, [RED_CHECK]);
	const [t1, t2] = graph.tasks;
	assert.deepEqual(t1.expect_red, P21_CONFIG.checks.red);
	assert.deepEqual(t1.verification, [...P21_CONFIG.checks.unit, "node tools/last.mjs"]);
	assert.deepEqual(t2.expect_red, [RED_CHECK]);
	assert.deepEqual(t2.verification, ["check:ghost"], "an unknown layer stays as written, for graph validation to report");
});

test("R1.6: an expect_red command that no task depending on it runs in its verification is reported; one that does is not", (t) => {
	const bad = redGraph(t, [redTask({ id: "T1", red: [RED_CHECK] }), redTask({ id: "T2", dependsOn: ["T1"], requirement: "R1.2" })]);
	assert.equal(bad.code, 1, bad.text);
	assert.ok(mentions(bad.text, "T1", RED_CHECK), bad.text);
	const good = redGraph(t, [redTask({ id: "T1", red: [RED_CHECK] }), redTask({ id: "T2", dependsOn: ["T1"], verification: [...CHECK, RED_CHECK], requirement: "R1.2" })]);
	assert.equal(good.code, 0, good.text);
});

test("R1.6: a task that does not depend on T1 does not prove its red command; a transitive dependant does", (t) => {
	const unrelated = redGraph(t, [
		redTask({ id: "T1", red: [RED_CHECK] }),
		redTask({ id: "T2", verification: [...CHECK, RED_CHECK], requirement: "R1.2" }),
	]);
	assert.equal(unrelated.code, 1, unrelated.text);
	assert.ok(mentions(unrelated.text, "T1", RED_CHECK), unrelated.text);
	const transitive = redGraph(t, [
		redTask({ id: "T1", red: [RED_CHECK] }),
		redTask({ id: "T2", dependsOn: ["T1"], requirement: "R1.2" }),
		redTask({ id: "T3", dependsOn: ["T2"], verification: [...CHECK, RED_CHECK], requirement: "R1.3" }),
	]);
	assert.equal(transitive.code, 0, transitive.text);
});

test("R1.6: the match is exact: another spelling of the command does not prove it, and an expanded layer does", (t) => {
	const near = redGraph(t, [
		redTask({ id: "T1", red: [RED_CHECK] }),
		redTask({ id: "T2", dependsOn: ["T1"], verification: ["node tools/exit.mjs 10"], requirement: "R1.2" }),
	]);
	assert.equal(near.code, 1, near.text);
	assert.ok(mentions(near.text, "T1", RED_CHECK), near.text);
	const layer = redGraph(t, [
		redTask({ id: "T1", red: ["check:red"] }),
		redTask({ id: "T2", dependsOn: ["T1"], verification: ["check:red"], requirement: "R1.2" }),
	], P21_CONFIG);
	assert.equal(layer.code, 0, layer.text);
});

test("R1.7: an expect_red command that is also in the task's own verification is reported, also through a layer", (t) => {
	const direct = redGraph(t, [
		redTask({ id: "T1", red: [RED_CHECK], verification: [...CHECK, RED_CHECK] }),
		redTask({ id: "T2", dependsOn: ["T1"], verification: [...CHECK, RED_CHECK], requirement: "R1.2" }),
	]);
	assert.equal(direct.code, 1, direct.text);
	assert.ok(mentions(direct.text, "T1", RED_CHECK), direct.text);
	const layer = redGraph(t, [
		redTask({ id: "T1", red: ["check:red"], verification: ["check:red"] }),
		redTask({ id: "T2", dependsOn: ["T1"], verification: ["check:red"], requirement: "R1.2" }),
	], P21_CONFIG);
	assert.equal(layer.code, 1, layer.text);
	assert.ok(mentions(layer.text, "T1", RED_CHECK), layer.text);
});

test("R2.2: a repeat that is not an integer from 1 to 5 is reported; 1 to 5 is not", (t) => {
	for (const repeat of ["0", "6", "-1", "2.5", "abc", "1e1"]) {
		const { code, text } = redGraph(t, [redTask({ id: "T1", repeat })]);
		assert.equal(code, 1, `${repeat}: ${text}`);
		assert.ok(mentions(text, "T1", "repeat"), `${repeat}: ${text}`);
	}
	for (const repeat of ["1", "3", "5"]) {
		const { code, text } = redGraph(t, [redTask({ id: "T1", repeat })]);
		assert.equal(code, 0, `${repeat}: ${text}`);
	}
});

test("R3.3: a task that cites a layer checks does not define is reported, in verification and in expect_red", (t) => {
	const inVerification = redGraph(t, [redTask({ id: "T1", verification: ["check:ghost"] })], P21_CONFIG);
	assert.equal(inVerification.code, 1, inVerification.text);
	assert.ok(mentions(inVerification.text, "T1", "ghost"), inVerification.text);
	const inRed = redGraph(t, [redTask({ id: "T1", red: ["check:ghost"] }), redTask({ id: "T2", dependsOn: ["T1"], verification: ["check:ghost"], requirement: "R1.2" })], P21_CONFIG);
	assert.equal(inRed.code, 1, inRed.text);
	assert.ok(mentions(inRed.text, "T1", "ghost"), inRed.text);
	const defined = redGraph(t, [redTask({ id: "T1", verification: ["check:unit"] })], P21_CONFIG);
	assert.equal(defined.code, 0, defined.text);
});
