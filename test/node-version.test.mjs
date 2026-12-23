import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// The project runs on Node 24 everywhere: locally (.nvmrc), in package.json
// (engines), in CI (setup-node reads .nvmrc) and inside the GitHub Actions
// themselves (each action's own runtime).

const path = (relative) => new URL(`../${relative}`, import.meta.url);
const read = (relative) => readFileSync(path(relative), "utf8");

const NODE_MAJOR = 24;

// First major of each action whose action.yml declares `using: node24`
// (or, for composite actions, only calls node24 actions). An action missing
// from this table fails the test until its runtime is checked and added.
const NODE24_ACTIONS = {
	"actions/checkout": 5,
	"actions/setup-node": 5,
	"actions/create-github-app-token": 3,
};

const workflows = readdirSync(path(".github/workflows"))
	.filter((name) => /\.ya?ml$/.test(name))
	.map((name) => ({ name, text: read(`.github/workflows/${name}`) }));

test(".nvmrc and engines pin Node 24", () => {
	assert.equal(read(".nvmrc").trim(), String(NODE_MAJOR));
	const pkg = JSON.parse(read("package.json"));
	assert.equal(pkg.engines.node, `>=${NODE_MAJOR}`);
});

test("the tests run on Node 24", () => {
	const major = Number(process.versions.node.split(".")[0]);
	assert.equal(major, NODE_MAJOR, `running on Node ${process.versions.node}; use the version in .nvmrc`);
});

test("workflows take the Node version from .nvmrc", () => {
	for (const { name, text } of workflows) {
		assert.doesNotMatch(text, /node-version\s*:/, `${name} hard-codes node-version; use node-version-file: .nvmrc`);
		if (text.includes("actions/setup-node@")) {
			assert.match(text, /node-version-file:\s*\.nvmrc/, `${name} must read .nvmrc`);
		}
	}
});

// The major of an action ref: `@vN`, or `@<40 hex> # vN` (R2.7); a SHA with
// no `# vN` comment has no readable major and gives NaN.
const refMajor = (ref, rest) => {
	if (/^[0-9a-f]{40}$/.test(ref)) {
		return Number(/^\s*#\s*v(\d+)/.exec(rest)?.[1]);
	}
	return Number(/^v(\d+)/.exec(ref)?.[1]);
};

test("refMajor reads @vN, and a SHA's trailing # vN comment (R2.7)", () => {
	const sha = "a".repeat(40);
	assert.equal(refMajor("v5", ""), 5);
	assert.equal(refMajor(sha, " # v5"), 5);
	assert.equal(refMajor(sha, " # v12.1"), 12);
});

test("refMajor gives no major for a SHA without a # vN comment (R2.7)", () => {
	const sha = "a".repeat(40);
	assert.ok(Number.isNaN(refMajor(sha, "")));
	assert.ok(Number.isNaN(refMajor(sha, " # latest")));
});

test("every action in the workflows runs on Node 24", () => {
	for (const { name, text } of workflows) {
		for (const [, action, ref, rest] of text.matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@(\S+)([^\n]*)/g)) {
			const minimum = NODE24_ACTIONS[action];
			assert.ok(minimum, `${name}: ${action} is not in NODE24_ACTIONS; check its runtime and add it`);
			const major = refMajor(ref, rest);
			assert.ok(major >= minimum, `${name}: ${action}@${ref}${rest} predates Node 24 or has no readable major (a SHA needs a trailing "# vN"); use v${minimum} or later`);
		}
	}
});
