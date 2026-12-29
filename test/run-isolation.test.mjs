// Spec 0030: runs in sibling worktrees do not refuse each other's tasks (R1),
// and `accept` decides only for the attempt it checked (R2.1, R2.2). Each test
// names the R#.# it proves.
//
// One fixture per side is built once: a repository with an `origin`, two
// worktrees, an approved run and a started task T3 (which writes nothing). The
// shared git files and the run state are restored byte for byte before each
// case, so no case depends on another. A change made "during the verification"
// is made by the verification command itself, which imports the module named by
// ARIA_ISO_DURING: no sleep and no race.

import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import {
	appendApproval,
	appendRejection,
	appendReleaseApproval,
	claimEvent,
	claimRelease,
	newEventId,
	registryPath,
	resolveCommonDir,
} from "../lib/approval-registry.mjs";
import { HOOK_DIGEST, PLUGIN, aria, approvedRun, create, handoff, presentAndClick, run } from "./helpers/run-cli.mjs";
import { SPEC, TASKS, createWorkspace, git, writeFile } from "./helpers/workspace.mjs";

const {
	appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
	renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync, mkdirSync,
} = fs;

const lib = (path) => new URL(`../${path}`, import.meta.url).href;
const PREFIX = "0123456789ab";
const REGISTRY = "git-common-dir/aria/approval-events.jsonl";
const CONSUMED = "git-common-dir/aria/consumed";
const CONFIG_LABEL = "git-(common-)?dir/config";
const show = (value) => JSON.stringify(value);

const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), "aria-iso-")));
const roots = [SCRATCH];
after(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// --- Fixtures ------------------------------------------------------------------

function repository(options) {
	const root = createWorkspace(options);
	roots.push(root);
	const check = readFileSync(join(root, "tools/check.mjs"), "utf8");
	writeFile(root, "tools/check.mjs", `if (process.env.ARIA_ISO_DURING) await import(process.env.ARIA_ISO_DURING);\n${check}`);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "verification hook"]);
	return root;
}

function temporary(name) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), `aria-iso-${name}-`)));
	roots.push(dir);
	return dir;
}

function addOrigin(root) {
	const origin = temporary("origin");
	git(origin, ["init", "-q", "--bare", "-b", "main"]);
	git(root, ["remote", "add", "origin", origin]);
	git(root, ["remote", "add", "upstream", origin]);
	git(root, ["push", "-q", "origin", "main"]);
	git(root, ["remote", "set-head", "origin", "main"]);
}

const readBytes = (path) => (existsSync(path) ? readFileSync(path) : null);

const fixtures = new Map();

