// `aria cleanup` (spec 0019, R3 and R4): lists the local assets the plugin
// duplicates and removes only what the owner confirmed and git can restore.
//
// Every git call goes through `hardenedGit`, so a repository's fsmonitor,
// hooks, external diff or filters never run (R4.10). Nothing here writes the
// index, a ref or the work tree through git (R4.7): files are deleted with
// `fs` and `.claude/settings.json` is rewritten in place (R4.9).

import { createHash } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	ftruncateSync,
	lstatSync,
	openSync,
	readFileSync,
	readdirSync,
	realpathSync,
	rmSync,
	unlinkSync,
	writeSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { CONFIG_FILE, loadConfig } from "./config.mjs";
import { isGovernancePath } from "./impact.mjs";
import { hardenedGit } from "./run-evidence.mjs";
import { activeRuns } from "./run-state.mjs";

export const ID_PATTERN = /^(hooks|skills|agents|workflows|scripts|other):[0-9a-f]{12}$/;
export const CATEGORIES = ["hooks", "skills", "agents", "workflows", "scripts", "other"];
const REMOVAL_ORDER = ["hooks", "other", "scripts", "workflows", "agents", "skills"];
const SETTINGS = ".claude/settings.json";
const SAFE_NAME = /^[A-Za-z0-9._\-/@+]+$/;
const SCRIPT_REFERENCE = /\$\{?CLAUDE_PROJECT_DIR\}?\/([^"'\s]+)/g;
const MAX_SCANNED_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 24;

// A refusal: the problems are shown to the owner and nothing was changed.
export class CleanupError extends Error {
	constructor(problems) {
		super(problems[0]);
		this.name = "CleanupError";
		this.problems = problems;
	}
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function nulList(output) {
	return output.split("\0").filter((entry) => entry !== "");
}

// --- Git state: three read-only listings, run once --------------------------------------------

function gitState(top) {
	const tags = new Map();
	for (const entry of nulList(hardenedGit(top, ["ls-files", "-v", "-z"]))) tags.set(entry.slice(2), entry[0]);
	const blobs = new Map();
	for (const entry of nulList(hardenedGit(top, ["ls-files", "-s", "-z"]))) {
		const tab = entry.indexOf("\t");
		blobs.set(entry.slice(tab + 1), entry.slice(0, tab).split(" ")[1]);
	}
	return {
		tags,
		blobs,
		modified: new Set(nulList(hardenedGit(top, ["diff", "--name-only", "-z"]))),
		staged: new Set(nulList(hardenedGit(top, ["diff", "--cached", "--name-only", "-z"]))),
	};
}

const UNSAFE = "unsafe file name";

function hasUnsafeSegment(path) {
	return path.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

// The first reason a file cannot be removed and restored by git (R3.8), or null.
function fileBlock(top, git, path) {
	if (hasUnsafeSegment(path)) return UNSAFE;
	const tag = git.tags.get(path);
	if (tag === undefined) return "untracked";
	if (git.modified.has(path)) return "modified";
	if (git.staged.has(path)) return "staged";
	let stat;
	try {
		stat = lstatSync(join(top, path));
	} catch {
		return "missing";
	}
	if (stat.isSymbolicLink()) return "symbolic link";
	if (!stat.isFile()) return "not a regular file";
	if (stat.nlink > 1) return "more than one hard link";
	if (tag === "S") return "skip-worktree";
	if (tag !== tag.toUpperCase()) return "assume-unchanged";
	try {
		if (!realpathSync(join(top, path)).startsWith(realpathSync(top) + sep)) return "resolves outside the git top level";
	} catch {
		return "missing";
	}
	if (!SAFE_NAME.test(path)) return UNSAFE;
	return null;
}

function contentId(top, git, path) {
	const blob = git.blobs.get(path);
	if (blob !== undefined) return blob;
	try {
		const stat = lstatSync(join(top, path));
		return stat.isFile() ? `untracked-${sha256(readFileSync(join(top, path)))}` : "none";
	} catch {
		return "none";
	}
}

// --- What the plugin ships --------------------------------------------------------------------

function pluginAssets(pluginRoot) {
	const hooks = new Set();
	try {
		const parsed = JSON.parse(readFileSync(join(pluginRoot, "hooks", "hooks.json"), "utf8"));
		for (const [event, groups] of Object.entries(parsed.hooks ?? {})) {
			for (const group of Array.isArray(groups) ? groups : []) {
				// A plugin hook for every tool makes no project hook a duplicate:
				// the project's own guard is not the plugin's (spec 0032, R1.13).
				if (event === "PreToolUse" && [undefined, "", "*"].includes(group?.matcher)) continue;
				for (const matcher of matcherForms(group?.matcher)) hooks.add(hookKey(event, matcher));
			}
		}
	} catch {
		// A plugin without hooks.json duplicates no hook.
	}
	const names = (dir, keep) => {
		try {
			return new Set(keep(readdirSync(join(pluginRoot, dir), { withFileTypes: true })));
		} catch {
			return new Set();
		}
	};
	return {
		hooks,
		skills: names("skills", (entries) => entries.filter((e) => e.isDirectory()).map((e) => e.name)),
		agents: names("agents", (entries) =>
			entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => e.name.slice(0, -3)),
		),
	};
}

// A plugin matcher as written and without its `Monitor` alternative: a project
// hook that predates it still duplicates the plugin's (spec 0002, R2.12). Never
// an empty form, which would match a hook that runs on every tool. A matcher
// with a group, a class or an escape is not split: its `|` may not be top-level.
function matcherForms(matcher) {
	if (typeof matcher !== "string" || /[([\\]/.test(matcher)) return [matcher];
	const rest = matcher
		.split("|")
		.filter((name) => name !== "Monitor")
		.join("|");
	return rest === "" ? [matcher] : [matcher, rest];
}

const hookKey = (event, matcher) => `${event}\0${typeof matcher === "string" ? matcher : ""}`;

// --- The owner's hooks ------------------------------------------------------------------------

// Every command of `.claude/settings.json` with its event, matcher, group
// index and hook index, in document order.
function readSettings(top, warnings) {
	let text;
	try {
		const stat = lstatSync(join(top, SETTINGS));
		if (!stat.isFile() && !stat.isSymbolicLink()) return null;
		text = readFileSync(join(top, SETTINGS), "utf8");
	} catch {
		return null;
	}
	let settings;
	try {
		settings = JSON.parse(text);
	} catch {
		warnings.push(`${SETTINGS} is not valid JSON; its hooks are not listed`);
		return null;
	}
	const entries = [];
	const hooks = settings !== null && typeof settings === "object" ? settings.hooks : undefined;
	if (hooks !== null && typeof hooks === "object" && !Array.isArray(hooks)) {
		for (const [event, groups] of Object.entries(hooks)) {
			if (!Array.isArray(groups)) continue;
			groups.forEach((group, gi) => {
				if (group === null || typeof group !== "object" || !Array.isArray(group.hooks)) return;
				group.hooks.forEach((hook, hi) => {
					if (hook === null || typeof hook !== "object" || typeof hook.command !== "string") return;
					entries.push({
						event,
						matcher: typeof group.matcher === "string" ? group.matcher : "",
						gi,
						hi,
						command: hook.command,
					});
				});
			});
		}
	}
	const lines = text.split("\n");
	const seen = new Map();
	for (const entry of entries) {
		const escaped = JSON.stringify(entry.command).slice(1, -1);
		const found = [];
		lines.forEach((line, index) => {
			if (line.includes(escaped) || line.includes(entry.command)) found.push(index + 1);
		});
		const nth = seen.get(entry.command) ?? 0;
		seen.set(entry.command, nth + 1);
		entry.line = found[nth] ?? found.at(-1) ?? 1;
	}
	return { text, settings, entries };
}

// --- The listing ------------------------------------------------------------------------------

function walkFiles(top, rel, out, depth = 0) {
	if (depth > MAX_DEPTH) return;
	let names;
	try {
		names = readdirSync(join(top, rel)).sort();
	} catch {
		return;
	}
	for (const name of names) {
		const path = `${rel}/${name}`;
		let stat;
		try {
			stat = lstatSync(join(top, path));
		} catch {
			continue;
		}
		if (stat.isDirectory()) {
			if (depth === 0 && (name === "agents" || name === "skills")) continue;
			walkFiles(top, path, out, depth + 1);
		} else if (stat.isFile()) {
			if (depth === 0 && (name === "settings.json" || name === "settings.local.json")) continue;
			out.push({ path, size: stat.size });
		}
	}
}

// A skill directory is walked with readdir and lstat, never following a link
// (R4.4): any entry git cannot restore blocks it, git-ignored files included.
function scanSkill(top, git, rel, depth = 0) {
	const result = { block: null, parts: [] };
	if (depth > MAX_DEPTH) return { block: "too deeply nested", parts: [] };
	let names;
	try {
		names = readdirSync(join(top, rel)).sort();
	} catch {
		return { block: "unreadable", parts: [] };
	}
	for (const name of names) {
		const path = `${rel}/${name}`;
		let stat;
		try {
			stat = lstatSync(join(top, path));
		} catch {
			result.block ??= `missing (${path})`;
			continue;
		}
		if (stat.isSymbolicLink()) {
			result.block ??= `symbolic link (${path})`;
			result.parts.push(`${path}:link`);
		} else if (stat.isDirectory()) {
			const inner = scanSkill(top, git, path, depth + 1);
			result.block ??= inner.block;
			result.parts.push(...inner.parts);
		} else if (stat.isFile()) {
			const reason = fileBlock(top, git, path);
			if (reason !== null) result.block ??= `${reason} (${path})`;
			result.parts.push(`${path}:${contentId(top, git, path)}`);
		} else {
			result.block ??= `not a regular file (${path})`;
			result.parts.push(`${path}:other`);
		}
	}
	return result;
}

function makeId(category, parts) {
	return `${category}:${sha256(JSON.stringify([category, ...parts])).slice(0, 12)}`;
}

function scan(top, pluginRoot) {
	if (!lstatOk(join(top, CONFIG_FILE))) {
		throw new CleanupError([`${CONFIG_FILE} is missing; run /aria-orchestrator:setup first`]);
	}
	const config = loadConfig(top);
	const configured = new Set(Object.keys(config.agents));
	const plugin = pluginAssets(pluginRoot);
	const warnings = [];
	const git = gitState(top);
	const candidates = [];
	const meta = new Map();

	// Hooks (R3.2, R3.14).
	const settings = readSettings(top, warnings);
	const settingsBlock = settings ? fileBlock(top, git, SETTINGS) : null;
	const settingsBlob = contentId(top, git, SETTINGS);
	const keptHooks = [];
	const hookCandidates = [];
	for (const entry of settings?.entries ?? []) {
		if (!plugin.hooks.has(hookKey(entry.event, entry.matcher))) {
			keptHooks.push(entry);
			continue;
		}
		const candidate = {
			category: "hooks",
			path: SETTINGS,
			command: entry.command,
			reason: "same event and matcher as a plugin hook",
			selected: false,
			blocked: settingsBlock,
			idParts: [SETTINGS, settingsBlob, entry.event, entry.matcher, entry.gi, entry.hi, entry.command],
			entry,
		};
		hookCandidates.push(candidate);
		candidates.push(candidate);
	}

	// Scripts a candidate hook names through $CLAUDE_PROJECT_DIR (R3.3).
	const scriptPaths = new Set();
	for (const hook of hookCandidates) {
		for (const match of hook.command.matchAll(SCRIPT_REFERENCE)) {
			const path = match[1];
			if (scriptPaths.has(path)) continue;
			const resolved = resolve(top, path);
			let regular = false;
			try {
				regular = resolved.startsWith(top + sep) && lstatSync(resolved).isFile();
			} catch {
				regular = false;
			}
			if (!regular) {
				warnings.push(`"${path}" named by a hook is not a regular file inside the repository; ignored`);
				continue;
			}
			scriptPaths.add(path);
		}
	}
	const scripts = [...scriptPaths].sort().map((path) => ({
		category: "scripts",
		path,
		reason: "named by a plugin-duplicating hook listed above",
		selected: false,
		blocked: null,
		idParts: [path, contentId(top, git, path)],
	}));
	candidates.push(...scripts);

	// Skills (R3.4, R4.4).
	const skillDirs = [];
	let skillNames = [];
	try {
		skillNames = readdirSync(join(top, ".claude", "skills")).sort();
	} catch {
		skillNames = [];
	}
	for (const name of skillNames) {
		if (!plugin.skills.has(name)) continue;
		const path = `.claude/skills/${name}`;
		let stat;
		try {
			stat = lstatSync(join(top, path));
		} catch {
			continue;
		}
		let block = null;
		let parts = [];
		if (stat.isSymbolicLink()) block = "symbolic link";
		else if (!stat.isDirectory()) continue;
		else {
			if (!SAFE_NAME.test(path)) block = UNSAFE;
			const scanned = scanSkill(top, git, path);
			block ??= scanned.block;
			parts = scanned.parts;
		}
		const isAgent = configured.has(name);
		skillDirs.push(path);
		candidates.push({
			category: "skills",
			path,
			reason: isAgent ? "same name as a plugin skill, and an agent of aria.config.json" : "same name as a plugin skill",
			selected: !isAgent,
			blocked: block,
			idParts: [path, ...parts],
		});
	}

	// Agents (R3.5).
	let agentNames = [];
	try {
		agentNames = readdirSync(join(top, ".claude", "agents")).sort();
	} catch {
		agentNames = [];
	}
	const agentPaths = [];
	for (const file of agentNames) {
		if (!file.endsWith(".md")) continue;
		const name = file.slice(0, -3);
		const path = `.claude/agents/${file}`;
		let stat;
		try {
			stat = lstatSync(join(top, path));
		} catch {
			continue;
		}
		if (stat.isDirectory() || configured.has(name)) continue;
		const isPlugin = plugin.agents.has(name);
		agentPaths.push(path);
		candidates.push({
			category: "agents",
			path,
			reason: isPlugin ? "same name as a plugin agent" : "not an agent of aria.config.json",
			selected: isPlugin,
			blocked: fileBlock(top, git, path),
			idParts: [path, contentId(top, git, path)],
		});
	}

	// Workflows and other files that name a script (R3.6).
	if (scripts.length > 0) {
		const files = [];
		walkFiles(top, ".claude", files);
		for (const { path, size } of files) {
			if (scriptPaths.has(path) || size > MAX_SCANNED_BYTES) continue;
			let body;
			try {
				body = readFileSync(join(top, path), "utf8");
			} catch {
				continue;
			}
			const named = scripts.find((script) => body.includes(script.path));
			if (!named) continue;
			const category = path.startsWith(".claude/workflows/") ? "workflows" : "other";
			candidates.push({
				category,
				path,
				reason: `names ${named.path}, which only a duplicated hook runs`,
				selected: false,
				blocked: null,
				idParts: [path, contentId(top, git, path)],
			});
		}
	}

	// agents.config.json beside aria.config.json (R3.7).
	if (lstatOk(join(top, "agents.config.json"))) {
		candidates.push({
			category: "other",
			path: "agents.config.json",
			reason: "adopted into aria.config.json",
			selected: false,
			blocked: null,
			idParts: ["agents.config.json", contentId(top, git, "agents.config.json")],
			agentsConfig: true,
		});
	}

	// Blocking: protected files (R3.13), git state (R3.8), kept hooks (R3.3).
	for (const candidate of candidates) {
		if (candidate.category === "hooks" || candidate.category === "skills") continue;
		const protectedReason = protectedFile(candidate, { configured, skillDirs, agentPaths });
		if (protectedReason) {
			candidate.blocked = protectedReason;
			continue;
		}
		candidate.blocked ??= fileBlock(top, git, candidate.path);
		if (candidate.blocked === null && candidate.category === "scripts") {
			const kept = keptHooks.find((hook) => hook.command.includes(candidate.path));
			if (kept) candidate.blocked = `named by a kept hook: ${kept.event} ${kept.matcher || "(no matcher)"}`;
		}
	}
	// A kept hook also blocks a script whose state already blocked it.
	for (const candidate of candidates) {
		if (candidate.blocked !== null) candidate.selected = false;
	}

	for (const candidate of candidates) {
		candidate.id = makeId(candidate.category, candidate.idParts);
		meta.set(candidate.id, candidate);
	}
	candidates.sort(
		(a, b) =>
			CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
			(a.category === "hooks" ? 0 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
	);

	const references = findReferences(top, candidates, keptHooks, settings, config.specs.dir, warnings);
	return { candidates, references, warnings, meta };
}

function lstatOk(path) {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

// R3.13: what is never removable, whatever git says.
function protectedFile(candidate, { configured, skillDirs, agentPaths }) {
	const { category, path } = candidate;
	const lower = path.toLowerCase();
	const protectedName = "protected file";
	if (path === "agents.config.json" && !candidate.agentsConfig) return protectedName;
	if (lower === ".claude/settings.local.json" || lower === SETTINGS) return protectedName;
	if (lower === ".git" || lower.startsWith(".git/") || lower === ".aria" || lower.startsWith(".aria/")) return protectedName;
	if (lower.startsWith(".claude/skills/")) return protectedName;
	const agent = /^\.claude\/agents\/([^/]+)\.md$/i.exec(path);
	if (agent && configured.has(agent[1])) return protectedName;
	if (category !== "agents" && (agentPaths.includes(path) || skillDirs.some((dir) => path === dir || path.startsWith(`${dir}/`)))) {
		return protectedName;
	}
	const exempt =
		(category === "scripts" && path.startsWith(".claude/hooks/")) ||
		(category === "workflows" && path.startsWith(".claude/workflows/")) ||
		(category === "agents" && path.startsWith(".claude/agents/"));
	if (!exempt && isGovernancePath(path)) return protectedName;
	return null;
}

// --- References (R3.9) ------------------------------------------------------------------------

function findReferences(top, candidates, keptHooks, settings, specsDir, warnings) {
	const targets = [...new Set(candidates.filter((c) => c.category !== "hooks").map((c) => c.path))];
	const references = [];
	if (targets.length === 0) return references;
	const excluded = [...new Set([...targets, SETTINGS, specsDir])];
	const args = ["grep", "-n", "-I", "-F", "-z"];
	for (const target of targets) args.push("-e", target);
	args.push("--", ".", ...excluded.map((path) => `:(exclude,literal)${path}`));
	let output = "";
	try {
		output = hardenedGit(top, args);
	} catch (error) {
		if (error.status !== 1) warnings.push("references could not be listed (git grep failed)");
	}
	for (const match of output.matchAll(/([^\0]+)\0(\d+)\0([^\n]*)\n/g)) {
		const [, path, line, content] = match;
		for (const target of targets) {
			if (content.includes(target)) references.push({ path, line: Number(line), target });
		}
	}
	for (const hook of keptHooks) {
		for (const target of targets) {
			if (hook.command.includes(target)) references.push({ path: SETTINGS, line: hook.line, target });
		}
	}
	return references.sort(
		(a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.line - b.line || (a.target < b.target ? -1 : 1),
	);
}

// --- Public API -------------------------------------------------------------------------------

function publicCandidate(candidate) {
	const out = { id: candidate.id, category: candidate.category, path: candidate.path };
	if (candidate.category === "hooks") out.command = candidate.command;
	out.reason = candidate.reason;
	out.selected = candidate.blocked === null && candidate.selected;
	out.blocked = candidate.blocked;
	return out;
}

function topLevel(root) {
	try {
		return realpathSync(hardenedGit(root, ["rev-parse", "--show-toplevel"]).trim());
	} catch {
		throw new CleanupError([`${root} is not inside a git repository`]);
	}
}

// `{ candidates, references, warnings }` for the repository of `root`.
export function cleanupCandidates(root, { pluginRoot }) {
	const { candidates, references, warnings } = scan(topLevel(root), pluginRoot);
	return { candidates: candidates.map(publicCandidate), references, warnings };
}

// Rewrites `.claude/settings.json` in place (R4.9): no O_TRUNC and no link
// followed at open, then the handle must be a regular file with one link that
// is the file an lstat of the path, checked inside the top level, names.
function rewriteSettings(top, content) {
	const path = join(top, SETTINGS);
	const real = realpathSync(path);
	if (!real.startsWith(realpathSync(top) + sep)) throw new Error(`${SETTINGS} resolves outside the repository`);
	const fd = openSync(path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const handle = fstatSync(fd);
		const named = lstatSync(real);
		if (!handle.isFile()) throw new Error(`${SETTINGS} is not a regular file`);
		if (handle.nlink !== 1) throw new Error(`${SETTINGS} has more than one hard link`);
		if (handle.dev !== named.dev || handle.ino !== named.ino) throw new Error(`${SETTINGS} changed while it was checked`);
		ftruncateSync(fd, 0);
		const bytes = Buffer.from(content);
		let written = 0;
		while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written);
	} finally {
		closeSync(fd);
	}
}

// Settings with the chosen hooks taken out; groups, events and `hooks` left
// empty by it go too, and every other key stays (R4.3).
function settingsWithout(settings, hooks) {
	const parsed = structuredClone(settings);
	const touchedGroups = new Set();
	const touchedEvents = new Set();
	const byGroup = new Map();
	for (const { entry } of hooks) {
		const group = parsed.hooks?.[entry.event]?.[entry.gi];
		if (!group?.hooks || group.hooks[entry.hi]?.command !== entry.command) {
			throw new CleanupError([`${SETTINGS} no longer holds the hook "${entry.command}"; list again`]);
		}
		const key = `${entry.event}\0${entry.gi}`;
		byGroup.set(key, [...(byGroup.get(key) ?? []), entry.hi]);
		touchedGroups.add(group);
		touchedEvents.add(entry.event);
	}
	for (const [key, indexes] of byGroup) {
		const [event, gi] = key.split("\0");
		for (const hi of indexes.sort((a, b) => b - a)) parsed.hooks[event][Number(gi)].hooks.splice(hi, 1);
	}
	for (const event of touchedEvents) {
		parsed.hooks[event] = parsed.hooks[event].filter((group) => !(touchedGroups.has(group) && group.hooks.length === 0));
		if (parsed.hooks[event].length === 0) delete parsed.hooks[event];
	}
	if (Object.keys(parsed.hooks).length === 0) delete parsed.hooks;
	return `${JSON.stringify(parsed, null, 2)}\n`;
}

// Removes the named candidates, or nothing: every check of R4.2, R4.5 and R3.8
// runs before the first removal (R4.6). `{ ok: false, problems }` when refused.
export function removeCandidates(root, ids, { pluginRoot }) {
	const top = topLevel(root);
	const unique = [...new Set(ids)];
	const problems = [];
	for (const id of unique) {
		if (!ID_PATTERN.test(id)) problems.push(`${id}: not a candidate id (<category>:<12 hex digits>)`);
	}
	const listing = scan(top, pluginRoot);
	const chosen = [];
	for (const id of unique.filter((value) => ID_PATTERN.test(value))) {
		const candidate = listing.meta.get(id);
		if (!candidate) problems.push(`${id}: not a current candidate; list again with aria cleanup --dry-run`);
		else if (candidate.blocked !== null) problems.push(`${id}: blocked (${candidate.blocked}): ${candidate.path}`);
		else chosen.push(candidate);
	}
	for (const run of activeRuns(top)) {
		problems.push(
			`run ${run.run_id} is ${run.state ?? "unreadable (no manifest, or one that does not parse)"} in ${run.worktree}; cleanup waits for it to finish or be cancelled`,
		);
	}
	if (problems.length > 0) return { ok: false, problems };

	const hooks = chosen.filter((candidate) => candidate.category === "hooks");
	let rewritten = null;
	if (hooks.length > 0) {
		const settings = readSettings(top, []);
		if (!settings) return { ok: false, problems: [`${SETTINGS} can no longer be read; list again`] };
		try {
			rewritten = settingsWithout(settings.settings, hooks);
		} catch (error) {
			if (error instanceof CleanupError) return { ok: false, problems: error.problems };
			throw error;
		}
	}
	const removed = [];
	const failed = [];
	if (rewritten !== null) {
		try {
			rewriteSettings(top, rewritten);
			removed.push(...hooks);
		} catch (error) {
			failed.push(`${SETTINGS}: ${error.code ?? error.message}`);
		}
	}
	for (const category of REMOVAL_ORDER.filter((name) => name !== "hooks")) {
		for (const candidate of chosen.filter((entry) => entry.category === category)) {
			try {
				if (category === "skills") rmSync(join(top, candidate.path), { recursive: true });
				else unlinkSync(join(top, candidate.path));
				removed.push(candidate);
			} catch (error) {
				failed.push(`${candidate.path}: ${error.code ?? error.message}`);
			}
		}
	}
	const removedPaths = new Set(removed.filter((c) => c.category !== "hooks").map((c) => c.path));
	return {
		ok: failed.length === 0,
		removed: removed.map(publicCandidate),
		references: listing.references.filter((reference) => removedPaths.has(reference.target)),
		failed,
	};
}
