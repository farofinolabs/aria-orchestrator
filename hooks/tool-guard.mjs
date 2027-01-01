#!/usr/bin/env node
// Tool guard for the `PreToolUse`, `Stop` and `SubagentStop` hooks. Plan 0001
// P4, ported from bernardo-pet `scripts/agent-tool-guard.mjs`.
//
// An operational control, not a sandbox: a local process of the same user
// can get around any rule here. The real guarantee stays in the controller
// (`aria run accept` compares the real change) and in review.
//
// Rules:
// - for `aria-orchestrator:qa`, with or without a task (spec 0032): an allow
//   list and nothing else (Read, Grep, Glob, ToolSearch, a few plain Bash
//   reads, `aria run qa drive`, and the browser tools of the approved plan of
//   the open round), refused when it cannot be decided;
// - always, with or without a run, for any other actor: nobody writes the
//   approval
//   registry (`<git-common-dir>/aria/`), any `.git`, or a worktree pointer,
//   and nobody calls the approval hooks or the registry library through Bash,
//   by name or by a glob that matches one of their files (spec 0030);
// - always, for a subagent: no write to run state (`.aria/`, except
//   `.aria/handoffs/`), no lead-only run command, no `aria spec worktree`, no
//   opaque `node`, no `git push`, `gh release` (but `view` and `list`) or
//   `aria release plan`;
// - for the main session, while a run of this worktree is unfinished: no `git
//   switch` or `git checkout` that changes `HEAD`, and no write under another
//   spec's directory (spec 0028);
// - without a running task: nothing else is required;
// - with a running task: writes only in the actor's territory (from the
//   payload's `agent_type`; the main session is the `lead`), never in the
//   sensitive set; `mcp__*` and `NotebookEdit` denied; read-only agents run
//   only allow-listed read commands, with allowed flags per command; the
//   `pr` agent only publishes and reads with `gh`; no subagent runs
//   `aria release prepare`, or a command with an operand in a `.git` or in the
//   repository's git dir unless it only reads (spec 0030).
//
// Usage: node hooks/tool-guard.mjs   (hook: the event's JSON on stdin)
// Registered with `|| exit 2`, so a crash, including a module that fails to
// load, blocks the tool.

import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { REGISTRY_DIR, resolveCommonDir } from "../lib/approval-registry.mjs";
import { CONFIG_FILE, STATE_DIR, loadConfig } from "../lib/config.mjs";
import { foldCase, pathFitsTerritory } from "../lib/execution-graph.mjs";
import {
	isOneCommand,
	joinContinuations,
	prApiAllowed,
	simpleCommands,
	startsAnotherCommand,
	subagentReleaseProblem,
} from "../lib/push-gate.mjs";
import { hardenedGit } from "../lib/run-evidence.mjs";
import { TREE_ID, approvalStatus, approvedRunPlan, readManifest, unfinishedRunsHere } from "../lib/run-state.mjs";
import { feedsInterpreterHeredoc, shellTokens, withoutHeredocBodies } from "../lib/shell-tokens.mjs";

const WRITE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"];
// The tools every rule but the `qa` one is about: the matcher of the first
// `PreToolUse` entry. A second entry runs the guard for every tool.
const GUARDED_TOOLS = /^(?:Write|Edit|MultiEdit|NotebookEdit|Bash|Monitor|mcp__.*)$/;
// Compared exactly: a project's own agent named `qa` keeps its role.
const QA_AGENT = "aria-orchestrator:qa";
// Agents of the workflow control steps (and the generic ones of the manual
// protocol): they write handoffs only.
const CONTROLLER_AGENTS = ["general-purpose", "Explore", "claude", "controller"];
const HANDOFFS = `${STATE_DIR}/handoffs/**`;
// Claude Code names a plugin's agent `<plugin>:<agent>`. This plugin's own
// agents keep their role; another plugin's agent keeps its scoped name, which
// matches no role and no territory.
const PLUGIN_SCOPE = "aria-orchestrator:";

export function actorOf(payload) {
	if (!payload.agent_id) return "lead";
	const type = String(payload.agent_type ?? "unknown");
	const name = type.startsWith(PLUGIN_SCOPE) ? type.slice(PLUGIN_SCOPE.length) : type;
	// A subagent never acts as the main session, whatever it calls itself.
	return name.toLowerCase() === "lead" ? "subagent:lead" : name;
}

// --- Run state --------------------------------------------------------------

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

// Running tasks in any run of this worktree. Unreadable state counts as
// "unknown" and closes writes (fail closed inside a run).
export function activeTasks(root) {
	const base = join(root, STATE_DIR, "runs");
	if (!existsSync(base)) return { tasks: [], unreadable: false };
	const tasks = [];
	let unreadable = false;
	for (const runId of readdirSync(base)) {
		const manifest = readJson(join(base, runId, "manifest.json"));
		if (!manifest) {
			unreadable = true;
			continue;
		}
		if (manifest.state !== "running") continue;
		const tasksDir = join(base, runId, "tasks");
		if (!existsSync(tasksDir)) continue;
		for (const file of readdirSync(tasksDir)) {
			const state = readJson(join(tasksDir, file));
			if (!state) {
				unreadable = true;
				continue;
			}
			if (state.state === "running") tasks.push({ ...state, runId, spec: manifest.spec, manifest: { ...manifest, run_id: runId } });
		}
	}
	return { tasks, unreadable };
}

// The caller's territory, from the running tasks as the owner approved them
// (spec 0018), never from `tasks.md`. No readable approved plan, no territory.
function actorTerritory(root, config, actor, running) {
	const territory = [];
	const plans = new Map();
	for (const task of running) {
		if (!plans.has(task.manifest.run_id)) plans.set(task.manifest.run_id, approvedRunPlan(root, task.manifest));
		const plan = plans.get(task.manifest.run_id);
		if (!plan) continue;
		const node = plan.nodes.find((candidate) => candidate?.id === task.task_id);
		if (!node || node.owner_problems?.length > 0) continue;
		if (node.owner === actor && Array.isArray(node.allowed_paths)) territory.push(...node.allowed_paths);
	}
	if (actor === "lead") {
		for (const spec of new Set(running.map((task) => task.spec))) territory.push(`${config.specs.dir}/${spec}/**`);
		territory.push(HANDOFFS);
	}
	if (CONTROLLER_AGENTS.includes(actor)) territory.push(HANDOFFS);
	return territory;
}

// --- Paths ------------------------------------------------------------------

// Run state: whatever folds to a path under `.aria/`, except the handoffs
// spelled exactly. A case variant of them is run state too (spec 0026).
function isRunState(path) {
	if (!foldCase(path).startsWith(`${foldCase(STATE_DIR)}/`)) return false;
	return !(path === `${STATE_DIR}/handoffs` || path.startsWith(`${STATE_DIR}/handoffs/`));
}

// Every pattern below is lower case and tested against `foldCase(path)`.
const SENSITIVE_WRITE = [
	/^\.claude\/settings\.local\.json$/,
	/^\.git(\/|$)/,
	/(^|\/)\.env[^/]*$/,
	/(^|\/)\.dev\.vars[^/]*$/,
	/\.pem$/,
	/^node_modules(\/|$)/,
];

function isSensitiveWrite(path) {
	const folded = foldCase(path);
	return isRunState(path) || SENSITIVE_WRITE.some((pattern) => pattern.test(folded));
}

// Canonical path relative to the root; `null` when it escapes the root.
export function canonicalPath(root, cwd, rawPath) {
	if (typeof rawPath !== "string" || !rawPath) return null;
	const absolute = isAbsolute(rawPath) ? rawPath : resolve(cwd || root, rawPath);
	let realRoot;
	try {
		realRoot = realpathSync(root);
	} catch {
		realRoot = root;
	}
	let probe = absolute;
	const missing = [];
	while (!existsSync(probe) && dirname(probe) !== probe) {
		missing.unshift(probe.slice(dirname(probe).length + 1));
		probe = dirname(probe);
	}
	let realProbe;
	try {
		realProbe = realpathSync(probe);
	} catch {
		return null;
	}
	const rel = relative(realRoot, join(realProbe, ...missing));
	if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
	return rel.split(sep).join("/");
}

function danglingLink(path) {
	try {
		return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null;
	} catch {
		return null;
	}
}

// Real absolute path (nearest existing ancestor resolved). A dangling
// symlink is followed to its target: writing to it creates the target.
function realTarget(base, rawPath, depth = 0) {
	if (typeof rawPath !== "string" || !rawPath || depth > 40) return null;
	let probe = isAbsolute(rawPath) ? resolve(rawPath) : resolve(base, rawPath);
	const missing = [];
	while (!existsSync(probe) && dirname(probe) !== probe) {
		const link = danglingLink(probe);
		if (link !== null) return realTarget(dirname(probe), join(link, ...missing), depth + 1);
		missing.unshift(probe.slice(dirname(probe).length + 1));
		probe = dirname(probe);
	}
	try {
		return join(realpathSync(probe), ...missing);
	} catch {
		return null;
	}
}

function inside(child, parent) {
	return child === parent || child.startsWith(`${parent}${sep}`);
}

