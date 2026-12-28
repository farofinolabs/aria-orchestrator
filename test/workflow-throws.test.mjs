// Spec 0029: the findings of the final review. A control step or a security
// agent that throws (R4.7), outside strings quoted once (R3.15), a recorded
// review that differs (R3.16), an empty task list (R3.17) and what the stop
// says about a `running` task (R4.8). The workflows run against stub agents on
// the simulated runtime. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";

const RUN = "20261127T203321Z-4389bb";
const OTHER_RUN = "20261127T203321Z-000000";
const SPEC = "0001-fixture";
const PREFIX = "0123456789ab";
const DIGEST = PREFIX.repeat(6).slice(0, 64);

const out = (value) => ({ stdout: typeof value === "string" ? value : JSON.stringify(value) });
const show = (value) => JSON.stringify(value);
const labelsOf = (planned) => planned.calls.map((call) => call.label);
const callsOf = (planned, kind) => planned.calls.filter((call) => call.label?.startsWith(`${kind}:`));
const boom = (message = "agent stopped: API error") => () => {
	throw new Error(message);
};
const THROWN = Symbol("throws");

// A rejected workflow is the defect of R4.7: say so, with the error.
async function settled(running) {
	try {
		return await running;
	} catch (error) {
		assert.fail(`expected the workflow to return a result, but it rejected with: ${show(String(error?.message ?? error))}`);
	}
}

// --- aria-execute against stub agents ---------------------------------------

const execTask = (id) => ({ id, owner: "test", agent_type: "test", deps: [] });
// Four tasks: a round takes three, so T4 shows whether another round started.
const FOUR = ["T1", "T2", "T3", "T4"].map(execTask);

const goodHandoff = (task) => ({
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
});

// The stubs keep the run's state: `start` sets a task running, an accepted task
// is completed and `status` prints what the state says.
//   work(id)          the worker's handoff
//   accept(id, set)   the accept step's result; `set` changes the task's state
//   start(id)         the start step's result
//   status(n, good)   the status step's result; n counts the calls
//   fail(id, good)    the fail step's result
function execute({ tasks = [execTask("T1")], work, accept, start, status, fail } = {}) {
	const states = new Map(tasks.map((task) => [task.id, "pending"]));
	let statusCalls = 0;
	const statusOutput = () => ({
		ok: true,
		run_id: RUN,
		spec: SPEC,
		state: statusCalls === 1 ? "approved" : "running",
		approval: { valid: true, recorded: true, reasons: [] },
		tasks: tasks.map(({ id, owner, agent_type }) => ({ id, owner, agent_type, state: states.get(id), reasons: [] })),
		dispatchable: tasks.filter((task) => states.get(task.id) === "pending").map((task) => task.id),
	});
	return settled(
		runWorkflow("aria-execute", { run: RUN }, async (prompt, { label }) => {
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
				if (accept) return accept(id, (state) => states.set(id, state));
				states.set(id, "completed");
				return { ok: true, findings: [] };
			}
			if (kind === "fail") {
				states.set(id, "failed");
				const good = { ok: true, run_id: RUN, task: id, routing: { decision: "route_to_owner", owner: "test" } };
				return fail ? fail(id, good) : out(good);
			}
			throw new Error(`unexpected agent ${label}`);
		}),
	);
}

const outcomeOf = (result, id) => result.outcomes?.find((outcome) => outcome.taskId === id);

function assertDiagnosis(result, step, context) {
	assert.equal(result.ok, false, `${context}: expected ok false, got ${show(result)}`);
	assert.match(String(result.diagnosis), step, `${context}: expected a diagnosis matching ${step}, got ${show(result)}`);
}

// Only `T1` accepts with no decision; the others of the round are accepted.
const onlyT1 = (answer) => (id, set) => {
	if (id === "T1") return answer(set);
	set("completed");
	return { ok: true, findings: [] };
};

