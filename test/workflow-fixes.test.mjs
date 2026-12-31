// Spec 0029: the workflow fixes. The workflows run against stub agents on the
// simulated runtime; a raw step's stub returns the command's `stdout`, as the
// controller would. R2 runs on the real run state. Each test names the R#.# it
// proves; R1.7 and R3.8 are in workflow-fixes-docs.test.mjs.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEFECT_CATEGORIES, recordDefect, taskIsBlockedByDefects } from "../lib/run-state.mjs";
import { handoffCoverageProblems, handoffShapeFindings } from "../lib/validate.mjs";
import { create, presentAndClick, run } from "./helpers/run-cli.mjs";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";
import { workspace } from "./helpers/workspace.mjs";

const RUN = "20261127T203321Z-4389bb";
const OTHER_RUN = "20261127T203321Z-000000";
const SPEC = "0001-fixture";
const PREFIX = "0123456789ab";
const DIGEST = PREFIX.repeat(6).slice(0, 64);

const out = (value) => ({ stdout: typeof value === "string" ? value : JSON.stringify(value) });
const show = (value) => JSON.stringify(value);
const callsOf = (planned, kind) => planned.calls.filter((call) => call.label?.startsWith(`${kind}:`));
const labelsOf = (planned) => planned.calls.map((call) => call.label);

// --- What a `stdout` can look like ------------------------------------------

const PARSED_FORMS = {
	bare: (json) => json,
	"whitespace around it": (json) => `\n\n  ${json}\t \r\n`,
	"one json code fence": (json) => `\`\`\`json\n${json}\n\`\`\``,
	"one bare code fence with whitespace around it": (json) => `  \n\`\`\`\n${json}\n\`\`\`\n\n`,
};

const BAD_FORMS = {
	missing: () => ({}),
	empty: () => out(""),
	blank: () => out("  \n "),
	prose: () => out("PROSE-MARK the command succeeded"),
	"text before a fence": (json) => out(`Here is the output:\n\`\`\`json\n${json}\n\`\`\``),
	"text after a fence": (json) => out(`\`\`\`json\n${json}\n\`\`\`\nThat is all.`),
	"an array": () => out("[]"),
	null: () => out("null"),
	"a number": () => out("7"),
	"a string": () => out('"ok"'),
	"a cut JSON": (json) => out(json.slice(0, -3)),
	"control characters": () => out("bad\u001b[31m\u2028x\u2029y\u0085z\r\nnext"),
};

const LONG_MARK = "Ж";

function assertDiagnosis(result, step, context) {
	assert.equal(result.ok, false, `${context}: expected ok false, got ${show(result)}`);
	assert.equal(typeof result.diagnosis, "string", `${context}: expected a diagnosis, got ${show(result)}`);
	assert.match(result.diagnosis, step, `${context}: the diagnosis does not name the step: ${show(result.diagnosis)}`);
	assert.doesNotMatch(
		result.diagnosis,
		/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/,
		`${context}: expected one line with no raw control character, got ${show(result.diagnosis)}`,
	);
}

// --- aria-plan against stub agents ------------------------------------------

const planTask = (owner = "backend", id = "T1") => ({
	id,
	owner,
	depends_on: [],
	allowed_paths: ["docs/x.md"],
	verification: ["node tools/check.mjs"],
});

const QUESTION = {
	question: `Approve the plan of run ${RUN} (spec ${SPEC}), digest ${PREFIX}?`,
	header: "Approval",
	multiSelect: false,
	options: [{ label: `Yes, approve ${PREFIX}`, description: "Records it." }, { label: "No", description: "Waits." }],
};

// What each command of aria-plan prints.
const planOutputs = ({ owner = "backend" } = {}) => ({
	graph: { ok: true, spec: SPEC, tasks: 1, findings: [], info: [] },
	create: { ok: true, run: { run_id: RUN, spec: SPEC, state: "planned" }, carried: [] },
	plan: {
		ok: true,
		run_id: RUN,
		spec: SPEC,
		state: "awaiting_approval",
		plan_digest: DIGEST,
		approval_prefix: PREFIX,
		approval_question: QUESTION,
		tasks: [planTask(owner)],
	},
	impact: { required: [], recommended: [], undeclared: [], reasons: [] },
	"record-review": { ok: true, run_id: RUN, plan_digest: DIGEST, blocks_dispatch: false },
});

// `raw[step]` replaces what that step's agent returns.
async function planWith({ raw = {}, owner = "backend", security = { findings: [], blocks_dispatch: false } } = {}) {
	const outputs = planOutputs({ owner });
	return runWorkflow("aria-plan", { spec: SPEC }, async (prompt, { label = "", agentType }) => {
		if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
		const [kind] = label.split(":");
		if (kind === "security") return security;
		if (Object.hasOwn(raw, kind)) return raw[kind];
		assert.ok(Object.hasOwn(outputs, kind), `unexpected agent call ${label}`);
		return out(outputs[kind]);
	});
}

// --- aria-execute against stub agents ---------------------------------------

const execTask = (id, extra = {}) => ({ id, owner: "test", agent_type: "test", deps: [], ...extra });

const goodHandoff = (task = "T1", extra = {}) => ({
	agent: "test",
	task,
	status: "completed",
	requirements: {},
	understood: {},
	plausible_wrong: [],
	changed_files: [],
	verification: [],
	findings: [],
	blocked_by: [],
	next: [],
	...extra,
});