// `side` is the checkout that holds the run: the main one or the linked one.
// The other one is the sibling, on a branch of its own named `side`.
async function fixture(side, { origin = true, ownConfig = false } = {}) {
	const key = `${side} ${origin} ${ownConfig}`;
	if (fixtures.has(key)) {
		const found = fixtures.get(key);
		found.restore();
		return found;
	}
	const main = repository();
	if (origin) addOrigin(main);
	git(main, ["config", "alias.pre", "status"]);
	const linked = join(temporary("wt"), "linked");
	git(main, ["worktree", "add", "-q", "-b", side === "main" ? "side" : "wt", linked]);
	if (side === "linked") git(main, ["switch", "-q", "-c", "side"]);
	const root = side === "main" ? main : linked;
	const sibling = side === "main" ? linked : main;
	const common = resolveCommonDir(root);
	const gitDir = git(root, ["rev-parse", "--path-format=absolute", "--git-dir"]);
	if (ownConfig) writeFileSync(join(gitDir, "config"), "[alias]\n\tmine = status\n");

	// The run is created on `spec/run` and the task started on `spec/now`, so
	// the two own branches of R1.11 are told apart.
	git(root, ["switch", "-q", "-c", "spec/run"]);
	const runId = await approvedRun(root);
	const otherRun = create(root);
	const siblingRun = create(sibling);
	assert.equal(run(sibling, ["plan", siblingRun]).code, 0);
	// Events already in the registry when the task starts.
	const events = {
		rejection: appendRejection(common, { source: "UserPromptSubmit", reason: "subagent" }),
		ofOtherRun: appendApproval(common, { approves: PREFIX, runId: otherRun, hookDigest: HOOK_DIGEST }),
		ofSibling: appendApproval(common, { approves: PREFIX, runId: siblingRun, hookDigest: HOOK_DIGEST }),
		release: appendReleaseApproval(common, { version: "1.2.3", commit: "a".repeat(40), hookDigest: HOOK_DIGEST }),
	};
	git(root, ["switch", "-q", "-c", "spec/now"]);
	const started = run(root, ["start", runId, "T3"]);
	assert.equal(started.code, 0, started.stdout + started.stderr);

	const backup = temporary("backup");
	const directories = [join(root, ".aria"), join(sibling, ".aria"), join(common, "aria")];
	directories.forEach((dir, index) => cpSync(dir, join(backup, String(index)), { recursive: true }));
	const configs = [join(common, "config"), ...(gitDir === common ? [] : [join(gitDir, "config")])];
	const bytes = configs.map(readBytes);
	const restore = () => {
		directories.forEach((dir, index) => {
			rmSync(dir, { recursive: true, force: true });
			cpSync(join(backup, String(index)), dir, { recursive: true });
		});
		configs.forEach((path, index) => {
			rmSync(path, { recursive: true, force: true });
			rmSync(`${path}.real`, { force: true });
			if (bytes[index] !== null) writeFileSync(path, bytes[index]);
		});
		git(root, ["symbolic-ref", "HEAD", "refs/heads/spec/now"]);
		if (origin) git(root, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
	};
	const built = { side, root, sibling, common, gitDir, runId, otherRun, siblingRun, events, restore };
	fixtures.set(key, built);
	return built;
}

const HANDOFF_T3 = {
	task: "T3",
	agent: "backend",
	status: "completed",
	changed_files: [],
	requirements: { "R1.3": "ok" },
	evidence: { "R1.3": "node tools/check.mjs" },
	understood: { "R1.3": "The third thing is done without writing a file." },
};

const accept = (fx, body = HANDOFF_T3) => run(fx.root, ["accept", fx.runId, "T3", handoff(fx.root, "t3.json", body)]);

function assertAccepted(result, label) {
	assert.equal(result.code, 0, `${label}: expected accept to accept the task, observed ${result.stdout}${result.stderr}`);
	assert.deepEqual(result.json().findings, [], `${label}: expected no finding, observed ${show(result.json().findings)}`);
}

// `label` is a regular expression source for the reported file.
function assertReported(result, label, context) {
	assert.equal(result.code, 1, `${context}: expected accept to refuse the task, observed ${result.stdout}${result.stderr}`);
	const pattern = new RegExp(`(sensitive set changed during the task: |sensitive:)${label}(?![\\w.-])`);
	const findings = result.json().findings ?? [];
	assert.ok(
		findings.some((finding) => pattern.test(finding)),
		`${context}: expected a finding that reports ${label}, observed ${show(findings)} ${result.json().error ?? ""}`,
	);
}

// --- R1.1: branch keys of a branch that is not an own branch --------------------

const configure = (fx, ...pairs) => {
	for (const [name, value] of pairs) git(fx.sibling, ["config", name, value]);
};

const IGNORED_CONFIG = {
	"a new branch that tracks a remote branch": (fx) => git(fx.sibling, ["branch", "-f", "--track", "topic", "origin/main"]),
	"a new branch that tracks a local branch (remote is `.`)": (fx) => git(fx.sibling, ["branch", "-f", "--track", "local-topic", "main"]),
	"a push with -u from the sibling": (fx) => git(fx.sibling, ["push", "-q", "-u", "origin", "side"]),
	"remote naming another remote of the start": (fx) => configure(fx, ["branch.side.remote", "upstream"]),
	"rebase": (fx) => configure(fx, ["branch.side.rebase", "true"]),
	"vscode-merge-base": (fx) => configure(fx, ["branch.side.vscode-merge-base", "origin/main"]),
	"github-pr-owner-number": (fx) => configure(fx, ["branch.side.github-pr-owner-number", "octo#repo#7"]),
	"a branch name with dots and a slash": (fx) =>
		configure(fx, ["branch.release/1.2.x.remote", "origin"], ["branch.release/1.2.x.merge", "refs/heads/release/1.2.x"]),
};

for (const side of ["main", "linked"]) {
	for (const [name, change] of Object.entries(IGNORED_CONFIG)) {
		test(`R1.1 (run in the ${side} checkout): ${name} does not refuse the task`, async () => {
			const fx = await fixture(side);
			const before = readFileSync(join(fx.common, "config"), "utf8");
			change(fx);
			assert.notEqual(readFileSync(join(fx.common, "config"), "utf8"), before, "the fixture did not change the config");
			assertAccepted(accept(fx), name);
		});
	}
}

// --- R1.2: values that are not ignorable ----------------------------------------

const BAD_VALUES = {
	"remote is a URL": (fx) => configure(fx, ["branch.side.remote", "https://token@example.test/x.git"]),
	"remote is a name no remote has": (fx) => configure(fx, ["branch.side.remote", "nowhere"]),
	"merge is a tag": (fx) => configure(fx, ["branch.side.merge", "refs/tags/v1"]),
	"merge is a short branch name": (fx) => configure(fx, ["branch.side.merge", "main"]),
	"a bad merge value added before a good one": (fx) => {
		configure(fx, ["branch.side.merge", "refs/tags/v1"]);
		git(fx.sibling, ["config", "--add", "branch.side.merge", "refs/heads/side"]);
	},
};

for (const side of ["main", "linked"]) {
	for (const [name, change] of Object.entries(BAD_VALUES)) {
		test(`R1.2 (run in the ${side} checkout): ${name} is reported`, async () => {
			const fx = await fixture(side);
			change(fx);
			assertReported(accept(fx), CONFIG_LABEL, name);
		});
	}
}

// --- R1.3: every other change to a config file ----------------------------------

const REAL_CONFIG = {
	"core.*": (fx) => configure(fx, ["core.sshCommand", "ssh -v"]),
	"include.*": (fx) => configure(fx, ["include.path", "/nonexistent/aria-include"]),
	"includeIf.*": (fx) => configure(fx, ["includeIf.gitdir:/nonexistent/.path", "/nonexistent/x"]),
	"alias.* added": (fx) => configure(fx, ["alias.p", "push"]),
	"alias.* changed": (fx) => configure(fx, ["alias.pre", "push"]),
	"alias.* removed": (fx) => git(fx.sibling, ["config", "--unset", "alias.pre"]),
	"filter.*": (fx) => configure(fx, ["filter.x.clean", "cat"]),
	"url.*": (fx) => configure(fx, ["url.https://example.test/.insteadOf", "ex:"]),
	"credential.*": (fx) => configure(fx, ["credential.helper", "store"]),
	"remote.* changed": (fx) => configure(fx, ["remote.origin.url", "https://example.test/other.git"]),
	"remote.* added": (fx) => git(fx.sibling, ["remote", "add", "evil", "https://example.test/evil.git"]),
	"an unlisted key of another branch": (fx) => configure(fx, ["branch.side.pushRemote", "origin"]),
	"mergeoptions of another branch": (fx) => configure(fx, ["branch.side.mergeoptions", "--no-ff"]),
	"a real change beside an ignorable one": (fx) =>
		configure(fx, ["branch.side.rebase", "true"], ["core.sshCommand", "ssh -v"]),
};

for (const side of ["main", "linked"]) {
	for (const [name, change] of Object.entries(REAL_CONFIG)) {
		test(`R1.3 (run in the ${side} checkout): ${name} is reported`, async () => {
			const fx = await fixture(side);
			change(fx);
			assertReported(accept(fx), CONFIG_LABEL, name);
		});
	}

	test(`R1.3 (run in the ${side} checkout): a config replaced by a symlink with the same content is reported`, async () => {
		const fx = await fixture(side);
		const path = join(fx.common, "config");
		renameSync(path, `${path}.real`);
		symlinkSync(`${path}.real`, path);
		assertReported(accept(fx), "git-common-dir/config", "symlink");
	});
}

test("R1.3: a config file that appears in the linked worktree's git dir is reported, even with only ignorable keys", async () => {
	const fx = await fixture("linked");
	writeFileSync(join(fx.gitDir, "config"), '[branch "side"]\n\trebase = true\n');
	assertReported(accept(fx), "git-dir/config", "appeared");
});

test("R1.3: a config file that cannot be parsed, or disappeared, is reported", async () => {
	for (const [name, change] of Object.entries({
		unparsable: (path) => writeFileSync(path, "[broken\n"),
		disappeared: (path) => rmSync(path),
	})) {
		const fx = await fixture("linked", { ownConfig: true });
		change(join(fx.gitDir, "config"));
		assertReported(accept(fx), "git-dir/config", name);
	}
});

// --- R1.11: the own branches ----------------------------------------------------

const OWN_BRANCHES = { "the branch in the run's manifest": "spec/run", "the branch checked out here": "spec/now", "the default branch": "main" };

for (const side of ["main", "linked"]) {
	for (const [kind, branch] of Object.entries(OWN_BRANCHES)) {
		test(`R1.3, R1.11 (run in the ${side} checkout): a listed key of ${kind} is reported`, async () => {
			for (const [key, value] of [["remote", "upstream"], ["merge", "refs/heads/elsewhere"], ["rebase", "true"]]) {
				const fx = await fixture(side);
				configure(fx, [`branch.${branch}.${key}`, value]);
				assertReported(accept(fx), CONFIG_LABEL, `branch.${branch}.${key}`);
			}
		});
	}
}

test("R1.11: with no origin to name a default branch, a key of `main` is not an own branch's key", async () => {
	const fx = await fixture("main", { origin: false });
	configure(fx, ["branch.main.rebase", "true"]);
	assertAccepted(accept(fx), "branch.main.rebase with no origin");
});

test("R1.11: a different branch checked out at accept reports the config file, although no key changed", async () => {
	for (const side of ["main", "linked"]) {
		const fx = await fixture(side);
		git(fx.root, ["switch", "-q", "-C", "spec/later"]);
		assertReported(accept(fx), CONFIG_LABEL, `${side}: the checked out branch changed`);
	}
});

test("R1.11: a default branch that origin names differently at accept reports the config file", async () => {
	const fx = await fixture("main");
	git(fx.root, ["update-ref", "refs/remotes/origin/trunk", "HEAD"]);
	git(fx.root, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
	assertReported(accept(fx), CONFIG_LABEL, "origin/HEAD moved");
});

// --- R1.4, R1.6, R1.10: what a sibling run adds to the registry ------------------

const taskState = (fx) => JSON.parse(readFileSync(join(fx.root, ".aria/runs", fx.runId, "tasks/T3.json"), "utf8"));

function assertListed(list, event, runId, where) {
	assert.ok(Array.isArray(list), `${where}: expected registry_ignored to be a list, observed ${show(list)}`);
	assert.ok(
		list.some((entry) => show(entry).includes(event) && show(entry).includes(runId)),
		`${where}: expected registry_ignored to name event ${event} of run ${runId}, observed ${show(list)}`,
	);
}

// The three places of R1.10: the result, the task's state and `aria status`.
function assertDisclosed(fx, result, event, runId) {
	assertListed(result.json().registry_ignored, event, runId, "the accept result");
	assertListed(taskState(fx).registry_ignored, event, runId, "the task state");
	const status = aria(["status", fx.runId, "--json"], { cwd: fx.root });
	assert.equal(status.code, 0, status.stdout + status.stderr);
	const task = status.json().tasks.find((entry) => entry.id === "T3");
	assertListed(task?.registry_ignored, event, runId, "aria status --json");
}

for (const side of ["main", "linked"]) {
	test(`R1.4, R1.6, R1.10 (run in the ${side} checkout): the sibling's recorded approval is ignored and listed`, async () => {
		const fx = await fixture(side);
		const event = await presentAndClick(fx.sibling, fx.siblingRun);
		const recorded = run(fx.sibling, ["record-approval", fx.siblingRun]);
		assert.equal(recorded.code, 0, recorded.stdout + recorded.stderr);
		const result = accept(fx);
		assertAccepted(result, "a sibling approval");
		assertDisclosed(fx, result, event.id, fx.siblingRun);
	});

	test(`R1.4 (run in the ${side} checkout): new rejections do not refuse the task`, async () => {
		const fx = await fixture(side);
		appendRejection(fx.common, { source: "UserPromptSubmit", reason: "non_interactive" });
		appendRejection(fx.common, { source: "AskUserQuestion", reason: "label_mismatch" });
		assertAccepted(accept(fx), "two rejections");
	});

	test(`R1.6, R1.10 (run in the ${side} checkout): the consumption of an older sibling event is ignored and listed`, async () => {
		const fx = await fixture(side);
		claimEvent(fx.common, fx.events.ofSibling.id, fx.siblingRun);
		const result = accept(fx);
		assertAccepted(result, "a consumed sibling event");
		assertDisclosed(fx, result, fx.events.ofSibling.id, fx.siblingRun);
	});
}

test("R1.10: a task that is refused still lists the approval it ignored", async () => {
	const fx = await fixture("main");
	const event = appendApproval(fx.common, { approves: PREFIX, runId: fx.siblingRun, hookDigest: HOOK_DIGEST });
	configure(fx, ["core.sshCommand", "ssh -v"]);
	const result = accept(fx);
	assertReported(result, CONFIG_LABEL, "a real change beside a sibling approval");
	assertListed(result.json().registry_ignored, event.id, fx.siblingRun, "the accept result");
	assertListed(taskState(fx).registry_ignored, event.id, fx.siblingRun, "the task state");
});

// --- R1.5: every other change to the registry ------------------------------------

const lines = (fx) => readFileSync(registryPath(fx.common), "utf8").split("\n").filter(Boolean);
const writeLines = (fx, list) => writeFileSync(registryPath(fx.common), list.map((line) => `${line}\n`).join(""));
const sibling = (fx) => appendApproval(fx.common, { approves: PREFIX, runId: fx.siblingRun, hookDigest: HOOK_DIGEST });
const raw = (fx, text) => appendFileSync(registryPath(fx.common), text);

const REGISTRY_CHANGES = {
	"an approval of this run": (fx) => appendApproval(fx.common, { approves: PREFIX, runId: fx.runId, hookDigest: HOOK_DIGEST }),
	"an approval of another run of this worktree": (fx) =>
		appendApproval(fx.common, { approves: PREFIX, runId: fx.otherRun, hookDigest: HOOK_DIGEST }),
	"a release approval": (fx) =>
		appendReleaseApproval(fx.common, { version: "1.2.4", commit: "b".repeat(40), hookDigest: HOOK_DIGEST }),
	"a release consumption": (fx) =>
		assert.equal(claimRelease(fx.common, { eventId: fx.events.release.event_id, version: "1.2.3" }), true),
	"an approval with an extra key": (fx) => {
		const line = JSON.parse(lines(fx).at(-2));
		raw(fx, `${JSON.stringify({ ...line, run_id: fx.siblingRun, extra: 1 })}\n`);
	},
	"text that is not JSON": (fx) => raw(fx, "not json\n"),
	"a blank line": (fx) => raw(fx, "\n"),
	"a cut line that stays cut": (fx) => {
		sibling(fx);
		const whole = readFileSync(registryPath(fx.common), "utf8");
		writeFileSync(registryPath(fx.common), whole.slice(0, -20));
	},
	"an old line edited, at the same length, before a sibling approval": (fx) => {
		const edited = lines(fx).map((line) => line.replace('"subagent"', '"Subagent"'));
		assert.notDeepEqual(edited, lines(fx), "the fixture did not edit a line");
		writeLines(fx, edited);
		sibling(fx);
	},
	"an old line removed before a sibling approval": (fx) => {
		writeLines(fx, lines(fx).slice(1));
		sibling(fx);
		sibling(fx);
	},
	"old lines reordered": (fx) => writeLines(fx, lines(fx).reverse()),
	"a registry replaced by a symlink with the same content": (fx) => {
		const path = registryPath(fx.common);
		renameSync(path, `${path}.real`);
		symlinkSync(`${path}.real`, path);
	},
	"a removed registry": (fx) => rmSync(registryPath(fx.common)),
};

for (const side of ["main", "linked"]) {
	for (const [name, change] of Object.entries(REGISTRY_CHANGES)) {
		test(`R1.5 (run in the ${side} checkout): ${name} is reported`, async () => {
			const fx = await fixture(side);
			change(fx);
			assertReported(accept(fx), REGISTRY, name);
		});
	}
}

// --- R1.6: every other change to the consumed approvals --------------------------

const consumedDir = (fx) => join(fx.common, "aria", "consumed");
const consumedFile = (fx, id) => join(consumedDir(fx), `${id}.json`);
const entry = (fx, name, content) => writeFileSync(join(consumedDir(fx), name), content, { mode: 0o600 });
const oldEntry = (fx) => join(consumedDir(fx), readdirSync(consumedDir(fx))[0]);

const CONSUMED_CHANGES = {
	"an entry for an event the registry does not hold": (fx) => claimEvent(fx.common, newEventId(), fx.siblingRun),
	"an entry naming another run than its event": (fx) => claimEvent(fx.common, fx.events.ofSibling.id, "20260101T000000Z-abcdef"),
	"an entry for a run of this worktree": (fx) => claimEvent(fx.common, fx.events.ofOtherRun.id, fx.otherRun),
	"an entry for a rejection": (fx) => claimEvent(fx.common, fx.events.rejection.id, fx.siblingRun),
	"an entry with a second key": (fx) =>
		entry(fx, `${fx.events.ofSibling.id}.json`, `${JSON.stringify({ run_id: fx.siblingRun, extra: 1 })}\n`),
	"an entry that is not JSON": (fx) => entry(fx, `${fx.events.ofSibling.id}.json`, "not json\n"),
	"an entry whose name is no event id": (fx) => entry(fx, "note.json", `${JSON.stringify({ run_id: fx.siblingRun })}\n`),
	"an empty entry that stays empty": (fx) => entry(fx, `${fx.events.ofSibling.id}.json`, ""),
	"an entry that is a symlink": (fx) => {
		const target = join(SCRATCH, "claim.json");
		writeFileSync(target, `${JSON.stringify({ run_id: fx.siblingRun })}\n`);
		symlinkSync(target, consumedFile(fx, fx.events.ofSibling.id));
	},
	"an entry that is a directory": (fx) => mkdirSync(consumedFile(fx, fx.events.ofSibling.id)),
	"an old entry changed": (fx) => writeFileSync(oldEntry(fx), `${JSON.stringify({ run_id: fx.siblingRun })}\n`),
	"an old entry removed": (fx) => unlinkSync(oldEntry(fx)),
};

for (const side of ["main", "linked"]) {
	for (const [name, change] of Object.entries(CONSUMED_CHANGES)) {
		test(`R1.6 (run in the ${side} checkout): ${name} is reported`, async () => {
			const fx = await fixture(side);
			change(fx);
			assertReported(accept(fx), CONSUMED, name);
		});
	}
}

// --- R1.12: a line or an entry that is still being written -----------------------

// Runs `call` with `complete` run right after the first time lib/run-evidence.mjs
// reads `path`, as a writer that finishes between two reads would.
function completingAfterFirstRead(path, complete, call) {
	const original = { readFileSync: fs.readFileSync, openSync: fs.openSync, readSync: fs.readSync };
	const descriptors = new Set();
	let done = false;
	const after = (matches) => {
		if (done || !matches || !new Error().stack.includes("run-evidence")) return;
		done = true;
		complete();
	};
	fs.openSync = (file, ...rest) => {
		const fd = original.openSync(file, ...rest);
		if (file === path) descriptors.add(fd);
		else descriptors.delete(fd);
		return fd;
	};
	fs.readFileSync = (file, ...rest) => {
		const value = original.readFileSync(file, ...rest);
		after(file === path || descriptors.has(file));
		return value;
	};
	fs.readSync = (fd, ...rest) => {
		const value = original.readSync(fd, ...rest);
		after(descriptors.has(fd));
		return value;
	};
	syncBuiltinESMExports();
	try {
		return { result: call(), completed: done };
	} finally {
		Object.assign(fs, original);
		syncBuiltinESMExports();
	}
}

test("R1.12: a last registry line with no newline is read once more before it is reported", async () => {
	const fx = await fixture("main");
	sibling(fx);
	const path = registryPath(fx.common);
	const whole = readFileSync(path);
	writeFileSync(path, whole.subarray(0, whole.length - 20));
	const { result, completed } = completingAfterFirstRead(path, () => writeFileSync(path, whole), () => accept(fx));
	assert.equal(completed, true, "accept never read the registry from lib/run-evidence.mjs");
	assertAccepted(result, "the line was complete at the second read");
});

test("R1.12: an empty new consumed entry is read once more before it is reported", async () => {
	const fx = await fixture("main");
	const path = consumedFile(fx, fx.events.ofSibling.id);
	writeFileSync(path, "", { mode: 0o600 });
	const { result, completed } = completingAfterFirstRead(
		path,
		() => writeFileSync(path, `${JSON.stringify({ run_id: fx.siblingRun })}\n`),
		() => accept(fx),
	);
	assert.equal(completed, true, "accept never read the new entry from lib/run-evidence.mjs");
	assertAccepted(result, "the entry was complete at the second read");
});

// --- R1.7: the comparison around a verification ----------------------------------

let hooks = 0;

// Runs `call` while the next verification command also runs `body`, a module
// with `fx` in scope.
function during(fx, body, call) {
	const file = join(SCRATCH, `during-${(hooks += 1)}.mjs`);
	const marker = `${file}.ran`;
	const data = { root: fx.root, sibling: fx.sibling, common: fx.common, runId: fx.runId, siblingRun: fx.siblingRun, plugin: PLUGIN };
	writeFileSync(
		file,
		`import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import * as registry from ${JSON.stringify(lib("lib/approval-registry.mjs"))};
import { main } from ${JSON.stringify(lib("bin/aria.mjs"))};
delete process.env.ARIA_ISO_DURING;
const fx = ${JSON.stringify(data)};
const git = (cwd, args) => execFileSync("git", args, { cwd, stdio: "ignore" });
const aria = (argv) => {
	const printed = [];
	const code = main(["run", ...argv, "--json"], { stdout: (line) => printed.push(line), stderr: (line) => printed.push(line) }, { cwd: fx.root, pluginRoot: fx.plugin, terminal: { env: {}, isTTY: false, platform: "darwin" } });
	if (code !== 0) throw new Error(printed.join("\\n"));
};
const report = (value) => writeFileSync(${JSON.stringify(marker)}, JSON.stringify(value ?? null));
${body}
`,
	);
	process.env.ARIA_ISO_DURING = pathToFileURL(file).href;
	try {
		const result = call();
		assert.ok(existsSync(marker), `the change during the verification did not run: ${result.stdout}${result.stderr}`);
		return { result, reported: JSON.parse(readFileSync(marker, "utf8")) };
	} finally {
		delete process.env.ARIA_ISO_DURING;
	}
}

test("R1.7, R1.10: sibling work during the verification is ignored and listed", async () => {
	for (const side of ["main", "linked"]) {
		const fx = await fixture(side);
		const { result, reported } = during(
			fx,
			`git(fx.sibling, ["config", "branch.side.merge", "refs/heads/side"]);
registry.appendRejection(fx.common, { source: "UserPromptSubmit", reason: "subagent" });
const event = registry.appendApproval(fx.common, { approves: "${PREFIX}", runId: fx.siblingRun, hookDigest: "${HOOK_DIGEST}" });
registry.claimEvent(fx.common, event.id, fx.siblingRun);
report(event.id);`,
			() => accept(fx),
		);
		assertAccepted(result, `${side}: sibling work during the verification`);
		assertDisclosed(fx, result, reported, fx.siblingRun);
	}
});

test("R1.7: a real change during the verification is still reported", async () => {
	const changes = {
		[REGISTRY]: `registry.appendReleaseApproval(fx.common, { version: "2.0.0", commit: "c".repeat(40), hookDigest: "${HOOK_DIGEST}" }); report();`,
		[CONSUMED]: `registry.claimEvent(fx.common, registry.newEventId(), fx.siblingRun); report();`,
		"git-common-dir/config": `git(fx.sibling, ["config", "core.sshCommand", "ssh -v"]); report();`,
	};
	for (const [label, body] of Object.entries(changes)) {
		const fx = await fixture("main");
		const { result } = during(fx, body, () => accept(fx));
		assertReported(result, label, `during the verification: ${label}`);
	}
});

// A cancelled run whose T1 was accepted and committed, ready to be carried.
async function carrySource() {
	const root = repository();
	const runId = await approvedRun(root);
	assert.equal(run(root, ["start", runId, "T1"]).code, 0);
	writeFile(root, "src/lib/new.txt", "new\n");
	const body = { ...HANDOFF_T3, task: "T1", changed_files: ["src/lib/new.txt"], requirements: { "R1.1": "ok" }, evidence: { "R1.1": "x" }, understood: { "R1.1": "The library exists." } };
	const accepted = run(root, ["accept", runId, "T1", handoff(root, "t1.json", body)]);
	assert.equal(accepted.code, 0, accepted.stdout);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "accepted T1"]);
	assert.equal(run(root, ["cancel", runId, "--reason", "re-plan"]).code, 0);
	return { root, sibling: root, common: resolveCommonDir(root), runId, siblingRun: "20260101T000000Z-abcdef" };
}

