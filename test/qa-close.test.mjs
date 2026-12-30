// Spec 0032, R4 and the closing part of R1.12: `aria run close` with a QA
// driver needs the last rounds clean on the committed HEAD. Each test names
// the R#.# it proves.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { approvedRun, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, git, workspace, writeFile } from "./helpers/workspace.mjs";

const BIN = join(import.meta.dirname, "..", "bin", "aria.mjs");
const show = (value) => JSON.stringify(value);

// --- The fixture -------------------------------------------------------------

const REQUIREMENTS = `# Requirements - QA close fixture

**Spec ID:** 0001
**Status:** Approved

- **R1.1** The order page shows the total.
- **R1.3** Totals are stored with a database constraint.

The journey J1 of the registry is in scope.
`;

const JOURNEYS = `# Critical user journeys

## Driving the app

- Start: \`node tools/app.mjs\`
`;

const EXPECTED = {
	S1: { criterion: "R1.1", expected: "the order page shows the total" },
	S2: { criterion: "J1", expected: "the confirmation page shows the order number" },
};

function task(id, owner, requirements, depends, paths) {
	const allowed = paths.length === 0 ? "allowed_paths: []" : `allowed_paths:\n${paths.map((path) => `    - ${path}`).join("\n")}`;
	return `- [ ] **${id}** Task ${id} (\`${owner}\`) → ${requirements}

  \`\`\`yaml task-meta
  id: ${id}
  depends_on: [${depends}]
  ${allowed}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

const DRIVER = `## QA driver

\`\`\`yaml qa-meta
steps:
  - start: node tools/app.mjs
scenarios:
  - S1: R1.1 | ${EXPECTED.S1.expected}
  - S2: J1 | ${EXPECTED.S2.expected}
not_observable:
  - R1.3: a database constraint, not visible from outside
test_task: T8
fix_tasks: [T9]
\`\`\`
`;

const tasksMd = (driver) => `# Tasks - QA close fixture

**Spec ID:** 0001
**Status:** Approved

## Tasks

${task("T1", "backend", "R1.1, R1.3", "", [])}
${driver ? `${task("T8", "test", "R1.1", "T1", ["e2e/qa/**"])}\n${task("T9", "backend", "R1.1", "T8", ["src/lib/**"])}\n${DRIVER}` : ""}`;

const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};

async function until(what, condition) {
	const end = Date.now() + 10_000;
	while (!condition()) {
		assert.ok(Date.now() < end, `timed out waiting for ${what}`);
		await sleep(20);
	}
}

