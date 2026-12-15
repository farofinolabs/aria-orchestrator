// `aria init`: a proposed config from the repository, written safely.
// Spec 0005, R1.1 to R2.13 and R4.3. Fixture repositories are built in a
// temporary directory; no network, no model call.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	linkSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { main } from "../bin/aria.mjs";
import { normalizeConfig } from "../lib/config.mjs";
import { git } from "./helpers/workspace.mjs";

const TEMPLATE = JSON.parse(readFileSync(join(import.meta.dirname, "..", "templates", "aria.config.json"), "utf8"));
const PLAIN = { env: {}, isTTY: false, platform: "darwin" };
const PLUGIN_ROOT = join(import.meta.dirname, "..");

// A container holds the repository (`repo`) and a sibling `outside`, so a
// write that escapes the repository shows up in the snapshot.
function fixture(t, { files = {}, dirs = [], git = true } = {}) {
	const container = realpathSync(mkdtempSync(join(tmpdir(), "aria-init-")));
	t.after(() => rmSync(container, { recursive: true, force: true }));
	const root = join(container, "repo");
	const outside = join(container, "outside");
	mkdirSync(root);
	mkdirSync(outside);
	if (git) execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
	for (const dir of dirs) {
		mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(join(root, dir, ".keep"), "");
	}
	for (const [path, body] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), body);
	}
	return { container, root, outside };
}

// Every entry under `dir` with its kind and bytes (or link target), ignoring
// git's own directory.
function snapshot(dir, base = dir, out = {}) {
	for (const name of readdirSync(dir).sort()) {
		const path = join(dir, name);
		const key = path.slice(base.length);
		if (key === "/repo/.git") continue;
		const stat = lstatSync(path);
		if (stat.isSymbolicLink()) out[key] = `link:${readlinkSync(path)}`;
		else if (stat.isDirectory()) {
			out[key] = "dir";
			snapshot(path, base, out);
		} else out[key] = `file:${readFileSync(path).toString("base64")}`;
	}
	return out;
}

function aria(argv, cwd) {
	const stdout = [];
	const stderr = [];
	const out = { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) };
	const code = main(argv, out, { cwd, pluginRoot: PLUGIN_ROOT, terminal: PLAIN });
	return {
		code,
		stdout: stdout.join("\n"),
		stderr: stderr.join("\n"),
		text: `${stdout.join("\n")}\n${stderr.join("\n")}`,
		json: () => JSON.parse(stdout.join("\n")),
	};
}

function proposal(root) {
	const result = aria(["init", "--dry-run", "--json"], root);
	assert.equal(result.code, 0, result.text);
	return result.json();
}

function fromFile(container, config) {
	const dir = mkdtempSync(join(container, "from-"));
	const path = join(dir, "adjusted.json");
	writeFileSync(path, typeof config === "string" ? config : JSON.stringify(config));
	return path;
}

function paths(config, agent) {
	return [...config.agents[agent].allowedPaths].sort();
}

// A refusal: exit 1, the whole container (repo and outside) unchanged.
function assertRefused(container, root, argv, mention) {
	const before = snapshot(container);
	const result = aria(argv, root);
	assert.equal(result.code, 1, result.text);
	assert.deepEqual(snapshot(container), before, "a refusal must leave the tree unchanged");
	if (mention) assert.ok(result.text.includes(mention), `output should name ${mention}: ${result.text}`);
	return result;
}

// --- R1: the proposal -----------------------------------------------------------

test("R1.1: --dry-run prints the proposal and every file, and writes nothing", (t) => {
	const { container, root } = fixture(t, { dirs: ["src", "test"], files: { "package.json": '{"scripts":{"test":"node --test"}}' } });
	const before = snapshot(container);
	const result = aria(["init", "--dry-run"], root);
	assert.equal(result.code, 0, result.text);
	assert.deepEqual(snapshot(container), before);
	for (const file of ["aria.config.json", ".gitignore", ".claude/agents/code.md"]) {
		assert.ok(result.stdout.includes(file), `${file} missing from: ${result.stdout}`);
	}
	assert.ok(result.stdout.includes("src/**"), "the proposed config is printed");
});

test("R1.2: --dry-run --json prints { ok, config, files, warnings }", (t) => {
	const { root } = fixture(t, { dirs: ["src"], files: { "package.json": '{"scripts":{"test":"node --test"}}' } });
	const out = proposal(root);
	assert.deepEqual(Object.keys(out).sort(), ["config", "files", "ok", "source", "warnings"]);
	assert.equal(out.ok, true);
	assert.ok(Array.isArray(out.warnings));
	assert.ok(out.files.length > 0);
	for (const file of out.files) {
		assert.deepEqual(Object.keys(file).sort(), ["action", "path"]);
		assert.ok(["create", "append", "keep"].includes(file.action), file.action);
	}
	const byPath = Object.fromEntries(out.files.map((file) => [file.path, file.action]));
	assert.equal(byPath["aria.config.json"], "create");
	assert.equal(byPath[".gitignore"], "create");
	assert.equal(byPath[".claude/agents/code.md"], "create");
});

test("R1.3: the test agent gets each existing test directory", (t) => {
	const dirs = ["test", "tests", "__tests__", "spec", "e2e"];
	const all = fixture(t, { dirs });
	const config = proposal(all.root).config;
	assert.equal(config.agents.test.mode, "write");
	assert.equal(config.agents.test.category, "test");
	assert.deepEqual(paths(config, "test"), dirs.map((dir) => `${dir}/**`).sort());
	for (const dir of dirs) {
		const one = fixture(t, { dirs: [dir] });
		assert.deepEqual(paths(proposal(one.root).config, "test"), [`${dir}/**`]);
	}
});

test("R1.3: with no test directory the test agent gets test/**", (t) => {
	const { root } = fixture(t, { dirs: ["src"] });
	assert.deepEqual(proposal(root).config.agents.test.allowedPaths, ["test/**"]);
});

test("R1.4: the code agent gets each existing implementation directory", (t) => {
	const dirs = ["src", "lib", "app", "apps", "packages", "server", "client", "components", "pages", "cmd", "pkg", "internal"];
	const all = fixture(t, { dirs: [...dirs, "docs", "test"] });
	const config = proposal(all.root).config;
	assert.equal(config.agents.code.mode, "write");
	assert.equal(config.agents.code.category, "implementation");
	assert.deepEqual(paths(config, "code"), dirs.map((dir) => `${dir}/**`).sort());
	for (const dir of dirs) {
		const one = fixture(t, { dirs: [dir] });
		assert.deepEqual(paths(proposal(one.root).config, "code"), [`${dir}/**`], dir);
	}
});

test("R1.4: with no implementation directory the code agent gets src/**", (t) => {
	const { root } = fixture(t, { dirs: ["docs", "test"] });
	assert.deepEqual(proposal(root).config.agents.code.allowedPaths, ["src/**"]);
});

test("R1.5: a read-only security agent with no paths and no verification", (t) => {
	const { root } = fixture(t, { dirs: ["src"] });
	assert.deepEqual(proposal(root).config.agents.security, {
		mode: "read-only",
		category: "audit",
		allowedPaths: [],
		defaultVerification: [],
	});
});

