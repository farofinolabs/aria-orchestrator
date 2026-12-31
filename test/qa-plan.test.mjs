// Spec 0032: the QA driver of a plan (`yaml qa-meta`), its validation, the
// contract and plan digest, the `qa` config keys and the failure limits by
// batch. Observed through `aria validate graph`, `aria run create`, the plan
// contract, the config loader and the defect record. Each test names the R#.#
// it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ConfigError, normalizeConfig } from "../lib/config.mjs";
import { planContract, planDigest, readDefects, recordDefect, taskIsBlockedByDefects } from "../lib/run-state.mjs";
import { aria, create, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

const show = (value) => JSON.stringify(value);

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
- **R1.2** The cart page lists the items.
- **R1.3** Totals are stored with a database constraint.

The journey J1 of the registry is in scope.
`;

const registry = (driving) => `# Critical user journeys

## J1: Order

1. Open the order page.

## Feature map

| Feature | Reach |
|---|---|
| Admin | \`node tools/in-the-feature-map.mjs\` |

## Driving the app

${driving}
`;

const DRIVING = [
	"- Start: `node tools/app.mjs` (starts the app with seeded data)",
	"- Open: http://localhost:5173",
	"- Observe: server logs, with `node tools/observe.mjs`",
	"- Stop: Ctrl-C in the start terminal",
].join("\n");

const BLOCK = {
	steps: ["- start: node tools/app.mjs", "- observe: node tools/observe.mjs"],
	browser_tools: ["- mcp__playwright__browser_navigate"],
	scenarios: [
		"- S1: R1.1 | the order page shows the total",
		"- S2: R1.2 | the cart page lists the items",
		"- S3: J1 | the confirmation page shows the order number",
	],
	hosts: [],
	not_observable: ["- R1.3: a database constraint, not visible from outside"],
	test_task: "T8",
	fix_tasks: "[T9, T10]",
};

function blockText(parts) {
	const lines = [];
	for (const [key, value] of Object.entries(parts)) {
		if (value === undefined) continue;
		if (!Array.isArray(value)) lines.push(`${key}: ${value}`);
		else if (value.length === 0) lines.push(`${key}: []`);
		else lines.push(`${key}:`, ...value.map((item) => `  ${item}`));
	}
	return lines.join("\n");
}

const fence = (text) => `## QA driver\n\n\`\`\`yaml qa-meta\n${text}\n\`\`\`\n`;

function task({ id, owner, requirements, depends = [], paths = [] }) {
	const allowed = paths.length === 0 ? "allowed_paths: []" : `allowed_paths:\n${paths.map((p) => `    - ${p}`).join("\n")}`;
	return `- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements}

  Body of task ${id}.

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${depends.join(", ")}]
  ${allowed}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

const TASKS = [
	{ id: "T1", owner: "backend", requirements: "R1.1, R1.3", paths: ["src/lib/**"] },
	{ id: "T2", owner: "frontend", requirements: "R1.2", paths: ["src/app/**"] },
	{ id: "T8", owner: "test", requirements: "R1.1, R1.2", depends: ["T1", "T2"], paths: ["e2e/qa/**"] },
	{ id: "T9", owner: "backend", requirements: "R1.1", depends: ["T8"], paths: ["src/lib/**"] },
	{ id: "T10", owner: "frontend", requirements: "R1.2", depends: ["T8"], paths: ["src/app/**"] },
];

function tasksMd({ tasks = TASKS, block = BLOCK, raw, extra = "" } = {}) {
	const text = raw ?? (block === null ? null : blockText(block));
	return `# Tasks - QA fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${tasks.map(task).join("\n")}
${text === null ? "" : fence(text)}${extra}`;
}

function qaWorkspace(t, { config = CONFIG, driving = DRIVING, journeysPath = "e2e/JOURNEYS.md", journeys, ...rest } = {}) {
	const root = workspace(t, { config, tasks: tasksMd(rest) });
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	const content = journeys === undefined ? registry(driving) : journeys;
	if (content !== null) writeFile(root, journeysPath, content);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa fixture"]);
	return root;
}

function validate(root) {
	const result = aria(["validate", "graph", SPEC, "--json"], { cwd: root });
	return { code: result.code, out: result.stdout + result.stderr };
}

function assertAccepted(t, options, label = "") {
	const root = qaWorkspace(t, options);
	const graph = validate(root);
	assert.equal(graph.code, 0, `${label}: expected validate graph to pass, got ${graph.code}: ${graph.out}`);
	const created = run(root, ["create", SPEC]);
	assert.equal(created.code, 0, `${label}: expected run create to pass: ${created.stdout}${created.stderr}`);
}

// Both `validate graph` and `run create` refuse, and the reason matches.
function assertRefused(t, options, reason, label) {
	const root = qaWorkspace(t, options);
	const graph = validate(root);
	assert.equal(graph.code, 1, `${label}: expected validate graph to refuse (exit 1), got ${graph.code}: ${graph.out}`);
	assert.match(graph.out, reason, `${label}: the refusal does not give the reason: ${graph.out}`);
	const created = run(root, ["create", SPEC]);
	assert.equal(created.code, 1, `${label}: expected run create to refuse, got ${created.code}: ${created.stdout}`);
	assert.match(created.stdout, reason, `${label}: run create does not give the reason: ${created.stdout}`);
}

const withBlock = (changes) => ({ block: { ...BLOCK, ...changes } });

// --- The block ----------------------------------------------------------------

test("R1.2, R1.3: a complete driver is accepted by validate graph and run create", (t) => {
	assertAccepted(t, {}, "the full block");
	assertAccepted(t, withBlock({ browser_tools: undefined, hosts: undefined, steps: ["- observe: node tools/observe.mjs"] }), "a back-end driver with no browser tool and no start");
	assertAccepted(t, withBlock({ hosts: ["- app.internal.test"] }), "a driver with a host");
});

const MALFORMED = [
	["an unknown key", `${blockText(BLOCK)}\nextra_key: 1`, /extra_key|qa-meta|line \d+/i],
	["a step the format does not define", blockText({ ...BLOCK, steps: [...BLOCK.steps, "- deploy: node tools/observe.mjs"] }), /deploy|qa-meta|line \d+/i],
	["a step with no name", blockText({ ...BLOCK, steps: [...BLOCK.steps, "- node tools/observe.mjs"] }), /step|qa-meta|line \d+/i],
	["a scenario with no `|`", blockText({ ...BLOCK, scenarios: ["- S1: R1.1 the order page shows the total", ...BLOCK.scenarios.slice(1)] }), /S1|scenario|qa-meta|line \d+/i],
	["a scenario with no expected text", blockText({ ...BLOCK, scenarios: ["- S1: R1.1 |", ...BLOCK.scenarios.slice(1)] }), /S1|scenario|expected|qa-meta|line \d+/i],
	["a key written twice", `${blockText(BLOCK)}\ntest_task: T8`, /test_task|twice|qa-meta|line \d+/i],
	["a line indented as nothing in the format", `${blockText(BLOCK)}\n        - mcp__playwright__browser_click`, /qa-meta|indent|line \d+/i],
	["a missing test_task", blockText({ ...BLOCK, test_task: undefined }), /test_task/i],
	["a test_task the plan does not have", blockText({ ...BLOCK, test_task: "T77" }), /T77|test_task/i],
	["a fix task the plan does not have", blockText({ ...BLOCK, fix_tasks: "[T9, T78]" }), /T78|fix_task/i],
];

for (const [label, raw, reason] of MALFORMED) {
	test(`R1.2, R1.3: the parser is strict and refuses ${label}`, (t) => {
		assertRefused(t, { raw }, reason, label);
	});
}

test("R1.2: a second qa-meta block is refused", (t) => {
	assertRefused(t, { extra: `\n${fence(blockText(BLOCK))}` }, /qa-meta|twice|one/i, "two blocks");
});

// --- The commands of the registry ----------------------------------------------

test("R1.2: a step's command must equal a code span of an item of `## Driving the app`", (t) => {
	const cases = [
		["a command the registry does not have", "- start: node tools/other.mjs", /start/i],
		["a command with one argument more", "- start: node tools/app.mjs --port=1", /start/i],
		["a prefix of the registry command", "- start: node tools/app", /start/i],
		["a command of another section", "- start: node tools/in-the-feature-map.mjs", /start/i],
		["the address of an item", "- start: http://localhost:5173", /start/i],
	];
	for (const [label, start, reason] of cases) {
		assertRefused(t, withBlock({ steps: [start, "- observe: node tools/observe.mjs"] }), reason, label);
	}
});

