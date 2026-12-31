#!/usr/bin/env node
// The `aria` command line. Plan 0001 P3.1: validators, scope and impact
// classification. P3.2: the run commands (`aria run <command>`).
//
// Exit codes: 0 ok, 1 findings or a refused check, 2 usage error (unknown
// command or spec, missing argument, unreadable input).

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { RUN_ID_PATTERN, scrubGitLocationEnv } from "../lib/approval-registry.mjs";
import { CONFIG_FILE, ConfigError, loadConfig, normalizeConfig, releaseFileProblems } from "../lib/config.mjs";
import { buildExecutionGraph, listSpecDirs, resolveSpec } from "../lib/execution-graph.mjs";
import { CleanupError, cleanupCandidates, removeCandidates } from "../lib/cleanup.mjs";
import { ScopeError, changedScope, classifyImpact } from "../lib/impact.mjs";
import {
	TASK_ID_PATTERN,
	acceptCommand,
	cancelCommand,
	closeCommand,
	createCommand,
	failCommand,
	planCommand,
	readyCommand,
	recordApprovalCommand,
	recordReviewCommand,
	recoverLockCommand,
	resumeCommand,
	latestRunId,
	startCommand,
	statusCommand,
	summaryCommand,
	verifyCommand,
	selectCommand,
	observeCommand,
	qaRouteCommand,
	qaStartCommand,
} from "../lib/run-controller.mjs";
import { driveCommand, recordRoundCommand } from "../lib/qa-rounds.mjs";
import { retroJson, retroReport, retroText } from "../lib/retro.mjs";
import { collectUsage, logFiles, renderNotes, renderTable, sessionsDir } from "../lib/token-usage.mjs";
import {
	decorate,
	marked,
	readyLines,
	stateStatus,
	verbatim,
	verdict,
	withText,
} from "../lib/experience/command-output.mjs";
import { renderRunMarkdown } from "../lib/experience/run-markdown.mjs";
import { renderRunStatus } from "../lib/experience/run-status.mjs";
import { readStatusInput, statusLine } from "../lib/experience/status-line.mjs";
import { buildRunView } from "../lib/experience/run-view.mjs";
import { loadStrings } from "../lib/experience/strings.mjs";
import { createSpecWorktree, nextSpecNumber } from "../lib/spec-worktree.mjs";
import { manualGate } from "../lib/push-gate.mjs";
import {
	checkRelease,
	planRelease,
	prepareRelease,
	releaseNotes,
	safeText,
	verifyRelease,
} from "../lib/release.mjs";
import { escapeControl, jsonText } from "../lib/terminal-text.mjs";
import { REQUIRED_WORKFLOWS, workflowProblems } from "../lib/workflow-check.mjs";
import { contractFindings } from "../lib/contracts.mjs";
import { createTheme, detectTerminal, resolveIconSet } from "../lib/experience/terminal.mjs";
import { compareHandoffToDelta, hardenedGit, snapshotTree, treeDelta } from "../lib/run-evidence.mjs";
import {
	DEFECT_CATEGORIES,
	LOCK_KEY_PATTERN,
	activeRuns,
	deadlockProblems,
	readManifest,
	runContract,
	runPath,
	writeJsonAtomic,
} from "../lib/run-state.mjs";
import {
	citationFindings,
	graphFindings,
	handoffOwnershipFindings,
	handoffShapeFindings,
	listRunIds,
	runFindings,
	planPath,
	planRuleFindings,
	snapshotFindings,
	specCategory,
	specFindings,
	specSnapshotFindings,
} from "../lib/validate.mjs";

// A static import of `node:util`, here or in `lib/init.mjs`, makes Node read the
// colour depth while linking, which warns on standard error when NO_COLOR and
// FORCE_COLOR are both set. `aria statusline` must write nothing there (spec
// 0027, R2.7), so neither is imported statically.
const { parseArgs } = process.getBuiltinModule("node:util");
const require = process.getBuiltinModule("node:module").createRequire(import.meta.url);
const initLibrary = () => require("../lib/init.mjs");

const USAGE = `Usage: aria <command> [options]

Commands:
  validate config                       Check ${CONFIG_FILE}
  validate spec [<spec>]                Check one spec, or every spec
  validate graph <spec>                 Check a spec's execution graph
  validate handoff <spec> <file.json>   Check a worker's handoff
           [--base <ref>]               ...and compare it with the real change
  validate run [<run-id>]               Check one run, or every run
  validate contracts                    Check agents, skills, CLAUDE.md and
                                        AGENTS.md, plus contracts.forbidden
  validate workflows                    Check the plugin's workflows and the
                                        repository's .claude/workflows/
  scope --base <ref> --head <ref>       Files and specs a change touches
  classify --base <ref> --head <ref>    Reviews a change requires
           [--files <list.json>]        ...from a JSON list of files instead
           [--manual <reviewers.json>]  ...plus {"required": [...]} from the spec

Specs:
  spec next                             The next spec number no worktree and no
                                        branch uses
  spec worktree <NNNN-slug>             A new worktree and branch spec-<NNNN-slug>
           [--base <ref>]               ...from this ref (default: origin/main,
                                        then main)

Setup:
  init [--dry-run] [--from <file>]      Propose and write aria.config.json, the
       [--replace]                      .aria/ ignore line and agent files; adopts
                                        agents.config.json; --replace overwrites an
                                        existing aria.config.json
  cleanup [--dry-run]                   List the local copies of what the plugin
                                        provides (hooks, skills, agents, scripts)
  cleanup --remove <id>...              Delete the listed assets you confirmed;
                                        git restore brings them back

Gate:
  gate                                  The checks a push must pass: config,
                                        changed specs and graphs, reviewers

Release:
  release check                         Whether the project can be released,
                                        and the version the CHANGELOG implies
  release prepare <version>             Write the version into the version files
                                        and the CHANGELOG, or write nothing
  release notes <version>               A version's CHANGELOG section
  release plan <version>                The question that approves releasing
                                        <version> at the default branch's commit
  release verify <version>              Whether the tag, the version files, the
                                        CHANGELOG and the GitHub release agree
                                        with the approved commit

Status:
  status [<run-id>]                     A run at a glance and its next step
                                        (default: the most recent run)
           [--verbose | --debug]        ...every task, or also digests and paths
           [--markdown]                 ...as Markdown without colour, for the
                                        conversation (not with --json)
  statusline                            One line for Claude Code's status line,
                                        from its JSON on standard input

Retro:
  retro <run-id>                        What a closed run recorded: defects,
                                        retries, unfinished tasks (read-only)

Usage:
  usage <run-id>                        Tokens the run's branch spent, per skill,
                                        agent and workflow (writes usage.json)
           [--sessions-dir <dir>]       ...from this sessions directory
           [--json]                     ...as JSON instead of a table

Run commands (one orchestration run of a spec):
  run create <spec>                     Create a run from the spec's plan
           [--carry <run-id>]           ...keeping the tasks a cancelled or failed
                                        run of the spec accepted and committed
  run plan <run-id>                     Present the plan for the owner's approval
  run status <run-id>                   State, plan digests and approval
  run record-review <run-id> --file <path>
                                        Record the plan's security pre-review
  run record-approval <run-id>          Record the owner's click on the plan
           [--event <event-id>]         ...naming the approval event
  run start <run-id> <task>             Dispatch a ready task
  run verify <run-id> <task>            Run the task's checks on the current tree
  run accept <run-id> <task> <file.json>  Accept the worker's handoff, or refuse it
  run ready <run-id>                    Tasks and which can be dispatched now
  run fail <run-id> <task> --category <c> --repro <case> [--requirement <R#.#>]
                                        Record a failure; the third one blocks
  run resume <run-id>                   Revalidate a run after an interruption
  run recover-lock <key>                Free a lock whose holder is gone
  run cancel <run-id> --reason <text>   End a superseded run
  run close <run-id>                    Every task accepted and committed: ready for review
  run select <run-id> [--pr <n>]        Name the run /loop follows
  run observe [--checks <text>]         One loop tick: work, idle or stop
           [--head <sha>]               ...for this head (default: HEAD)
  run qa start <run-id>                 Open a QA round on a copy of HEAD
  run qa drive <run-id> <step>          Run the approved start, observe or stop
                                        command in the round's copy
  run qa record <run-id> --file <path>  Store the report of the open round
  run qa route <run-id>                 Open a batch for its BUGs, or stop

Options:
  --root <dir>      Repository root (default: the git top level of the
                    current directory)
  --json            Machine-readable output, no colour or decoration
                    (colour follows NO_COLOR, FORCE_COLOR and the terminal)
  -h, --help        Show this help

Exit codes: 0 ok, 1 findings, 2 usage error.`;

