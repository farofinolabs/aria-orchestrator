// Spec 0026, R5: a plan with a `lead` task is approved only after a `security`
// pre-review of that exact plan was recorded. Each test names the R#.# it
// proves. R5.12 is in test/pre-review-skill.test.mjs.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decide } from "../hooks/tool-guard.mjs";
import { presentAndClick, run, create } from "./helpers/run-cli.mjs";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";
import { SPEC, workspace, writeFile } from "./helpers/workspace.mjs";

// The `lead` task comes second, so a check of the first node alone misses it.
const LEAD_TASKS = `# Tasks - Run fixture

**Spec ID:** 0001
**Status:** Approved

- [ ] **T1** Library task (\`backend\`) → R1.1

  Body of task T1.

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - src/lib/**
  verification:
    - node tools/check.mjs
  \`\`\`

- [ ] **T2** Lead task (\`lead\`) → R1.2

  Body of task T2.

  \`\`\`yaml task-meta
  id: T2
  depends_on: []
  allowed_paths:
    - .github/**
  verification:
    - node tools/check.mjs
  \`\`\`
`;

const finding = (severity, summary = "A finding.") => ({ severity, summary });
const review = (overrides = {}) => ({ agent: "security", blocks_dispatch: false, findings: [], ...overrides });

const leadRoot = (t) => workspace(t, { tasks: LEAD_TASKS });
const recordPath = (root, runId) => join(root, ".aria", "runs", runId, "pre-review.json");
const readRecord = (root, runId) => JSON.parse(readFileSync(recordPath(root, runId), "utf8"));
const output = (result) => result.stdout + result.stderr;

// Creates a run and presents its plan: state `awaiting_approval`.
function presented(root) {
	const runId = create(root);
	const plan = run(root, ["plan", runId]);
	assert.equal(plan.code, 0, output(plan));
	return { runId, plan: plan.json() };
}

// `content` is written as is when it is a string, as JSON otherwise.
function recordReview(root, runId, content, name = "review.json") {
	const path = join(root, ".aria", "handoffs", name);
	writeFile(root, join(".aria", "handoffs", name), typeof content === "string" ? content : JSON.stringify(content));
	return run(root, ["record-review", runId, "--file", path]);
}

function recorded(root, runId, content) {
	const result = recordReview(root, runId, content);
	assert.equal(result.code, 0, output(result));
	return result;
}

const stateOf = (root, runId) => run(root, ["status", runId]).json().state;

function assertNotApproved(root, runId, result, pattern) {
	assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output(result)}`);
	assert.match(result.json().error, pattern);
	assert.equal(stateOf(root, runId), "awaiting_approval");
}

function assertRefused(root, runId, result, pattern) {
	assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output(result)}`);
	assert.match(output(result), pattern);
	assert.equal(existsSync(recordPath(root, runId)), false, "pre-review.json was written");
}

// A new line in the body of a task: another plan digest.
function changePlan(root) {
	const path = join(root, "specs", SPEC, "tasks.md");
	const before = readFileSync(path, "utf8");
	assert.ok(before.includes("  Body of task T1.\n"));
	writeFileSync(path, before.replace("  Body of task T1.\n", "  Body of task T1.\n\n  Amended.\n"));
}

// --- R5.1, R5.2, R5.13, R5.14 -----------------------------------------------

test("R5.1: run plan says a plan with a lead node requires a security pre-review, and no other plan does", (t) => {
	assert.equal(presented(leadRoot(t)).plan.security_pre_review_required, true);
	assert.equal(presented(workspace(t)).plan.security_pre_review_required, false);
});

test("R5.2: record-review writes pre-review.json with the three fields, the plan digest and recorded_at", (t) => {
	const root = leadRoot(t);
	const { runId, plan } = presented(root);
	const findings = [finding("Medium", "One."), finding("Low", "Two.")];
	const before = Date.now();
	const result = recorded(root, runId, review({ findings, extra: "not stored" }));
	assert.equal(result.json().ok, true);
	assert.equal(result.json().plan_digest, plan.plan_digest);
	const { recorded_at, ...record } = readRecord(root, runId);
	assert.deepEqual(record, { agent: "security", blocks_dispatch: false, findings, plan_digest: plan.plan_digest });
	const at = Date.parse(recorded_at);
	assert.ok(at >= before && at <= Date.now(), `recorded_at ${recorded_at} is not the instant of the call`);
});

