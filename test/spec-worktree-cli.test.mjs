// Spec 0028 R2 and R3: `aria spec worktree` and `aria spec next`, through the
// CLI, on a temporary repository with a bare `origin`. `specs.dir` is
// `docs/specs`; the fixture's own `specs/0001-fixture` is therefore unused.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { aria } from "./helpers/run-cli.mjs";
import { CONFIG, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

// The user's global git config never reaches the command or the fixtures.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const CONFIGURED = { ...CONFIG, specs: { dir: "docs/specs" } };

function container(t) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "aria-spec-wt-")));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

// `<dir>/repo` with `<dir>/origin.git`. `origin/main` is one commit behind
// the local `main`, and the checkout sits on a third commit on `feature`, so
// each possible base is a different commit.
function fixture(t) {
	const dir = container(t);
	const repo = join(dir, "repo");
	renameSync(createWorkspace({ config: CONFIGURED }), repo);
	git(dir, ["clone", "-q", "--bare", repo, join(dir, "origin.git")]);
	git(repo, ["remote", "add", "origin", join(dir, "origin.git")]);
	git(repo, ["fetch", "-q", "origin"]);
	const remoteMain = head(repo);
	git(repo, ["commit", "-q", "--allow-empty", "-m", "local main"]);
	const localMain = head(repo);
	git(repo, ["switch", "-q", "-c", "feature"]);
	git(repo, ["commit", "-q", "--allow-empty", "-m", "feature"]);
	return { dir, repo, remoteMain, localMain, feature: head(repo) };
}

function head(cwd, ref = "HEAD") {
	return git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]);
}

const branches = (repo) => git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads"]);

const snapshot = ({ dir, repo }) => ({
	worktrees: git(repo, ["worktree", "list", "--porcelain"]),
	branches: branches(repo),
	entries: readdirSync(dir).sort(),
});

const specWorktree = (cwd, args) => aria(["spec", "worktree", ...args], { cwd });
const shown = (result) => `exit ${result.code}\nstdout: ${result.stdout}\nstderr: ${result.stderr.split("\n\nUsage:")[0]}`;

function created(cwd, args) {
	const result = specWorktree(cwd, args);
	assert.equal(result.code, 0, `expected exit 0 for spec worktree ${args.join(" ")}, got ${shown(result)}`);
	return result;
}

// Exit 1 (a refusal, not a usage error), and nothing added anywhere.
function refused(setup, args, { cwd = setup.repo, messages = [] } = {}) {
	const before = snapshot(setup);
	const result = specWorktree(cwd, args);
	const label = `spec worktree ${JSON.stringify(args)}`;
	assert.equal(result.code, 1, `expected exit 1 for ${label}, got ${shown(result)}`);
	for (const message of messages) {
		assert.match(result.stdout + result.stderr, message, `expected ${label} to say ${message}, got ${shown(result)}`);
	}
	assert.deepEqual(snapshot(setup), before, `${label} must create nothing`);
	return result;
}

function assertWorktree(path, branch, commit) {
	assert.ok(existsSync(path), `expected a worktree at ${path}, found none`);
	assert.equal(git(path, ["symbolic-ref", "--short", "HEAD"]), branch, `branch of ${path}`);
	assert.equal(head(path), commit, `base commit of ${path}`);
}

test("R2.1: creates `<parent>/<repo>-NNNN` on `spec-NNNN-slug` from origin/main and prints the path", (t) => {
	const { dir, repo, remoteMain } = fixture(t);
	const result = created(repo, ["0029-next-thing"]);
	const path = join(dir, "repo-0029");
	assert.ok(result.stdout.includes(path), `expected the output to print ${path}, got ${result.stdout}`);
	assertWorktree(path, "spec-0029-next-thing", remoteMain);
});

