import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig, normalizeConfig } from "../lib/config.mjs";
import {
	GOVERNANCE_REVIEWER,
	ScopeError,
	changedScope,
	classifyImpact,
	fileMatchesRule,
	isGovernancePath,
} from "../lib/impact.mjs";
import { git, workspace, writeFile } from "./helpers/workspace.mjs";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aria } from "./helpers/run-cli.mjs";

const writer = { mode: "write", category: "impl", allowedPaths: ["src/**"], defaultVerification: [] };
const auditor = { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] };
const config = normalizeConfig({
	version: 1,
	agents: { api: writer, security: auditor, accessibility: auditor, performance: auditor },
	impactRules: [
		{ agent: "security", requirement: "required", rule: "auth", match: ["src/auth/**"] },
		{ agent: "accessibility", requirement: "recommended", rule: "ui", match: ["src/app/**", "!src/app/api/**"] },
		{ agent: "performance", requirement: "recommended", rule: "lists", match: ["src/*/list.ts"] },
		{ agent: "security", requirement: "recommended", rule: "api", match: ["src/app/api/**"] },
	],
});

test("globs: ** crosses directories, * does not, ! excludes, the rest is literal", () => {
	assert.ok(fileMatchesRule("src/app/a/b/page.tsx", ["src/app/**"]));
	assert.ok(!fileMatchesRule("src/app/api/route.ts", ["src/app/**", "!src/app/api/**"]));
	assert.ok(fileMatchesRule("src/users/list.ts", ["src/*/list.ts"]));
	assert.ok(!fileMatchesRule("src/users/admin/list.ts", ["src/*/list.ts"]));
	assert.ok(!fileMatchesRule("srcXapp/page.tsx", ["src.app/**"]), "a dot is literal");
	assert.ok(!fileMatchesRule("src/app/page.tsx", ["!src/api/**"]), "exclusions alone match nothing");
});

test("governance paths", () => {
	for (const path of [
		"aria.config.json",
		".claude/settings.json",
		".claude/agents/backend.md",
		".claude/skills/plan/SKILL.md",
		"CLAUDE.md",
		"AGENTS.md",
		".github/workflows/ci.yml",
		".github/CODEOWNERS",
		"package.json",
	]) {
		assert.ok(isGovernancePath(path), path);
	}
	for (const path of [".claude/settings.local.json", "docs/CLAUDE.md", "packages/a/package.json", "src/aria.config.json"]) {
		assert.ok(!isGovernancePath(path), path);
	}
});

test("classify: rules, exclusions and required over recommended", () => {
	assert.deepEqual(classifyImpact(["src/app/page.tsx", "src/users/list.ts"], config), {
		required: [],
		recommended: ["accessibility", "performance"],
		undeclared: [],
		reasons: [
			{ agent: "accessibility", rule: "ui", files: ["src/app/page.tsx"] },
			{ agent: "performance", rule: "lists", files: ["src/users/list.ts"] },
		],
	});
	// security is recommended by "api" and required by "auth": required wins.
	const result = classifyImpact(["src/app/api/x.ts", "src/auth/session.ts"], config);
	assert.deepEqual(result.required, ["security"]);
	assert.deepEqual(result.recommended, []);
	assert.equal(classifyImpact([], config).reasons.length, 0);
});

test("classify: governance files always require security, whatever the config says", () => {
	const noRules = normalizeConfig({ version: 1, agents: { security: auditor } });
	const result = classifyImpact(["aria.config.json", "src/x.ts"], noRules);
	assert.deepEqual(result.required, [GOVERNANCE_REVIEWER]);
	assert.deepEqual(result.reasons, [{ agent: "security", rule: "governance", files: ["aria.config.json"] }]);
});

test("classify: manual reviewers only add, and undeclared required reviewers are reported", () => {
	const result = classifyImpact(["src/app/page.tsx"], config, ["accessibility", "sre"]);
	assert.deepEqual(result.required, ["accessibility", "sre"]);
	assert.deepEqual(result.recommended, []);
	assert.deepEqual(result.undeclared, ["sre"]);
	assert.deepEqual(result.reasons[0], { agent: "accessibility", rule: "manual", files: [] });

	const withoutSecurity = normalizeConfig({ version: 1, agents: { api: writer } });
	assert.deepEqual(classifyImpact([".github/workflows/ci.yml"], withoutSecurity).undeclared, ["security"]);
});