function carry(source, body) {
	const { result } = during(source, body, () => run(source.root, ["create", SPEC, "--carry", source.runId]));
	assert.equal(result.code, 0, result.stdout + result.stderr);
	return result.json();
}

test("R1.7: run create --carry ignores nothing in the registry or in the consumed approvals", async () => {
	const changes = {
		"a rejection": `registry.appendRejection(fx.common, { source: "UserPromptSubmit", reason: "subagent" }); report();`,
		"a sibling approval": `registry.appendApproval(fx.common, { approves: "${PREFIX}", runId: fx.siblingRun, hookDigest: "${HOOK_DIGEST}" }); report();`,
		"a consumed entry": `registry.claimEvent(fx.common, registry.newEventId(), fx.siblingRun); report();`,
	};
	for (const [name, body] of Object.entries(changes)) {
		const made = carry(await carrySource(), body);
		assert.deepEqual(made.carried ?? [], [], `${name}: expected T1 not to be carried, observed ${show(made)}`);
	}
});

test("R1.7, R1.1: run create --carry still ignores a branch key of another branch during its verification", async () => {
	const made = carry(await carrySource(), `git(fx.root, ["config", "branch.side.rebase", "true"]); report();`);
	assert.match(show(made.carried ?? []), /T1/, `expected T1 to be carried, observed ${show(made)}`);
});

