// Spec 0002, R2.12 (SEC-0002-P39), task T6: `aria cleanup` still finds a
// project hook that duplicates a plugin hook although the plugin's matchers now
// hold `Monitor`. A project matcher equal to a plugin matcher with or without
// its `Monitor` alternative is a duplicate; any other difference is not.
//
// The CLI runs in this process on a temporary repository; the plugin root is
// this repository, so the matchers are those of its hooks/hooks.json.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { main } from "../bin/aria.mjs";
import { git, writeFile } from "./helpers/workspace.mjs";

const PLUGIN_ROOT = join(import.meta.dirname, "..");
const GUARD = "Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__.*";

// `[command, matcher]`; an `undefined` matcher is a group without one.
const DUPLICATES = [
	["echo bash", "Bash"],
	["echo bash-monitor", "Bash|Monitor"],
	["echo guard", GUARD],
	["echo guard-monitor", `${GUARD}|Monitor`],
	["echo ask", "AskUserQuestion"],
];
const OTHERS = [
	["echo ask-monitor", "AskUserQuestion|Monitor"],
	["echo monitor", "Monitor"],
	["echo no-matcher", undefined],
	["echo empty", ""],
	["echo bash-write", "Bash|Write"],
];

let root;
let listed;
before(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "aria-cleanup-monitor-")));
	git(root, ["init", "-q", "-b", "main"]);
	const settings = {
		hooks: {
			PreToolUse: [...DUPLICATES, ...OTHERS].map(([command, matcher]) => ({
				...(matcher === undefined ? {} : { matcher }),
				hooks: [{ type: "command", command }],
			})),
		},
	};
	writeFile(root, ".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`);
	writeFile(root, "aria.config.json", `${JSON.stringify({ version: 1, agents: {} })}\n`);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "fixture"]);

	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const terminal = { env: {}, isTTY: false, platform: "darwin" };
	const code = main(["cleanup", "--dry-run", "--json"], out, { cwd: root, pluginRoot: PLUGIN_ROOT, terminal });
	assert.equal(code, 0, `aria cleanup exited ${code}: ${stderr.join("\n")}${stdout.join("\n")}`);
	listed = JSON.parse(stdout.join("\n"))
		.candidates.filter((candidate) => candidate.category === "hooks")
		.map((candidate) => candidate.command);
});
after(() => {
	if (root) rmSync(root, { recursive: true, force: true });
});

test("R2.12 the plugin's matchers for the guard and the gate hold Monitor", () => {
	const { PreToolUse } = JSON.parse(readFileSync(join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf8")).hooks;
	const matchers = PreToolUse.map((group) => group.matcher);
	for (const expected of [`${GUARD}|Monitor`, "Bash|Monitor", "AskUserQuestion"]) {
		assert.ok(matchers.includes(expected), `expected the matcher ${expected}, observed ${JSON.stringify(matchers)}`);
	}
});

test("R2.12 cleanup lists a project hook on a plugin matcher with or without Monitor", () => {
	const missing = DUPLICATES.map(([command]) => command).filter((command) => !listed.includes(command));
	assert.deepEqual(missing, [], `expected these hooks to be listed as duplicates, observed ${JSON.stringify(listed)}`);
});

test("R2.12 cleanup does not list a hook whose matcher differs in another way", () => {
	const wrong = OTHERS.map(([command]) => command).filter((command) => listed.includes(command));
	assert.deepEqual(wrong, [], `expected none of these to be listed, observed ${JSON.stringify(listed)}`);
});