// Approved, T1 accepted: a round may start.
async function ready(t, { qa, driver = true } = {}) {
	const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-qa-close-")));
	const pidsFile = join(scratch, "pids");
	const home = join(scratch, "home");
	mkdirSync(home);
	const pids = () => (existsSync(pidsFile) ? readFileSync(pidsFile, "utf8").split(/\s+/).filter(Boolean).map(Number) : []);
	t.after(() => {
		for (const pid of pids()) {
			if (alive(pid)) process.kill(pid, "SIGKILL");
		}
		rmSync(scratch, { recursive: true, force: true });
	});
	const root = workspace(t, { config: { ...CONFIG, ...(qa ? { qa } : {}) }, tasks: tasksMd(driver) });
	writeFile(root, `specs/${SPEC}/requirements.md`, REQUIREMENTS);
	writeFile(root, "e2e/JOURNEYS.md", JOURNEYS);
	writeFile(root, "tools/app.mjs", `import { appendFileSync } from "node:fs";\nappendFileSync(${show(pidsFile)}, process.pid + "\\n");\nsetTimeout(() => process.exit(0), 45000);\n`);
	writeFile(root, ".gitignore", ".aria/\nnode_modules/\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "qa fixture"]);
	const runId = await approvedRun(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, started.stdout + started.stderr);
	const accepted = run(root, [
		"accept",
		runId,
		"T1",
		handoff(root, "t1.json", { task: "T1", agent: "backend", status: "completed", changed_files: [], requirements: { "R1.1": "ok", "R1.3": "ok" }, evidence: { "R1.1": "check", "R1.3": "check" } }),
	]);
	assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
	return { root, runId, home, pids, qaDir: join(root, ".aria/runs", runId, "qa") };
}

// --- Rounds ------------------------------------------------------------------------

function cli(f, argv) {
	const result = spawnSync(process.execPath, [BIN, ...argv], { cwd: f.root, encoding: "utf8", env: { ...process.env, HOME: f.home, CLAUDE_CONFIG_DIR: f.home }, timeout: 30_000 });
	assert.equal(result.error, undefined, `aria ${argv.join(" ")} did not end: ${result.error}`);
	return { code: result.status, out: result.stdout + result.stderr };
}

function qa(f, ...argv) {
	const result = cli(f, ["run", "qa", ...argv, "--json"]);
	assert.equal(result.code, 0, `aria run qa ${argv.join(" ")}: ${result.out}`);
	return result;
}

const finding = (scenario, over = {}) => ({
	scenario,
	criterion: EXPECTED[scenario].criterion,
	expected: EXPECTED[scenario].expected,
	observed: `${scenario} shows nothing`,
	steps: ["open the page"],
	bucket: "BUG",
	failing_path: "src/lib/old.txt",
	...over,
});

async function openRound(f) {
	qa(f, "start", f.runId);
	const before = f.pids().length;
	qa(f, "drive", f.runId, "start");
	await until("the app to start", () => f.pids().length > before);
}

function record(f, findings = [], extra = {}) {
	const scenarios = Object.keys(EXPECTED).map((id) => ({ id, result: findings.some((x) => x.scenario === id) ? "failed" : "passed" }));
	writeFile(f.root, ".aria/report.json", show({ scenarios, findings, ...extra }));
	qa(f, "record", f.runId, "--file", join(f.root, ".aria/report.json"));
}

async function round(f, findings, extra) {
	await openRound(f);
	record(f, findings, extra);
}

const close = (f) => run(f.root, ["close", f.runId]);

function assertClosed(f, what) {
	const result = close(f);
	assert.equal(result.code, 0, `${what}: expected the run to close: ${result.stdout}${result.stderr}`);
	assert.equal(result.json().state, "ready_for_review");
}

function assertRefused(f, what, reason = /round/i) {
	const result = close(f);
	assert.equal(result.code, 1, `${what}: expected close to refuse: ${result.stdout}`);
	assert.match(result.stdout, reason, `${what}: ${result.stdout}`);
	assert.doesNotMatch(result.stdout, /tasks not accepted/, `${what}: refused for the tasks, not for the rounds`);
}

// --- R4.1, R4.2 ---------------------------------------------------------------

test("R4.1, R3.6: close needs two clean rounds by default, and dormant QA tasks do not keep the run from closing", async (t) => {
	const f = await ready(t);
	assertRefused(f, "no round");
	await round(f);
	assertRefused(f, "one clean round");
	await round(f);
	assertClosed(f, "two clean rounds");
});

test("R4.1: qa.cleanRounds sets how many", async (t) => {
	const one = await ready(t, { qa: { cleanRounds: 1 } });
	await round(one);
	assertClosed(one, "cleanRounds 1");
	const three = await ready(t, { qa: { cleanRounds: 3 } });
	await round(three);
	await round(three);
	assertRefused(three, "two of three");
	await round(three);
	assertClosed(three, "three of three");
});

for (const bucket of ["BUG", "SPEC"]) {
	test(`R4.1, R4.2: a round with a ${bucket} is not clean, and the clean rounds must be the last ones`, async (t) => {
		const f = await ready(t);
		await round(f);
		await round(f, [finding("S1", { bucket, failing_path: bucket === "BUG" ? "src/lib/old.txt" : undefined })]);
		assertRefused(f, `the last round has a ${bucket}`);
		await round(f);
		assertRefused(f, "clean, not clean, clean");
		await round(f);
		assertClosed(f, "two clean after it");
	});
}

test("R4.2: INTENDED with a valid citation and UPSTREAM do not count", async (t) => {
	const f = await ready(t);
	await round(f, [finding("S1", { bucket: "INTENDED", citation: "R1.3", failing_path: undefined })]);
	await round(f, [finding("S2", { bucket: "UPSTREAM", failing_path: undefined })]);
	assertClosed(f, "an INTENDED and an UPSTREAM round");
});

test("R4.2: INTENDED whose citation resolves to nothing counts as a BUG", async (t) => {
	for (const citation of ["R9.9", "docs/none.md", undefined]) {
		const f = await ready(t);
		await round(f);
		await openRound(f);
		// Record may refuse it or store it: either way the run must not close.
		writeFile(f.root, ".aria/report.json", show({ scenarios: [{ id: "S1", result: "failed" }, { id: "S2", result: "passed" }], findings: [finding("S1", { bucket: "INTENDED", citation })] }));
		cli(f, ["run", "qa", "record", f.runId, "--file", join(f.root, ".aria/report.json"), "--json"]);
		assertRefused(f, `citation ${citation}`);
	}
});

test("R4.2: a report that calls itself clean is not believed", async (t) => {
	const f = await ready(t);
	await round(f);
	await round(f, [finding("S1")], { clean: true });
	assertRefused(f, "a BUG in a report with clean: true");
});

test("R4.1: an edited round file does not count", async (t) => {
	const f = await ready(t);
	await round(f);
	await round(f, [finding("S1")]);
	const path = join(f.qaDir, "round-2.json");
	const stored = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, show({ ...stored, findings: [] }));
	assertRefused(f, "round 2 with its finding taken out", /round|digest/i);
});