// The stop of R4.4: nothing recorded for T1, the round finishes, no new round.
function assertStop(executed, context) {
	const { result } = executed;
	assertDiagnosis(result, /T1/, context);
	assert.equal(callsOf(executed, "fail").length, 0, `${context}: a failure was recorded: ${show(labelsOf(executed))}`);
	assert.ok(!labelsOf(executed).includes("start:T4"), `${context}: a new round started: ${show(labelsOf(executed))}`);
	assert.equal(result.outcomes?.length, 3, `${context}: expected the three outcomes of the round, got ${show(result)}`);
	for (const id of ["T2", "T3"]) {
		assert.equal(outcomeOf(result, id)?.accepted?.ok, true, `${context}: ${id} lost: ${show(result.outcomes)}`);
	}
	assert.deepEqual(outcomeOf(result, "T1")?.handoff, goodHandoff("T1"), `${context}: T1's handoff lost: ${show(result.outcomes)}`);
}

// --- R4.7: aria-execute -----------------------------------------------------

test("R4.7: a throw of the first status dispatches nothing and names the step", async () => {
	const executed = await execute({ status: boom() });
	assertDiagnosis(executed.result, /status/i, "first status");
	assert.deepEqual(labelsOf(executed), [`status:${RUN}`], "expected only the status call");
});

test("R4.7: a throw of accept with a status of completed is reported as accepted and records nothing", async () => {
	const executed = await execute({
		accept: (id, set) => {
			set("completed");
			throw new Error("accept agent died");
		},
	});
	assert.equal(callsOf(executed, "fail").length, 0, show(labelsOf(executed)));
	assert.equal(callsOf(executed, "status").length, 3, `expected a status read after accept: ${show(labelsOf(executed))}`);
	const outcome = outcomeOf(executed.result, "T1");
	assert.equal(outcome?.accepted?.ok, true, show(executed.result));
	assert.deepEqual(outcome?.handoff, goodHandoff("T1"), show(executed.result));
	assert.equal(executed.result.ok, true, show(executed.result));
});

test("R4.7: a throw of accept with a status of running records accept-command-error", async () => {
	const executed = await execute({ accept: boom() });
	const fails = callsOf(executed, "fail");
	assert.equal(fails.length, 1, show(labelsOf(executed)));
	assert.match(fails[0].prompt, /--category other --repro accept-command-error --json/);
	const outcome = outcomeOf(executed.result, "T1");
	assert.equal(outcome?.accepted?.ok, false, show(executed.result));
	assert.deepEqual(outcome?.handoff, goodHandoff("T1"), show(executed.result));
});

test("R4.7: a throw of accept with an unreadable status stops, records nothing and keeps the round", async () => {
	const executed = await execute({
		tasks: FOUR,
		accept: onlyT1(boom()),
		status: (n, good) => (n === 1 ? out(good) : out("PROSE-MARK")),
	});
	assertStop(executed, "accept threw, status unreadable");
});

test("R4.7: a throw of the status after an undecided accept stops, records nothing and keeps the round", async () => {
	const executed = await execute({
		tasks: FOUR,
		accept: onlyT1(() => null),
		status: (n, good) => (n === 1 ? out(good) : boom()()),
	});
	assertStop(executed, "status after accept threw");
});

test("R4.7: a throw of the status between rounds keeps the outcomes and starts no new round", async () => {
	const executed = await execute({ tasks: FOUR, status: (n, good) => (n === 1 ? out(good) : boom()()) });
	assertDiagnosis(executed.result, /status/i, "status between rounds");
	assert.deepEqual(
		executed.result.outcomes?.map((outcome) => [outcome.taskId, outcome.accepted?.ok]),
		[["T1", true], ["T2", true], ["T3", true]],
		show(executed.result),
	);
	assert.ok(!labelsOf(executed).includes("start:T4"), show(labelsOf(executed)));
});

