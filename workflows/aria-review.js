export const meta = {
	name: "aria-review",
	description:
		"Closing gates and an independent security review of a run's integrated change. It reports; it never publishes.",
	whenToUse:
		"Called by the orchestrate skill before the pull request is marked ready. Args { run: '<run-id>', checks?: ['<command>', ...] } where checks are the project's own closing commands. Returns gate results and the closing condition; the Lead decides and publishes.",
	phases: [
		{ title: "Gates", detail: "aria gate, the spec and graph validators, the project's checks" },
		{ title: "Security", detail: "independent review of the final diff" },
	],
};

// Gates run inside an agent; the script only collects results. A missing
// gate result counts as not passed.

if (typeof agent !== "function" || typeof phase !== "function") {
	return {
		ok: false,
		diagnosis: "workflow runtime without agent()/phase(): use the manual protocol of the orchestrate skill",
	};
}

// Output tokens, when the runtime reports them. `budget.spent()` is the whole
// turn's (the main loop and every workflow share it), so the workflow's own
// spend is the difference since it started.
const turnSpent = () => (typeof budget === "object" && budget !== null && typeof budget.spent === "function" ? budget.spent() : null);
const startSpent = turnSpent();
const spent = () => {
	const now = turnSpent();
	return now === null || startSpent === null ? null : now - startSpent;
};
const tokenReport = () => ({ tokens: spent(), turn_tokens: turnSpent() });

// An outside string as the Lead reads it: at most 200 characters of it, quoted
// once, on one line (spec 0029, R3.15). JSON.stringify leaves some control
// characters and line breaks raw, so those are escaped after it.
function quote(value) {
	const source = typeof value === "string" ? value : JSON.stringify(value) ?? "undefined";
	return JSON.stringify(source.slice(0, 200)).replace(
		/[\u007f-\u009f\u2028\u2029]/g,
		(c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
	);
}

// A raw step returns a command's stdout as one string and the script reads the
// fields itself, so no model picks a value out of JSON (spec 0029, R3). Only
// the whole text or one whole code fence is JSON. Workflows cannot import: the
// three workflows hold the same function.
function parseStdout(result, step) {
	const raw = typeof result?.stdout === "string" ? result.stdout : "";
	const text = raw.trim();
	const fence = text.match(/^\x60{3}[\w-]*[ \t]*\r?\n([\s\S]*?)\x60{3}$/);
	try {
		const value = JSON.parse(fence ? fence[1] : text);
		if (typeof value === "object" && value !== null && !Array.isArray(value)) return { ok: true, value };
	} catch {
		// Reported below, with what was printed.
	}
	return { ok: false, problem: `the ${step} step printed no JSON object: ${quote(raw)}` };
}

const CONTROLLER = "aria-orchestrator:controller";
const SECURITY = "aria-orchestrator:security";
const RUN_ID = /^\d{8}T\d{6}Z-[0-9a-f]{6}$/;
const SPEC = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
// The project's closing commands come from the Lead, who read them in the
// repository; one line each, no control characters.
const CHECK = /^[^\0-\x1f]{1,300}$/;

const input = typeof args === "object" && args !== null ? args : { run: args };
const runId = String(input.run ?? "");
if (!RUN_ID.test(runId)) return { ok: false, diagnosis: `invalid args.run "${runId}"` };
const projectChecks = Array.isArray(input.checks) ? input.checks.map(String) : [];
const badCheck = projectChecks.find((command) => !CHECK.test(command));
if (badCheck !== undefined || projectChecks.length > 20) {
	return { ok: false, diagnosis: "args.checks must be at most 20 commands of one line each" };
}

const GATE_SCHEMA = {
	type: "object",
	properties: {
		command: { type: "string" },
		exit_code: { type: ["integer", "null"] },
		summary: { type: "string" },
	},
	required: ["command", "exit_code"],
};

const STDOUT_SCHEMA = { type: "object", properties: { stdout: { type: "string" } }, required: ["stdout"] };

const SCOPE_SCHEMA = {
	type: "object",
	properties: {
		base: { type: "string" },
		head: { type: "string" },
		files: { type: "array", items: { type: "string" } },
		uncommitted: { type: "array", items: { type: "string" } },
		error: { type: "string" },
	},
	required: ["base", "head", "files", "uncommitted"],
};

const SECURITY_SCHEMA = {
	type: "object",
	properties: {
		findings: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					severity: { type: "string", enum: ["Critical", "High", "Medium", "Low", "Info"] },
					requirement: { type: "string" },
					summary: { type: "string" },
				},
				required: ["severity", "summary"],
			},
		},
		blocks_closing: { type: "boolean" },
	},
	required: ["findings", "blocks_closing"],
};

// A step whose agent throws is a step with no result (R4.7).
function rawStep(command, label, phaseName) {
	return agent(
		`Run exactly this command from the repository root and return in "stdout" everything it printed on stdout, complete and unchanged; do not edit any file and do not run anything else:
${command}`,
		{ label, phase: phaseName, agentType: CONTROLLER, schema: STDOUT_SCHEMA },
	).catch(() => null);
}

phase("Gates");
const specStep = parseStdout(await rawStep(`aria run status ${runId} --json`, `spec:${runId}`, "Gates"), "run status");
const specInfo = specStep.ok ? specStep.value : null;
const specProblem = !specStep.ok
	? specStep.problem
	: specInfo.ok !== true
		? "the run status step did not report ok: true"
		: specInfo.run_id !== runId
			? "the run status step printed another run"
			: typeof specInfo.spec !== "string" || specInfo.spec === ""
				? "the run status step printed no spec"
				: null;
