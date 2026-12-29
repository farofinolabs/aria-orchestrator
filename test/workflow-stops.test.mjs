// Spec 0030: what the workflows say and return when they stop (R2.3, R5.1,
// R5.3). The workflows run on the simulated runtime against stub agents. Each
// test names the R#.# it proves.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";

const RUN = "20261127T203321Z-4389bb";
const SPEC = "0001-fixture";
const PREFIX = "0123456789ab";
const out = (value) => ({ stdout: JSON.stringify(value) });
const show = (value) => JSON.stringify(value);

// --- aria-execute ----------------------------------------------------------------

// A run whose state the stubs keep. `start(id)` and `accept(id)` return what
// those steps answer; `accept` also names the state the command left.
async function execute({ tasks = ["T1"], start, accept } = {}) {
	const states = new Map(tasks.map((id) => [id, "pending"]));
	let reads = 0;
	const result = await runWorkflow("aria-execute", { run: RUN }, async (prompt, { label }) => {
		const [kind, id] = label.split(":");
		if (kind === "status") {
			reads += 1;
			return out({
				ok: true,
				run_id: RUN,
				spec: SPEC,
				state: reads === 1 ? "approved" : "running",
				approval: { valid: true, recorded: true, reasons: [] },
				tasks: tasks.map((task) => ({ id: task, owner: "test", agent_type: "test", state: states.get(task), reasons: [] })),
				dispatchable: tasks.filter((task) => states.get(task) === "pending"),
			});
		}
		if (kind === "start") {
			const answer = start ? start(id) : { result: { ok: true, attempt: 1 }, state: "running" };
			states.set(id, answer.state);
			return answer.result;
		}
		if (kind === "work") {
			return { agent: "test", task: id, status: "completed", requirements: {}, understood: {}, plausible_wrong: [], changed_files: [], verification: [], findings: [], blocked_by: [], next: [] };
		}
		if (kind === "accept") {
			const answer = accept ? accept(id) : { result: { ok: true, findings: [] }, state: "completed" };
			states.set(id, answer.state);
			return answer.result;
		}
		if (kind === "fail") {
			states.set(id, "failed");
			return out({ ok: true, run_id: RUN, task: id, routing: { decision: "route_to_owner", owner: "test" } });
		}
		throw new Error(`unexpected agent ${label}`);
	});
	return { ...result, labels: result.calls.map((call) => call.label) };
}

const SUPERSEDED = "attempt superseded: the task is running attempt 2";

test("R2.3: an accept that answers `attempt superseded:` records no failure and leaves the task unresolved", async () => {
	for (const state of ["running", "failed", "completed", "pending"]) {
		const executed = await execute({ accept: () => ({ result: { ok: false, error: SUPERSEDED }, state }) });
		const context = `${state}: ${show(executed.labels)} ${show(executed.result)}`;
		assert.ok(executed.labels.includes("accept:T1"), context);
		assert.deepEqual(executed.labels.filter((label) => label.startsWith("fail:")), [], context);
		assert.equal(executed.result.ok, false, context);
		assert.ok(executed.result.outcomes?.[0]?.unresolved, `expected an unresolved task, ${context}`);
		assert.notEqual(executed.result.outcomes[0].accepted?.ok, true, context);
	}
});

test("R2.3: the diagnosis says another attempt owns the task, to check aria status and to record nothing", async () => {
	const executed = await execute({ accept: () => ({ result: { ok: false, error: SUPERSEDED }, state: "running" }) });
	const diagnosis = String(executed.result.diagnosis);
	assert.match(diagnosis, /\bT1\b/, `observed: ${diagnosis}`);
	assert.match(diagnosis, /another attempt/i, `observed: ${diagnosis}`);
	assert.match(diagnosis, /aria status/, `observed: ${diagnosis}`);
	assert.match(diagnosis, /record nothing/i, `observed: ${diagnosis}`);
	assert.doesNotMatch(diagnosis, /record aria run fail|accept again/i, `the owner of the task is another attempt, observed: ${diagnosis}`);
});