for (const place of ["repo-0028", "elsewhere/checkout"]) {
	test(`R2.1: run from the linked worktree ${place}, the name and parent still come from the main one`, (t) => {
		const { dir, repo, remoteMain } = fixture(t);
		const linked = join(dir, place);
		git(repo, ["worktree", "add", "-q", linked, "-b", "spec-0028-linked"]);
		created(linked, ["0029-x"]);
		assertWorktree(join(dir, "repo-0029"), "spec-0029-x", remoteMain);
	});
}

// N4: the first entry of `git worktree list` is not a checkout's top level.
// Either use the current top level, or refuse and create nothing.
function assertCurrentTopOrRefused({ cwd, gitDir, expectedPath, repo }) {
	const inside = () => readdirSync(gitDir, { recursive: true }).filter((entry) => entry.split(sep).at(-1).includes("0002"));
	const before = { branches: branches(repo), worktrees: git(repo, ["worktree", "list", "--porcelain"]), siblings: readdirSync(dirname(cwd)).sort() };
	const result = specWorktree(cwd, ["0002-y", "--base", "HEAD"]);
	assert.ok([0, 1].includes(result.code), `expected exit 0 or 1, got ${shown(result)}`);
	const insideGit = inside().filter((entry) => !/^(objects|refs|logs|worktrees|modules[\\/][^\\/]+[\\/](objects|refs|logs|worktrees))[\\/]/.test(entry));
	assert.deepEqual(insideGit, [], `nothing named after the spec may be created inside ${gitDir}`);
	const after = { branches: branches(repo), worktrees: git(repo, ["worktree", "list", "--porcelain"]), siblings: readdirSync(dirname(cwd)).sort() };
	if (result.code === 0) assert.ok(existsSync(join(expectedPath, ".git")), `expected the worktree at ${expectedPath}, got ${shown(result)}`);
	else assert.deepEqual(after, before, `a refusal must create nothing: ${shown(result)}`);
}

test("R2.1: with a bare main repository, the current top level names the worktree, or nothing is created", (t) => {
	const { dir, repo } = fixture(t);
	const bare = join(dir, "bare.git");
	git(dir, ["clone", "-q", "--bare", repo, bare]);
	const cwd = join(dir, "wt");
	git(bare, ["worktree", "add", "-q", cwd, "-b", "work", "main"]);
	assertCurrentTopOrRefused({ cwd, gitDir: bare, expectedPath: join(dir, "wt-0002"), repo: cwd });
});