// A run whose state the stubs keep: `start` sets a task running, an accepted
// task is completed, and `status` prints what the state says.
//   work(taskId)           the worker's handoff
//   accept(taskId)         { result, state? }: what the accept step returns and
//                          the state the command left
//   start(taskId)          the start step's result
//   status(n, good)        the status step's result; n counts the calls
//   fail(taskId, good)     the fail step's result
async function execute({ tasks = [execTask("T1")], work, accept, start, status, fail, args = {} } = {}) {
	const states = new Map(tasks.map((task) => [task.id, "pending"]));
	let statusCalls = 0;
	const statusOutput = () => ({
		ok: true,
		run_id: RUN,
		spec: SPEC,
		state: statusCalls === 1 ? "approved" : "running",
		approval: { valid: true, recorded: true, reasons: [] },
		tasks: tasks.map(({ id, owner, agent_type }) => ({ id, owner, agent_type, state: states.get(id), reasons: [] })),
		dispatchable: tasks
			.filter((task) => states.get(task.id) === "pending" && task.deps.every((dep) => states.get(dep) === "completed"))
			.map((task) => task.id),
	});
	const planned = await runWorkflow("aria-execute", { run: RUN, ...args }, async (prompt, { label }) => {
		const [kind, id] = label.split(":");
		if (kind === "status") {
			statusCalls += 1;
			const good = statusOutput();
			return status ? status(statusCalls, good) : out(good);
		}
		if (kind === "start") {
			states.set(id, "running");
			return start ? start(id) : { ok: true, attempt: 1 };
		}
		if (kind === "work") return work ? work(id) : goodHandoff(id);
		if (kind === "accept") {
			const answer = accept ? accept(id) : { result: { ok: true, findings: [] }, state: "completed" };
			states.set(id, answer.state ?? "running");
			return answer.result;
		}
		if (kind === "fail") {
			states.set(id, "failed");
			const good = { ok: true, run_id: RUN, task: id, routing: { decision: "route_to_owner", owner: "test" } };
			return fail ? fail(id, good) : out(good);
		}
		throw new Error(`unexpected agent ${label}`);
	});
	return { ...planned, states };
}

// --- aria-review against stub agents ----------------------------------------

const reviewOutputs = {
	spec: { ok: true, run_id: RUN, spec: SPEC, state: "running" },
	close: { ok: true, run_id: RUN, state: "ready_for_review", released: [] },
};

async function review({ raw = {} } = {}) {
	return runWorkflow("aria-review", { run: RUN }, async (prompt, { label }) => {
		const [kind] = label.split(":");
		if (Object.hasOwn(raw, kind)) return raw[kind];
		if (Object.hasOwn(reviewOutputs, kind)) return out(reviewOutputs[kind]);
		if (kind === "gate") return { command: "x", exit_code: 0 };
		if (kind === "scope") return { base: "a".repeat(40), head: "b".repeat(40), files: [], uncommitted: [] };
		return { findings: [], blocks_closing: false };
	});
}

// --- R1: the worker's handoff -----------------------------------------------

async function workCall() {
	const executed = await execute();
	const [call] = callsOf(executed, "work");
	assert.ok(call, `no worker was dispatched: ${show(executed.result)}`);
	return call;
}

test("R1.1: the worker's schema requires understood, a map of strings, and plausible_wrong, a list of complete entries", async () => {
	const { schema } = await workCall();
	for (const field of ["understood", "plausible_wrong"]) {
		assert.ok(schema.required.includes(field), `expected "${field}" in required, got ${show(schema.required)}`);
	}
	const { understood, plausible_wrong: plausible } = schema.properties;
	assert.equal(understood?.type, "object", `understood: ${show(understood)}`);
	assert.deepEqual(understood.additionalProperties, { type: "string" }, `understood: ${show(understood)}`);
	assert.equal(plausible?.type, "array", `plausible_wrong: ${show(plausible)}`);
	assert.equal(plausible.items?.type, "object", `plausible_wrong: ${show(plausible)}`);
	for (const key of ["requirement", "implementation", "caught_by"]) {
		assert.ok(plausible.items.required?.includes(key), `expected "${key}" required, got ${show(plausible.items.required)}`);
		assert.equal(plausible.items.properties?.[key]?.type, "string", `plausible_wrong.${key}`);
	}
});

