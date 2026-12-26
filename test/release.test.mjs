// Spec 0001, release prepare: R1 to R5.3 and R6. Every repository, origin and
// symlink is built here in a temporary directory; nothing is committed to
// this repository and no test reaches a network.
//
// The date is fixed with node:test's mocked `Date`, and the temporary names
// of `prepare` are observed through the `fs` argument of `prepareRelease`.

import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { test } from "node:test";
import { ConfigError, loadConfig } from "../lib/config.mjs";
import { aria } from "./helpers/run-cli.mjs";
import { CONFIG, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const { lstatSync,mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } =
	nodeFs;

const api = () => import("../lib/release.mjs");

// Part of the origin's path: no output may ever hold it (R1.8).
const MARKER = "s3cr3t-remote-marker";

const PLUGIN_JSON = ".claude-plugin/plugin.json";

const changelog = (unreleased) => `# Changelog

Preamble that stays.

## Unreleased
${unreleased}
## 0.2.0 — 2026-01-02

- Older entry.
`;

const ADDED = "\n### Added\n\n- A new thing.\n";

const packageJson = (version) => `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`;

function temporary(t, prefix) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function commitAll(root, message = "change") {
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", message]);
}

// A clean repository whose `main` is also `origin/main` of a bare origin.
// `files` and `links` (path -> target) are committed; `null` leaves a file out.
function project(t, { release, version = "0.2.0", unreleased = ADDED, files = {}, links = {} } = {}) {
	const config = release === undefined ? CONFIG : { ...CONFIG, release };
	const root = createWorkspace({ config });
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const all = { "package.json": packageJson(version), "CHANGELOG.md": changelog(unreleased), ...files };
	for (const [path, content] of Object.entries(all)) {
		if (content !== null && !Object.hasOwn(links, path)) writeFile(root, path, content);
	}
	for (const [path, target] of Object.entries(links)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		symlinkSync(target, join(root, path));
	}
	commitAll(root, "release fixture");
	const origin = temporary(t, `aria-origin-${MARKER}-`);
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
	return root;
}

const release = (root, ...args) => aria(["release", ...args], { cwd: root });
const all = (result) => `${result.stdout}\n${result.stderr}`;
const shown = (result) => `exit ${result.code}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;

function exits(result, code, label = "") {
	assert.equal(result.code, code, `${label} expected exit ${code}, got ${shown(result)}`);
}

function has(text, part, label = "") {
	assert.ok(text.includes(part), `${label} expected ${JSON.stringify(part)} in:\n${text}`);
}

function lacks(text, part, label = "") {
	assert.ok(!text.includes(part), `${label} expected no ${JSON.stringify(part)} in:\n${text}`);
}

// Every string value of a JSON document, whatever the keys are named.
function strings(value) {
	if (typeof value === "string") return [value];
	if (value === null || typeof value !== "object") return [];
	return Object.values(value).flatMap(strings);
}

function parsed(result) {
	try {
		return JSON.parse(result.stdout);
	} catch {
		return assert.fail(`expected JSON on stdout, got ${shown(result)}`);
	}
}

const read = (root, path) => readFileSync(join(root, path), "utf8");
const bytes = (root, paths) => Object.fromEntries(paths.map((path) => [path, read(root, path)]));

function temporaryFiles(root) {
	return readdirSync(root, { recursive: true })
		.map(String)
		.filter((path) => !path.startsWith(".git/") && path.endsWith(".tmp"));
}

function tag(root, name, { local = true, remote = false, annotated = false } = {}) {
	git(root, annotated ? ["tag", "-a", "-m", name, name] : ["tag", name]);
	if (remote) git(root, ["push", "-q", "origin", `refs/tags/${name}`]);
	if (!local) git(root, ["tag", "-d", name]);
}

// Thrown, or a result that says it failed.
function refusal(run) {
	try {
		const value = run();
		const refused = value?.ok === false || value?.findings?.length > 0 || value?.problems?.length > 0;
		return { refused, seen: JSON.stringify(value) };
	} catch (error) {
		return { refused: true, seen: error.message };
	}
}

// --- R1: check -----------------------------------------------------------------

test("R1.1: check on a ready tree exits 0 and prints the current version, the bump and the proposed version", (t) => {
	const root = project(t);
	// Another branch name at the default branch's commit is still ready.
	git(root, ["switch", "-q", "-c", "release-branch"]);
	// An untracked file is not a change of the tracked tree.
	writeFile(root, "notes.txt", "scratch\n");
	const result = release(root, "check");
	exits(result, 0);
	has(result.stdout, "0.2.0", "current version");
	has(result.stdout, "minor", "bump");
	has(result.stdout, "0.3.0", "proposed version");
});

test("R1.2: check reports an unstaged change and a staged change of the tracked tree", (t) => {
	const root = project(t);
	writeFile(root, "src/lib/old.txt", "edited\n");
	exits(release(root, "check"), 1, "unstaged:");
	git(root, ["add", "src/lib/old.txt"]);
	exits(release(root, "check"), 1, "staged:");
	git(root, ["reset", "-q", "--hard"]);
	exits(release(root, "check"), 0, "clean again:");
});

test("R1.3: check reports a HEAD that is not the remote default branch's commit, naming both commits", (t) => {
	const root = project(t);
	const base = git(root, ["rev-parse", "HEAD"]);
	writeFile(root, "src/lib/more.txt", "more\n");
	commitAll(root);
	const head = git(root, ["rev-parse", "HEAD"]);
	const result = release(root, "check");
	exits(result, 1);
	has(all(result), head.slice(0, 7), "HEAD commit");
	has(all(result), base.slice(0, 7), "default branch commit");
});

test("R1.4: check reports version files that differ, naming each file and its version", (t) => {
	const root = project(t, {
		release: { versionFiles: ["package.json", PLUGIN_JSON] },
		files: { [PLUGIN_JSON]: packageJson("0.1.7") },
	});
	const result = release(root, "check");
	exits(result, 1);
	for (const part of ["package.json", "0.2.0", PLUGIN_JSON, "0.1.7"]) has(all(result), part);
});

test("R1.5: check reports a CHANGELOG with no Unreleased section, an empty one, or only a subheading", (t) => {
	const cases = {
		"no section": "# Changelog\n\n## 0.2.0 — 2026-01-02\n\n- Older entry.\n",
		"empty section": changelog(""),
		"heading without an entry": changelog("\n### Added\n"),
	};
	for (const [label, text] of Object.entries(cases)) {
		const root = project(t, { files: { "CHANGELOG.md": text } });
		const result = release(root, "check");
		exits(result, 1, `${label}:`);
		has(all(result), "Unreleased", `${label}:`);
	}
});

test("R1.6: check reports the proposed version's tag, local only or on the remote only", (t) => {
	const cases = {
		"local tag": { local: true },
		"remote tag": { local: false, remote: true },
		"annotated remote tag": { local: false, remote: true, annotated: true },
	};
	for (const [label, where] of Object.entries(cases)) {
		const root = project(t);
		tag(root, "v0.3.0", where);
		const result = release(root, "check");
		exits(result, 1, `${label}:`);
		has(all(result), "v0.3.0", `${label}:`);
	}
});

test("R1.7: check lists every finding, not only the first", (t) => {
	const root = project(t, {
		release: { versionFiles: ["package.json", PLUGIN_JSON] },
		files: { [PLUGIN_JSON]: packageJson("0.1.7"), "CHANGELOG.md": changelog("") },
	});
	const base = git(root, ["rev-parse", "HEAD"]);
	writeFile(root, "src/lib/more.txt", "more\n");
	commitAll(root);
	writeFile(root, "src/lib/old.txt", "edited\n");
	git(root, ["update-index", "--assume-unchanged", "tools/check.mjs"]);
	const result = release(root, "check");
	exits(result, 1);
	const output = all(result);
	has(output, base.slice(0, 7), "R1.3");
	has(output, "0.1.7", "R1.4");
	has(output, "Unreleased", "R1.5");
	has(output, "tools/check.mjs", "R1.9");
	// The dirty tree of R1.2 is a finding of its own: without it, one less.
	const dirty = parsed(release(root, "check", "--json"));
	git(root, ["checkout", "-q", "--", "src/lib/old.txt"]);
	const clean = parsed(release(root, "check", "--json"));
	const count = (json) => json.findings?.length;
	assert.equal(count(dirty), count(clean) + 1, `R1.2: findings ${count(dirty)} dirty, ${count(clean)} clean`);
});

test("R1.8: a failed ls-remote is a finding that names the lookup and holds no part of the remote's URL", (t) => {
	for (const scheme of ["", "file://"]) {
		const root = project(t);
		const missing = join(temporary(t, "aria-missing-"), `${MARKER}-gone.git`);
		git(root, ["remote", "set-url", "origin", `${scheme}${missing}`]);
		for (const args of [["check"], ["check", "--json"]]) {
			const result = release(root, ...args);
			const label = `${scheme || "path"} ${args.join(" ")}:`;
			exits(result, 1, label);
			assert.match(all(result), /ls-remote|\btags?\b/i, `${label} names no lookup: ${shown(result)}`);
			lacks(all(result), MARKER, label);
			lacks(all(result), "fatal:", label);
		}
	}
});

test("R1.8: an unreadable default branch is a finding, not a pass", (t) => {
	const root = project(t);
	git(root, ["symbolic-ref", "-d", "refs/remotes/origin/HEAD"]);
	git(root, ["update-ref", "-d", "refs/remotes/origin/main"]);
	const result = release(root, "check");
	exits(result, 1);
	assert.match(all(result), /default branch/i, `names no lookup: ${shown(result)}`);
	lacks(all(result), MARKER);
});

test("R1.9: an edited file marked assume-unchanged or skip-worktree is a finding naming it", (t) => {
	for (const mark of ["--assume-unchanged", "--skip-worktree"]) {
		const root = project(t);
		git(root, ["update-index", mark, "src/lib/old.txt"]);
		writeFile(root, "src/lib/old.txt", "hidden edit\n");
		assert.equal(git(root, ["status", "--porcelain", "--untracked-files=no"]), "", `${mark}: the edit is not hidden`);
		const result = release(root, "check");
		exits(result, 1, `${mark}:`);
		has(all(result), "src/lib/old.txt", `${mark}:`);
	}
});

// --- R2: the proposed bump -----------------------------------------------------

function proposes(t, cases) {
	for (const [label, current, unreleased, bump, proposed] of cases) {
		const root = project(t, { version: current, unreleased });
		const result = release(root, "check", "--json");
		exits(result, 0, `${label}:`);
		const values = strings(parsed(result));
		const bumps = values.filter((value) => ["major", "minor", "patch"].includes(value));
		assert.deepEqual([...new Set(bumps)], [bump], `${label} (from ${current}): expected bump ${bump}, got ${bumps}`);
		assert.ok(values.includes(proposed), `${label}: expected proposed ${proposed}, got ${result.stdout}`);
	}
}

const under = (heading, entry = "Something.") => `\n### ${heading}\n\n- ${entry}\n`;

test("R2.1: Removed or BREAKING proposes major, or minor while the major is 0", (t) => {
	proposes(t, [
		["Removed", "1.4.2", under("Removed"), "major", "2.0.0"],
		["BREAKING under Changed", "1.4.2", under("Changed", "BREAKING: the flag is gone."), "major", "2.0.0"],
		["BREAKING under Fixed", "1.4.2", under("Fixed", "A fix. BREAKING for callers."), "major", "2.0.0"],
		["Removed at 0.x", "0.2.5", under("Removed"), "minor", "0.3.0"],
		["BREAKING at 0.x", "0.2.5", under("Fixed", "BREAKING change."), "minor", "0.3.0"],
	]);
});

test("R2.2: Added, Changed or Deprecated proposes minor", (t) => {
	proposes(t, [
		["Added", "1.4.2", under("Added"), "minor", "1.5.0"],
		["Changed", "1.4.2", under("Changed"), "minor", "1.5.0"],
		["Deprecated", "1.4.2", under("Deprecated"), "minor", "1.5.0"],
		["Fixed then Added", "1.4.2", under("Fixed") + under("Added"), "minor", "1.5.0"],
	]);
});

test("R2.3: anything else proposes patch, reading only the Unreleased section", (t) => {
	const older = "# Changelog\n\n## Unreleased\n\n### Fixed\n\n- A fix.\n\n## 1.4.2 — 2026-01-02\n\n### Removed\n\n- BREAKING.\n";
	proposes(t, [
		["Fixed", "1.4.2", under("Fixed"), "patch", "1.4.3"],
		["Security", "1.4.2", under("Security"), "patch", "1.4.3"],
		["an entry with no heading", "1.4.2", "\n- Something.\n", "patch", "1.4.3"],
		["words of the headings in an entry", "1.4.2", under("Fixed", "Added a breaking test, Removed nothing."), "patch", "1.4.3"],
	]);
	const root = project(t, { version: "1.4.2", files: { "CHANGELOG.md": older } });
	const result = release(root, "check", "--json");
	exits(result, 0, "older Removed section:");
	assert.ok(strings(parsed(result)).includes("1.4.3"), `expected 1.4.3, got ${result.stdout}`);
});

// --- R3: prepare ---------------------------------------------------------------

test("R3.1: prepare changes only the top-level version value of every version file", async (t) => {
	// Unusual order and indentation, nested "version" keys before the top one,
	// a string that looks like the key, CRLF and no final newline.
	const odd = (version) =>
		`{\r\n      "engines": { "version": "0.2.0" },\r\n  "note": "\\"version\\": \\"0.2.0\\"",\r\n\t"list": [{"version":"0.2.0"}],\r\n "version"  :   "${version}",\r\n\t\t"name":"fixture"}`;
	const plugin = (version) => `{"name":"fixture","version":"${version}","dependencies":{"version":"0.2.0"}}\n`;
	const root = project(t, {
		release: { versionFiles: ["package.json", PLUGIN_JSON] },
		files: { "package.json": odd("0.2.0"), [PLUGIN_JSON]: plugin("0.2.0") },
	});
	const { setVersion } = await api();
	assert.equal(setVersion(odd("0.2.0"), "0.3.0"), odd("0.3.0"));
	exits(release(root, "prepare", "0.3.0"), 0);
	assert.equal(read(root, "package.json"), odd("0.3.0"));
	assert.equal(read(root, PLUGIN_JSON), plugin("0.3.0"));
});

test("R3.2: prepare renames Unreleased with the UTC date and inserts an empty one above", (t) => {
	const root = project(t);
	const zone = process.env.TZ;
	t.after(() => {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	});
	// UTC+14: the local date is already 6 March.
	process.env.TZ = "Pacific/Kiritimati";
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-05T23:30:00Z") });
	const before = read(root, "CHANGELOG.md");
	exits(release(root, "prepare", "0.3.0"), 0);
	const after = read(root, "CHANGELOG.md");
	assert.match(after, /^## Unreleased\n+## 0\.3\.0 — 2026-03-05$/m, `got:\n${after}`);
	const inserted = /## Unreleased\n+(?=## 0\.3\.0)/;
	assert.equal(after.replace(inserted, "").replace("## 0.3.0 — 2026-03-05", "## Unreleased"), before);
});

test("R3.3: prepare refuses a version that is not MAJOR.MINOR.PATCH or not greater, and writes nothing", (t) => {
	const root = project(t, { version: "0.9.0" });
	const paths = ["package.json", "CHANGELOG.md"];
	const before = bytes(root, paths);
	for (const version of ["0.10", "v0.10.0", "0.10.0-rc.1", "0.10.0.1", "latest", "0.9.0", "0.8.9"]) {
		const result = release(root, "prepare", version);
		assert.notEqual(result.code, 0, `${version} was accepted`);
		assert.deepEqual(bytes(root, paths), before, `${version} wrote a file`);
	}
	// Numbers, not text: 0.10.0 is greater than 0.9.0, and 0.9.0 than 0.10.0 is not.
	exits(release(root, "prepare", "0.10.0"), 0, "0.10.0:");
	commitAll(root);
	writeFile(root, "CHANGELOG.md", changelog(ADDED));
	commitAll(root);
	const later = bytes(root, paths);
	assert.notEqual(release(root, "prepare", "0.9.1").code, 0, "0.9.1 accepted over 0.10.0");
	assert.deepEqual(bytes(root, paths), later);
});

test("R3.4: prepare refuses with the findings of check, writing nothing", (t) => {
	const cases = {
		"dirty tree": [(root) => writeFile(root, "src/lib/old.txt", "edited\n"), null],
		"existing tag": [(root) => tag(root, "v0.3.0", { local: false, remote: true }), "v0.3.0"],
		"hidden edit": [(root) => git(root, ["update-index", "--assume-unchanged", "src/lib/old.txt"]), "src/lib/old.txt"],
		"unreachable origin": [
			(root) => git(root, ["remote", "set-url", "origin", join(root, `${MARKER}-gone.git`)]),
			null,
		],
	};
	for (const [label, [spoil, named]] of Object.entries(cases)) {
		const root = project(t);
		spoil(root);
		const paths = ["package.json", "CHANGELOG.md"];
		const before = bytes(root, paths);
		const result = release(root, "prepare", "0.3.0");
		exits(result, 1, `${label}:`);
		if (named) has(all(result), named, `${label}:`);
		lacks(all(result), MARKER, `${label}:`);
		assert.deepEqual(bytes(root, paths), before, `${label}: a file was written`);
	}
});

test("R3.4: prepare runs on a release branch whose HEAD is not the default branch's commit", (t) => {
	const root = project(t);
	git(root, ["switch", "-q", "-c", "release-branch"]);
	writeFile(root, "src/lib/more.txt", "more\n");
	commitAll(root);
	exits(release(root, "check"), 1, "check still reports R1.3:");
	exits(release(root, "prepare", "0.3.0"), 0);
	has(read(root, "package.json"), '"version": "0.3.0"');
});

const TWO_FILES = ["package.json", PLUGIN_JSON, "CHANGELOG.md"];
const twoFiles = (t) =>
	project(t, {
		release: { versionFiles: ["package.json", PLUGIN_JSON] },
		files: { [PLUGIN_JSON]: packageJson("0.2.0") },
	});

test("R3.5: when the second rename fails, every file is as before and no temporary file is left", async (t) => {
	const { prepareRelease } = await api();
	const root = twoFiles(t);
	const before = bytes(root, TWO_FILES);
	let renames = 0;
	const fs = {
		...nodeFs,
		renameSync: (from, to) => {
			renames += 1;
			if (renames === 2) throw Object.assign(new Error("injected rename failure"), { code: "EIO" });
			return nodeFs.renameSync(from, to);
		},
	};
	const outcome = refusal(() => prepareRelease(root, loadConfig(root), "0.3.0", fs));
	assert.ok(renames >= 2, `expected a second rename through the fs argument, saw ${renames}`);
	assert.ok(outcome.refused, `the failure was reported as success: ${outcome.seen}`);
	assert.deepEqual(bytes(root, TWO_FILES), before);
	assert.deepEqual(temporaryFiles(root), []);
});

// --- R4: notes -----------------------------------------------------------------

const HISTORY = `# Changelog

## Unreleased

- Not released.

## 0.2.10 — 2026-03-01

- Ten.

## 0.2.1 — 2026-02-01

### Fixed

- One fix.
- Two fixes.

### Added

- One addition.

## 0.2.0 — 2026-01-02

- Oldest entry.
`;

test("R4.1: notes prints the body of that version's section, without its heading", (t) => {
	const root = project(t, { files: { "CHANGELOG.md": HISTORY } });
	const cases = {
		"0.2.1": "### Fixed\n\n- One fix.\n- Two fixes.\n\n### Added\n\n- One addition.",
		"0.2.10": "- Ten.",
		"0.2.0": "- Oldest entry.",
	};
	for (const [version, body] of Object.entries(cases)) {
		const result = release(root, "notes", version);
		exits(result, 0, `${version}:`);
		assert.equal(result.stdout.trim(), body, `notes ${version}`);
	}
});

test("R4.2: notes of a version with no section exits 1 and names the versions there are", (t) => {
	const root = project(t, { files: { "CHANGELOG.md": HISTORY } });
	for (const version of ["9.9.9", "0.2"]) {
		const result = release(root, "notes", version);
		exits(result, 1, `${version}:`);
		for (const known of ["0.2.10", "0.2.1", "0.2.0"]) has(all(result), known, `${version}:`);
		lacks(all(result), "- Oldest entry.", `${version}:`);
	}
});

// --- R5: config and --json -----------------------------------------------------

test("R5.1: without a release object, the defaults are package.json, CHANGELOG.md and v", (t) => {
	const root = project(t, { files: { [PLUGIN_JSON]: packageJson("9.9.9") } });
	exits(release(root, "check"), 0);
	tag(root, "v0.3.0");
	const result = release(root, "check");
	exits(result, 1, "tag v0.3.0:");
	has(all(result), "v0.3.0");
});

test("R5.1: versionFiles, changelog and tagPrefix replace the defaults", (t) => {
	const settings = { versionFiles: ["meta/version.json"], changelog: "docs/CHANGES.md", tagPrefix: "release/" };
	const root = project(t, {
		release: settings,
		files: {
			"package.json": packageJson("9.9.9"),
			"CHANGELOG.md": "# Not this one\n",
			"meta/version.json": packageJson("1.2.3"),
			"docs/CHANGES.md": changelog(under("Fixed", "Custom entry.")),
		},
	});
	exits(aria(["validate", "config"], { cwd: root }), 0, "validate config:");
	tag(root, "v1.2.4");
	const ready = release(root, "check");
	exits(ready, 0);
	has(ready.stdout, "1.2.4");
	tag(root, "release/1.2.4");
	const tagged = release(root, "check");
	exits(tagged, 1);
	has(all(tagged), "release/1.2.4");
	git(root, ["tag", "-d", "release/1.2.4"]);
	exits(release(root, "prepare", "1.2.4"), 0);
	has(read(root, "meta/version.json"), '"1.2.4"');
	has(read(root, "docs/CHANGES.md"), "## 1.2.4 — ");
	assert.equal(read(root, "package.json"), packageJson("9.9.9"));
	assert.equal(read(root, "CHANGELOG.md"), "# Not this one\n");
});

test("R5.2: validate config reports a release path that is absolute, outside or missing, with its location", (t) => {
	const outside = temporary(t, "aria-outside-");
	writeFile(outside, "version.json", packageJson("0.2.0"));
	writeFile(outside, "CHANGELOG.md", changelog(ADDED));
	const root = project(t);
	const escape = (name) => relative(root, join(outside, name));
	const cases = {
		"absolute version file": [{ versionFiles: ["package.json", join(root, "package.json")] }, /release\.versionFiles\[1\]/],
		"version file outside": [{ versionFiles: ["package.json", escape("version.json")] }, /release\.versionFiles\[1\]/],
		"missing version file": [{ versionFiles: ["package.json", "nope.json"] }, /release\.versionFiles\[1\]/],
		"absolute changelog": [{ changelog: join(root, "CHANGELOG.md") }, /release\.changelog/],
		"changelog outside": [{ changelog: escape("CHANGELOG.md") }, /release\.changelog/],
		"missing changelog": [{ changelog: "NOPE.md" }, /release\.changelog/],
	};
	for (const [label, [settings, location]] of Object.entries(cases)) {
		writeFile(root, "aria.config.json", JSON.stringify({ ...CONFIG, release: settings }));
		const result = aria(["validate", "config"], { cwd: root });
		exits(result, 1, `${label}:`);
		assert.match(all(result), location, `${label}: ${shown(result)}`);
	}
});

test("R5.3: check, prepare and notes print the same content as JSON with --json", (t) => {
	const root = project(t, { unreleased: under("Added", "JSON entry.") });
	const ready = release(root, "check", "--json");
	exits(ready, 0, "check:");
	for (const value of ["0.2.0", "minor", "0.3.0"]) {
		assert.ok(strings(parsed(ready)).includes(value), `check: no ${value} in ${ready.stdout}`);
	}
	tag(root, "v0.3.0");
	for (const args of [["check"], ["prepare", "0.3.0"]]) {
		const refused = release(root, ...args, "--json");
		exits(refused, 1, `${args[0]} with a finding:`);
		has(strings(parsed(refused)).join("\n"), "v0.3.0", `${args[0]}:`);
	}
	git(root, ["tag", "-d", "v0.3.0"]);
	const prepared = release(root, "prepare", "0.3.0", "--json");
	exits(prepared, 0, "prepare:");
	has(strings(parsed(prepared)).join("\n"), "0.3.0", "prepare:");
	const notes = release(root, "notes", "0.3.0", "--json");
	exits(notes, 0, "notes:");
	has(strings(parsed(notes)).join("\n"), "### Added\n\n- JSON entry.", "notes:");
	const missing = release(root, "notes", "9.9.9", "--json");
	exits(missing, 1, "notes of a missing version:");
	has(strings(parsed(missing)).join("\n"), "0.2.0", "notes of a missing version:");
});

// --- R6: inside the repository, inputs read exactly ----------------------------

// The fs argument plants a symlink at the n-th temporary name just before it is
// created, and records every name.
function planting(target, nth) {
	const names = [];
	const fs = {
		...nodeFs,
		writeFileSync: (path, data, options) => {
			if (String(path).endsWith(".tmp")) {
				names.push(String(path));
				if (names.length === nth) symlinkSync(target, path);
			}
			return nodeFs.writeFileSync(path, data, options);
		},
	};
	return { fs, names };
}

test("R6.1: a symlink already at a temporary name makes prepare refuse, leaving its target and every file", async (t) => {
	const { prepareRelease } = await api();
	const suffixes = [];
	for (const nth of [1, 2]) {
		const outside = temporary(t, "aria-outside-");
		writeFile(outside, "victim", "victim bytes\n");
		const root = twoFiles(t);
		const before = bytes(root, TWO_FILES);
		const { fs, names } = planting(join(outside, "victim"), nth);
		const outcome = refusal(() => prepareRelease(root, loadConfig(root), "0.3.0", fs));
		assert.ok(names.length >= nth, `expected temporary file ${nth} written through fs.writeFileSync, saw ${names}`);
		assert.ok(outcome.refused, `temporary ${nth}: reported as success: ${outcome.seen}`);
		assert.equal(read(outside, "victim"), "victim bytes\n", `temporary ${nth}: the symlink's target changed`);
		assert.deepEqual(bytes(root, TWO_FILES), before, `temporary ${nth}`);
		const match = /^(package\.json|plugin\.json|CHANGELOG\.md)\.([0-9a-f]+)\.tmp$/.exec(basename(names[0]));
		assert.ok(match, `expected <target>.<random hex>.tmp, got ${names[0]}`);
		suffixes.push(match[2]);
	}
	assert.notEqual(suffixes[0], suffixes[1], "the temporary suffix is the same in two runs");
});

const SECRET = "outside-secret-content";

// Each makes a committed link that leaves the repository.
const ESCAPES = {
	"version file link": {
		settings: undefined,
		location: /release\.versionFiles/,
		outside: ["package.json", `{ "version": "0.2.0", "s": "${SECRET}", "v": "${SECRET}" }\n`],
		link: "package.json",
	},
	"version file whose value is the secret": {
		settings: { versionFiles: ["meta.json", "package.json"] },
		location: /release\.versionFiles/,
		outside: ["meta.json", `{ "version": "${SECRET}" }\n`],
		link: "meta.json",
	},
	"CHANGELOG link": {
		settings: undefined,
		location: /release\.changelog/,
		outside: ["CHANGELOG.md", `# Changelog\n\n## Unreleased\n\n- ${SECRET}\n\n## 0.2.0 — 2026-01-02\n\n- ${SECRET}\n`],
		link: "CHANGELOG.md",
	},
	"linked directory": {
		settings: { changelog: "docs/CHANGES.md" },
		location: /release\.changelog/,
		outside: ["CHANGES.md", `## Unreleased\n\n- ${SECRET}\n\n## 0.2.0 — 2026-01-02\n\n- ${SECRET}\n`],
		link: "docs/CHANGES.md",
		directory: "docs",
	},
};

test("R6.2: a release file whose real path leaves the repository is reported and refused, untouched", (t) => {
	for (const [label, { settings, location, outside, link, directory }] of Object.entries(ESCAPES)) {
		const target = temporary(t, "aria-outside-");
		const [name, content] = outside;
		writeFile(target, name, content);
		const links = directory ? { [directory]: target } : { [link]: join(target, name) };
		const files = directory ? { [link]: null } : {};
		const root = project(t, { release: settings, links, files });
		const validated = aria(["validate", "config"], { cwd: root });
		exits(validated, 1, `${label}, validate config:`);
		assert.match(all(validated), location, `${label}: ${shown(validated)}`);
		lacks(all(validated), SECRET, label);
		for (const args of [["check"], ["prepare", "0.3.0"], ["notes", "0.2.0"]]) {
			for (const json of [[], ["--json"]]) {
				const result = release(root, ...args, ...json);
				exits(result, 1, `${label}, ${args[0]} ${json}:`);
				lacks(all(result), SECRET, `${label}, ${args[0]}:`);
			}
		}
		assert.equal(read(target, name), content, `${label}: the target changed`);
		assert.ok(lstatSync(join(root, directory ?? link)).isSymbolicLink(), `${label}: the link was replaced`);
		assert.deepEqual(temporaryFiles(target), [], `${label}: a temporary file outside`);
	}
});

test("R6.2: a sibling directory sharing the root's name prefix is outside; a link inside is not", (t) => {
	const root = project(t, { files: { "real.json": packageJson("0.2.0") } });
	const sibling = `${root}-sibling`;
	t.after(() => rmSync(sibling, { recursive: true, force: true }));
	writeFile(sibling, "version.json", packageJson("0.2.0"));
	symlinkSync(join(sibling, "version.json"), join(root, "sibling.json"));
	symlinkSync("real.json", join(root, "inside.json"));
	const settings = (path) =>
		writeFile(root, "aria.config.json", JSON.stringify({ ...CONFIG, release: { versionFiles: [path] } }));
	settings("inside.json");
	exits(aria(["validate", "config"], { cwd: root }), 0, "link inside the repository:");
	settings("sibling.json");
	const result = aria(["validate", "config"], { cwd: root });
	exits(result, 1, "link to the sibling:");
	assert.match(all(result), /release\.versionFiles/);
});

test("R6.3: tagPrefix v, release/ and the empty string are accepted and used", (t) => {
	for (const tagPrefix of ["v", "release/", ""]) {
		const root = project(t, { release: { tagPrefix } });
		exits(aria(["validate", "config"], { cwd: root }), 0, `"${tagPrefix}" validate config:`);
		exits(release(root, "check"), 0, `"${tagPrefix}" check:`);
		tag(root, `${tagPrefix}0.3.0`, { local: false, remote: true });
		exits(release(root, "check"), 1, `"${tagPrefix}" with its tag:`);
	}
});

test("R6.3: tagPrefix -v, --sort=x, v* and v? are reported and loading the config fails", (t) => {
	const root = project(t);
	for (const tagPrefix of ["-v", "--sort=x", "v*", "v?"]) {
		writeFile(root, "aria.config.json", JSON.stringify({ ...CONFIG, release: { tagPrefix } }));
		const validated = aria(["validate", "config"], { cwd: root });
		exits(validated, 1, `${tagPrefix} validate config:`);
		assert.match(all(validated), /release\.tagPrefix/, `${tagPrefix}: ${shown(validated)}`);
		assert.throws(
			() => loadConfig(root),
			(error) => error instanceof ConfigError && /release\.tagPrefix/.test(error.message),
			`${tagPrefix}: loadConfig accepted it`,
		);
		const checked = release(root, "check");
		exits(checked, 1, `${tagPrefix} check:`);
		assert.match(all(checked), /release\.tagPrefix/);
	}
});

test("R6.4: check matches the exact tag ref, locally and on the remote", (t) => {
	for (const where of [{ local: true }, { local: false, remote: true }]) {
		const label = where.remote ? "remote" : "local";
		const root = project(t);
		for (const name of ["v0.3.0-rc.1", "v0.3.01", "x/v0.3.0"]) tag(root, name, where);
		// A branch of the same name is not a tag.
		git(root, ["branch", "v0.3.0"]);
		git(root, ["push", "-q", "origin", "refs/heads/v0.3.0"]);
		const near = release(root, "check");
		exits(near, 0, `${label}, near names:`);
		git(root, ["branch", "-q", "-D", "v0.3.0"]);
		tag(root, "v0.3.0", where);
		const exact = release(root, "check");
		exits(exact, 1, `${label}, exact name:`);
		has(all(exact), "v0.3.0", label);
	}
});

const RAW = ["\u001b", "\u009b", "\u202e"];
const EVIL_ENTRY = "- evil \u001b[31mred \u009b \u202egnp.exe";
const EVIL_BODY = `### Added\n\n${EVIL_ENTRY}\n-\tsecond line`;
const ESCAPED_BODY = `### Added\n\n- evil \\u001b[31mred \\u009b \\u202egnp.exe\n-\tsecond line`;
const EVIL_VERSION = "0.1.7\u001b[2J\u202e";

const evilProject = (t) =>
	project(t, {
		release: { versionFiles: ["package.json", PLUGIN_JSON] },
		files: {
			[PLUGIN_JSON]: packageJson(EVIL_VERSION),
			"CHANGELOG.md": `# Changelog\n\n## Unreleased\n\n${EVIL_BODY}\n\n## 0.2.0 — 2026-01-02\n\n${EVIL_BODY}\n`,
		},
	});

test("R6.5: check and notes escape control characters in text, keeping line breaks and tabs", (t) => {
	const root = evilProject(t);
	const checked = release(root, "check");
	exits(checked, 1, "check:");
	for (const raw of RAW) lacks(all(checked), raw, "check:");
	has(all(checked), "0.1.7\\u001b[2J\\u202e", "check:");
	const notes = release(root, "notes", "0.2.0");
	exits(notes, 0, "notes:");
	assert.equal(notes.stdout.trim(), ESCAPED_BODY);
});

test("R6.5: check and notes write JSON through jsonText, keeping the values", (t) => {
	const root = evilProject(t);
	for (const [args, value] of [
		[["check"], EVIL_VERSION],
		[["notes", "0.2.0"], EVIL_BODY],
	]) {
		const result = release(root, ...args, "--json");
		for (const raw of RAW) lacks(all(result), raw, `${args[0]} --json:`);
		const values = strings(parsed(result));
		assert.ok(
			values.some((found) => found.includes(value)),
			`${args[0]} --json: expected a value holding ${JSON.stringify(value)}, got ${result.stdout}`,
		);
	}
});
