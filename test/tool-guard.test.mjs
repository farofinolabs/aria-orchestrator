// The tool guard (`PreToolUse`, `Stop`, `SubagentStop`). Ported from the
// self-test of bernardo-pet `scripts/agent-tool-guard.mjs`, with neutral
// paths. It is an operational control, not a sandbox: `aria run accept`
// still compares the real change.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveCommonDir } from "../lib/approval-registry.mjs";
import { ARIA_VALUE_OPTIONS, actorOf, decide, decideStop } from "../hooks/tool-guard.mjs";
import { planContract, planDigest } from "../lib/run-state.mjs";
import { approvedRun, run } from "./helpers/run-cli.mjs";
import { CONFIG, SPEC, workspace, writeFile } from "./helpers/workspace.mjs";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createWorkspace, git } from "./helpers/workspace.mjs";

const HOOK = fileURLToPath(new URL("../hooks/tool-guard.mjs", import.meta.url));
const RUN = "20261127T120000Z-abcdef";

const backend = { agent_id: "a1", agent_type: "backend" };
const security = { agent_id: "a2", agent_type: "security" };
const pr = { agent_id: "a3", agent_type: "pr" };

const write = (file_path, actor = {}) => ({ ...actor, tool_name: "Write", tool_input: { file_path } });
const bash = (command, actor = {}) => ({ ...actor, tool_name: "Bash", tool_input: { command } });

function startTask(root, { task = "T1", taskState = "running" } = {}) {
	const manifest = { state: "running", spec: SPEC };
	// Spec 0018: a running task's territory is read from the approved plan, so
	// the fake run records the plan of the tasks.md on disk as approved.
	try {
		const plan = planContract(root, SPEC);
		writeFile(root, `.aria/runs/${RUN}/approved-plan.json`, JSON.stringify(plan));
		manifest.approval = { digest: planDigest(plan) };
	} catch {
		// No readable plan: the run has no approval, and the task no territory.
	}
	writeFile(root, `.aria/runs/${RUN}/manifest.json`, JSON.stringify(manifest));
	writeFile(root, `.aria/runs/${RUN}/tasks/${task}.json`, JSON.stringify({ task_id: task, state: taskState }));
}

// Each case: [name, payload, expected denial (true) or allowance (false)].
function check(root, cases) {
	for (const [name, payload, expectDeny] of cases) {
		const result = decide({ cwd: root, ...payload }, { root });
		const denied = result?.hookSpecificOutput?.permissionDecision === "deny";
		assert.equal(denied, expectDeny, `${name}: ${result?.hookSpecificOutput?.permissionDecisionReason ?? "allowed"}`);
	}
}

test("without a run: writes are free, the approval channel and .git are not", (t) => {
	const root = workspace(t);
	const registry = join(resolveCommonDir(root), "aria", "approval-events.jsonl");
	check(root, [
		["ordinary write", write("README.md"), false],
		["docs write", write("docs/x.md"), false],
		["registry by absolute path", write(registry), true],
		["registry edited by a subagent", { ...backend, tool_name: "Edit", tool_input: { file_path: registry } }, true],
		["registry by ..", write("src/../.git/aria/consumed/x.json"), true],
		[".git/config", write(".git/config"), true],
		["cp into .git", bash("cp x .git/HEAD"), true],
		["prompt hook by Bash", bash("echo {} | node hooks/prompt-hook.mjs"), true],
		["question hook by Bash", bash('node "$CLAUDE_PLUGIN_ROOT/hooks/question-hook.mjs" < p.json'), true],
		["registry library by Bash", bash("node -e 'import(\"./lib/approval-registry.mjs\")'"), true],
	]);
});

test("without a task: subagents never touch run state or lead-only run commands", (t) => {
	const root = workspace(t);
	check(root, [
		["subagent writes a manifest", write(".aria/runs/x/manifest.json", backend), true],
		["subagent writes a handoff", write(".aria/handoffs/T1-backend.json", backend), false],
		["subagent creates the handoffs directory", bash("mkdir -p .aria/handoffs", backend), false],
		["subagent redirects into run state", bash("echo x > .aria/runs/x/tasks/T1.json", backend), true],
		["subagent records an approval", bash(`aria run record-approval ${RUN}`, backend), true],
		["subagent records an approval through node", bash(`node /plugin/bin/aria.mjs run record-approval ${RUN}`, backend), true],
		["subagent cancels the run", bash(`aria run cancel ${RUN} --reason y`, backend), true],
		["subagent resumes the run", bash(`aria run resume ${RUN}`, backend), true],
		["subagent recovers a lock", bash("aria run recover-lock resource:x", backend), true],
		["subagent selects the run the loop follows", bash(`aria run select ${RUN}`, backend), true],
		["lead selects the run the loop follows", bash(`aria run select ${RUN} --pr 3`), false],
		["lead records an approval", bash(`aria run record-approval ${RUN}`), false],
		["lead cancels the run", bash(`aria run cancel ${RUN} --reason y`), false],
		["subagent runs node -e", bash("node -e 1", backend), true],
	]);
});

test("a writer during its task: only its territory, never the sensitive set", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["in territory", write("src/lib/a.mjs", backend), false],
		["outside territory", { ...backend, tool_name: "Edit", tool_input: { file_path: "src/app/page.mjs" } }, true],
		["escape by ..", write("src/lib/../../x", backend), true],
		["outside the repository", write("/tmp/aria-guard-x", backend), true],
		["settings.local.json", write(".claude/settings.local.json", backend), true],
		["settings.json outside the task", write(".claude/settings.json", backend), true],
		["run state", write(`.aria/runs/${RUN}/manifest.json`, backend), true],
		[".env", write("src/lib/.env", backend), true],
		["a .pem key", write("src/lib/key.pem", backend), true],
		["node_modules", write("node_modules/x/index.js", backend), true],
		["MCP tools", { ...backend, tool_name: "mcp__db__run_sql", tool_input: {} }, true],
		["NotebookEdit", { ...backend, tool_name: "NotebookEdit", tool_input: { notebook_path: "src/lib/n.ipynb" } }, true],
		["redirect outside territory", bash("echo x > src/app/x.mjs", backend), true],
		["redirect inside territory", bash("echo x > src/lib/x.mjs", backend), false],
		["sed -i outside territory", bash("sed -i s/a/b/ src/app/page.mjs", backend), true],
		["tee outside territory", bash("echo x | tee src/app/y.mjs", backend), true],
		["git commit", bash("git commit -am x", backend), true],
		["nested shell", bash("bash -c 'touch src/app/x'", backend), true],
		["eval", bash("eval touch x", backend), true],
		["cancel during the task", bash(`aria run cancel ${RUN} --reason y`, backend), true],
		["reading is fine", bash("cat src/lib/old.txt", backend), false],
		["node as an argument of rg is not opaque node", bash("rg -n node -e foo src", backend), false],
	]);
});