test("scope: files since the merge base, specs touched, governance", (t) => {
	const root = workspace(t);
	git(root, ["switch", "-q", "-c", "feature"]);
	writeFile(root, "src/lib/new file.ts", "x\n");
	writeFile(root, "specs/0001-fixture/design.md", "# Design\n\nchanged\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "feature"]);
	// A later commit on main is not part of the feature's change.
	git(root, ["switch", "-q", "main"]);
	writeFile(root, "aria.config.json", `${JSON.stringify(loadConfig(root), null, 2)}\n`);
	git(root, ["commit", "-q", "-am", "main moves"]);

	const scope = changedScope(root, { base: "main", head: "feature" }, loadConfig(root));
	assert.deepEqual(scope.files, ["specs/0001-fixture/design.md", "src/lib/new file.ts"]);
	assert.deepEqual(scope.specs, ["0001"]);
	assert.equal(scope.governanceChanged, false);
	assert.equal(scope.base, git(root, ["merge-base", "main", "feature"]));

	const back = changedScope(root, { base: "feature", head: "main" }, loadConfig(root));
	assert.deepEqual(back.files, ["aria.config.json"]);
	assert.equal(back.governanceChanged, true);
});

test("scope: an unknown ref fails loudly instead of returning no files", (t) => {
	const root = workspace(t);
	assert.throws(
		() => changedScope(root, { base: "nope", head: "HEAD" }, loadConfig(root)),
		(error) => error instanceof ScopeError && /refusing to assume an empty change set/.test(error.message),
	);
	assert.throws(() => changedScope(root, { base: "main" }, loadConfig(root)), /both --base and --head/);
});

// --- Spec 0017: case-insensitive governance and impact matching ---------------------

test("R2.1, R2.4 (0017): governance patterns match in any case, and cover the files that feed the tooling", () => {
	for (const path of [
		"CLAUDE.md",
		"claude.md",
		"Agents.md",
		"Package.json",
		".GitHub/workflows/release.yml",
		".Claude/settings.json",
		".CLAUDE/Agents/backend.md",
		".GitHub/CODEOWNERS",
		"ARIA.CONFIG.JSON",
		// R2.4
		".mcp.json",
		".MCP.json",
		".husky/pre-commit",
		".Husky/pre-commit",
		".gitignore",
		"site/.gitignore",
		"a/b/.GitIgnore",
		".gitattributes",
		"site/.gitattributes",
		".npmrc",
		".NPMRC",
		".vscode/tasks.json",
		".VSCode/Tasks.json",
	]) {
		assert.ok(isGovernancePath(path), path);
	}
	for (const path of [
		"docs/claude.md",
		"docs/CLAUDE.md",
		"packages/a/package.json",
		".vscode/settings.json",
		".VSCode/Settings.json",
		"site/.npmrc",
		"src/.mcp.json",
		"src/.husky/pre-commit",
		"x.gitignore",
		".gitignored",
	]) {
		assert.ok(!isGovernancePath(path), path);
	}
});

test("R2.5 (0017): classify requires security for a governance file in another case, naming the file", () => {
	for (const file of [".GitHub/workflows/x.yml", ".mcp.json", ".husky/pre-commit", "site/.gitignore", ".npmrc", ".vscode/tasks.json", "Agents.md"]) {
		const result = classifyImpact([file, "src/x.ts"], config);
		assert.deepEqual(result.required, ["security"], file);
		assert.deepEqual(
			result.reasons.filter((reason) => reason.rule === "governance"),
			[{ agent: "security", rule: "governance", files: [file] }],
			file,
		);
	}
	assert.deepEqual(classifyImpact([".vscode/settings.json", "docs/claude.md"], config).required, []);
});

test("R2.2, R2.3 (0017): positive patterns match in any case; exclusions stay as written", () => {
	const rule = ["src/**", "!src/api/**"];
	assert.ok(fileMatchesRule("src/app/x", rule));
	assert.ok(fileMatchesRule("SRC/app/x", rule), "the positive folds");
	assert.ok(fileMatchesRule("Src/App/X.ts", rule));
	// R2.3: `src/API/x` is not excluded by `!src/api/**`, so the rule matches it.
	assert.ok(fileMatchesRule("src/API/x", rule), "the exclusion does not fold");
	assert.ok(fileMatchesRule("SRC/API/x", rule));
	assert.ok(!fileMatchesRule("src/api/x", rule), "the exclusion as written still excludes");
	// A folded pattern with `*` and a character that only folds (U+212A).
	assert.ok(fileMatchesRule("SRC/USERS/LIST.TS", ["src/*/list.ts"]));
	assert.ok(fileMatchesRule("src/Key/x", ["src/key/**"]));
	assert.ok(!fileMatchesRule("SRC/users/admin/list.ts", ["src/*/list.ts"]), "* still stays inside one directory");
	assert.ok(!fileMatchesRule("SRC/app/x", ["!src/api/**"]), "exclusions alone still match nothing");
});

test("R2.2 (0017): classify applies a rule to a path in another case", () => {
	const result = classifyImpact(["SRC/Auth/session.ts", "Src/App/page.tsx"], config);
	assert.deepEqual(result.required, ["security"]);
	assert.deepEqual(result.recommended, ["accessibility"]);
	assert.deepEqual(result.reasons.map(({ agent, rule, files }) => [agent, rule, files]).sort(), [
		["accessibility", "ui", ["Src/App/page.tsx"]],
		["security", "auth", ["SRC/Auth/session.ts"]],
	]);
});

// --- Spec 0017, R6.3: the repository's own site rules ---------------------------------

const REPOSITORY = join(import.meta.dirname, "..");

function classifyFiles(files) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-classify-")));
	try {
		const list = join(dir, "files.json");
		writeFileSync(list, JSON.stringify(files));
		const result = aria(["classify", "--files", list, "--json"], { cwd: REPOSITORY });
		assert.equal(result.code, 0, result.stdout + result.stderr);
		return result.json();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("R6.3 (0017): the repository's config requires security, rule site-build, for the site's code and tests", () => {
	for (const file of ["site/scripts/build.mjs", "site/worker.mjs", "site/test/worker.test.mjs"]) {
		const result = classifyFiles([file]);
		assert.ok(result.required.includes("security"), `${file}: ${JSON.stringify(result)}`);
		const reason = result.reasons.find((entry) => entry.rule === "site-build");
		assert.deepEqual(reason, { agent: "security", rule: "site-build", files: [file] }, file);
	}
});

test("R6.3 (0017): site content alone only recommends security, rule site, and requires nothing", () => {
	const result = classifyFiles(["site/content/x.md"]);
	assert.deepEqual(result.required, []);
	assert.deepEqual(result.recommended, ["security"]);
	assert.deepEqual(result.reasons, [{ agent: "security", rule: "site", files: ["site/content/x.md"] }]);
});