// --- R1.8: every attempt is compared with the first record -----------------------

test("R1.8: a real change made in attempt 1 is reported again in attempt 2", async () => {
	for (const [label, change] of [
		["git-common-dir/config", (fx) => configure(fx, ["core.sshCommand", "ssh -v"])],
		[REGISTRY, (fx) => appendReleaseApproval(fx.common, { version: "2.0.0", commit: "c".repeat(40), hookDigest: HOOK_DIGEST })],
	]) {
		const fx = await fixture("main");
		change(fx);
		assertReported(accept(fx), label, "attempt 1");
		const retry = run(fx.root, ["start", fx.runId, "T3"]);
		assert.equal(retry.code, 0, retry.stdout);
		assert.equal(retry.json().attempt, 2);
		assertReported(accept(fx), label, "attempt 2");
	}
});

// --- R1.9: a second start --------------------------------------------------------

const runFile = (fx, path) => readFileSync(join(fx.root, ".aria/runs", fx.runId, path), "utf8");
const locks = (fx) => {
	const dir = join(fx.common, "aria", "locks");
	return existsSync(dir) ? readdirSync(dir).sort() : [];
};
const record = (fx) => ({
	state: runFile(fx, "tasks/T3.json"),
	events: runFile(fx, "events.jsonl"),
	manifest: runFile(fx, "manifest.json"),
	locks: locks(fx),
});