test("opaque node in every form is denied to a subagent", (t) => {
	const root = workspace(t);
	startTask(root);
	check(
		root,
		[
			"node -e \"require('fs').writeFileSync('x','y')\"",
			"node --eval='1'",
			"node -pe 1",
			"echo 1 | node",
			"node - < x.mjs",
			"env FOO=1 /usr/bin/node --import data:text/javascript,1 x.mjs",
			"node < x.mjs",
			"node <<'EOF'\nrequire('fs').writeFileSync('x', 'y')\nEOF",
			"node --no-warnings <<EOF\n1\nEOF",
		].map((command) => [command, bash(command, backend), true]),
	);
});

test("the lead during a run writes the spec and handoffs, not the workers' code", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["spec file", write(`specs/${SPEC}/tasks.md`), false],
		["handoff", write(".aria/handoffs/T1-backend.json"), false],
		["worker code", write("src/lib/a.mjs"), true],
		["lead may commit", bash("git commit -am x"), false],
		["controller agent writes a handoff", write(".aria/handoffs/T1.json", { agent_id: "c", agent_type: "controller" }), false],
	]);
});

test("a read-only auditor only reads, with flags allowed per command", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["writes", write("src/lib/a.mjs", security), true],
		["git diff --stat", bash("git diff --stat main...HEAD", security), false],
		["git log piped to head", bash("git log --oneline | head -5", security), false],
		["git diff --output", bash("git diff --output=x", security), true],
		["git -c", bash("git -c diff.external=sh diff", security), true],
		["git push", bash("git push", security), true],
		["rg --pre", bash("rg --pre sh foo", security), true],
		["sed w", bash("sed -n 1w src/app/x.mjs README.md", security), true],
		["sort -o", bash("sort -osrc/app/x.mjs README.md", security), true],
		["uniq with an output file", bash("uniq README.md src/app/x.mjs", security), true],
		["find -delete", bash("find . -name x -delete", security), true],
		["redirect", bash("cat a > b", security), true],
		["chained", bash("ls && rm x", security), true],
		["command substitution", bash("cat $(ls)", security), true],
		["node -e", bash("node -e 1", security), true],
		["aria validate graph", bash(`aria validate graph ${SPEC} --json`, security), false],
		["aria classify", bash("aria classify --base main --head HEAD", security), false],
		["aria status", bash("aria status --verbose", security), false],
		["aria run ready", bash(`aria run ready ${RUN}`, security), false],
		["aria run start", bash(`aria run start ${RUN} T1`, security), true],
		["aria through node", bash(`node /plugin/bin/aria.mjs validate spec`, security), false],
		["another node script", bash("node tools/check.mjs", security), true],
	]);
});

test("the pr agent only publishes and reads with gh", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["gh pr create", bash('gh pr create --title "x" --body "y"', pr), false],
		["gh pr ready", bash("gh pr ready 12", pr), false],
		["gh pr view", bash("gh pr view 12 --json state", pr), false],
		["gh api read", bash("gh api repos/o/r/pulls/12", pr), false],
		["gh pr merge", bash("gh pr merge 12", pr), true],
		["gh piped to a shell", bash("gh pr view 12 | sh", pr), true],
		["arbitrary command", bash("rm -rf src", pr), true],
		["git log reads", bash("git log --oneline", pr), false],
	]);
});

// Plan 0001 P7: the `test` agent wrote a test file with `cat > file <<'EOF'`
// and the guard read the JavaScript inside the heredoc as shell (every `=>`
// became a redirect). A heredoc body is data, unless the line feeds it to an
// interpreter, which runs it.
test("a heredoc body is data, unless an interpreter runs it", (t) => {
	const root = workspace(t);
	startTask(root);
	const heredoc = (head, body, tail = "") => bash(`${head} <<'EOF'\n${body}\nEOF${tail}`, backend);
	check(root, [
		["arrow functions in a file written by heredoc", heredoc("cat > src/lib/a.test.mjs", "test('x', () => {\n  assert.equal(f(), 'a');\n});"), false],
		["a redirect-looking line in the body", heredoc("cat > src/lib/a.txt", "echo x > src/app/page.tsx"), false],
		["tab-indented terminator with <<-", bash("cat > src/lib/b.txt <<-EOF\n\tconst g = () => 1;\n\tEOF", backend), false],
		["the heredoc's own target outside the territory", heredoc("cat > src/app/x.mjs", "const f = () => {};"), true],
		["a command after the terminator", heredoc("cat > src/lib/a.txt", "data", "\necho y > src/app/z.txt"), true],
		["a body fed to a shell", heredoc("sh", "echo x > src/app/y.txt"), true],
		["a body piped to a shell", bash("cat <<'EOF' | bash\necho x > src/app/y.txt\nEOF", backend), true],
		["a body fed to node through stdin", heredoc("node", "require('fs').writeFileSync('src/app/y.txt', '')"), true],
	]);
});

// Plan 0001 P7, round 5: the guard read the Python fed to `python3 -` as
// shell, denied `=> (lowercase` as a write outside the territory, and would
// have let the same script through had nothing looked like a redirect.
// Code fed to an interpreter on stdin is opaque, like `python -c`.
test("a heredoc fed to an interpreter is opaque code, denied with that reason", (t) => {
	const root = workspace(t);
	startTask(root);
	for (const command of [
		"python3 - <<'E'\ns = s.replace('a', \"(m) => (lowercase ? m : m)\")\nopen('src/lib/a.mjs', 'w').write(s)\nE",
		"python3 - <<'E'\nopen('src/app/x.txt', 'w').write('x')\nE",
		"cd src/lib; perl - <<EOF\nprint 1\nEOF",
	]) {
		const result = decide({ cwd: root, ...bash(command, backend) }, { root });
		assert.equal(result?.hookSpecificOutput?.permissionDecision, "deny", command);
		assert.match(result.hookSpecificOutput.permissionDecisionReason, /code fed to an interpreter on stdin is not allowed to "backend"/, command);
	}
	check(root, [["the lead may still run one", bash("python3 - <<'E'\nprint(1)\nE"), false]]);
});

