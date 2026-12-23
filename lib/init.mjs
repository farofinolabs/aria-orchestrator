// `aria init`: a proposed config inferred from the repository, and the safe
// write of that config. Spec 0005.
//
// `inferConfig` reads the repository and decides, the same way every time.
// `planInit` makes every check before anything is written (R2.9) and returns
// the files to write. `writeInit` writes them, and fails instead of
// overwriting a file that appeared after the checks (R2.12).

import {
	closeSync,
	constants,
	fstatSync,
	ftruncateSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	realpathSync,
	statSync,
	writeSync,
} from "node:fs";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CONFIG_FILE, ConfigError, normalizeConfig } from "./config.mjs";
import { foldCase } from "./execution-graph.mjs";
import { fileMatchesRule, isGovernancePath } from "./impact.mjs";

export const SCHEMA_URL =
	"https://raw.githubusercontent.com/farofinolabs/aria-orchestrator/main/schema/aria.config.schema.json";

const TEST_DIRS = ["test", "tests", "__tests__", "spec", "e2e"];
const CODE_DIRS = ["src", "lib", "app", "apps", "packages", "server", "client", "components", "pages", "cmd", "pkg", "internal"];
const AGENT_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
// C0 controls, DEL, C1 controls, U+2028 and U+2029 (R1.2). The two separators
// are built from their code points: written raw they end a regex literal.
const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029);
const CONTROL_CHARACTER = new RegExp(`[\\x00-\\x1f\\x7f-\\x9f${LINE_SEPARATORS}]`);
// Characters that change how a path looks without showing (#66): the soft
// hyphen (U+00AD), the combining grapheme joiner (U+034F), the Arabic letter
// mark (U+061C), the Mongolian vowel separator (U+180E), zero-width space,
// joiners and the directional marks (U+200B-U+200F), the bidi embeddings and
// overrides (U+202A-U+202E), the word joiner and invisible operators
// (U+2060-U+2064), the bidi isolates (U+2066-U+2069), the variation selectors
// (U+FE00-U+FE0F, U+E0100-U+E01EF), the BOM (U+FEFF) and the tag characters
// (U+E0000-U+E007F), and the blank-looking fillers: Hangul (U+115F, U+1160,
// U+3164, U+FFA0), Khmer vowels (U+17B4, U+17B5), Mongolian selectors
// (U+180B-U+180D) and the braille blank (U+2800).
const INVISIBLE_CHARACTER =
	/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2800\u3164\uffa0\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufe00-\ufe0f\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;
const GITIGNORE = ".gitignore";
const AGENTS_DIR = ".claude/agents";
const ARIA_IGNORED = new Set([".aria", ".aria/", "/.aria", "/.aria/"]);