test("R1.9: run start refuses a running task, changes nothing and names aria run fail", async () => {
	const fx = await fixture("main");
	// A change since the first start, which a second record would absorb.
	configure(fx, ["core.sshCommand", "ssh -v"]);
	const before = record(fx);
	const second = run(fx.root, ["start", fx.runId, "T3"]);
	assert.equal(second.code, 1, `expected the second start to be refused, observed ${second.stdout}`);
	assert.match(second.json().error, /aria run fail/);
	assert.deepEqual(record(fx), before, "the refused start changed the run");
	assertReported(accept(fx), "git-common-dir/config", "the record of the first start still stands");
});

test("R1.9: after aria run fail the task starts again", async () => {
	const fx = await fixture("main");
	const failed = run(fx.root, ["fail", fx.runId, "T3", "--category", "other", "--repro", "stopped"]);
	assert.equal(failed.code, 0, failed.stdout);
	const again = run(fx.root, ["start", fx.runId, "T3"]);
	assert.equal(again.code, 0, again.stdout);
	assert.equal(again.json().attempt, 2);
});

// --- R2.1: an accept that ends late ----------------------------------------------

const evidenceFiles = (root, runId) => {
	const dir = join(root, ".aria/runs", runId, "evidence");
	return existsSync(dir) ? Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), "utf8")])) : {};
};