// Plan 0001 P7, round 2: the Lead's `mkdir -p .aria/handoffs` before writing
// a handoff was denied, because the directory itself is not inside
// `.aria/handoffs/**`. Creating a directory a territory lives in writes
// nothing the task could not write; anything else stays denied.
test("mkdir of the directory a territory lives in is allowed, and only that", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["the lead creates the handoffs directory", bash("mkdir -p .aria/handoffs"), false],
		["the lead creates it, then writes a handoff by heredoc", bash("mkdir -p .aria/handoffs && cat > .aria/handoffs/x-T1.json <<'EOF'\n{}\nEOF"), false],
		["a writer creates a directory above its territory", bash("mkdir -p src/lib", backend), false],
		["a writer creates a directory inside its territory", bash("mkdir -p src/lib/new", backend), false],
		["a writer creates a directory elsewhere", bash("mkdir -p src/app/x", backend), true],
		["a writer creates a directory in .git", bash("mkdir -p .git/hooks", backend), true],
		["touch on the territory's directory stays denied", bash("touch src/lib", backend), true],
		["removing the directory a territory lives in stays denied", bash("rmdir src/lib", backend), true],
	]);
});

// Claude Code names a plugin's agent `<plugin>:<agent>`. The plugin's own
// agents keep their role; another plugin's agent of the same name does not.
test("the plugin's agents keep their role under the plugin-scoped name", (t) => {
	const root = workspace(t);
	startTask(root);
	const scoped = (type) => ({ agent_id: "s", agent_type: type });
	check(root, [
		["scoped security writes", write("src/lib/a.mjs", scoped("aria-orchestrator:security")), true],
		["scoped security reads", bash("git log --oneline", scoped("aria-orchestrator:security")), false],
		["scoped security chains a write", bash("ls && rm x", scoped("aria-orchestrator:security")), true],
		["scoped pr merges", bash("gh pr merge 12", scoped("aria-orchestrator:pr")), true],
		["scoped pr opens a pull request", bash('gh pr create --title "x" --body "y"', scoped("aria-orchestrator:pr")), false],
		["scoped controller writes a handoff", write(".aria/handoffs/T1.json", scoped("aria-orchestrator:controller")), false],
		["another plugin's backend has no territory", write("src/lib/a.mjs", scoped("other:backend")), true],
		["scoped subagent records an approval", bash(`aria run record-approval ${RUN}`, scoped("aria-orchestrator:test")), true],
	]);
});

test("unreadable run state closes writes until resume", (t) => {
	const root = workspace(t);
	startTask(root);
	writeFile(root, `.aria/runs/${RUN}/tasks/T1.json`, "{corrupted");
	check(root, [
		["write", write("src/lib/a.mjs", backend), true],
		["bash", bash("ls", backend), true],
		["read tool", { ...backend, tool_name: "Read", tool_input: { file_path: "README.md" } }, false],
	]);
});

test("Stop asks for one continuation while a task runs, and never loops", (t) => {
	const root = workspace(t);
	assert.equal(decideStop({ stop_hook_active: false }, { root }), null);
	startTask(root);
	const once = decideStop({ stop_hook_active: false }, { root });
	assert.equal(once.decision, "block");
	assert.match(once.reason, /T1 \(run 20261127T120000Z-abcdef\).*aria run accept.*aria run fail/);
	assert.equal(decideStop({ stop_hook_active: true }, { root }), null);
	assert.equal(decideStop({ stop_hook_active: false, agent_id: "a1" }, { root }), null);
});

// P7 round 3: while aria-execute ran in the background, the Lead read this
// reason as "accept or fail now" and polled the run with a monitor and a
// sleep loop, spending tokens on every wake-up.
test("Stop tells the Lead to end the turn when a workflow holds the running task", (t) => {
	const root = workspace(t);
	startTask(root);
	const once = decideStop({ stop_hook_active: false }, { root });
	assert.match(once.reason, /If the aria-execute workflow is running it, end the turn/);
	assert.match(once.reason, /do not poll/);
});

test("as a hook: a denial is JSON on stdout, exit 0; Stop and other tools pass through", (t) => {
	const root = workspace(t);
	startTask(root);
	const run = (payload) =>
		spawnSync(process.execPath, [HOOK], {
			input: JSON.stringify({ cwd: root, ...payload }),
			env: { ...process.env, CLAUDE_PROJECT_DIR: root },
			encoding: "utf8",
		});
	const denied = run({ hook_event_name: "PreToolUse", ...write("src/app/x.mjs", backend) });
	assert.equal(denied.status, 0);
	assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, "deny");
	assert.equal(run({ hook_event_name: "PreToolUse", ...write("src/lib/x.mjs", backend) }).stdout, "");
	assert.equal(JSON.parse(run({ hook_event_name: "Stop", stop_hook_active: false }).stdout).decision, "block");
	// A broken config during a run closes everything, Read included.
	writeFile(root, "aria.config.json", "{");
	const broken = run({ hook_event_name: "PreToolUse", ...write("src/lib/x.mjs", backend) });
	assert.match(JSON.parse(broken.stdout).hookSpecificOutput.permissionDecisionReason, /internal error/);
});

// Spec 0009 R3 (#49): the approval channel is matched per word, not as a
// substring, so naming its test files is not refused.
test("R3.1, R3.2, R3.4: every command naming the approval channel is still denied", (t) => {
	const root = workspace(t);
	const denied = [
		"node hooks/prompt-hook.mjs",
		"cat .git/aria/approval-events.jsonl",
		"node -e \"import('./lib/approval-registry.mjs')\"",
		"cd hooks && node question-hook.mjs",
		"cat approval-ev*",
		"F=approval-events.jsonl; cat $F",
		'cat "approval-"events.jsonl',
		"cat prompt-h?ok",
		"cat prompt-h?ok.mjs",
		"cat hooks/*hook.mjs",
		"cat hooks/{prompt,x}-hook.mjs",
		"cat {hooks/prompt,x}-hook.mjs",
		"cat hooks/[p]rompt-hook.mjs",
		"cat approval-$X.jsonl",
		"cat prompt\\-hook.mjs",
		"node --input-type=module < lib/approval-registry.mjs",
		"node hooks/PROMPT-HOOK.MJS",
		"cat .git/aria/Approval-Ev*",
		// Third security review: APFS folds the long s (U+017F) to `s`.
		"node hooks/que\u017ftion-hook.mjs",
		"cat .git/aria/approval-event\u017f.jsonl",
		// Found by the security review of this change: the old substring
		// match denied each, so R3.4 keeps them denied.
		"node hooks/${X-question-hook.mjs}",
		"node hooks/${X:-question-hook.mjs}",
		"cat hooks/{prompt-hook.mjs,README.md}",
		"tee -a {.git/aria/approval-events.jsonl,/dev/null}",
		"F=question-hook; node hooks/$F.mjs",
		"node hooks/$(echo question-hook).mjs",
		"ls hooks | grep question-hook | xargs -I% node hooks/%",
		"find hooks -regex .*question-hook.* -exec node {} ;",
		"ruby -e \"File.write('.git/aria/approval-events.jsonl', x, mode: 'a')\"",
		"awk 'BEGIN{print 1 >> \".git/aria/approval-events.jsonl\"}'",
		"node -e \"import('./lib/approval-registry.mjs?x')\"",
		"node -e \"import('./lib/approval-registry.mjs#x')\"",
		"node test/prompt-hook.test.mjs; node hooks/prompt-hook.mjs",
		// The test-file exemption stripped back off inside the shell.
		"V=question-hook.test.mjs; node hooks/${V%.test.mjs}.mjs",
		"V=question-hook.test.mjs; node hooks/${V/.test/}",
		"node hooks/$(basename question-hook.test.mjs .test.mjs).mjs",
		"echo question-hook.test.mjs | sed s/.test// | xargs -I% node hooks/%",
		"node --test test/prompt-hook.test.mjs && node hooks/prompt-hook.mjs",
	];
	for (const actor of [{}, backend]) {
		check(root, denied.map((command) => [command, bash(command, actor), true]));
	}
});

