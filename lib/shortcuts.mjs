// Added shortcuts (spec 0031, R1): a line that focuses or skips a test, or
// that silences a check.
//
// No diff is parsed: an attribute, a byte of the file or the repository's git
// config can hide a line from `git diff`. The old and the new blob are read by
// object id and compared as counts of equal lines. A finding holds the path,
// escaped, the line number and the name of the rule, never the text.

import { foldCase, pathFitsTerritory, pathIsProtected } from "./execution-graph.mjs";
import { hardenedGit } from "./run-evidence.mjs";
import { escapeControl } from "./terminal-text.mjs";

// A function name or key: not the end of a longer name, and not a method of
// another object (R1.10).
const named = (source) => new RegExp(`(?<![A-Za-z0-9_$.])${source}`);

// A key, and the whole of it: between quotes, or bare and not the end of a
// longer label such as `read-` and the word (R1.11).
const key = (word) => new RegExp(`(?:["']${word}["']|(?<![A-Za-z0-9_$.\\-"'])${word})\\s*:`);

// R1.1, in test files only.
const TEST_RULES = [
	[".only(", /\.only\(/],
	[".skip(", /\.skip\(/],
	[".skipIf(", /\.skipIf\(/],
	[".fixme(", /\.fixme\(/],
	[".todo(", /\.todo\(/],
	["xit(", named("xit\\(")],
	["xtest(", named("xtest\\(")],
	["xdescribe(", named("xdescribe\\(")],
	["fit(", named("fit\\(")],
	["fdescribe(", named("fdescribe\\(")],
	["pytest.mark.skip", named("pytest\\.mark\\.skip")],
	["skip:", key("skip")],
	["only:", key("only")],
	["todo:", key("todo")],
];

// R1.2, in every file but Markdown. Names and patterns are written so that
// this file does not itself hold the text they look for.
const SILENCE_RULES = [
	[`eslint-${"disable"}`, /eslint-[d]isable/],
	[`oxlint-${"disable"}`, /oxlint-[d]isable/],
	[`biome-${"ignore"}`, /biome-[i]gnore/],
	[`@ts-${"ignore"}`, /@ts-[i]gnore/],
	[`@ts-${"expect"}-error`, /@ts-[e]xpect-error/],
	[`@ts-${"nocheck"}`, /@ts-[n]ocheck/],
	[`# no${"qa"}`, /# ?no[q]a/],
	[`# type: ${"ignore"}`, /# type: [i]gnore/],
	[`--no-${"verify"}`, /--no-[v]erify/],
];

const MAX_LISTED = 50;
const MAX_OUTPUT = 512 * 1024 * 1024;

// A test file (design section 2): in the territory of a `test` agent, under
// `tests.protected`, or with a usual test name. Case is folded.
function isTestFile(path, config) {
	const folded = foldCase(path);
	const segments = folded.split("/");
	const name = segments.at(-1);
	if (/\.(?:test|spec|cy)\./.test(name) || name.includes("_test.")) return true;
	if ((name.startsWith("test_") && name.endsWith(".py")) || segments.slice(0, -1).includes("__tests__")) return true;
	if (pathIsProtected(path, config.tests?.protected ?? [])) return true;
	return Object.values(config.agents).some(
		(agent) => agent.category === "test" && pathFitsTerritory(folded, agent.allowedPaths.map(foldCase)),
	);
}

function rulesFor(path, config) {
	return [
		...(isTestFile(path, config) ? TEST_RULES : []),
		...(foldCase(path).endsWith(".md") ? [] : SILENCE_RULES),
	];
}

// The blobs of a tree by path. A submodule is a commit and is left out. Two
// names that are not UTF-8 may read alike, so a path holds a list.
function blobsByPath(root, tree) {
	const output = hardenedGit(root, ["ls-tree", "-r", "-z", "--full-tree", tree], { maxBuffer: MAX_OUTPUT });
	const blobs = new Map();
	for (const entry of output.split("\0")) {
		const tab = entry.indexOf("\t");
		if (tab === -1) continue;
		const [, type, oid] = entry.slice(0, tab).split(" ");
		if (type !== "blob") continue;
		const path = entry.slice(tab + 1);
		blobs.set(path, [...(blobs.get(path) ?? []), oid]);
	}
	return blobs;
}

// The lines of a blob, one byte for each character, so that no byte of it is
// lost or changes what it equals. Never skipped as binary.
function blobLines(root, oid) {
	const bytes = hardenedGit(root, ["cat-file", "blob", oid], { encoding: "buffer", maxBuffer: MAX_OUTPUT });
	return bytes
		.toString("latin1")
		.split("\n")
		.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

// The matches of `rules` in the new blob that the old one does not account for:
// for each rule and line text, as many as the new blob has more copies.
function addedMatches(root, rules, newOid, oldOid, oldRules) {
	const matches = new Map();
	blobLines(root, newOid).forEach((line, index) => {
		for (const [rule, pattern] of rules) {
			if (!pattern.test(line)) continue;
			const key = `${rule}\n${line}`;
			if (!matches.has(key)) matches.set(key, { rule, line, numbers: [] });
			matches.get(key).numbers.push(index + 1);
		}
	});
	if (matches.size === 0) return [];
	const copies = new Map([...matches.values()].map(({ line }) => [line, 0]));
	if (oldOid !== null) {
		for (const line of blobLines(root, oldOid)) {
			if (copies.has(line)) copies.set(line, copies.get(line) + 1);
		}
	}
	const applied = new Set(oldRules.map(([rule]) => rule));
	return [...matches.values()].flatMap(({ rule, line, numbers }) => {
		const before = applied.has(rule) ? copies.get(line) : 0;
		return numbers.slice(before).map((number) => ({ line: number, rule }));
	});
}

// The paths the approved plan exempts (R1.4): exact paths inside the declaring
// task's `allowed_paths`.
export function exemptShortcuts(nodes) {
	return new Set(
		nodes.flatMap((node) =>
			(node.allows_shortcuts ?? []).filter((path) => pathFitsTerritory(path, node.allowed_paths)),
		),
	);
}

// `{ path, line, rule }` for each line `entries` (of `treeDelta` between the two
// trees) added. `config` is a normalised config; `path` comes back escaped.
export function addedShortcuts(root, { entries, fromTree, toTree, exempt, config }) {
	if (config.guardRails.shortcuts === "off") return [];
	const before = blobsByPath(root, fromTree);
	const after = blobsByPath(root, toTree);
	const found = [];
	for (const { status, path, from } of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
		if (status === "D" || exempt.has(path)) continue;
		const rules = rulesFor(path, config);
		if (rules.length === 0) continue;
		// An added file or a copy has no old side: every one of its lines is new.
		const oldPath = status === "A" || status === "C" ? null : (from ?? path);
		const oldBlobs = oldPath === null ? [] : (before.get(oldPath) ?? []);
		const oldOid = oldBlobs.length === 1 ? oldBlobs[0] : null;
		const oldRules = oldOid === null ? [] : rulesFor(oldPath, config);
		for (const newOid of after.get(path) ?? []) {
			const matches = addedMatches(root, rules, newOid, oldOid, oldRules).sort((a, b) => a.line - b.line);
			for (const match of matches) found.push({ path: escapeControl(path), ...match });
		}
	}
	return found;
}

// The findings of `accept`: at most 50, then a count.
export function shortcutFindings(found) {
	const findings = found
		.slice(0, MAX_LISTED)
		.map(({ path, line, rule }) => `shortcut added: ${path}:${line} ${rule}`);
	if (found.length > MAX_LISTED) {
		findings.push(`shortcut added: ${found.length - MAX_LISTED} more not listed, ${found.length} in all`);
	}
	return findings;
}