test("R2.1: inside a submodule, nothing is created in the superproject's .git", (t) => {
	const { dir, repo } = fixture(t);
	const outer = join(dir, "outer");
	mkdirSync(outer);
	git(outer, ["init", "-q", "-b", "main"]);
	git(outer, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", repo, "sub"]);
	const cwd = join(outer, "sub");
	assertCurrentTopOrRefused({ cwd, gitDir: join(outer, ".git"), expectedPath: join(outer, "sub-0002"), repo: cwd });
});

test("R2.2: --base uses the commit the ref resolves to", (t) => {
	const { dir, repo, localMain, feature } = fixture(t);
	created(repo, ["0029-a", "--base", "main"]);
	assertWorktree(join(dir, "repo-0029"), "spec-0029-a", localMain);
	git(repo, ["tag", "-a", "-m", "v", "v1", feature]);
	created(repo, ["0030-b", "--base", "v1"]);
	assertWorktree(join(dir, "repo-0030"), "spec-0030-b", feature);
});

test("R2.2: a --base that starts with `-` or does not resolve to a commit exits 1 and creates nothing", (t) => {
	const setup = fixture(t);
	for (const base of ["--track", "--force", "-f", "no-such-ref", "main^{tree}"]) {
		refused(setup, ["0029-a", `--base=${base}`]);
	}
});

test("R2.3: without --base and without origin/main, the base is `main`", (t) => {
	const { dir, repo, localMain } = fixture(t);
	git(repo, ["remote", "remove", "origin"]);
	created(repo, ["0029-a"]);
	assertWorktree(join(dir, "repo-0029"), "spec-0029-a", localMain);
});

test("R2.3: with neither origin/main nor main, exits 1 naming both and creates nothing", (t) => {
	const setup = fixture(t);
	git(setup.repo, ["remote", "remove", "origin"]);
	git(setup.repo, ["branch", "-m", "main", "trunk"]);
	refused(setup, ["0029-a"], { messages: [/origin\/main/, /(^|[^/\w-])main(?![\w-])/m] });
});

test("R2.4: a name that does not match NNNN-slug exits 1 and creates nothing", (t) => {
	const setup = fixture(t);
	for (const name of [
		"0028-Bad_Name", "0028-bad_name", "0028-Bad", "28-x", "00028-x", "0028", "0028-", "0028--x", "0028-x-",
		"0028-x/y", "0028-x y", "../0028-x", "x-0028", "0028-x\n",
	]) {
		refused(setup, [name]);
	}
});

const USED = {
	"a spec directory of this worktree": {
		arrange: ({ repo }) => writeFile(repo, "docs/specs/0027-taken/requirements.md", "x\n"),
		where: () => /0027-taken|[\\/]repo(?![\w-])/,
	},
	"a spec directory of another worktree only": {
		arrange: ({ repo, dir }) => {
			git(repo, ["worktree", "add", "-q", join(dir, "side"), "-b", "side"]);
			writeFile(join(dir, "side"), "docs/specs/0027-taken/requirements.md", "x\n");
		},
		where: () => /0027-taken|[\\/]side(?![\w-])/,
	},
	"a local branch": {
		arrange: ({ repo }) => git(repo, ["branch", "spec-0027-taken"]),
		where: () => /spec-0027-taken/,
	},
	"a remote-tracking branch only": {
		arrange: ({ repo }) => git(repo, ["update-ref", "refs/remotes/origin/spec-0027-taken", "HEAD"]),
		where: () => /spec-0027-taken/,
	},
};

for (const [name, { arrange, where }] of Object.entries(USED)) {
	test(`R2.5: a number used by ${name} exits 1, naming where, and creates nothing`, (t) => {
		const setup = fixture(t);
		arrange(setup);
		refused(setup, ["0027-other"], { messages: [where()] });
	});
}

test("R2.6: an existing target directory, even an empty one, exits 1 and stays as it was", (t) => {
	const setup = fixture(t);
	const target = join(setup.dir, "repo-0029");
	mkdirSync(target);
	refused(setup, ["0029-a"]);
	assert.deepEqual(readdirSync(target), [], "the existing directory must stay empty");
	writeFile(setup.dir, "repo-0030", "a file\n");
	refused(setup, ["0030-a"]);
});

for (const [label, args, base] of [
	["origin/main", [], "origin/main"],
	["--base", ["--base", "feature"], "feature"],
]) {
	test(`R2.7: --json prints path, branch, base and spec_dir (${label})`, (t) => {
		const { dir, repo } = fixture(t);
		const result = created(repo, ["0029-a", ...args, "--json"]);
		const path = join(dir, "repo-0029");
		assert.deepEqual(result.json(), { path, branch: "spec-0029-a", base, spec_dir: join(path, "docs/specs/0029-a") });
	});
}

test("R2.7: --json names `main` as the base when origin/main does not resolve", (t) => {
	const { repo } = fixture(t);
	git(repo, ["remote", "remove", "origin"]);
	const result = created(repo, ["0029-a", "--json"]);
	assert.equal(result.json().base, "main", `base in ${result.stdout}`);
});

test("R2.8: no spec directory and no file is added to the new worktree", (t) => {
	const { dir, repo } = fixture(t);
	created(repo, ["0029-a"]);
	const path = join(dir, "repo-0029");
	assert.equal(existsSync(join(path, "docs/specs/0029-a")), false, "the spec directory must not exist");
	const status = git(path, ["status", "--porcelain", "--untracked-files=all", "--ignored"]);
	assert.equal(status, "", `expected a clean new worktree, got:\n${status}`);
});

for (const [label, args] of [
	["from origin/main", []],
	["with --base origin/topic", ["--base", "origin/topic"]],
]) {
	test(`R2.9: the shared .git/config is byte-identical after a creation ${label}`, (t) => {
		const { repo } = fixture(t);
		git(repo, ["update-ref", "refs/remotes/origin/topic", "HEAD"]);
		git(repo, ["config", "branch.autoSetupMerge", "always"]);
		const before = readFileSync(join(repo, ".git/config"), "utf8");
		created(repo, ["0029-a", ...args]);
		assert.equal(readFileSync(join(repo, ".git/config"), "utf8"), before, ".git/config changed");
	});
}

// N3: a registered worktree whose directory was deleted, at the target path,
// on a branch that uses no spec number.
test("R2.10: a `worktree add` refused by a stale registration exits 1 with git's message and leaves no branch", (t) => {
	const { dir, repo, remoteMain } = fixture(t);
	const target = join(dir, "repo-0029");
	git(repo, ["worktree", "add", "-q", target, "-b", "tmp"]);
	rmSync(target, { recursive: true, force: true });
	const result = specWorktree(repo, ["0029-next"]);
	assert.equal(result.code, 1, `expected exit 1, got ${shown(result)}`);
	assert.match(result.stdout + result.stderr, /already registered/, `expected git's message, got ${shown(result)}`);
	assert.ok(!branches(repo).includes("spec-0029-next"), `the branch must not remain, got:\n${branches(repo)}`);
	git(repo, ["worktree", "prune"]);
	created(repo, ["0029-next"]);
	assertWorktree(target, "spec-0029-next", remoteMain);
});

// A required smudge filter that fails makes git create the branch, then fail
// during the checkout: only the command's own cleanup removes the branch.
test("R2.10: a checkout that fails after git created the branch deletes it, and the name can be used again", (t) => {
	const { dir, repo } = fixture(t);
	git(repo, ["config", "filter.broken.smudge", "false"]);
	git(repo, ["config", "filter.broken.required", "true"]);
	writeFile(repo, ".git/info/attributes", "*.txt filter=broken\n");
	assert.throws(() => git(repo, ["worktree", "add", "--no-track", join(dir, "control"), "-b", "control", "origin/main"]));
	assert.ok(branches(repo).includes("refs/heads/control"), "fixture: git must leave the branch behind");
	const result = specWorktree(repo, ["0029-next"]);
	assert.equal(result.code, 1, `expected exit 1, got ${shown(result)}`);
	assert.match(result.stdout + result.stderr, /smudge filter/, `expected git's message, got ${shown(result)}`);
	assert.ok(!branches(repo).includes("spec-0029-next"), `the branch must not remain, got:\n${branches(repo)}`);
	git(repo, ["config", "--unset", "filter.broken.required"]);
	rmSync(join(repo, ".git/info/attributes"));
	created(repo, ["0029-next"]);
});

// N2: another worktree already has `spec-0029-next` as its (unborn) HEAD, so
// git creates the branch and then refuses the worktree. That branch is now
// checked out somewhere, and the cleanup must not delete it.
test("R2.10: the cleanup never deletes a branch that is checked out in some worktree", (t) => {
	const arrange = () => {
		const setup = fixture(t);
		const other = join(setup.dir, "other");
		git(setup.repo, ["worktree", "add", "-q", other, "-b", "tmp"]);
		git(other, ["symbolic-ref", "HEAD", "refs/heads/spec-0029-next"]);
		return setup;
	};
	const control = arrange();
	assert.throws(() => git(control.repo, ["worktree", "add", "--no-track", join(control.dir, "repo-0029"), "-b", "spec-0029-next", "origin/main"]));
	assert.ok(branches(control.repo).includes("refs/heads/spec-0029-next"), "fixture: git must leave the checked-out branch behind");

	const { repo } = arrange();
	const result = specWorktree(repo, ["0029-next"]);
	assert.equal(result.code, 1, `expected exit 1, got ${shown(result)}`);
	// Refusing before git runs is fine too: then no branch was ever created.
	if (/already (used by worktree|checked out)/.test(result.stdout + result.stderr)) {
		assert.ok(branches(repo).includes("refs/heads/spec-0029-next"), "a branch checked out in a worktree was deleted");
	}
});

test("R2.11: --root pointing at another checkout exits 1 and creates nothing", (t) => {
	const setup = fixture(t);
	const other = fixture(t);
	const linked = join(setup.dir, "side");
	git(setup.repo, ["worktree", "add", "-q", linked, "-b", "side"]);
	for (const root of [other.repo, linked]) {
		const before = snapshot(other);
		refused(setup, ["0029-a", "--root", root]);
		assert.deepEqual(snapshot(other), before, "nothing may be created in the other repository");
	}
	created(setup.repo, ["0029-a", "--root", setup.repo]);
});

// --- R3: `aria spec next` ---------------------------------------------------

const specDirs = (root, numbers) => {
	for (const number of numbers) writeFile(root, `docs/specs/${number}/requirements.md`, "x\n");
};
const through = (last) => Array.from({ length: last }, (_, index) => `${String(index + 1).padStart(4, "0")}-s`);
const linkedWorktree = ({ dir, repo }) => {
	const path = join(dir, "side");
	git(repo, ["worktree", "add", "-q", path, "-b", "side"]);
	return path;
};

function assertNext(cwd, expected) {
	const result = aria(["spec", "next"], { cwd });
	assert.equal(result.code, 0, `expected exit 0 from spec next, got ${shown(result)}`);
	assert.equal(result.stdout.trim(), expected, "aria spec next");
}

test("R3.1: with no number used, `aria spec next` prints 0001", (t) => {
	assertNext(fixture(t).repo, "0001");
});

test("R3.1: 0001 to 0026 here and 0027 only in another worktree give 0028, from either worktree", (t) => {
	const setup = fixture(t);
	specDirs(setup.repo, through(26));
	const side = linkedWorktree(setup);
	specDirs(side, ["0027-s"]);
	assertNext(setup.repo, "0028");
	assertNext(side, "0028");
});

test("R3.2: a remote-tracking spec branch alone counts: origin/spec-0029-z gives 0030", (t) => {
	const { repo } = fixture(t);
	specDirs(repo, through(26));
	git(repo, ["update-ref", "refs/remotes/origin/spec-0029-z", "HEAD"]);
	assertNext(repo, "0030");
});

test("R3.2: a local spec branch and another remote's spec branch count", (t) => {
	const { repo } = fixture(t);
	git(repo, ["branch", "spec-0041-local"]);
	assertNext(repo, "0042");
	git(repo, ["update-ref", "refs/remotes/upstream/spec-0057-z", "HEAD"]);
	assertNext(repo, "0058");
});

test("R3.2: a date directory, a file and a branch that is not spec-NNNN- use no number", (t) => {
	const { repo } = fixture(t);
	specDirs(repo, ["20260101-notes"]);
	writeFile(repo, "docs/specs/0099-a-file.md", "x\n");
	git(repo, ["branch", "feature-0088-x"]);
	git(repo, ["branch", "spec-notes"]);
	assertNext(repo, "0001");
	specDirs(repo, ["0003-real"]);
	assertNext(repo, "0004");
});

test("R3.3: a gap is not reused: 0024 never used and 0025 used give 0026", (t) => {
	const { repo } = fixture(t);
	specDirs(repo, ["0025-s"]);
	assertNext(repo, "0026");
});

test("R3.3: with 0025 and 0027 used and 0026 never used, prints 0028", (t) => {
	const { repo } = fixture(t);
	specDirs(repo, ["0027-s", "0025-s"]);
	assertNext(repo, "0028");
});