test("R3.3: test files and plain globs are not refused for the approval channel", (t) => {
	const root = workspace(t);
	check(root, [
		["the approval tests by name", bash("node --test test/prompt-hook.test.mjs test/question-hook.test.mjs"), false],
		["a glob over the tests", bash("node --test test/*hook*.test.mjs"), false],
		["an extension glob", bash("ls hooks/*.mjs"), false],
		["a variable alone", bash("echo $HOME"), false],
		["rg with a glob flag", bash("rg foo -g '*.mjs'"), false],
	]);
});

// --- Spec 0014, R4: run create, run plan and usage belong to the main session ----------

const reasonOf = (root, payload) => {
	const result = decide({ cwd: root, ...payload }, { root });
	return result?.hookSpecificOutput?.permissionDecision === "deny" ? result.hookSpecificOutput.permissionDecisionReason : null;
};
const general = { agent_id: "g1", agent_type: "general-purpose" };
const scopedSecurity = { agent_id: "g2", agent_type: "aria-orchestrator:security" };
const bareController = { agent_id: "g3", agent_type: "controller" };
const controller = { agent_id: "g4", agent_type: "aria-orchestrator:controller" };
const NOT_CONTROLLER = [
	["general-purpose", general],
	["backend", backend],
	["aria-orchestrator:security", scopedSecurity],
	["bare controller", bareController],
];
const PLAN_COMMANDS = [
	`aria run create ${SPEC}`,
	`aria run plan ${RUN}`,
	`node bin/aria.mjs run plan ${RUN}`,
	`node /plugin/bin/aria.mjs run create ${SPEC} --carry ${RUN}`,
];
const USAGE_COMMANDS = [`aria usage ${RUN}`, "aria usage", `node /plugin/bin/aria.mjs usage ${RUN} --json`];

test("R4.1 (0014): a subagent that is not the controller cannot run run create or run plan, and the reason names the main session", (t) => {
	const root = workspace(t);
	for (const [label, actor] of NOT_CONTROLLER) {
		for (const command of PLAN_COMMANDS) {
			const reason = reasonOf(root, bash(command, actor));
			assert.ok(reason, `${label}: ${command} was allowed`);
			assert.match(reason, /main session/, `${label}: ${command}`);
		}
	}
});

test("R4.2 (0014): the controller subagent may run run create and run plan", (t) => {
	const root = workspace(t);
	for (const command of PLAN_COMMANDS) {
		assert.equal(reasonOf(root, bash(command, controller)), null, command);
	}
});

test("R4.3 (0014): every subagent, the controller included, is denied aria usage", (t) => {
	const root = workspace(t);
	for (const [label, actor] of [...NOT_CONTROLLER, ["controller", controller]]) {
		for (const command of USAGE_COMMANDS) {
			assert.ok(reasonOf(root, bash(command, actor)), `${label}: ${command} was allowed`);
		}
	}
	// The same commands during a running task.
	startTask(root);
	for (const command of USAGE_COMMANDS) {
		assert.ok(reasonOf(root, bash(command, controller)), `during a task: ${command}`);
	}
});

test("R4.4 (0014): the main session may run run create, run plan and usage", (t) => {
	const root = workspace(t);
	for (const command of [...PLAN_COMMANDS, ...USAGE_COMMANDS]) {
		assert.equal(reasonOf(root, bash(command)), null, command);
	}
});

test("R4.5 (0014): run status stays open to every subagent", (t) => {
	const root = workspace(t);
	for (const [label, actor] of [...NOT_CONTROLLER, ["controller", controller]]) {
		const reason = reasonOf(root, bash(`aria run status ${RUN}`, actor));
		// A reviewer's own role rules may apply; this rule must not.
		assert.ok(reason === null || !/main session/.test(reason), `${label}: ${reason}`);
	}
	assert.equal(reasonOf(root, bash(`aria run status ${RUN}`, general)), null);
	assert.equal(reasonOf(root, bash(`node /plugin/bin/aria.mjs run status ${RUN} --json`, backend)), null);
});

test("R4.6 (0014): the other lead-only run commands stay denied to every subagent, the controller included", (t) => {
	const root = workspace(t);
	const commands = [
		`aria run record-approval ${RUN}`,
		`aria run resume ${RUN}`,
		"aria run recover-lock resource:x",
		`aria run cancel ${RUN} --reason y`,
		`aria run select ${RUN}`,
	];
	for (const [label, actor] of [...NOT_CONTROLLER, ["controller", controller]]) {
		for (const command of commands) assert.ok(reasonOf(root, bash(command, actor)), `${label}: ${command}`);
	}
});

test("R4.7 (0014): quoted words, options before the subcommand and line continuations do not get around R4.1 and R4.3", (t) => {
	const root = workspace(t);
	const forms = [
		`aria run 'plan' ${RUN}`,
		`aria "run" plan ${RUN}`,
		`aria run "create" ${SPEC}`,
		`aria \\\nrun plan ${RUN}`,
		`aria 'usage' ${RUN}`,
		`aria --json usage ${RUN}`,
		`node /plugin/bin/aria.mjs --json run plan ${RUN}`,
		`echo ok && aria run plan ${RUN}`,
	];
	for (const command of forms) {
		const reason = reasonOf(root, bash(command, general));
		assert.ok(reason, `general-purpose: ${JSON.stringify(command)} was allowed`);
		assert.match(reason, /main session/, command);
	}
	// The controller keeps run plan in its disguised forms, and loses usage in them.
	for (const command of [`aria run 'plan' ${RUN}`, `aria \\\nrun plan ${RUN}`, `aria --json run plan ${RUN}`]) {
		assert.equal(reasonOf(root, bash(command, controller)), null, command);
	}
	for (const command of [`aria 'usage' ${RUN}`, `aria --json usage ${RUN}`, `aria \\\nusage ${RUN}`]) {
		assert.ok(reasonOf(root, bash(command, controller)), `controller: ${JSON.stringify(command)}`);
	}
});

