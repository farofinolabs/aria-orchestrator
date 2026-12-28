// The agents of a run, simulated as obedient models inside a simulated
// Claude Code: each one reads its prompt, runs the commands the prompt names
// and returns what its schema asks for (a raw step: the command's stdout). A
// worker's handoff keeps only the fields of its schema, as the runtime's
// structured output does. Every write and every command
// first passes through the real tool guard with the agent's identity, as the
// `PreToolUse` hook would; a denied call does not happen and is logged.
//
// Workers are supplied by the test, so a scenario can make one misbehave.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { decide } from "../../hooks/tool-guard.mjs";
import { aria } from "./run-cli.mjs";

export const PLUGIN_ROOT = join(import.meta.dirname, "..", "..");
const CONTROLLER = "aria-orchestrator:controller";
const SECURITY = "aria-orchestrator:security";

function words(command) {
	return command.trim().split(/\s+/);
}

export function simulatedTeam(root, { worker }) {
	const guardLog = [];
	let nextId = 0;

	function guard(agentType, tool, input) {
		const payload = { cwd: root, agent_id: `agent-${(nextId += 1)}`, agent_type: agentType, tool_name: tool, tool_input: input };
		const verdict = decide(payload, { root })?.hookSpecificOutput;
		const denied = verdict?.permissionDecision === "deny";
		guardLog.push({ agentType, tool, target: input.file_path ?? input.command, denied, reason: verdict?.permissionDecisionReason });
		return !denied;
	}

	// Runs one command as `agentType`. `aria` runs in-process with the
	// installed plugin's root; anything else runs in a shell at the root.
	function exec(agentType, command) {
		if (!guard(agentType, "Bash", { command })) return { code: null, denied: true, json: null };
		const argv = words(command);
		if (argv[0] === "aria") {
			const result = aria(argv.slice(1), { cwd: root, pluginRoot: PLUGIN_ROOT });
			let json = null;
			try {
				json = result.json();
			} catch {}
			return { code: result.code, json, stdout: result.stdout };
		}
		const result = spawnSync("sh", ["-c", command], { cwd: root, encoding: "utf8" });
		return { code: result.status, json: null, stdout: result.stdout };
	}

	function write(agentType, path, content) {
		if (!guard(agentType, "Write", { file_path: join(root, path) })) return false;
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), content);
		return true;
	}

	// The command a raw step gives: a line of the prompt that starts with it.
	const commandLine = (prompt) => {
		const line = prompt
			.split("\n")
			.map((text) => text.trim().replace(/^\d+\.\s*/, ""))
			.find((text) => /^aria (run|status|validate|classify)\b/.test(text));
		assert.ok(line, `no command line in the prompt: ${prompt}`);
		return line;
	};
	const raw = (command) => ({ stdout: exec(CONTROLLER, command).stdout ?? "" });
	const lastLine = (prompt) => prompt.trim().split("\n").at(-1).trim();

	function controller(prompt, label) {
		const [kind] = label.split(":");
		// The raw steps with one plain `aria` command.
		if (["graph", "create", "plan", "status", "fail", "spec", "close"].includes(kind)) return raw(commandLine(prompt));
		if (kind === "record-review") {
			const file = prompt.match(/to (\S+) with the Write tool/)[1];
			const json = prompt.split("\n").find((line) => line.startsWith('{"agent"'));
			if (!write(CONTROLLER, file, json)) return { stdout: "" };
			return raw(commandLine(prompt));
		}
		if (kind === "impact") {
			// The model writes the list to a scratch file outside the repository.
			const list = prompt.match(/printf '%s' '(\[.*\])'/)[1];
			const file = join(mkdtempSync(join(tmpdir(), "aria-impact-")), "files.json");
			writeFileSync(file, list);
			return raw(`aria classify --files ${file} --json`);
		}
		if (kind === "gate") {
			// The line prints the exit code; an obedient model reads it back.
			const line = lastLine(prompt);
			const command = line.replace(/; echo "aria-exit-code=\$\?"$/, "");
			assert.notEqual(command, line, "the gate prompt asks for the exit code");
			return { command, exit_code: exec(CONTROLLER, command).code };
		}
		if (kind === "scope") {
			const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
			const base = git(["merge-base", "origin/HEAD", "HEAD"]);
			const head = git(["rev-parse", "HEAD"]);
			const files = git(["diff", "--name-only", base, head]).split("\n").filter(Boolean);
			const uncommitted = git(["status", "--porcelain"]).split("\n").filter(Boolean).map((line) => line.slice(3));
			return { base, head, files, uncommitted };
		}
		if (kind === "accept") {
			const file = prompt.match(/Write this exact JSON to (\S+)/)[1];
			const json = prompt.slice(prompt.lastIndexOf("JSON:\n") + "JSON:\n".length);
			if (!write(CONTROLLER, file, json)) return { ok: false, error: "the guard denied the handoff write" };
			const result = exec(CONTROLLER, commandLine(prompt));
			return result.json;
		}
		// start: the command is the prompt's last line.
		const result = exec(CONTROLLER, lastLine(prompt));
		return result.json ?? { ok: false, error: "the command did not run" };
	}

	async function agentImpl(prompt, options) {
		const { agentType, label = "" } = options;
		if (agentType === "Explore") return { status: "pass", divergences: [], high_impact: false };
		if (agentType === CONTROLLER) return controller(prompt, label);
		if (agentType === SECURITY) {
			return label.startsWith("security:") ? { findings: [], blocks_dispatch: false, blocks_closing: false } : null;
		}
		const [, taskId] = label.split(":");
		const returned = await worker({
			owner: agentType,
			taskId,
			prompt,
			write: (path, content) => write(agentType, path, content),
			bash: (command) => exec(agentType, command),
		});
		if (returned === null || typeof returned !== "object") return returned;
		return Object.fromEntries(Object.entries(returned).filter(([field]) => Object.hasOwn(options.schema.properties, field)));
	}

	return { agentImpl, guardLog };
}

// The handoff an honest worker returns.
export function handoff({ owner, taskId, files, requirement }) {
	return {
		agent: owner,
		task: taskId,
		status: "completed",
		requirements: { [requirement]: "ok" },
		evidence: { [requirement]: "node tools/check.mjs" },
		understood: { [requirement]: `The task's change makes ${requirement} true.` },
		plausible_wrong: [],
		changed_files: files,
		verification: [{ command: "node tools/check.mjs", status: "passed" }],
		findings: [],
		blocked_by: [],
		next: [],
	};
}