test("R5.13: the plan digest is the same before and after a record-review", (t) => {
	const root = leadRoot(t);
	const { runId, plan } = presented(root);
	recorded(root, runId, review({ findings: [finding("Low")] }));
	assert.equal(run(root, ["plan", runId]).json().plan_digest, plan.plan_digest);
	assert.equal(run(root, ["status", runId]).json().plan_digest_current, plan.plan_digest);
});

test("R5.14: record-review appends a pre_review_recorded event with the digest, the block flag and the number of findings", (t) => {
	const root = leadRoot(t);
	const { runId, plan } = presented(root);
	recorded(root, runId, review({ blocks_dispatch: true, findings: [finding("High"), finding("Low"), finding("Low")] }));
	const lines = readFileSync(join(root, ".aria", "runs", runId, "events.jsonl"), "utf8").trim().split("\n");
	const event = JSON.parse(lines.at(-1));
	assert.equal(event.type, "pre_review_recorded", JSON.stringify(event));
	assert.equal(event.plan_digest, plan.plan_digest);
	assert.equal(event.blocks_dispatch, true);
	assert.ok(Object.values(event).includes(3), `expected the number of findings (3) in ${JSON.stringify(event)}`);
});

// --- R5.3, R5.4: what record-review refuses ---------------------------------

test("R5.3: a missing file, bad JSON or a wrong field exits 1, names the problem and writes nothing", (t) => {
	const root = leadRoot(t);
	const { runId } = presented(root);
	const missing = run(root, ["record-review", runId, "--file", join(root, ".aria", "handoffs", "absent.json")]);
	assertRefused(root, runId, missing, /absent\.json|ENOENT|no such file|not found|cannot read/i);
	for (const [content, pattern] of [
		["{", /JSON/i],
		["null", /object|agent/i],
		["[]", /object|agent/i],
		[review({ agent: "test" }), /agent/],
		[review({ blocks_dispatch: "no" }), /blocks_dispatch/],
		[{ agent: "security", findings: [] }, /blocks_dispatch/],
		[review({ findings: {} }), /findings/],
		[{ agent: "security", blocks_dispatch: false }, /findings/],
	]) {
		assertRefused(root, runId, recordReview(root, runId, content), pattern);
	}
});

test("R5.4: record-review on a run that is not awaiting_approval exits 1 and writes nothing", async (t) => {
	const root = workspace(t);
	const runId = create(root);
	assertRefused(root, runId, recordReview(root, runId, review()), /approv|planned|state/i);
	await presentAndClick(root, runId);
	const approval = run(root, ["record-approval", runId]);
	assert.equal(approval.code, 0, output(approval));
	assertRefused(root, runId, recordReview(root, runId, review()), /approv|state/i);
});

// --- R5.5 to R5.9: record-approval ------------------------------------------

test("R5.5: record-approval on a lead plan without a readable pre-review exits 1 naming aria run record-review", async (t) => {
	const root = leadRoot(t);
	const runId = create(root);
	const event = await presentAndClick(root, runId);
	const named = /aria run record-review/;
	assertNotApproved(root, runId, run(root, ["record-approval", runId]), named);
	// Naming the event does not get around the check.
	assertNotApproved(root, runId, run(root, ["record-approval", runId, "--event", event.id]), named);
	writeFile(root, join(".aria", "runs", runId, "pre-review.json"), "{");
	assertNotApproved(root, runId, run(root, ["record-approval", runId]), named);
});

test("R5.9: a lead plan with a valid record of its digest is approved, with the click the refusal did not consume", async (t) => {
	const root = leadRoot(t);
	const runId = create(root);
	await presentAndClick(root, runId);
	assert.equal(run(root, ["record-approval", runId]).code, 1);
	recorded(root, runId, review({ findings: [finding("Medium")] }));
	const approval = run(root, ["record-approval", runId]);
	assert.equal(approval.code, 0, output(approval));
	assert.equal(approval.json().state, "approved");
	assert.equal(run(root, ["status", runId]).json().approval.valid, true);
});

test("R5.6: a record whose plan_digest was edited is refused as the pre-review of another plan", async (t) => {
	const root = leadRoot(t);
	const runId = create(root);
	await presentAndClick(root, runId);
	recorded(root, runId, review());
	const record = readRecord(root, runId);
	writeFileSync(recordPath(root, runId), JSON.stringify({ ...record, plan_digest: "0".repeat(64) }));
	assertNotApproved(root, runId, run(root, ["record-approval", runId]), /another plan/i);
});