test("R4.8 (0014): run plan, run create or usage as an argument of another program is not denied on this account", (t) => {
	const root = workspace(t);
	const commands = [
		`aria run status ${RUN} | grep 'run plan'`,
		`aria run status ${RUN} | grep "run create"`,
		`aria run status ${RUN} | grep usage`,
		"echo aria usage",
	];
	for (const command of commands) {
		assert.equal(reasonOf(root, bash(command, general)), null, command);
	}
});

test("R4.9 (0014), SEC-0014-F1: options with a value, shell prefixes, subshells, groups, & and xargs do not get around R4.1 and R4.3", (t) => {
	const root = workspace(t);
	const forms = [
		`aria --root . run plan ${RUN}`,
		`aria run --root . plan ${RUN}`,
		`aria --root . usage ${RUN}`,
		`aria --root=. run plan ${RUN}`,
		`node bin/aria.mjs --root . run create ${SPEC}`,
		`node --title x bin/aria.mjs run plan ${RUN}`,
		`true & aria run plan ${RUN}`,
		`(aria run plan ${RUN})`,
		`{ aria run plan ${RUN}; }`,
		`echo $(aria usage ${RUN})`,
		`echo \`aria usage ${RUN}\``,
		`env aria run plan ${RUN}`,
		`env -i FOO=1 aria run plan ${RUN}`,
		`FOO=1 aria run plan ${RUN}`,
		`time aria run plan ${RUN}`,
		`nohup aria run plan ${RUN}`,
		`command aria usage ${RUN}`,
		`echo ${RUN} | xargs aria run plan`,
		`echo ${RUN} | xargs -I {} aria run plan {}`,
		`timeout 60 aria usage ${RUN}`,
		`npx aria run create ${SPEC}`,
		`! aria run plan ${RUN}`,
		`if true; then aria run plan ${RUN}; fi`,
		`aria -- run plan ${RUN}`,
	];
	for (const command of forms) {
		const reason = reasonOf(root, bash(command, general));
		assert.ok(reason, `general-purpose: ${JSON.stringify(command)} was allowed`);
		assert.match(reason, /main session/, command);
	}
});

test("R4.10 (0014), SEC-0014-F1: the lead-only run commands are denied in the same forms", (t) => {
	const root = workspace(t);
	for (const command of [`aria run 'cancel' ${RUN} --reason x`, `aria --root . run cancel ${RUN}`, `env aria run "record-approval" ${RUN}`]) {
		assert.ok(reasonOf(root, bash(command, controller)), `controller: ${JSON.stringify(command)}`);
	}
});

test("R4.8, R4.9 (0014), SEC-0014-F1: reading the CLI or naming it as data is not denied on this account", (t) => {
	const root = workspace(t);
	const commands = [
		"grep -n usage bin/aria.mjs",
		"git diff bin/aria.mjs lib/run-state.mjs",
		`aria run status ${RUN} --json`,
		`aria --root . run status ${RUN}`,
		`node bin/aria.mjs validate graph ${SPEC}`,
		"echo aria run plan",
		`aria run status ${RUN} && echo 'run plan & usage'`,
	];
	for (const command of commands) {
		const reason = reasonOf(root, bash(command, general));
		assert.ok(reason === null || !/main session/.test(reason), `${command}: ${reason}`);
	}
});