class UsageError extends Error {}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function readJsonFile(path, label) {
	let raw;
	try {
		raw = readFileSync(path, "utf8");
	} catch (error) {
		throw new UsageError(`cannot read ${label} "${path}": ${error.code ?? error.message}`);
	}
	try {
		return JSON.parse(raw);
	} catch (error) {
		throw new UsageError(`${label} "${path}" is not valid JSON: ${error.message}`);
	}
}

function specsDirOf(ctx) {
	const dir = join(ctx.root, ctx.config().specs.dir);
	if (!existsSync(dir)) throw new UsageError(`no ${ctx.config().specs.dir}/ directory in ${ctx.root}`);
	return dir;
}

// The graph comes from tasks.md; a draft spec without one has no graph yet.
function graphOf(ctx, name) {
	const specsDir = specsDirOf(ctx);
	if (!existsSync(join(specsDir, name, "tasks.md"))) {
		throw new UsageError(`${name} has no tasks.md yet, so it has no execution graph`);
	}
	return buildExecutionGraph(specsDir, name, ctx.config());
}

function resolveSpecName(ctx, arg) {
	const { name, matches } = resolveSpec(specsDirOf(ctx), arg);
	if (name) return name;
	throw new UsageError(
		matches.length === 0
			? `no spec matches "${arg}" in ${ctx.config().specs.dir}/`
			: `"${arg}" matches several specs: ${matches.join(", ")}`,
	);
}

// Prints findings (and info lines) and returns the exit code.
function report(ctx, { subject, findings, info = [], extra = {} }) {
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify({ ok: findings.length === 0, ...extra, findings, info }));
	} else {
		for (const line of info) ctx.print(marked("info", `  info  ${escapeControl(line)}`));
		for (const line of findings) ctx.print(marked("error", `  fail  ${escapeControl(line)}`));
		ctx.print(verdict(findings.length === 0, `${escapeControl(subject)}: ${plural(findings.length, "finding")}.`));
	}
	return findings.length === 0 ? 0 : 1;
}

// --- Commands ------------------------------------------------------------------

function validateConfig(ctx) {
	const config = ctx.config();
	const releaseProblems = releaseFileProblems(ctx.root, config);
	if (releaseProblems.length > 0) throw new ConfigError(releaseProblems);
	const agents = Object.values(config.agents);
	const writers = agents.filter((agent) => agent.mode === "write").length;
	const summary = {
		agents: agents.length,
		writeAgents: writers,
		readOnlyAgents: agents.length - writers,
		impactRules: config.impactRules.length,
		specsDir: config.specs.dir,
		locale: config.locale,
	};
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify({ ok: true, file: CONFIG_FILE, summary }));
	} else {
		ctx.print(
			marked(
				"success",
				`${CONFIG_FILE} is valid: ${plural(summary.agents, "agent")} ` +
					`(${summary.writeAgents} write, ${summary.readOnlyAgents} read-only), ` +
					`${plural(summary.impactRules, "impact rule")}, specs in ${summary.specsDir}/, ` +
					`locale ${summary.locale}.`,
			),
		);
	}
	return 0;
}

function validateSpec(ctx, [arg]) {
	const specsDir = specsDirOf(ctx);
	const names = arg ? [resolveSpecName(ctx, arg)] : listSpecDirs(specsDir);
	const findings = [];
	const info = [];
	for (const name of names) {
		for (const result of [specFindings(specsDir, name), specSnapshotFindings(specsDir, name, ctx.config())]) {
			findings.push(...result.findings);
			info.push(...result.info);
		}
	}
	return report(ctx, { subject: plural(names.length, "spec"), findings, info, extra: { specs: names } });
}

// The plan deadlock rule (spec 0009, R1). A missing dependency or a cycle is
// already a finding of `graphFindings`; the rule is skipped then, so it never
// walks a graph that is not one.
function deadlockFindings(graph) {
	const ids = new Set(graph.tasks.map((task) => task.id));
	if (graph.tasks.some((task) => task.depends_on.some((dependency) => !ids.has(dependency)))) return [];
	return deadlockProblems(graph.tasks);
}

function validateGraph(ctx, [arg]) {
	const name = resolveSpecName(ctx, arg);
	const specsDir = specsDirOf(ctx);
	const category = specCategory(specsDir, name);
	if (category === "Superseded") {
		const info = [`${name}: Status Superseded; graph not checked`];
		return report(ctx, { subject: name, findings: [], info, extra: { spec: name, tasks: 0 } });
	}
	const graph = graphOf(ctx, name);
	const snapshot = snapshotFindings(graph, category);
	const plan = planRuleFindings(graph, category, planPath(ctx.config(), name));
	const findings = [...graphFindings(graph, ctx.config()), ...deadlockFindings(graph), ...snapshot.findings, ...plan.findings];
	return report(ctx, {
		subject: `${name}, ${plural(graph.tasks.length, "task")}`,
		findings,
		info: [...snapshot.info, ...plan.info],
		extra: { spec: name, tasks: graph.tasks.length },
	});
}

// The tree of `--base` when given, else of `HEAD`; null in a repository with no
// commit.
function readTree(ctx) {
	const { base } = ctx.options;
	try {
		return hardenedGit(ctx.root, ["rev-parse", "--verify", `${base ?? "HEAD"}^{tree}`]).trim();
	} catch {
		if (base) throw new UsageError(`--base "${base}" is not a commit or tree`);
		return null;
	}
}

function validateHandoff(ctx, [arg, file]) {
	const name = resolveSpecName(ctx, arg);
	const handoff = readJsonFile(resolve(file), "handoff");
	const graph = graphOf(ctx, name);
	const findings = handoffShapeFindings(handoff);
	if (typeof handoff === "object" && handoff !== null && !Array.isArray(handoff)) {
		findings.push(...handoffOwnershipFindings(handoff, graph));
		const task = graph.tasks.find((candidate) => candidate.id === handoff.task);
		if (ctx.options.base && task) {
			const delta = treeDelta(ctx.root, readTree(ctx), snapshotTree(ctx.root));
			findings.push(...compareHandoffToDelta(handoff, delta, task));
		}
		// Spec 0031 (R3.2): whatever the status.
		if (Array.isArray(handoff.findings) && handoff.findings.some((item) => item?.bucket === "INTENDED")) {
			const read = { tree: readTree(ctx), specsDir: ctx.config().specs.dir, spec: name };
			findings.push(...citationFindings(ctx.root, handoff, read));
		}
	}
	return report(ctx, { subject: file, findings, extra: { spec: name, task: handoff?.task ?? null } });
}

function validateRun(ctx, [runId]) {
	const runIds = runId ? [runId] : listRunIds(ctx.root);
	const findings = runIds.flatMap((id) => runFindings(ctx.root, id).map((finding) => `${id}: ${finding}`));
	return report(ctx, { subject: plural(runIds.length, "run"), findings, extra: { runs: runIds } });
}

// The files that instruct the agents. The config is optional here: without
// one, only the checks that need no project rule run (the plugin itself).
function validateContracts(ctx) {
	const config = existsSync(join(ctx.root, CONFIG_FILE)) ? ctx.config() : normalizeConfig({ version: 1, agents: {} });
	const found = contractFindings(ctx.root, config, { pluginRoot: ctx.env.pluginRoot });
	const findings = found.map(({ file, line, message }) => `${file}${line ? `:${line}` : ""}: ${message}`);
	return report(ctx, { subject: plural(found.files.length, "file"), findings, extra: { files: found.files } });
}