// The shared registry lives outside the worktree root, where `canonicalPath`
// gives `null`. Both the lexical and the real path are checked, so neither
// `..` nor a symlink reaches it.
export function protectedPathProblem(root, cwd, rawPath) {
	if (typeof rawPath !== "string" || !rawPath) return null;
	const base = cwd || root;
	const lexical = isAbsolute(rawPath) ? resolve(rawPath) : resolve(base, rawPath);
	const real = realTarget(base, rawPath);
	const candidates = [lexical, real].filter(Boolean);
	let realRoot;
	try {
		realRoot = realpathSync(root);
	} catch {
		realRoot = resolve(root);
	}
	const commonDir = resolveCommonDir(realRoot);
	if (commonDir) {
		const registry = foldCase(join(commonDir, REGISTRY_DIR));
		if (candidates.some((path) => inside(foldCase(path), registry))) {
			return "shared approval registry: only the approval hooks write it";
		}
		const worktrees = foldCase(join(commonDir, "worktrees"));
		const isPointer = (candidate) => {
			const path = foldCase(candidate);
			const parts = relative(worktrees, path).split(sep);
			return inside(path, worktrees) && parts.length === 2 && ["gitdir", "commondir"].includes(parts[1]);
		};
		if (candidates.some(isPointer)) return "git worktree pointers are not written by a tool";
	}
	// The `.git` of any worktree, not only this session's: rewriting another
	// worktree's `.git` would point its common dir at a forged registry.
	if (
		candidates.some(
			(path) =>
				path.split(sep).some((part) => foldCase(part) === ".git") ||
				foldCase(path).endsWith(`${sep}approval-events.jsonl`),
		)
	) {
		return "`.git` and the approval registry are not written by a tool";
	}
	// A hardlink to the registry would have another path: a file with more
	// than one link is not edited by a tool.
	if (real) {
		try {
			const stat = lstatSync(real);
			if (stat.isFile() && stat.nlink > 1) return "a hardlinked file is not written by a tool";
		} catch {
			// Target does not exist yet.
		}
	}
	return null;
}

function writeVerdict(path, territory) {
	if (path === null) return "path outside the repository root (or a symlink escape)";
	const folded = foldCase(path);
	if (isSensitiveWrite(path)) return `${path} is in the run's sensitive set`;
	if (folded === ".claude/settings.json" && !territory.some((entry) => foldCase(entry) === folded)) {
		return ".claude/settings.json is outside the running task's territory";
	}
	if (!pathFitsTerritory(path, territory)) {
		return `${path} is outside the running task's territory (${territory.join(", ") || "none"})`;
	}
	return null;
}

// --- Bash -----------------------------------------------------------------

// The approval channel's files, matched per word of the command (spec 0009
// R3): a word names one when one of its path components is one of these
// names, or, holding a glob, a brace, a `[...]` class or a `$` expansion, can
// expand to one. `test/prompt-hook.test.mjs` names none (R3.3). A textual
// heuristic, not a parser: an import built from pieces at run time gets
// through, and the controller still checks where an approval came from.
const APPROVAL_CHANNEL_FILES = ["prompt-hook.mjs", "question-hook.mjs", "approval-registry.mjs", "approval-events.jsonl"];
// A pattern is also held against the names without their extension:
// `prompt-h?ok` is refused (R3.2).
const APPROVAL_CHANNEL_NAMES = [
	...APPROVAL_CHANNEL_FILES,
	...APPROVAL_CHANNEL_FILES.map((name) => name.replace(/\.[a-z]+$/, "")),
];
// Quotes and escapes only group or join: `"approval-"events.jsonl` is one word.
const QUOTING = /['"\\]/g;
// Words end at blanks and shell punctuation; `=` and `:` split an assignment
// (`F=approval-events.jsonl`) and a path list. A comma does not: it belongs
// to a brace (`{prompt,question}-hook.mjs`).
const WORD_BREAK = /[\s;&|<>()`=:]+/;
const EXPANSION = /\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\$[0-9@*#?$!-]|\{[^}]*\}|\[[^\]]*\]|[*?]/g;
// File extensions and separators say nothing about which file a pattern
// expands to: `*.mjs` alone is not a match.
const NON_NAMING = /\.mjs|\.jsonl|\.json|\.js|[./-]/g;

function escapeRegex(text) {
	return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// The parts of a path component that are fixed text, and the pattern of the
// whole component with every expansion made a wildcard.
function componentPattern(component) {
	const literals = component.split(EXPANSION);
	const wildcards = component.match(EXPANSION) ?? [];
	let source = escapeRegex(literals[0]);
	wildcards.forEach((wildcard, index) => {
		source += /^\[|^\?$/.test(wildcard) ? "." : ".*";
		source += escapeRegex(literals[index + 1]);
	});
	return { literals, expands: wildcards.length > 0, pattern: new RegExp(`^${source}$`) };
}

// The names without extension, as text anywhere in the command, unless the
// test-file suffix follows (R3.3). This keeps every denial of the old
// substring match (R3.4): `${X-question-hook.mjs}`, `{prompt-hook.mjs,x}`,
// `F=question-hook; node $F.mjs`, `import('...approval-registry.mjs?x')`.
const CHANNEL_STEM = /prompt-hook|question-hook|approval-registry|approval-events/g;
const TEST_SUFFIX = ".test.mjs";
const SHELL_REWRITE = /[$`{}|;&<>()\n]/;

// --- Globs of the channel's files (spec 0030, R4.1, R4.3 to R4.5) ------------

const VARIABLE = /\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\$[0-9@*#?$!-]/g;
const GLOB = /[*?]|\[[^\]]+\]/;
// `*` with an optional extension stays allowed, as in spec 0009 R3.3.
const ANY_NAME = /^\*+(\.[A-Za-z0-9]+)?$/;
const BRACE_LIMIT = 256;

const fold = (text) => text.toUpperCase().toLowerCase();

// The first brace of a word a shell expands: its bounds and alternatives.
function findBrace(word) {
	for (let start = word.indexOf("{"); start >= 0; start = word.indexOf("{", start + 1)) {
		if (word[start - 1] === "$") continue;
		let depth = 0;
		let from = start + 1;
		const alternatives = [];
		for (let at = start; at < word.length; at += 1) {
			if (word[at] === "{") depth += 1;
			else if (word[at] === "," && depth === 1) {
				alternatives.push(word.slice(from, at));
				from = at + 1;
			} else if (word[at] === "}") {
				depth -= 1;
				if (depth > 0) continue;
				const last = word.slice(from, at);
				if (alternatives.length > 0) return { start, end: at + 1, alternatives: [...alternatives, last] };
				const range = /^(?:(-?\d+)\.\.(-?\d+)|([A-Za-z])\.\.([A-Za-z]))(?:\.\.-?\d+)?$/.exec(last);
				if (!range) break;
				const [first, final] = range[1] === undefined ? [range[3], range[4]].map((c) => c.charCodeAt(0)) : [range[1], range[2]].map(Number);
				const size = Math.abs(final - first) + 1;
				const step = Math.sign(final - first);
				// A step only leaves some of these out.
				const values = Array.from({ length: Math.min(size, BRACE_LIMIT + 1) }, (_, index) => {
					const value = first + step * index;
					return range[1] === undefined ? String.fromCharCode(value) : String(value);
				});
				return { start, end: at + 1, alternatives: values };
			}
		}
	}
	return null;
}

// The words a shell makes of a word's braces; `null` when there are too many.
function braceWords(word) {
	// The search for a brace grows with the square of the word.
	if (word.length > 4096 && word.includes("{")) return null;
	const queue = [word];
	const done = [];
	while (queue.length > 0) {
		const current = queue.pop();
		const brace = findBrace(current);
		if (!brace) {
			done.push(current);
			continue;
		}
		for (const alternative of brace.alternatives) queue.push(current.slice(0, brace.start) + alternative + current.slice(brace.end));
		if (queue.length + done.length > BRACE_LIMIT) return null;
	}
	return done;
}

// `[…]` without its brackets, as a test of one character. A POSIX class takes
// any.
function classTest(body) {
	if (body.includes("[")) return () => true;
	const negated = /^[!^]/.test(body);
	const set = negated ? body.slice(1) : body;
	return (char) => {
		let found = false;
		for (let at = 0; at < set.length; at += 1) {
			if (set[at + 1] === "-" && at + 2 < set.length) {
				found ||= char >= set[at] && char <= set[at + 2];
				at += 2;
			} else found ||= char === set[at];
		}
		return found !== negated;
	};
}

// A shell glob held against one name. No regular expression: many `*` would
// make one backtrack for ever.
function globMatches(pattern, name) {
	const bracket = /\[[!^]?\]?(?:\[[:.=][^\]]*\]|[^\]])*\]/y;
	let ends = new Set([0]);
	for (let at = 0; at < pattern.length && ends.size > 0; at += 1) {
		const char = pattern[at];
		if (char === "*") {
			const first = Math.min(...ends);
			ends = new Set(Array.from({ length: name.length - first + 1 }, (_, index) => first + index));
			continue;
		}
		let test = char === "?" ? () => true : (other) => other === char;
		bracket.lastIndex = at;
		const found = char === "[" ? bracket.exec(pattern) : null;
		if (found) {
			test = classTest(found[0].slice(1, -1));
			at += found[0].length - 1;
		}
		ends = new Set([...ends].filter((end) => end < name.length && test(name[end])).map((end) => end + 1));
	}
	return ends.has(name.length);
}

// As the shell matches it, or as a file system that folds case would.
const matchesName = (pattern, name) => globMatches(pattern, name) || globMatches(fold(pattern), fold(name));

// Only names are read. A directory that is not there holds none; `null` is one
// that cannot be read (R4.3).
function namesIn(directory) {
	try {
		return readdirSync(directory);
	} catch (error) {
		return error.code === "ENOENT" || error.code === "ENOTDIR" ? [] : null;
	}
}

