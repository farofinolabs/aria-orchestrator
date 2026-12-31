import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { deliveredInClone, deliveredInTree, deliveredTotals, isDelivered } from "../src/delivered.mjs";

const OLD = "20261101T000000Z-aaaaaa";
const NEW = "20261220T000000Z-bbbbbb";
const requirements = (status) => `# Requirements\n\n- **Status:** ${status}\n- **Spec ID:** 0001\n`;

function workspace(t) {
	const root = mkdtempSync(join(tmpdir(), "delivered-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}
function put(root, files) {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
}
function git(cwd, date, ...args) {
	const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CONFIG_GLOBAL: "/dev/null" };
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, env, stdio: "pipe" });
}

test("R1.1: a spec counts when it is Implemented and any of its documents cites a run", () => {
	assert.ok(isDelivered({ "requirements.md": requirements("Implemented"), "tasks.md": `run ${NEW}` }));
	assert.ok(!isDelivered({ "requirements.md": requirements("Implemented") }));
	assert.ok(!isDelivered({ "requirements.md": requirements(`Draft (run ${NEW})`) }));
	assert.ok(!isDelivered({ "requirements.md": requirements(`Superseded (run ${NEW})`) }));
	assert.ok(!isDelivered({ "tasks.md": `run ${NEW}` }));
});

test("R1.2: a run created before the repository adopted ARIA does not count", () => {
	const docs = { "requirements.md": requirements(`Implemented (run ${OLD})`) };
	assert.ok(!isDelivered(docs, "20261215T000000Z"));
	assert.ok(isDelivered({ ...docs, "tasks.md": NEW }, "20261215T000000Z"));
});

test("R1.3: the working tree is counted from the configured specs directory", (t) => {
	const root = workspace(t);
	put(root, {
		"aria.config.json": '{ "specs": { "dir": "specs" } }',
		"specs/0001-a/requirements.md": requirements(`Implemented (run ${NEW})`),
		"specs/0002-b/requirements.md": requirements("Implemented"),
		"specs/notes/requirements.md": requirements(`Implemented (run ${NEW})`),
	});
	assert.deepEqual(deliveredInTree(root), ["0001-a"]);
});

test("R2.1, R2.2: a clone is counted on its default branch, from the day it got aria.config.json", (t) => {
	const root = workspace(t);
	const origin = join(root, "pets");
	mkdirSync(origin);
	git(origin, "2026-11-01T00:00:00Z", "init", "-q", "-b", "trunk");
	put(origin, { "specs/0001-old/requirements.md": requirements(`Implemented (run ${OLD})`) });
	git(origin, "2026-11-01T00:00:00Z", "add", ".");
	git(origin, "2026-11-01T00:00:00Z", "commit", "-qm", "old");
	const clone = join(root, "clone");
	git(root, "2026-11-01T00:00:00Z", "clone", "-q", origin, clone);
	assert.match(deliveredInClone(clone).reason, /no aria\.config\.json/);

	put(origin, {
		"aria.config.json": '{ "specs": { "dir": "specs" } }',
		"specs/0002-new/requirements.md": requirements("Implemented"),
		"specs/0002-new/tasks.md": `run ${NEW}`,
	});
	git(origin, "2026-12-15T00:00:00Z", "add", ".");
	git(origin, "2026-12-15T00:00:00Z", "commit", "-qm", "adopt");
	git(clone, "2026-12-15T00:00:00Z", "fetch", "-q");
	put(clone, { "specs/0003-local/requirements.md": requirements(`Implemented (run ${NEW})`) });
	assert.deepEqual(deliveredInClone(clone), { name: "pets", since: "20261215T000000Z", specs: ["0002-new"] });
});

test("R2.3: a directory that is not a clone is reported, not counted", (t) => {
	assert.match(deliveredInClone(workspace(t)).reason, /not a git clone/);
});

test("R2.4: delivered.json holds only a date, names and totals", () => {
	const data = JSON.parse(readFileSync(new URL("../content/delivered.json", import.meta.url), "utf8"));
	assert.deepEqual(Object.keys(data).sort(), ["asOf", "repos"]);
	assert.match(data.asOf, /^\d{4}-\d{2}-\d{2}$/);
	for (const repo of data.repos) {
		assert.deepEqual(Object.keys(repo).sort(), ["delivered", "name"]);
		assert.ok(Number.isInteger(repo.delivered) && repo.delivered >= 0);
		assert.notEqual(repo.name, "aria-orchestrator", "the build counts this one");
	}
});

test("R3.1: the total adds this repository to the others", () => {
	const data = { asOf: "2026-12-28", repos: [{ name: "a", delivered: 2 }, { name: "b", delivered: 3 }] };
	assert.deepEqual(deliveredTotals(10, data), { total: 15, elsewhere: 5, asOf: "2026-12-28" });
});
