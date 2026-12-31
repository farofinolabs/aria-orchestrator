// Differential sample for `aria status --json` (spec 0027, R3.9): one run of
// two tasks, the first running. Prints one `<case><TAB><result>` line per case:
// `keys`, one `field:<key>` per top-level key, and `bytes` (the whole output).
//
// Only what changes between two runs is normalized, each to a placeholder:
// - the run id            -> <run-id>
// - the plan digest       -> <plan-digest>
// - its approval prefix   -> <prefix>
// - `last_progress_at`    -> <instant>
// - `minutes`             -> "<minutes>"
// - the temporary path    -> <tmp>

import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { main } from "../../bin/aria.mjs";
import { appendApproval, resolveCommonDir } from "../../lib/approval-registry.mjs";
import { SPEC, createWorkspace, writeFile } from "./workspace.mjs";

const task = (id, deps) =>
	`- [ ] **${id}** Task ${id} (\`backend\`) → R1.1\n\n  \`\`\`yaml task-meta\n  id: ${id}\n  depends_on: [${deps}]\n` +
	"  allowed_paths:\n    - src/lib/**\n  verification:\n    - node tools/check.mjs\n  ```\n";

const TASKS = `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n${task("T1", "")}\n${task("T2", "T1")}`;

const HOOK_SOURCE = "// question hook used by the sample\n";

function aria(argv, options) {
	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const code = main(argv, out, { terminal: { env: {}, isTTY: false, platform: "darwin" }, ...options });
	if (code !== 0) throw new Error(`aria ${argv.join(" ")}: exit ${code}: ${[...stdout, ...stderr].join("\n")}`);
	return stdout.join("\n");
}

const root = createWorkspace({ tasks: TASKS });
const plugin = realpathSync(mkdtempSync(join(tmpdir(), "aria-plugin-")));
try {
	writeFile(plugin, "hooks/question-hook.mjs", HOOK_SOURCE);
	const options = { cwd: root, pluginRoot: plugin };
	const call = (...argv) => JSON.parse(aria([...argv, "--json"], options));

	const runId = call("run", "create", SPEC).run.run_id;
	const plan = call("run", "plan", runId);
	await sleep(5); // the click comes strictly after the presentation
	appendApproval(resolveCommonDir(root), {
		approves: plan.approval_prefix,
		runId,
		hookDigest: createHash("sha256").update(HOOK_SOURCE).digest("hex"),
	});
	call("run", "record-approval", runId);
	call("run", "start", runId, "T1");

	const raw = aria(["status", runId, "--json"], options);
	const digest = JSON.parse(raw).plan_digest;
	const normalized = raw
		.replaceAll(runId, "<run-id>")
		.replaceAll(digest, "<plan-digest>")
		.replaceAll(digest.slice(0, 12), "<prefix>")
		.replaceAll(root, "<tmp>")
		.replaceAll(plugin, "<tmp>")
		.replace(/"last_progress_at":"[^"]*"/g, '"last_progress_at":"<instant>"')
		.replace(/"minutes":\d+/g, '"minutes":"<minutes>"');

	const parsed = JSON.parse(normalized);
	const cases = [
		["keys", JSON.stringify(Object.keys(parsed))],
		...Object.entries(parsed).map(([key, value]) => [`field:${key}`, JSON.stringify(value)]),
		["bytes", JSON.stringify(normalized)],
	];
	for (const [name, result] of cases) process.stdout.write(`${name}\t${result}\n`);
} finally {
	rmSync(root, { recursive: true, force: true });
	rmSync(plugin, { recursive: true, force: true });
}