test("R4.9 (0014), SEC-0014-F1: the guard's value-taking options are the CLI's", () => {
	const source = readFileSync(fileURLToPath(new URL("../bin/aria.mjs", import.meta.url)), "utf8");
	const block = source.slice(source.indexOf("const OPTIONS = {"), source.indexOf("};", source.indexOf("const OPTIONS = {")));
	const strings = [...block.matchAll(/^\s*"?([\w-]+)"?: \{ type: "string"/gm)].map((match) => match[1]).sort();
	assert.ok(strings.length > 0);
	assert.deepEqual([...ARIA_VALUE_OPTIONS].sort(), strings);
});

test("R4.9 (0014), SEC-0014-R1: options after a prefix, quoted assignments, a quoted subcommand, redirections and sh -c do not get around R4.1 and R4.3", (t) => {
	const root = workspace(t);
	const forms = [
		`time -p aria run plan ${RUN}`,
		`command -p aria usage ${RUN}`,
		`command -- aria usage ${RUN}`,
		`nohup -- aria usage ${RUN}`,
		`exec -a x aria usage ${RUN}`,
		`sudo -E aria run plan ${RUN}`,
		`/usr/bin/time aria run plan ${RUN}`,
		`FOO="a b" aria run plan ${RUN}`,
		`aria 'run plan' ${RUN}`,
		`aria "run create" ${SPEC}`,
		`aria run\\ plan ${RUN}`,
		`aria 2>&1 run plan ${RUN}`,
		`aria &>/dev/null usage ${RUN}`,
		`aria >/dev/null run plan ${RUN}`,
		`aria > out.txt run plan ${RUN}`,
		`2>/dev/null aria run plan ${RUN}`,
		`>out.txt aria usage ${RUN}`,
		`aria run 2>/dev/null plan ${RUN}`,
		`bash -c 'aria run plan ${RUN}'`,
		`sh -c "aria usage ${RUN}"`,
		`zsh -lc 'true; aria usage ${RUN}'`,
	];
	for (const command of forms) {
		const reason = reasonOf(root, bash(command, general));
		assert.ok(reason, `general-purpose: ${JSON.stringify(command)} was allowed`);
		assert.match(reason, /main session/, command);
	}
	for (const command of [`aria run 2>/dev/null cancel ${RUN} --reason x`, `aria 'run cancel' ${RUN}`, `bash -c 'aria run select ${RUN}'`]) {
		assert.ok(reasonOf(root, bash(command, controller)), `controller: ${JSON.stringify(command)}`);
	}
});

test("R4.8 (0014), SEC-0014-R3: aria words inside quoted text are data, not commands", (t) => {
	const root = workspace(t);
	const commands = [
		'grep -n "(aria usage" docs/x.md',
		`echo "see (aria run plan ${RUN})"`,
		'git commit -m "docs: explain {aria usage} and (aria run plan)"',
		`echo "x & aria usage ${RUN}"`,
		"rg 'aria run plan|aria usage' docs",
		"grep -n 'foo; aria usage' docs/x.md",
		`aria run status ${RUN} 2>&1 | grep 'run plan'`,
	];
	for (const command of commands) {
		const reason = reasonOf(root, bash(command, general));
		assert.ok(reason === null || !/main session/.test(reason), `${command}: ${reason}`);
	}
});

// --- Spec 0016: a running task owned by `lead` --------------------------------------

// T1 is owned by `lead` with the given paths, or without a verification. The
// paths are written straight into tasks.md, as the Lead edits it, so a test
// can put a refused path there.
function startLeadTask(root, paths = [".github/**", "package.json"], { verification = true } = {}) {
	writeLeadTasks(root, paths, { verification });
	// The approval is recorded from the tasks.md just written (spec 0018).
	startTask(root);
}

function writeLeadTasks(root, paths, { verification }) {
	writeFile(
		root,
		`specs/${SPEC}/tasks.md`,
		`# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n- [ ] **T1** Lead task (\`lead\`) → R1.1

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
${paths.map((path) => `    - ${path}`).join("\n")}
${verification ? "  verification:\n    - node tools/check.mjs\n" : ""}  \`\`\`
`,
	);
}

const leadWrites = [".github/workflows/ci.yml", ".github/CODEOWNERS", "package.json"];

test("R4.1 (0016): while a lead task runs, the main session writes inside its allowed_paths, and only there", (t) => {
	const root = workspace(t);
	startLeadTask(root);
	check(root, [
		...leadWrites.map((path) => [`main session writes ${path}`, write(path), false]),
		["main session edits a workflow", { tool_name: "Edit", tool_input: { file_path: ".github/workflows/ci.yml" } }, false],
		["main session redirects into the paths", bash("echo x > .github/workflows/ci.yml"), false],
		["worker code stays denied", write("src/lib/a.mjs"), true],
		["a path of no task stays denied", write("README.md"), true],
		["the config stays denied", write("aria.config.json"), true],
		["run state stays denied", write(`.aria/runs/${RUN}/manifest.json`), true],
		["the spec stays writable", write(`specs/${SPEC}/tasks.md`), false],
	]);
});

test("R4.2 (0016): while a lead task runs, a subagent is denied its allowed_paths outside its own territory", (t) => {
	const root = workspace(t);
	startLeadTask(root);
	const frontend = { agent_id: "a4", agent_type: "frontend" };
	const checks = [];
	for (const actor of [backend, frontend, pr, { agent_id: "a5", agent_type: "aria-orchestrator:backend" }]) {
		for (const path of leadWrites) checks.push([`${actor.agent_type} writes ${path}`, write(path, actor), true]);
		checks.push([`${actor.agent_type} redirects into the paths`, bash("echo x > .github/workflows/ci.yml", actor), true]);
	}
	check(root, checks);
});

test("R4.5 (0016): a subagent whose agent_type is lead, plain or plugin-scoped, is not the main session", (t) => {
	const root = workspace(t);
	startLeadTask(root);
	assert.equal(actorOf({}), "lead");
	for (const agent_type of ["lead", "aria-orchestrator:lead"]) {
		const subagent = { agent_id: "a9", agent_type };
		assert.notEqual(actorOf(subagent), "lead", agent_type);
		const checks = [];
		for (const path of leadWrites) checks.push([`${agent_type} writes ${path}`, write(path, subagent), true]);
		checks.push([`${agent_type} edits a workflow`, { ...subagent, tool_name: "Edit", tool_input: { file_path: ".github/workflows/ci.yml" } }, true]);
		checks.push([`${agent_type} redirects into the paths`, bash("echo x > package.json", subagent), true]);
		checks.push([`${agent_type} writes the spec the main session may write`, write(`specs/${SPEC}/tasks.md`, subagent), true]);
		checks.push([`${agent_type} runs opaque node`, bash("node -e 1", subagent), true]);
		check(root, checks);
	}
});

test("R4.5 (0016): a subagent named lead is denied while a task of an agent runs", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [["subagent lead writes worker code", write("src/lib/a.mjs", { agent_id: "a9", agent_type: "lead" }), true]]);
});

test("R4.6 (0016): a running lead task whose task-meta no longer passes R2 grants the main session nothing", (t) => {
	const root = workspace(t);
	// [refused path written in task-meta, a concrete file the Lead would write]
	const stale = [
		["src/lib/**", "src/lib/x.txt"],
		["src/lib/a.mjs", "src/lib/a.mjs"],
		["SRC/LIB/**", "src/lib/x.txt"],
		["aria.config.json", "aria.config.json"],
		["a/../b", "b"],
	];
	for (const [path, file] of stale) {
		startLeadTask(root, [".github/**", path]);
		check(root, [
			[`stale path ${path}: the refused path`, write(file), true],
			[`stale path ${path}: the valid path of the same task`, write(".github/workflows/ci.yml"), true],
		]);
	}
	// Control: the same task with only valid paths is writable.
	startLeadTask(root, [".github/**"]);
	check(root, [["valid task-meta", write(".github/workflows/ci.yml"), false]]);
});

test("R4.6 (0016): a running lead task that loses its verification grants nothing either", (t) => {
	const root = workspace(t);
	startLeadTask(root, [".github/**"], { verification: false });
	check(root, [["no verification", write(".github/workflows/ci.yml"), true]]);
});

// --- Spec 0017: the guard folds case before it compares paths ----------------------

// Each case: [name, payload, pattern the denial reason must match].
function checkReasons(root, cases) {
	for (const [name, payload, pattern] of cases) {
		const reason = reasonOf(root, payload);
		assert.ok(reason !== null, `${name}: allowed, expected a denial`);
		assert.match(reason, pattern, name);
	}
}

const SENSITIVE = /is in the run's sensitive set/;
const GIT_REASON = /`\.git` and the approval registry are not written by a tool/;

test("R1.1, R1.2 (0017): a writer in its territory is denied the case variants of the sensitive set, naming the path", (t) => {
	const root = workspace(t);
	startTask(root);
	const variants = [
		"src/lib/KEY.PEM",
		"src/lib/x.Pem",
		"src/lib/.ENV",
		"src/lib/.Dev.Vars",
		"src/lib/.Env.local",
		// U+212A (Kelvin) folds to "k": the fold, not an ASCII-only comparison.
		"src/lib/Key.pem",
		// The root-anchored members, written in another case.
		".ARIA/runs/x/manifest.json",
		".Aria/Runs/x/events.jsonl",
		".Claude/Settings.Local.json",
		".CLAUDE/ſettings.local.json",
		"Node_Modules/x/index.js",
	];
	for (const path of variants) {
		for (const tool_name of ["Write", "Edit"]) {
			const payload = { ...backend, tool_name, tool_input: { file_path: path } };
			checkReasons(root, [[`${tool_name} ${path}`, payload, SENSITIVE]]);
			assert.ok(reasonOf(root, payload).includes(path), `the denial of ${path} names it`);
		}
	}
	checkReasons(root, [
		["NotebookEdit of a key", { ...backend, tool_name: "NotebookEdit", tool_input: { notebook_path: "src/lib/KEY.PEM" } }, SENSITIVE],
		// R1.2: the same reason as the lower-case `.git`.
		["a .GIT component", write("src/lib/.GIT/hooks/x", backend), GIT_REASON],
		["a .Git component", write("src/lib/.Git/config", backend), GIT_REASON],
		["the lower-case .git, for comparison", write("src/lib/.git/config", backend), GIT_REASON],
		[".GIT at the root", write(".GIT/hooks/x", backend), GIT_REASON],
	]);
});

