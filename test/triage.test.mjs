// Spec 0031, R3 (buckets): `aria validate handoff` checks `bucket` and
// resolves the citation of an INTENDED finding in one commit, and aria-execute
// asks a worker for both. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { aria, handoff } from "./helpers/run-cli.mjs";
import { runWorkflow } from "./helpers/workflow-runtime.mjs";
import { REQUIREMENTS, SPEC, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const BUCKETS = ["BUG", "SPEC", "INTENDED", "UPSTREAM"];
const STATUSES = ["completed", "failed", "blocked"];
const show = (value) => JSON.stringify(value);

// --- One repository for every case that only reads it -------------------------

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "aria-triage-")));
const outside = join(scratch, "outside.txt");
writeFileSync(outside, "outside\n");

let shared;
// Committed: spec 0001 and 0002, a file and a link to it. Not committed: a
// new file, a staged one and a new criterion.
function repository() {
	if (shared) return shared;
	const root = createWorkspace();
	writeFile(root, "specs/0002-other/requirements.md", "# Requirements - Other\n\n**Spec ID:** 0002\n**Status:** Approved\n\n- **R5.1** The other system does a thing.\n");
	symlinkSync("old.txt", join(root, "src/lib/link.txt"));
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "other spec and a link"]);
	writeFile(root, "src/lib/untracked.txt", "written by the worker\n");
	writeFile(root, "src/lib/staged.txt", "staged\n");
	git(root, ["add", "src/lib/staged.txt"]);
	writeFile(root, `specs/${SPEC}/requirements.md`, `${REQUIREMENTS}- **R1.9** Added and not committed.\n`);
	shared = root;
	return root;
}

after(() => {
	if (shared) rmSync(shared, { recursive: true, force: true });
	rmSync(scratch, { recursive: true, force: true });
});

const finding = (extra = {}) => ({
	requirement: "R1.1",
	owner: "backend",
	expected: "the first thing",
	observed: "another thing",
	reproduction: "node tools/check.mjs",
	...extra,
});

const body = (status, findings) => ({
	agent: "backend",
	task: "T1",
	status,
	requirements: { "R1.1": "ok" },
	evidence: { "R1.1": "node tools/check.mjs" },
	changed_files: [],
	verification: [],
	findings,
	blocked_by: [],
	next: [],
	understood: { "R1.1": "The library does the first thing." },
});

let count = 0;
function validate(root, findings, { status = "failed", args = [] } = {}) {
	count += 1;
	const file = handoff(root, `handoff-${count}.json`, body(status, findings));
	const result = aria(["validate", "handoff", "0001", file, "--json", ...args], { cwd: root });
	assert.ok(result.code === 0 || result.code === 1, `exit ${result.code}: ${result.stdout}${result.stderr}`);
	const { findings: problems = [], info = [] } = result.json();
	return { code: result.code, problems, said: [...problems, ...info] };
}

// What the command says about a finding it treats as BUG.
const downgrades = (output) => output.said.filter((line) => /\bBUG\b/.test(line));
const intended = (citation) => finding({ bucket: "INTENDED", ...(citation === undefined ? {} : { citation }) });

// --- R3.1 ----------------------------------------------------------------------

test("R3.1: a bucket other than the four is reported, whatever the handoff's status", () => {
	const root = repository();
	for (const status of STATUSES) {
		for (const bucket of ["WONTFIX", "bug", "Intended", "BUG ", "", 5]) {
			const output = validate(root, [finding({ bucket })], { status });
			assert.equal(output.code, 1, `${status}, bucket ${show(bucket)}: expected a finding, got ${show(output.said)}`);
			assert.ok(output.problems.some((line) => /bucket/i.test(line)), `${status}, bucket ${show(bucket)}: ${show(output.problems)}`);
		}
		// The control: each of the four is accepted.
		for (const bucket of BUCKETS) {
			const output = validate(root, [finding({ bucket, citation: "R1.1" })], { status });
			assert.equal(output.code, 0, `${status}, bucket ${bucket}: ${show(output.problems)}`);
		}
	}
});

test("R3.1: a bad bucket is reported also beside good findings", () => {
	const output = validate(repository(), [finding({ bucket: "BUG" }), finding({ bucket: "MAYBE" }), finding()]);
	assert.equal(output.code, 1, show(output.said));
	assert.equal(output.problems.filter((line) => /bucket/i.test(line)).length, 1, show(output.problems));
});

// Pinned: true today.
test("R3.6: a finding with no bucket validates as before and is not called a BUG", () => {
	for (const status of STATUSES) {
		const output = validate(repository(), [finding()], { status });
		assert.equal(output.code, 0, show(output.problems));
		assert.deepEqual(downgrades(output), []);
	}
});

// --- R3.2 ----------------------------------------------------------------------

const RESOLVES = {
	"a criterion of the handoff's spec": "R1.2",
	"a criterion with its spec number": "0001 R1.3",
	"a criterion of another spec": "0002 R5.1",
	"a committed file": "src/lib/old.txt",
	"a committed file of another directory": "specs/0002-other/requirements.md",
};

