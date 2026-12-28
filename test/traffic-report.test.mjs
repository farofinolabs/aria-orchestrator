// Spec 0024, R5: `node --test test/traffic.test.mjs` reports every test of
// spec 0023 that the file declares. The file runs as a child with the default
// process isolation.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FILE = "test/traffic.test.mjs";

// The behaviours spec 0023 proves (R1.1 to R2.5, SEC-0023-P6).
const NAMES = [
	"module exports fetchTraffic, mergeHistory, serializeHistory and main",
	"R1.1 reads both endpoints for the repo, per day, on api.github.com",
	"R1.2 R1.5 a first run on an empty history stores every day and one window",
	"R1.2 a day in only one endpoint gets zeros for the other",
	"R1.3 R1.4 a stored day the API returns is replaced, one it omits is kept",
	"R1.6 days and windows are sorted, keys in fixed order, two-space indent, trailing newline",
	"R1.6 R1.7 the same input twice gives byte-identical output and reports unchanged",
	"R2.1 a 403 or 500 from either endpoint fails naming endpoint and status, file untouched",
	"R2.1 a failed read on a missing file does not create it",
	"R2.2 a body missing uniques rejects and leaves the file unchanged",
	"R2.2 an entry without uniques, or a body without its list, rejects",
	"R2.3 a history that is not JSON, or has no days, rejects and is not rewritten",
	"R2.3 a broken history fails before any request",
	"R2.4 no TRAFFIC_TOKEN exits non-zero and fetch is never called",
	"R2.5 no output or error message contains the token",
	"SEC-0023-P6 a --repo that does not match the pattern rejects before any request",
	"SEC-0023-P6 every request goes to api.github.com whatever the environment holds",
];

let cached;
function report() {
	if (cached) return cached;
	// With NODE_TEST_CONTEXT a nested `node --test` does not report as a run of
	// its own.
	const env = { ...process.env };
	delete env.NODE_TEST_CONTEXT;
	const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", FILE], { cwd: ROOT, encoding: "utf8", env });
	const count = /^# tests (\d+)$/m.exec(run.stdout)?.[1];
	const passed = [...run.stdout.matchAll(/^ok \d+ - (.*)$/gm)].map((match) => match[1].replace(/\\([\\#])/g, "$1"));
	cached = { status: run.status, count: Number(count), passed, output: `${run.stdout}${run.stderr}` };
	return cached;
}

test("R5.1: node --test reports as many tests as the file declares with test(", () => {
	const declared = readFileSync(new URL("traffic.test.mjs", import.meta.url), "utf8").match(/^\s*test\(/gm)?.length ?? 0;
	const { status, count, output } = report();
	assert.equal(count, declared, `${FILE}: expected ${declared} reported tests, got ${count}\n${output}`);
	assert.equal(status, 0, `${FILE}: expected exit 0, got ${status}\n${output}`);
});

test("R5.2: the 17 tests of spec 0023 are all reported as passed", () => {
	const { passed, output } = report();
	const missing = NAMES.filter((name) => !passed.includes(name));
	assert.deepEqual(missing, [], `${FILE}: expected these tests to be reported as passed, missing ${missing.length}\n${output}`);
});

// SEC-0024-P3: the token test of traffic.test.mjs sees only `console.*`, so
// the script must have no other way to print.
test("R5.2: .github/scripts/traffic.mjs writes through neither process.stdout nor process.stderr", () => {
	const source = readFileSync(new URL("../.github/scripts/traffic.mjs", import.meta.url), "utf8");
	const found = source.split("\n").filter((line) => /process\s*\.\s*std(out|err)/.test(line));
	assert.deepEqual(found, [], `expected no process.stdout or process.stderr, got:\n${found.join("\n")}`);
});