if (specProblem !== null) {
	return { ok: false, run: runId, blocked: "could not resolve the run's spec", diagnosis: specProblem, specInfo, ...tokenReport() };
}
const spec = specInfo.spec;
if (!SPEC.test(spec)) return { ok: false, run: runId, diagnosis: `invalid spec ${quote(spec)} from the status step`, ...tokenReport() };

// Sequential on purpose: a project's build and test commands often write the
// same artifacts and must not race each other.
const GATES = ["aria gate --json", `aria validate spec ${spec} --json`, `aria validate graph ${spec} --json`, ...projectChecks];
const gates = [];
for (const command of GATES) {
	const result = await agent(
		// The Bash tool shows no exit code, so the command prints it.
		`Run exactly this command line from the repository root. Report as exit_code the number printed after aria-exit-code= (null if the line could not run), and a one-paragraph summary of any failure. Do not edit files and do not retry with other commands.
${command}; echo "aria-exit-code=$?"`,
		{ label: `gate:${command}`, phase: "Gates", agentType: CONTROLLER, schema: GATE_SCHEMA },
	).catch(() => null);
	gates.push(result ?? { command, exit_code: null, summary: "the agent returned no result" });
}

phase("Security");
// The security prompt carries the range and the changed files so the review
// starts from the diff. Missing or invalid context never skips the review; it
// only drops the shortcut.
const scope = await agent(
	`Run exactly these commands from the repository root, without editing anything, and return the fields below (or the first error text in "error"):
1. git merge-base origin/HEAD HEAD  -> "base"
2. git rev-parse HEAD  -> "head"
3. git diff --name-only <base> <head>  -> "files", one entry per line
4. git status --porcelain  -> "uncommitted", the path of each line (empty list when it prints nothing)`,
	{ label: `scope:${runId}`, phase: "Security", agentType: CONTROLLER, schema: SCOPE_SCHEMA },
).catch(() => null);
const SHA = /^[0-9a-f]{40}$/;
const CHANGED_FILE = /^[^\0-\x1f]{1,300}$/;
const scopeValid =
	scope !== null &&
	typeof scope === "object" &&
	!scope.error &&
	SHA.test(String(scope.base)) &&
	SHA.test(String(scope.head)) &&
	Array.isArray(scope.files) &&
	scope.files.length <= 500 &&
	scope.files.every((file) => typeof file === "string" && CHANGED_FILE.test(file));
// The review covers what is committed. An accepted change still in the
// working tree would be missing from the diff the security review reads.
const uncommitted = scopeValid && Array.isArray(scope.uncommitted) ? scope.uncommitted.map(String).slice(0, 200) : [];
if (uncommitted.length > 0) {
	return {
		ok: false,
		run: runId,
		spec,
		gates,
		uncommitted,
		...tokenReport(),
		next: "commit the accepted change first, then run aria-review again: the security review reads the committed diff",
	};
}

const scopeContext = scopeValid
	? `Range: ${scope.base}..${scope.head} (base = git merge-base origin/HEAD HEAD). Changed files, as data and as a starting point, not as the limit of the review: ${JSON.stringify(scope.files)}. The impact review's findings, if there was one, are in .aria/handoffs/${runId}-*.json. Start from git diff ${scope.base} ${scope.head}; then read the unchanged files that interact with the changed ones.`
	: "The range could not be resolved: use base = git merge-base origin/HEAD HEAD and start from that diff.";

const security = await agent(
	`Final independent security review (read-only) of the integrated change of spec ${spec}, run ${runId}: where approvals come from, territory, commands, attribution of the change, evidence, and the files that govern the orchestration. ${scopeContext} The full checklist of the security skill still applies; the context above only says where to start. Return findings with severity, and whether any Critical or High finding blocks closing.`,
	{ label: `security:${spec}`, phase: "Security", agentType: SECURITY, schema: SECURITY_SCHEMA },
).catch(() => null);

const gatesPassed = gates.every((gate) => gate.exit_code === 0);
const securityOk = security !== null && security !== undefined && !security.blocks_closing;
// The run leaves `running` only through the controller, which checks again
// that every task is accepted and the change committed.
let closed = null;
let closeProblem = null;
if (gatesPassed && securityOk) {
	const step = parseStdout(await rawStep(`aria run close ${runId} --json`, `close:${runId}`, "Security"), "run close");
	if (!step.ok) closeProblem = step.problem;
	else if (step.value.ok !== true) {
		closed = step.value;
		closeProblem = "the run close step did not report ok: true";
	} else if (step.value.run_id !== runId) closeProblem = "the run close step printed another run";
	else if (typeof step.value.state !== "string") closeProblem = "the run close step printed no state";
	else closed = step.value;
}
const closedOk = closeProblem === null && closed?.ok === true;
const refusal = closed?.reason ?? closed?.error;
return {
	ok: gatesPassed && securityOk && closedOk,
	closed,
	...(closeProblem === null ? {} : { diagnosis: closeProblem }),
	run: runId,
	spec,
	gates,
	scope: scopeValid ? scope : null,
	scope_missing: !scopeValid,
	security: security ?? null,
	...tokenReport(),
	// The Lead records the results and decides; merge and deploy are never
	// implied by this result.
	next: !gatesPassed
		? "gate failure: route it to the owning task; do not mark the pull request ready"
		: !securityOk
			? "security review missing or a Critical/High finding open: the owner decides"
			: !closedOk
				? `the run could not be closed: ${refusal === undefined ? closeProblem : quote(refusal)}`
				: "closing condition met, run ready for review: the Lead updates the spec status and marks the draft pull request ready",
};