// The state, events, evidence and locks as the change during the verification
// left them; `accept` must write and release nothing after that.
const LEFT = `const { existsSync, readdirSync } = await import("node:fs");
const base = fx.root + "/.aria/runs/" + fx.runId;
const read = (path) => existsSync(path) ? readFileSync(path, "utf8") : null;
const list = (dir) => existsSync(dir) ? readdirSync(dir).sort() : [];
report({
	state: read(base + "/tasks/T3.json"),
	events: read(base + "/events.jsonl"),
	evidence: Object.fromEntries(list(base + "/evidence").map((name) => [name, read(base + "/evidence/" + name)])),
	locks: list(fx.common + "/aria/locks"),
});`;

const now = (fx) => ({
	state: existsSync(join(fx.root, ".aria/runs", fx.runId, "tasks/T3.json")) ? runFile(fx, "tasks/T3.json") : null,
	events: runFile(fx, "events.jsonl"),
	evidence: evidenceFiles(fx.root, fx.runId),
	locks: locks(fx),
});

const SUPERSEDING = {
	"the state is missing": {
		body: `rmSync(fx.root + "/.aria/runs/" + fx.runId + "/tasks/T3.json");`,
		names: /missing|no state|not found|absent|none/i,
	},
	"the task was failed": {
		body: `aria(["fail", fx.runId, "T3", "--category", "other", "--repro", "stopped"]);`,
		names: /failed/,
	},
	"another attempt is running": {
		body: `aria(["fail", fx.runId, "T3", "--category", "other", "--repro", "stopped"]);
aria(["start", fx.runId, "T3"]);`,
		names: /running/,
	},
	"a second accept of the same attempt completed it": {
		body: `writeFileSync(fx.root + "/.aria/second.json", ${JSON.stringify(JSON.stringify(HANDOFF_T3))});
aria(["accept", fx.runId, "T3", fx.root + "/.aria/second.json"]);`,
		names: /completed/,
	},
};