test("R1.2: the worker prompt asks for understood before the first edit, one own sentence per cited R#.# and no other", async () => {
	const { prompt } = await workCall();
	for (const pattern of [/understood/, /before (your|the) first edit/i, /one sentence/i, /own words/i, /R#\.#/, /no other/i]) {
		assert.match(prompt, pattern, `expected ${pattern} in the worker prompt, got: ${prompt}`);
	}
});

test("R1.3: the worker prompt asks for one plausible_wrong entry per R#.# with expect_red, and an empty list otherwise", async () => {
	const { prompt } = await workCall();
	for (const pattern of [/plausible_wrong/, /expect_red/, /empty list|`?\[\]`?/i, /otherwise|without/i]) {
		assert.match(prompt, pattern, `expected ${pattern} in the worker prompt, got: ${prompt}`);
	}
});

test("R1.4: a handoff with only the schema's fields has no coverage problem, with and without expect_red", async () => {
	const { schema } = await workCall();
	const requirements = ["R1.1", "R1.2"];
	for (const expectRed of [["node --test test/x.test.mjs"], []]) {
		const samples = {
			agent: "test",
			task: "T1",
			status: "completed",
			requirements: Object.fromEntries(requirements.map((id) => [id, "ok"])),
			evidence: Object.fromEntries(requirements.map((id) => [id, "a test"])),
			understood: Object.fromEntries(requirements.map((id) => [id, `The change makes ${id} true.`])),
			plausible_wrong: expectRed.length
				? requirements.map((requirement) => ({ requirement, implementation: "a constant", caught_by: "a test" }))
				: [],
			changed_files: ["test/x.test.mjs"],
			verification: [{ command: "node --test test/x.test.mjs", status: "passed" }],
			findings: [],
			blocked_by: [],
			next: [],
		};
		const handoff = {};
		for (const name of Object.keys(schema.properties)) {
			assert.ok(Object.hasOwn(samples, name), `the schema has a field this test has no sample for: ${name}`);
			handoff[name] = samples[name];
		}
		const task = { requirements, allowed_paths: ["test/**"], expect_red: expectRed };
		assert.deepEqual(handoffCoverageProblems(handoff, task), [], `expect_red ${show(expectRed)}`);
		assert.deepEqual(handoffShapeFindings(handoff), [], `expect_red ${show(expectRed)}`);
	}
});

test("R1.5: the worker prompt says to stop blocked, name the criterion and edit nothing on a conflicting reading", async () => {
	const { prompt } = await workCall();
	for (const pattern of [/conflict/i, /spec's text or examples|text or (the )?examples/i, /blocked/, /name the criterion|criterion/i, /edit nothing/i]) {
		assert.match(prompt, pattern, `expected ${pattern} in the worker prompt, got: ${prompt}`);
	}
});

const WORKER_TEXT = "zq-worker-text; rm -rf /";

test("R1.6: a handoff that is not completed is never accepted and is recorded with a fixed reproduction", async () => {
	const cases = [
		["blocked", "worker-returned-blocked"],
		["failed", "worker-returned-failed"],
		[undefined, "worker-returned-no-status"],
	];
	for (const [status, reproduction] of cases) {
		const executed = await execute({
			work: (id) => goodHandoff(id, { status, blocked_by: [WORKER_TEXT], findings: [WORKER_TEXT], next: [WORKER_TEXT] }),
		});
		const labels = labelsOf(executed);
		assert.equal(callsOf(executed, "accept").length, 0, `${status}: accept ran: ${show(labels)}`);
		const fails = callsOf(executed, "fail");
		assert.equal(fails.length, 1, `${status}: expected one fail call, got ${show(labels)}`);
		assert.ok(
			fails[0].prompt.includes(`aria run fail ${RUN} T1 --category other --repro ${reproduction} --json`),
			`${status}: expected reproduction ${reproduction}, got: ${fails[0].prompt}`,
		);
		assert.ok(!fails[0].prompt.includes("zq-worker-text"), `${status}: worker text in the fail prompt: ${fails[0].prompt}`);
		const [outcome] = executed.result.outcomes ?? [];
		assert.equal(outcome?.accepted?.ok, false, `${status}: ${show(outcome)}`);
		assert.deepEqual(outcome?.handoff?.blocked_by, [WORKER_TEXT], `${status}: the outcome lost blocked_by: ${show(outcome)}`);
	}
});

test("R1.6: a status outside the enum is not accepted and does not reach the command", async () => {
	const executed = await execute({ work: (id) => goodHandoff(id, { status: WORKER_TEXT }) });
	assert.equal(callsOf(executed, "accept").length, 0, show(labelsOf(executed)));
	const fails = callsOf(executed, "fail");
	assert.equal(fails.length, 1, show(labelsOf(executed)));
	assert.match(fails[0].prompt, /--category other --repro worker-returned-(blocked|failed|no-status) --json/);
	assert.ok(!fails[0].prompt.includes("zq-worker-text"), fails[0].prompt);
});

// --- R2: no progress --------------------------------------------------------

const defect = (category, reproduction = "the same case", extra = {}) => ({
	task: "T1",
	owner: "backend",
	category,
	reproduction,
	changeDigest: "same-tree",
	...extra,
});

function newRun(t) {
	const root = workspace(t);
	return { root, runId: create(root) };
}

test("R2.1: handoff_incomplete repeated with an unchanged tree is routed to the owner twice and blocks at the third", (t) => {
	const { root, runId } = newRun(t);
	const rows = [
		["route_to_owner", 0],
		["route_to_owner", 0],
		["blocked", 1],
	];
	rows.forEach(([decision, blocking], index) => {
		const result = recordDefect(root, runId, defect("handoff_incomplete"));
		assert.equal(result.decision, decision, `failure ${index + 1}: ${show(result)}`);
		assert.doesNotMatch(result.reason, /no progress/, `failure ${index + 1}`);
		assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, blocking, `taskIsBlockedByDefects after failure ${index + 1}`);
	});
});

test("R2.1: through the CLI, two handoff_incomplete failures leave the run open and the task can start again", async (t) => {
	const root = workspace(t);
	const runId = create(root);
	await presentAndClick(root, runId);
	const must = (argv) => {
		const result = run(root, argv);
		assert.equal(result.code, 0, `aria run ${argv.join(" ")}: ${result.stdout}${result.stderr}`);
		return result.json();
	};
	must(["record-approval", runId]);
	const failure = () => must(["fail", runId, "T1", "--category", "handoff_incomplete", "--repro", "no understood"]);
	for (const n of [1, 2]) {
		must(["start", runId, "T1"]);
		const failed = failure();
		assert.equal(failed.routing.decision, "route_to_owner", `failure ${n}: ${show(failed.routing)}`);
		assert.notEqual(must(["status", runId]).state, "blocked", `the run is blocked after failure ${n}`);
	}
	must(["start", runId, "T1"]);
	assert.equal(failure().routing.decision, "blocked");
	assert.equal(must(["status", runId]).state, "blocked");
});

test("R2.2: the fifth failure of one task still blocks when the failures are handoff_incomplete", (t) => {
	const { root, runId } = newRun(t);
	["a", "a", "b", "b"].forEach((reproduction, index) => {
		const result = recordDefect(root, runId, defect("handoff_incomplete", reproduction));
		assert.equal(result.decision, "route_to_owner", `failure ${index + 1}: ${show(result)}`);
	});
	assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, 0);
	const fifth = recordDefect(root, runId, defect("handoff_incomplete", "c"));
	assert.equal(fifth.decision, "blocked", show(fifth));
	assert.match(fifth.reason, /across its defects/);
	assert.ok(taskIsBlockedByDefects(root, runId, "T1").length > 0);
});

test("R2.3: every other category still blocks on the second identical failure with an unchanged tree", (t) => {
	// protected_test blocks at once, by its own rule (spec 0022).
	const categories = DEFECT_CATEGORIES.filter((category) => !["handoff_incomplete", "protected_test"].includes(category));
	assert.ok(categories.includes("verification_failed") && categories.includes("other"), show(categories));
	for (const category of categories) {
		const { root, runId } = newRun(t);
		assert.equal(recordDefect(root, runId, defect(category)).decision, "route_to_owner", category);
		assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, 0, category);
		const second = recordDefect(root, runId, defect(category));
		assert.equal(second.decision, "blocked", `${category}: ${show(second)}`);
		assert.match(second.reason, /no progress/, category);
		assert.equal(taskIsBlockedByDefects(root, runId, "T1").length, 1, category);
	}
});

// --- R3.1, R3.5, R3.6: which steps are raw ----------------------------------