for (const [name, answer] of [["throws", boom()], ["returns null", () => null]]) {
	test(`R4.7: a start step that ${name} dispatches no worker, records nothing, says so and starts no new round`, async () => {
		const executed = await execute({ tasks: FOUR, start: (id) => (id === "T1" ? answer() : { ok: true, attempt: 1 }) });
		const labels = labelsOf(executed);
		for (const label of ["work:T1", "accept:T1", "fail:T1", "start:T4"]) {
			assert.ok(!labels.includes(label), `expected no ${label}: ${show(labels)}`);
		}
		const outcome = outcomeOf(executed.result, "T1");
		assert.match(show(outcome ?? null), /no result/i, `the outcome does not say the start gave no result: ${show(outcome)}`);
		const line = executed.logs.find((entry) => entry.startsWith("T1:"));
		assert.match(String(line), /start.*no result|no result.*start/i, `log: ${show(executed.logs)}`);
		for (const id of ["T2", "T3"]) assert.equal(outcomeOf(executed.result, id)?.accepted?.ok, true, show(executed.result));
		assert.equal(executed.result.ok, false, show(executed.result));
	});
}

test("R4.7, R3.12: a throw of run fail keeps the outcome, is not run again and the next status decides", async () => {
	const executed = await execute({ work: () => ({ ...goodHandoff("T1"), status: "blocked" }), fail: boom() });
	assert.equal(callsOf(executed, "fail").length, 1, show(labelsOf(executed)));
	assert.equal(callsOf(executed, "status").length, 2, show(labelsOf(executed)));
	const outcome = outcomeOf(executed.result, "T1");
	assert.equal(outcome?.accepted?.ok, false, `the outcome was lost: ${show(executed.result)}`);
	assert.equal(outcome?.handoff?.status, "blocked", show(outcome));
	assert.equal(outcome?.accepted?.findings?.length, 1, show(outcome));
});

// --- aria-plan against stub agents ------------------------------------------

const QUESTION = {
	question: `Approve the plan of run ${RUN} (spec ${SPEC}), digest ${PREFIX}?`,
	header: "Approval",
	multiSelect: false,
	options: [{ label: `Yes, approve ${PREFIX}`, description: "Records it." }, { label: "No", description: "Waits." }],
};

// A `lead` task makes the plan high impact, so security and record-review run.
const planOutputs = () => ({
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
		tasks: [{ id: "T1", owner: "lead", depends_on: [], allowed_paths: ["docs/x.md"], verification: ["true"] }],
	},
	impact: { required: [], recommended: [], undeclared: [], reasons: [] },
	"record-review": { ok: true, run_id: RUN, plan_digest: DIGEST, blocks_dispatch: false },
});

const FINDING = { severity: "Low", summary: "a low finding" };
const review0 = (blocks = false) => ({ findings: [FINDING], blocks_dispatch: blocks });

// `raw[step]` is that step's agent result; a function is called instead.
function planWith({ raw = {}, security = review0() } = {}) {
	const outputs = planOutputs();
	return settled(
		runWorkflow("aria-plan", { spec: SPEC }, async (prompt, { label = "", agentType }) => {
			if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
			const [kind] = label.split(":");
			const value = Object.hasOwn(raw, kind) ? raw[kind] : kind === "security" ? security : out(outputs[kind]);
			return typeof value === "function" ? value() : value;
		}),
	);
}

// --- R4.7: aria-plan --------------------------------------------------------

for (const [step, name, next] of [["graph", /graph/i, "create"], ["create", /create/i, "plan"], ["plan", /\bplan\b/i, "impact"]]) {
	test(`R4.7: aria-plan, a throw of the ${step} step stops with a diagnosis that names it and keeps what it had`, async () => {
		const planned = await planWith({ raw: { [step]: boom() } });
		assertDiagnosis(planned.result, name, step);
		assert.equal(callsOf(planned, next).length, 0, show(labelsOf(planned)));
		assert.equal(planned.result.reality?.status, "pass", show(planned.result));
		if (step !== "graph") assert.equal(planned.result.plan?.graph_ok, true, show(planned.result));
	});
}

// Guard: kept behaviour, green before the change.
test("R4.7: aria-plan, a throw of classify counts as high impact and the review runs", async () => {
	const planned = await planWith({ raw: { impact: boom() } });
	assert.equal(planned.result.classifier_missing, true, show(planned.result));
	assert.equal(callsOf(planned, "security").length, 1, show(labelsOf(planned)));
	assert.deepEqual(planned.result.security, review0(), show(planned.result));
});

