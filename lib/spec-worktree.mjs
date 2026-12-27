// A new spec goes in a new worktree (spec 0028): the spec numbers already
// used by any worktree or branch, and the worktree for the next one. Every
// git call is hardened and takes an argument array, never a shell string.

import { existsSync, lstatSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { listSpecDirs } from "./execution-graph.mjs";
import { hardenedGit } from "./run-evidence.mjs";
import { TREE_ID, worktreeRoots } from "./run-state.mjs";

const SPEC_NAME = /^\d{4}-[a-z0-9]+(-[a-z0-9]+)*$/;
const SPEC_BRANCH = /\/spec-(\d{4})-[^/]*$/;

// How `git worktree add -b` words a failure to create the branch itself: the
// branch there, if any, is another call's, maybe one still running, whose
// worktree the listing does not show yet. Every later failure (the target
// path included) comes after this call created the branch.
const BRANCH_NOT_CREATED = /a branch named .* already exists|cannot lock ref/;

// The full id of the commit `ref` names, or null. Judged by git's exit code.
function commitOf(root, ref) {
	let id;
	try {
		id = hardenedGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
	} catch {
		return null;
	}
	return TREE_ID.test(id) ? id : null;
}

// Number → where it is used: a spec directory of any worktree, or a local or
// remote-tracking `spec-NNNN-…` branch (R3.2).
export function usedSpecNumbers(root, config) {
	const used = new Map();
	const add = (number, source) => used.set(number, [...(used.get(number) ?? []), source]);
	for (const worktree of worktreeRoots(root)) {
		const specsDir = join(worktree, config.specs.dir);
		if (!existsSync(specsDir)) continue;
		for (const name of listSpecDirs(specsDir)) add(name.slice(0, 4), join(specsDir, name));
	}
	const refs = hardenedGit(root, ["for-each-ref", "--format=%(refname)", "refs/heads/spec-*", "refs/remotes/*/spec-*"]);
	for (const ref of refs.split("\n")) {
		const match = SPEC_BRANCH.exec(ref);
		if (match) add(match[1], `branch ${ref.replace(/^refs\/(heads|remotes)\//, "")}`);
	}
	return used;
}

// One above the highest used number: a gap is never filled (R3.3).
export function nextSpecNumber(root, config) {
	const highest = Math.max(0, ...[...usedSpecNumbers(root, config).keys()].map(Number));
	return String(highest + 1).padStart(4, "0");
}

// The checkout a new worktree is named after and placed beside: the main
// worktree, the first entry of the listing. A bare repository or a separate
// git directory (a submodule's) is listed there too and is no checkout: then
// the current top level is used.
function anchorCheckout(root) {
	const [first] = hardenedGit(root, ["worktree", "list", "--porcelain"]).split("\n\n");
	const lines = first.split("\n");
	const main = lines[0].slice("worktree ".length);
	if (!lines.includes("bare") && existsSync(join(main, ".git"))) return main;
	try {
		return hardenedGit(root, ["rev-parse", "--show-toplevel"]).trim();
	} catch {
		throw new Error(`no checkout to create the worktree beside: ${main} is not one, and neither is ${root}`);
	}
}

function insideGitDir(dir) {
	try {
		return hardenedGit(dir, ["rev-parse", "--is-inside-git-dir"]).trim() === "true";
	} catch {
		return false;
	}
}

// True for any entry, a dangling symbolic link included.
function hasEntry(path) {
	try {
		lstatSync(path);
		return true;
	} catch (error) {
		if (error.code === "ENOENT") return false;
		throw error;
	}
}

function resolveBase(root, base) {
	if (base !== undefined) {
		if (base.startsWith("-")) throw new Error(`--base must be a ref, not an option (found "${base}")`);
		const commit = commitOf(root, base);
		if (!commit) throw new Error(`--base "${base}" does not resolve to a commit`);
		return { base, commit };
	}
	// Full ref names: a tag or a branch called `origin/main` never stands in.
	for (const [name, ref] of [["origin/main", "refs/remotes/origin/main"], ["main", "refs/heads/main"]]) {
		const commit = commitOf(root, ref);
		if (commit) return { base: name, commit };
	}
	throw new Error("neither origin/main nor main resolves to a commit; give one with --base <ref>");
}

// Removes the branch a failed `worktree add` left behind, only while it is
// still at the base commit and no worktree is on it: `update-ref -d` would
// delete a checked-out branch too.
function deleteLeftoverBranch(root, branch, commit) {
	const ref = `refs/heads/${branch}`;
	try {
		if (hardenedGit(root, ["worktree", "list", "--porcelain"]).split("\n").includes(`branch ${ref}`)) return;
		hardenedGit(root, ["update-ref", "--no-deref", "-d", ref, commit]);
	} catch {
		// No branch to delete, or one that moved: git's own failure is reported.
	}
}

// The worktree and branch for a new spec. Writes nothing in the new worktree
// and, with `--no-track`, nothing in the shared `.git/config` (spec 0028 R2).
export function createSpecWorktree(root, name, { config, base: given }) {
	if (!SPEC_NAME.test(name)) {
		throw new Error(`"${name}" is not a spec name: NNNN-slug, the slug in lower case, digits and single hyphens`);
	}
	const number = name.slice(0, 4);
	const sources = usedSpecNumbers(root, config).get(number);
	if (sources) throw new Error(`spec number ${number} is already used by ${sources.join(", ")}; see "aria spec next"`);
	const anchor = anchorCheckout(root);
	const parent = dirname(anchor);
	if (insideGitDir(parent)) throw new Error(`${parent} is inside a git directory; no worktree is created there`);
	const path = join(parent, `${basename(anchor)}-${number}`);
	if (hasEntry(path)) throw new Error(`${path} already exists`);
	const { base, commit } = resolveBase(root, given);
	const branch = `spec-${name}`;
	// Only a branch this call creates is ever deleted below.
	if (commitOf(root, `refs/heads/${branch}`)) throw new Error(`branch ${branch} already exists`);
	try {
		// Git's messages untranslated, as BRANCH_NOT_CREATED reads them.
		hardenedGit(root, ["worktree", "add", "--no-track", path, "-b", branch, commit], { env: { LC_ALL: "C" } });
	} catch (error) {
		const message = String(error.stderr ?? "").trim() || error.message;
		if (!BRANCH_NOT_CREATED.test(message)) deleteLeftoverBranch(root, branch, commit);
		throw new Error(`git worktree add failed: ${message}`);
	}
	return { path, branch, base, spec_dir: join(path, config.specs.dir, name) };
}