function assertRawStep(call, command) {
	const context = `${call.label}: ${show(call.schema)}`;
	assert.deepEqual(Object.keys(call.schema.properties), ["stdout"], context);
	assert.equal(call.schema.properties.stdout.type, "string", context);
	assert.deepEqual(call.schema.required, ["stdout"], context);
	assert.equal(call.agentType, "aria-orchestrator:controller", call.label);
	assert.match(call.prompt, /stdout/, `${call.label} does not ask for stdout`);
	assert.ok(call.prompt.includes(command), `${call.label}: expected the command "${command}", got: ${call.prompt}`);
}

const only = (planned, kind) => {
	const calls = callsOf(planned, kind);
	assert.equal(calls.length, 1, `expected one ${kind}: call, got ${show(labelsOf(planned))}`);
	return calls[0];
};

test("R3.1: aria-plan's graph, create, plan, classify and record-review steps are raw steps", async () => {
	const planned = await planWith({ owner: "lead" });
	assertRawStep(only(planned, "graph"), `aria validate graph ${SPEC} --json`);
	assertRawStep(only(planned, "create"), `aria run create ${SPEC} --json`);
	assertRawStep(only(planned, "plan"), `aria run plan ${RUN} --json`);
	assertRawStep(only(planned, "impact"), "aria classify --files /dev/stdin --json");
	assertRawStep(only(planned, "record-review"), `aria run record-review ${RUN} --file`);
});

test("R3.1: aria-execute's status and fail steps are raw steps", async () => {
	const executed = await execute({ work: () => null });
	for (const call of callsOf(executed, "status")) assertRawStep(call, `aria status ${RUN} --json`);
	assert.ok(callsOf(executed, "status").length >= 2, show(labelsOf(executed)));
	assertRawStep(only(executed, "fail"), `aria run fail ${RUN} T1 --category other`);
});

test("R3.1: aria-review's run status and run close steps are raw steps", async () => {
	const reviewed = await review();
	assertRawStep(only(reviewed, "spec"), `aria run status ${RUN} --json`);
	assertRawStep(only(reviewed, "close"), `aria run close ${RUN} --json`);
});

test("R3.6: the start and accept steps are not raw steps", async () => {
	const executed = await execute();
	for (const kind of ["start", "accept"]) {
		const { schema } = only(executed, kind);
		assert.equal(schema.properties.stdout, undefined, `${kind}: ${show(schema)}`);
		assert.ok(schema.properties.ok, `${kind}: ${show(schema)}`);
	}
	assert.equal(executed.result.ok, true, show(executed.result));
});

test("R3.5: the graph check, run create and run plan are three steps with one command each, and the run id comes from create", async () => {
	const planned = await planWith();
	const steps = planned.calls.filter((call) => /^(graph|create|plan):/.test(call.label));
	assert.deepEqual(steps.map((call) => call.label.split(":")[0]), ["graph", "create", "plan"], show(labelsOf(planned)));
	for (const step of steps) {
		const commands = step.prompt.match(/\baria (run|validate) /g) ?? [];
		assert.equal(commands.length, 1, `${step.label}: expected one command, got: ${step.prompt}`);
	}
	const otherRun = await planWith({
		raw: {
			create: out({ ok: true, run: { run_id: OTHER_RUN } }),
			plan: out({ ...planOutputs().plan, run_id: OTHER_RUN }),
		},
	});
	assert.ok(only(otherRun, "plan").prompt.includes(`aria run plan ${OTHER_RUN} --json`), only(otherRun, "plan").prompt);
});

test("R3.5: a graph check that does not report ok: true runs neither create nor plan", async () => {
	for (const ok of [false, "true", 1, undefined]) {
		const planned = await planWith({ raw: { graph: out({ ok, findings: ["cycle T1 -> T1"] }) } });
		assert.equal(planned.result.ok, false, `ok ${show(ok)}: ${show(planned.result)}`);
		assert.equal(callsOf(planned, "graph").length, 1, show(labelsOf(planned)));
		assert.equal(callsOf(planned, "create").length, 0, `ok ${show(ok)}: create ran`);
		assert.equal(callsOf(planned, "plan").length, 0, `ok ${show(ok)}: plan ran`);
	}
	const refused = await planWith({ raw: { graph: out({ ok: false, findings: ["cycle T1 -> T1"] }) } });
	assert.equal(refused.result.plan?.graph_ok, false, show(refused.result));
	assert.match(String(refused.result.plan?.graph_output), /cycle T1 -> T1/, show(refused.result.plan));
});

test("R3.2: a refusal of run create stops before run plan and its error reaches the result", async () => {
	const planned = await planWith({ raw: { create: out({ ok: false, error: "spec already has a run zz9" }) } });
	assert.equal(planned.result.ok, false);
	assert.equal(callsOf(planned, "create").length, 1, show(labelsOf(planned)));
	assert.equal(callsOf(planned, "plan").length, 0, show(labelsOf(planned)));
	assert.match(show(planned.result), /spec already has a run zz9/);
});

// --- R3.2: the script reads stdout, nothing beside it ------------------------

test("R3.2: fields a model adds beside stdout are never used", async () => {
	const planned = await planWith({ raw: { graph: { ...out({ ok: false, findings: ["x"] }), ok: true, graph_ok: true } } });
	assert.equal(callsOf(planned, "create").length, 0, show(labelsOf(planned)));
	assert.equal(planned.result.ok, false);

	const executed = await execute({
		status: (n, good) => ({
			...out({ ...good, approval: { valid: false, reasons: ["digest changed"] } }),
			state: "approved",
			approval_valid: true,
			dispatchable: ["T1"],
			tasks: good.tasks,
		}),
	});
	assert.equal(callsOf(executed, "start").length, 0, show(labelsOf(executed)));
	assert.equal(executed.result.ok, false);

	const reviewed = await review({
		raw: { close: { ...out({ ok: false, run_id: RUN, state: "running", reason: "tasks not accepted: T1" }), ok: true } },
	});
	assert.equal(reviewed.result.ok, false, show(reviewed.result));
	assert.match(reviewed.result.next, /tasks not accepted: T1/);
});

// --- R3.3, R3.4: every raw step, good and bad stdout -------------------------