// Guard: kept behaviour, green before the change.
test("R4.7: aria-plan, a throw of record-review keeps the security result and says it was not recorded", async () => {
	const planned = await planWith({ raw: { "record-review": boom() } });
	assert.deepEqual(planned.result.security, review0(), show(planned.result));
	assert.match(planned.result.next, /not recorded/);
});

test("R4.7: aria-plan, a throw of the security agent counts as a missing review and keeps the plan (SEC-0029-P14)", async () => {
	const planned = await planWith({ security: boom() });
	assert.equal(planned.result.security_missing, true, show(planned.result));
	assert.equal(planned.result.security, null, show(planned.result));
	assert.equal(planned.result.ok, false, show(planned.result));
	assert.equal(planned.result.plan?.run_id, RUN, show(planned.result));
	assert.match(planned.result.next, /security review returned nothing/i);
	assert.equal(callsOf(planned, "record-review").length, 0, show(labelsOf(planned)));
});

// --- aria-review against stub agents ----------------------------------------

const SCOPE = { base: "a".repeat(40), head: "b".repeat(40), files: ["docs/x.md"], uncommitted: [] };
const CLEAN = { findings: [FINDING], blocks_closing: false };

// `raw` is keyed by a whole label first, then by its kind.
function review({ raw = {} } = {}) {
	const good = {
		spec: out({ ok: true, run_id: RUN, spec: SPEC, state: "running" }),
		gate: { command: "x", exit_code: 0 },
		scope: SCOPE,
		security: CLEAN,
		close: out({ ok: true, run_id: RUN, state: "ready_for_review", released: [] }),
	};
	return settled(
		runWorkflow("aria-review", { run: RUN }, async (prompt, { label }) => {
			const [kind] = label.split(":");
			const value = Object.hasOwn(raw, label) ? raw[label] : Object.hasOwn(raw, kind) ? raw[kind] : good[kind];
			return typeof value === "function" ? value() : value;
		}),
	);
}

// --- R4.7: aria-review ------------------------------------------------------

test("R4.7: aria-review, a throw of run status names the step and runs no gate", async () => {
	const reviewed = await review({ raw: { spec: boom() } });
	assertDiagnosis(reviewed.result, /status/i, "run status");
	assert.equal(callsOf(reviewed, "gate").length, 0, show(labelsOf(reviewed)));
});

test("R4.7: aria-review, a throw of a gate is a gate that did not pass; the others and the review still run", async () => {
	const reviewed = await review({ raw: { [`gate:aria validate spec ${SPEC} --json`]: boom() } });
	const { result } = reviewed;
	assert.deepEqual(result.gates?.map((gate) => gate.exit_code), [0, null, 0], show(result));
	assert.deepEqual(result.security, CLEAN, show(result));
	assert.equal(result.ok, false, show(result));
	assert.match(result.next, /gate failure/i);
	assert.equal(callsOf(reviewed, "close").length, 0, show(labelsOf(reviewed)));
});

test("R4.7: aria-review, a throw of scope is a missing scope; the gates stay and the review runs", async () => {
	const reviewed = await review({ raw: { scope: boom() } });
	const { result } = reviewed;
	assert.equal(result.scope_missing, true, show(result));
	assert.equal(result.scope, null, show(result));
	assert.equal(result.gates?.length, 3, show(result));
	assert.deepEqual(result.security, CLEAN, show(result));
});

test("R4.7: aria-review, a throw of the security agent is a missing review and keeps gates and scope (SEC-0029-P14)", async () => {
	const reviewed = await review({ raw: { security: boom() } });
	const { result } = reviewed;
	assert.equal(result.security, null, show(result));
	assert.equal(result.ok, false, show(result));
	assert.equal(result.gates?.length, 3, show(result));
	assert.deepEqual(result.scope, SCOPE, show(result));
	assert.match(result.next, /security review missing/i);
	assert.equal(callsOf(reviewed, "close").length, 0, show(labelsOf(reviewed)));
});

test("R4.7: aria-review, a throw of run close names the step and keeps gates and the security result", async () => {
	const reviewed = await review({ raw: { close: boom() } });
	const { result } = reviewed;
	assertDiagnosis(result, /close/i, "run close");
	assert.equal(result.gates?.length, 3, show(result));
	assert.deepEqual(result.security, CLEAN, show(result));
});

