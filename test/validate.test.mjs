import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../lib/config.mjs";
import { buildExecutionGraph } from "../lib/execution-graph.mjs";
import { createRun, runPath } from "../lib/run-state.mjs";
import {
	graphFindings,
	handoffOwnershipFindings,
	handoffShapeFindings,
	listRunIds,
	runFindings,
	specFindings,
} from "../lib/validate.mjs";
import { CONFIG, PARALLEL_TASKS, REQUIREMENTS, SPEC, TASKS, git, workspace, writeFile } from "./helpers/workspace.mjs";

const header = (status = "Approved", id = "0001") => `**Spec ID:** ${id}\n**Status:** ${status}\n`;

function spec(root, files) {
	for (const [name, content] of Object.entries(files)) writeFile(root, `specs/${SPEC}/${name}`, content);
	return specFindings(join(root, "specs"), SPEC);
}

// --- Spec ------------------------------------------------------------------------

test("spec: the fixture is consistent", (t) => {
	const root = workspace(t);
	assert.deepEqual(specFindings(join(root, "specs"), SPEC), { findings: [], info: [] });
});

test("spec: a draft with only requirements.md is info, not a finding", (t) => {
	const root = workspace(t);
	git(root, ["rm", "-q", `specs/${SPEC}/tasks.md`]);
	const { findings, info } = specFindings(join(root, "specs"), SPEC);
	assert.deepEqual(findings, []);
	assert.match(info[0], /only requirements\.md exists/);
});

test("spec: missing requirements.md, Spec ID or Status category", (t) => {
	const root = workspace(t);
	git(root, ["rm", "-q", `specs/${SPEC}/requirements.md`]);
	assert.match(specFindings(join(root, "specs"), SPEC).findings[0], /requirements\.md is missing/);
	const { findings } = spec(root, { "requirements.md": "# R\n\n**Status:** Someday\n\n- **R1.1** x\n" });
	assert.ok(findings.some((f) => /no "Spec ID:"/.test(f)));
	assert.ok(findings.some((f) => /Status "Someday" does not start with Draft/.test(f)));
});

test("spec: ids and status must agree across the three files", (t) => {
	const root = workspace(t);
	const { findings } = spec(root, { "design.md": `# Design\n\n${header("Draft", "0002")}` });
	assert.ok(findings.includes(`${SPEC}/design.md: Spec ID "0002" differs from requirements.md ("0001")`));
	assert.ok(findings.includes(`${SPEC}/design.md: Status "Draft" differs from requirements.md ("Approved")`));
});

test("spec: requirement coverage in both directions", (t) => {
	const root = workspace(t);
	const tasks = `# Tasks\n\n${header()}
- [ ] **T1** Cites nothing (\`backend\`)
- [ ] **T2** Cites a ghost (\`backend\`) → R9.9
- [ ] **T3** Covers one (\`backend\`) → R1.1
`;
	const { findings } = spec(root, { "tasks.md": tasks });
	assert.deepEqual(findings, [
		`${SPEC}/tasks.md: T1 cites no requirement`,
		`${SPEC}/tasks.md: T2 cites R9.9, which requirements.md does not define`,
		`${SPEC}: R1.2 has no task and no manual/external verification entry`,
		`${SPEC}: R1.3 has no task and no manual/external verification entry`,
	]);
	const withManual = `${tasks}\n## Manual/external verification\n\n- R1.2–R1.3: checked by hand.\n`;
	assert.equal(spec(root, { "tasks.md": withManual }).findings.length, 2);
});

test("spec: a Superseded spec skips coverage", (t) => {
	const root = workspace(t);
	const { findings, info } = spec(root, {
		"requirements.md": REQUIREMENTS.replace("Approved", "Superseded"),
		"tasks.md": `# Tasks\n\n${header("Superseded")}\n- [ ] **T1** Nothing (\`backend\`)\n`,
	});
	assert.deepEqual(findings, []);
	assert.match(info[0], /Superseded/);
});

// --- Graph -----------------------------------------------------------------------

function graph(root, tasks) {
	writeFile(root, `specs/${SPEC}/tasks.md`, tasks);
	const config = loadConfig(root);
	return graphFindings(buildExecutionGraph(join(root, "specs"), SPEC, config), config);
}