test("R3.3: aria-plan parses every raw step bare, with whitespace and in one code fence", async () => {
	const outputs = planOutputs({ owner: "lead" });
	for (const [form, wrap] of Object.entries(PARSED_FORMS)) {
		for (const step of Object.keys(outputs)) {
			const planned = await planWith({ owner: "lead", raw: { [step]: out(wrap(JSON.stringify(outputs[step]))) } });
			const context = `${step}, ${form}: ${show(planned.result)}`;
			assert.equal(planned.result.ok, true, context);
			assert.equal(planned.result.plan.run_id, RUN, context);
			assert.equal(planned.result.plan.approval_prefix, PREFIX, context);
			assert.equal(planned.result.classifier_missing, false, context);
			assert.doesNotMatch(planned.result.next, /not recorded/, context);
		}
	}
});

test("R3.3: aria-execute parses status and fail bare, with whitespace and in one code fence", async () => {
	for (const [form, wrap] of Object.entries(PARSED_FORMS)) {
		const executed = await execute({ status: (n, good) => out(wrap(JSON.stringify(good))) });
		assert.equal(executed.result.ok, true, `status, ${form}: ${show(executed.result)}`);
		const failed = await execute({ work: () => null, fail: (id, good) => out(wrap(JSON.stringify(good))) });
		assert.deepEqual(
			failed.result.outcomes?.[0]?.accepted?.routing,
			{ decision: "route_to_owner", owner: "test" },
			`fail, ${form}: ${show(failed.result)}`,
		);
	}
});

test("R3.3: aria-review parses run status and run close bare, with whitespace and in one code fence", async () => {
	for (const [form, wrap] of Object.entries(PARSED_FORMS)) {
		for (const step of ["spec", "close"]) {
			const reviewed = await review({ raw: { [step]: out(wrap(JSON.stringify(reviewOutputs[step]))) } });
			const context = `${step}, ${form}: ${show(reviewed.result)}`;
			assert.equal(reviewed.result.ok, true, context);
			// The spec comes from the whole `run status` JSON.
			assert.equal(reviewed.result.spec, SPEC, context);
			assert.equal(reviewed.result.closed?.state, "ready_for_review", context);
		}
	}
});

test("R3.4: a bad stdout of the graph, create or plan step stops with a diagnosis that names it (SEC-0029-P5)", async () => {
	const next = { graph: "create", create: "plan", plan: "impact" };
	const names = { graph: /graph/i, create: /create/i, plan: /\bplan\b/i };
	for (const [step, name] of Object.entries(names)) {
		for (const [form, bad] of Object.entries(BAD_FORMS)) {
			const planned = await planWith({ raw: { [step]: bad(JSON.stringify(planOutputs()[step])) } });
			const context = `${step}, ${form}`;
			assertDiagnosis(planned.result, name, context);
			assert.equal(callsOf(planned, next[step]).length, 0, `${context}: the ${next[step]} step ran`);
		}
	}
});

test("R3.4: a bad stdout of the status step dispatches nothing and names the step", async () => {
	for (const [form, bad] of Object.entries(BAD_FORMS)) {
		const executed = await execute({ status: (n, good) => bad(JSON.stringify(good)) });
		assertDiagnosis(executed.result, /status/i, `status, ${form}`);
		assert.equal(callsOf(executed, "start").length, 0, `${form}: ${show(labelsOf(executed))}`);
	}
});

test("R3.4: a bad stdout of the status step after a round keeps the outcomes and names the step", async () => {
	const executed = await execute({ status: (n, good) => (n === 1 ? out(good) : out("PROSE-MARK")) });
	assertDiagnosis(executed.result, /status/i, "status after round 1");
	assert.equal(executed.result.outcomes?.[0]?.accepted?.ok, true, show(executed.result));
});

test("R3.4: a bad stdout of run status or run close in aria-review names the step", async () => {
	for (const [step, name] of [["spec", /status/i], ["close", /close/i]]) {
		for (const [form, bad] of Object.entries(BAD_FORMS)) {
			const reviewed = await review({ raw: { [step]: bad(JSON.stringify(reviewOutputs[step])) } });
			assertDiagnosis(reviewed.result, name, `${step}, ${form}`);
			if (step === "spec") assert.equal(callsOf(reviewed, "gate").length, 0, `${form}: a gate ran`);
		}
	}
});

test("R3.4: the diagnosis quotes at most 200 characters of the output, with control characters escaped", async () => {
	const steps = {
		graph: async (bad) => (await planWith({ raw: { graph: bad } })).result,
		status: async (bad) => (await execute({ status: () => bad })).result,
		close: async (bad) => (await review({ raw: { close: bad } })).result,
	};
	for (const [step, resultWith] of Object.entries(steps)) {
		const long = await resultWith(out(LONG_MARK.repeat(5000)));
		const quoted = String(long.diagnosis).split(LONG_MARK).length - 1;
		assert.ok(quoted > 0 && quoted <= 200, `${step}: expected 1 to 200 quoted characters, got ${quoted}`);

		const result = await resultWith(BAD_FORMS["control characters"]());
		assertDiagnosis(result, new RegExp(step, "i"), step);
		for (const escape of [/\\u001b|\\x1b/i, /\\u2028/, /\\u2029/, /\\u0085|\\x85/i]) {
			assert.match(result.diagnosis, escape, `${step}: expected ${escape} in ${show(result.diagnosis)}`);
		}
	}
});

test("R3.4: the three workflows hold the same parseStdout", () => {
	const copies = ["aria-plan", "aria-execute", "aria-review"].map((name) => {
		const source = readFileSync(join(import.meta.dirname, "..", "workflows", `${name}.js`), "utf8");
		const copy = source.match(/^function parseStdout\([\s\S]*?\n\}$/m)?.[0];
		assert.ok(copy, `workflows/${name}.js has no top-level function parseStdout`);
		return copy;
	});
	assert.equal(copies[1], copies[0], "aria-execute's copy differs from aria-plan's");
	assert.equal(copies[2], copies[0], "aria-review's copy differs from aria-plan's");
});

// --- R3.7, R3.13, R3.14: values are checked ----------------------------------

const BAD_IDS = [`${RUN}; rm -rf /`, "$(id)", "", 12, null, [RUN]];