// --- R3.15: outside strings are quoted once ----------------------------------

const HEAD = "HOSTILE\n\u001b\u007f\u009b\u2028";
const FILL = "Ж";
const HOSTILE = HEAD + FILL.repeat(600 - HEAD.length);

// Every string the requirement names.
const surfaces = ({ result, logs }) =>
	[result.diagnosis, result.next, result.blocked, result.plan?.error, ...logs].filter((text) => typeof text === "string");

function assertQuoted(planned, { mustArrive = true } = {}) {
	const all = surfaces(planned);
	for (const text of all) {
		assert.doesNotMatch(
			text,
			/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/,
			`expected one line with no raw control character, got ${show(text)}`,
		);
	}
	const carrying = all.filter((text) => text.includes("HOSTILE"));
	if (mustArrive) assert.ok(carrying.length > 0, `the outside text is in none of: ${show(all)}`);
	for (const text of carrying) {
		for (const escape of [/\\n|\\u000a/i, /\\u001b|\\x1b/i, /\\u007f|\\x7f/i, /\\u009b|\\x9b/i, /\\u2028/i]) {
			assert.match(text, escape, `expected ${escape} in ${show(text)}`);
		}
		assert.ok(!text.includes("\\\\"), `expected the text quoted once, got double escapes in ${show(text)}`);
		const kept = text.split(FILL).length - 1;
		assert.ok(
			kept > 0 && kept <= 200 - HEAD.length,
			`expected at most 200 characters of the source (${200 - HEAD.length} fill characters), got ${kept} fill characters`,
		);
	}
}

const statusWith = (change, round = 1) => (n, good) => out(n === round ? { ...good, ...change(good) } : good);
const task0 = (good, change) => [{ ...good.tasks[0], ...change }];

const EXECUTE_PLACES = {
	"the status error, in diagnosis": { status: () => out({ ok: false, error: HOSTILE }) },
	"the status error between rounds, in diagnosis": { status: statusWith(() => ({ ok: false, error: HOSTILE }), 2) },
	"an invalid dispatchable task id, in diagnosis": { status: statusWith(() => ({ dispatchable: [HOSTILE] })) },
	"an invalid task id, in diagnosis": {
		status: statusWith((good) => ({ dispatchable: [], tasks: task0(good, { id: HOSTILE }) })),
	},
	"an invalid owner, in diagnosis": { status: statusWith((good) => ({ tasks: task0(good, { owner: HOSTILE }) })) },
	"an invalid agent type, in diagnosis": { status: statusWith((good) => ({ tasks: task0(good, { agent_type: HOSTILE }) })) },
	"an invalid owner between rounds, in diagnosis": {
		status: statusWith((good) => ({ tasks: task0(good, { owner: HOSTILE }) }), 2),
	},
	"the start step's error, in a log line": { start: () => ({ ok: false, attempt: null, error: HOSTILE }) },
	// Guard: the two below are green before the change.
	"an unreadable status after accept, in diagnosis and log": {
		accept: () => null,
		status: (n, good) => (n === 1 ? out(good) : out(HOSTILE)),
	},
	"text that is no JSON, in diagnosis": { status: () => out(HOSTILE) },
	"the status error after accept, in diagnosis and log": {
		accept: () => null,
		status: statusWith(() => ({ ok: false, error: HOSTILE }), 2),
	},
};

for (const [place, stubs] of Object.entries(EXECUTE_PLACES)) {
	test(`R3.15: aria-execute quotes ${place}`, async () => {
		assertQuoted(await execute(stubs));
	});
}

const PLAN_PLACES = {
	"the run create error, in plan.error": { create: out({ ok: false, error: HOSTILE }) },
	"the run plan error, in plan.error": { plan: out({ ok: false, error: HOSTILE }) },
	"the record-review error, in next": { "record-review": out({ ok: false, error: HOSTILE }) },
	// Guard: green before the change.
	"record-review text that is no JSON, in next": { "record-review": out(HOSTILE) },
};