test("R1.1, R1.2 (0017): the main session of a lead task is denied a case variant of a key, and a .GIT component", (t) => {
	const root = workspace(t);
	startLeadTask(root, ["certs/**", "docs/**"]);
	check(root, [
		["lead writes an allowed file", write("certs/readme.txt"), false],
		["lead writes the lower-case key", write("certs/key.pem"), true],
		["lead writes KEY.PEM", write("certs/KEY.PEM"), true],
		["lead edits KEY.PEM", { tool_name: "Edit", tool_input: { file_path: "certs/KEY.PEM" } }, true],
		["lead writes a .ENV", write("docs/.ENV"), true],
		["lead writes a .GIT component", write("docs/.GIT/hooks/x"), true],
	]);
	checkReasons(root, [
		["KEY.PEM", write("certs/KEY.PEM"), SENSITIVE],
		["x.Pem", write("certs/x.Pem"), SENSITIVE],
		["docs/.ENV", write("docs/.ENV"), SENSITIVE],
		["docs/.GIT", write("docs/.GIT/hooks/x"), GIT_REASON],
	]);
});

test("R1.3 (0017): .claude/settings.json in another case is outside the territory, with the same reason", (t) => {
	const root = workspace(t);
	startTask(root);
	const reason = /\.claude\/settings\.json is outside the running task's territory$/;
	checkReasons(root, [
		["lower case, for comparison", write(".claude/settings.json", backend), reason],
		[".Claude/Settings.json", write(".Claude/Settings.json", backend), reason],
		[".CLAUDE/SETTINGS.JSON", write(".CLAUDE/SETTINGS.JSON", backend), reason],
	]);
});

test("R1.4 (0017): mkdir of a directory whose folded path is sensitive is denied as its lower-case spelling is", (t) => {
	const root = workspace(t);
	startTask(root);
	check(root, [
		["mkdir .env, for comparison", bash("mkdir -p src/lib/.env", backend), true],
		["mkdir .ENV", bash("mkdir -p src/lib/.ENV", backend), true],
		["mkdir .Dev.Vars", bash("mkdir src/lib/.Dev.Vars", backend), true],
		["mkdir a .Pem directory", bash("mkdir -p src/lib/Key.Pem", backend), true],
		["mkdir .GIT", bash("mkdir -p src/lib/.GIT", backend), true],
		["mkdir Node_Modules", bash("mkdir -p Node_Modules/x", backend), true],
		["mkdir an ordinary directory", bash("mkdir -p src/lib/new", backend), false],
	]);
	checkReasons(root, [["mkdir .ENV names the sensitive set", bash("mkdir -p src/lib/.ENV", backend), SENSITIVE]]);
});

test("R1.5 (0017): a subagent never writes run state in any case, with no task running", (t) => {
	const root = workspace(t);
	check(root, [
		["lower case, Write", write(".aria/runs/x/manifest.json", backend), true],
		["upper case, Write", write(".ARIA/runs/x/manifest.json", backend), true],
		["mixed case, Write", write(".Aria/Runs/x/tasks/T1.json", security), true],
		["upper case, Edit", { ...backend, tool_name: "Edit", tool_input: { file_path: ".ARIA/runs/x/manifest.json" } }, true],
		["lower case, Bash", bash("echo x > .aria/runs/x/events.jsonl", backend), true],
		["upper case, Bash", bash("echo x > .ARIA/runs/x/events.jsonl", backend), true],
		["upper case, tee", bash("echo x | tee .ARIA/runs/x/manifest.json", backend), true],
		["a handoff, lower case", write(".aria/handoffs/T1-backend.json", backend), false],
		["a handoff, upper case: the exception folds too", write(".ARIA/HANDOFFS/T1-backend.json", backend), false],
		["a handoff by Bash, upper case", bash("echo x > .ARIA/Handoffs/T1-backend.json", backend), false],
	]);
});

test("R1.6 (0017): a path that is sensitive in no case is decided as before", (t) => {
	const root = workspace(t);
	startLeadTask(root, ["certs/**", "docs/**"]);
	check(root, [
		["docs/ENV.md", write("docs/ENV.md"), false],
		["a name that only folds near .env", write("docs/ENVIRONMENT.md"), false],
		["a path with U+017F that folds to .ens", write("docs/.ENſ"), false],
		["a key-like name without .pem", write("certs/KEY.PEMX"), false],
		["worker code stays outside the lead's territory", write("src/lib/a.mjs"), true],
	]);
	const other = workspace(t);
	startTask(other);
	check(other, [
		["worker code in territory", write("src/lib/Lib.mjs", backend), false],
		["a directory in territory", bash("mkdir -p src/lib/Sub", backend), false],
	]);
});

test("R1.7 (0017): the registry and the worktree pointers are denied in another case, with no .git in the common dir", (t) => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "aria-guard-")));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const work = join(base, "work");
	// A bare repository `<base>/proj.git` and a worktree of it: the common dir
	// has no `.git` component.
	const source = createWorkspace();
	t.after(() => rmSync(source, { recursive: true, force: true }));
	git(base, ["clone", "-q", "--bare", source, "proj.git"]);
	git(join(base, "proj.git"), ["worktree", "add", "-q", work, "main"]);
	assert.equal(resolveCommonDir(work), join(base, "proj.git"), "the fixture's common dir has no .git component");
	const registry = /shared approval registry/;
	const pointer = /git worktree pointers are not written by a tool/;
	checkReasons(work, [
		["registry, on-disk spelling", write(join(base, "proj.git/aria/x")), registry],
		["registry, another case", write(join(base, "PROJ.git/aria/x")), registry],
		["registry, another case below", write(join(base, "proj.git/ARIA/consumed/x.json")), registry],
		["registry edited by a subagent", { ...backend, tool_name: "Edit", tool_input: { file_path: join(base, "PROJ.git/Aria/x") } }, registry],
		["pointer, on-disk spelling", write(join(base, "proj.git/worktrees/wt/gitdir")), pointer],
		["gitdir pointer, another case", write(join(base, "proj.git/WORKTREES/wt/GITDIR")), pointer],
		["commondir pointer, another case", write(join(base, "PROJ.git/Worktrees/wt/CommonDir")), pointer],
	]);
});