test("R3.7: an invalid run id from run create runs no plan step (SEC-0029-P4)", async () => {
	for (const runId of BAD_IDS) {
		const planned = await planWith({ raw: { create: out({ ok: true, run: { run_id: runId } }) } });
		assert.equal(planned.result.ok, false, `${show(runId)}: ${show(planned.result)}`);
		assert.equal(callsOf(planned, "create").length, 1, show(labelsOf(planned)));
		assert.equal(callsOf(planned, "plan").length, 0, `${show(runId)}: run plan ran`);
		assert.ok(!planned.calls.some((call) => call.prompt.includes("rm -rf") || call.prompt.includes("$(id)")), show(runId));
	}
});

test("R3.7: an invalid approval prefix, task id or spec never goes further", async () => {
	const planned = await planWith({ raw: { plan: out({ ...planOutputs().plan, approval_prefix: "x; rm -rf /" }) } });
	assert.equal(planned.result.ok, false, show(planned.result));
	assert.equal(callsOf(planned, "plan").length, 1, show(labelsOf(planned)));
	assert.equal(callsOf(planned, "impact").length + callsOf(planned, "security").length, 0, show(labelsOf(planned)));

	const executed = await execute({
		status: (n, good) => out({ ...good, dispatchable: ["T1; rm -rf /"], tasks: [{ ...good.tasks[0], id: "T1; rm -rf /" }] }),
	});
	assert.equal(executed.result.ok, false);
	assert.match(String(executed.result.diagnosis), /invalid/i, show(executed.result));
	assert.equal(callsOf(executed, "start").length, 0);

	const reviewed = await review({ raw: { spec: out({ ...reviewOutputs.spec, spec: "x; rm -rf /" }) } });
	assert.equal(reviewed.result.ok, false);
	assert.match(String(reviewed.result.diagnosis), /invalid spec/i, show(reviewed.result));
	assert.equal(callsOf(reviewed, "gate").length, 0);
});

test("R3.13: approval.valid counts only when it is exactly true (SEC-0029-P4)", async () => {
	const good = await execute();
	assert.equal(good.result.ok, true, show(good.result));
	for (const valid of ["false", "true", 1, {}, undefined]) {
		const executed = await execute({ status: (n, status) => out({ ...status, approval: { valid, reasons: [] } }) });
		assert.equal(executed.result.ok, false, `valid ${show(valid)}: ${show(executed.result)}`);
		assert.equal(callsOf(executed, "start").length, 0, `valid ${show(valid)} dispatched`);
	}
});

test("R3.13: ok counts only when it is exactly true, for run plan and run close", async () => {
	const planned = await planWith({ raw: { plan: out({ ...planOutputs().plan, ok: "true" }) } });
	assert.equal(callsOf(planned, "plan").length, 1, show(labelsOf(planned)));
	assert.equal(planned.result.ok, false, show(planned.result));

	const reviewed = await review({ raw: { close: out({ ...reviewOutputs.close, ok: "true" }) } });
	assert.equal(callsOf(reviewed, "close").length, 1, show(labelsOf(reviewed)));
	assert.equal(reviewed.result.ok, false, show(reviewed.result));
});

test("R3.13: a status field of another type fails the step", async () => {
	const cases = {
		"state a number": { state: 7 },
		"dispatchable a string": { dispatchable: "T1" },
		"tasks an object": { tasks: {} },
		"approval a string": { approval: "valid" },
	};
	for (const [name, change] of Object.entries(cases)) {
		const executed = await execute({ status: (n, good) => out({ ...good, ...change }) });
		assertDiagnosis(executed.result, /status/i, name);
		assert.equal(callsOf(executed, "start").length, 0, `${name}: dispatched`);
	}
});

test("R3.13: a plan, run status or classify field of another type is not used", async () => {
	for (const change of [{ tasks: {} }, { approval_prefix: 123456789012 }, { approval_question: "Approve?" }]) {
		const planned = await planWith({ raw: { plan: out({ ...planOutputs().plan, ...change }) } });
		assertDiagnosis(planned.result, /\bplan\b/i, show(change));
	}
	const reviewed = await review({ raw: { spec: out({ ...reviewOutputs.spec, spec: 29 }) } });
	assertDiagnosis(reviewed.result, /status/i, "spec a number");
	assert.equal(callsOf(reviewed, "gate").length, 0);

	const classified = await planWith({ raw: { impact: out({ required: "security", recommended: [], reasons: [] }) } });
	assert.equal(classified.result.classifier_missing, true, show(classified.result));
	assert.equal(callsOf(classified, "security").length, 1);
});

test("R3.14: a run plan of another run than run create's fails the step", async () => {
	const planned = await planWith({ raw: { plan: out({ ...planOutputs().plan, run_id: OTHER_RUN }) } });
	assertDiagnosis(planned.result, /\bplan\b/i, "run plan of another run");
	assert.equal(callsOf(planned, "impact").length + callsOf(planned, "security").length, 0, show(labelsOf(planned)));
});

test("R3.14: a status, run status or run close of another run fails the step", async () => {
	const executed = await execute({ status: (n, good) => out({ ...good, run_id: OTHER_RUN }) });
	assertDiagnosis(executed.result, /status/i, "status of another run");
	assert.equal(callsOf(executed, "start").length, 0);

	for (const [step, name] of [["spec", /status/i], ["close", /close/i]]) {
		const reviewed = await review({ raw: { [step]: out({ ...reviewOutputs[step], run_id: OTHER_RUN }) } });
		assertDiagnosis(reviewed.result, name, `${step} of another run`);
	}
});

test("R3.14: the routing printed for another run is not taken, and another run's record-review is not a record", async () => {
	const executed = await execute({ work: () => null, fail: (id, good) => out({ ...good, run_id: OTHER_RUN }) });
	assert.equal(callsOf(executed, "fail").length, 1, show(labelsOf(executed)));
	assert.equal(executed.result.outcomes?.[0]?.accepted?.routing, undefined, show(executed.result.outcomes?.[0]));

	const planned = await planWith({
		owner: "lead",
		raw: { "record-review": out({ ...planOutputs()["record-review"], run_id: OTHER_RUN }) },
	});
	assert.equal(callsOf(planned, "record-review").length, 1, show(labelsOf(planned)));
	assert.match(planned.result.next, /not recorded/, planned.result.next);
});