for (const [place, raw] of Object.entries(PLAN_PLACES)) {
	test(`R3.15: aria-plan quotes ${place}`, async () => {
		assertQuoted(await planWith({ raw }));
	});
}

const REVIEW_PLACES = {
	"an invalid spec, in diagnosis": { spec: out({ ok: true, run_id: RUN, spec: HOSTILE }) },
	"the run close reason, in next": { close: out({ ok: false, run_id: RUN, reason: HOSTILE }) },
	"the run close error, in next": { close: out({ ok: false, error: HOSTILE }) },
	// Guard: green before the change.
	"run close text that is no JSON": { close: out(HOSTILE) },
};

for (const [place, raw] of Object.entries(REVIEW_PLACES)) {
	test(`R3.15: aria-review quotes ${place}`, async () => {
		assertQuoted(await review({ raw }));
	});
}

// An exception's text need not be shown; where it is, it is quoted.
const EXCEPTIONS = {
	"aria-plan classify": () => planWith({ raw: { impact: boom(HOSTILE) } }),
	"aria-plan record-review": () => planWith({ raw: { "record-review": boom(HOSTILE) } }),
	"aria-plan graph": () => planWith({ raw: { graph: boom(HOSTILE) } }),
	"aria-plan security": () => planWith({ security: boom(HOSTILE) }),
	"aria-execute status": () => execute({ status: boom(HOSTILE) }),
	"aria-execute accept": () => execute({ accept: boom(HOSTILE) }),
	"aria-execute start": () => execute({ start: boom(HOSTILE) }),
	"aria-review security": () => review({ raw: { security: boom(HOSTILE) } }),
	"aria-review close": () => review({ raw: { close: boom(HOSTILE) } }),
};

for (const [place, running] of Object.entries(EXCEPTIONS)) {
	test(`R3.15: an exception of ${place} reaches no diagnosis, next or log line unquoted`, async () => {
		assertQuoted(await running(), { mustArrive: false });
	});
}

// The spec does not name the helper: it is whatever top-level function
// parseStdout calls (design section 6).
test("R3.15: the three workflows' parseStdout uses a top-level quoting helper, equal in all three", () => {
	const helpers = ["aria-plan", "aria-execute", "aria-review"].map((name) => {
		const source = readFileSync(join(import.meta.dirname, "..", "workflows", `${name}.js`), "utf8");
		const functions = new Map(
			[...source.matchAll(/^function (\w+)\((?:[^\n]*\}$|[\s\S]*?\n\}$)/gm)].map((match) => [match[1], match[0]]),
		);
		const body = functions.get("parseStdout");
		assert.ok(body, `workflows/${name}.js has no top-level function parseStdout`);
		const called = [...functions.keys()].filter((fn) => fn !== "parseStdout" && new RegExp(`\\b${fn}\\(`).test(body)).sort();
		assert.ok(called.length > 0, `workflows/${name}.js: parseStdout calls no top-level function to quote with`);
		return called.map((fn) => functions.get(fn));
	});
	assert.deepEqual(helpers[1], helpers[0], "aria-execute's helper differs from aria-plan's");
	assert.deepEqual(helpers[2], helpers[0], "aria-review's helper differs from aria-plan's");
});

// --- R3.16: a recorded review that differs -----------------------------------

const recorded = (change) => out({ ...planOutputs()["record-review"], ...change });
const RECORD_CORRECT = /record the correct review\b.*before the approval question|before the approval question\b.*record the correct review/i;
const KEEPS_BLOCKING = /controller keeps the blocking record/i;

function assertDiffers(result, security) {
	assert.match(result.next, /not recorded/i, `next: ${show(result.next)}`);
	assert.match(result.next, /different (one|review)\b.*\brecorded|recorded\b.*\bdifferent/i, `next: ${show(result.next)}`);
	assert.deepEqual(result.security, security, show(result));
}

test("R3.16: when the recorded review does not block, next says to record the correct one before the approval question", async () => {
	const security = review0(true);
	const { result } = await planWith({ security, raw: { "record-review": recorded({ blocks_dispatch: false }) } });
	assertDiffers(result, security);
	assert.match(result.next, RECORD_CORRECT, `next: ${show(result.next)}`);
	assert.doesNotMatch(result.next, KEEPS_BLOCKING, `next: ${show(result.next)}`);
});

