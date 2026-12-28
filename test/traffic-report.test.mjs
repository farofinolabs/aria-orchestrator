// Spec 0024, R5: `node --test test/traffic.test.mjs` reports every test of
// spec 0023 that the file declares. The file runs as a child with the default
// process isolation.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

// Runs the traffic test found under `cwd`.
function runTraffic(cwd) {
	// With NODE_TEST_CONTEXT a nested `node --test` does not report as a run of
	// its own.
	const env = { ...process.env };
	delete env.NODE_TEST_CONTEXT;
	const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", FILE], { cwd, encoding: "utf8", env });
	const count = /^# tests (\d+)$/m.exec(run.stdout)?.[1];
	const names = (result) =>
		[...run.stdout.matchAll(new RegExp(`^${result} \\d+ - (.*)$`, "gm"))].map((match) => match[1].replace(/\\([\\#])/g, "$1"));
	return {
		status: run.status,
		count: Number(count),
		passed: names("ok"),
		failed: names("not ok"),
		output: `${run.stdout}${run.stderr}`,
	};
}

let cached;
function report() {
	cached ??= runTraffic(ROOT);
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

// --- SEC-0024-F1: a token printed through another route ----------------------------

// What a capture of `console.*` cannot see, and every `console` method the
// script has no reason to call.
const OTHER_OUTPUT = /\bstd(out|err)\b|\bwriteSync\b|\bconsole\b(?!\s*\.\s*(log|error|warn)\b)/;
const otherOutput = (source) => source.split("\n").filter((line) => OTHER_OUTPUT.test(line));

test("R5.2: .github/scripts/traffic.mjs prints only through console.log, console.error and console.warn", () => {
	for (const sample of [
		"process.stdout.write(token);",
		'process["stderr"].write(token);',
		"const { stdout } = process;",
		"writeSync(1, token);",
		"fs.writeSync(2, token);",
		"console.info(token);",
		"console.debug(token);",
		"console.table([token]);",
		'console["log"](token);',
		"const printer = console;",
		"console.logger(token);",
	]) {
		assert.notDeepEqual(otherOutput(sample), [], `expected the source check to refuse: ${sample}`);
	}
	for (const sample of ['console.log("a");', "console.error(text);", "console.warn(text);", "await writeFile(temp, text);"]) {
		assert.deepEqual(otherOutput(sample), [], `expected the source check to accept: ${sample}`);
	}
	const found = otherOutput(readFileSync(new URL("../.github/scripts/traffic.mjs", import.meta.url), "utf8"));
	assert.deepEqual(found, [], `expected no other way to print, got:\n${found.join("\n")}`);
});

const SCRIPT = ".github/scripts/traffic.mjs";
const TOKEN_LINE = "const token = env.TRAFFIC_TOKEN;";
const TOKEN_TEST = "R2.5 no output or error message contains the token";
// The token traffic.test.mjs runs the script with.
const TOKEN = "ghs_SECRETTOKENVALUE1234567890";

// The traffic test and its script, copied outside the repository with the same
// relative layout; `leak` is a line added where the script reads the token.
function copiedRun(t, leak) {
	const dir = mkdtempSync(join(tmpdir(), "aria-leak-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const path of [FILE, SCRIPT]) cpSync(join(ROOT, path), join(dir, path));	if (leak) {
		const source = readFileSync(join(dir, SCRIPT), "utf8");
		assert.ok(source.includes(TOKEN_LINE), `${SCRIPT}: expected the line "${TOKEN_LINE}" to add the leak after`);
		writeFileSync(join(dir, SCRIPT), source.replace(TOKEN_LINE, () => `${TOKEN_LINE}\n\t${leak}`));
	}
	return runTraffic(dir);
}

test("R5.2: an unchanged copy of the traffic test and its script passes", (t) => {
	const { status, passed, output } = copiedRun(t);
	assert.equal(status, 0, `expected the copy to pass, got exit ${status}\n${output}`);
	assert.deepEqual(NAMES.filter((name) => !passed.includes(name)), [], `expected every test to pass in the copy\n${output}`);
});

for (const method of ["info", "debug"]) {
	test(`R5.2: the traffic test fails when the script prints the token through console.${method}`, (t) => {
		const { status, failed, output } = copiedRun(t, `console.${method}(\`leak \${token}\`);`);
		assert.ok(output.includes(`leak ${TOKEN}`), `expected the added line to run with the token\n${output}`);
		assert.deepEqual(failed, [TOKEN_TEST], `expected only "${TOKEN_TEST}" to fail, failed: ${JSON.stringify(failed)}\n${output}`);
		assert.notEqual(status, 0, `expected a non-zero exit, got ${status}`);
	});
}