test("R1.2: a step that is `none yet` in the registry is refused with that reason", (t) => {
	const noStart = DRIVING.replace("`node tools/app.mjs` (starts the app with seeded data)", "none yet");
	assertRefused(t, { driving: noStart }, /start[\s\S]*(none yet|Driving the app|registry)|(none yet|Driving the app|registry)[\s\S]*start/i, "start is none yet");
	const noSpan = DRIVING.replace("`node tools/app.mjs`", "node tools/app.mjs");
	assertRefused(t, { driving: noSpan }, /start/i, "a command with no code span counts as none yet");
	assertRefused(t, withBlock({ steps: [...BLOCK.steps, "- stop: Ctrl-C"] }), /stop/i, "an item with no code span (Ctrl-C) is none yet");
	assertRefused(t, { journeys: null }, /start|observe|journeys|JOURNEYS|registry/i, "no registry file");
});

test("R1.2: a driver with a browser tool needs a start step", (t) => {
	assertRefused(t, withBlock({ steps: ["- observe: node tools/observe.mjs"] }), /start/i, "browser tool and no start");
});

test("R1.2: the registry is the one of tests.journeys", (t) => {
	const config = { ...CONFIG, tests: { journeys: "docs/JOURNEYS.md" } };
	assertAccepted(t, { config, journeysPath: "docs/JOURNEYS.md" }, "tests.journeys");
	assertRefused(t, { config }, /start|observe|journeys|JOURNEYS|registry/i, "the default path while tests.journeys names another");
});

