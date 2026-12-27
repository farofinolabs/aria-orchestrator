#!/usr/bin/env node
// `PreToolUse` hook for `Bash` and `Monitor`: the push and release gate
// (lib/push-gate.mjs). A refused command exits 2 with the reason on stderr,
// which Claude Code shows to Claude. An internal error refuses too; a command
// that is not a push or a release never reaches the repository's checks.

import { readFileSync } from "node:fs";
import { gate } from "../lib/push-gate.mjs";

// No hook fetches a missing object by itself (spec 0002, R5.3).
process.env.GIT_NO_LAZY_FETCH = "1";

let code = 0;
try {
	const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
	// A Monitor command is decided as a Bash command is (spec 0002, R2.12).
	const shell = payload.tool_name === "Bash" || payload.tool_name === "Monitor";
	if (payload.hook_event_name === "PreToolUse" && shell) {
		const result = gate({
			command: payload.tool_input?.command,
			cwd: payload.cwd || process.cwd(),
			projectDir: process.env.CLAUDE_PROJECT_DIR,
			agentId: payload.agent_id,
		});
		if (!result.allow) {
			process.stderr.write(`[aria push-gate] ${result.message}\n`);
			code = 2;
		}
	}
} catch (error) {
	process.stderr.write(`[aria push-gate] internal error: ${error.message}\n`);
	code = 2;
}
process.exit(code);
