// Differential sample for spec 0027, R11.1 and R11.7: what the commands of R11
// print to a pipe. One `<case><TAB><result>` line per case; the result is the
// JSON of [exit code, stdout lines, stderr lines]. Every command runs with
// FORCE_COLOR=1 and ARIA_ICONS=nerd on a standard output that is not a
// terminal, on a `display.icons: "nerd"` project: none of that may change a byte.
//
// `status` and `statusline` are left out (R11.1). So are `release verify` and
// the successful `run qa` commands: the first asks GitHub, and the output of
// the others is quoted text that test/command-output.test.mjs compares.
//
// Only what changes between two runs or two machines is normalized, each to a
// placeholder:
// - a run id                        -> <run-id>
// - a git object id or plan digest  -> <hex>
// - an approval event id            -> <id>
// - an instant and a date           -> <instant>, <date>
// - a temporary directory           -> <tmp>

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { main } from "../../bin/aria.mjs";
import { appendApproval, resolveCommonDir } from "../../lib/approval-registry.mjs";
import { CONFIG, SPEC, TASKS, createWorkspace, git, writeFile } from "./workspace.mjs";

process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const HOOK_SOURCE = "// question hook used by the sample\n";
const ENV = { FORCE_COLOR: "1", ARIA_ICONS: "nerd", COLORTERM: "truecolor" };
const temporary = [];

function directory(prefix) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	temporary.push(dir);
	return dir;
}

const plugin = directory("aria-plain-plugin-");
writeFile(plugin, "hooks/question-hook.mjs", HOOK_SOURCE);
writeFile(plugin, ".claude-plugin/plugin.json", '{ "name": "demo" }\n');
writeFile(plugin, "skills/demo/SKILL.md", "---\nname: demo\ndescription: demo\n---\n\nBody.\n");

function call(root, argv) {
	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const terminal = { env: { ...ENV }, isTTY: false, platform: "darwin" };
	const code = main(argv, out, { cwd: root, pluginRoot: plugin, terminal });
	return { code, stdout, stderr };
}

let placeholders = [];
function normalize(text) {
	let result = text;
	for (const path of placeholders) result = result.replaceAll(path, "<tmp>");
	return result
		.replace(/\(event [^)]+\)/g, "(event <id>)")
		.replace(/\d{8}T\d{6}Z-[0-9a-f]{6}/g, "<run-id>")
		.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, "<instant>")
		.replace(/\d{4}-\d\d-\d\d/g, "<date>")
		.replace(/\b[0-9a-f]{12,64}\b/g, "<hex>");
}