function verificationOf(config) {
	return Object.fromEntries(
		Object.entries(config.agents)
			.filter(([, agent]) => agent.mode === "write")
			.map(([name, agent]) => [name, agent.defaultVerification]),
	);
}

const NPM_TEST = '{"scripts":{"test":"node --test"}}';
const NPM_PLACEHOLDER = '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}';

test("R1.6: package.json test script gives npm test, pnpm test with pnpm-lock, yarn test with yarn.lock", (t) => {
	const cases = [
		[{ "package.json": NPM_TEST }, "npm test"],
		[{ "package.json": NPM_TEST, "pnpm-lock.yaml": "" }, "pnpm test"],
		[{ "package.json": NPM_TEST, "yarn.lock": "" }, "yarn test"],
	];
	for (const [files, command] of cases) {
		const { root } = fixture(t, { dirs: ["src"], files });
		const verification = verificationOf(proposal(root).config);
		assert.deepEqual(verification, { code: [command], test: [command] }, command);
	}
});

test("R1.6: a Makefile test target gives make test", (t) => {
	const { root } = fixture(t, { dirs: ["src"], files: { Makefile: "build:\n\tcc x.c\n\ntest:\n\t./run\n" } });
	assert.deepEqual(verificationOf(proposal(root).config), { code: ["make test"], test: ["make test"] });
});

test("R1.6: Cargo.toml gives cargo test, go.mod gives go test ./...", (t) => {
	const cargo = fixture(t, { dirs: ["src"], files: { "Cargo.toml": "[package]\n" } });
	assert.deepEqual(verificationOf(proposal(cargo.root).config), { code: ["cargo test"], test: ["cargo test"] });
	const go = fixture(t, { dirs: ["cmd"], files: { "go.mod": "module x\n" } });
	assert.deepEqual(verificationOf(proposal(go.root).config), { code: ["go test ./..."], test: ["go test ./..."] });
});

test("R1.6: the detection order is package.json, Makefile, Cargo.toml, go.mod", (t) => {
	const files = { "package.json": NPM_TEST, Makefile: "test:\n\t./run\n", "Cargo.toml": "", "go.mod": "" };
	const order = [
		["package.json", "npm test"],
		["Makefile", "make test"],
		["Cargo.toml", "cargo test"],
		["go.mod", "go test ./..."],
	];
	for (const [file, command] of order) {
		const { root } = fixture(t, { dirs: ["src"], files });
		assert.deepEqual(verificationOf(proposal(root).config).code, [command], `with ${file} present`);
		delete files[file];
	}
});

test("R1.6: npm's placeholder script and a Makefile without a test target are skipped", (t) => {
	const placeholder = fixture(t, { dirs: ["src"], files: { "package.json": NPM_PLACEHOLDER, "Cargo.toml": "" } });
	assert.deepEqual(verificationOf(proposal(placeholder.root).config).code, ["cargo test"]);
	const noTarget = fixture(t, { dirs: ["src"], files: { Makefile: "build:\n\tcc x.c\n", "go.mod": "" } });
	assert.deepEqual(verificationOf(proposal(noTarget.root).config).code, ["go test ./..."]);
});

test("R1.7: no test command gives empty verification and a warning", (t) => {
	for (const files of [{}, { "package.json": NPM_PLACEHOLDER }]) {
		const { root } = fixture(t, { dirs: ["src"], files });
		const out = proposal(root);
		assert.deepEqual(verificationOf(out.config), { code: [], test: [] });
		assert.ok(
			out.warnings.some((warning) => /no test command/i.test(warning)),
			JSON.stringify(out.warnings),
		);
	}
});

test("R1.7: a found test command gives no such warning", (t) => {
	const { root } = fixture(t, { dirs: ["src"], files: { "package.json": NPM_TEST } });
	assert.equal(proposal(root).warnings.some((warning) => /no test command/i.test(warning)), false);
});

test("R1.8: $schema from the template, version 1, locale en, specs.dir specs", (t) => {
	const { root } = fixture(t, { dirs: ["src"] });
	const config = proposal(root).config;
	assert.equal(config.$schema, TEMPLATE.$schema);
	assert.equal(config.version, 1);
	assert.equal(config.locale, "en");
	assert.equal(config.specs.dir, "specs");
});

test("R1.9: the proposed config passes the validation of aria validate config", (t) => {
	for (const files of [{}, { "package.json": NPM_TEST }]) {
		const { root } = fixture(t, { dirs: ["src", "test"], files });
		assert.doesNotThrow(() => normalizeConfig(proposal(root).config));
		const written = aria(["init"], root);
		assert.equal(written.code, 0, written.text);
		const validated = aria(["validate", "config"], root);
		assert.equal(validated.code, 0, validated.text);
	}
});

// --- R2: writing safely -------------------------------------------------------------

test("R2.1: aria init writes the proposal to aria.config.json at the git top level and exits 0", (t) => {
	const { root } = fixture(t, { dirs: ["src", "test", "sub"], files: { "package.json": NPM_TEST } });
	const expected = proposal(root).config;
	const result = aria(["init"], join(root, "sub"));
	assert.equal(result.code, 0, result.text);
	assert.deepEqual(JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8")), expected);
	assert.equal(existsSync(join(root, "sub", "aria.config.json")), false);
});

test("R2.2: .gitignore is created with .aria/ when missing", (t) => {
	const { root } = fixture(t, { dirs: ["src"] });
	assert.equal(aria(["init"], root).code, 0);
	assert.ok(readFileSync(join(root, ".gitignore"), "utf8").split("\n").includes(".aria/"));
});

test("R2.2: .aria/ is appended to a .gitignore that does not ignore it, keeping what was there", (t) => {
	for (const original of ["node_modules/\n", "node_modules/", "node_modules/\n.aria-old/\n.aria/cache\n"]) {
		const { root } = fixture(t, { dirs: ["src"], files: { ".gitignore": original } });
		const actions = Object.fromEntries(proposal(root).files.map((file) => [file.path, file.action]));
		assert.equal(actions[".gitignore"], "append");
		assert.equal(aria(["init"], root).code, 0);
		const after = readFileSync(join(root, ".gitignore"), "utf8");
		assert.ok(after.startsWith(original), "existing content is kept");
		assert.ok(after.split("\n").includes(".aria/"), JSON.stringify(after));
	}
});

test("R2.2: a .gitignore that already ignores .aria/ is kept byte for byte", (t) => {
	for (const line of [".aria", ".aria/", "/.aria", "/.aria/", "  .aria/  "]) {
		const original = `node_modules/\n${line}\n`;
		const { root } = fixture(t, { dirs: ["src"], files: { ".gitignore": original } });
		const actions = Object.fromEntries(proposal(root).files.map((file) => [file.path, file.action]));
		assert.equal(actions[".gitignore"], "keep", JSON.stringify(line));
		assert.equal(aria(["init"], root).code, 0);
		assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), original);
	}
});