// Whether a word holds a glob of a channel file. `dirs` are the directories it
// may be read from; `unknown` says one of them cannot be told (R4.5).
function globNamesChannel(piece, { dirs, unknown }) {
	if (!/[*?[{]/.test(piece)) return false;
	const expanded = braceWords(piece);
	// Too many to expand: any name, and none of them is exempt.
	const words = expanded ?? [`${piece.slice(0, piece.indexOf("{"))}*${piece.slice((piece.lastIndexOf("}") + 1) || piece.length)}`];
	const braced = !expanded || expanded.length > 1 || expanded[0] !== piece;
	return words.some((word) => {
		const parts = word.split("/");
		return parts.some((part, index) => {
			if (part === "" || (!braced && !GLOB.test(part.replace(VARIABLE, "")))) return false;
			if (expanded && ANY_NAME.test(part)) return false;
			const pattern = part.replace(VARIABLE, "*");
			if (!APPROVAL_CHANNEL_FILES.some((name) => matchesName(pattern, name))) return false;
			const prefix = parts.slice(0, index).map((entry) => `${entry}/`).join("");
			if (/[$`*?{]|\[[^\]]+\]/.test(prefix) || prefix.startsWith("~")) return true;
			if (unknown && !isAbsolute(prefix)) return true;
			return (isAbsolute(prefix) ? [prefix] : dirs.map((dir) => `${dir}/${prefix}`)).some((directory) => {
				const names = namesIn(directory);
				return names === null || names.some((name) => APPROVAL_CHANNEL_FILES.includes(fold(name)) && matchesName(pattern, name));
			});
		});
	});
}

function isDirectory(path) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

// Reads the command's words in order, following `cd` and `pushd` (R4.5). A move
// that may not happen keeps the directory it left as well.
function globsApprovalChannel(command, cwd) {
	// Substitutions are expansions of the word that holds them; what they run
	// is read after the rest.
	const inner = [];
	let text = command.replace(QUOTING, "").replace(/\$\{[^}]*\}/g, "$_");
	for (let round = 0; round < 16; round += 1) {
		const next = text.replace(/\$\(([^()]*)\)|`([^`]*)`|[<>]\(([^()]*)\)/g, (_, dollar, tick, process) => {
			inner.push(dollar ?? tick ?? process);
			return "$_";
		});
		if (next === text) break;
		text = next;
	}
	const seen = new Set([cwd]);
	let dirs = [cwd];
	let unknown = false;

	const read = (source) => {
		// A redirection starts no command, and `[[:alpha:]]` is not cut at `:`.
		const parts = source
			.replace(/\d*>&(\d+|-)?|&>>?/g, " > ")
			.replace(/\[[!^]?(?:[^\][\s/]*\[:[a-z]+:\])+[^\][\s/]*\]/g, "?")
			.split(/(\|\||&&|;|\||&|\n|\(|\))/);
		let grouped = 0;
		let conditional = false;
		for (let at = 0; at < parts.length; at += 2) {
			const before = parts[at - 1] ?? "";
			const after = parts[at + 1] ?? "";
			if (before === "(") grouped += 1;
			if (before === ")") grouped -= 1;
			if (before === ";" || before === "\n") conditional = false;
			const words = parts[at].split(/[\s<>]+/).filter(Boolean);
			const head = words.findIndex((word) => !/^\w+=/.test(word) && !SHELL_LEAD_WORDS.has(word) && word !== "{" && word !== "command");
			for (const [index, word] of words.entries()) {
				if (word.split(/[=:]/).some((piece) => globNamesChannel(piece, { dirs, unknown }))) return true;
				if (word !== "cd" && word !== "pushd" && word !== "popd") continue;
				const target = words.slice(index + 1).find((entry) => !entry.startsWith("-") || entry === "-");
				// Run here for sure: the command's own `cd`, outside a group or a
				// pipe, after nothing that may skip it.
				const sure =
					index === head &&
					grouped <= 0 &&
					before !== "(" &&
					before !== "|" &&
					after !== "|" &&
					after !== "&" &&
					before !== "||" &&
					(before !== "&&" || !conditional);
				if (word === "popd" || target === "-" || (word === "pushd" && target === undefined)) {
					dirs = [...seen].slice(0, 16);
					// Too many places to follow.
					unknown ||= seen.size > 16;
				} else if (target === undefined || /[$`*?[{]/.test(target) || target.startsWith("~")) {
					unknown = true;
				} else {
					const moved = dirs.map((dir) => resolve(dir, target));
					for (const dir of moved) seen.add(dir);
					if (sure && moved.every(isDirectory)) {
						dirs = moved;
						if (isAbsolute(target)) unknown = false;
					} else dirs = [...new Set([...dirs, ...moved])];
					// Too many places to follow.
					if (dirs.length > 16) {
						dirs = [cwd];
						unknown = true;
					}
				}
			}
			if (head >= 0 && !["cd", "pushd"].includes(words[head])) conditional = true;
		}
		return false;
	};

	if (read(text)) return true;
	if (inner.length === 0) return false;
	dirs = [...seen].slice(0, 16);
	unknown ||= seen.size > 16;
	return inner.some(read);
}

export function namesApprovalChannel(command, cwd = process.cwd()) {
	// Lower case: on a case-insensitive file system (macOS by default)
	// `PROMPT-HOOK.MJS` opens the same file. Upper case first, so the long s
	// (U+017F), which APFS folds to `s`, becomes `s` too. Quotes and
	// backslashes only join.
	const text = command.toUpperCase().toLowerCase().replace(QUOTING, "");
	// The test-file exemption holds only for a plain command: an expansion,
	// a pipe or a second command could strip the suffix back off
	// (`${V%.test.mjs}`, `basename ... .test.mjs`, `| sed s/.test//`).
	const plain = !SHELL_REWRITE.test(command);
	for (const match of text.matchAll(CHANNEL_STEM)) {
		if (!plain || !text.startsWith(TEST_SUFFIX, match.index + match[0].length)) return true;
	}
	for (const word of text.split(WORD_BREAK)) {
		// A brace may hold a `/` (`{hooks/prompt,x}-hook.mjs`): it becomes a
		// wildcard before the word is cut into path components.
		for (const component of word.replace(/\{[^}]*\}/g, "*").split("/")) {
			if (component === "") continue;
			if (APPROVAL_CHANNEL_FILES.includes(component)) return true;
			const { literals, expands, pattern } = componentPattern(component);
			if (!expands) continue;
			// R3.2: an expansion that could produce a name and keeps some of that
			// name as fixed text (`approval-ev*`, `prompt-h?ok.mjs`, `*hook.mjs`).
			const naming = literals.map((literal) => literal.replace(NON_NAMING, "")).some((text) => text.length >= 3);
			if (naming && APPROVAL_CHANNEL_NAMES.some((name) => pattern.test(name))) return true;
		}
	}
	// R4.1 (spec 0030): a glob, however short, read against the directory. The
	// original text: a directory keeps its case.
	return globsApprovalChannel(command, cwd);
}

// Code opaque to the guard, denied to a subagent in any state: `node` as a
// command (not as an argument, as in `rg node -e`), with any inline-code
// flag, loaders, or a program read from stdin (`node -`, `… | node`).
const NODE_INLINE_FLAG =
	/^(--(eval|print|input-type|import|require|loader|experimental-loader)(=.*)?|-[a-zA-Z]*[epri][a-zA-Z]*)$/;
const COMMAND_PREFIX = new Set(["env", "exec", "command", "time", "nice"]);

export function opaqueNodeInvocation(command) {
	const parts = command.split(/(\|\||&&|;|\||\n)/);
	for (let index = 0; index < parts.length; index += 2) {
		const piped = parts[index - 1] === "|";
		const tokens = shellTokens(parts[index].trim());
		let start = 0;
		while (
			start < tokens.length &&
			(/^\w+=/.test(tokens[start]) ||
				COMMAND_PREFIX.has(tokens[start]) ||
				(start > 0 && tokens[start].startsWith("-") && tokens[start - 1] === "env"))
		) {
			start += 1;
		}
		if (!/(^|\/)node(js)?$/.test(tokens[start] ?? "")) continue;
		const options = [];
		let script = null;
		let stdin = false;
		for (const token of tokens.slice(start + 1)) {
			// `< file` and `<<EOF` feed the program on stdin; they are not its
			// script (plan 0001 P7).
			if (/^<(?!\()/.test(token)) {
				stdin = true;
				break;
			}
			if (token === "-" || !token.startsWith("-")) {
				script = token;
				break;
			}
			options.push(token);
		}
		if (script === "-" || options.some((token) => NODE_INLINE_FLAG.test(token))) return true;
		if (script === null && (piped || stdin || /<(?!\()/.test(parts[index]))) return true;
	}
	return false;
}

// Commands no subagent runs during a task: content opaque to the guard, or
// git operations the Lead serialises.
const OPAQUE_OR_GIT_WRITE = [
	[/\b(bash|sh|zsh|dash)\s+-c\b/, "a nested shell"],
	[/\bpython3?\s+-c\b/, "python -c"],
	[/\beval\b/, "eval"],
	[
		/\bgit\s+(commit|push|checkout|switch|reset|stash|rebase|merge|worktree|config|clean|restore|rm|mv|add|update-index|update-ref|tag|branch\s+-[dDmM])\b/,
		"git that changes the index or a branch",
	],
];

// Write targets visible in the command (a documented heuristic: the
// comparison with the real change at `accept` decides).
// The operands of `mkdir`: creating a directory a territory lives in (an
// ancestor of a `dir/**` pattern) writes nothing the task could not write.
export function mkdirTargets(fullCommand) {
	const command = withoutHeredocBodies(fullCommand);
	const targets = [];
	for (const segment of command.split(/\|\||&&|;|\||\n/)) {
		const [head, ...rest] = shellTokens(segment.trim());
		if (head === "mkdir") targets.push(...rest.filter((token) => !token.startsWith("-")));
	}
	return targets;
}

function holdsTerritory(path, territory) {
	return path !== null && territory.some((pattern) => !pattern.startsWith("!") && pattern.startsWith(`${path.replace(/\/+$/, "")}/`));
}

export function bashWriteTargets(fullCommand) {
	const command = withoutHeredocBodies(fullCommand);
	const targets = [];
	for (const match of command.matchAll(/(?:^|[^<>&\d])(?:\d?>>?|&>)\s*([^\s;&|<>]+)/g)) targets.push(match[1]);
	for (const segment of command.split(/\|\||&&|;|\|/)) {
		const [head, ...rest] = shellTokens(segment.trim());
		const operands = rest.filter((token) => !token.startsWith("-"));
		if (head === "tee") targets.push(...operands);
		if (["rm", "touch", "mkdir", "truncate", "rmdir", "chmod", "chown"].includes(head)) {
			targets.push(...operands.slice(head === "chmod" || head === "chown" ? 1 : 0));
		}
		if (["cp", "ln", "install"].includes(head) && operands.length > 0) targets.push(operands.at(-1));
		if (head === "mv") targets.push(...operands);
		if (head === "sed" && rest.some((token) => /^-i/.test(token) || token === "--in-place")) {
			targets.push(...operands.slice(1));
		}
		if (head === "dd") for (const token of rest) if (token.startsWith("of=")) targets.push(token.slice(3));
	}
	return targets.filter((target) => !["/dev/null", "/dev/stderr", "/dev/stdout"].includes(target));
}

// Every operand of `ln`, not only the target: a hardlink made from the
// registry would give it another path.
export function linkOperands(command) {
	const operands = [];
	for (const segment of command.split(/\|\||&&|;|\|/)) {
		const [head, ...rest] = shellTokens(segment.trim());
		if (head === "ln") operands.push(...rest.filter((token) => !token.startsWith("-")));
	}
	return operands;
}

// Read-only auditors: an allow list by argv, with the flags allowed per
// subcommand — not a list of forbidden ones.
const GIT_READ = {
	status: /^(-s|--short|-b|--branch|--porcelain(=v[12])?|-z|-uno|--untracked-files=(no|normal|all))$/,
	diff: /^(--stat|--name-only|--name-status|--cached|--staged|--no-color|--color=never|-U\d+|--unified=\d+|-w|--ignore-all-space|-M|-z|--diff-filter=[ACDMRTUXB]+|--merge-base|--numstat|--shortstat|--word-diff|--exit-code|--quiet)$/,
	log: /^(--oneline|--stat|--name-only|--name-status|-n|-\d+|--max-count=\d+|--format=[^]*|--pretty=[^]*|--no-merges|--first-parent|--reverse|--graph|--decorate|--abbrev-commit|--since=[^]*|--until=[^]*|--author=[^]*|--grep=[^]*|--follow|-p|--patch|-z|--no-color)$/,
	show: /^(--stat|--name-only|--name-status|--format=[^]*|--pretty=[^]*|--oneline|--no-patch|-s|--no-color|-z)$/,
	"rev-parse":
		/^(--abbrev-ref|--short|--verify|--show-toplevel|--git-dir|--git-common-dir|--path-format=absolute|--is-inside-work-tree)$/,
	"ls-files": /^(-z|--others|--cached|--deleted|--modified|--exclude-standard|--full-name|-s|--stage)$/,
	blame: /^(-L|-w|-M|-C|-s|-e|--porcelain|-l)$/,
	"merge-base": /^(--is-ancestor|--all)$/,
	"cat-file": /^(-t|-s|-p|-e)$/,
};
const SEARCH_READ = {
	rg: /^(-n|-i|-l|-c|-w|-F|-e|-g|--glob=[^]*|-t\w*|--type=\w+|-A\d*|-B\d*|-C\d*|--hidden|--no-heading|--line-number|-S|--smart-case|--files|--files-with-matches|-m\d*|--max-count=\d+)$/,
	grep: /^(-[nilcrwFEHhsqvoR]+|-e|-A\d*|-B\d*|-C\d*|--include=[^]*|--exclude=[^]*|--exclude-dir=[^]*|-m\d*|--max-count=\d+|--color=never)$/,
};
const PLAIN_READ = new Set(["cat", "head", "tail", "wc", "ls", "pwd", "true", "echo", "sort", "uniq", "cut", "tr", "diff"]);
const ARIA_BIN = /(^|\/)bin\/aria\.mjs$/;

// `aria` commands that only read: the validators, scope, classify, status,
// and `run status`/`run ready`.
function ariaReadProblem(args) {
	const positionals = args.filter((arg) => !arg.startsWith("-"));
	const [command, sub] = positionals;
	if (["validate", "scope", "classify", "status"].includes(command)) return null;
	if (command === "run" && ["status", "ready"].includes(sub)) return null;
	return `aria ${[command, sub].filter(Boolean).join(" ")} is not a read command`;
}

function auditorSegmentProblem(tokens) {
	const [head, ...rest] = tokens;
	if (!head) return null;
	const command = head.replace(/^\/usr\/bin\//, "");
	if (command === "git") {
		const [subcommand, ...args] = rest[0] === "--no-pager" ? rest.slice(1) : rest;
		const allowed = GIT_READ[subcommand];
		if (!allowed) return `git ${subcommand ?? ""} is not in the read allow list`;
		const bad = args.filter((arg) => arg.startsWith("-") && arg !== "--" && !allowed.test(arg));
		return bad.length > 0 ? `flag not allowed for git ${subcommand}: ${bad.join(" ")}` : null;
	}
	if (SEARCH_READ[command]) {
		const bad = rest.filter((arg) => arg.startsWith("-") && arg !== "--" && !SEARCH_READ[command].test(arg));
		return bad.length > 0 ? `flag not allowed for ${command}: ${bad.join(" ")}` : null;
	}
	// sed has `w`, `W`, `e`, `r` and `R` inside its script: no cheap proof of a
	// pure read. Auditors read ranges with the Read tool.
	if (command === "sed") return "sed is not in the read allow list (use Read)";
	// The second operand of `uniq` is a file it writes. A lone `-` is an operand,
	// and every word after the first one or after `--` counts (spec 0030, R4.6).
	if (command === "uniq") {
		const first = rest.findIndex((arg) => arg === "-" || arg === "--" || !arg.startsWith("-"));
		const operands = first === -1 ? 0 : rest.length - first - (rest[first] === "--" ? 1 : 0);
		if (operands > 1) return "uniq with an output file";
	}
	if (command === "find") {
		return rest.some((arg) => /^-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)/.test(arg))
			? "find with an action that runs or writes"
			: null;
	}
	if (PLAIN_READ.has(command)) {
		return rest.some((arg) => /^-o|^--output/.test(arg)) ? `${command} with output to a file` : null;
	}
	if (command === "aria") return ariaReadProblem(rest);
	if (command === "node" && ARIA_BIN.test(rest[0] ?? "")) return ariaReadProblem(rest.slice(1));
	if (command === "node") return `node ${rest[0] ?? ""} is not in the read allow list`;
	return `${command} is not in the read allow list`;
}

export function auditorCommandProblem(command) {
	if (/\$\(|`|<\(|>\(/.test(command)) return "command or process substitution is not allowed";
	if (/(^|[^<>&\d])\d?>>?|&>/.test(command)) return "redirection to a file is not allowed";
	if (/;|&&|\|\||&\s*$/.test(command) || startsAnotherCommand(command)) return "chaining commands is not allowed";
	for (const segment of command.split("|")) {
		const problem = auditorSegmentProblem(shellTokens(segment.trim()));
		if (problem) return problem;
	}
	return null;
}

// The `pr` agent publishes and reads with `gh`, one plain command, nothing
// chained; anything else is held to the auditors' read rules. Its `gh api` is
// a GET of a repository, judged as the push gate judges it (spec 0002, R3.4).
const GH_PUBLISH_OR_READ = /^gh (pr (create|ready|edit|comment|view|list|diff|checks)|issue view)(\s|$)/;
const GH_API = /^gh api(\s|$)/;

export function prCommandProblem(command) {
	const chained = /[;&|`>]|\$\(/.test(command);
	if (GH_PUBLISH_OR_READ.test(command) && !chained && isOneCommand(command)) return null;
	if (GH_API.test(command) && !chained && prApiAllowed(command)) return null;
	return auditorCommandProblem(command);
}

// Run commands reserved to the main session: recording an approval,
// resuming, freeing a lock, cancelling, choosing what `/loop` follows. A
// subagent that cancelled its own run would keep its change out of `accept`.
const LEAD_ONLY_RUN = /\b(aria|aria\.mjs)\b[^\n]*\brun\s+(record-approval|resume|recover-lock|cancel|select)\b/;

const CONTROLLER_TYPE = "aria-orchestrator:controller";

// The options of `bin/aria.mjs` that take a value (`OPTIONS`, type
// "string"): their value is not a subcommand (`aria --root . run plan`).
// test/tool-guard.test.mjs keeps this list equal to the CLI's.
export const ARIA_VALUE_OPTIONS = new Set([
	"base", "carry", "category", "checks", "event", "file", "files", "from", "head",
	"manual", "pr", "reason", "repro", "requirement", "root", "sessions-dir",
]);

// A shell line read for the aria subcommands it runs (R4.7 to R4.10,
// SEC-0014-F1, R1, R3). Not a shell parser: it knows quotes, backslash
// escapes, command breaks outside quotes and redirections, and errs on the
// side of denying. Variables, `eval`, aliases and unlisted wrappers stay
// beyond it (design.md §4).
//
// `commandPieces` cuts the line at every break outside quotes: lists, pipes,
// background `&` (not the `&` of `2>&1`, `&>` or `>&`), subshells, groups
// and command substitution. Each piece is a list of words, quotes removed
// and escapes resolved, so `FOO="a b"` and `'run plan'` are one word each.
function commandPieces(line) {
	const pieces = [];
	let words = [];
	let word = null;
	const endWord = () => {
		if (word !== null) words.push(word);
		word = null;
	};
	const endPiece = () => {
		endWord();
		if (words.length > 0) pieces.push(words);
		words = [];
	};
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index];
		const next = line[index + 1];
		if (char === "\\") {
			if (next === "\n") {
				index += 1;
				endWord();
				continue;
			}
			word = (word ?? "") + (next ?? "");
			index += 1;
			continue;
		}
		if (char === "'" || char === '"') {
			const close = line.indexOf(char, index + 1);
			const end = close < 0 ? line.length : close;
			word = (word ?? "") + line.slice(index + 1, end);
			index = end;
			continue;
		}
		if (char === " " || char === "\t") {
			endWord();
			continue;
		}
		const previous = line[index - 1];
		const redirecting = char === "&" && (next === ">" || previous === ">" || previous === "<");
		if (!redirecting && (char === "\n" || char === ";" || char === "|" || char === "&" || "(){}`".includes(char))) {
			endPiece();
			continue;
		}
		if (char === "$" && next === "(") {
			endPiece();
			index += 1;
			continue;
		}
		word = (word ?? "") + char;
	}
	endPiece();
	return pieces;
}

// A redirection word (`>f`, `2>&1`, `&>f`, `<f`, `>>`): dropped, and when the
// operator stands alone, the word after it (its target) goes with it.
const REDIRECTION = /^\d*(>>?|<<?|&>>?|>&|<&)/;
const BARE_REDIRECTION = /^\d*(>>?|<<?|&>>?|>&|<&)$/;

function withoutRedirections(words) {
	const kept = [];
	for (let index = 0; index < words.length; index += 1) {
		if (BARE_REDIRECTION.test(words[index])) {
			index += 1;
			continue;
		}
		if (REDIRECTION.test(words[index])) continue;
		kept.push(words[index]);
	}
	return kept;
}

// The positional words after an `aria` program word: options, `--opt=value`
// and the value of a value-taking option are dropped; after `--` every word
// is positional, as for `parseArgs`. A quoted word with spaces is split
// again (`aria 'run plan'` dispatches as `run plan`, R1.3).
function ariaPositionals(tokens) {
	const words = [];
	let optionsEnded = false;
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (!optionsEnded && token === "--") {
			optionsEnded = true;
			continue;
		}
		if (!optionsEnded && token.startsWith("-") && token !== "-") {
			const name = token.replace(/^--?/, "");
			if (!name.includes("=") && ARIA_VALUE_OPTIONS.has(name)) index += 1;
			continue;
		}
		words.push(...token.split(/\s+/).filter(Boolean));
	}
	return words;
}

// Words a shell skips before the program it runs.
const SHELL_LEAD_WORDS = new Set(["!", "if", "then", "else", "elif", "do", "while", "until", "builtin", "coproc", "noglob"]);
// Programs that run another program named among their own arguments. When
// one of these is the program, any `aria` word after it is taken as the
// program it runs (`env -i aria …`, `time -p aria …`, `xargs -I {} aria …`,
// `node --title x bin/aria.mjs …`). This also denies `xargs grep aria usage`:
// a wrapper's argument named `aria` is read as the program.
const WRAPPER_PROGRAMS = new Set([
	"env", "nice", "timeout", "xargs", "stdbuf", "caffeinate", "time", "nohup", "exec", "command", "sudo",
	"setsid", "watch", "node", "nodejs", "npx", "bunx", "bun",
]);
// Shells whose `-c` string is a command line of its own.
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

const baseName = (word) => word.split("/").at(-1);
const isAriaWord = (word) => baseName(word) === "aria" || baseName(word) === "aria.mjs";

function ariaSubcommands(fullCommand, depth = 0) {
	const found = [];
	for (const piece of commandPieces(withoutHeredocBodies(fullCommand))) {
		const words = withoutRedirections(piece);
		let index = 0;
		while (index < words.length && (/^\w+=/.test(words[index]) || SHELL_LEAD_WORDS.has(words[index]))) index += 1;
		const program = words[index];
		if (program === undefined) continue;
		if (isAriaWord(program)) {
			found.push(ariaPositionals(words.slice(index + 1)));
			continue;
		}
		const name = baseName(program);
		if (SHELLS.has(name) && depth < 3) {
			const flag = words.findIndex((word, at) => at > index && /^-[a-z]*c[a-z]*$/.test(word));
			if (flag >= 0 && words[flag + 1] !== undefined) found.push(...ariaSubcommands(words[flag + 1], depth + 1));
			continue;
		}
		if (!WRAPPER_PROGRAMS.has(name)) continue;
		const at = words.findIndex((word, position) => position > index && isAriaWord(word));
		if (at >= 0) found.push(ariaPositionals(words.slice(at + 1)));
	}
	return found;
}

const LEAD_ONLY_RUN_WORDS = new Set(["record-approval", "resume", "recover-lock", "cancel", "select"]);

const runsAriaRelease = (command, subcommand) =>
	ariaSubcommands(command).some(([first, second]) => first === "release" && second === subcommand);

function subagentRunStateProblem(root, cwd, tool, input, path, agentType) {
	if (WRITE_TOOLS.includes(tool)) {
		return path !== null && isRunState(path) ? `${path} is in the run's sensitive set: run state is not written by a subagent` : null;
	}
	if (tool !== "Bash") return null;
	const command = String(input.command ?? "");
	if (LEAD_ONLY_RUN.test(command)) {
		return "run record-approval, resume, recover-lock, cancel and select belong to the main session";
	}
	for (const words of ariaSubcommands(command)) {
		// Spec 0032 (R2.5): of `run qa`, a subagent only drives.
		if (words[0] === "run" && words[1] === "qa" && words[2] !== "drive" && agentType !== CONTROLLER_TYPE) {
			return "run qa start, record and route belong to the main session (and the plugin's controller agent)";
		}
		// The same lead-only commands, in the forms the text pattern misses.
		if (words[0] === "run" && LEAD_ONLY_RUN_WORDS.has(words[1])) {
			return "run record-approval, resume, recover-lock, cancel and select belong to the main session";
		}
		if (words[0] === "usage") return "aria usage belongs to the main session";
		if (words[0] === "spec" && words[1] === "worktree") return "aria spec worktree belongs to the main session";
		if (words[0] === "run" && ["create", "plan", "record-review"].includes(words[1]) && agentType !== CONTROLLER_TYPE) {
			return "run create, run plan and run record-review belong to the main session (and the plugin's controller agent)";
		}
	}
	for (const target of bashWriteTargets(command)) {
		const resolved = canonicalPath(root, cwd, target);
		if (resolved !== null && isRunState(resolved)) {
			return `indirect write to ${resolved}: run state is not written by a subagent`;
		}
	}
	return null;
}

// --- Operands in the git dir (spec 0030, R4.2) -------------------------------

const WRITING_REDIRECTIONS = new Set([">", ">>", ">|", "&>", "&>>", "<>", ">&"]);
// `sort` writes with its `-o` or `-T` inside a cluster or a shortened long
// option too, which the auditors' check does not read.
const SORT_WRITES = /^-[A-Za-z]*[oT]|^--(o|t|co)/;

const onlyReads = (tokens) =>
	auditorSegmentProblem(tokens) === null &&
	!(tokens[0]?.replace(/^\/usr\/bin\//, "") === "sort" && tokens.some((token) => SORT_WRITES.test(token)));

// The paths a word of a command may hand over: itself, or the value attached
// to an option (`--log-file=.git/x`, `-o.git/x`).
function operandPaths(word, optionsEnded) {
	if (!word.startsWith("-")) return [word];
	const paths = optionsEnded ? [word] : [];
	const equals = word.indexOf("=");
	if (equals > 0) paths.push(word.slice(equals + 1));
	if (!word.startsWith("--")) {
		for (let at = 2; at < Math.min(word.length, 32) && /[A-Za-z0-9]/.test(word[at - 1]); at += 1) paths.push(word.slice(at));
	}
	return paths;
}

function gitDirProblem(root, cwd, command) {
	const realRoot = realTarget(root, root) ?? resolve(root);
	const rootPath = foldCase(realRoot);
	// Asked of git, not of `resolveCommonDir`: that one gives no answer for a
	// separate git dir. A failure here denies the call.
	let found;
	const gitDirs = () =>
		(found ??= hardenedGit(realRoot, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], {
			env: { GIT_DIR: undefined, GIT_COMMON_DIR: undefined, GIT_WORK_TREE: undefined },
		})
			.split("\n")
			.filter(Boolean)
			.map((dir) => foldCase(realTarget(realRoot, dir) ?? dir)));

	// Symbolic links resolved. What cannot be resolved counts as inside.
	const reaches = (base, path) =>
		(braceWords(path) ?? [path]).some((word) => {
			if (word === "") return false;
			const real = realTarget(base, word.replace(/^~(?=\/|$)/, () => homedir()));
			if (real === null) return true;
			const target = foldCase(real);
			const local = inside(target, rootPath);
			// A worktree inside its common dir: its own paths are not in it.
			if (gitDirs().some((dir) => inside(target, dir) && !(local && inside(rootPath, dir)))) return true;
			return (local ? relative(rootPath, target) : target).split(sep).includes(".git");
		});
	const problem = (path) =>
		`${path} is in a \`.git\` directory or in the repository's git dir: only a command that reads goes there`;

	let base = cwd;
	for (const { words, redirects, grouped } of simpleCommands(command)) {
		for (const { op, target } of redirects) {
			if (!target || !WRITING_REDIRECTIONS.has(op) || (op === ">&" && /^(\d+|-)$/.test(target.value))) continue;
			if (reaches(base, target.value)) return problem(target.value);
		}
		let at = 0;
		while (at < words.length && (SHELL_LEAD_WORDS.has(words[at].value) || words[at].value === "{")) at += 1;
		const tokens = words.slice(at).map((word) => word.value);
		if (!onlyReads(tokens)) {
			let optionsEnded = false;
			for (const token of tokens.slice(1)) {
				const found = operandPaths(token, optionsEnded).find((path) => reaches(base, path));
				if (found !== undefined) return problem(found);
				optionsEnded ||= token === "--";
			}
		}
		if (tokens[0] !== "cd" && tokens[0] !== "pushd") continue;
		const target = tokens.slice(1).find((token) => !token.startsWith("-"));
		if (!grouped && target !== undefined && isDirectory(resolve(base, target))) base = resolve(base, target);
	}
	return null;
}

// --- A run open in this worktree (spec 0028) --------------------------------

// The options `git` takes before its subcommand that have a value of their own.
const GIT_VALUE_OPTIONS = new Set([
	"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env", "--super-prefix",
	"--attr-source",
]);

// The line without its comments, and without the escaped quotes of a double
// quoted text: `commandPieces` reads neither, and an apostrophe in a comment
// would hide the lines after it.
function withoutComments(line) {
	let kept = "";
	let quote = null;
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index];
		if (char === "\\" && quote !== "'") {
			const next = line[index + 1] ?? "";
			if (!(quote === '"' && next === '"')) kept += char + next;
			index += 1;
			continue;
		}
		if (quote) {
			if (char === quote) quote = null;
		} else if (char === "'" || char === '"') {
			quote = char;
		} else if (char === "#" && (index === 0 || " \t\n;|&(".includes(line[index - 1]))) {
			const end = line.indexOf("\n", index);
			index = (end < 0 ? line.length : end) - 1;
			continue;
		}
		kept += char;
	}
	return kept;
}

// The targets of the output redirections outside quotes, `>|` included, with
// the quotes of a quoted target removed.
function redirectTargets(line) {
	const targets = [];
	let quote = null;
	for (let index = 0; index < line.length; index += 1) {
		const char = line[index];
		if (char === "\\" && quote !== "'") {
			index += 1;
			continue;
		}
		if (quote) {
			if (char === quote) quote = null;
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			continue;
		}
		if (char !== ">") continue;
		let at = index + 1;
		const operator = [">", "|", "&"].includes(line[at]) ? line[at] : "";
		if (operator) at += 1;
		while (line[at] === " " || line[at] === "\t") at += 1;
		let word = "";
		let inner = null;
		for (; at < line.length; at += 1) {
			const next = line[at];
			if (next === "\\" && inner !== "'") {
				at += 1;
				word += line[at] ?? "";
			} else if (inner) {
				if (next === inner) inner = null;
				else word += next;
			} else if (next === "'" || next === '"') {
				inner = next;
			} else if (" \t\n;&|<>()`".includes(next)) {
				break;
			} else {
				word += next;
			}
		}
		// `2>&1` and `>&-` name a file descriptor, not a file.
		if (word && !(operator === "&" && /^(\d+|-)$/.test(word))) targets.push(word);
		index = at - 1;
	}
	return targets;
}

// A shell line read, as `ariaSubcommands` reads it, for what this rule decides:
// the `git` subcommands it runs and the paths it writes by a redirection or
// `mkdir`. `bashWriteTargets` and `mkdirTargets` stay as the territory rules
// need them.
function openRunActions(fullCommand, depth = 0, found = { git: [], targets: [] }) {
	// The braces of a revision or a variable (`stash@{0}`, `${BASE}`) do not
	// cut the command.
	const line = withoutComments(withoutHeredocBodies(fullCommand)).replace(/([@^$])\{([\w./-]*)\}/g, "$1$2");
	for (const path of redirectTargets(line)) found.targets.push({ path, mkdir: false });
	for (const piece of commandPieces(line)) {
		const words = withoutRedirections(piece);
		let index = 0;
		while (index < words.length && (/^\w+=/.test(words[index]) || SHELL_LEAD_WORDS.has(words[index]))) index += 1;
		if (words[index] === undefined) continue;
		if (WRAPPER_PROGRAMS.has(baseName(words[index]))) {
			index = words.findIndex(
				(word, at) => at > index && (["git", "mkdir"].includes(baseName(word)) || SHELLS.has(baseName(word))),
			);
			if (index < 0) continue;
		}
		const name = baseName(words[index]);
		const args = words.slice(index + 1);
		if (SHELLS.has(name) && depth < 3) {
			const flag = args.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word));
			if (flag >= 0 && args[flag + 1] !== undefined) openRunActions(args[flag + 1], depth + 1, found);
		} else if (name === "mkdir") {
			for (const path of args.filter((word) => !word.startsWith("-"))) found.targets.push({ path, mkdir: true });
		} else if (name === "git") {
			let at = 0;
			while (at < args.length && args[at].startsWith("-")) at += GIT_VALUE_OPTIONS.has(args[at]) ? 2 : 1;
			// A redirection glued to the subcommand (`switch>log`) is not part of it.
			if (at < args.length) found.git.push([args[at].split(/[<>]/)[0], ...args.slice(at + 1)]);
		}
	}
	return found;
}

// `git switch`, and every `git checkout` but the one of paths after `--`.
function changesHead([subcommand, ...args]) {
	if (subcommand === "switch") return true;
	if (subcommand !== "checkout") return false;
	const separator = args.indexOf("--");
	return separator < 0 || separator === args.length - 1;
}

function openRunReason(runs) {
	const names = runs.map((run) => `${run.run_id}${run.spec === null ? "" : ` (${run.spec})`}`).join(", ");
	const broken = runs.filter((run) => run.spec === null).map((run) => `${STATE_DIR}/runs/${run.run_id}`);
	const repair =
		broken.length > 0
			? `. A run with no readable spec cannot be cancelled: repair or remove ${broken.join(", ")} from a terminal outside the session`
			: "";
	return `run ${names} is open in this worktree; write a new spec in a new worktree, from a session opened there: aria spec worktree <NNNN-slug>${repair}`;
}

// The segments of `path` below `specs.dir`, compared case-folded (R1.8), or
// `null` when it lies elsewhere.
function belowSpecs(path, specsDir) {
	const base = posix.normalize(specsDir).split("/").filter((part) => part !== "" && part !== ".");
	const parts = path.split("/");
	const under = base.every((part, index) => foldCase(parts[index] ?? "") === foldCase(part));
	return under ? parts.slice(base.length) : null;
}

// R1.1, R1.2 and R1.10 for the main session. It only denies: `null` leaves the
// decision to the other rules.
function openRunProblem(root, cwd, tool, input, path) {
	const isBash = tool === "Bash";
	if (!isBash && !["Write", "Edit", "MultiEdit"].includes(tool)) return null;
	const runs = unfinishedRunsHere(root);
	if (runs.length === 0) return null;
	const actions = isBash ? openRunActions(String(input.command ?? "")) : null;
	// Before the config is read: a broken config does not lift it (R1.10).
	if (actions?.git.some(changesHead)) return openRunReason(runs);

	// A target that starts with a variable is not readable here (requirements §5).
	const targets = actions
		? actions.targets
				.filter((target) => !target.path.startsWith("$"))
				.map((target) => ({
					mkdir: target.mkdir,
					path: canonicalPath(root, cwd, target.path.replace(/^~(?=\/|$)/, () => homedir())),
				}))
		: [{ mkdir: false, path }];
	const inCheckout = targets.filter((target) => target.path !== null);
	if (inCheckout.length === 0) return null;

	let config;
	try {
		config = loadConfig(root);
	} catch {
		return inCheckout.some((target) => target.path !== CONFIG_FILE)
			? `${CONFIG_FILE} is missing or invalid: only ${CONFIG_FILE} is written until it is repaired. ${openRunReason(runs)}`
			: null;
	}
	const own = new Set(runs.filter((run) => run.spec !== null).map((run) => foldCase(run.spec)));
	const unknownSpec = runs.some((run) => run.spec === null);
	const foreign = inCheckout.some((target) => {
		const rest = belowSpecs(target.path, config.specs.dir);
		// A file directly under `specs.dir` is in no spec's directory.
		if (!rest || rest.length === 0 || (rest.length === 1 && !target.mkdir)) return false;
		return unknownSpec || !own.has(foldCase(rest[0]));
	});
	return foreign ? openRunReason(runs) : null;
}

// --- The `qa` agent (spec 0032) ---------------------------------------------
//
// An allow list: what is not named here is refused. Every function returns why
// a call is refused, or `null`; what throws is a refusal too.

// The only argument names a browser tool may get, at any depth (SEC-0032-P9).
const BROWSER_ARGUMENTS = new Set([
	"url", "element", "ref", "target", "uid", "selector", "text", "textGone", "time", "key", "value", "values",
	"fields", "name", "type", "button", "modifiers", "doubleClick", "dblClick", "slowly", "submit", "fullPage",
	"level", "all", "static", "width", "height", "index", "action", "startElement", "startRef", "endElement",
	"endRef",
]);
const QA_PROGRAMS = new Set(["cat", "head", "ls", "grep", "rg"]);
// The flags of the other three. A list, because the shell may have them as
// aliases of tools that take a command in a flag, as `bat --pager` does.
const QA_FLAGS = {
	cat: /^-[nbsAetvET]+$/,
	head: /^(-[qv]+|-[nc]\d*|-\d+)$/,
	ls: /^(-[1aAlhrtSFdRGn]+|--color=never)$/,
};
// The flags of a search that take the next word as their value.
const VALUE_FLAGS = new Set(["-A", "-B", "-C", "-m", "-e", "-t"]);
// What a wildcard of a `Grep` glob must end in, so that it cannot name an
// environment file or a key.
const SEARCHED_EXTENSION =
	/\.(?:[cm]?[jt]sx?|json|md|txt|ya?ml|toml|html|s?css|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|sh|sql|xml|svg|log|csv)$/;

// Names a wildcard of a `Grep` glob must not take.
const SECRET_SAMPLES = [".env", ".env.local", ".env.json", ".dev.vars"];

// Whether every brace closes and none sits inside brackets, where the reader of
// the glob and the guard could split it in different places.
function plainBraces(glob) {
	let depth = 0;
	let bracket = false;
	for (const char of glob) {
		if (bracket) {
			if (char === "{" || char === "}") return false;
			bracket = char !== "]";
		} else if (char === "[") bracket = true;
		else if (char === "{") depth += 1;
		else if (char === "}" && --depth < 0) return false;
	}
	return depth === 0;
}

// An environment file or a private key, with case folded.
function namesSecret(name) {
	const folded = foldCase(name);
	return folded.startsWith(".env") || folded.startsWith(".dev.vars") || folded.endsWith(".pem") || folded.endsWith(".key");
}

// R1.11 for one path: inside the worktree and naming no secret, both as written
// and with its links resolved.
function qaPathProblem(root, cwd, raw) {
	if (typeof raw !== "string" || raw === "" || raw.includes("\0")) return "no readable path";
	if (raw.startsWith("~")) return "a path with ~ is refused";
	// `..` after a link leaves where the text says it does.
	if (raw.split("/").includes("..")) return "a path with .. is refused";
	const realRoot = realpathSync(root);
	const real = realTarget(cwd, raw);
	if (real === null || !inside(real, realRoot)) return `${raw} is not inside the worktree`;
	const written = isAbsolute(raw) ? [posix.basename(raw)] : raw.split("/");
	if ([...relative(realRoot, real).split(sep), ...written].some(namesSecret)) {
		return `${raw} is an environment file or a private key`;
	}
	return null;
}

// A glob is refused when a part of it points at a secret. `content`: the call
// reads the files the glob takes, so each must also end in a plain extension.
// `samples`: a wildcard part is also held against the names of secret files.
function qaGlobProblem(glob, { content, samples = content }) {
	if (glob.startsWith("~") || glob.split("/").includes("..")) return `${glob} leaves the worktree`;
	if (/[\\()|]/.test(glob)) return `${glob} is not a glob the guard can read`;
	const segments = glob.split("/").filter((segment) => segment !== "");
	for (const [index, segment] of segments.entries()) {
		const at = segment.search(/[*?[]/);
		if (at < 0) {
			if (namesSecret(segment)) return `${glob} names an environment file or a private key`;
			continue;
		}
		// Not a plain `*.<ext>`, nor a `*` or `**` that only names directories.
		const plain = /^\*\.\w+$/.test(segment) || (index < segments.length - 1 && /^\*+$/.test(segment));
		if (samples && !plain && SECRET_SAMPLES.some((name) => globMatches(foldCase(segment), name))) {
			return `${glob} can name an environment file or a private key`;
		}
		const prefix = foldCase(segment.slice(0, at));
		const suffix = foldCase(segment.split(/[*?\]]/).at(-1));
		const dotName = prefix.startsWith(".") && [".env", ".dev.vars"].some((name) => name.startsWith(prefix) || prefix.startsWith(name));
		if (dotName || suffix.endsWith(".pem") || suffix.endsWith(".key")) {
			return `${glob} can name an environment file or a private key`;
		}
		if (content && index === segments.length - 1 && !SEARCHED_EXTENSION.test(suffix)) {
			return `${glob} can name an environment file or a private key: end it in a file extension, or give a path`;
		}
	}
	return null;
}

function qaGrepProblem(root, cwd, input) {
	const problem = qaPathProblem(root, cwd, input.path ?? cwd);
	if (problem || input.glob === undefined) return problem;
	if (typeof input.glob !== "string") return "the glob is not text";
	// The tool reads several globs in one string, split at blanks and, outside
	// braces, at commas.
	const globs = input.glob.split(/\s+/).flatMap((part) => (part.includes("{") ? [part] : part.split(",")));
	for (const glob of globs.filter(Boolean)) {
		const words = glob.startsWith("!") || !plainBraces(glob) ? null : braceWords(glob);
		if (words === null) return `the glob ${glob} cannot be judged`;
		for (const word of words) {
			const found = qaGlobProblem(word, { content: true });
			if (found) return found;
		}
		// Each piece between commas too, however the tool reads the braces.
		for (const piece of glob.split(",").map((part) => part.replace(/[{}]/g, ""))) {
			const found = qaGlobProblem(piece, { content: false, samples: true });
			if (found) return found;
		}
	}
	return null;
}

function qaFindProblem(root, cwd, input) {
	const base = input.path ?? cwd;
	const problem = qaPathProblem(root, cwd, base);
	if (problem) return problem;
	if (typeof input.pattern !== "string" || input.pattern === "") return "no pattern";
	const words = braceWords(input.pattern);
	if (words === null) return "the pattern cannot be judged";
	for (const word of words) {
		const found = qaGlobProblem(word, { content: false });
		if (found) return found;
		// The directories the pattern names before its first wildcard.
		const parts = word.split("/");
		const wildcard = parts.findIndex((part) => /[*?[]/.test(part));
		const literal = parts.slice(0, wildcard < 0 ? parts.length : wildcard).join("/") || (word.startsWith("/") ? "/" : "");
		if (literal === "") continue;
		const outside = qaPathProblem(root, cwd, isAbsolute(literal) ? literal : `${resolve(cwd, base)}/${literal}`);
		if (outside) return outside;
	}
	return null;
}

// The words of one plain command: quotes group, and everything a shell would
// expand or join is refused. `null` for a command that is not that.
function plainWords(command) {
	const words = [];
	let word = null;
	let quote = null;
	for (const char of command) {
		if (quote !== null) {
			if (char === quote) quote = null;
			else if (quote === '"' && "$`\\".includes(char)) return null;
			else word += char;
		} else if (char === "'" || char === '"') {
			quote = char;
			word ??= "";
		} else if (char === " " || char === "\t") {
			if (word !== null) words.push(word);
			word = null;
		} else if (";&|<>()\n\r$`\\*?[]{}~#!^".includes(char) || (char === "=" && word === null)) {
			return null;
		} else {
			word = (word ?? "") + char;
		}
	}
	if (quote !== null) return null;
	if (word !== null) words.push(word);
	return words;
}

// A `cat`, `head`, `ls`, `grep` or `rg` with the flags an auditor may use, on
// paths R1.11 allows.
function qaReadProblem(root, cwd, program, args) {
	const search = SEARCH_READ[program];
	const operands = [];
	let optionsEnded = false;
	let patternGiven = false;
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index];
		if (optionsEnded || arg === "-" || !arg.startsWith("-")) {
			operands.push(arg);
			continue;
		}
		if (arg === "--") {
			optionsEnded = true;
			continue;
		}
		const refused = `the flag ${arg} is not allowed for ${program}`;
		if (search) {
			// PLAN-1: an option that takes a glob, or reaches hidden files, is not
			// one of `qa`'s; nor is following every link.
			if (!search.test(arg) || /^(-g$|--glob|--include|--hidden)/.test(arg) || /^-[^-]*R/.test(arg)) return refused;
			if (arg === "--files") patternGiven = true;
			if (VALUE_FLAGS.has(arg)) {
				const value = args[(index += 1)];
				if (value === undefined) return refused;
				if (arg === "-e") patternGiven = true;
				else if (!/^\w+$/.test(value)) return refused;
			}
		} else if (!QA_FLAGS[program].test(arg)) {
			return refused;
		}
	}
	// The first operand of a search is its pattern, unless a flag gave it.
	const paths = search && !patternGiven ? operands.slice(1) : operands;
	for (const path of paths) {
		if (path === "-") continue;
		const problem = qaPathProblem(root, cwd, path);
		if (problem) return problem;
	}
	return null;
}

// The runs of this worktree with an open round. A run file that cannot be read
// throws: nothing is decided on it.
function qaOpenRounds(root) {
	const base = join(root, STATE_DIR, "runs");
	if (!existsSync(base)) return [];
	const found = [];
	for (const entry of readdirSync(base, { withFileTypes: true })) {
		if (entry.isFile()) continue;
		JSON.parse(readFileSync(join(base, entry.name, "manifest.json"), "utf8"));
		const path = join(base, entry.name, "qa", "open.json");
		if (!existsSync(path)) continue;
		const open = JSON.parse(readFileSync(path, "utf8"));
		if (!Number.isInteger(open?.round) || !TREE_ID.test(String(open?.tree)) || typeof open?.copy !== "string") {
			throw new Error(`${STATE_DIR}/runs/${entry.name}/qa/open.json is not an open round`);
		}
		found.push(entry.name);
	}
	return found;
}

// The approved driver of the one open round, or why there is none.
function qaDriver(root, rounds) {
	if (rounds.length !== 1) return { problem: `this needs one open QA round in the worktree, and there are ${rounds.length}` };
	const [runId] = rounds;
	const manifest = readManifest(root, runId);
	if (!["approved", "running"].includes(manifest.state) || !approvalStatus(root, manifest).valid) {
		return { problem: "the run of the open round has no valid approval" };
	}
	const driver = approvedRunPlan(root, manifest)?.qa;
	return driver ? { runId, driver } : { problem: "the approved plan of the run has no QA driver" };
}

function qaBashProblem(root, cwd, rounds, command) {
	const words = plainWords(command);
	if (words === null || words.length === 0) {
		return "Bash takes one plain command: no pipe, chain, redirection, substitution, glob, brace, ~ or variable";
	}
	const [program, ...args] = words;
	if (program === "aria") {
		if (args.length !== 5 || args.slice(0, 3).join(" ") !== "run qa drive") return "the one aria command it has is run qa drive <run> <step>";
		const found = qaDriver(root, rounds);
		if (found.problem) return found.problem;
		const [runId, step] = args.slice(3);
		if (runId !== found.runId) return "that run is not the one of the open round";
		return Object.hasOwn(found.driver.steps, step) ? null : "the approved plan has no such step";
	}
	if (!QA_PROGRAMS.has(program)) return `${program} is not one of its commands (cat, head, ls, grep, rg, aria run qa drive)`;
	return qaPathProblem(root, cwd, cwd) ?? qaReadProblem(root, cwd, program, args);
}

// Only `http:` or `https:`, with no user, on loopback or a host of the plan
// (SEC-0032-P12).
function qaUrlProblem(value, hosts) {
	const refused = "the url is not on a loopback address or a host of the approved plan";
	if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return refused;
	let url;
	try {
		url = new URL(value);
	} catch {
		return refused;
	}
	if (!["http:", "https:"].includes(url.protocol) || url.username !== "" || url.password !== "") return refused;
	const host = url.hostname;
	const loopback = host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
	return loopback || hosts.includes(host) ? null : refused;
}

function qaArgumentProblem(value, hosts, depth = 0) {
	if (depth > 20) return "the arguments are nested too deep";
	if (value === null || typeof value !== "object") return null;
	for (const [name, child] of Object.entries(value)) {
		if (!Array.isArray(value)) {
			if (!BROWSER_ARGUMENTS.has(name)) return `the argument "${name}" is not in the allow list`;
			const problem = name === "url" ? qaUrlProblem(child, hosts) : null;
			if (problem) return problem;
		}
		const problem = qaArgumentProblem(child, hosts, depth + 1);
		if (problem) return problem;
	}
	return null;
}

function qaProblem(payload, root) {
	const tool = payload.tool_name ?? "";
	const input = payload.tool_input ?? {};
	const cwd = payload.cwd || root;
	// Read first, for every call: a broken config or run refuses them all.
	loadConfig(root);
	const rounds = qaOpenRounds(root);
	if (typeof input !== "object" || Array.isArray(input)) return "the arguments are not an object";
	if (tool === "ToolSearch") return null;
	if (tool === "Read") return qaPathProblem(root, cwd, input.file_path);
	if (tool === "Grep") return qaGrepProblem(root, cwd, input);
	if (tool === "Glob") return qaFindProblem(root, cwd, input);
	if (tool === "Bash") {
		const command = String(input.command ?? "");
		if (namesApprovalChannel(command, cwd)) return "the approval channel is not called through Bash";
		return qaBashProblem(root, cwd, rounds, command);
	}
	if (!tool.startsWith("mcp__")) return `${tool || "this tool"} is not one of its tools`;
	const found = qaDriver(root, rounds);
	if (found.problem) return found.problem;
	if (!found.driver.browser_tools.includes(tool)) return `the approved plan does not name ${tool}`;
	return qaArgumentProblem(input, found.driver.hosts);
}

function decideQa(payload, { root }) {
	// R1.14: the one exception, compared exactly and decided before any state
	// is read. It only sends text to the session that started the agent.
	if (payload.tool_name === "SubagentHandback") return null;
	try {
		const problem = qaProblem(payload, root);
		return problem ? deny(`qa: ${problem}`) : null;
	} catch (error) {
		// SEC-0032-P2: a call the guard cannot decide is refused.
		return deny(`qa: the guard cannot decide: ${error.message}`);
	}
}

// --- Decision ---------------------------------------------------------------

export function decide(payload, { root }) {
	// Before anything else: its rule does not depend on a running task.
	if (payload.agent_type === QA_AGENT) return decideQa(payload, { root });
	// For anyone else, a tool outside the matcher of the first entry is not
	// judged, and no state is read.
	if (!GUARDED_TOOLS.test(payload.tool_name ?? "")) return null;
	// A Monitor command is a Bash command to every rule (spec 0002, R2.12).
	const call =
		payload.tool_name === "Monitor" && typeof payload.tool_input?.command === "string"
			? { ...payload, tool_name: "Bash" }
			: payload;
	const verdict = decideCall(call, { root });
	if (verdict || call.tool_name !== "Bash") return verdict;
	// And it is read again with its continued lines joined, as the shell reads
	// it (R2.9). The first reading stays, so joining never allows more.
	const command = String(call.tool_input?.command ?? "");
	const joined = joinContinuations(command);
	return joined === command ? null : decideCall({ ...call, tool_input: { ...call.tool_input, command: joined } }, { root });
}

function decideCall(payload, { root }) {
	const tool = payload.tool_name ?? "";
	const input = payload.tool_input ?? {};
	const cwd = payload.cwd || root;
	const isWrite = WRITE_TOOLS.includes(tool);
	const command = tool === "Bash" ? String(input.command ?? "") : "";
	const path = isWrite ? canonicalPath(root, cwd, input.file_path ?? input.notebook_path) : null;

	// In any state, for any actor.
	if (tool === "Bash" && namesApprovalChannel(command, cwd)) {
		return deny("the approval channel is not called through Bash");
	}
	const protectedTargets = isWrite
		? [input.file_path ?? input.notebook_path]
		: tool === "Bash"
			? [...bashWriteTargets(command), ...linkOperands(command)]
			: [];
	for (const target of protectedTargets) {
		const problem = protectedPathProblem(root, cwd, target);
		if (problem) return deny(problem);
	}

	// A subagent never touches run state or the lead-only commands, in any
	// state. Obfuscated writes through Bash stay beyond a textual heuristic.
	if (payload.agent_id) {
		if (tool === "Bash" && opaqueNodeInvocation(command)) {
			return deny("node with inline code (-e, --input-type, stdin) is not allowed to a subagent");
		}
		const problem = subagentRunStateProblem(root, cwd, tool, input, path, payload.agent_type);
		if (problem) return deny(problem);
		// Pushes and releases are the main session's (spec 0002, R4.1).
		if (tool === "Bash") {
			const release = subagentReleaseProblem(command);
			if (release) return deny(release);
			if (runsAriaRelease(command, "plan")) return deny("aria release plan belongs to the main session");
		}
	} else {
		// Ahead of the unreadable state denial, so that its reason is the one
		// shown (spec 0028 R1.6).
		const problem = openRunProblem(root, cwd, tool, input, path);
		if (problem) return deny(problem);
	}

	const { tasks, unreadable } = activeTasks(root);
	if (tasks.length === 0 && !unreadable) return null;
	if (unreadable && (isWrite || tool === "Bash")) {
		return deny("run state unreadable: writes are blocked until `aria run resume` revalidates it");
	}

	// Spec 0002, R4.2: no version is written under a running task.
	if (payload.agent_id && tool === "Bash" && runsAriaRelease(command, "prepare")) {
		return deny("aria release prepare is not run by a subagent while a task runs");
	}

	const config = loadConfig(root);
	const actor = actorOf(payload);
	const readOnly = config.agents[actor]?.mode === "read-only";

	if (tool === "NotebookEdit" && path !== null && isSensitiveWrite(path)) {
		return deny(`${path} is in the run's sensitive set`);
	}
	if (tool.startsWith("mcp__") || tool === "NotebookEdit") return deny(`${tool} is denied while a task runs`);

	if (isWrite) {
		if (readOnly) return deny(`read-only agent "${actor}" does not write`);
		const problem = writeVerdict(path, actorTerritory(root, config, actor, tasks));
		return problem ? deny(problem) : null;
	}

	if (tool === "Bash") {
		// Spec 0030, R4.2: every subagent, whatever it may write.
		if (payload.agent_id) {
			const problem = gitDirProblem(root, cwd, command);
			if (problem) return deny(problem);
		}
		if (actor === "pr") {
			const problem = prCommandProblem(command);
			return problem ? deny(`pr: ${problem}`) : null;
		}
		if (readOnly) {
			const problem = auditorCommandProblem(command);
			return problem ? deny(`read-only auditor: ${problem}`) : null;
		}
		if (actor !== "lead") {
			if (feedsInterpreterHeredoc(command)) {
				return deny(`code fed to an interpreter on stdin is not allowed to "${actor}" during the task: edit files with the Edit or Write tool`);
			}
			for (const [pattern, label] of OPAQUE_OR_GIT_WRITE) {
				if (pattern.test(command)) return deny(`${label} is not allowed to "${actor}" during the task`);
			}
		}
		const territory = actorTerritory(root, config, actor, tasks);
		const directories = new Set(mkdirTargets(command));
		for (const target of bashWriteTargets(command)) {
			const resolved = canonicalPath(root, cwd, target);
			if (directories.has(target) && holdsTerritory(resolved, territory) && !isSensitiveWrite(resolved)) {
				continue;
			}
			const problem = writeVerdict(resolved, territory);
			if (problem) return deny(`indirect write: ${problem}`);
		}
	}
	return null;
}

// `Stop` never loops: after a continuation, or with no running task, it
// hands control back; otherwise it asks for one continuation so the running
// task is accepted or recorded as failed. Only the main session closes tasks.
// A task a background workflow holds is closed by that workflow: the hook
// cannot see workflows, so the reason says to end the turn and not to poll.
export function decideStop(payload, { root }) {
	if (payload.stop_hook_active || payload.agent_id) return null;
	const { tasks } = activeTasks(root);
	if (tasks.length === 0) return null;
	return {
		decision: "block",
		reason: `task(s) still running: ${tasks.map((task) => `${task.task_id} (run ${task.runId})`).join(", ")}. If the aria-execute workflow is running it, end the turn: the workflow accepts or fails the task, and its completion notification wakes you; do not poll the run. Otherwise run "aria run accept" or "aria run fail" before stopping.`,
	};
}

function deny(reason) {
	return {
		hookSpecificOutput: {
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
			permissionDecisionReason: `[aria tool-guard] ${reason}`,
		},
	};
}

// --- Entry ----------------------------------------------------------------

function runHook() {
	// No hook fetches a missing object by itself (spec 0002, R5.3).
	process.env.GIT_NO_LAZY_FETCH = "1";
	let payload;
	try {
		payload = JSON.parse(readFileSync(0, "utf8"));
	} catch {
		return; // nothing to decide without a readable payload
	}
	const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
	if (payload.hook_event_name === "Stop" || payload.hook_event_name === "SubagentStop") {
		const result = decideStop(payload, { root });
		if (result) process.stdout.write(JSON.stringify(result));
		return;
	}
	if (payload.hook_event_name !== "PreToolUse") return;
	let result;
	try {
		result = decide(payload, { root });
	} catch (error) {
		// Inside a run, a guard error closes everything; outside one, only the
		// write tools.
		let running = true;
		try {
			running = activeTasks(root).tasks.length > 0;
		} catch {
			// Unreadable state counts as a run in progress.
		}
		// Nor does a failed check let a subagent publish (spec 0002, R4.1).
		const publishes = payload.agent_id && /\b(git|gh|aria)\b/.test(String(payload.tool_input?.command ?? ""));
		result =
			running || publishes || WRITE_TOOLS.includes(payload.tool_name) || payload.agent_type === QA_AGENT
				? deny(`internal error: ${error.message}`)
				: null;
	}
	if (result) process.stdout.write(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
	runHook();
	process.exit(0);
}