const seen = new Map();
function sample(name, root, ...argv) {
	const result = call(root, argv);
	const count = (seen.get(name) ?? 0) + 1;
	seen.set(name, count);
	placeholders = [...temporary].sort((a, b) => b.length - a.length);
	const line = JSON.stringify([result.code, result.stdout, result.stderr]);
	process.stdout.write(`${count === 1 ? name : `${name} #${count}`}\t${normalize(line)}\n`);
	return result;
}

const json = (root, ...argv) => JSON.parse(call(root, [...argv, "--json"]).stdout.join("\n"));

function workspace(options = {}) {
	const root = createWorkspace({ config: { ...CONFIG, display: { icons: "nerd" } }, ...options });
	temporary.push(root);
	return root;
}

const handoffFile = (root, name, body) => {
	writeFile(root, `.aria/${name}`, JSON.stringify(body));
	return join(root, ".aria", name);
};

const handoff = (task, files, extra = {}) => ({
	task,
	agent: "backend",
	status: "completed",
	changed_files: files,
	requirements: { "R1.1": "ok" },
	evidence: { "R1.1": "node tools/check.mjs" },
	understood: { "R1.1": "The module exists." },
	...extra,
});

async function approve(root, runId) {
	const plan = json(root, "run", "plan", runId);
	await sleep(5); // the click comes strictly after the presentation
	appendApproval(resolveCommonDir(root), {
		approves: plan.approval_prefix,
		runId,
		hookDigest: createHash("sha256").update(HOOK_SOURCE).digest("hex"),
	});
}

try {
	const root = workspace();
	sample("help", root, "--help");
	sample("help of run plan", root, "run", "plan", "--help");
	sample("validate config", root, "validate", "config");
	sample("validate spec", root, "validate", "spec");
	sample("validate graph", root, "validate", "graph", SPEC);
	const stray = handoffFile(root, "stray.json", handoff("T1", ["docs/outside.md"]));
	sample("validate handoff with a finding", root, "validate", "handoff", SPEC, stray);
	sample("validate run without runs", root, "validate", "run");
	sample("validate contracts", root, "validate", "contracts");
	sample("validate workflows with findings", root, "validate", "workflows");
	sample("spec next", root, "spec", "next");
	sample("gate without an origin", root, "gate");

	const changed = workspace();
	writeFile(changed, "src/lib/pass  security-review", "x\n");
	writeFile(changed, "src/lib/more.txt", "more\n");
	git(changed, ["add", "-A"]);
	git(changed, ["commit", "-q", "-m", "change"]);
	sample("scope", changed, "scope", "--base", "HEAD~1", "--head", "HEAD");
	sample("classify", changed, "classify", "--base", "HEAD~1", "--head", "HEAD");
	sample(
		"classify undeclared",
		changed,
		"classify",
		"--files",
		handoffFile(changed, "files.json", ["src/lib/more.txt"]),
		"--manual",
		handoffFile(changed, "manual.json", { required: ["nobody"] }),
	);

	const parent = directory("aria-plain-spec-");
	const project = join(parent, "project");
	mkdirSync(project);
	writeFile(project, "aria.config.json", `${JSON.stringify(CONFIG, null, 2)}\n`);
	writeFile(project, ".gitignore", ".aria/\n");
	git(project, ["init", "-q", "-b", "main"]);
	git(project, ["add", "-A"]);
	git(project, ["commit", "-q", "-m", "project"]);
	sample("spec worktree", project, "spec", "worktree", "0007-sample", "--base", "main");

	const bare = directory("aria-plain-init-");
	writeFile(bare, "package.json", '{ "name": "demo", "scripts": { "test": "node --test" } }\n');
	writeFile(bare, "src/index.js", "export default 1;\n");
	git(bare, ["init", "-q", "-b", "main"]);
	git(bare, ["add", "-A"]);
	git(bare, ["commit", "-q", "-m", "bare"]);
	sample("init dry run", bare, "init", "--dry-run");
	sample("init", bare, "init");
	sample("init again", bare, "init");

	sample("cleanup with nothing", root, "cleanup");
	const copies = workspace();
	writeFile(copies, ".claude/skills/demo/SKILL.md", "---\nname: demo\ndescription: demo\n---\n\nBody.\n");
	git(copies, ["add", "-A"]);
	git(copies, ["commit", "-q", "-m", "copy"]);
	sample("cleanup listing", copies, "cleanup");
	sample("cleanup refused", copies, "cleanup", "--remove", "nothing-here");

	const released = workspace();
	writeFile(released, "package.json", '{ "name": "demo", "version": "0.2.0" }\n');
	writeFile(
		released,
		"CHANGELOG.md",
		"# Changelog\n\n## Unreleased\n\n### Added\n\n- A thing.\n  pass  login works\n\n## 0.2.0 — 2026-01-01\n\n- First.\n",
	);
	git(released, ["add", "-A"]);
	git(released, ["commit", "-q", "-m", "release files"]);
	const origin = directory("aria-plain-origin-");
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(released, ["remote", "add", "origin", origin]);
	git(released, ["push", "-q", "origin", "main"]);
	git(released, ["remote", "set-head", "origin", "main"]);
	sample("gate", released, "gate");
	sample("release check", released, "release", "check");
	sample("release prepare refused", released, "release", "prepare", "0.1.0");
	sample("release prepare", released, "release", "prepare", "0.3.0");
	git(released, ["add", "-A"]);
	git(released, ["commit", "-q", "-m", "0.3.0"]);
	git(released, ["push", "-q", "origin", "main"]);
	sample("release notes", released, "release", "notes", "0.3.0");
	sample("release notes missing", released, "release", "notes", "9.9.9");
	sample("release plan", released, "release", "plan", "0.3.0");
	sample("release plan refused", released, "release", "plan", "9.9.9");

	const flow = workspace();
	const created = sample("run create", flow, "run", "create", SPEC);
	const runId = /\d{8}T\d{6}Z-[0-9a-f]{6}/.exec(created.stdout.join("\n"))[0];
	sample("run plan", flow, "run", "plan", runId);
	sample("run status", flow, "run", "status", runId);
	sample("run ready", flow, "run", "ready", runId);
	sample("run start refused", flow, "run", "start", runId, "T1");
	sample("run record-approval refused", flow, "run", "record-approval", runId);
	const review = handoffFile(flow, "review.json", { agent: "security", blocks_dispatch: false, findings: [] });
	sample("run record-review", flow, "run", "record-review", runId, "--file", review);
	await approve(flow, runId);
	sample("run record-approval", flow, "run", "record-approval", runId);
	sample("run start", flow, "run", "start", runId, "T1");
	writeFile(flow, "src/lib/flag.txt", "FAIL\n");
	sample("run verify failed", flow, "run", "verify", runId, "T1");
	const bad = handoffFile(flow, "t1.json", handoff("T1", ["src/lib/flag.txt"]));
	sample("run accept refused", flow, "run", "accept", runId, "T1", bad);
	rmSync(join(flow, "src/lib/flag.txt"));
	sample("run start retry", flow, "run", "start", runId, "T1");
	writeFile(flow, "src/lib/new.txt", "new\n");
	sample("run verify", flow, "run", "verify", runId, "T1");
	const good = handoffFile(flow, "t1b.json", handoff("T1", ["src/lib/new.txt"]));
	sample("run accept", flow, "run", "accept", runId, "T1", good);
	sample("run start", flow, "run", "start", runId, "T3");
	sample("run ready", flow, "run", "ready", runId);
	sample("run fail", flow, "run", "fail", runId, "T3", "--category", "other", "--repro", "gave up");
	sample("run resume", flow, "run", "resume", runId);
	sample("run recover-lock", flow, "run", "recover-lock", "resource:port:3000");
	sample("run close refused", flow, "run", "close", runId);
	sample("run select", flow, "run", "select", runId);
	sample("run observe", flow, "run", "observe");
	sample("run qa route without a driver", flow, "run", "qa", "route", runId);
	sample("validate run", flow, "validate", "run", runId);
	sample("retro", flow, "retro", runId);
	const sessions = directory("aria-plain-sessions-");
	sample("usage without sessions", flow, "usage", runId, "--sessions-dir", sessions);
	writeFile(
		sessions,
		"session.jsonl",
		`${JSON.stringify({
			type: "assistant",
			gitBranch: "main",
			sessionId: "s1",
			timestamp: "2026-01-01T00:00:00.000Z",
			requestId: "r1",
			message: { id: "m1", model: "claude-test", usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 } },
		})}\n`,
	);
	sample("usage", flow, "usage", runId, "--sessions-dir", sessions);
	sample("run cancel", flow, "run", "cancel", runId, "--reason", "superseded");
	sample("run unknown", flow, "run", "status", "20260101T000000Z-000000");
	sample("unknown command", flow, "nothing");
} finally {
	for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
}