const meta = (id, owner, extra) => `- [ ] **${id}** Task (\`${owner}\`) → R1.1

  \`\`\`yaml task-meta
  id: ${id}
${extra
	.split("\n")
	.map((line) => `  ${line}`)
	.join("\n")}
  \`\`\`
`;

test("graph: the run fixture is valid; the parallel one races only where it means to", (t) => {
	const root = workspace(t);
	assert.deepEqual(graph(root, TASKS), []);
	// T10 (performance) writes src/lib/sub/**, inside T1/T2's src/lib/**.
	assert.deepEqual(
		graph(root, PARALLEL_TASKS).map((finding) => finding.split(" do not")[0]),
		["T1 and T10", "T2 and T10"],
	);
});

test("graph: unknown owner, missing dependency and cycle", (t) => {
	const root = workspace(t);
	const findings = graph(
		root,
		`# Tasks\n\n${header()}
${meta("T1", "ghost", "depends_on: [T9]\nallowed_paths: []")}
${meta("T2", "backend", "depends_on: [T3]\nallowed_paths: []")}
${meta("T3", "backend", "depends_on: [T2]\nallowed_paths: []")}`,
	);
	assert.deepEqual(findings, [
		'T1: owner "ghost" is not an agent in aria.config.json',
		'T1: depends on "T9", which is not in the graph',
		"dependency cycle: T2 → T3 → T2",
	]);
});

test("graph: allowed paths outside the owner's territory", (t) => {
	const root = workspace(t);
	const findings = graph(root, `# Tasks\n\n${header()}\n${meta("T1", "backend", "depends_on: []\nallowed_paths:\n  - src/app/**")}`);
	assert.deepEqual(findings, ['T1: allowed path "src/app/**" is outside the territory of "backend"']);
});