for (const [name, { body, names }] of Object.entries(SUPERSEDING)) {
	test(`R2.1: when ${name} during the verification, accept writes nothing more and releases no lock`, async () => {
		const fx = await fixture("main");
		const { result, reported } = during(fx, `${body}\n${LEFT}`, () => accept(fx));
		assert.equal(result.code, 1, `expected accept to stop, observed ${result.stdout}`);
		assert.match(String(result.json().error), /^attempt superseded:/, `observed ${result.stdout}`);
		assert.match(result.json().error, names, `expected the error to name the state found, observed ${result.json().error}`);
		assert.deepEqual(now(fx), reported, "accept wrote or released something after the attempt was superseded");
	});
}

const RED_TASKS = TASKS.replace(
	"  allowed_paths: []\n  verification:",
	"  allowed_paths: []\n  expect_red:\n    - node tools/red.mjs\n  verification:",
);

test("R2.1: an attempt superseded during a red run writes no red evidence", async () => {
	assert.notEqual(RED_TASKS, TASKS, "the fixture did not add expect_red");
	const root = repository({ tasks: RED_TASKS });
	writeFile(root, "tools/red.mjs", "if (process.env.ARIA_ISO_RED) await import(process.env.ARIA_ISO_RED);\nprocess.exit(1);\n");
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "red"]);
	const runId = await approvedRun(root);
	assert.equal(run(root, ["start", runId, "T3"]).code, 0);
	const hook = join(SCRATCH, "red-hook.mjs");
	const state = join(root, ".aria/runs", runId, "tasks/T3.json");
	writeFileSync(
		hook,
		`import { readFileSync, writeFileSync } from "node:fs";
const path = ${JSON.stringify(state)};
writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), attempt: 2 }));\n`,
	);
	process.env.ARIA_ISO_RED = pathToFileURL(hook).href;
	let result;
	try {
		result = accept({ root, runId }, {
			...HANDOFF_T3,
			plausible_wrong: [{ requirement: "R1.3", implementation: "a stub", caught_by: "node tools/red.mjs" }],
		});
	} finally {
		delete process.env.ARIA_ISO_RED;
	}
	assert.equal(result.code, 1, result.stdout);
	assert.match(String(result.json().error), /^attempt superseded:/, `observed ${result.stdout}`);
	const written = Object.keys(evidenceFiles(root, runId)).filter((file) => file.includes("-red"));
	assert.deepEqual(written, [], "red evidence was written for a superseded attempt");
});

// --- R2.2: a handoff that is not completed ---------------------------------------

test("R2.2: accept refuses a handoff that is not completed before any check and records nothing", async () => {
	for (const status of ["failed", "blocked", undefined, "Completed"]) {
		const fx = await fixture("main");
		// A change any check would report.
		configure(fx, ["core.sshCommand", "ssh -v"]);
		const before = record(fx);
		const result = accept(fx, { ...HANDOFF_T3, status });
		assert.equal(result.code, 1, `${status}: expected a refusal, observed ${result.stdout}`);
		assert.match(String(result.json().error), /aria run fail/, `${status}: observed ${result.stdout}`);
		assert.deepEqual(record(fx), before, `${status}: the refused handoff was recorded`);
		assert.deepEqual(evidenceFiles(fx.root, fx.runId), {}, `${status}: a verification ran`);
	}
});