// --- Scenarios -------------------------------------------------------------------

test("R1.3: a criterion left out of both lists is refused by name", (t) => {
	assertRefused(t, withBlock({ scenarios: [BLOCK.scenarios[0], BLOCK.scenarios[2]] }), /R1\.2/, "R1.2 left out");
	assertRefused(t, withBlock({ not_observable: undefined }), /R1\.3/, "R1.3 left out");
});

test("R1.3: a not observable criterion needs a reason, and a scenario needs a known criterion", (t) => {
	assertRefused(t, withBlock({ not_observable: ["- R1.3:"] }), /R1\.3|reason|line \d+/i, "no reason");
	assertRefused(t, withBlock({ scenarios: [...BLOCK.scenarios, "- S4: R9.9 | nothing"] }), /R9\.9|S4/, "a criterion the spec does not have");
});

// --- Browser tools ------------------------------------------------------------------

const FORBIDDEN = ["evaluate", "run_code", "javascript", "script", "upload", "file", "install", "drop", "exec", "eval", "sql", "shell", "command", "terminal", "delete", "write"];

for (const word of FORBIDDEN) {
	test(`R1.7: a browser tool whose tool part contains "${word}" is refused, with case folded`, (t) => {
		for (const name of [`mcp__playwright__browser_${word}_x`, `mcp__playwright__browser_${word.toUpperCase()}`]) {
			assertRefused(t, withBlock({ browser_tools: [`- ${name}`] }), new RegExp(name, "i"), name);
		}
	});
}

test("R1.7: a pattern and a name that is not mcp__<server>__<tool> are refused", (t) => {
	for (const name of ["mcp__playwright__*", "mcp__*__browser_navigate", "mcp__playwright__browser_*", "mcp__playwright", "Bash", "WebFetch"]) {
		assertRefused(t, withBlock({ browser_tools: [`- ${name}`] }), /browser_tools|tool/i, name);
	}
});

test("R1.7: observing tools are accepted, and only the tool part is checked for the forbidden words", (t) => {
	const tools = ["browser_navigate", "browser_snapshot", "browser_click", "browser_take_screenshot", "browser_console_messages"].map((tool) => `- mcp__playwright__${tool}`);
	assertAccepted(t, withBlock({ browser_tools: [...tools, "- mcp__filesystem_shell__browser_click"] }), "observing tools");
});

// --- The QA tasks ---------------------------------------------------------------------

const extra = (node) => [...TASKS, node];

test("R1.10: a QA test task that is not of a test category agent is refused", (t) => {
	const tasks = TASKS.map((node) => (node.id === "T8" ? { ...node, owner: "backend", paths: ["src/server/**"] } : node));
	assertRefused(t, { tasks }, /T8[\s\S]*test|test[\s\S]*T8/i, "test_task owned by backend");
});