// The plugin's workflows (the required set must be there) and the
// repository's own `.claude/workflows/`.
function validateWorkflows(ctx) {
	const sources = [];
	const pluginDir = join(ctx.env.pluginRoot, "workflows");
	const shipped = new Set(REQUIRED_WORKFLOWS);
	for (const file of existsSync(pluginDir) ? readdirSync(pluginDir) : []) {
		if (file.endsWith(".js")) shipped.add(file.slice(0, -3));
	}
	for (const name of [...shipped].sort()) sources.push([`workflows/${name}.js`, name, join(pluginDir, `${name}.js`)]);
	const ownDir = join(ctx.root, ".claude", "workflows");
	for (const file of existsSync(ownDir) ? readdirSync(ownDir).sort() : []) {
		if (file.endsWith(".js")) sources.push([`.claude/workflows/${file}`, file.slice(0, -3), join(ownDir, file)]);
	}
	const workflows = {};
	for (const [label, name, path] of sources) {
		workflows[label] = existsSync(path) ? workflowProblems(name, readFileSync(path, "utf8")) : ["file missing"];
	}
	const findings = Object.entries(workflows).flatMap(([label, problems]) => problems.map((problem) => `${label}: ${problem}`));
	return report(ctx, { subject: plural(sources.length, "workflow"), findings, extra: { workflows } });
}

function scope(ctx) {
	const result = changedScope(ctx.root, ctx.options, ctx.config());
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify(result));
	} else {
		for (const file of result.files) ctx.print(`  ${file}`);
		ctx.print(
			marked(
				"success",
				`${plural(result.files.length, "file")} changed since ${result.base.slice(0, 12)}` +
					`; specs: ${result.specs.join(", ") || "none"}` +
					`; governance files changed: ${result.governanceChanged ? "yes" : "no"}.`,
			),
		);
	}
	return 0;
}

function classify(ctx) {
	const { files: filesPath, manual: manualPath } = ctx.options;
	let files;
	if (filesPath) {
		files = readJsonFile(resolve(filesPath), "--files");
		if (!Array.isArray(files) || files.some((file) => typeof file !== "string")) {
			throw new UsageError("--files must hold a JSON array of strings");
		}
	} else {
		files = changedScope(ctx.root, ctx.options, ctx.config()).files;
	}
	let manual = [];
	if (manualPath) {
		manual = readJsonFile(resolve(manualPath), "--manual")?.required;
		if (!Array.isArray(manual) || manual.some((agent) => typeof agent !== "string")) {
			throw new UsageError('--manual must hold {"required": ["agent", ...]}');
		}
	}
	const result = classifyImpact(files, ctx.config(), manual);
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify(result));
	} else {
		for (const reason of result.reasons) {
			const where = reason.files.length > 0 ? `: ${reason.files.join(", ")}` : "";
			ctx.print(`  ${reason.agent} (${reason.rule})${where}`);
		}
		const required = `required: ${result.required.join(", ") || "none"}; recommended: ${result.recommended.join(", ") || "none"}.`;
		if (result.undeclared.length > 0) {
			ctx.print(required);
			ctx.print(marked("error", `not declared in ${CONFIG_FILE}: ${result.undeclared.join(", ")}.`));
		} else {
			ctx.print(marked("success", required));
		}
	}
	// A required reviewer that cannot be dispatched blocks the change.
	return result.undeclared.length === 0 ? 0 : 1;
}

// --- Run commands ----------------------------------------------------------------

const list = (items) => (items.length > 0 ? items.join(", ") : "none");

// A refusal by the run contract (an Error from the controller) exits 1 with
// its message; usage and config errors keep their own handling in `main`.
function runCommand(ctx, execute, render) {
	let result;
	try {
		result = execute();
	} catch (error) {
		if (error instanceof UsageError || error instanceof ConfigError) throw error;
		// The message may quote a run file's values (a manifest's state): a
		// control sequence in them is shown escaped, never run (#52).
		if (ctx.json) {
			ctx.out.stdout(jsonText({ ok: false, error: error.message, problems: error.problems }));
		} else {
			ctx.printError(marked("error", `aria ${ctx.command}: ${escapeControl(error.message)}`));
			for (const problem of error.problems ?? []) ctx.out.stderr(`  - ${escapeControl(problem)}`);
		}
		return 1;
	}
	if (ctx.json) ctx.out.stdout(JSON.stringify(result));
	else for (const line of render(result)) ctx.print(line);
	return result.ok === false ? 1 : 0;
}

// An approval and a cancellation only act on the repository the command runs
// in: `--root` pointing anywhere else is refused.
function requireOwnCheckout(ctx) {
	if (realpathSync(ctx.root) !== realpathSync(gitTopLevel(ctx.cwd))) {
		throw new Error(`--root points at another repository; ${ctx.command} only acts on the one of the current directory`);
	}
}

function checkLines(results) {
	const lines = [];
	for (const result of results) {
		lines.push(verdict(result.passed, `  ${result.passed ? "pass" : "fail"}  ${result.command}`));
		if (!result.passed) {
			if (result.error) lines.push(`        ${result.error}`);
			for (const line of (result.output_tail ?? "").split("\n").filter(Boolean)) lines.push(`        ${line}`);
		}
	}
	return lines;
}

function runCreate(ctx, [arg]) {
	const spec = resolveSpecName(ctx, arg);
	return runCommand(ctx, () => createCommand(ctx.root, { spec, carry: ctx.options.carry }), ({ run, carried }) => [
		marked("success", `Run ${run.run_id} created for ${run.spec}: ${run.state}.`),
		...carried.map((entry) => `Carried ${entry.task} from run ${entry.source_run}.`),
		`Next: aria run plan ${run.run_id}`,
	]);
}

// What the owner must see of the guard rails before approving (spec 0031).
function guardRailLines(plan) {
	const exempt = plan.tasks.filter((task) => task.allows_shortcuts);
	return [
		...(exempt.length > 0
			? [
					"Shortcuts allowed (accept refuses none in these paths):",
					...exempt.map((task) => `  ${task.id}: ${escapeControl(task.allows_shortcuts.join(", "))}`),
				]
			: []),
		...(plan.shortcuts === "off" ? ["guardRails.shortcuts: off"] : []),
		...(plan.close_build !== undefined ? [`run.closeBuild: ${escapeControl(plan.close_build)}`] : []),
	];
}

// The QA driver as the owner reads it before approving (spec 0032, R1.7).
function qaPlanLines(qa) {
	if (!qa) return [];
	const section = (title, items) => (items.length > 0 ? [`${title}:`, ...items.map((item) => `  ${escapeControl(item)}`)] : []);
	return [
		"QA driver:",
		...section("Steps", Object.entries(qa.steps).map(([name, command]) => `${name}: ${command}`)),
		...section("Browser tools", qa.browser_tools),
		...(qa.browser_tools.length > 0 ? [qa.notice] : []),
		...section("Hosts (besides loopback)", qa.hosts),
		...section("Scenarios", qa.scenarios.map(({ id, criterion, expected }) => `${id} ${criterion}: ${expected}`)),
		...section("Not observable", qa.not_observable.map(({ criterion, reason }) => `${criterion}: ${reason}`)),
		`QA test task: ${qa.test_task}; QA fix tasks: ${list(qa.fix_tasks)}`,
	];
}

// The state on a task's line in `run plan`, read without writing anything; a
// task with no state file is pending.
function planTaskState(root, runId, taskId) {
	try {
		return JSON.parse(readFileSync(join(runPath(root, runId), "tasks", `${taskId}.json`), "utf8")).state;
	} catch {
		return "pending";
	}
}

function runPlan(ctx, [runId]) {
	return runCommand(ctx, () => planCommand(ctx.root, { runId }), (plan) => [
		...plan.tasks.map((task) =>
			marked(
				stateStatus(planTaskState(ctx.root, runId, task.id)),
				`  ${task.id}  ${task.owner}  depends on: ${list(task.depends_on)}  paths: ${list(task.allowed_paths)}${task.dormant ? "  (dormant until a QA batch opens it)" : ""}`,
			),
		),
		...qaPlanLines(plan.qa),
		...plan.carried.map((entry) => `  carried ${entry.task} from run ${entry.source_run} (tree ${entry.end_tree})`),
		...guardRailLines(plan),
		marked("success", `Run ${runId} (${plan.spec}): ${plan.state}, approval prefix ${plan.approval_prefix}.`),
		verbatim(
			`Ask the owner with AskUserQuestion, exactly: header "${plan.approval_question.header}", question "${plan.approval_question.question}", options ${plan.approval_question.options.map((option) => `"${option.label}" (${option.description})`).join(" and ")}. Use --json for the exact object.`,
		),
		verbatim(`Only their click approves; then run "aria run record-approval ${runId}".`),
	]);
}