test("R4.1: an abandoned round breaks a streak of clean rounds", async (t) => {
	const f = await ready(t);
	await round(f);
	qa(f, "start", f.runId);
	await round(f);
	assertRefused(f, "clean, abandoned, clean");
});

// --- R4.3, R1.12 ----------------------------------------------------------------

test("R4.1, R4.3: a commit that changes the tree voids the rounds before it", async (t) => {
	const f = await ready(t);
	await round(f);
	await round(f);
	writeFile(f.root, "docs/later.md", "later\n");
	git(f.root, ["add", "-A"]);
	git(f.root, ["commit", "-q", "-m", "later"]);
	assertRefused(f, "two clean rounds on the old tree");
	await round(f);
	assertRefused(f, "one on the new tree");
	await round(f);
	assertClosed(f, "two on the new tree");
});

test("R1.12: close refuses while a round is open", async (t) => {
	const f = await ready(t);
	await round(f);
	await round(f);
	await openRound(f);
	assertRefused(f, "a third round is open", /open/i);
});

// --- R4.4, R4.5 -----------------------------------------------------------------------

test("R4.4: with no QA driver the run closes as before and the output says that no QA round ran", async (t) => {
	const f = await ready(t, { driver: false });
	const result = cli(f, ["run", "close", f.runId]);
	assert.equal(result.code, 0, result.out);
	assert.match(result.out, /ready for review/);
	assert.match(result.out, /no QA round/i);
});

test("R4.5: close lists the INTENDED and UPSTREAM findings of the counted rounds and says a round is not a check", async (t) => {
	const f = await ready(t);
	const stored = (n) => JSON.parse(readFileSync(join(f.qaDir, `round-${n}.json`), "utf8")).findings[0];
	await round(f, [finding("S2", { bucket: "UPSTREAM", observed: "uncounted-marker", failing_path: undefined })]);
	// The next round has a BUG, so the first one is not among those that count.
	await round(f, [finding("S1")]);
	await round(f, [finding("S1", { bucket: "INTENDED", citation: "R1.3", observed: "intended-marker", failing_path: undefined })]);
	await round(f, [finding("S1", { bucket: "UPSTREAM", observed: "upstream-marker", failing_path: undefined })]);
	const [intended, upstream] = [stored(3), stored(4)];
	const result = cli(f, ["run", "close", f.runId]);
	assert.equal(result.code, 0, result.out);
	for (const [bucket, marker, entry] of [["INTENDED", "intended-marker", intended], ["UPSTREAM", "upstream-marker", upstream]]) {
		assert.match(result.out, new RegExp(bucket), `no ${bucket} finding is listed: ${result.out}`);
		assert.ok(result.out.includes(marker) || result.out.includes(entry.id), `the ${bucket} finding is not listed: ${result.out}`);
	}
	assert.ok(!result.out.includes("uncounted-marker"), `a finding of a round that did not count is listed: ${result.out}`);
	assert.match(result.out, /judge?ment/i);
	assert.match(result.out, /not a check/i);
});