test("graph: independent tasks of different owners must not write the same paths", (t) => {
	const root = workspace(t);
	// performance owns src/lib/sub/**, inside backend's src/lib/**.
	const parallel = (dependsOn) => `# Tasks\n\n${header()}
${meta("T1", "backend", "depends_on: []\nallowed_paths:\n  - src/lib/**")}
${meta("T2", "performance", `depends_on: ${dependsOn}\nallowed_paths:\n  - src/lib/sub/**`)}`;
	assert.deepEqual(graph(root, parallel("[]")), [
		"T1 and T2 do not depend on each other but write overlapping paths; serialize them or add a predecessor that freezes the contract",
	]);
	assert.deepEqual(graph(root, parallel("[T1]")), []);
});

// --- Graph: `lead` as a task owner (spec 0016) -----------------------------------

// Territories of this block: engine and docs are writers, security reads only.
// docs carries exclusions, so R2.3 and R2.7 have something to be inside of.
const LEAD_CONFIG = {
	version: 1,
	agents: {
		engine: {
			mode: "write",
			category: "implementation",
			allowedPaths: ["lib/**", "schema/**", "skills/**"],
			defaultVerification: ["node tools/check.mjs"],
		},
		docs: {
			mode: "write",
			category: "content",
			allowedPaths: ["docs/**", "!docs/CODEOWNERS", "!docs/gen/**"],
			defaultVerification: ["node tools/check.mjs"],
		},
		security: { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] },
	},
};
const CHECK_LINE = "verification:\n  - node tools/check.mjs";

// One workspace per test; `at(taskMeta)` rewrites T1 (owner `lead`) and
// returns the findings and the graph node.
function leadWorkspace(t) {
	const root = workspace(t, { config: LEAD_CONFIG });
	const at = (taskMeta) => {
		writeFile(root, `specs/${SPEC}/tasks.md`, `# Tasks\n\n${header()}\n${meta("T1", "lead", `depends_on: []\n${taskMeta}`)}`);
		const config = loadConfig(root);
		const built = buildExecutionGraph(join(root, "specs"), SPEC, config);
		return { findings: graphFindings(built, config), node: built.tasks[0] };
	};
	const paths = (...list) => at(`allowed_paths:\n${list.map((path) => `  - ${path}`).join("\n")}\n${CHECK_LINE}`).findings;
	// The findings that name T1 and the given path.
	const refused = (path) => paths(path).filter((finding) => finding.startsWith("T1:") && finding.includes(`"${path}"`));
	return { root, at, paths, refused };
}

test("R1.1, R1.3 (0016): a lead task with its own paths and verification is accepted, and its node carries exactly those", (t) => {
	const { at } = leadWorkspace(t);
	const { findings, node } = at(`allowed_paths:\n  - .github/**\n  - package.json\n${CHECK_LINE}`);
	assert.deepEqual(findings, []);
	assert.equal(node.owner, "lead");
	assert.equal(node.unknownOwner, false);
	assert.deepEqual(node.allowed_paths, [".github/**", "package.json"]);
	assert.deepEqual(node.verification, ["node tools/check.mjs"]);
});

test("R1.3 (0016): nothing from an agent's config reaches a lead node", (t) => {
	const { at } = leadWorkspace(t);
	// docs/CODEOWNERS lies inside docs' exclusion: allowed, and docs' other patterns stay out.
	const { findings, node } = at("allowed_paths:\n  - docs/CODEOWNERS\nverification:\n  - node scripts/own-check.mjs");
	assert.deepEqual(findings, []);
	assert.deepEqual(node.allowed_paths, ["docs/CODEOWNERS"]);
	assert.deepEqual(node.verification, ["node scripts/own-check.mjs"]);
});

test("R2.1 (0016): a lead task with no allowed_paths key, or an empty one, is a finding naming the task", (t) => {
	const { at } = leadWorkspace(t);
	for (const body of [CHECK_LINE, `allowed_paths: []\n${CHECK_LINE}`, `allowed_paths:\n${CHECK_LINE}`]) {
		const { findings, node } = at(body);
		assert.ok(findings.some((finding) => finding.startsWith("T1:") && !/is not an agent/.test(finding)), `no finding for: ${body}`);
		assert.deepEqual(node.allowed_paths, [], "no territory is inherited from the config");
	}
});

test("R2.2 (0016): a lead task with no verification, or an empty one, is a finding naming the task, and no default is added", (t) => {
	const { at } = leadWorkspace(t);
	for (const body of ["allowed_paths:\n  - .github/**", "allowed_paths:\n  - .github/**\nverification: []"]) {
		const { findings, node } = at(body);
		assert.ok(findings.some((finding) => finding.startsWith("T1:") && !/is not an agent/.test(finding)), `no finding for: ${body}`);
		assert.deepEqual(node.verification, [], "FALLBACK_VERIFICATION is never added");
	}
});

test("R2.1, R2.2 (0016): both omissions are reported", (t) => {
	const { at } = leadWorkspace(t);
	const found = at("depends_on: []").findings.filter((finding) => finding.startsWith("T1:") && !/is not an agent/.test(finding));
	assert.ok(found.length >= 2, found.join(" | "));
});

test("R2.3 (0016): a lead path that overlaps an agent's territory names the task, the path and the agent", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of ["lib/**", "lib/sub/**", "lib/a.mjs", "skills/spec/SKILL.md", "docs/**", "docs/guide.md", "**"]) {
		assert.ok(refused(path).length > 0, `${path} is not refused`);
	}
	assert.match(refused("lib/**")[0], /^T1: lead path "lib\/\*\*" overlaps the territory of "engine" \(lib\/\*\*\)/);
	assert.ok(refused("docs/guide.md").every((finding) => finding.includes('"docs"')));
});

test("R2.3 (0016): case variants overlap the territory", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of ["LIB/**", "Lib/a.mjs", "SKILLS/spec/**", "Docs/guide.md"]) {
		assert.ok(refused(path).length > 0, `${path} is not refused`);
	}
});

test("R2.3, R2.7 (0016): a lead path inside an agent's exclusion is allowed", (t) => {
	const { paths } = leadWorkspace(t);
	for (const path of ["docs/CODEOWNERS", "docs/gen/**", "docs/gen/x/**", "docs/gen/a.md"]) {
		assert.deepEqual(paths(path), [], path);
	}
});

test("R2.7 (0016): the prefix of an exclusion is not inside it", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of ["docs/CODEOWNERS.bak", "docs/CODEOWNERS/**", "docs/CODEOWNERS/x", "docs/generated/**", "docs/gen"]) {
		assert.ok(refused(path).some((finding) => finding.includes('"docs"')), `${path} is not refused`);
	}
});

test("R2.3 (0016): one bad path of several refuses the task, and only that path is named", (t) => {
	const { paths } = leadWorkspace(t);
	const found = paths(".github/**", "lib/x.mjs").filter((finding) => finding.startsWith("T1:"));
	assert.equal(found.length, 1);
	assert.ok(found[0].includes('"lib/x.mjs"') && found[0].includes('"engine"'));
});

// The sensitive set, written out here on purpose: the test never reads the
// constant of lib/ it checks (SEC-0016-D4).
const SENSITIVE = [
	".aria/**", ".aria/runs/x/manifest.json", ".aria",
	".git/**", ".git/hooks/pre-commit", ".git/config",
	".claude/**", ".claude/settings.json", ".claude/settings.local.json", ".claude/agents/x.md",
	"node_modules/**", "node_modules/x/index.js",
	"aria.config.json",
	".env", ".env.local", ".env*", ".env*/**", "app/.env.production", "app/.env*/x",
	".dev.vars", ".dev.vars.staging", "worker/.dev.vars", "worker/.dev.vars*",
	"certs/server.pem", "certs/*.pem", "a/b/key.pem", "*.pem", "certs/**/*.pem",
	"**",
];

test("R2.4 (0016): every path of the sensitive set is refused, naming the task and the path", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of SENSITIVE) assert.ok(refused(path).length > 0, `${path} is not refused`);
});