// --- R3.9: the results keep their names --------------------------------------

function assertKeys(value, names, context) {
	for (const name of names) assert.ok(Object.hasOwn(value ?? {}, name), `${context}: no "${name}" in ${show(value)}`);
}

test("R3.9: the three workflows return the field names they had", async () => {
	const planned = await planWith({ owner: "lead" });
	assertKeys(
		planned.result,
		["ok", "spec", "reality", "plan", "high_impact", "classifier", "classifier_missing", "impact_problems", "security", "security_missing", "tokens", "turn_tokens", "next"],
		"aria-plan",
	);
	assertKeys(
		planned.result.plan,
		["graph_ok", "graph_output", "run_id", "state", "plan_digest", "approval_prefix", "approval_question", "tasks"],
		"aria-plan's plan",
	);
	assert.equal(planned.result.plan.graph_ok, true);
	assert.equal(planned.result.plan.state, "awaiting_approval");
	assert.equal(planned.result.plan.plan_digest, DIGEST);
	assert.deepEqual(planned.result.plan.approval_question, QUESTION);
	assert.deepEqual(planned.result.plan.tasks, [planTask("lead")]);
	assert.match(String(planned.result.plan.graph_output), /"ok":true/);

	const executed = await execute();
	assertKeys(
		executed.result,
		["ok", "run", "state", "pending", "lead_ready", "outcomes", "tokens", "turn_tokens", "stopped_by_token_limit", "stopped_by_round_limit", "next"],
		"aria-execute",
	);
	assertKeys(executed.result.outcomes?.[0], ["round", "taskId", "started", "handoff", "accepted"], "aria-execute's outcome");

	const reviewed = await review();
	assertKeys(
		reviewed.result,
		["ok", "closed", "run", "spec", "gates", "scope", "scope_missing", "security", "tokens", "turn_tokens", "next"],
		"aria-review",
	);
	assertKeys(reviewed.result.closed, ["ok", "state"], "aria-review's closed");
});

// --- R3.10, R3.11, R3.12: the exceptions -------------------------------------

test("R3.10: a classify step that fails makes the plan high impact and runs the security review (SEC-0029-P3)", async () => {
	const low = await planWith();
	assert.equal(low.result.high_impact, false, show(low.result));
	assert.equal(callsOf(low, "security").length, 0);
	const bad = { ...BAD_FORMS, "a refusal": () => out({ ok: false, error: "no config" }), "no result": () => null };
	for (const [form, make] of Object.entries(bad)) {
		const planned = await planWith({ raw: { impact: make(JSON.stringify(planOutputs().impact)) } });
		assert.equal(callsOf(planned, "impact").length, 1, `${form}: ${show(planned.result)}`);
		assert.equal(planned.result.high_impact, true, `${form}: ${show(planned.result)}`);
		assert.equal(planned.result.classifier_missing, true, form);
		assert.equal(callsOf(planned, "security").length, 1, `${form}: no security review`);
	}
});

const FINDINGS = [{ severity: "High", summary: "finding-mark-7c" }];

test("R3.11: a record-review step that fails keeps the security findings and says it was not recorded (SEC-0029-P3)", async () => {
	const bad = { ...BAD_FORMS, "a refusal": () => out({ ok: false, error: "not awaiting_approval" }), "no result": () => null };
	for (const [form, make] of Object.entries(bad)) {
		const planned = await planWith({
			owner: "lead",
			security: { findings: FINDINGS, blocks_dispatch: true },
			raw: { "record-review": make(JSON.stringify({ ...planOutputs()["record-review"], blocks_dispatch: true })) },
		});
		assert.equal(callsOf(planned, "record-review").length, 1, `${form}: ${show(planned.result)}`);
		assert.deepEqual(planned.result.security?.findings, FINDINGS, `${form}: ${show(planned.result)}`);
		assert.equal(planned.result.ok, false, form);
		assert.match(planned.result.next, /not recorded/, `${form}: ${planned.result.next}`);
	}
});

test("R3.11: a printed blocks_dispatch that differs from the security result is not a record (SEC-0029-P8)", async () => {
	for (const [reviewed, printed] of [[true, false], [false, true], [true, "true"], [false, undefined]]) {
		const planned = await planWith({
			owner: "lead",
			security: { findings: FINDINGS, blocks_dispatch: reviewed },
			raw: { "record-review": out({ ...planOutputs()["record-review"], blocks_dispatch: printed }) },
		});
		const context = `security ${reviewed}, printed ${show(printed)}: ${show(planned.result)}`;
		assert.equal(callsOf(planned, "record-review").length, 1, context);
		assert.deepEqual(planned.result.security?.findings, FINDINGS, context);
		assert.equal(planned.result.security.blocks_dispatch, reviewed, context);
		// R5.3 (spec 0030): a blocking record keeps `ok` false.
		assert.equal(planned.result.ok, !reviewed && printed !== true, context);
		assert.match(planned.result.next, /not recorded/, context);
	}
	const same = await planWith({
		owner: "lead",
		security: { findings: FINDINGS, blocks_dispatch: true },
		raw: { "record-review": out({ ...planOutputs()["record-review"], blocks_dispatch: true }) },
	});
	assert.equal(callsOf(same, "record-review").length, 1, show(same.result));
	assert.doesNotMatch(same.result.next, /not recorded/, same.result.next);
});

test("R3.12: an unreadable run fail output does not run the command again; the next status decides (SEC-0029-P3)", async () => {
	const sites = {
		"worker blocked": { work: (id) => goodHandoff(id, { status: "blocked" }) },
		"worker null": { work: () => null },
		"no attempt": { start: () => ({ ok: true, attempt: null }) },
		"accept errored": { accept: () => ({ result: { ok: false, error: "boom" } }) },
	};
	const bad = { ...BAD_FORMS, "no result": () => null };
	for (const [site, options] of Object.entries(sites)) {
		for (const [form, make] of Object.entries(bad)) {
			const executed = await execute({ ...options, fail: (id, good) => make(JSON.stringify(good)) });
			const context = `${site}, ${form}: ${show(labelsOf(executed))} ${show(executed.result)}`;
			assert.equal(callsOf(executed, "fail").length, 1, context);
			const labels = labelsOf(executed);
			assert.ok(labels.slice(labels.indexOf("fail:T1") + 1).some((label) => label.startsWith("status:")), context);
			assert.equal(executed.result.outcomes?.[0]?.accepted?.ok, false, context);
			assert.equal(executed.result.state, "running", context);
		}
	}
});