test("R1.10: two QA fix tasks of one owner are refused, and so is a lead fix task", (t) => {
	const two = extra({ id: "T11", owner: "backend", requirements: "R1.1", depends: ["T8"], paths: ["src/server/**"] });
	assertRefused(t, { tasks: two, block: { ...BLOCK, fix_tasks: "[T9, T10, T11]" } }, /T11|T9|backend|one/i, "two backend fix tasks");
	const lead = extra({ id: "T11", owner: "lead", requirements: "R1.1", depends: ["T8"], paths: ["docs/qa.md"] });
	assertRefused(t, { tasks: lead, block: { ...BLOCK, fix_tasks: "[T9, T10, T11]" } }, /T11[\s\S]*(QA|fix)|(QA|fix)[\s\S]*T11/i, "a lead fix task");
});

test("R1.10: a QA task that an ordinary task depends on is refused", (t) => {
	for (const qa of ["T8", "T9"]) {
		const tasks = extra({ id: "T11", owner: "backend", requirements: "R1.1", depends: [qa], paths: ["src/server/**"] });
		assertRefused(t, { tasks }, new RegExp(`T11[\\s\\S]*${qa}|${qa}[\\s\\S]*T11`), `T11 depends on ${qa}`);
	}
});

test("R1.10: a QA task that is the only task citing a criterion is refused", (t) => {
	const tasks = TASKS.map((node) => (node.id === "T2" ? { ...node, requirements: "R1.1" } : node));
	assertRefused(t, { tasks }, /R1\.2/, "only QA tasks cite R1.2");
});

// --- The contract and the digest ---------------------------------------------------------

// The digest of the fixture with no block, taken before this spec.
const DIGEST_WITHOUT_BLOCK = "8e277d83066be8400802b7f6557e4cb6c4438115674aaa00d073ba8c48a859b1";

const digestOf = (t, options) => planDigest(planContract(qaWorkspace(t, options), SPEC));

test("R1.3, R1.7: a plan with no block keeps the digest it had", (t) => {
	assert.equal(digestOf(t, { block: null }), DIGEST_WITHOUT_BLOCK);
});

test("R1.3, R1.7: the block joins the contract, so every part of it changes the plan digest", (t) => {
	const root = qaWorkspace(t, {});
	const digest = () => planDigest(planContract(root, SPEC));
	const base = digest();
	assert.notEqual(base, digestOf(t, { block: null }), "the block is not in the digest");
	const changes = {
		"an expected text": { scenarios: ["- S1: R1.1 | the order page shows no total", ...BLOCK.scenarios.slice(1)] },
		"a browser tool": { browser_tools: [...BLOCK.browser_tools, "- mcp__playwright__browser_click"] },
		"a host": { hosts: ["- app.internal.test"] },
		"a step": { steps: [BLOCK.steps[0]] },
		"a reason": { not_observable: ["- R1.3: another reason"] },
		"a fix task": { fix_tasks: "[T9]" },
	};
	for (const [label, change] of Object.entries(changes)) {
		writeFile(root, `specs/${SPEC}/tasks.md`, tasksMd(withBlock(change)));
		assert.notEqual(digest(), base, `${label}: the digest did not change`);
	}
});

// --- Config -------------------------------------------------------------------------------

const withQa = (qa) => ({ ...CONFIG, qa });

function problemsOf(config) {
	try {
		normalizeConfig(config);
		return [];
	} catch (error) {
		assert.ok(error instanceof ConfigError, `${error}`);
		return error.problems;
	}
}

test("R3.3, R4.1: the loader accepts integers in range", () => {
	for (const qa of [{ cleanRounds: 1 }, { cleanRounds: 1, maxRounds: 1 }, { cleanRounds: 3, maxRounds: 3 }, { maxRounds: 9, tokenLimit: 1 }, {}]) {
		assert.deepEqual(problemsOf(withQa(qa)), [], `${show(qa)} was refused`);
	}
});

const BAD_QA = [
	[{ cleanRounds: 0 }, "cleanRounds"],
	[{ cleanRounds: 1.5 }, "cleanRounds"],
	[{ cleanRounds: "2" }, "cleanRounds"],
	[{ maxRounds: 2.5 }, "maxRounds"],
	[{ cleanRounds: 3, maxRounds: 2 }, "maxRounds"],
	[{ maxRounds: 1 }, "maxRounds"],
	[{ tokenLimit: 0 }, "tokenLimit"],
	[{ tokenLimit: 10.5 }, "tokenLimit"],
	[{ rounds: 1 }, "rounds"],
];