test("R2.4 (0016): each CONTROL_FILES path is refused", async (t) => {
	const { CONTROL_FILES } = await import("../lib/run-state.mjs");
	const { refused } = leadWorkspace(t);
	for (const path of Object.values(CONTROL_FILES)) assert.ok(refused(path).length > 0, `${path} is not refused`);
});

test("R2.4 (0016): case variants of the sensitive set are refused", (t) => {
	const { refused } = leadWorkspace(t);
	const variants = [".ARIA/**", ".Aria/runs/x", ".GIT/hooks/**", ".Git/config", "Aria.config.json", "ARIA.CONFIG.JSON", "Node_modules/**", ".CLAUDE/settings.json", ".ENV", "a/.Env.local", "certs/KEY.PEM"];
	for (const path of variants) assert.ok(refused(path).length > 0, `${path} is not refused`);
});

test("R2.4 (0016): paths near the sensitive set but outside it are accepted", (t) => {
	const { paths } = leadWorkspace(t);
	const near = [".github/**", ".github/workflows/ci.yml", "package.json", "environment.md", "scripts/envelope.mjs", ".ariadne/x", ".gitignore", ".gitattributes", ".claudette/x", "node_modules_notes/x", "aria.config.json.md", "pem/notes.txt", "certs/server.pem.md"];
	for (const path of near) assert.deepEqual(paths(path), [], path);
});

test("R2.5 (0016): an absolute or unnormalised path is refused, naming the task and the path", (t) => {
	const { refused } = leadWorkspace(t);
	const bad = [
		"/x", "/etc/passwd", "./x", "./.github/**", "a//b", ".github//x", "a/./b", "a/../b", ".github/../lib/x",
		"a\\b", ".github\\workflows\\x.yml",
		".aria./**", ".git /hooks/**", ".github./x", "tools /x", "a:b", ".github/x:stream", "C:/x",
	];
	for (const path of bad) assert.ok(refused(path).length > 0, `${path} is not refused`);
});

test("R2 (0016): every breach of one task is reported, none hidden by another", (t) => {
	const { paths } = leadWorkspace(t);
	const found = paths("lib/**", ".aria/**", "/x");
	for (const path of ["lib/**", ".aria/**", "/x"]) {
		assert.ok(found.some((finding) => finding.startsWith("T1:") && finding.includes(`"${path}"`)), path);
	}
});