// --- R4: a garbled accept answer ---------------------------------------------

const NO_DECISION = {
	"no result": null,
	"ok false, no findings": { ok: false },
	"an empty findings list": { ok: false, findings: [], error: "garbled" },
	'ok the string "true"': { ok: "true" },
};

const failPrompts = (executed) => callsOf(executed, "fail").map((call) => call.prompt);

test("R4.1: an accept answer with no decision is followed by a status read before anything is recorded", async () => {
	for (const [name, result] of Object.entries(NO_DECISION)) {
		const executed = await execute({ accept: () => ({ result, state: "running" }) });
		const labels = labelsOf(executed);
		assert.ok(labels.includes("accept:T1"), `${name}: accept never ran: ${show(labels)} ${show(executed.result)}`);
		const after = labels[labels.indexOf("accept:T1") + 1];
		assert.match(String(after), /^status:/, `${name}: expected a status read after accept, got ${show(labels)}`);
	}
});

test("R4.2: a task the status reports completed is accepted and never failed", async () => {
	for (const [name, result] of Object.entries(NO_DECISION)) {
		const executed = await execute({ accept: () => ({ result, state: "completed" }) });
		assert.deepEqual(failPrompts(executed), [], name);
		assert.equal(executed.result.outcomes?.[0]?.accepted?.ok, true, `${name}: ${show(executed.result.outcomes?.[0])}`);
		assert.equal(executed.result.ok, true, `${name}: ${show(executed.result)}`);
	}
});

test("R4.2: a task that is not running and not completed is neither failed nor accepted", async () => {
	for (const state of ["failed", "blocked", "pending"]) {
		const executed = await execute({ accept: () => ({ result: null, state }), args: { maxRounds: 1 } });
		assert.deepEqual(failPrompts(executed), [], state);
		assert.equal(executed.result.outcomes?.[0]?.accepted?.ok, false, `${state}: ${show(executed.result.outcomes?.[0])}`);
	}
});

test("R4.3: a task the status reports running is failed with accept-command-error", async () => {
	for (const [name, result] of Object.entries(NO_DECISION)) {
		const executed = await execute({ accept: () => ({ result, state: "running" }) });
		const prompts = failPrompts(executed);
		assert.equal(prompts.length, 1, `${name}: ${show(labelsOf(executed))}`);
		assert.ok(
			prompts[0].includes(`aria run fail ${RUN} T1 --category other --repro accept-command-error --json`),
			prompts[0],
		);
		const labels = labelsOf(executed);
		assert.ok(
			labels.slice(labels.indexOf("accept:T1"), labels.indexOf("fail:T1")).some((label) => label.startsWith("status:")),
			`${name}: no status read before the failure: ${show(labels)}`,
		);
		assert.equal(executed.result.outcomes?.[0]?.accepted?.ok, false, name);
	}
});

// T1 and T2 share a round; T3 waits for T2, so a second round would start it.
const roundTasks = () => [execTask("T1"), execTask("T2"), execTask("T3", { deps: ["T2"] })];

function assertStopped(executed, context) {
	const labels = labelsOf(executed);
	const detail = `${context}: ${show(labels)} ${show(executed.result)}`;
	assert.deepEqual(callsOf(executed, "fail").map((call) => call.label), [], detail);
	assert.ok(labels.includes("accept:T2"), detail);
	assert.equal(labels.includes("start:T3"), false, detail);
	assert.equal(executed.result.ok, false, detail);
	assert.match(String(executed.result.diagnosis), /\bT1\b/, detail);
	const outcomes = Object.fromEntries((executed.result.outcomes ?? []).map((outcome) => [outcome.taskId, outcome]));
	assert.equal(outcomes.T2?.accepted?.ok, true, detail);
	assert.notEqual(outcomes.T1?.accepted?.ok, true, detail);
}

const acceptOf = (first) => (id) => (id === "T1" ? first : { result: { ok: true, findings: [] }, state: "completed" });

test("R4.4: an unreadable status records nothing and stops after the round, naming the task (SEC-0029-P7)", async () => {
	const unreadable = {
		prose: () => out("PROSE-MARK"),
		"no result": () => null,
		"a refusal": () => out({ ok: false, error: "run not readable" }),
	};
	for (const [name, make] of Object.entries(unreadable)) {
		// Only the read that follows T1's accept is unreadable, so a workflow
		// that carries on reads a good status and starts T3.
		let accepted = false;
		let broken = false;
		const executed = await execute({
			tasks: roundTasks(),
			accept: (id) => {
				if (id === "T1") accepted = true;
				return acceptOf({ result: null, state: "running" })(id);
			},
			status: (n, good) => {
				if (accepted && !broken) {
					broken = true;
					return make();
				}
				return out(good);
			},
		});
		assertStopped(executed, name);
	}
});

test("R4.5: the accept prompt asks for the foreground, 600000 ms and timed_out (SEC-0029-P2)", async () => {
	const executed = await execute();
	const { prompt, schema } = only(executed, "accept");
	for (const pattern of [/foreground/i, /600000/, /timed_out/, /background/i]) {
		assert.match(prompt, pattern, `expected ${pattern} in the accept prompt, got: ${prompt}`);
	}
	assert.equal(schema.properties.timed_out?.type, "boolean", show(schema));
	assert.equal(schema.required.includes("timed_out"), false, show(schema.required));
});

test("R4.6: timed_out: true records nothing and stops, although the status says running", async () => {
	const answers = {
		"no decision": { ok: false, timed_out: true },
		"with an error text": { ok: false, error: "the command timed out", timed_out: true },
	};
	for (const [name, result] of Object.entries(answers)) {
		const executed = await execute({ tasks: roundTasks(), accept: acceptOf({ result, state: "running" }) });
		assertStopped(executed, name);
	}
});
