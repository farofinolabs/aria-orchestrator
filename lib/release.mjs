// `aria release check`, `prepare` and `notes` (spec 0001). Pure functions
// over the CHANGELOG and version files, and a thin layer that reads git and
// writes the files. Nothing here commits, tags or publishes.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { releasePaths } from "./config.mjs";
import { defaultBase } from "./push-gate.mjs";
import { HARDENED_GIT_FLAGS, hardenedGit } from "./run-evidence.mjs";
import { escapeControl } from "./terminal-text.mjs";

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const LS_REMOTE_TIMEOUT_MS = 30_000;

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

// Hardened as `hardenedGit` is, plus a timeout and no credential prompt. A
// failure is null: git's stderr can hold the remote's URL (R1.8).
function remoteTags(root) {
	try {
		const output = execFileSync("git", [...HARDENED_GIT_FLAGS, "ls-remote", "--tags", "origin"], {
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
		return new Set(output.split("\n").map((line) => line.split("\t")[1]));
	} catch {
		return null;
	}
}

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
