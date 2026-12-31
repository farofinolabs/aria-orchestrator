// `aria release check`, `prepare` and `notes` (spec 0001), `plan` with the
// reads at a commit that the release gate shares (spec 0002), and `verify`
// (spec 0003). Pure functions over the CHANGELOG and version files, and a thin
// layer that reads git and gh and writes the files. Nothing here commits, tags
// or publishes.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { posix } from "node:path";
import { readRegistry, resolveCommonDir } from "./approval-registry.mjs";
import { releaseQuestion } from "./approval-template.mjs";
import { CONFIG_FILE, ConfigError, normalizeConfig, releasePaths, releaseSettings } from "./config.mjs";
import { defaultBase } from "./push-gate.mjs";
import { HARDENED_GIT_FLAGS, hardenedGit } from "./run-evidence.mjs";
import { escapeControl } from "./terminal-text.mjs";

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const LS_REMOTE_TIMEOUT_MS = 30_000;
const GH_TIMEOUT_MS = 30_000;

// Text output keeps line breaks and tabs; every other control character is
// shown as `escapeControl` shows it (R6.5).
export function safeText(text) {
	return String(text).replace(/[^\n\t]+/g, (run) => escapeControl(run));
}

// --- CHANGELOG ----------------------------------------------------------------

// The `## ` sections in order. `start` and `headingEnd` are the offsets of the
// heading line in `text`, without its line ending. A heading inside a fenced
// code block is text.
export function parseChangelog(text) {
	const sections = [];
	let section = null;
	let fence = null;
	let offset = 0;
	for (const raw of text.split("\n")) {
		const line = raw.replace(/\r$/, "");
		const bom = line.startsWith("\uFEFF") ? 1 : 0;
		const content = line.slice(bom);
		const marker = /^\s*(`{3,}|~{3,})/.exec(content)?.[1];
		const fenced = fence !== null || marker !== undefined;
		if (fence === null) fence = marker ?? null;
		else if (marker?.startsWith(fence) && content.trim() === marker) fence = null;
		const heading = fenced ? null : /^## +(.*?)\s*$/.exec(content);
		if (heading) {
			const name = /^\[?([^\]\s]*)/.exec(heading[1])[1];
			section = { heading: heading[1], version: name, start: offset + bom, headingEnd: offset + line.length, lines: [] };
			sections.push(section);
		} else {
			section?.lines.push({ text: line, fenced });
		}
		offset += raw.length + 1;
	}
	return sections.map(({ lines, ...rest }) => {
		const body = lines.map((line) => line.text).join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
		const prose = lines
			.filter((line) => !line.fenced)
			.map((line) => line.text)
			.join("\n")
			.replace(/^[ \t]*<!--[\s\S]*?-->/gm, "")
			.split("\n");
		return {
			...rest,
			body,
			headings: prose.flatMap((line) => /^### +(.*?)\s*$/.exec(line)?.[1] ?? []),
			entries: prose.filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line)),
			breaking: lines.some((line) => !line.text.startsWith("#") && line.text.includes("BREAKING")),
		};
	});
}

const unreleasedOf = (sections) => sections.find((section) => section.version === "Unreleased");

// R2.1 to R2.3. `current` is MAJOR.MINOR.PATCH.
export function proposeBump(unreleased, current) {
	let [major, minor, patch] = current.split(".").map(BigInt);
	let bump = "patch";
	if (unreleased.headings.includes("Removed") || unreleased.breaking) bump = major === 0n ? "minor" : "major";
	else if (["Added", "Changed", "Deprecated"].some((name) => unreleased.headings.includes(name))) bump = "minor";
	if (bump === "major") [major, minor, patch] = [major + 1n, 0n, 0n];
	else if (bump === "minor") [minor, patch] = [minor + 1n, 0n];
	else patch += 1n;
	return { bump, proposed: `${major}.${minor}.${patch}` };
}

function compareVersions(a, b) {
	const other = b.split(".").map(BigInt);
	for (const [index, part] of a.split(".").map(BigInt).entries()) {
		if (part !== other[index]) return part > other[index] ? 1 : -1;
	}
	return 0;
}

// --- Version files -------------------------------------------------------------

// Where the value of the top-level "version" string sits in a JSON text that
// already parses, or null. The last such key wins, as in `JSON.parse`.
function versionSpan(text) {
	const tokens = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s"{}[\]:,]+/g;
	let depth = 0;
	let previous = null;
	let key = null;
	let span = null;
	for (const match of text.matchAll(tokens)) {
		const [token] = match;
		if (token === "{" || token === "[") depth += 1;
		else if (token === "}" || token === "]") depth -= 1;
		if (depth === 1 && token === ":") key = JSON.parse(previous);
		else {
			if (key === "version") span = token.startsWith('"') ? [match.index, match.index + token.length] : null;
			key = null;
		}
		previous = token;
	}
	return span;
}

// The top-level version of a JSON object's text, or null.
function readVersion(text) {
	try {
		const value = JSON.parse(text.replace(/^\uFEFF/, ""));
		return !Array.isArray(value) && typeof value?.version === "string" ? value.version : null;
	} catch {
		return null;
	}
}

// `text` with only the value of its top-level "version" replaced (R3.1).
export function setVersion(text, version) {
	const span = readVersion(text) === null ? null : versionSpan(text);
	if (!span) throw new Error('no top-level "version" string');
	return `${text.slice(0, span[0])}${JSON.stringify(version)}${text.slice(span[1])}`;
}

// A file's text, or null when writing it back would not keep its bytes.
function readText(path) {
	const bytes = nodeFs.readFileSync(path);
	const text = bytes.toString("utf8");
	return Buffer.from(text, "utf8").equals(bytes) ? text : null;
}

// --- Git ------------------------------------------------------------------------

// Hardened as `hardenedGit` is, plus a timeout and no credential prompt. The
// refs `ls-remote` reports, by name. A failure is null: git's stderr can hold
// the remote's URL (R1.8).
export function remoteRefs(root, args) {
	try {
		const output = execFileSync("git", [...HARDENED_GIT_FLAGS, "ls-remote", ...args], {
			cwd: root,
			encoding: "utf8",
			env: {
				...process.env,
				GIT_OPTIONAL_LOCKS: "0",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_TERMINAL_PROMPT: "0",
			},
			stdio: ["ignore", "pipe", "pipe"],
			timeout: LS_REMOTE_TIMEOUT_MS,
			maxBuffer: 64 * 1024 * 1024,
		});
		return new Map(output.split("\n").filter(Boolean).map((line) => line.split("\t").reverse()));
	} catch {
		return null;
	}
}

const remoteTags = (root) => remoteRefs(root, ["--tags", "origin"]);

// R1.9, R1.2 and R1.3. The hidden marks are read as `push-gate` reads them.
function treeFindings(root, add) {
	try {
		for (const entry of hardenedGit(root, ["ls-files", "-v", "-z"]).split("\0")) {
			if (/^(S|[a-z]) /.test(entry)) {
				add("hidden", `${entry.slice(2)} is marked skip-worktree or assume-unchanged, which hides its changes`);
			}
		}
		if (hardenedGit(root, ["status", "--porcelain", "--untracked-files=no"]).trim()) {
			add("dirty", "the tracked tree has uncommitted changes");
		}
	} catch {
		add("lookup", "cannot read the state of the tracked tree (git ls-files, git status)");
	}
	try {
		const base = defaultBase(root);
		if (!base) throw new Error("no default branch");
		const commit = (ref) => hardenedGit(root, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
		const remote = commit(base);
		const head = commit("HEAD");
		if (head !== remote) add("head", `HEAD is ${head}, not the commit of the remote's default branch, ${remote}`);
	} catch {
		add("lookup", "cannot read the remote's default branch (refs/remotes/origin/HEAD, main or master) or HEAD");
	}
}

// R1.6, R1.8, R6.4: the exact ref, here and on the remote. `name` is null when
// no version can be proposed.
function tagFindings(root, name, add) {
	const remote = remoteTags(root);
	if (!remote) add("lookup", "cannot read the remote's tags: git ls-remote --tags origin failed");
	if (name === null) return;
	const ref = `refs/tags/${name}`;
	try {
		hardenedGit(root, ["rev-parse", "--verify", "--quiet", ref]);
		add("tag", `the tag ${name} already exists locally`);
	} catch (error) {
		if (error.status !== 1) add("lookup", "cannot read the local tags (git rev-parse)");
	}
	if (remote?.has(ref) || remote?.has(`${ref}^{}`)) add("tag", `the tag ${name} already exists on the remote`);
}

// --- A commit to release (spec 0002) ---------------------------------------------

// Every read for a release: the objects as they are, without replace refs or
// grafts, and nothing fetched (R1.6).
export function commitGit(root, args) {
	return hardenedGit(root, ["--no-replace-objects", ...args], {
		env: { GIT_NO_LAZY_FETCH: "1", GIT_GRAFT_FILE: "/dev/null" },
	});
}

// `{ text }`, `{ absent: true }` for a path the commit does not hold as a file,
// or `{ unread: true }` when an object is not here.
function blobAt(root, commit, path) {
	try {
		const name = posix.normalize(path);
		const entry = commitGit(root, ["ls-tree", "-z", "--full-tree", commit, "--", name])
			.split("\0")
			.find((line) => line.slice(line.indexOf("\t") + 1) === name);
		const [, type, oid] = entry?.split(/[ \t]/) ?? [];
		if (type !== "blob") return { absent: true };
		return { text: commitGit(root, ["cat-file", "blob", oid]) };
	} catch {
		return { unread: true };
	}
}

const unreadFinding = (path, commit) => `${path}: cannot be read at commit ${commit}; run \`git fetch origin\``;

// The config as the commit holds it: `{ config, settings }` or `{ problem }`.
export function configAt(root, commit) {
	const { text, absent, unread } = blobAt(root, commit, CONFIG_FILE);
	if (unread) return { problem: unreadFinding(CONFIG_FILE, commit) };
	if (absent) return { problem: `${CONFIG_FILE}: is not in commit ${commit}` };
	try {
		const config = normalizeConfig(JSON.parse(text));
		return { config, settings: releaseSettings(config) };
	} catch (error) {
		if (!(error instanceof ConfigError) && !(error instanceof SyntaxError)) throw error;
		return { problem: `${CONFIG_FILE}: is not valid at commit ${commit}: ${error.problems?.join("; ") ?? "not JSON"}` };
	}
}

// R1.2: the version files and the CHANGELOG at the commit. The findings name
// each failed condition.
export function releaseFilesAt(root, commit, version) {
	const { config, settings, problem } = configAt(root, commit);
	if (problem) return { findings: [problem] };
	const findings = [];
	const read = (path) => {
		const result = blobAt(root, commit, path);
		if (result.unread) findings.push(unreadFinding(path, commit));
		if (result.absent) findings.push(`${path}: is not a file in commit ${commit}`);
		return result.text;
	};
	for (const path of settings.versionFiles) {
		const text = read(path);
		if (text === undefined) continue;
		const held = readVersion(text);
		if (held !== version) findings.push(`${path}: holds version ${held ?? "none"}, not ${version}, at commit ${commit}`);
	}
	const changelog = read(settings.changelog);
	if (changelog !== undefined) {
		const section = parseChangelog(changelog).find((candidate) => candidate.version === version);
		if (!section) findings.push(`${settings.changelog}: has no section for ${version} at commit ${commit}`);
		else if (section.entries.length === 0) {
			findings.push(`${settings.changelog}: the section for ${version} has no entry at commit ${commit}`);
		}
	}
	return { config, settings, findings };
}

// The commit is on the remote's default branch as the local refs hold it.
export function onDefaultBranch(root, commit) {
	const base = defaultBase(root);
	if (!base) return false;
	try {
		commitGit(root, ["merge-base", "--is-ancestor", commit, base]);
		return true;
	} catch {
		return false;
	}
}

// R1.3: the one commit object whose id starts with the digits (a ref of that
// name never counts), on the default branch and passing R1.2; otherwise null.
export function releasableCommit(root, { prefix, version }) {
	const commits = commitGit(root, ["rev-parse", `--disambiguate=${prefix}`])
		.split("\n")
		.filter((id) => id.startsWith(prefix) && commitGit(root, ["cat-file", "-t", id]).trim() === "commit");
	if (commits.length !== 1) return null;
	const [commit] = commits;
	if (!onDefaultBranch(root, commit)) return null;
	return releaseFilesAt(root, commit, version).findings.length === 0 ? commit : null;
}

// R1.1 and R1.2: the question for `version` at the commit the remote reports for
// its default branch, or every failed condition.
export function planRelease(root, version) {
	if (!VERSION_PATTERN.test(version)) return refuse(`"${version}" is not MAJOR.MINOR.PATCH`);
	const branch = /^refs\/remotes\/origin\/(.+)$/.exec(defaultBase(root) ?? "")?.[1];
	if (!branch) {
		return refuse("no origin default branch; run `git fetch origin && git remote set-head origin --auto`");
	}
	const ref = `refs/heads/${branch}`;
	const commit = remoteRefs(root, ["origin", ref])?.get(ref);
	if (!commit) return refuse(`cannot read ${ref} on the remote: git ls-remote origin failed`);
	try {
		commitGit(root, ["cat-file", "-e", `${commit}^{commit}`]);
	} catch {
		return refuse(`the remote's commit ${commit} is not in this repository; run \`git fetch origin\``);
	}
	const { config, settings, findings } = releaseFilesAt(root, commit, version);
	// Without the config there is no tag name to look up.
	if (!settings) return refuse(...findings);
	const tag = `${settings.tagPrefix}${version}`;
	const tagRef = `refs/tags/${tag}`;
	try {
		commitGit(root, ["check-ref-format", tagRef]);
	} catch {
		return refuse(...findings, `the tag name ${tag} is not a valid ref name`);
	}
	const remote = remoteTags(root);
	if (!remote) findings.push("cannot read the remote's tags: git ls-remote --tags origin failed");
	else if (remote.has(tagRef)) findings.push(`the tag ${tag} already exists on the remote`);
	try {
		commitGit(root, ["rev-parse", "--verify", "--quiet", tagRef]);
		if (commitGit(root, ["rev-parse", "--verify", `${tagRef}^{commit}`]).trim() !== commit) {
			findings.push(`the local tag ${tag} is at another commit than ${commit}`);
		}
	} catch (error) {
		if (error.status !== 1) findings.push(`cannot read the local tag ${tag} (git rev-parse)`);
	}
	if (findings.length > 0) return refuse(...findings);
	const question = releaseQuestion({ version, prefix: commit.slice(0, 12) }, config.locale);
	return { ok: true, version, commit, tag, approval_question: question };
}

// --- verify (spec 0003) -----------------------------------------------------------

// The commit of the newest consumed release approval of `version` on this
// machine, or null. Throws when the registry cannot be read.
function consumedCommit(root, version) {
	const commonDir = resolveCommonDir(nodeFs.realpathSync(root));
	if (!commonDir) throw new Error("cannot resolve the registry of the repository");
	const lines = readRegistry(commonDir).releases;
	const consumed = new Set(lines.filter((line) => line.type === "release_consumed").map((line) => line.event_id));
	const approval = lines.findLast(
		(line) => line.type === "release_approval" && line.version === version && consumed.has(line.event_id),
	);
	return approval?.commit ?? null;
}

// R1.9: why gh's default repository is not `origin`, or null. Plain git, not
// `hardenedGit`: a remote or its mark may be in the user's global config. git's
// stderr is dropped, since it can hold a remote's URL (R1.7).
function ghDefaultProblem(root, env) {
	const read = (args) =>
		execFileSync("git", args, {
			cwd: root,
			encoding: "utf8",
			env,
			stdio: ["ignore", "pipe", "ignore"],
			maxBuffer: 16 * 1024 * 1024,
		});
	let remotes;
	let config;
	try {
		remotes = read(["remote"]).split("\n").filter(Boolean);
		config = read(["config", "--null", "--list"]).split("\0");
	} catch {
		return "cannot read the git config (`git remote`, `git config --list`), so the GitHub release is not read; fix it, and check `gh repo set-default`";
	}
	// The last value of a key wins; a key without a value is a mark too.
	const marks = new Map();
	for (const entry of config) {
		const [key, ...value] = entry.split("\n");
		if (/^remote\..*\.gh-resolved$/.test(key)) marks.set(key, value.join("\n"));
	}
	const origin = marks.get("remote.origin.gh-resolved");
	const only = remotes.every((name) => name === "origin");
	const ok = only ? origin === undefined || origin === "base" : origin === "base" && marks.size === 1;
	if (ok && remotes.includes("origin")) return null;
	return "`origin` is not gh's default repository, so the GitHub release is not read: run `gh repo set-default` for `origin`";
}

// R1.4 and R1.7: `{ release }`, `{ absent: true }` or `{ failed: true }`. gh's
// stderr only tells absence apart and is never returned.
function viewRelease(root, tag, env) {
	const { GH_REPO, GH_HOST, ...rest } = env;
	try {
		const output = execFileSync("gh", ["release", "view", tag, "--json", "isDraft,body"], {
			cwd: root,
			encoding: "utf8",
			env: {
				...rest,
				GH_TELEMETRY: "false",
				DO_NOT_TRACK: "1",
				GH_NO_UPDATE_NOTIFIER: "1",
				GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
			},
			stdio: ["ignore", "pipe", "pipe"],
			timeout: GH_TIMEOUT_MS,
			killSignal: "SIGKILL",
			maxBuffer: 16 * 1024 * 1024,
		});
		const release = JSON.parse(output);
		if (typeof release?.isDraft !== "boolean" || typeof release.body !== "string") return { failed: true };
		return { release };
	} catch (error) {
		return error.status === 1 && String(error.stderr).trim() === "release not found" ? { absent: true } : { failed: true };
	}
}

// R1: whether the release of `version` came out whole, or every finding. The
// repository's files are read at the approved commit. `env` is what the user's
// git config and gh are read with.
export function verifyRelease(root, version, env = process.env) {
	if (!VERSION_PATTERN.test(version)) return refuse(`"${version}" is not MAJOR.MINOR.PATCH`);
	let commit;
	try {
		commit = consumedCommit(root, version);
	} catch {
		return refuse("cannot read this machine's release approvals, so there is no approved commit to compare with");
	}
	if (!commit) {
		return refuse(`this machine has no consumed release approval of ${version}, so there is no approved commit to compare with`);
	}

	const { settings, findings } = releaseFilesAt(root, commit, version);
	const defaultProblem = ghDefaultProblem(root, env);
	// Without the config there is no tag name to look up.
	if (settings) {
		const tag = `${settings.tagPrefix}${version}`;
		const refs = remoteTags(root);
		// Not peeled: an annotated tag holds its own object, not the commit.
		const held = refs?.get(`refs/tags/${tag}`);
		if (!refs) findings.push("cannot read the remote's tags: git ls-remote --tags origin failed");
		else if (!held) findings.push(`the tag ${tag} is not on the remote`);
		else if (held !== commit) {
			findings.push(`the tag ${tag} on the remote holds ${held}, not the approved commit ${commit} (an annotated tag differs too)`);
		}
		if (!defaultProblem) {
			const { release, absent } = viewRelease(root, tag, env);
			if (absent) findings.push(`the GitHub release for ${tag} does not exist`);
			else if (!release) {
				findings.push(`cannot read the GitHub release for ${tag}: \`gh release view\` failed or did not answer in time`);
			} else {
				if (release.isDraft) findings.push(`the GitHub release for ${tag} is a draft`);
				// An unread CHANGELOG or a missing section is already a finding.
				const { text } = blobAt(root, commit, settings.changelog);
				const section = text === undefined ? undefined : parseChangelog(text).find((entry) => entry.version === version);
				if (section && release.body.trim() !== section.body.trim()) {
					findings.push(
						`the body of the GitHub release for ${tag} differs from the ${settings.changelog} section for ${version} at commit ${commit}`,
					);
				}
			}
		}
	}
	if (defaultProblem) findings.push(defaultProblem);
	return { ok: findings.length === 0, findings };
}

// --- check ------------------------------------------------------------------------

// Every finding of R1.2 to R1.9, each with a code; `prepare` allows `head`.
function releaseState(root, config) {
	const paths = releasePaths(root, config);
	const findings = [];
	const add = (code, message) => findings.push({ code, message });
	const state = { paths, findings, current: null, bump: null, proposed: null };
	// A file outside the repository: refused before anything is read (R6.2).
	if (paths.problems.length > 0) {
		for (const problem of paths.problems) add("path", problem);
		return state;
	}
	for (const entry of paths.missing) add("path", entry.message);
	treeFindings(root, add);

	const versions = [];
	for (const { path, real } of paths.versionFiles) {
		if (!real) continue;
		const text = readText(real);
		const version = text === null ? null : readVersion(text);
		if (version === null) add("version", `${path}: not a UTF-8 JSON object with a top-level "version" string`);
		else {
			versions.push({ path, version });
			if (!VERSION_PATTERN.test(version)) add("version", `${path}: version ${version} is not MAJOR.MINOR.PATCH`);
		}
	}
	if (new Set(versions.map((entry) => entry.version)).size > 1) {
		add("version", `the version files differ: ${versions.map((entry) => `${entry.path} ${entry.version}`).join(", ")}`);
	}
	// When they differ, the highest is what a release must go past.
	state.current =
		versions
			.map((entry) => entry.version)
			.filter((version) => VERSION_PATTERN.test(version))
			.sort(compareVersions)
			.at(-1) ?? null;

	const { path, real } = paths.changelog;
	if (real) {
		const text = readText(real);
		const unreleased = text === null ? undefined : unreleasedOf(parseChangelog(text));
		if (text === null) add("changelog", `${path}: not valid UTF-8`);
		else if (!unreleased) add("changelog", `${path}: there is no "## Unreleased" section`);
		else if (unreleased.entries.length === 0) add("changelog", `${path}: the "## Unreleased" section has no entry`);
		else if (state.current !== null) Object.assign(state, proposeBump(unreleased, state.current));
	}
	tagFindings(root, state.proposed === null ? null : `${paths.settings.tagPrefix}${state.proposed}`, add);
	return state;
}

export function checkRelease(root, config) {
	const { current, bump, proposed, findings } = releaseState(root, config);
	return { ok: findings.length === 0, current, bump, proposed, findings: findings.map((finding) => finding.message) };
}

// --- prepare -------------------------------------------------------------------------

const refuse = (...findings) => ({ ok: false, findings });

// Every file to its temporary name, then every rename; on any failure the
// files are as before (R3.5). `wx` fails on a name that already exists, a
// symlink included (R6.1).
function writeAll(changes, fs) {
	const temporaries = [];
	const renamed = [];
	let writing;
	try {
		for (const change of changes) {
			writing = change.path;
			const temporary = `${change.real}.${randomBytes(8).toString("hex")}.tmp`;
			const mode = nodeFs.statSync(change.real).mode & 0o777;
			try {
				fs.writeFileSync(temporary, change.after, { flag: "wx", mode });
			} catch (error) {
				// A name that already existed is not ours to remove.
				if (error.code !== "EEXIST") temporaries.push({ ...change, temporary });
				throw error;
			}
			temporaries.push({ ...change, temporary });
			// The umask narrows the mode of a new file.
			nodeFs.chmodSync(temporary, mode);
		}
		for (const change of temporaries) {
			writing = change.path;
			fs.renameSync(change.temporary, change.real);
			renamed.push(change);
		}
		return [];
	} catch (error) {
		const problems = [`cannot write ${writing}: ${error.code ?? "error"}`];
		for (const change of renamed) {
			try {
				fs.writeFileSync(change.real, change.before);
			} catch (restoreError) {
				problems.push(`cannot restore ${change.path}: ${restoreError.code ?? "error"}`);
			}
		}
		for (const change of temporaries) {
			if (renamed.includes(change)) continue;
			try {
				fs.unlinkSync(change.temporary);
			} catch (unlinkError) {
				if (unlinkError.code !== "ENOENT") problems.push(`cannot remove the temporary file of ${change.path}`);
			}
		}
		return problems;
	}
}

// R3: writes `version` into every version file and the CHANGELOG, or nothing.
// `fs` (writeFileSync, renameSync, unlinkSync) is the tests' failure seam.
export function prepareRelease(root, config, version, fs = nodeFs) {
	if (!VERSION_PATTERN.test(version)) return refuse(`"${version}" is not MAJOR.MINOR.PATCH`);
	const { paths, findings, current } = releaseState(root, config);
	const refusals = findings.filter((finding) => finding.code !== "head").map((finding) => finding.message);
	if (refusals.length > 0) return refuse(...refusals);
	if (compareVersions(version, current) <= 0) {
		return refuse(`${version} is not greater than the current version ${current}`);
	}

	const changes = new Map();
	for (const { path, real } of paths.versionFiles) {
		const before = readText(real);
		changes.set(real, { path, real, before, after: setVersion(before, version) });
	}
	const { path, real } = paths.changelog;
	if (changes.has(real)) return refuse(`${path} is named both as a version file and as the changelog`);
	const before = readText(real);
	const unreleased = unreleasedOf(parseChangelog(before));
	const eol = before.startsWith("\r\n", unreleased.headingEnd) ? "\r\n" : "\n";
	const date = new Date().toISOString().slice(0, 10);
	const after =
		`${before.slice(0, unreleased.start)}## Unreleased${eol}${eol}## ${version} — ${date}` +
		before.slice(unreleased.headingEnd);
	changes.set(real, { path, real, before, after });

	const files = [...changes.values()];
	const problems = writeAll(files, fs);
	if (problems.length > 0) return refuse(...problems);
	return { ok: true, version, date, files: files.map((change) => change.path) };
}

// --- notes ---------------------------------------------------------------------------

// R4: the body of a released version's section.
export function releaseNotes(root, config, version) {
	const paths = releasePaths(root, config);
	if (paths.problems.length > 0) return refuse(...paths.problems);
	const { path, real } = paths.changelog;
	if (!real) {
		return refuse(
			...paths.missing.filter((entry) => entry.location === "release.changelog").map((entry) => entry.message),
		);
	}
	const released = parseChangelog(nodeFs.readFileSync(real, "utf8")).filter((section) => section.version !== "Unreleased");
	const section = released.find((candidate) => candidate.version === version);
	if (!section) {
		const versions = released.map((candidate) => candidate.version);
		return {
			...refuse(`${path} has no section for ${version}; it has: ${versions.join(", ") || "none"}`),
			versions,
		};
	}
	return { ok: true, version, notes: section.body };
}