test("R3.16: when the recorded review blocks, next says the controller keeps it and the plan changes or the owner decides", async () => {
	const security = review0(false);
	const { result } = await planWith({ security, raw: { "record-review": recorded({ blocks_dispatch: true }) } });
	assertDiffers(result, security);
	assert.match(result.next, KEEPS_BLOCKING, `next: ${show(result.next)}`);
	assert.match(result.next, /plan (has|needs|must) (to )?change|change the plan/i, `next: ${show(result.next)}`);
	assert.match(result.next, /owner (has to|needs to|must) decide/i, `next: ${show(result.next)}`);
	assert.doesNotMatch(result.next, RECORD_CORRECT, `next: ${show(result.next)}`);
});

// Guard: green before the change.
test("R3.16: a failed record, another run or a blocks_dispatch that is no boolean claims no different recorded review", async () => {
	const cases = {
		"ok false": { ok: false, blocks_dispatch: true },
		"ok a string": { ok: "true", blocks_dispatch: true },
		"another run": { run_id: OTHER_RUN, blocks_dispatch: true },
		"blocks_dispatch a string": { blocks_dispatch: "true" },
		"blocks_dispatch missing": { blocks_dispatch: undefined },
	};
	for (const [name, change] of Object.entries(cases)) {
		const { result } = await planWith({ raw: { "record-review": recorded(change) } });
		assert.match(result.next, /not recorded/i, `${name}: ${show(result.next)}`);
		assert.doesNotMatch(result.next, KEEPS_BLOCKING, `${name}: ${show(result.next)}`);
		assert.doesNotMatch(result.next, RECORD_CORRECT, `${name}: ${show(result.next)}`);
	}
});

// --- R3.17: an empty task list -----------------------------------------------

test("R3.17: a status with no task fails the step and nothing is dispatched (SEC-0029-F4)", async () => {
	const executed = await execute({ status: statusWith(() => ({ tasks: [], dispatchable: [] })) });
	assertDiagnosis(executed.result, /status/i, "empty tasks");
	assert.deepEqual(labelsOf(executed), [`status:${RUN}`], "expected only the status call");
});

test("R3.17: a status with no task between rounds is not a finished run and keeps the outcomes", async () => {
	const executed = await execute({ status: statusWith(() => ({ tasks: [], dispatchable: [] }), 2) });
	assertDiagnosis(executed.result, /status/i, "empty tasks between rounds");
	assert.equal(outcomeOf(executed.result, "T1")?.accepted?.ok, true, show(executed.result));
});

// Guard: green before the change.
test("R3.17: a status with one task still dispatches and accepts it", async () => {
	const executed = await execute();
	assert.equal(executed.result.ok, true, show(executed.result));
	assert.equal(callsOf(executed, "work").length, 1, show(labelsOf(executed)));
	assert.equal(outcomeOf(executed.result, "T1")?.accepted?.ok, true, show(executed.result));
});

// --- R4.8: what to do with a task still running ------------------------------

const STOPS = {
	"an unreadable status": {
		accept: onlyT1(() => null),
		status: (n, good) => (n === 1 ? out(good) : out("PROSE-MARK")),
	},
	"an accept that timed out": { accept: onlyT1(() => ({ ok: false, timed_out: true })) },
};

for (const [cause, stubs] of Object.entries(STOPS)) {
	test(`R4.8: the stop after ${cause} says to run aria run accept by hand or record aria run fail (SEC-0029-F6)`, async () => {
		const executed = await execute({ tasks: FOUR, ...stubs });
		assertStop(executed, cause);
		const { diagnosis } = executed.result;
		for (const pattern of [/still\W+running/i, /aria run accept\W.*\bby hand|\bby hand\b.*aria run accept/i, /aria run fail/]) {
			assert.match(diagnosis, pattern, `expected ${pattern} in the diagnosis, got ${show(diagnosis)}`);
		}
	});
}