test("R5.6: a record taken before the plan changed is refused as the pre-review of another plan", async (t) => {
	const root = leadRoot(t);
	const runId = create(root);
	await presentAndClick(root, runId);
	recorded(root, runId, review());
	changePlan(root);
	await presentAndClick(root, runId);
	assertNotApproved(root, runId, run(root, ["record-approval", runId]), /another plan/i);
});

test("R5.7: a record that blocks dispatch refuses the approval", async (t) => {
	const root = leadRoot(t);
	const runId = create(root);
	await presentAndClick(root, runId);
	recorded(root, runId, review({ blocks_dispatch: true, findings: [finding("Critical")] }));
	assertNotApproved(root, runId, run(root, ["record-approval", runId]), /blocks? dispatch/i);
});

test("R5.8: a plan without a lead node is approved without reading pre-review.json", async (t) => {
	for (const content of [null, "{", JSON.stringify({ agent: "security", blocks_dispatch: true, findings: [], plan_digest: "0" })]) {
		const root = workspace(t);
		const runId = create(root);
		await presentAndClick(root, runId);
		if (content !== null) writeFile(root, join(".aria", "runs", runId, "pre-review.json"), content);
		const approval = run(root, ["record-approval", runId]);
		assert.equal(approval.code, 0, `${content}: ${output(approval)}`);
		assert.equal(approval.json().state, "approved");
	}
});

// --- R5.15 to R5.17 ---------------------------------------------------------

test("R5.15: a non-blocking record with a Critical or High finding, in any case, is refused and not written", (t) => {
	const root = leadRoot(t);
	const { runId } = presented(root);
	for (const severity of ["High", "critical", "Critical", "HIGH"]) {
		const content = review({ findings: [finding("Low"), finding(severity)] });
		assertRefused(root, runId, recordReview(root, runId, content), /severity|findings|blocks_dispatch/);
	}
	// The same finding in a record that blocks is a valid record.
	recorded(root, runId, review({ blocks_dispatch: true, findings: [finding("High")] }));
});

test("R5.16: a blocking record is not replaced by a non-blocking one of the same digest", (t) => {
	const root = leadRoot(t);
	const { runId } = presented(root);
	// Non-blocking, then blocking: the later, stricter record replaces.
	recorded(root, runId, review());
	recorded(root, runId, review({ blocks_dispatch: true }));
	const blocking = readFileSync(recordPath(root, runId), "utf8");
	const result = recordReview(root, runId, review());
	assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output(result)}`);
	assert.equal(readFileSync(recordPath(root, runId), "utf8"), blocking, "the blocking record changed");
	assert.equal(readRecord(root, runId).blocks_dispatch, true);
});

test("R5.16: after the plan changes, a non-blocking record replaces the blocking one of the old digest", async (t) => {
	const root = leadRoot(t);
	const { runId, plan } = presented(root);
	recorded(root, runId, review({ blocks_dispatch: true }));
	changePlan(root);
	await presentAndClick(root, runId);
	recorded(root, runId, review());
	const record = readRecord(root, runId);
	assert.equal(record.blocks_dispatch, false);
	assert.notEqual(record.plan_digest, plan.plan_digest);
	const approval = run(root, ["record-approval", runId]);
	assert.equal(approval.code, 0, output(approval));
});

test("R5.17: a refusal names the field at fault and never echoes the file's content", (t) => {
	const root = leadRoot(t);
	const { runId } = presented(root);
	const marker = "zq81f3MARK";
	for (const [content, field] of [
		[review({ agent: marker }), /agent/],
		[review({ blocks_dispatch: marker }), /blocks_dispatch/],
		[review({ findings: marker }), /findings/],
		[review({ findings: [finding("High", marker)] }), /severity|findings|blocks_dispatch/],
		// Node's own JSON.parse message quotes the text it choked on.
		[`{"agent": ${marker}}`, /JSON/i],
	]) {
		const result = recordReview(root, runId, content);
		assert.equal(result.code, 1, `expected exit 1, got ${result.code}: ${output(result)}`);
		assert.match(result.json().error, field);
		assert.ok(!output(result).includes("zq81f3"), `the file's content is echoed: ${output(result)}`);
	}
});

// --- R5.10: the guard -------------------------------------------------------