test("R3.2: an INTENDED finding whose citation resolves is not treated as BUG", () => {
	const root = repository();
	for (const [label, citation] of Object.entries(RESOLVES)) {
		for (const status of STATUSES) {
			const output = validate(root, [intended(citation)], { status });
			assert.equal(output.code, 0, `${label} (${citation}), ${status}: ${show(output.problems)}`);
			assert.deepEqual(downgrades(output), [], `${label} (${citation}), ${status}`);
		}
	}
});

const DOES_NOT_RESOLVE = {
	"no citation": undefined,
	"an empty citation": "",
	"a citation that is no string": 7,
	"a criterion no spec has": "R9.9",
	"a criterion of another spec, without its number": "R5.1",
	"a criterion the numbered spec does not have": "0002 R1.1",
	"a spec number that does not exist": "9999 R1.1",
	"a criterion that is not committed": "R1.9",
	"a file that does not exist": "src/lib/nothing.txt",
	"a directory": "src/lib",
	"a link": "src/lib/link.txt",
	// Relative to the repository, filled in once it exists.
	"a path that leaves the repository": null,
	"an absolute path outside the repository": outside,
	"an untracked file": "src/lib/untracked.txt",
	"a staged file": "src/lib/staged.txt",
	"a glob": "src/lib/*.txt",
	"a pathspec with magic": ":(glob)src/**/old.txt",
};

test("R3.2: an INTENDED finding with a missing or unresolved citation is treated as BUG and said so, whatever the status", () => {
	const root = repository();
	const climbing = relative(root, outside);
	assert.ok(climbing.startsWith("../"), climbing);
	for (const [label, listed] of Object.entries(DOES_NOT_RESOLVE)) {
		const citation = listed === null ? climbing : listed;
		for (const status of STATUSES) {
			const output = validate(root, [intended(citation)], { status });
			assert.equal(downgrades(output).length, 1, `${label} (${show(citation)}), ${status}: expected one line that says BUG, got ${show(output.said)}`);
		}
	}
});

test("R3.2: only the INTENDED finding that does not resolve is treated as BUG", () => {
	const output = validate(repository(), [
		intended("R1.1"),
		intended("R9.9"),
		finding({ bucket: "SPEC" }),
		finding({ bucket: "UPSTREAM" }),
		finding(),
	]);
	assert.equal(downgrades(output).length, 1, show(output.said));
});

test("R3.2: the citation is read in the commit of --base, or in HEAD without it", (t) => {
	const root = createWorkspace();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const base = git(root, ["rev-parse", "HEAD"]);
	writeFile(root, "src/lib/later.txt", "later\n");
	writeFile(root, `specs/${SPEC}/requirements.md`, `${REQUIREMENTS}- **R1.4** Added later.\n`);
	unlinkSync(join(root, "src/lib/old.txt"));
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "later"]);
	const cases = [
		// citation, says BUG with --base, says BUG without it
		["src/lib/old.txt", false, true],
		["src/lib/later.txt", true, false],
		["R1.4", true, false],
		["R1.1", false, false],
	];
	for (const [citation, atBase, atHead] of cases) {
		for (const [args, expected] of [[["--base", base], atBase], [[], atHead]]) {
			const output = validate(root, [intended(citation)], { args });
			assert.equal(downgrades(output).length, expected ? 1 : 0, `${citation} ${show(args)}: ${show(output.said)}`);
		}
	}
});

// --- R3.8 ----------------------------------------------------------------------

test("R3.8: aria-execute asks a worker for the bucket and the citation of each finding", async () => {
	const run = "20261127T203321Z-4389bb";
	let states = 0;
	const status = () => {
		states += 1;
		const done = states > 1;
		return {
			stdout: JSON.stringify({
				ok: true,
				run_id: run,
				state: "approved",
				approval: { valid: true },
				dispatchable: done ? [] : ["T1"],
				tasks: [{ id: "T1", owner: "backend", state: done ? "completed" : "pending" }],
			}),
		};
	};
	const { calls } = await runWorkflow("aria-execute", { run }, (prompt, options) => {
		if (options.label.startsWith("status:")) return status();
		if (options.label.startsWith("start:")) return { ok: true, attempt: 1 };
		if (options.label.startsWith("work:")) return body("completed", []);
		return { ok: true, findings: [] };
	});
	const work = calls.find((call) => call.label === "work:T1");
	assert.ok(work, `no worker was dispatched: ${show(calls.map((call) => call.label))}`);

	const item = work.schema.properties.findings.items;
	assert.ok(item?.properties?.bucket, `the findings of the schema have no bucket: ${show(work.schema.properties.findings)}`);
	assert.ok(item.properties.citation, `the findings of the schema have no citation: ${show(item)}`);
	if (item.properties.bucket.enum) assert.deepEqual([...item.properties.bucket.enum].sort(), [...BUCKETS].sort());

	assert.match(work.prompt, /\bbucket\b/, "the prompt does not ask for the bucket");
	assert.match(work.prompt, /\bcitation\b/, "the prompt does not ask for the citation");
	for (const bucket of BUCKETS) assert.match(work.prompt, new RegExp(`\\b${bucket}\\b`), `the prompt does not name ${bucket}`);
});