test("R1.1 (0016): an agent task beside a lead task is still held to its owner's territory", (t) => {
	const { root } = leadWorkspace(t);
	writeFile(
		root,
		`specs/${SPEC}/tasks.md`,
		`# Tasks\n\n${header()}\n${meta("T1", "lead", `depends_on: []\nallowed_paths:\n  - .github/**\n${CHECK_LINE}`)}\n${meta("T2", "engine", "depends_on: [T1]\nallowed_paths:\n  - docs/x.md")}`,
	);
	const config = loadConfig(root);
	const findings = graphFindings(buildExecutionGraph(join(root, "specs"), SPEC, config), config);
	assert.deepEqual(findings, ['T2: allowed path "docs/x.md" is outside the territory of "engine"']);
});

// --- Handoff ---------------------------------------------------------------------

const HANDOFF = {
	agent: "backend",
	task: "T1",
	status: "completed",
	requirements: { "R1.1": "ok" },
	changed_files: ["src/lib/new.ts"],
	verification: [],
	findings: [],
	blocked_by: [],
	next: [],
};

test("handoff: shape", () => {
	assert.deepEqual(handoffShapeFindings(HANDOFF), []);
	assert.deepEqual(handoffShapeFindings([]), ["the handoff must be a JSON object"]);
	const { next, ...withoutNext } = HANDOFF;
	assert.deepEqual(handoffShapeFindings({ ...withoutNext, status: "done", changed_files: "x" }), [
		'required field "next" is missing',
		'status "done" is not one of completed, failed, blocked',
		'"changed_files" must be an array, even when empty',
	]);
	assert.deepEqual(handoffShapeFindings({ ...HANDOFF, status: "failed" }), [
		'status "failed" needs at least one finding with an observable reproduction',
	]);
	assert.deepEqual(handoffShapeFindings({ ...HANDOFF, status: "failed", findings: [{ requirement: "R1.1" }] }), [
		'findings[0] has no "owner"',
		'findings[0] has no "expected"',
		'findings[0] has no "observed"',
		'findings[0] has no "reproduction"',
	]);
});

test("handoff: the owner comes from the graph and files stay in the task's paths", (t) => {
	const root = workspace(t);
	const tree = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	const understood = { "R1.1": "The library module exists and its check passes." };
	assert.deepEqual(handoffOwnershipFindings({ ...HANDOFF, understood }, tree), []);
	assert.deepEqual(
		handoffOwnershipFindings({ ...HANDOFF, understood, agent: "frontend", changed_files: ["src/app/page.tsx"] }, tree),
		[
			'handoff.agent ("frontend") differs from the task\'s owner in the graph ("backend")',
			'changed file "src/app/page.tsx" is outside the allowed_paths of T1 (src/lib/**)',
		],
	);
	assert.deepEqual(handoffOwnershipFindings({ ...HANDOFF, understood, task: "T3", changed_files: ["src/lib/a"] }, tree), [
		'changed file "src/lib/a" is outside the allowed_paths of T3 (none)',
	]);
	assert.deepEqual(handoffOwnershipFindings({ ...HANDOFF, understood, task: "T9" }, tree), [`task "T9" is not in the graph of ${SPEC}`]);
});

// --- Run -------------------------------------------------------------------------

test("run: a new run is valid; damage is reported, never repaired", (t) => {
	const root = workspace(t);
	assert.deepEqual(listRunIds(root), []);
	const { run_id: runId } = createRun(root, {
		spec: SPEC,
		worktree: root,
		branch: "main",
		baseCommit: git(root, ["rev-parse", "HEAD"]),
	});
	assert.deepEqual(listRunIds(root), [runId]);
	assert.deepEqual(runFindings(root, runId), []);

	assert.deepEqual(runFindings(root, "not-a-run"), ['"not-a-run" is not a run id']);
	assert.deepEqual(runFindings(root, "20260101T000000Z-abcdef"), ["manifest.json is missing"]);

	writeFileSync(join(runPath(root, runId), "events.jsonl"), "{broken\n");
	assert.deepEqual(runFindings(root, runId), [
		"1 invalid line(s) in events.jsonl",
		'events.jsonl has no "created" event',
	]);
	writeFileSync(join(runPath(root, runId), "manifest.json"), "{");
	assert.deepEqual(runFindings(root, runId), ["manifest.json is not valid JSON"]);
});

test("the fixture config still has the agents these tests rely on", () => {
	assert.ok(CONFIG.agents.backend && CONFIG.agents.performance && CONFIG.agents.security);
});

// --- Spec 0016 R2.8: globs that reach the config or a sensitive name ---------------

const GLOB_REFUSED = [
	// SEC-0016-F1: can match aria.config.json
	"aria**", "aria.config.json**", "ARIA**", "Aria.Config.**",
	// SEC-0016-F2: the text before ** can grow into .env, .dev.vars or *.pem
	".e**", ".E**", ".dev**", "app/.en**", "key.pe**", "KEY.PE**", "certs/key.p**",
];
const GLOB_ACCEPTED = ["aria.config.json.md", "ariadne/**", ".github/**", ".eslintrc**", "docs-site/**"];

test("R2.8 (0016): a glob that can match the config or grow into a sensitive name is refused, naming the task and the path", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of GLOB_REFUSED) assert.ok(refused(path).length > 0, `${path} is not refused`);
});

test("R2.8 (0016): near-miss globs and names stay accepted", (t) => {
	const { paths } = leadWorkspace(t);
	for (const path of GLOB_ACCEPTED) assert.deepEqual(paths(path), [], path);
});

// --- Spec 0016 R2.10: lead paths outside printable ASCII --------------------------
// Every non-ASCII character is a \u escape in the source (SEC-0016-S3).

const NON_ASCII_PATHS = [
	"aria.config.j\u017Fon",
	"te\u017Ft/**",
	"site/.dev.var\u017F",
	"\u212Aeys/x", // Kelvin sign
	"a\u00A0b/x", // no-break space
	"caf\u00E9/x",
	"e\u0301/x", // combining accent
];

test("R2.10 (0016): a lead path outside printable ASCII is refused, naming the task and the path", (t) => {
	const { refused } = leadWorkspace(t);
	for (const path of NON_ASCII_PATHS) {
		const found = refused(path);
		assert.ok(found.length > 0, `${JSON.stringify(path)} is not refused`);
		assert.ok(found.some((finding) => /outside printable ASCII/.test(finding)), `${JSON.stringify(path)}: ${found.join(" | ")}`);
	}
});

test("R2.10 (0016): plain ASCII lead paths stay accepted", (t) => {
	const { paths } = leadWorkspace(t);
	for (const path of [".github/workflows/ci.yml", "scripts/release.sh"]) assert.deepEqual(paths(path), [], path);
});

// --- Spec 0021, R4.6: a Concurrency model section must cite a requirement ---------------------

const concurrencyDesign = (section) => `# Design\n\n${header()}\n## 1. Approach\n\nText that cites R1.1 outside the section.\n\n${section}`;

test("R4.6: a Concurrency model section that cites no R#.# is reported, in English and in pt-BR", (t) => {
	const root = workspace(t);
	for (const heading of ["## Concurrency model", "## Modelo de concorrência"]) {
		const { findings } = spec(root, { "design.md": concurrencyDesign(`${heading}\n\nActors: a worker and a claim. Invariant: one owner at a time.\n`) });
		const found = findings.filter((finding) => /concurrency model|modelo de concorr/i.test(finding));
		assert.equal(found.length, 1, `${heading}: ${findings.join(" | ")}`);
		assert.ok(found[0].includes(`${SPEC}/design.md`), found[0]);
	}
});

test("R4.6: a requirement cited elsewhere in design.md, or in the next section, does not satisfy the section", (t) => {
	const root = workspace(t);
	const next = "## Concurrency model\n\nOne owner at a time.\n\n## Verification\n\nR1.2 is checked by a test.\n";
	const { findings } = spec(root, { "design.md": concurrencyDesign(next) });
	assert.equal(findings.filter((finding) => /concurrency model/i.test(finding)).length, 1, findings.join(" | "));
});

test("R4.6: a Concurrency model section that cites an R#.# is not reported, and a design without the section is not either", (t) => {
	const root = workspace(t);
	// The unsatisfied case first, so this control cannot pass on a validator that never looks.
	const bad = spec(root, { "design.md": concurrencyDesign("## Concurrency model\n\nOne owner at a time.\n") });
	assert.equal(bad.findings.filter((finding) => /concurrency model/i.test(finding)).length, 1, bad.findings.join(" | "));
	const good = spec(root, { "design.md": concurrencyDesign("## Concurrency model\n\nInvariant: one owner at a time (R1.2).\n") });
	assert.deepEqual(good.findings, []);
	const portuguese = spec(root, { "design.md": concurrencyDesign("## Modelo de concorrência\n\nInvariante: um dono por vez (R1.3).\n") });
	assert.deepEqual(portuguese.findings, []);
	assert.deepEqual(spec(root, { "design.md": `# Design\n\n${header()}\n## 1. Approach\n\nPlain.\n` }).findings, []);
});

// --- Spec 0022: understood and plausible_wrong in the handoff (R4.1 to R4.3, R5.1, R5.2) ---

const UNDERSTOOD = { "R1.1": "The library module exists and its check passes." };
const PLAUSIBLE = [{ requirement: "R1.1", implementation: "A constant that satisfies the check", caught_by: "test/x.test.mjs: 'returns 2' expects 2" }];
const mentionsField = (findings, field) => findings.some((finding) => finding.includes(field));
const noControl = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

test("R5.1, R4.1: a handoff with a well-formed understood and plausible_wrong has no shape finding, and every other shape is reported by field", () => {
	assert.deepEqual(handoffShapeFindings({ ...HANDOFF, understood: UNDERSTOOD, plausible_wrong: PLAUSIBLE }), []);
	for (const understood of [[], "R1.1 will be true", null, 5, { "R1.1": "" }, { "R1.1": 5 }, { "R1.1": ["x"] }, { "R1.1": null }]) {
		assert.ok(mentionsField(handoffShapeFindings({ ...HANDOFF, understood }), "understood"), `understood ${JSON.stringify(understood)}`);
	}
});

test("R4.2: a plausible_wrong that is not a list of objects with three non-empty strings is reported by `aria validate handoff`", () => {
	const entry = PLAUSIBLE[0];
	const bad = {
		"a string": "x",
		"an object": entry,
		"a number": 5,
		null: null,
		"a list of strings": ["x"],
		"a list with null": [null],
		"a list holding a list": [[entry]],
		"an entry without requirement": [{ implementation: entry.implementation, caught_by: entry.caught_by }],
		"an entry without implementation": [{ requirement: "R1.1", caught_by: entry.caught_by }],
		"an entry without caught_by": [{ requirement: "R1.1", implementation: entry.implementation }],
		"an empty requirement": [{ ...entry, requirement: "" }],
		"an empty implementation": [{ ...entry, implementation: "" }],
		"an empty caught_by": [{ ...entry, caught_by: "" }],
		"a requirement that is a number": [{ ...entry, requirement: 11 }],
		"an implementation that is a list": [{ ...entry, implementation: ["x"] }],
		"a caught_by that is an object": [{ ...entry, caught_by: {} }],
	};
	assert.deepEqual(handoffShapeFindings({ ...HANDOFF, plausible_wrong: PLAUSIBLE }), [], "control");
	for (const [label, plausible_wrong] of Object.entries(bad)) {
		assert.ok(mentionsField(handoffShapeFindings({ ...HANDOFF, plausible_wrong }), "plausible_wrong"), label);
	}
});

test("R4.1: plausible_wrong is optional, and an empty list is a list", () => {
	assert.deepEqual(handoffShapeFindings({ ...HANDOFF, understood: UNDERSTOOD, plausible_wrong: [] }), []);
	assert.ok(mentionsField(handoffShapeFindings({ ...HANDOFF, plausible_wrong: "x" }), "plausible_wrong"), "the field is read when present");
});

test("R5.2: a completed write handoff with no understood entry for a cited requirement is reported, naming the requirement", (t) => {
	const root = workspace(t);
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	const findings = handoffOwnershipFindings(HANDOFF, graph);
	assert.ok(findings.some((finding) => finding.includes("understood") && finding.includes("R1.1")), findings.join(" | "));
	assert.deepEqual(handoffOwnershipFindings({ ...HANDOFF, understood: UNDERSTOOD }, graph), [], "control: one entry for the cited requirement");
	assert.ok(handoffOwnershipFindings({ ...HANDOFF, understood: {} }, graph).some((finding) => finding.includes("R1.1")), "an empty object covers nothing");
});

test("R5.2 (SEC-0022-P19): an entry for a requirement the task does not cite, or one that is not a non-empty string, is reported without the worker's key or value", (t) => {
	const root = workspace(t);
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	const key = "R9.9\n\u001b[31mFORGED\u009b\u202e";
	const cases = {
		"an uncited requirement": { ...UNDERSTOOD, "R1.2": "x" },
		"a hostile key": { ...UNDERSTOOD, [key]: "x" },
		"an empty sentence": { "R1.1": "" },
		"a number": { "R1.1": 5 },
		"an object with a value": { "R1.1": { LEAKVALUE: "LEAKVALUE" } },
	};
	for (const [label, understood] of Object.entries(cases)) {
		const findings = handoffOwnershipFindings({ ...HANDOFF, understood }, graph);
		assert.ok(findings.length > 0, `${label}: nothing reported`);
		for (const finding of findings) {
			assert.equal(noControl.test(finding), false, `${label}: ${JSON.stringify(finding)}`);
			assert.equal(/FORGED|LEAKVALUE|R9\.9|R1\.2/.test(finding), false, `${label}: ${JSON.stringify(finding)}`);
		}
	}
});

test("R5.2: a handoff that is not completed needs no understood", (t) => {
	const root = workspace(t);
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	assert.ok(handoffOwnershipFindings(HANDOFF, graph).some((finding) => finding.includes("understood")), "control: completed is asked for it");
	for (const status of ["blocked", "failed"]) {
		assert.equal(mentionsField(handoffOwnershipFindings({ ...HANDOFF, status, understood: undefined }, graph), "understood"), false, status);
	}
});

test("R5.2: a read-only task needs no understood", (t) => {
	const root = workspace(t);
	writeFile(root, `specs/${SPEC}/tasks.md`, `# Tasks\n\n${header()}\n${meta("T1", "backend", `depends_on: []\nallowed_paths:\n  - src/lib/**\n${CHECK_LINE}`)}\n${meta("T2", "security", `depends_on: [T1]\nallowed_paths: []\n${CHECK_LINE}`)}`);
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	const audit = { ...HANDOFF, agent: "security", task: "T2", changed_files: [] };
	assert.equal(mentionsField(handoffOwnershipFindings(audit, graph), "understood"), false, "the audit task");
	assert.ok(mentionsField(handoffOwnershipFindings(HANDOFF, graph), "understood"), "control: the write task is asked for it");
});

function redTasks(t) {
	const root = workspace(t);
	writeFile(
		root,
		`specs/${SPEC}/tasks.md`,
		`# Tasks\n\n${header()}\n${meta("T1", "backend", `depends_on: []\nallowed_paths:\n  - src/lib/**\nexpect_red:\n  - node tools/exit.mjs 1\n${CHECK_LINE}`)}\n${meta("T2", "backend", `depends_on: [T1]\nallowed_paths:\n  - src/lib/**\nverification:\n  - node tools/check.mjs\n  - node tools/exit.mjs 1`)}`,
	);
	return buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
}

test("R4.3: a completed handoff of a task with expect_red and no plausible_wrong entry for a cited requirement is reported, naming the requirement", (t) => {
	const graph = redTasks(t);
	const full = { ...HANDOFF, understood: UNDERSTOOD };
	const missing = handoffOwnershipFindings(full, graph);
	assert.ok(missing.some((finding) => /plausible/.test(finding) && finding.includes("R1.1")), missing.join(" | "));
	const other = handoffOwnershipFindings({ ...full, plausible_wrong: [{ ...PLAUSIBLE[0], requirement: "R1.2" }] }, graph);
	assert.ok(other.some((finding) => /plausible/.test(finding) && finding.includes("R1.1")), "an entry for another requirement does not cover it");
	assert.deepEqual(handoffOwnershipFindings({ ...full, plausible_wrong: PLAUSIBLE }, graph), [], "control: covered");
});

test("R4.3: a task without expect_red is not asked for plausible_wrong", (t) => {
	const root = workspace(t);
	const graph = buildExecutionGraph(join(root, "specs"), SPEC, loadConfig(root));
	assert.ok(mentionsField(handoffOwnershipFindings(HANDOFF, graph), "understood"), "control: understood is asked for");
	assert.equal(handoffOwnershipFindings(HANDOFF, graph).some((finding) => /plausible/.test(finding)), false);
	assert.deepEqual(handoffOwnershipFindings({ ...HANDOFF, understood: UNDERSTOOD }, graph), []);
});