test("R3.3, R4.1: the loader refuses a zero, a fraction, a maxRounds below cleanRounds and an unknown key", () => {
	for (const [qa, key] of BAD_QA) {
		const problems = show(problemsOf(withQa(qa)));
		assert.match(problems, new RegExp(`qa[.:][^"]*${key}|qa\\.${key}`), `${show(qa)}: expected a problem about qa ${key}, got ${problems}`);
		assert.doesNotMatch(problems, /unknown key[^"]*"qa"|^\["qa: unknown/, `${show(qa)}: qa is not a known key: ${problems}`);
	}
});

test("R3.3, R4.1: the schema describes the qa keys with the same bounds", () => {
	const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "schema", "aria.config.schema.json"), "utf8"));
	const resolve = (node) => (node?.$ref ? schema.$defs[node.$ref.replace("#/$defs/", "")] : node);
	const qa = resolve(schema.properties.qa);
	assert.ok(qa, "the schema has no qa property");
	assert.equal(qa.additionalProperties, false, "qa accepts unknown keys in the schema");
	for (const key of ["cleanRounds", "maxRounds", "tokenLimit"]) {
		const node = resolve(qa.properties?.[key]);
		assert.equal(node?.type, "integer", `qa.${key}: expected type integer, got ${show(node)}`);
		assert.equal(node.minimum, 1, `qa.${key}: expected minimum 1, got ${show(node.minimum)}`);
	}
});

// --- Failure limits by batch ---------------------------------------------------------------

// Assumed interface: `recordDefect` takes the `batch` number, and the current
// batch is also on disk as `qa/batch-<N>.json` (design.md section 4).
function batchRun(t) {
	const root = qaWorkspace(t, { block: null });
	const runId = create(root);
	let counter = 0;
	const openBatch = (n) => writeFile(root, `.aria/runs/${runId}/qa/batch-${n}.json`, show({ batch: n, findings: [], tasks: ["T8", "T9"] }));
	const fail = (batch, reproduction = "the check fails") =>
		recordDefect(root, runId, {
			task: "T9",
			owner: "backend",
			requirement: null,
			category: "verification_failed",
			reproduction,
			changeDigest: `d${(counter += 1)}`,
			batch,
		});
	const blocked = () => taskIsBlockedByDefects(root, runId, "T9").length > 0;
	return { root, runId, openBatch, fail, blocked };
}

test("R3.6: three failures of a defect in batch 1 do not block batch 2, and every entry stays in defects.json", (t) => {
	const { root, runId, openBatch, fail, blocked } = batchRun(t);
	openBatch(1);
	assert.equal(fail(1).decision, "route_to_owner");
	assert.equal(fail(1).decision, "route_to_owner");
	assert.equal(fail(1).decision, "blocked");
	assert.equal(blocked(), true, "three failures in batch 1 block the task in batch 1");
	openBatch(2);
	assert.equal(blocked(), false, "batch 2 is blocked by the failures of batch 1");
	const again = fail(2);
	assert.equal(again.decision, "route_to_owner", `the first failure of batch 2: ${show(again)}`);
	const entries = Object.values(readDefects(root, runId));
	assert.equal(entries.length, 1, show(entries));
	assert.deepEqual(entries[0].attempts.map((attempt) => attempt.batch), [1, 1, 1, 2], "each attempt has its batch, and none is deleted");
	assert.equal(fail(2).decision, "route_to_owner");
	assert.equal(fail(2).decision, "blocked", "the third failure inside batch 2 blocks");
	assert.equal(blocked(), true);
});

test("R3.6: the limit of five failures of a task also counts from the start of the batch", (t) => {
	const { openBatch, fail, blocked } = batchRun(t);
	openBatch(1);
	for (const reproduction of ["a", "b", "c", "d", "e"]) fail(1, reproduction);
	assert.equal(blocked(), true, "five failures in batch 1 block the task");
	openBatch(2);
	for (const reproduction of ["f", "g", "h", "i"]) assert.equal(fail(2, reproduction).decision, "route_to_owner", reproduction);
	assert.equal(blocked(), false, "four failures in batch 2 do not block");
	assert.equal(fail(2, "j").decision, "blocked");
});