function isDirectory(path) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function isFile(path) {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function readText(path) {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

// The first test command the repository offers, or null.
function detectTestCommand(root) {
	const pkg = readText(join(root, "package.json"));
	if (pkg !== null) {
		let script;
		try {
			script = JSON.parse(pkg)?.scripts?.test;
		} catch {
			script = undefined;
		}
		// `npm init` writes a placeholder that only fails.
		if (typeof script === "string" && script.trim() !== "" && !/no test specified/.test(script)) {
			if (isFile(join(root, "pnpm-lock.yaml"))) return "pnpm test";
			if (isFile(join(root, "yarn.lock"))) return "yarn test";
			return "npm test";
		}
	}
	const makefile = readText(join(root, "Makefile"));
	if (makefile !== null && /^test[ \t]*:/m.test(makefile)) return "make test";
	if (isFile(join(root, "Cargo.toml"))) return "cargo test";
	if (isFile(join(root, "go.mod"))) return "go test ./...";
	return null;
}

export function inferConfig(root) {
	const present = (dirs) => dirs.filter((dir) => isDirectory(join(root, dir))).map((dir) => `${dir}/**`);
	const testPaths = present(TEST_DIRS);
	const codePaths = present(CODE_DIRS);
	const command = detectTestCommand(root);
	const verification = command ? [command] : [];
	const warnings = [];
	if (!command) {
		warnings.push(
			"no test command was found (package.json test script, Makefile test target, Cargo.toml or go.mod); defaultVerification is empty",
		);
	}
	const config = {
		$schema: SCHEMA_URL,
		version: 1,
		locale: "en",
		agents: {
			code: {
				mode: "write",
				category: "implementation",
				allowedPaths: codePaths.length > 0 ? codePaths : ["src/**"],
				defaultVerification: [...verification],
			},
			test: {
				mode: "write",
				category: "test",
				allowedPaths: testPaths.length > 0 ? testPaths : ["test/**"],
				defaultVerification: [...verification],
			},
			security: {
				mode: "read-only",
				category: "audit",
				allowedPaths: [],
				defaultVerification: [],
			},
		},
		specs: { dir: "specs" },
	};
	return { config, warnings };
}

const ADOPTED_KEYS = new Set(["version", "agents", "impactRules"]);
const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// The proposal from an agents.config.json's parsed content (spec 0019 R1.1,
// R1.3, R1.4): its agents and impact rules, without the reserved `lead` agent
// and its rules, without unknown top-level keys (counted, never named), and
// with the fields `inferConfig` fills. The result still goes through
// `planInit`, so every check of the proposal applies to it.
export function adoptConfig(imported) {
	const warnings = [];
	const source = isPlainObject(imported) ? imported : {};
	const config = { $schema: SCHEMA_URL, version: 1, locale: "en" };
	const isLead = (name) => foldCase(name) === "lead";
	if (isPlainObject(source.agents)) {
		config.agents = {};
		for (const [name, agent] of Object.entries(source.agents)) {
			if (isLead(name)) {
				warnings.push(`agent ${JSON.stringify(name)} left out: "lead" is the main session (spec 0016)`);
			} else config.agents[name] = agent;
		}
	} else if (source.agents !== undefined) config.agents = source.agents;
	if (Array.isArray(source.impactRules)) {
		config.impactRules = [];
		for (const rule of source.impactRules) {
			if (isPlainObject(rule) && typeof rule.agent === "string" && isLead(rule.agent)) {
				const label = typeof rule.rule === "string" ? ` ${JSON.stringify(rule.rule)}` : "";
				warnings.push(`impact rule${label} left out: its agent is "lead", the main session (spec 0016)`);
			} else config.impactRules.push(rule);
		}
	} else if (source.impactRules !== undefined) config.impactRules = source.impactRules;
	config.specs = { dir: "specs" };
	const unknown = Object.keys(source).filter((key) => !ADOPTED_KEYS.has(key)).length;
	if (unknown > 0) {
		warnings.push(`${unknown} top-level key${unknown === 1 ? "" : "s"} of agents.config.json left out: aria.config.json does not take them`);
	}
	return { config, warnings };
}

const AGENT_FIELDS = ["mode", "category", "allowedPaths", "defaultVerification"];
const RULE_FIELDS = ["agent", "requirement", "match"];

// The fields of `before` and `after` that differ, each as { before, after }.
function differingFields(before, after, fields) {
	const out = {};
	for (const field of fields) {
		if (!isDeepStrictEqual(before?.[field], after?.[field])) out[field] = { before: before?.[field], after: after?.[field] };
	}
	return out;
}

// What replacing `current` by `proposed` changes (spec 0019 R2.1): agents and
// impact rules added, removed and changed. Rules are keyed by their `rule`.
export function configChanges(current, proposed) {
	const before = isPlainObject(current?.agents) ? current.agents : {};
	const after = isPlainObject(proposed?.agents) ? proposed.agents : {};
	const added = [];
	const removed = [];
	const changed = [];
	for (const [name, agent] of Object.entries(after)) {
		if (!Object.hasOwn(before, name)) {
			added.push({ name, mode: agent?.mode, allowedPaths: agent?.allowedPaths, defaultVerification: agent?.defaultVerification });
			continue;
		}
		const fields = differingFields(before[name], agent, AGENT_FIELDS);
		if (Object.keys(fields).length > 0) changed.push({ name, fields });
	}
	for (const name of Object.keys(before)) if (!Object.hasOwn(after, name)) removed.push(name);

	const keyed = (rules) =>
		new Map((Array.isArray(rules) ? rules : []).map((rule, index) => [typeof rule?.rule === "string" ? rule.rule : `#${index}`, rule]));
	const rulesBefore = keyed(current?.impactRules);
	const rulesAfter = keyed(proposed?.impactRules);
	const rules = { before: rulesBefore.size, after: rulesAfter.size, added: [], removed: [], changed: [] };
	for (const [name, rule] of rulesAfter) {
		if (!rulesBefore.has(name)) {
			rules.added.push(name);
			continue;
		}
		const fields = differingFields(rulesBefore.get(name), rule, RULE_FIELDS);
		if (Object.keys(fields).length > 0) rules.changed.push({ name, fields });
	}
	for (const name of rulesBefore.keys()) if (!rulesAfter.has(name)) rules.removed.push(name);
	return { added, removed, changed, impactRules: rules };
}

// Governance paths a territory entry can cover, beyond the entry's own text.
const GOVERNANCE_SAMPLES = [
	"aria.config.json",
	"agents.config.json",
	".claude/settings.json",
	".claude/agents/x.md",
	".claude/skills/x/SKILL.md",
	".claude/workflows/x.js",
	".claude/hooks/x.mjs",
	"CLAUDE.md",
	"AGENTS.md",
	".github/workflows/x.yml",
	".github/CODEOWNERS",
	"package.json",
	".mcp.json",
	".husky/pre-commit",
	".gitignore",
	".gitattributes",
	".npmrc",
	".vscode/tasks.json",
];

function coversGovernancePath(entry) {
	if (isGovernancePath(entry) || foldCase(entry) === "agents.config.json") return true;
	if (!/[*?[]/.test(entry)) return false;
	return GOVERNANCE_SAMPLES.some((sample) => fileMatchesRule(sample, [entry]));
}

// R2.9: a write agent whose territory reaches the files that govern ARIA.
function territoryWarnings(config) {
	const warnings = [];
	for (const [name, agent] of Object.entries(config.agents)) {
		if (agent.mode !== "write") continue;
		for (const entry of agent.allowedPaths) {
			if (coversGovernancePath(entry)) {
				warnings.push(
					`agent ${JSON.stringify(name)} can write ${JSON.stringify(entry)}, which covers a governance path (aria.config.json, agents.config.json, hooks or workflows)`,
				);
			}
		}
	}
	return warnings;
}

// The agent definition written for a write agent: its name, its territory.
export function renderAgentFile(name, agent) {
	const territory =
		agent.allowedPaths.length > 0 ? agent.allowedPaths.map((path) => `\`${path}\``).join(", ") : "none";
	return `---
name: ${name}
description: Implements work for the ${name} agent inside its territory, from an approved spec task. Use only for tasks the run controller dispatched to ${name}.
model: sonnet
effort: medium
tools: Read, Write, Edit, Bash, Grep, Glob
---

You are the **${name}** agent. Your territory is ${territory}; you write only inside the task's \`allowed_paths\`.

Read the spec and the task before writing. Run the task's verification and return the handoff JSON the prompt asks for, listing every file you changed. Never commit.
`;
}

function lstatOrNull(path) {
	try {
		return lstatSync(path);
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
		throw error;
	}
}

// Walks `relative` below `root` one component at a time. Reports the first
// component that is a symbolic link or not a directory (R2.11).
function pathProblem(root, relative) {
	const parts = relative.split("/");
	let current = "";
	for (let index = 0; index < parts.length; index += 1) {
		current = current === "" ? parts[index] : `${current}/${parts[index]}`;
		const stat = lstatOrNull(join(root, current));
		if (stat === null) return null;
		if (stat.isSymbolicLink()) return `${current} is a symbolic link; refusing to write through it`;
		if (index < parts.length - 1 && !stat.isDirectory()) return `${current} is not a directory`;
	}
	return null;
}

function checkAgents(config, problems) {
	for (const [name, agent] of Object.entries(config.agents)) {
		if (!AGENT_NAME_PATTERN.test(name)) {
			problems.push(`agents.${JSON.stringify(name)}: the agent name must match ${AGENT_NAME_PATTERN}`);
			continue;
		}
		for (const field of ["allowedPaths", "defaultVerification"]) {
			agent[field].forEach((entry, index) => {
				if (CONTROL_CHARACTER.test(entry)) {
					problems.push(`agents.${name}.${field}[${index}]: contains a newline or another control character`);
				} else if (INVISIBLE_CHARACTER.test(entry)) {
					problems.push(`agents.${name}.${field}[${index}]: contains a bidi control or a zero-width character`);
				}
			});
		}
		agent.allowedPaths.forEach((entry, index) => {
			if (entry.includes("`")) problems.push(`agents.${name}.allowedPaths[${index}]: contains a backtick`);
		});
	}
}

// Makes every check and returns { problems, config, warnings, files }, with
// `files` entries { path, action, content }. Nothing is written.
//
// `replace` lets an existing aria.config.json be planned as a `replace` (with
// `changes`), the file taking its other keys from the current one (spec 0019
// R2.1, R2.3); without it an existing file is a problem. `skipAgentFiles`
// plans no `.claude/agents/<name>.md` and warns about each missing one (R1.7).
export function planInit(root, config, warnings = [], { replace = false, skipAgentFiles = false } = {}) {
	const problems = [];
	try {
		normalizeConfig(config);
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		problems.push(...error.problems);
	}
	if (problems.length === 0) checkAgents(config, problems);
	const plan = { problems, config, warnings, files: [] };
	if (problems.length === 0) warnings.push(...territoryWarnings(config));

	const configStat = lstatOrNull(join(root, CONFIG_FILE));
	let configFile = { path: CONFIG_FILE, action: "create", content: `${JSON.stringify(config, null, 2)}\n` };
	if (configStat?.isSymbolicLink()) problems.push(`${CONFIG_FILE} is a symbolic link; refusing to write through it`);
	else if (configStat && !replace) {
		problems.push(`${CONFIG_FILE} already exists; aria init never overwrites it without --replace`);
	} else if (configStat) {
		if (!configStat.isFile()) problems.push(`${CONFIG_FILE} is not a regular file`);
		else if (configStat.nlink > 1) problems.push(`${CONFIG_FILE} has more than one hard link; refusing to write through it`);
		else {
			let current;
			try {
				current = JSON.parse(readFileSync(join(root, CONFIG_FILE), "utf8"));
			} catch {
				current = undefined;
			}
			if (!isPlainObject(current)) problems.push(`${CONFIG_FILE} cannot be read as a JSON object; fix or remove it by hand`);
			else if (problems.length === 0) {
				const merged = { ...current, agents: config.agents, impactRules: config.impactRules ?? [] };
				if (config.impactRules === undefined && !Object.hasOwn(current, "impactRules")) delete merged.impactRules;
				try {
					normalizeConfig(merged);
					plan.config = merged;
					plan.changes = configChanges(current, config);
					configFile = { path: CONFIG_FILE, action: "replace", content: `${JSON.stringify(merged, null, 2)}\n` };
				} catch (error) {
					if (!(error instanceof ConfigError)) throw error;
					problems.push(`${CONFIG_FILE} (current) with the proposed agents is invalid: ${error.problems.length} problem(s)`);
				}
			}
		}
	}
	// An invalid config cannot be planned further, so stop at its problems.
	if (problems.some((problem) => !problem.startsWith(CONFIG_FILE))) return plan;
	plan.files.push(configFile);

	const ignoreProblem = pathProblem(root, GITIGNORE);
	if (ignoreProblem) problems.push(ignoreProblem);
	else {
		const stat = lstatOrNull(join(root, GITIGNORE));
		if (stat === null) plan.files.push({ path: GITIGNORE, action: "create", content: ".aria/\n" });
		else if (!stat.isFile()) problems.push(`${GITIGNORE} is not a regular file`);
		else {
			const text = readFileSync(join(root, GITIGNORE), "utf8");
			if (text.split(/\r?\n/).some((line) => ARIA_IGNORED.has(line.trim()))) {
				plan.files.push({ path: GITIGNORE, action: "keep" });
			} else {
				const separator = text === "" || text.endsWith("\n") ? "" : "\n";
				plan.files.push({ path: GITIGNORE, action: "append", content: `${separator}.aria/\n` });
			}
		}
	}

	const writers = Object.entries(config.agents).filter(([name, agent]) => agent.mode === "write" && name !== "test");
	if (writers.length > 0) {
		const dirProblem = pathProblem(root, ".claude") ?? pathProblem(root, AGENTS_DIR);
		if (dirProblem) problems.push(dirProblem);
		else {
			for (const [name, agent] of writers) {
				const path = `${AGENTS_DIR}/${name}.md`;
				const stat = lstatOrNull(join(root, path));
				if (stat === null && skipAgentFiles) {
					warnings.push(`write agent ${JSON.stringify(name)} has no agent file ${path}; none was created`);
				} else if (stat === null) plan.files.push({ path, action: "create", content: renderAgentFile(name, agent) });
				else if (stat.isSymbolicLink()) problems.push(`${path} is a symbolic link; refusing to write through it`);
				else if (!stat.isFile()) problems.push(`${path} is not a regular file`);
				else plan.files.push({ path, action: "keep" });
			}
		}
	}
	return plan;
}

// A write that failed after its file was opened: the file may hold part of
// its content (#65).
class PartialWriteError extends Error {
	constructor(cause) {
		super(cause?.message ?? "write failed", { cause });
		this.code = cause?.code;
	}
}

// `write` is node's writeSync; tests pass one that fails.
function writeFile(root, file, write) {
	if (file.action === "replace") return replaceFile(root, file, write);
	const flags =
		file.action === "append"
			? constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW
			: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
	const fd = openSync(join(root, file.path), flags, 0o644);
	try {
		if (!fstatSync(fd).isFile()) throw new Error(`${file.path} is not a regular file`);
		try {
			write(fd, file.content);
		} catch (error) {
			throw new PartialWriteError(error);
		}
	} finally {
		closeSync(fd);
	}
}

// Replaces an existing file (spec 0019 R2.6). It opens without O_TRUNC (a FIFO
// never hangs, nothing is cut before the check) and without following a link,
// then requires through the handle a regular file with one link that is the
// file an lstat of the path, checked inside the top level, names. Only then
// does it truncate and write.
function replaceFile(root, file, write) {
	const path = join(root, file.path);
	const inside = realpathSync(path);
	if (!inside.startsWith(realpathSync(root) + sep)) throw new Error(`${file.path} resolves outside the repository`);
	const fd = openSync(path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const handle = fstatSync(fd);
		const named = lstatSync(inside);
		if (!handle.isFile()) throw new Error(`${file.path} is not a regular file`);
		if (handle.nlink !== 1) throw new Error(`${file.path} has more than one hard link`);
		if (handle.dev !== named.dev || handle.ino !== named.ino) throw new Error(`${file.path} changed while it was checked`);
		try {
			ftruncateSync(fd, 0);
			write(fd, file.content);
		} catch (error) {
			throw new PartialWriteError(error);
		}
	} finally {
		closeSync(fd);
	}
}

// A write that failed part way: `failed` is the path, `written` the paths
// already written in this run. `partial` is true when the failed file was
// opened by this run and may now be cut off: a retry would keep it, so the
// owner removes or fixes it first. The message holds only the error code.
export class InitWriteError extends Error {
	constructor(failed, written, code, partial = false) {
		super(`cannot write ${failed}${code ? ` (${code})` : ""}`);
		this.name = "InitWriteError";
		this.failed = failed;
		this.written = written;
		this.partial = partial;
	}
}

// What the owner reads when a write failed. A file this run opened and cut
// off would be kept by a retry, so the owner removes it first; aria init
// never deletes it (#65).
export function initWriteProblem(error) {
	return error.partial
		? `cannot write ${error.failed}; it may now be incomplete: remove it before running aria init again (aria.config.json was not written)`
		: `cannot write ${error.failed}; aria.config.json was not written, so aria init can run again`;
}

// Writes the plan's files, aria.config.json last so that a failed run can be
// run again (R2.1, R2.4). A file that exists by now fails the write and is
// left as it is. Deletes nothing, not even a file this run cut off part way.
// Throws an InitWriteError on the first failure.
export function writeInit(root, plan, { write = writeSync } = {}) {
	if (plan.problems.length > 0) throw new Error("the plan has problems; nothing is written");
	const ordered = [
		...plan.files.filter((file) => file.path !== CONFIG_FILE),
		...plan.files.filter((file) => file.path === CONFIG_FILE),
	];
	const written = [];
	for (const file of ordered) {
		if (file.action === "keep") continue;
		try {
			if (file.path.startsWith(`${AGENTS_DIR}/`)) mkdirSync(join(root, AGENTS_DIR), { recursive: true });
			writeFile(root, file, write);
		} catch (error) {
			const code = typeof error.code === "string" ? error.code : undefined;
			throw new InitWriteError(file.path, written, code, error instanceof PartialWriteError);
		}
		written.push(file.path);
	}
}

const FOUND_SUFFIX = / \(found: [\s\S]*\)$/;
// The parser's message quotes the pattern itself (S0010-FINAL-1): keep only
// the path and the problem, whatever the pattern holds (even " (found: ").
const PARSER_DETAIL = /^(contracts\.forbidden\[\d+\]\.pattern: not a valid regular expression)[\s\S]*$/;
const UNKNOWN_KEY = /^([\s\S]*): unknown key(?: \(did you mean "([^"]*)"\?\))?$/;

// R3.3, R3.4: the problems of a config that came from --from, without any
// value or key name taken from the file. Agent names stay named.
export function redactProblems(problems, config) {
	const agents = config && typeof config.agents === "object" && config.agents !== null ? Object.keys(config.agents) : [];
	const parents = agents.map((name) => `agents.${name}`);
	const groups = new Map();
	const out = [];
	for (const problem of problems) {
		const match = UNKNOWN_KEY.exec(problem);
		if (!match) {
			out.push(problem.replace(PARSER_DETAIL, "$1").replace(FOUND_SUFFIX, ""));
			continue;
		}
		const prefix = match[1];
		let parent = parents.filter((candidate) => prefix.startsWith(`${candidate}.`)).sort((a, b) => b.length - a.length)[0];
		parent ??= /^(impactRules\[\d+\]|contracts\.forbidden\[\d+\])\./.exec(prefix)?.[1];
		parent ??= ["evidence", "run", "contracts", "specs"].find((section) => prefix.startsWith(`${section}.`));
		parent ??= "root";
		let group = groups.get(parent);
		if (!group) {
			group = { count: 0, hints: new Set(), slot: out.length };
			groups.set(parent, group);
			out.push(null);
		}
		group.count += 1;
		if (match[2] !== undefined) group.hints.add(match[2]);
	}
	for (const [parent, group] of groups) {
		const hints = [...group.hints].map((hint) => ` (did you mean "${hint}"?)`).join("");
		out[group.slot] = `${parent}: ${group.count} unknown key${group.count === 1 ? "" : "s"}${hints}`;
	}
	return out;
}