function runStatus(ctx, [runId]) {
	return runCommand(ctx, () => statusCommand(ctx.root, { runId }), (status) => {
		const lines = [`Run ${runId} (${status.spec}): ${status.state}`];
		if (!status.approval) lines.push(marked("pending", "approval: none"));
		else if (status.approval.valid) lines.push(marked("success", `approval: valid (event ${status.approval.event_id})`));
		else lines.push(marked("error", `approval: not valid — ${status.approval.reasons.join("; ")}`));
		if (status.plan_digest_current !== status.plan_digest_recorded) {
			lines.push(marked("error", "plan: changed since it was last recorded; present it again"));
		}
		if (status.invalid_event_lines > 0) {
			lines.push(marked("error", `events: ${plural(status.invalid_event_lines, "unreadable line")}`));
		}
		if (status.dormant?.length > 0) lines.push(`dormant QA tasks: ${list(status.dormant)}`);
		return lines;
	});
}

function runRecordApproval(ctx, [runId]) {
	return runCommand(
		ctx,
		() => {
			requireOwnCheckout(ctx);
			return recordApprovalCommand(ctx.root, { runId, eventId: ctx.options.event }, ctx.env);
		},
		(result) => [marked("success", `Run ${runId}: ${result.state} (event ${result.approval.event_id}).`)],
	);
}

function runRecordReview(ctx, [runId]) {
	const file = resolve(ctx.cwd, ctx.options.file);
	return runCommand(ctx, () => recordReviewCommand(ctx.root, { runId, file }), (result) => [
		verdict(
			!result.blocks_dispatch,
			`Run ${runId}: security pre-review recorded for plan ${result.plan_digest.slice(0, 12)}` +
				`${result.blocks_dispatch ? "; it blocks dispatch" : ""}.`,
		),
	]);
}

function runStart(ctx, [runId, taskId]) {
	return runCommand(ctx, () => startCommand(ctx.root, { runId, taskId }), (result) => [
		marked("success", `${taskId} started in run ${runId}, attempt ${result.attempt}.`),
	]);
}

function runVerify(ctx, [runId, taskId]) {
	return runCommand(ctx, () => verifyCommand(ctx.root, { runId, taskId }), (result) => [
		...checkLines(result.results),
		verdict(result.passed, `${taskId}: verification ${result.passed ? "passed" : "failed"}.`),
	]);
}

function runAccept(ctx, [runId, taskId, file]) {
	const handoff = readJsonFile(resolve(ctx.cwd, file), "handoff");
	if (typeof handoff !== "object" || handoff === null || Array.isArray(handoff)) {
		throw new UsageError(`handoff "${file}" must hold a JSON object`);
	}
	return runCommand(ctx, () => acceptCommand(ctx.root, { runId, taskId, handoff }), (result) => {
		const lines = [
			// A file name reaches both: its control characters are shown, never run
			// (spec 0031, R1.14). Escaping twice changes nothing.
			...result.delta.map((path) => `  changed  ${escapeControl(path)}`),
			...result.findings.map((finding) => marked("error", `  fail  ${escapeControl(finding)}`)),
			...checkLines((result.verification?.results ?? []).filter((check) => !check.passed)),
		];
		if (result.ok) lines.push(marked("success", `${taskId} accepted: ${plural(result.delta.length, "file")} changed.`));
		else {
			lines.push(
				marked(
					"error",
					`${taskId} refused: ${plural(result.findings.length, "finding")}; ` +
						`${result.routing.decision}: ${result.routing.reason}.`,
				),
			);
		}
		return lines;
	});
}

// In a terminal the tasks say "can start" and "waits for" (spec 0027, R11.4).
function runReady(ctx, [runId]) {
	return runCommand(ctx, () => readyCommand(ctx.root, { runId }), (result) =>
		ctx.decorated
			? readyLines(result, loadStrings(ctx.presentationConfig()?.locale).words)
			: [
					...result.tasks.map((task) => {
						const why = [...task.blockers, ...task.conflicts];
						if (task.defect_blocked) why.push("attempt limit reached");
						return `  ${task.id}  ${task.state}${why.length > 0 ? `  (blocked: ${why.join("; ")})` : ""}`;
					}),
					`Run ${runId}: ${result.state}; dispatchable: ${list(result.dispatchable)}.`,
				],
	);
}

function runSelect(ctx, [runId]) {
	const pr = ctx.options.pr === undefined ? null : Number(ctx.options.pr);
	return runCommand(ctx, () => selectCommand(ctx.root, { runId, pr }), ({ target }) => [
		marked(
			"success",
			`The loop follows run ${target.run_id} (spec ${target.spec}, branch ${target.branch}${target.pr ? `, PR #${target.pr}` : ""}).`,
		),
	]);
}

function runObserve(ctx) {
	const { head = null, checks = "unknown" } = ctx.options;
	return runCommand(ctx, () => observeCommand(ctx.root, { head, checks, pluginRoot: ctx.env.pluginRoot }), (result) => [
		marked("success", `${result.action}: ${result.reason}`),
		...(result.dispatchable?.length > 0 ? [`Dispatchable: ${list(result.dispatchable)}.`] : []),
	]);
}

function runFail(ctx, [runId, taskId]) {
	const { category, repro: reproduction, requirement } = ctx.options;
	return runCommand(
		ctx,
		() => failCommand(ctx.root, { runId, taskId, category, reproduction, requirement }),
		({ routing }) => [marked("error", `${taskId} failed in run ${runId}: ${routing.decision} (${routing.reason}).`)],
	);
}

function runResume(ctx, [runId]) {
	return runCommand(ctx, () => resumeCommand(ctx.root, { runId }), (result) => {
		if (!result.ok) return [marked("error", `Run ${runId} not resumed: ${result.reason}`)];
		const lines = [
			...result.tasks.map((task) => marked(stateStatus(task.state), `  ${task.id}  ${task.state}`)),
			marked("success", `Run ${runId} resumed: ${result.state}.`),
		];
		if (!result.approval.valid) lines.push(marked("error", `approval: not valid — ${result.approval.reasons.join("; ")}`));
		return lines;
	});
}

function runRecoverLock(ctx, [key]) {
	return runCommand(ctx, () => recoverLockCommand(ctx.root, { key }), (result) => [
		verdict(result.recovered, `Lock ${key} ${result.recovered ? "recovered" : "not recovered"}: ${result.reason}.`),
	]);
}

function runCancel(ctx, [runId]) {
	const reason = ctx.options.reason.trim();
	if (!reason) throw new UsageError("run cancel: --reason must not be empty");
	return runCommand(
		ctx,
		() => {
			requireOwnCheckout(ctx);
			return cancelCommand(ctx.root, { runId, reason });
		},
		(result) => {
			if (!result.ok) return [marked("error", `Run ${runId} not cancelled: ${result.reason}.`)];
			return [
				marked("success", `Run ${runId} cancelled.`),
				`released locks: ${list(result.released)}`,
				`tasks now unknown: ${list(result.unknown_tasks)}`,
				...Object.entries(result.unaccepted_paths).map(
					([task, paths]) => `  ${task} left unaccepted: ${paths === null ? "unknown" : list(paths)}`,
				),
				...cleanupLines(result.qa_cleanup),
			];
		},
	);
}

// After the final review: every task accepted, the change committed.
function runClose(ctx, [runId]) {
	return runCommand(
		ctx,
		() => closeCommand(ctx.root, { runId }),
		(result) =>
			result.ok
				? [
						marked("success", `Run ${runId} is ready for review.`),
						...(result.shortcuts === null
							? [`The shortcut list is not available: ${escapeControl(result.shortcuts_error)}`]
							: []),
						...(result.shortcuts?.length > 0 ? ["Shortcuts added (listed, not refused):"] : []),
						...(result.shortcuts ?? []).map((entry) => `  ${entry.path}:${entry.line} ${entry.rule}`),
						...qaCloseLines(result),
					]
				: [
						marked("error", `Run ${runId} not closed: ${result.reason}.`),
						...(result.uncommitted ?? []).map((path) => `  uncommitted: ${path}`),
						...(result.findings ?? []).map((finding) => marked("error", `  fail  ${escapeControl(finding)}`)),
						...(result.failed ?? []).map((check) =>
							marked(
								"error",
								escapeControl(`  failed  ${check.layer}: ${check.command ?? "no command"} (exit ${check.exit_code ?? "none"})`),
							),
						),
					],
	);
}

