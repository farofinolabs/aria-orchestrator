// Spec 0023: the shape of `.github/workflows/traffic.yml` (design.md §1).
// The file is read as text; no YAML parser. Line-anchored regexes over the
// layout the design fixes (SEC-0023-P1 to P5, P7, P10).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const TEXT = readFileSync(new URL("../.github/workflows/traffic.yml", import.meta.url), "utf8");
const LINES = TEXT.split("\n");
const count = (re) => (TEXT.match(re) ?? []).length;
const code = (l) => l.replace(/#.*$/, "");

// Splits the file into steps: each starts at a line "      - ".
function steps() {
	const out = [];
	let cur = null;
	for (const l of LINES) {
		if (/^\s{6}-\s/.test(l)) {
			cur = [l];
			out.push(cur);
		} else if (cur && (/^\s{8,}\S/.test(l) || l.trim() === "")) cur.push(l);
		else cur = null;
	}
	return out.map((s) => s.join("\n"));
}

// Lines of every `run:` block (inline and block scalar).
function runLines() {
	const out = [];
	for (let i = 0; i < LINES.length; i++) {
		const m = LINES[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
		if (!m) continue;
		if (m[2] && !/^[|>][+-]?$/.test(m[2])) out.push(m[2]);
		else {
			const indent = m[1].length;
			for (let j = i + 1; j < LINES.length; j++) {
				const t = LINES[j];
				if (t.trim() !== "" && t.match(/^\s*/)[0].length <= indent) break;
				out.push(t);
			}
		}
	}
	return out;
}

test("R3.3 on: holds exactly schedule and workflow_dispatch", () => {
	const m = TEXT.match(/^on:\s*\n((?:[ ]+.*\n|\n)*)/m);
	assert.ok(m, "on: block");
	const top = [...m[1].matchAll(/^ {2}([A-Za-z_]+):/gm)].map((x) => x[1]).sort();
	assert.deepEqual(top, ["schedule", "workflow_dispatch"]);
	for (const bad of ["push", "pull_request", "pull_request_target", "workflow_run"]) {
		assert.ok(!new RegExp(`^\\s*${bad}\\s*:`, "m").test(TEXT), bad);
	}
});

test("R3.4 the job runs only in the owner's repo on main", () => {
	const m = TEXT.match(/^\s+if:\s*(.+)$/m);
	assert.ok(m, "job if:");
	assert.match(m[1], /github\.repository\s*==\s*'farofinolabs\/aria-orchestrator'/);
	assert.match(m[1], /github\.ref\s*==\s*'refs\/heads\/main'/);
});

test("R3.5 concurrency group traffic never cancels", () => {
	assert.match(TEXT, /^concurrency:\s*\n\s+group:\s*traffic\s*$/m);
	assert.match(TEXT, /^\s+cancel-in-progress:\s*false\s*$/m);
	assert.ok(!/cancel-in-progress:\s*true/.test(TEXT));
});

test("R3.6 one permissions block holding only contents: write, no write-all", () => {
	assert.equal(count(/^\s*permissions:/gm), 1);
	assert.ok(!/write-all/.test(TEXT));
	const i = LINES.findIndex((l) => /^\s*permissions:/.test(l));
	const indent = LINES[i].match(/^\s*/)[0].length;
	const body = [];
	for (let j = i + 1; j < LINES.length; j++) {
		if (LINES[j].trim() === "") continue;
		if (LINES[j].match(/^\s*/)[0].length <= indent) break;
		body.push(code(LINES[j]).trim());
	}
	assert.deepEqual(body.filter(Boolean), ["contents: write"]);
});

test("SEC-0023-P3 the job declares environment traffic and the App secrets sit in the token step only", () => {
	assert.match(TEXT, /^\s+environment:\s*traffic\s*$/m);
	for (const name of ["TRAFFIC_APP_ID", "TRAFFIC_APP_PRIVATE_KEY"]) {
		assert.ok(count(new RegExp(name, "g")) >= 1, name);
		const holders = steps().filter((s) => s.includes(name));
		assert.equal(holders.length, 1, name);
		assert.match(holders[0], /actions\/create-github-app-token@/, name);
		assert.equal(count(new RegExp(name, "g")), (holders[0].match(new RegExp(name, "g")) ?? []).length, name);
	}
});

test("SEC-0023-P1 every uses: is pinned to a 40-hex SHA with a # v<version> comment", () => {
	const uses = LINES.filter((l) => /^\s*(?:-\s+)?uses:/.test(l));
	assert.ok(uses.length >= 3, "token, two checkouts and node expected");
	for (const l of uses) {
		assert.match(l, /uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+# v\d[\w.]*\s*$/, l);
	}
	const checkouts = count(/actions\/checkout@/g);
	assert.ok(checkouts >= 2);
	assert.ok(count(/persist-credentials:\s*false/g) >= checkouts);
});

test("SEC-0023-P2 the token step narrows to this repo and Administration read", () => {
	const tok = steps().filter((s) => /actions\/create-github-app-token@/.test(s));
	assert.equal(tok.length, 1);
	assert.match(tok[0], /^\s+repositories:\s*aria-orchestrator\s*$/m);
	const perms = [...tok[0].matchAll(/^\s+(permission-[\w-]+):\s*(\S+)/gm)].map((m) => `${m[1]}: ${m[2]}`);
	assert.deepEqual(perms, ["permission-administration: read"]);
});

test("SEC-0023-P5 TRAFFIC_TOKEN is only in the script step env, from a step output, never GITHUB_ENV", () => {
	assert.ok(!/GITHUB_ENV/.test(TEXT));
	const holders = steps().filter((s) => s.includes("TRAFFIC_TOKEN"));
	assert.equal(holders.length, 1);
	assert.match(holders[0], /^\s+TRAFFIC_TOKEN:\s*\$\{\{\s*steps\.[\w-]+\.outputs\.token\s*\}\}\s*$/m);
	assert.match(holders[0], /traffic\.mjs/);
	assert.equal(count(/TRAFFIC_TOKEN/g), (holders[0].match(/TRAFFIC_TOKEN/g) ?? []).length);
});

test("SEC-0023-P10 GITHUB_TOKEN reaches only the push step as GH_TOKEN, via gh auth setup-git", () => {
	assert.equal(count(/github\.token|secrets\.GITHUB_TOKEN/g), 1);
	assert.match(TEXT, /^\s+GH_TOKEN:\s*\$\{\{\s*(?:github\.token|secrets\.GITHUB_TOKEN)\s*\}\}\s*$/m);
	const holder = steps().filter((s) => /github\.token|secrets\.GITHUB_TOKEN/.test(s));
	assert.equal(holder.length, 1);
	assert.ok(holder[0].indexOf("gh auth setup-git") !== -1);
	assert.ok(holder[0].indexOf("gh auth setup-git") < holder[0].indexOf("git push"));
	assert.ok(!/^env:/m.test(TEXT), "no workflow-level env");
	assert.equal(LINES.findIndex((l) => /^ {4}env:/.test(l)), -1, "no job-level env");
	for (const bad of ["set-url", "x-access-token", "extraheader", "credential.helper"]) {
		assert.ok(!TEXT.includes(bad), bad);
	}
});

test("no line inside a run: block contains ${{", () => {
	const lines = runLines();
	assert.ok(lines.length > 0, "run blocks found");
	for (const l of lines) assert.ok(!l.includes("${{"), l);
});

test("R3.2 R1.7 R3.6 the no-change test, the orphan branch location and the push", () => {
	assert.ok(TEXT.includes("git add traffic.json && git diff --cached --quiet"));
	const block = steps().find((s) => /--orphan/.test(s));
	assert.ok(block, "step creating the orphan branch");
	assert.match(block, /traffic-data/);
	assert.ok(/git push origin HEAD:refs\/heads\/traffic(?!\S)/.test(TEXT));
	assert.equal(count(/git push/g), 1);
	for (const l of runLines().filter((x) => /git push/.test(x))) {
		assert.ok(!/--force|--force-with-lease|\s-f(\s|$)/.test(l), l);
	}
});