// --- Spec 0018: a running task's territory is the one the owner approved ----------------

const content = { agent_id: "c1", agent_type: "content" };
const CONTENT_CONFIG = {
	...CONFIG,
	agents: {
		...CONFIG.agents,
		content: { mode: "write", category: "docs", allowedPaths: ["docs/**"], defaultVerification: ["node tools/check.mjs"] },
	},
};
const OUTSIDE = /is outside the running task's territory/;

function ownedTask(owner, paths) {
	return `# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n- [ ] **T1** Docs task (\`${owner}\`) → R1.1

  Body of task T1.

  \`\`\`yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
${paths.map((path) => `    - ${path}`).join("\n")}
  verification:
    - node tools/check.mjs
  \`\`\`
`;
}

// A real run: created, approved and its task started through the CLI.
async function startedApprovedTask(t, owner, paths) {
	const root = workspace(t, { tasks: ownedTask(owner, paths), config: CONTENT_CONFIG });
	const runId = await approvedRun(root);
	const started = run(root, ["start", runId, "T1"]);
	assert.equal(started.code, 0, started.stdout + started.stderr);
	return { root, runId };
}

// The Lead's edit of tasks.md after the approval; the test is not under the guard.
function editTasksAfterApproval(root, from, to) {
	const path = join(root, "specs", SPEC, "tasks.md");
	const before = readFileSync(path, "utf8");
	assert.ok(before.includes(from), `${from} is in tasks.md`);
	writeFileSync(path, before.replace(from, to));
}

test("R3.1, R3.2 (0018): a path added to a running task's allowed_paths in tasks.md does not widen its owner's territory", async (t) => {
	const { root } = await startedApprovedTask(t, "content", ["docs/a.md"]);
	check(root, [
		["owner writes the approved path", write("docs/a.md", content), false],
		["owner writes the path tasks.md will add", write("docs/b.md", content), true],
	]);
	editTasksAfterApproval(root, "    - docs/a.md\n", "    - docs/a.md\n    - docs/b.md\n");
	check(root, [
		["owner still writes the approved path", write("docs/a.md", content), false],
		["owner writes the added path", write("docs/b.md", content), true],
		["owner redirects into the added path", bash("echo x > docs/b.md", content), true],
	]);
	checkReasons(root, [["owner writes the added path", write("docs/b.md", content), OUTSIDE]]);
});

test("R3.1, R3.2 (0018): the same for a running lead task and the main session", async (t) => {
	const { root } = await startedApprovedTask(t, "lead", [".github/**"]);
	check(root, [
		["main session writes the approved path", write(".github/workflows/ci.yml"), false],
		["main session writes the path tasks.md will add", write("package.json"), true],
	]);
	editTasksAfterApproval(root, "    - .github/**\n", "    - .github/**\n    - package.json\n");
	check(root, [
		["main session still writes the approved path", write(".github/workflows/ci.yml"), false],
		["main session writes the added path", write("package.json"), true],
		["main session redirects into the added path", bash("echo x > package.json"), true],
	]);
	checkReasons(root, [["main session writes the added path", write("package.json"), OUTSIDE]]);
});

test("R3.3 (0018): a task given to another agent in tasks.md keeps its territory with the approved owner only", async (t) => {
	const { root } = await startedApprovedTask(t, "content", ["docs/a.md"]);
	editTasksAfterApproval(root, "Docs task (`content`)", "Docs task (`backend`)");
	check(root, [
		["the approved owner writes the task's path", write("docs/a.md", content), false],
		["the owner named in tasks.md is denied the task's path", write("docs/a.md", backend), true],
		["the owner named in tasks.md redirects into the path", bash("echo x > docs/a.md", backend), true],
	]);
});

test("R3.4 (0018): a running task whose approved plan was altered, or has no approval, gives its owner no territory", async (t) => {
	const { root, runId } = await startedApprovedTask(t, "content", ["docs/a.md"]);
	check(root, [["control: the owner writes its path", write("docs/a.md", content), false]]);
	const planPath = join(root, ".aria", "runs", runId, "approved-plan.json");
	const manifestPath = join(root, ".aria", "runs", runId, "manifest.json");
	const approvedPlan = readFileSync(planPath, "utf8");
	const manifest = readFileSync(manifestPath, "utf8");

	const plan = JSON.parse(approvedPlan);
	for (const node of plan.nodes) node.node_digest = "0".repeat(64);
	writeFileSync(planPath, JSON.stringify(plan));
	check(root, [["altered approved-plan.json", write("docs/a.md", content), true]]);

	writeFileSync(planPath, "not json\n");
	check(root, [["approved-plan.json is not JSON", write("docs/a.md", content), true]]);

	writeFileSync(planPath, approvedPlan);
	check(root, [["control: restored", write("docs/a.md", content), false]]);

	const { approval, ...withoutApproval } = JSON.parse(manifest);
	writeFileSync(manifestPath, JSON.stringify(withoutApproval));
	check(root, [["manifest without an approval", write("docs/a.md", content), true]]);
});

test("R3.4 (0018): with no approved-plan.json the guard reads plan.json only when it hashes to the approval, and never tasks.md", async (t) => {
	const { root, runId } = await startedApprovedTask(t, "content", ["docs/a.md"]);
	const dir = join(root, ".aria", "runs", runId);
	rmSync(join(dir, "approved-plan.json"));
	check(root, [["plan.json hashes to the approval", write("docs/a.md", content), false]]);
	const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
	for (const node of plan.nodes) node.allowed_paths = ["docs/**"];
	writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
	check(root, [
		["plan.json no longer hashes to the approval", write("docs/a.md", content), true],
		["and tasks.md is not the fallback", write("docs/b.md", content), true],
	]);
});

test("R3.5 (0018): with a running task the Lead keeps the spec directory and the handoffs, a controller the handoffs", async (t) => {
	const { root } = await startedApprovedTask(t, "content", ["docs/a.md"]);
	editTasksAfterApproval(root, "    - docs/a.md\n", "    - docs/a.md\n    - docs/b.md\n");
	check(root, [
		["Lead writes tasks.md", write(`specs/${SPEC}/tasks.md`), false],
		["Lead writes a handoff", write(".aria/handoffs/x.json"), false],
		["a controller writes a handoff", write(".aria/handoffs/x.json", general), false],
		["a controller does not write the task's path", write("docs/a.md", general), true],
		["Lead does not write the task's path", write("docs/a.md"), true],
		["a subagent does not write the spec", write(`specs/${SPEC}/tasks.md`, content), true],
	]);
});