// --- QA rounds (spec 0032) --------------------------------------------------------

// What a round left running or on disk.
function cleanupLines(problems) {
	return (problems ?? []).map((problem) => `  left behind: ${escapeControl(problem)}`);
}

// Spec 0032 (R4.4, R4.5).
function qaCloseLines({ qa, qa_note: note }) {
	if (!qa) return note ? [note] : [];
	return [
		`QA rounds that counted: ${list(qa.rounds)}.`,
		...qa.listed.map((entry) =>
			escapeControl(
				`  ${entry.bucket}  ${entry.id}  ${entry.scenario}  round ${entry.round}  ${entry.observed}${entry.citation ? ` (citation ${entry.citation})` : ""}`,
			),
		),
		qa.note,
	];
}

// The four commands write run state or run the plan's commands, so they only
// act on the repository they run in.
function qaCommand(ctx, execute, render) {
	return runCommand(
		ctx,
		() => {
			requireOwnCheckout(ctx);
			return execute();
		},
		render,
	);
}

function runQaStart(ctx, [runId]) {
	return qaCommand(ctx, () => qaStartCommand(ctx.root, { runId }), (result) => [
		...cleanupLines(result.cleanup),
		marked("success", `Round ${result.round} of run ${runId} is open on tree ${result.tree}; the copy is ${escapeControl(result.copy)}.`),
		...(result.token_limit
			? [
					`qa.tokenLimit is ${result.token_limit.limit}${result.token_limit.counted ? "" : "; the tokens cannot be counted now, and no further round opens while they cannot"}.`,
				]
			: []),
	]);
}

function runQaDrive(ctx, [runId, step]) {
	return qaCommand(ctx, () => driveCommand(ctx.root, { runId, step }), (result) => [
		...result.output.split("\n").filter(Boolean),
		verdict(
			result.exit_code === undefined || result.exit_code === 0,
			`Step ${result.step} of round ${result.round}: ${result.exit_code === undefined ? "started" : `exit ${result.exit_code ?? "none"}`}.`,
		),
	]);
}

function runQaRecord(ctx, [runId]) {
	const file = resolve(ctx.cwd, ctx.options.file);
	return qaCommand(ctx, () => recordRoundCommand(ctx.root, { runId, file }), (result) => [
		...result.findings.map((finding) => `  ${finding.bucket}  ${finding.id}  ${finding.scenario}`),
		`new: ${list(result.new)}`,
		`repeated: ${list(result.repeated)}`,
		`resolved: ${list(result.resolved)}`,
		...cleanupLines(result.cleanup),
		verdict(
			result.clean,
			`Round ${result.round} of run ${runId} recorded: ${result.clean ? "clean" : "not clean"}; tokens so far: ${result.tokens ?? "not counted"}.`,
		),
	]);
}

function runQaRoute(ctx, [runId]) {
	return qaCommand(ctx, () => qaRouteCommand(ctx.root, { runId }), (result) =>
		result.opened
			? [
					...result.findings.map((finding) => `  ${finding.id}  ${finding.scenario}  ${finding.task}`),
					marked("success", `Batch ${result.batch} of run ${runId} is open: ${list(result.tasks)}.`),
				]
			: [marked("error", `The loop stops: ${escapeControl(result.stop)}.`), `Open findings: ${list(result.open)}.`],
	);
}

// --- Specs -------------------------------------------------------------------------

function specNext(ctx) {
	return runCommand(ctx, () => ({ next: nextSpecNumber(ctx.root, ctx.config()) }), ({ next }) => [marked("success", next)]);
}

// Creates a branch and a directory, so only for the current directory's checkout.
function specWorktree(ctx, [name]) {
	return runCommand(
		ctx,
		() => {
			requireOwnCheckout(ctx);
			return createSpecWorktree(ctx.root, name, { config: ctx.config(), base: ctx.options.base });
		},
		({ path, branch, base }) => [
			marked("success", escapeControl(`Worktree ${path} on branch ${branch}, from ${base}.`)),
			"Write the spec from a session opened there.",
		],
	);
}

// --- Gate --------------------------------------------------------------------------

// The push gate's checks, by hand, on the worktree of the current directory.
function gateCommand(ctx) {
	const result = manualGate({ cwd: ctx.root });
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify(result));
	} else {
		for (const check of result.checks) ctx.print(marked("success", `  pass  ${check}`));
		if (result.allow) ctx.print(marked("success", `gate: ${plural(result.checks.length, "check")} passed.`));
		else ctx.printError(marked("error", result.message));
	}
	return result.allow ? 0 : 1;
}

// --- Release -----------------------------------------------------------------------

// Text from the repository's files is escaped on the way out, in both forms.
function releaseCommand(ctx, execute, render) {
	let result;
	try {
		result = execute(ctx.config());
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		if (ctx.json) ctx.out.stdout(jsonText({ ok: false, file: CONFIG_FILE, problems: error.problems }));
		else ctx.printError(marked("error", safeText(error.message)));
		return 1;
	}
	if (ctx.json) ctx.out.stdout(jsonText(result));
	else for (const line of render(result)) ctx.print(withText(line, safeText));
	return result.ok ? 0 : 1;
}

const failLines = (findings) => findings.map((finding) => marked("error", `  fail  ${finding}`));

function releaseCheck(ctx) {
	return releaseCommand(
		ctx,
		(config) => checkRelease(ctx.root, config),
		(result) => [
			...(result.current === null ? [] : [`current version: ${result.current}`]),
			...(result.proposed === null ? [] : [`proposed bump: ${result.bump}`, `proposed version: ${result.proposed}`]),
			...failLines(result.findings),
			verdict(result.findings.length === 0, `release check: ${plural(result.findings.length, "finding")}.`),
		],
	);
}

function releasePrepare(ctx, [version]) {
	return releaseCommand(
		ctx,
		(config) => prepareRelease(ctx.root, config, version),
		(result) =>
			result.ok
				? [marked("success", `Prepared ${result.version} (${result.date}): wrote ${list(result.files)}.`)]
				: [...failLines(result.findings), marked("error", "release prepare: refused.")],
	);
}

function releaseNotesCommand(ctx, [version]) {
	return releaseCommand(
		ctx,
		(config) => releaseNotes(ctx.root, config, version),
		(result) => (result.ok ? [result.notes] : failLines(result.findings)),
	);
}

// The config is read at the commit being released, never from the working tree
// (spec 0002, R1.6).
function releasePlan(ctx, [version]) {
	const result = planRelease(ctx.root, version);
	if (ctx.json) ctx.out.stdout(jsonText(result));
	else if (!result.ok) {
		for (const line of [...failLines(result.findings), marked("error", "release plan: refused.")]) ctx.print(withText(line, safeText));
	} else {
		const { header, question, options } = result.approval_question;
		const choices = options.map((option) => `"${option.label}" (${option.description})`).join(" and ");
		for (const line of [
			marked("success", `Release ${result.version} at commit ${result.commit}, tag ${result.tag}.`),
			verbatim(
				`Ask the owner with AskUserQuestion, exactly: header "${header}", question "${question}", options ${choices}. Use --json for the exact object.`,
			),
			verbatim(`Only their click approves; then run: git push origin ${result.commit}:refs/tags/${result.tag}`),
		]) {
			ctx.print(withText(line, safeText));
		}
	}
	return result.ok ? 0 : 1;
}

// Like `plan`, never the working tree's config (spec 0003, R1.6). The user's git
// config variables, dropped with the location ones, count for gh's default
// repository (R1.9).
function releaseVerify(ctx, [version]) {
	const result = verifyRelease(ctx.root, version, { ...process.env, ...ctx.env.gitConfig });
	if (ctx.json) ctx.out.stdout(jsonText(result));
	else {
		const summary = verdict(result.findings.length === 0, `release verify: ${plural(result.findings.length, "finding")}.`);
		for (const line of [...failLines(result.findings), summary]) {
			ctx.print(withText(line, safeText));
		}
	}
	return result.ok ? 0 : 1;
}

