// Spec 0032, R1.13: a plugin hook for every tool makes no project hook a
// duplicate. The plugin root is a copy of this plugin's hooks.json with such
// entries added, so the rule is judged whatever the entry's own order.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../bin/aria.mjs";
import { git, writeFile } from "./helpers/workspace.mjs";

const HOOKS = JSON.parse(readFileSync(join(import.meta.dirname, "..", "hooks", "hooks.json"), "utf8"));

// `[command, matcher]`; an `undefined` matcher is a group without one.
const EVERY_TOOL = [
	["echo project-star", "*"],
	["echo project-empty", ""],
	["echo project-none", undefined],
];

const group = (command, matcher) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command }] });

function scratch(t, name) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), name)));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

// The commands of the hooks `aria cleanup` lists.
function listed(t, pluginMatcher) {
	const plugin = scratch(t, "aria-qa-plugin-");
	const hooks = structuredClone(HOOKS);
	hooks.hooks.PreToolUse.push(group("node every-tool.mjs", pluginMatcher));
	writeFile(plugin, "hooks/hooks.json", JSON.stringify(hooks));
	const root = scratch(t, "aria-qa-cleanup-");
	git(root, ["init", "-q", "-b", "main"]);
	const settings = {
		hooks: {
			PreToolUse: [...EVERY_TOOL, ["echo duplicate-bash", "Bash"]].map(([command, matcher]) => group(command, matcher)),
			Stop: [group("echo duplicate-stop", undefined)],
		},
	};
	writeFile(root, ".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`);
	writeFile(root, "aria.config.json", `${JSON.stringify({ version: 1, agents: {} })}\n`);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "fixture"]);
	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const code = main(["cleanup", "--dry-run", "--json"], out, { cwd: root, pluginRoot: plugin, terminal: { env: {}, isTTY: false, platform: "darwin" } });
	assert.equal(code, 0, `aria cleanup exited ${code}: ${stderr.join("\n")}${stdout.join("\n")}`);
	return JSON.parse(stdout.join("\n"))
		.candidates.filter((candidate) => candidate.category === "hooks")
		.map((candidate) => candidate.command)
		.sort();
}

for (const [label, matcher] of [["*", "*"], ["an empty matcher", ""], ["no matcher", undefined]]) {
	test(`R1.13: a plugin PreToolUse hook with ${label} lists no project hook for every tool`, (t) => {
		assert.deepEqual(
			listed(t, matcher),
			// The other duplicates are still found, also a Stop hook with no matcher.
			["echo duplicate-bash", "echo duplicate-stop"],
		);
	});
}