test("R2.3: an agent file for each write agent other than test, with the territory", (t) => {
	const { root } = fixture(t, { dirs: ["src", "lib", "test"] });
	assert.equal(aria(["init"], root).code, 0);
	const body = readFileSync(join(root, ".claude/agents/code.md"), "utf8");
	const frontmatter = body.match(/^---\n([\s\S]*?)\n---\n/);
	assert.ok(frontmatter, "frontmatter present");
	for (const key of ["name", "description", "model", "effort", "tools"]) {
		assert.match(frontmatter[1], new RegExp(`^${key}:`, "m"), key);
	}
	assert.match(frontmatter[1], /^name: code$/m);
	assert.match(frontmatter[1], /^model: sonnet$/m);
	assert.match(frontmatter[1], /^effort: medium$/m);
	assert.ok(body.includes("`src/**`") && body.includes("`lib/**`"), "names the territory");
	assert.equal(existsSync(join(root, ".claude/agents/test.md")), false);
	assert.equal(existsSync(join(root, ".claude/agents/security.md")), false);
});

test("R2.3: every write agent of the config other than test gets a file", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"] });
	const config = proposal(root).config;
	config.agents.backend = { mode: "write", category: "implementation", allowedPaths: ["api/**"], defaultVerification: [] };
	config.agents.web = { mode: "write", category: "implementation", allowedPaths: ["web/**"], defaultVerification: [] };
	const from = fromFile(container, config);
	assert.equal(aria(["init", "--from", from], root).code, 0);
	for (const name of ["code", "backend", "web"]) assert.ok(existsSync(join(root, `.claude/agents/${name}.md`)), name);
	assert.equal(existsSync(join(root, ".claude/agents/test.md")), false);
	assert.equal(existsSync(join(root, ".claude/agents/security.md")), false);
});

test("R2.4: an existing agent file is left unchanged and reported as keep", (t) => {
	const mine = "---\nname: code\n---\nmy own agent\n";
	const { root } = fixture(t, { dirs: ["src"], files: { ".claude/agents/code.md": mine } });
	const actions = Object.fromEntries(proposal(root).files.map((file) => [file.path, file.action]));
	assert.equal(actions[".claude/agents/code.md"], "keep");
	assert.equal(aria(["init"], root).code, 0);
	assert.equal(readFileSync(join(root, ".claude/agents/code.md"), "utf8"), mine);
});

// Spec 0019 R2.2 replaces spec 0005 R2.5 for --dry-run: it now exits 0 with a
// `replace` action (see the spec 0019 section below). Writing is still refused.
test("R2.5: an existing aria.config.json is refused when writing without --replace", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"], files: { "aria.config.json": "{}\n", ".gitignore": "node_modules/\n" } });
	for (const argv of [["init"], ["init", "--json"]]) {
		const result = assertRefused(container, root, argv, "aria.config.json");
		assert.match(result.text, /--replace/);
	}
	const json = aria(["init", "--json"], root).json();
	assert.equal(json.ok, false);
	assert.ok(Array.isArray(json.problems) && json.problems.length > 0);
});