// --- Init --------------------------------------------------------------------------

// A --from config's agent names stay named in its problems (R3.4), so a
// control sequence in a name is shown escaped, never run (#64).
function refuseInit(ctx, problems) {
	if (ctx.json) ctx.out.stdout(jsonText({ ok: false, problems }));
	else {
		ctx.printError(
			marked("error", `aria init: nothing was written:\n${problems.map((problem) => `  - ${escapeControl(problem)}`).join("\n")}`),
		);
	}
	return 1;
}

function failInitWrite(ctx, error) {
	const problems = [initLibrary().initWriteProblem(error)];
	if (ctx.json) {
		ctx.out.stdout(JSON.stringify({ ok: false, problems, written: error.written }));
		return 1;
	}
	const written =
		error.written.length > 0
			? `\n  written before the failure:\n${error.written.map((path) => `    ${path}`).join("\n")}`
			: "";
	ctx.printError(marked("error", `aria init: ${problems[0]}${written}`));
	return 1;
}

// Only the digits of the parser's position, never its message (R3.1, R3.2).
function jsonPosition(error) {
	const match = /position (\d+)/.exec(String(error?.message));
	return match ? ` (at position ${match[1]})` : "";
}

// True for any entry, a dangling symbolic link included.
function hasEntry(path) {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

function init(ctx) {
	const { InitWriteError, adoptConfig, inferConfig, planInit, redactProblems, writeInit } = initLibrary();
	let top;
	try {
		top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
			cwd: ctx.root,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return refuseInit(ctx, [`${ctx.root} is not inside a git repository`]);
	}
	const replace = ctx.options.replace === true;
	const dryRun = ctx.options["dry-run"] === true;
	if (replace && dryRun) return refuseInit(ctx, ["--dry-run and --replace cannot be used together"]);
	if (replace) {
		try {
			requireOwnCheckout(ctx);
		} catch (error) {
			return refuseInit(ctx, [error.message]);
		}
	}
	let config;
	let warnings = [];
	let source = "inferred";
	if (ctx.options.from !== undefined) {
		source = "from";
		let raw;
		try {
			raw = readFileSync(resolve(ctx.cwd, ctx.options.from), "utf8");
		} catch (error) {
			return refuseInit(ctx, [`cannot read --from file "${ctx.options.from}": ${error.code ?? error.message}`]);
		}
		try {
			config = JSON.parse(raw);
		} catch (error) {
			return refuseInit(ctx, [`--from file "${ctx.options.from}" is not valid JSON${jsonPosition(error)}`]);
		}
	} else if (hasEntry(join(top, "agents.config.json"))) {
		source = "agents.config.json";
		const path = join(top, "agents.config.json");
		let raw;
		try {
			if (!lstatSync(path).isFile()) return refuseInit(ctx, ["agents.config.json is not a regular file"]);
			raw = readFileSync(path, "utf8");
		} catch (error) {
			return refuseInit(ctx, [`cannot read agents.config.json: ${error.code ?? error.message}`]);
		}
		let imported;
		try {
			imported = JSON.parse(raw);
		} catch (error) {
			return refuseInit(ctx, [`agents.config.json is not valid JSON${jsonPosition(error)}`]);
		}
		if (typeof imported !== "object" || imported === null || Array.isArray(imported)) {
			return refuseInit(ctx, ["agents.config.json must be a JSON object"]);
		}
		({ config, warnings } = adoptConfig(imported));
	} else {
		({ config, warnings } = inferConfig(top));
	}
	const plan = planInit(top, config, warnings, {
		replace: replace || dryRun,
		skipAgentFiles: source === "agents.config.json",
	});
	if (plan.problems.length > 0) {
		return refuseInit(ctx, source !== "inferred" ? redactProblems(plan.problems, config) : plan.problems);
	}
	config = plan.config;
	const files = plan.files.map(({ path, action }) => ({ path, action }));
	if (replace && files.some((file) => file.action === "replace")) {
		const active = activeRuns(top);
		if (active.length > 0) {
			return refuseInit(
				ctx,
				active.map(
					(entry) =>
						`run ${entry.run_id} is ${entry.state ?? "unreadable (no manifest, or one that does not parse)"} in ${entry.worktree}; --replace waits for it to finish or be cancelled`,
				),
			);
		}
	}
	if (!dryRun) {
		try {
			writeInit(top, plan);
		} catch (error) {
			if (error instanceof InitWriteError) return failInitWrite(ctx, error);
			throw error;
		}
	}
	if (ctx.json) {
		const payload = { ok: true, source, config, files };
		if (plan.changes) payload.changes = plan.changes;
		payload.warnings = warnings;
		ctx.out.stdout(jsonText(payload));
		return 0;
	}
	const written = !dryRun;
	if (!written) ctx.out.stdout(escapeControl(`Proposed ${CONFIG_FILE}:\n${JSON.stringify(config, null, 2)}`));
	ctx.print(marked("success", written ? "Wrote:" : "Would write:"));
	for (const file of files) ctx.print(`  ${file.action.padEnd(7)} ${file.path}`);
	if (plan.changes) {
		const { added, removed, changed, impactRules } = plan.changes;
		ctx.out.stdout(
			escapeControl(
				`Changes: agents +${added.length} -${removed.length} ~${changed.length}; impact rules ${impactRules.before} -> ${impactRules.after} (+${impactRules.added.length} -${impactRules.removed.length} ~${impactRules.changed.length})`,
			),
		);
	}
	for (const warning of warnings) ctx.print(marked("warning", escapeControl(`  warn  ${warning}`)));
	return 0;
}

// --- Cleanup -----------------------------------------------------------------------

const CLEANUP_GROUPS = ["hooks", "skills", "agents", "workflows", "scripts", "other"];

function refuseCleanup(ctx, problems) {
	if (ctx.json) {
		ctx.out.stdout(jsonText({ ok: false, problems }));
	} else {
		ctx.printError(
			marked("error", `aria cleanup: nothing was changed:\n${problems.map((problem) => `  - ${escapeControl(problem)}`).join("\n")}`),
		);
	}
	return 1;
}

function cleanup(ctx, ids) {
	const removing = ctx.options.remove === true;
	if (removing && ids.length === 0) throw new UsageError("cleanup: --remove needs at least one id");
	if (removing && ctx.options["dry-run"] === true) {
		throw new UsageError("cleanup: --dry-run and --remove cannot be used together");
	}
	if (!removing && ids.length > 0) throw new UsageError(`cleanup: unexpected argument "${ids[0]}"`);
	const pluginRoot = ctx.env.pluginRoot;
	try {
		if (!removing) {
			const listing = cleanupCandidates(ctx.root, { pluginRoot });
			if (ctx.json) {
				ctx.out.stdout(jsonText({ ok: true, ...listing }));
				return 0;
			}
			printCleanupListing(ctx, listing);
			return 0;
		}
		try {
			requireOwnCheckout(ctx);
		} catch (error) {
			return refuseCleanup(ctx, [error.message]);
		}
		const result = removeCandidates(ctx.root, ids, { pluginRoot });
		if (result.ok === false && result.removed === undefined) return refuseCleanup(ctx, result.problems);
		if (ctx.json) {
			ctx.out.stdout(jsonText(result));
			return result.ok ? 0 : 1;
		}
		ctx.print(verdict(result.ok, "Removed:"));
		for (const entry of result.removed) {
			const detail = entry.command === undefined ? "" : `  (hook: ${entry.command})`;
			ctx.out.stdout(escapeControl(`  ${entry.category.padEnd(9)} ${entry.path}${detail}`));
		}
		if (result.references.length > 0) {
			ctx.out.stdout("Still named by (not edited):");
			for (const reference of result.references) {
				ctx.out.stdout(escapeControl(`  ${reference.path}:${reference.line}  names ${reference.target}`));
			}
		}
		const paths = [...new Set(result.removed.map((entry) => entry.path))];
		ctx.out.stdout(escapeControl(`To undo, run: git restore -- ${paths.join(" ")}`));
		for (const problem of result.failed) {
			ctx.printError(marked("error", escapeControl(`aria cleanup: could not remove ${problem}`)));
		}
		return result.ok ? 0 : 1;
	} catch (error) {
		if (error instanceof CleanupError) return refuseCleanup(ctx, error.problems);
		throw error;
	}
}

function printCleanupListing(ctx, { candidates, references, warnings }) {
	if (candidates.length === 0) ctx.print(marked("success", "Nothing to remove."));
	for (const category of CLEANUP_GROUPS) {
		const group = candidates.filter((candidate) => candidate.category === category);
		if (group.length === 0) continue;
		ctx.out.stdout(`${category} (${group.length})`);
		for (const candidate of group) {
			const mark = candidate.blocked !== null ? "-" : candidate.selected ? "x" : " ";
			ctx.out.stdout(escapeControl(`  [${mark}] ${candidate.id}  ${candidate.path}`));
			ctx.out.stdout(escapeControl(`        reason: ${candidate.reason}`));
			if (candidate.command !== undefined) ctx.out.stdout(escapeControl(`        command: ${candidate.command}`));
			if (candidate.blocked !== null) ctx.out.stdout(escapeControl(`        blocked: ${candidate.blocked}`));
		}
	}
	if (references.length > 0) {
		ctx.out.stdout("references (named by files that stay):");
		for (const reference of references) {
			ctx.out.stdout(escapeControl(`  ${reference.path}:${reference.line}  names ${reference.target}`));
		}
	}
	for (const warning of warnings) ctx.print(marked("warning", escapeControl(`  warn  ${warning}`)));
}

// --- Status ------------------------------------------------------------------------

function status(ctx, [given]) {
	const runId = given ?? latestRunId(ctx.root);
	if (!runId) {
		ctx.out.stderr('aria status: no runs yet in this repository; start one with "aria run create <spec>"');
		return 1;
	}
	const verbosity = ctx.options.debug ? "debug" : ctx.options.verbose ? "standard" : "minimal";
	const { pluginRoot } = ctx.env;
	return runCommand(ctx, () => summaryCommand(ctx.root, { runId, pluginRoot }), (summary) => {
		const config = ctx.config();
		const view = buildRunView(summary, {
			contract: runContract(ctx.root, readManifest(ctx.root, runId)),
			strings: loadStrings(config.locale),
			root: ctx.root,
			pluginRoot,
		});
		const icons = resolveIconSet({ config, env: ctx.ownerEnv, terminal: ctx.terminal });
		// Markdown goes into the conversation: never colour, whatever the terminal says.
		const color = ctx.terminal.color && !ctx.options.markdown;
		const theme = createTheme({ ...ctx.terminal, color, icons });
		if (ctx.options.markdown) return renderRunMarkdown(view, { theme, icons, verbosity });
		return renderRunStatus(view, {
			summary,
			theme,
			icons,
			verbosity,
			terminal: ctx.terminal,
			runDir: `.aria/runs/${runId}`,
		});
	});
}

// Claude Code's status line (spec 0027, R2): one line and exit 0, whatever the
// input, config or run state are. The only command that waits on stdin, so the
// only one `main` returns a promise for.
async function statusline(ctx) {
	const input = await readStatusInput().catch(() => "");
	ctx.out.stdout(statusLine(input, { cwd: ctx.cwd, terminal: ctx.ownerTerminal }));
	return 0;
}

// Read-only: prints nothing to stdout when the run cannot be read.
function retro(ctx, [runId]) {
	let output;
	try {
		output = ctx.json ? [retroJson(retroReport(ctx.root, runId))] : retroText(ctx.root, runId);
	} catch (error) {
		ctx.printError(marked("error", `aria retro: ${escapeControl(error.message)}`));
		return 1;
	}
	for (const line of output) ctx.out.stdout(line);
	return 0;
}

// Reads the owner's session logs for the run's branch; writes only the run's
// usage.json, and only after every file was read (spec 0013).
function usage(ctx, [runId]) {
	let result;
	let saved;
	try {
		const manifest = readManifest(ctx.root, runId);
		const dir = ctx.options["sessions-dir"]
			? resolve(ctx.cwd, ctx.options["sessions-dir"])
			: sessionsDir(ctx.root, process.env);
		const where = `sessions directory ${escapeControl(dir)}, branch ${escapeControl(manifest.branch)}`;
		if (!isDirectory(dir)) throw new Error(`no ${where}`);
		result = collectUsage(logFiles(dir), { branch: manifest.branch });
		if (result.totals.messages === 0) throw new Error(`no assistant message in the ${where}`);
		saved = {
			run_id: runId,
			branch: manifest.branch,
			generated_at: new Date().toISOString(),
			rows: result.rows,
			totals: result.totals,
			sessions: result.sessions,
			skipped_lines: result.skipped,
			warnings: result.warnings,
		};
		writeJsonAtomic(join(runPath(ctx.root, runId), "usage.json"), saved);
	} catch (error) {
		ctx.printError(marked("error", `aria usage: ${escapeControl(error.message)}`));
		return 1;
	}
	if (ctx.json) ctx.out.stdout(jsonText(saved));
	else {
		ctx.out.stdout(renderTable(result));
		const notes = renderNotes(result);
		if (notes !== "") ctx.out.stderr(notes);
	}
	return 0;
}

function isDirectory(path) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

// `args`: positional names, `?` marks an optional one. `options`: the
// command-specific flags it accepts.
const COMMANDS = {
	"validate config": { run: validateConfig, args: [] },
	"validate spec": { run: validateSpec, args: ["spec?"] },
	"validate graph": { run: validateGraph, args: ["spec"] },
	"validate handoff": { run: validateHandoff, args: ["spec", "file"], options: ["base"] },
	"validate run": { run: validateRun, args: ["run-id?"] },
	"validate workflows": { run: validateWorkflows, args: [] },
	"validate contracts": { run: validateContracts, args: [] },
	"spec next": { run: specNext, args: [] },
	"spec worktree": { run: specWorktree, args: ["name"], options: ["base"] },
	scope: { run: scope, args: [], options: ["base", "head"], requires: ["base", "head"] },
	classify: { run: classify, args: [], options: ["base", "head", "files", "manual"] },
	gate: { run: gateCommand, args: [] },
	"release check": { run: releaseCheck, args: [] },
	"release prepare": { run: releasePrepare, args: ["version"] },
	"release notes": { run: releaseNotesCommand, args: ["version"] },
	"release plan": { run: releasePlan, args: ["version"] },
	"release verify": { run: releaseVerify, args: ["version"] },
	init: { run: init, args: [], options: ["dry-run", "from", "replace"] },
	cleanup: { run: cleanup, args: ["id*"], options: ["dry-run", "remove"] },
	status: { run: status, args: ["run-id?"], options: ["verbose", "debug", "markdown"] },
	statusline: { run: statusline, args: [], ownRoot: true },
	retro: { run: retro, args: ["run-id"] },
	usage: { run: usage, args: ["run-id"], options: ["sessions-dir"] },
	"run create": { run: runCreate, args: ["spec"], options: ["carry"] },
	"run plan": { run: runPlan, args: ["run-id"] },
	"run status": { run: runStatus, args: ["run-id"] },
	"run record-review": { run: runRecordReview, args: ["run-id"], options: ["file"], requires: ["file"] },
	"run record-approval": { run: runRecordApproval, args: ["run-id"], options: ["event"] },
	"run start": { run: runStart, args: ["run-id", "task"] },
	"run verify": { run: runVerify, args: ["run-id", "task"] },
	"run accept": { run: runAccept, args: ["run-id", "task", "file"] },
	"run ready": { run: runReady, args: ["run-id"] },
	"run fail": {
		run: runFail,
		args: ["run-id", "task"],
		options: ["category", "repro", "requirement"],
		requires: ["category", "repro"],
	},
	"run resume": { run: runResume, args: ["run-id"] },
	"run recover-lock": { run: runRecoverLock, args: ["key"] },
	"run close": { run: runClose, args: ["run-id"] },
	"run cancel": { run: runCancel, args: ["run-id"], options: ["reason"], requires: ["reason"] },
	"run select": { run: runSelect, args: ["run-id"], options: ["pr"] },
	"run observe": { run: runObserve, args: [], options: ["head", "checks"] },
	"run qa start": { run: runQaStart, args: ["run-id"] },
	"run qa drive": { run: runQaDrive, args: ["run-id", "step"] },
	"run qa record": { run: runQaRecord, args: ["run-id"], options: ["file"], requires: ["file"] },
	"run qa route": { run: runQaRoute, args: ["run-id"] },
};

const OPTIONS = {
	root: { type: "string" },
	json: { type: "boolean", default: false },
	help: { type: "boolean", short: "h", default: false },
	base: { type: "string" },
	head: { type: "string" },
	file: { type: "string" },
	files: { type: "string" },
	manual: { type: "string" },
	event: { type: "string" },
	category: { type: "string" },
	repro: { type: "string" },
	requirement: { type: "string" },
	reason: { type: "string" },
	carry: { type: "string" },
	verbose: { type: "boolean", short: "v" },
	debug: { type: "boolean" },
	markdown: { type: "boolean" },
	pr: { type: "string" },
	checks: { type: "string" },
	from: { type: "string" },
	"dry-run": { type: "boolean" },
	replace: { type: "boolean" },
	remove: { type: "boolean" },
	"sessions-dir": { type: "string" },
};

// Identifiers that become paths or lock names are checked before any use.
const ARG_PATTERNS = {
	"run-id": [RUN_ID_PATTERN, "a run id such as 20260101T120000Z-0a1b2c"],
	task: [TASK_ID_PATTERN, "a task id such as T1"],
	key: [LOCK_KEY_PATTERN, "a lock key such as resource:port:3000"],
};
const OPTION_PATTERNS = {
	category: [new RegExp(`^(?:${DEFECT_CATEGORIES.join("|")})$`), `one of ${DEFECT_CATEGORIES.join(", ")}`],
	requirement: [/^R\d+(?:\.\d+)*$/, "a requirement id such as R1.2"],
	pr: [/^[1-9]\d{0,9}$/, "a pull request number"],
	carry: [RUN_ID_PATTERN, "a run id such as 20260101T120000Z-0a1b2c"],
	checks: [/^[^\n]{1,2000}$/, "one line of at most 2000 characters"],
};

function findCommand(positionals) {
	for (const length of [3, 2, 1]) {
		const name = positionals.slice(0, length).join(" ");
		if (Object.hasOwn(COMMANDS, name)) return { name, command: COMMANDS[name], rest: positionals.slice(length) };
	}
	return null;
}

function checkUsage(name, command, rest, values) {
	const required = command.args.filter((arg) => !arg.endsWith("?") && !arg.endsWith("*"));
	if (rest.length < required.length) {
		throw new UsageError(`${name}: missing <${required[rest.length]}>`);
	}
	if (rest.length > command.args.length && !command.args.at(-1)?.endsWith("*")) {
		throw new UsageError(`${name}: unexpected argument "${rest[command.args.length]}"`);
	}
	const allowed = new Set(["root", "json", "help", ...(command.options ?? [])]);
	for (const option of Object.keys(values)) {
		if (!allowed.has(option)) throw new UsageError(`${name} does not take --${option}`);
	}
	for (const option of command.requires ?? []) {
		if (!values[option]) throw new UsageError(`${name}: --${option} is required`);
	}
	if (values.markdown && values.json) {
		throw new UsageError(`${name}: --markdown and --json cannot be used together`);
	}
	// Run commands and `status` act on what they name. `validate run` only
	// inspects, and reports a malformed run id as a finding instead.
	const actsOnIds = name.startsWith("run ") || name === "status";
	command.args.forEach((arg, index) => {
		const [pattern, expected] = actsOnIds ? (ARG_PATTERNS[arg.replace(/\?$/, "")] ?? []) : [];
		if (pattern && rest[index] !== undefined && !pattern.test(rest[index])) {
			throw new UsageError(`${name}: "${rest[index]}" is not ${expected}`);
		}
	});
	for (const [option, [pattern, expected]] of Object.entries(OPTION_PATTERNS)) {
		if (values[option] !== undefined && !pattern.test(values[option])) {
			throw new UsageError(`${name}: --${option} must be ${expected} (found "${values[option]}")`);
		}
	}
	if (name === "classify" && !values.files && !(values.base && values.head)) {
		throw new UsageError("classify: give --base and --head, or --files");
	}
	if (name === "classify" && values.files && (values.base || values.head)) {
		throw new UsageError("classify: --files replaces --base/--head; give one or the other");
	}
}

function currentDirectory() {
	try {
		return process.cwd();
	} catch {
		return null;
	}
}

function gitTopLevel(cwd) {
	try {
		return execFileSync("git", ["rev-parse", "--show-toplevel"], {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return cwd;
	}
}

// The plugin this binary belongs to: its question hook is the only one whose
// events approve a plan.
const PLUGIN_ROOT = join(import.meta.dirname, "..");

// `env` exists for in-process tests: the working directory, a plugin root
// with a question hook they know, and the terminal to render for. The
// binary never passes it.
export function main(
	argv,
	out = { stdout: console.log, stderr: console.error },
	{
		cwd: givenCwd,
		pluginRoot = PLUGIN_ROOT,
		terminal = { env: process.env, isTTY: process.stdout.isTTY, platform: process.platform },
	} = {},
) {
	const gitConfig = Object.fromEntries(
		Object.entries(process.env).filter(([key]) =>
			/^GIT_CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(key),
		),
	);
	// Inherited GIT_DIR and the like never choose the repository.
	scrubGitLocationEnv();
	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS }));
	} catch (error) {
		out.stderr(`${error.message}\n\n${USAGE}`);
		return 2;
	}
	if (values.help) {
		out.stdout(USAGE);
		return 0;
	}
	const found = findCommand(positionals);
	if (!found) {
		const given = positionals.length > 0 ? `unknown command "${positionals.join(" ")}"` : "no command given";
		out.stderr(`${given}\n\n${USAGE}`);
		return 2;
	}
	// `ownRoot`: the command takes its root from its input, and runs even when
	// the current directory is gone.
	const { ownRoot } = found.command;
	const cwd = givenCwd ?? (ownRoot ? currentDirectory() : process.cwd());
	const root = ownRoot ? null : values.root ? resolve(cwd, values.root) : gitTopLevel(cwd);
	let config;
	// Icons and colour (spec 0027, R11) need a terminal; `status` and
	// `statusline` draw their own.
	const decorated = !values.json && Boolean(terminal.isTTY) && !["status", "statusline"].includes(found.name);
	// Read for presentation only: a command that needs no valid config still runs.
	const presentationConfig = () => {
		try {
			return loadConfig(root);
		} catch {
			return null;
		}
	};
	let theme;
	const themeOf = () => {
		if (!decorated) return null;
		theme ??= createTheme({
			...ctx.terminal,
			icons: resolveIconSet({ config: presentationConfig(), env: ctx.ownerEnv, terminal: ctx.terminal }),
		});
		return theme;
	};
	const ctx = {
		root,
		cwd,
		command: found.name,
		env: { pluginRoot, gitConfig },
		// The environment `main` was given: `ARIA_ICONS` is read from it.
		ownerEnv: terminal.env,
		ownerTerminal: terminal,
		// `--json` never carries colour, whatever the terminal says.
		terminal: values.json ? { color: false, truecolor: false, unicode: true } : detectTerminal(terminal),
		json: values.json,
		options: values,
		out,
		decorated,
		presentationConfig,
		print: (line) => out.stdout(decorate(line, themeOf())),
		printError: (line) => out.stderr(decorate(line, themeOf())),
		config: () => {
			config ??= loadConfig(root);
			return config;
		},
	};
	try {
		checkUsage(found.name, found.command, found.rest, Object.fromEntries(
			Object.entries(values).filter(([key, value]) => value !== undefined && value !== false),
		));
		return found.command.run(ctx, found.rest);
	} catch (error) {
		if (error instanceof UsageError) {
			out.stderr(`${error.message}\n\nRun "aria --help" for usage.`);
			return 2;
		}
		if (error instanceof ConfigError || error instanceof ScopeError) {
			if (values.json) {
				const payload =
					error instanceof ConfigError
						? { ok: false, file: CONFIG_FILE, problems: error.problems }
						: { ok: false, problems: [error.message] };
				out.stdout(JSON.stringify(payload));
			} else {
				ctx.printError(marked("error", error.message));
			}
			return 1;
		}
		throw error;
	}
}

if (import.meta.main) {
	process.exitCode = await main(process.argv.slice(2));
}