test("R2.3: an ordinary accept error still records the failure of a running task", async () => {
	const executed = await execute({ accept: () => ({ result: { ok: false, error: "boom" }, state: "running" }) });
	assert.ok(executed.labels.includes("fail:T1"), show(executed.labels));
});

const noStart = (silent) => (id) =>
	silent.includes(id) ? { result: null, state: "running" } : { result: { ok: true, attempt: 1 }, state: "running" };

test("R5.1: a start with no result says a running task has no worker and aria run fail comes before the next run", async () => {
	const executed = await execute({ start: noStart(["T1"]) });
	const diagnosis = String(executed.result.diagnosis);
	assert.equal(executed.result.ok, false, show(executed.result));
	assert.match(diagnosis, /\bT1\b/, `observed: ${diagnosis}`);
	assert.match(diagnosis, /running/, `observed: ${diagnosis}`);
	assert.match(diagnosis, /no worker/i, `observed: ${diagnosis}`);
	assert.match(diagnosis, /aria run fail/, `observed: ${diagnosis}`);
	assert.match(diagnosis, /before/i, `observed: ${diagnosis}`);
});

test("R5.1: only the tasks whose start gave no result are said to have no worker", async () => {
	const executed = await execute({
		tasks: ["T1", "T2"],
		start: noStart(["T1"]),
		accept: () => ({ result: { ok: false, timed_out: true }, state: "running" }),
	});
	const diagnosis = String(executed.result.diagnosis);
	const said = diagnosis.split(/(?<=\.)\s+/).filter((sentence) => /no worker/i.test(sentence));
	assert.ok(said.length > 0, `expected the diagnosis to say "no worker", observed: ${diagnosis}`);
	assert.doesNotMatch(said.join(" "), /\bT2\b/, `T2's accept is what did not finish, observed: ${diagnosis}`);
	const alone = await execute({ accept: () => ({ result: { ok: false, timed_out: true }, state: "running" }) });
	assert.doesNotMatch(String(alone.result.diagnosis), /no worker/i, `observed: ${alone.result.diagnosis}`);
});

// --- aria-plan -------------------------------------------------------------------

// `reviewed` is what this security review says, `recorded` what record-review prints.
async function plan(reviewed, recorded) {
	const outputs = {
		graph: { ok: true, spec: SPEC, tasks: 1, findings: [], info: [] },
		create: { ok: true, run: { run_id: RUN, spec: SPEC, state: "planned" }, carried: [] },
		plan: {
			ok: true,
			run_id: RUN,
			state: "awaiting_approval",
			plan_digest: PREFIX.repeat(6).slice(0, 64),
			approval_prefix: PREFIX,
			approval_question: { question: "?", options: [] },
			tasks: [{ id: "T1", owner: "lead", depends_on: [], allowed_paths: ["docs/x.md"], verification: ["node tools/check.mjs"] }],
		},
		impact: { required: [], recommended: [], undeclared: [], reasons: [] },
		"record-review": { ok: true, run_id: RUN, blocks_dispatch: recorded },
	};
	const { result } = await runWorkflow("aria-plan", { spec: SPEC }, async (prompt, { label = "", agentType }) => {
		if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
		const [kind] = label.split(":");
		if (kind === "security") return { findings: [], blocks_dispatch: reviewed };
		return out(outputs[kind]);
	});
	return result;
}

test("R5.3: the recorded pre-review blocks and this one does not: aria-plan returns ok false", async () => {
	const result = await plan(false, true);
	assert.equal(result.ok, false, show(result));
});

test("R5.3: the other three pairs keep their answer", async () => {
	for (const [reviewed, recorded, ok] of [
		[false, false, true],
		[true, true, false],
		[true, false, false],
	]) {
		const result = await plan(reviewed, recorded);
		assert.equal(result.ok, ok, `review ${reviewed}, recorded ${recorded}: ${show(result)}`);
	}
});