test("R2.6: --from uses that file's config in place of the inferred one", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"] });
	const config = proposal(root).config;
	config.agents.code.allowedPaths = ["only/here/**"];
	const from = fromFile(container, config);
	const dry = aria(["init", "--from", from, "--dry-run", "--json"], root);
	assert.equal(dry.code, 0, dry.text);
	assert.deepEqual(dry.json().config.agents.code.allowedPaths, ["only/here/**"]);
	assert.equal(existsSync(join(root, "aria.config.json")), false);
	assert.equal(aria(["init", "--from", from], root).code, 0);
	assert.deepEqual(JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8")).agents.code.allowedPaths, ["only/here/**"]);
	assert.ok(existsSync(join(root, ".claude/agents/code.md")));
	assert.ok(readFileSync(join(root, ".gitignore"), "utf8").includes(".aria/"));
});

test("R2.6: the refusal of an existing config still applies with --from", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"], files: { "aria.config.json": "{}\n" } });
	const from = fromFile(container, TEMPLATE);
	assertRefused(container, root, ["init", "--from", from], "aria.config.json");
});

test("R2.7: an invalid --from config lists every problem and writes nothing", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const config = proposal(root).config;
	config.version = 2;
	config.agents.code.mode = "sideways";
	const from = fromFile(container, config);
	const result = assertRefused(container, root, ["init", "--from", from, "--json"]);
	const json = result.json();
	assert.equal(json.ok, false);
	assert.ok(json.problems.length >= 2, JSON.stringify(json.problems));
	assertRefused(container, root, ["init", "--from", from, "--dry-run"]);
});

test("R2.7: a --from file that is not JSON, or is missing, is refused with nothing written", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	assertRefused(container, root, ["init", "--from", fromFile(container, "{ not json")]);
	assertRefused(container, root, ["init", "--from", join(container, "missing.json")]);
});

test("R2.8: outside a git repository aria init exits 1 and writes nothing", (t) => {
	const { container, root } = fixture(t, { dirs: ["src"], git: false });
	assertRefused(container, root, ["init"]);
	assertRefused(container, root, ["init", "--dry-run"]);
});

function adjusted(fx, mutate) {
	const config = proposal(fx.root).config;
	mutate(config);
	return fromFile(fx.container, config);
}

test("R2.10: agent names with ../, /, an uppercase letter or a newline are refused", (t) => {
	for (const name of ["../../outside/evil", "../evil", "a/b", "Code", "x\nname: y", "-lead", "1a"]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
		const from = adjusted(fx, (config) => {
			config.agents[name] = { mode: "write", category: "implementation", allowedPaths: ["x/**"], defaultVerification: [] };
		});
		const mention = name.includes("\n") ? undefined : name;
		assertRefused(fx.container, fx.root, ["init", "--from", from], mention);
		assertRefused(fx.container, fx.root, ["init", "--from", from, "--dry-run"], mention);
	}
});

test("R2.11: .claude/agents as a symbolic link to a directory outside is refused", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	mkdirSync(join(fx.root, ".claude"));
	symlinkSync(fx.outside, join(fx.root, ".claude", "agents"));
	assertRefused(fx.container, fx.root, ["init"], ".claude/agents");
	assert.deepEqual(readdirSync(fx.outside), []);
});

test("R2.11: .claude as a symbolic link to a directory outside is refused", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	symlinkSync(fx.outside, join(fx.root, ".claude"));
	assertRefused(fx.container, fx.root, ["init"], ".claude");
	assert.deepEqual(readdirSync(fx.outside), []);
});

test("R2.11: aria.config.json as a dangling symbolic link is refused", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	symlinkSync(join(fx.outside, "planted.json"), join(fx.root, "aria.config.json"));
	assertRefused(fx.container, fx.root, ["init"], "aria.config.json");
	assert.equal(existsSync(join(fx.outside, "planted.json")), false);
});

test("R2.11: .gitignore as a dangling symbolic link is refused", (t) => {
	const fx = fixture(t, { dirs: ["src"] });
	symlinkSync(join(fx.outside, "planted-ignore"), join(fx.root, ".gitignore"));
	assertRefused(fx.container, fx.root, ["init"], ".gitignore");
	assert.equal(existsSync(join(fx.outside, "planted-ignore")), false);
});

test("R2.11: a symbolic link agent file is refused", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	mkdirSync(join(fx.root, ".claude", "agents"), { recursive: true });
	symlinkSync(join(fx.outside, "planted.md"), join(fx.root, ".claude", "agents", "code.md"));
	assertRefused(fx.container, fx.root, ["init"], "code.md");
	assert.equal(existsSync(join(fx.outside, "planted.md")), false);
});

test("R2.12: writeInit fails and does not overwrite when a target appears after planInit", async (t) => {
	const { planInit, writeInit } = await import("../lib/init.mjs");
	for (const target of [".claude/agents/code.md", "aria.config.json"]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
		const config = proposal(fx.root).config;
		const plan = planInit(fx.root, config);
		assert.deepEqual(plan.problems, []);
		mkdirSync(dirname(join(fx.root, target)), { recursive: true });
		writeFileSync(join(fx.root, target), "appeared after the checks\n");
		assert.throws(() => writeInit(fx.root, plan));
		assert.equal(readFileSync(join(fx.root, target), "utf8"), "appeared after the checks\n");
	}
});

test("R2.13: a newline or control character in allowedPaths or defaultVerification is refused", (t) => {
	const bad = ["src/**\n- injected", "src/\u0001x", "src/\tx", "src/\u007fx"];
	for (const value of bad) {
		for (const field of ["allowedPaths", "defaultVerification"]) {
			const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
			const from = adjusted(fx, (config) => {
				config.agents.code[field] = [value];
			});
			assertRefused(fx.container, fx.root, ["init", "--from", from], "code");
			assertRefused(fx.container, fx.root, ["init", "--from", from, "--dry-run"], "code");
		}
	}
});

test("R2.9: every refusal happens before the first file, .gitignore included", (t) => {
	// An invalid config with a .gitignore that would be appended to.
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/" } });
	const from = adjusted(fx, (config) => {
		config.agents.code.defaultVerification = ["ok", "bad\nline"];
	});
	assertRefused(fx.container, fx.root, ["init", "--from", from]);
	assert.equal(readFileSync(join(fx.root, ".gitignore"), "utf8"), "node_modules/");
});

// --- R4.3: the missing-config hint --------------------------------------------------------

test("R4.3: the missing-config error names /aria-orchestrator:setup and aria init", (t) => {
	const { root } = fixture(t, { dirs: ["src"] });
	const result = aria(["validate", "config"], root);
	assert.equal(result.code, 1, result.text);
	assert.ok(result.text.includes("/aria-orchestrator:setup"), result.text);
	assert.ok(result.text.includes("aria init"), result.text);
});

// --- Spec 0010: setup hardening ----------------------------------------------------------

const ROOT_USER = typeof process.getuid === "function" && process.getuid() === 0;

// R1.1, R1.2, R1.3: each unsafe entry is refused, naming the agent, with the
// whole tree unchanged, with and without --dry-run.
const UNSAFE = [
	["R1.1", "a backtick", "allowedPaths", "src/`x`/**"],
	["R1.2", "C1 control U+0085", "allowedPaths", "src/\u0085x"],
	["R1.2", "C1 control U+0085", "defaultVerification", "npm test\u0085"],
	["R1.2", "C1 control U+009F", "allowedPaths", "src/\u009fx"],
	["R1.2", "C1 control U+0080", "defaultVerification", "\u0080npm test"],
	["R1.2", "line separator U+2028", "allowedPaths", "src/\u2028- injected"],
	["R1.2", "line separator U+2028", "defaultVerification", "npm test\u2028- injected"],
	["R1.2", "paragraph separator U+2029", "allowedPaths", "src/\u2029- injected"],
	["R1.2", "paragraph separator U+2029", "defaultVerification", "npm test\u2029- injected"],
];

for (const [req, label, field, value] of UNSAFE) {
	test(`${req}, R1.3: ${label} in ${field} is refused, naming the agent, with nothing written`, (t) => {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/" } });
		const from = adjusted(fx, (config) => {
			config.agents.code[field] = [value];
		});
		for (const flags of [[], ["--dry-run"], ["--json"]]) {
			assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], "code");
		}
		assert.equal(existsSync(join(fx.root, "aria.config.json")), false);
		assert.equal(readFileSync(join(fx.root, ".gitignore"), "utf8"), "node_modules/");
	});
}

test("R1.1: a backtick in defaultVerification is not refused by the allowedPaths check", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const from = adjusted(fx, (config) => {
		config.agents.code.defaultVerification = ["echo `date`"];
	});
	assert.equal(aria(["init", "--from", from, "--dry-run"], fx.root).code, 0);
});

// R2.1, R2.4: the config is written after every other file.
test("R2.1, R2.4: writeInit throws an InitWriteError and leaves no aria.config.json when an agent file appears after planInit", async (t) => {
	const mod = await import("../lib/init.mjs");
	assert.equal(typeof mod.InitWriteError, "function", "lib/init.mjs must export InitWriteError");
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const plan = mod.planInit(fx.root, proposal(fx.root).config);
	assert.deepEqual(plan.problems, []);
	mkdirSync(join(fx.root, ".claude", "agents"), { recursive: true });
	writeFileSync(join(fx.root, ".claude", "agents", "code.md"), "appeared after the checks\n");
	let caught;
	try {
		mod.writeInit(fx.root, plan);
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof mod.InitWriteError, `expected an InitWriteError, got ${caught}`);
	assert.equal(caught.failed, ".claude/agents/code.md");
	assert.ok(Array.isArray(caught.written) && caught.written.includes(".gitignore"), JSON.stringify(caught.written));
	assert.equal(caught.written.includes("aria.config.json"), false);
	assert.equal(existsSync(join(fx.root, "aria.config.json")), false, "the config must be written last");
	assert.equal(readFileSync(join(fx.root, ".claude", "agents", "code.md"), "utf8"), "appeared after the checks\n");
	// R2.4: a retry on the same workspace is not refused for an existing config.
	assert.equal(mod.planInit(fx.root, proposal(fx.root).config).problems.some((p) => p.startsWith("aria.config.json")), false);
});

test("R2.1: a successful init writes the same files as before, the config included", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	assert.equal(aria(["init"], fx.root).code, 0);
	assert.ok(existsSync(join(fx.root, "aria.config.json")));
	assert.ok(existsSync(join(fx.root, ".claude/agents/code.md")));
	assert.ok(readFileSync(join(fx.root, ".gitignore"), "utf8").includes(".aria/"));
});

// R2.2, R2.3, R2.4, R2.5: the CLI against a write that fails in the middle.
function failingWrite(t) {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const agents = join(fx.root, ".claude", "agents");
	mkdirSync(agents, { recursive: true });
	chmodSync(agents, 0o555);
	t.after(() => {
		// The fixture's cleanup may already have removed the directory.
		if (existsSync(agents)) chmodSync(agents, 0o755);
	});
	return fx;
}

test("R2.2, R2.3, R2.4: a failed write names the failed and the written files, prints no stack and no config", { skip: ROOT_USER && "root ignores directory modes" }, (t) => {
	const fx = failingWrite(t);
	const result = aria(["init"], fx.root);
	assert.equal(result.code, 1, result.text);
	assert.ok(result.text.includes(".claude/agents/code.md"), `the failed file is not named: ${result.text}`);
	assert.ok(result.text.includes(".gitignore"), `the written file is not listed: ${result.text}`);
	assert.doesNotMatch(result.text, /^\s+at /m, "no stack trace");
	assert.equal(existsSync(join(fx.root, "aria.config.json")), false);
	assert.ok(readFileSync(join(fx.root, ".gitignore"), "utf8").includes(".aria/"));
	// R2.4: running it again is not refused for an existing config.
	assert.doesNotMatch(aria(["init", "--dry-run"], fx.root).text, /already exists/);
});

test("R2.5: --json prints { ok: false, problems, written } when a write fails", { skip: ROOT_USER && "root ignores directory modes" }, (t) => {
	const fx = failingWrite(t);
	const result = aria(["init", "--json"], fx.root);
	assert.equal(result.code, 1, result.text);
	const json = result.json();
	assert.equal(json.ok, false);
	assert.ok(Array.isArray(json.problems) && json.problems.some((p) => p.includes(".claude/agents/code.md")), JSON.stringify(json));
	assert.ok(Array.isArray(json.written) && json.written.includes(".gitignore"), JSON.stringify(json));
	assert.equal(json.written.includes("aria.config.json"), false);
	assert.doesNotMatch(result.text, /^\s+at /m, "no stack trace");
});

// R3: no error echoes the --from file.
test("R3.1, R3.2: a --from file that is not JSON is named, with its position and none of its content", (t) => {
	for (const flags of [[], ["--json"]]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
		const from = fromFile(fx.container, '{"allowedPaths": SECRET_VALUE_123}');
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], "adjusted.json");
		assert.ok(!result.text.includes("SECRET_VALUE_123"), `the content leaked: ${result.text}`);
		assert.ok(!result.text.includes("Unexpected token"), `the parser's message leaked: ${result.text}`);
		// R3.2: the position, but only where this Node's parser reports one.
		let parserMessage = "";
		try {
			JSON.parse('{"allowedPaths": SECRET_VALUE_123}');
		} catch (error) {
			parserMessage = error.message;
		}
		const position = parserMessage.match(/position (\d+)/)?.[1];
		if (position) assert.ok(result.text.includes(`position ${position}`), `no position ${position} in: ${result.text}`);
	}
});

test("R3.3: a shape problem names the field path and leaks no value from the --from file", (t) => {
	for (const flags of [[], ["--json"]]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
		const from = adjusted(fx, (config) => {
			config.agents.code.allowedPaths = "SECRET_VALUE_456";
		});
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], "agents.code.allowedPaths");
		assert.ok(!result.text.includes("SECRET_VALUE_456"), `the value leaked: ${result.text}`);
		assert.doesNotMatch(result.text, /found:/);
	}
});

test("R3.3: a value in a wrong-typed or out-of-range field is not echoed", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const from = adjusted(fx, (config) => {
		config.version = "SECRET_VALUE_457";
		config.agents.code.mode = "SECRET_VALUE_458";
	});
	for (const flags of [[], ["--json"]]) {
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags]);
		assert.ok(!result.text.includes("SECRET_VALUE_45"), `a value leaked: ${result.text}`);
		assert.ok(result.text.includes("version") && result.text.includes("agents.code.mode"), result.text);
	}
});

test("R3.3: the joined allowedPaths of a read-only agent are not echoed", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const readOnly = Object.entries(proposal(fx.root).config.agents).find(([, agent]) => agent.mode === "read-only")?.[0];
	assert.ok(readOnly, "the proposal has no read-only agent");
	const from = adjusted(fx, (config) => {
		config.agents[readOnly].allowedPaths = ["SECRET_VALUE_459/**", "SECRET_VALUE_460/**"];
	});
	for (const flags of [[], ["--json"]]) {
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], `agents.${readOnly}.allowedPaths`);
		assert.ok(!result.text.includes("SECRET_VALUE_4"), `a value leaked: ${result.text}`);
	}
});

test("R3.3: an invalid forbidden pattern is named without the pattern the parser quotes (S0010-FINAL-1)", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const from = adjusted(fx, (config) => {
		config.contracts = {
			forbidden: [
				{ pattern: "SECRET_VALUE_999(", reason: "a reason" },
				// " (found: " inside the pattern must not cut the redaction short.
				{ pattern: "SECRET_VALUE_998 (found: x)(", reason: "a reason" },
			],
		};
	});
	for (const flags of [[], ["--json"]]) {
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], "contracts.forbidden[0].pattern");
		assert.ok(!result.text.includes("SECRET_VALUE_99"), `a value leaked: ${result.text}`);
		assert.ok(result.text.includes("not a valid regular expression"), result.text);
	}
});

test("R3.4: an unknown root key is counted, never named", (t) => {
	for (const flags of [[], ["--json"]]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
		const from = adjusted(fx, (config) => {
			config.SECRET_KEY_789 = true;
		});
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags]);
		assert.ok(!result.text.includes("SECRET_KEY_789"), `the key name leaked: ${result.text}`);
		assert.match(result.text, /1 unknown key/, result.text);
	}
});

test("R3.4: unknown keys under one parent become one count, with the did-you-mean suggestion kept", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const from = adjusted(fx, (config) => {
		config.agents.code.SECRET_KEY_A = 1;
		config.agents.code.SECRET_KEY_B = 2;
		config.agents.code.allowedPathz = ["x/**"];
	});
	for (const flags of [[], ["--json"]]) {
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags], "agents.code");
		for (const name of ["SECRET_KEY_A", "SECRET_KEY_B", "allowedPathz"]) {
			assert.ok(!result.text.includes(name), `the key name ${name} leaked: ${result.text}`);
		}
		assert.match(result.text, /agents\.code: 3 unknown keys/, result.text);
		if (flags.includes("--json")) {
			// JSON.stringify escapes the quotes, so check the parsed problem string.
			const problems = result.json().problems;
			assert.ok(problems.some((p) => p.includes('did you mean "allowedPaths"')), JSON.stringify(problems));
		} else {
			assert.ok(result.text.includes('did you mean "allowedPaths"'), result.text);
		}
	}
});

test("R3.4: an agent name stays named in an error", (t) => {
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const from = adjusted(fx, (config) => {
		config.agents.Bad_Name = { mode: "write", category: "implementation", allowedPaths: ["x/**"], defaultVerification: [] };
	});
	assertRefused(fx.container, fx.root, ["init", "--from", from], "Bad_Name");
});

// --- Follow-ups of spec 0010 (#64, #65, #66) ----------------------------------------------

test("#66: a bidi control or zero-width character in allowedPaths or defaultVerification is refused", (t) => {
	const invisible = ["\u00ad", "\u034f", "\u061c", "\u180e", "\u200b", "\u200d", "\u200e", "\u202e", "\u2066", "\u2069", "\u2060", "\ufe0f", "\ufeff", "\u{e0041}", "\u{e0100}", "\u115f", "\u1160", "\u17b4", "\u180b", "\u2800", "\u3164", "\uffa0"];
	for (const char of invisible) {
		for (const field of ["allowedPaths", "defaultVerification"]) {
			const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/" } });
			const from = adjusted(fx, (config) => {
				config.agents.code[field] = [`src/${char}x/**`];
			});
			const label = `U+${char.codePointAt(0).toString(16)} in ${field}`;
			const result = assertRefused(fx.container, fx.root, ["init", "--from", from], "code");
			assert.match(result.text, /bidi control or a zero-width character/, label);
			assertRefused(fx.container, fx.root, ["init", "--from", from, "--dry-run"], "code");
		}
	}
});

test("#64: an escape sequence in a --from agent name is printed escaped, never raw", (t) => {
	const name = "bad\u001b[31mRED\u009b2J";
	for (const flags of [[], ["--json"]]) {
		const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/" } });
		const from = adjusted(fx, (config) => {
			config.agents[name] = { mode: "nope", category: "implementation", allowedPaths: ["x/**"], defaultVerification: [] };
		});
		const result = assertRefused(fx.container, fx.root, ["init", "--from", from, ...flags]);
		assert.doesNotMatch(result.text, /[\u001b\u009b]/, `a raw control character reached the output: ${JSON.stringify(result.text)}`);
		assert.ok(result.text.includes("u001b[31mRED"), `the agent stays named: ${result.text}`);
	}
});

test("#65: a write that fails after its file was opened says the file may be incomplete, and keeps it", async (t) => {
	const { InitWriteError, planInit, writeInit } = await import("../lib/init.mjs");
	const fx = fixture(t, { dirs: ["src"], files: { ".gitignore": "node_modules/\n" } });
	const plan = planInit(fx.root, proposal(fx.root).config);
	assert.deepEqual(plan.problems, []);
	let calls = 0;
	// The second file (the agent definition) gets cut off part way.
	const write = (fd, content) => {
		calls += 1;
		if (calls === 2) {
			writeSync(fd, content.slice(0, 10));
			throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
		}
		return writeSync(fd, content);
	};
	let caught;
	try {
		writeInit(fx.root, plan, { write });
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof InitWriteError, String(caught));
	assert.equal(caught.failed, ".claude/agents/code.md");
	assert.equal(caught.partial, true);
	assert.equal(existsSync(join(fx.root, "aria.config.json")), false);
	// Never deleted: the owner decides.
	assert.equal(readFileSync(join(fx.root, ".claude/agents/code.md"), "utf8").length, 10);
});

test("#65: the problem tells the owner to remove a file cut off part way, and only then", async () => {
	const { InitWriteError, initWriteProblem } = await import("../lib/init.mjs");
	const partial = initWriteProblem(new InitWriteError(".claude/agents/code.md", [".gitignore"], "EIO", true));
	assert.match(partial, /\.claude\/agents\/code\.md; it may now be incomplete: remove it before running aria init again/);
	const whole = initWriteProblem(new InitWriteError(".claude/agents/code.md", [".gitignore"], "EEXIST"));
	assert.match(whole, /aria init can run again/);
	assert.doesNotMatch(whole, /incomplete/);
});

// --- Spec 0019: adoption (R1) and replacement (R2) ------------------------------------------
// Every case runs against a repository under os.tmpdir(); this repository is
// never the target. The `after` hook proves it was left untouched.

const THIS_CONFIG = join(PLUGIN_ROOT, "aria.config.json");
const sha256 = (path) => (existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null);
const thisStatus = () => execFileSync("git", ["status", "--porcelain", "--ignored"], { cwd: PLUGIN_ROOT, encoding: "utf8" });
const THIS_CONFIG_BEFORE = sha256(THIS_CONFIG);
// The verification snapshot of `aria run accept` is not a git work tree: there
// only the SHA-256 is compared and git is never called (not even at load).
const THIS_IS_A_WORK_TREE = existsSync(join(PLUGIN_ROOT, ".git"));
const THIS_STATUS_BEFORE = THIS_IS_A_WORK_TREE ? thisStatus() : null;

after(() => {
	assert.equal(sha256(THIS_CONFIG), THIS_CONFIG_BEFORE, "this repository's aria.config.json changed");
	if (THIS_IS_A_WORK_TREE) assert.equal(thisStatus(), THIS_STATUS_BEFORE, "this repository's git status changed");
});

const ADOPT_RULE = { agent: "security", requirement: "required", rule: "auth", match: ["src/auth/**"] };

function adoptable() {
	return {
		version: 1,
		agents: {
			lead: { mode: "write", category: "implementation", allowedPaths: ["src/**"], defaultVerification: ["npm test"] },
			backend: { mode: "write", category: "implementation", allowedPaths: ["src/server/**"], defaultVerification: ["make test"] },
			frontend: { mode: "write", category: "implementation", allowedPaths: ["src/app/**"], defaultVerification: ["make test"] },
			security: { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] },
		},
		impactRules: [{ agent: "lead", requirement: "required", rule: "lead-rule", match: ["src/lead/**"] }, ADOPT_RULE],
		telemetry: { on: true },
		owner: "me",
	};
}

function adoptFixture(t, { agentsConfig = adoptable(), files = {}, dirs = ["src"] } = {}) {
	const body = typeof agentsConfig === "string" ? agentsConfig : JSON.stringify(agentsConfig, null, 2);
	return fixture(t, { dirs, files: { "agents.config.json": body, ".gitignore": ".aria/\n", ...files } });
}

const nameOf = (entry) => (typeof entry === "string" ? entry : entry.name);

test("0019 R1.1: agents.config.json builds config.agents and config.impactRules, and source says so", (t) => {
	const { root } = adoptFixture(t);
	const out = proposal(root);
	assert.equal(out.source, "agents.config.json");
	assert.deepEqual(Object.keys(out.config.agents).sort(), ["backend", "frontend", "security"]);
	assert.deepEqual(out.config.agents.backend.allowedPaths, ["src/server/**"]);
	assert.deepEqual(out.config.agents.backend.defaultVerification, ["make test"]);
	assert.deepEqual(out.config.impactRules, [ADOPT_RULE]);
	assert.equal(out.config.agents.code, undefined, "no inferred code agent");
});

test("0019 R1.2: without agents.config.json source is inferred; with --from it is from and the file is not read", (t) => {
	const plain = fixture(t, { dirs: ["src"] });
	assert.equal(proposal(plain.root).source, "inferred");
	const { container, root } = adoptFixture(t, { agentsConfig: "{ not json" });
	const from = fromFile(container, TEMPLATE);
	const dry = aria(["init", "--from", from, "--dry-run", "--json"], root);
	assert.equal(dry.code, 0, dry.text);
	assert.equal(dry.json().source, "from");
	assert.ok(dry.json().config.agents.backend, "--from config used");
});

test("0019 R1.3: an agent named lead (any case) and its impact rules are left out, with a warning", (t) => {
	for (const name of ["lead", "LEAD"]) {
		const cfg = adoptable();
		cfg.agents[name] = cfg.agents.lead;
		if (name !== "lead") delete cfg.agents.lead;
		cfg.impactRules[0].agent = name;
		const { root } = adoptFixture(t, { agentsConfig: cfg });
		const out = proposal(root);
		assert.equal(Object.keys(out.config.agents).some((n) => n.toLowerCase() === "lead"), false);
		assert.equal(out.config.impactRules.some((rule) => rule.agent.toLowerCase() === "lead"), false);
		const warning = out.warnings.find((w) => /lead/i.test(w) && /main session/.test(w));
		assert.ok(warning, JSON.stringify(out.warnings));
	}
});

test("0019 R1.4: unknown top-level keys are left out and counted, never named", (t) => {
	const { root } = adoptFixture(t);
	const out = proposal(root);
	assert.equal(out.config.telemetry, undefined);
	assert.equal(out.config.owner, undefined);
	const joined = out.warnings.join("\n");
	assert.doesNotMatch(joined, /telemetry|owner/);
	assert.ok(out.warnings.some((w) => /\b2\b/.test(w) && /key/i.test(w)), joined);
});

test("0019 R1.5: an agents.config.json that is not JSON, or builds an invalid proposal, exits 1 with nothing written", (t) => {
	const bad = adoptFixture(t, { agentsConfig: '{ "secret": "TOPSECRETVALUE", ' });
	for (const argv of [["init"], ["init", "--dry-run"], ["init", "--dry-run", "--json"]]) {
		const result = assertRefused(bad.container, bad.root, argv, "agents.config.json");
		assert.doesNotMatch(result.text, /TOPSECRETVALUE/);
	}
	const cfg = adoptable();
	cfg.agents.backend.mode = "TOPSECRETVALUE";
	const invalid = adoptFixture(t, { agentsConfig: cfg });
	for (const argv of [["init"], ["init", "--dry-run"], ["init", "--json"]]) {
		const result = assertRefused(invalid.container, invalid.root, argv);
		assert.doesNotMatch(result.text, /TOPSECRETVALUE/);
	}
	assert.equal(aria(["init", "--json"], invalid.root).json().ok, false);
});

test("0019 R1.6: the path and control checks apply to an adopted proposal before the first file", (t) => {
	for (const [field, value] of [
		["allowedPaths", "src/`x`/**"],
		["allowedPaths", "src/**\\n- injected"],
		["allowedPaths", "src/\\u0001x"],
		["defaultVerification", "npm test\\nrm -rf /"],
		["defaultVerification", "npm\\u007ftest"],
	]) {
		const cfg = adoptable();
		cfg.agents.backend[field] = [JSON.parse(`"${value}"`)];
		const fx = adoptFixture(t, { agentsConfig: cfg });
		assertRefused(fx.container, fx.root, ["init"], "backend");
		assertRefused(fx.container, fx.root, ["init", "--dry-run"], "backend");
	}
});

test("0019 R1.7: no agent file is created for an adopted write agent, and each missing one is warned", (t) => {
	const { root } = adoptFixture(t, { files: { ".claude/agents/frontend.md": "mine\n" } });
	const out = proposal(root);
	assert.equal(out.files.some((file) => file.action === "create" && file.path.startsWith(".claude/agents/")), false);
	assert.ok(out.warnings.some((w) => /backend/.test(w)), JSON.stringify(out.warnings));
	assert.equal(out.warnings.some((w) => /frontend/.test(w) && /agent file/i.test(w)), false);
	assert.equal(aria(["init"], root).code, 0);
	assert.equal(existsSync(join(root, ".claude/agents/backend.md")), false);
	assert.equal(readFileSync(join(root, ".claude/agents/frontend.md"), "utf8"), "mine\n");
	assert.equal(JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8")).agents.backend.mode, "write");
});

test("0019 R1.8: a bidi control in an adopted allowedPaths or defaultVerification is refused", (t) => {
	for (const char of ["‪", "‫", "‬", "‭", "‮", "⁦", "⁧", "⁨", "⁩"]) {
		for (const field of ["allowedPaths", "defaultVerification"]) {
			const cfg = adoptable();
			cfg.agents.backend[field] = [`src/${char}x`];
			const fx = adoptFixture(t, { agentsConfig: cfg });
			const label = `U+${char.codePointAt(0).toString(16)} in ${field}`;
			assertRefused(fx.container, fx.root, ["init"], "backend");
			const dry = assertRefused(fx.container, fx.root, ["init", "--dry-run"], "backend");
			assert.doesNotMatch(dry.text, /[‪-‮⁦-⁩]/, label);
		}
	}
});

// --- R2: replacing an existing aria.config.json ---------------------------------------------

function replaceFixture(t, options = {}) {
	const current = {
		...TEMPLATE,
		locale: "pt-BR",
		specs: { dir: "docs/specs" },
		agents: {
			backend: { mode: "write", category: "implementation", allowedPaths: ["src/lib/**"], defaultVerification: ["npm test"] },
			test: { mode: "write", category: "test", allowedPaths: ["test/**"], defaultVerification: ["npm test"] },
			security: { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] },
		},
		impactRules: [{ agent: "security", requirement: "recommended", rule: "auth", match: ["src/auth/**"] }],
	};
	const agentsConfig = adoptable();
	agentsConfig.agents.docs = { mode: "write", category: "implementation", allowedPaths: ["docs/**"], defaultVerification: ["npm run lint"] };
	agentsConfig.impactRules.push({ agent: "security", requirement: "required", rule: "docs-review", match: ["docs/**"] });
	const fx = adoptFixture(t, {
		agentsConfig,
		files: { "aria.config.json": `${JSON.stringify(current, null, 2)}\n`, ...options.files },
	});
	return { ...fx, current, configPath: join(fx.root, "aria.config.json") };
}

const RAW_MANIFEST = Symbol("raw manifest");
function run(root, runId, state) {
	const dir = join(root, ".aria", "runs", runId);
	mkdirSync(dir, { recursive: true });
	if (state !== undefined) writeFileSync(join(dir, "manifest.json"), state === RAW_MANIFEST ? "{ nope" : JSON.stringify({ run_id: runId, state }));
	return dir;
}

const RUN_A = "20261215T101502Z-a401ed";

test("0019 R2.1: --dry-run --json on an existing config exits 0, reports replace and the changes", (t) => {
	const { container, root } = replaceFixture(t);
	const before = snapshot(container);
	const result = aria(["init", "--dry-run", "--json"], root);
	assert.equal(result.code, 0, result.text);
	assert.deepEqual(snapshot(container), before);
	const out = result.json();
	assert.equal(out.ok, true);
	assert.equal(out.files.find((file) => file.path === "aria.config.json").action, "replace");
	const { changes } = out;
	assert.deepEqual(changes.added.map(nameOf).sort(), ["docs", "frontend"]);
	assert.deepEqual(changes.removed.map(nameOf), ["test"]);
	const docs = changes.added.find((entry) => nameOf(entry) === "docs");
	assert.equal(typeof docs, "object");
	assert.deepEqual([docs.mode, docs.allowedPaths, docs.defaultVerification], ["write", ["docs/**"], ["npm run lint"]]);
	assert.deepEqual(changes.changed.map(nameOf), ["backend"]);
	const backend = changes.changed.find((entry) => entry.name === "backend");
	assert.deepEqual(Object.keys(backend.fields).sort(), ["allowedPaths", "defaultVerification"]);
	assert.deepEqual(backend.fields.allowedPaths, { before: ["src/lib/**"], after: ["src/server/**"] });
	assert.deepEqual(backend.fields.defaultVerification, { before: ["npm test"], after: ["make test"] });
	const rules = changes.impactRules;
	assert.equal(rules.before, 1);
	assert.equal(rules.after, 2);
	assert.deepEqual(rules.added.map(nameOf), ["docs-review"]);
	assert.deepEqual(rules.removed, []);
	assert.deepEqual(rules.changed.map(nameOf), ["auth"]);
	assert.deepEqual(rules.changed[0].fields.requirement, { before: "recommended", after: "required" });
	assert.deepEqual(rules.changed[0].fields.match, undefined, "match is equal, so not reported");
});

test("0019 R2.2: writing over an existing config without --replace exits 1 naming the file and --replace", (t) => {
	const { container, root } = replaceFixture(t);
	for (const argv of [["init"], ["init", "--json"]]) {
		const result = assertRefused(container, root, argv, "aria.config.json");
		assert.match(result.text, /--replace/);
	}
});

test("0019 R2.3: --replace takes agents and impactRules from the proposal and every other key from the current file", (t) => {
	const { root, current, configPath } = replaceFixture(t);
	const result = aria(["init", "--replace"], root);
	assert.equal(result.code, 0, result.text);
	const written = JSON.parse(readFileSync(configPath, "utf8"));
	assert.equal(written.locale, "pt-BR");
	assert.deepEqual(written.specs, { dir: "docs/specs" });
	assert.equal(written.$schema, current.$schema);
	assert.deepEqual(written.run, current.run);
	assert.deepEqual(written.evidence, current.evidence);
	assert.deepEqual(Object.keys(written.agents).sort(), ["backend", "docs", "frontend", "security"]);
	assert.deepEqual(written.agents.backend.allowedPaths, ["src/server/**"]);
	assert.deepEqual(written.impactRules.map((rule) => rule.rule).sort(), ["auth", "docs-review"]);
	assert.deepEqual(Object.keys(written), Object.keys(current), "the current key order is kept");
});

test("0019 R2.4: a current config that is not JSON is named, never printed, and nothing is written", (t) => {
	const fx = replaceFixture(t, { files: { "aria.config.json": '{ "marker": "TOPSECRETVALUE", ' } });
	const result = assertRefused(fx.container, fx.root, ["init", "--replace"], "aria.config.json");
	assert.doesNotMatch(result.text, /TOPSECRETVALUE/);
});

for (const state of ["planned", "awaiting_approval", "approved", "running", "blocked"]) {
	test(`0019 R2.5: a run in ${state} refuses --replace, naming the run`, (t) => {
		const { container, root } = replaceFixture(t);
		run(root, RUN_A, state);
		assertRefused(container, root, ["init", "--replace"], RUN_A);
	});
}

for (const state of ["cancelled", "failed", "ready_for_review"]) {
	test(`0019 R2.5: a run in ${state} lets --replace through`, (t) => {
		const { root, configPath } = replaceFixture(t);
		run(root, RUN_A, state);
		const result = aria(["init", "--replace"], root);
		assert.equal(result.code, 0, result.text);
		assert.ok(JSON.parse(readFileSync(configPath, "utf8")).agents.docs);
	});
}

test("0019 R2.5: a run with no manifest, an unreadable one or an unknown state refuses", (t) => {
	for (const [label, state] of [["no manifest", undefined], ["unparseable manifest", RAW_MANIFEST], ["unknown state", "levitating"]]) {
		const { container, root } = replaceFixture(t);
		run(root, RUN_A, state);
		assertRefused(container, root, ["init", "--replace"], RUN_A);
		assert.ok(label);
	}
});

test("0019 R2.5: the runs are read from the git top level, not the current directory", (t) => {
	const { container, root } = replaceFixture(t);
	run(root, RUN_A, "running");
	const before = snapshot(container);
	const result = aria(["init", "--replace"], join(root, "src"));
	assert.equal(result.code, 1, result.text);
	assert.ok(result.text.includes(RUN_A));
	assert.deepEqual(snapshot(container), before);
});

test("0019 R2.5: a running run in a second worktree refuses --replace", (t) => {
	const { container, root } = replaceFixture(t);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-q", "-m", "fixture"]);
	const second = join(container, "second");
	git(root, ["worktree", "add", "-q", "-b", "other", second]);
	run(second, RUN_A, "running");
	const result = aria(["init", "--replace"], root);
	assert.equal(result.code, 1, result.text);
	assert.ok(result.text.includes(RUN_A));
	assert.equal(JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8")).agents.docs, undefined);
});

test("0019 R2.6: --replace refuses a symbolic link or a hard link and leaves the linked file unchanged", (t) => {
	const symlinked = replaceFixture(t);
	const target = join(symlinked.outside, "target.json");
	writeFileSync(target, "{}\n");
	rmSync(symlinked.configPath);
	symlinkSync(target, symlinked.configPath);
	assert.equal(aria(["init", "--replace"], symlinked.root).code, 1);
	assert.equal(readFileSync(target, "utf8"), "{}\n");
	assert.ok(lstatSync(symlinked.configPath).isSymbolicLink());

	const hard = replaceFixture(t);
	const original = readFileSync(hard.configPath, "utf8");
	const twin = join(hard.outside, "twin.json");
	linkSync(hard.configPath, twin);
	assert.equal(aria(["init", "--replace"], hard.root).code, 1);
	assert.equal(readFileSync(twin, "utf8"), original);
	assert.equal(readFileSync(hard.configPath, "utf8"), original);
});

test("0019 R2.6: --replace changes no existing agent file", (t) => {
	const { root } = replaceFixture(t, { files: { ".claude/agents/backend.md": "mine\n", ".claude/agents/test.md": "also mine\n" } });
	assert.equal(aria(["init", "--replace"], root).code, 0);
	assert.equal(readFileSync(join(root, ".claude/agents/backend.md"), "utf8"), "mine\n");
	assert.equal(readFileSync(join(root, ".claude/agents/test.md"), "utf8"), "also mine\n");
});

test("0019 R2.7: --dry-run with --replace exits 1 and writes nothing", (t) => {
	const { container, root } = replaceFixture(t);
	assertRefused(container, root, ["init", "--dry-run", "--replace"]);
	assertRefused(container, root, ["init", "--dry-run", "--replace", "--json"]);
	const plain = adoptFixture(t);
	assertRefused(plain.container, plain.root, ["init", "--dry-run", "--replace"]);
});

test("0019 R2.8: --replace with a --root that is not the top level of the current directory exits 1", (t) => {
	const { container, root } = replaceFixture(t);
	const other = replaceFixture(t);
	const before = snapshot(other.container);
	const result = aria(["init", "--replace", "--root", other.root], root);
	assert.equal(result.code, 1, result.text);
	assert.match(result.text, /--root/);
	assert.deepEqual(snapshot(other.container), before);
	assert.equal(JSON.parse(readFileSync(join(root, "aria.config.json"), "utf8")).agents.docs, undefined);
	assert.ok(container);
});

test("0019 R2.9: a write agent covering a governance path or agents.config.json adds a warning naming agent and entry", (t) => {
	for (const entry of [".claude/**", "aria.config.json", "agents.config.json", ".claude/settings.json", ".github/workflows/**"]) {
		const cfg = adoptable();
		cfg.agents.backend.allowedPaths = ["src/**", entry];
		const { root } = adoptFixture(t, { agentsConfig: cfg });
		const out = proposal(root);
		assert.ok(
			out.warnings.some((w) => w.includes("backend") && w.includes(entry)),
			`${entry}: ${JSON.stringify(out.warnings)}`,
		);
	}
	const { root } = adoptFixture(t);
	assert.equal(proposal(root).warnings.some((w) => /governance|agents\.config\.json/i.test(w) && w.includes("backend")), false);
});