const RUN = "20261127T120000Z-abcdef";
const controller = { agent_id: "g4", agent_type: "aria-orchestrator:controller" };
const NOT_CONTROLLER = [
	{ agent_id: "g1", agent_type: "general-purpose" },
	{ agent_id: "a1", agent_type: "backend" },
	{ agent_id: "g2", agent_type: "aria-orchestrator:security" },
	{ agent_id: "g3", agent_type: "controller" },
];
const RECORD_FORMS = [
	`aria run record-review ${RUN} --file x`,
	`aria run 'record-review' ${RUN} --file x`,
	`aria --root . run record-review ${RUN}`,
	`env aria run "record-review" ${RUN}`,
	`node /plugin/bin/aria.mjs run record-review ${RUN}`,
	// `--file` takes a value: its value is not the subcommand.
	`aria --file x run record-review ${RUN}`,
];

const guardReason = (root, command, actor = {}) => {
	const result = decide({ cwd: root, ...actor, tool_name: "Bash", tool_input: { command } }, { root });
	return result?.hookSpecificOutput?.permissionDecision === "deny" ? result.hookSpecificOutput.permissionDecisionReason : null;
};

test("R5.10: every subagent but the plugin's controller is denied aria run record-review, in every form", (t) => {
	const root = workspace(t);
	for (const actor of NOT_CONTROLLER) {
		for (const command of RECORD_FORMS) {
			const reason = guardReason(root, command, actor);
			assert.ok(reason, `${actor.agent_type}: ${command} was allowed`);
			assert.match(reason, /main session|controller/, `${actor.agent_type}: ${command}`);
		}
	}
});

test("R5.10: the controller agent and the main session may run it", (t) => {
	const root = workspace(t);
	const plain = `aria run record-review ${RUN} --file .aria/handoffs/x.json`;
	assert.equal(guardReason(root, plain, controller), null);
	assert.equal(guardReason(root, plain), null);
});

// --- R5.11: the plan workflow -----------------------------------------------

// Runs aria-plan against simulated agents, with a `lead` task unless `tasks`
// says otherwise.
async function plan({ securityResult, owner = "lead" }) {
	// A raw step returns the command's stdout (spec 0029, R3.1).
	const out = (value) => ({ stdout: JSON.stringify(value) });
	const agentImpl = (prompt, { label = "", agentType }) => {
		if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
		if (label.startsWith("graph:")) return out({ ok: true, findings: [] });
		if (label.startsWith("create:")) return out({ ok: true, run: { run_id: RUN } });
		if (label.startsWith("plan:")) {
			return out({
				ok: true,
				run_id: RUN,
				state: "awaiting_approval",
				plan_digest: "0123456789ab".repeat(6).slice(0, 64),
				approval_prefix: "0123456789ab",
				approval_question: {},
				tasks: [{ id: "T1", owner, depends_on: [], allowed_paths: ["docs/x.md"], verification: [] }],
			});
		}
		if (label.startsWith("impact:")) return out({ required: [], recommended: [], reasons: [] });
		if (label.startsWith("security:")) return securityResult;
		return out({ ok: true, run_id: RUN, blocks_dispatch: securityResult?.blocks_dispatch });
	};
	return runWorkflow("aria-plan", { spec: SPEC }, agentImpl);
}

const afterSecurity = (planned) => {
	const at = planned.calls.findIndex((call) => call.label?.startsWith("security:"));
	return at < 0 ? [] : planned.calls.slice(at + 1);
};

test("R5.11: after the security review the plan workflow asks the controller to write it as a handoff and record it", async () => {
	for (const blocks_dispatch of [false, true]) {
		const planned = await plan({ securityResult: { findings: [finding("Low", "marker-4c1d")], blocks_dispatch } });
		const call = afterSecurity(planned).find((candidate) => candidate.prompt.includes("record-review"));
		assert.ok(call, `no step after the security review names record-review (blocks_dispatch ${blocks_dispatch})`);
		assert.equal(call.agentType, "aria-orchestrator:controller");
		assert.match(call.prompt, new RegExp(`aria run record-review ${RUN} --file \\.aria/handoffs/`));
		assert.ok(call.prompt.includes("marker-4c1d"), `the findings are not in the prompt: ${call.prompt}`);
		assert.match(call.prompt, new RegExp(`blocks_dispatch"?\\s*:\\s*${blocks_dispatch}`));
		assert.match(call.prompt, /agent"?\s*:\s*"security"/);
	}
});

test("R5.11: with no security result there is nothing to record", async () => {
	for (const options of [{ securityResult: null }, { securityResult: null, owner: "backend" }]) {
		const planned = await plan(options);
		assert.equal(planned.calls.some((call) => call.prompt.includes("record-review")), false, JSON.stringify(options));
	}
});
