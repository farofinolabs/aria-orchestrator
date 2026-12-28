// How many specs were delivered with ARIA (spec 0030). A spec counts when its
// requirements.md says `Implemented` and one of its documents cites an ARIA
// run id. Everything here runs in Node; nothing reaches the browser.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractHeader } from "../../lib/spec-parsing.mjs";

const RUN_ID = /\b(\d{8}T\d{6}Z)-[0-9a-f]{6}\b/g;
const SPEC_DIR = /^\d{4}-[^/]+$/;
const CONFIG = "aria.config.json";

// docs: { "requirements.md": text, … }. since: "YYYYMMDDTHHMMSSZ"; a run
// created earlier is not ARIA's (a repository may have had another
// orchestrator with the same id format).
export function isDelivered(docs, since = "") {
	if (extractHeader(docs["requirements.md"] ?? "").category !== "Implemented") return false;
	return Object.values(docs).some((text) => [...text.matchAll(RUN_ID)].some(([, at]) => at >= since));
}

// The specs delivered in a checkout's working tree: no history needed, so it
// works in CI's shallow clone.
export function deliveredInTree(root) {
	const dir = join(root, JSON.parse(readFileSync(join(root, CONFIG), "utf8")).specs?.dir ?? "docs/specs");
	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && SPEC_DIR.test(entry.name))
		.map((entry) => entry.name)
		.filter((name) => {
			const files = readdirSync(join(dir, name)).filter((file) => file.endsWith(".md"));
			return isDelivered(Object.fromEntries(files.map((file) => [file, readFileSync(join(dir, name, file), "utf8")])));
		})
		.sort();
}

// The text of each `ref:path`, in order, from one git process.
function readBlobs(path, names) {
	const output = execFileSync("git", ["-C", path, "cat-file", "--batch"], {
		input: names.map((name) => `${name}\n`).join(""),
		maxBuffer: 1 << 28,
	});
	let at = 0;
	return names.map((name) => {
		const end = output.indexOf("\n", at);
		const header = /^[0-9a-f]+ blob (\d+)$/.exec(output.toString("utf8", at, end));
		if (!header) throw new Error(`git could not read ${name}`);
		const start = end + 1;
		at = start + Number(header[1]) + 1;
		return output.toString("utf8", start, at - 1);
	});
}

// The specs delivered on the default branch of a local clone, as last
// fetched: { name, specs }, or { name, reason } when it cannot be counted.
export function deliveredInClone(path) {
	const git = (...args) =>
		execFileSync("git", ["-C", path, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
	const attempt = (...args) => {
		try {
			return git(...args).trim();
		} catch {
			return "";
		}
	};
	const remote = attempt("remote", "get-url", "origin");
	const name = basename(remote || path).replace(/\.git$/, "");
	if (!remote) return { name, reason: "not a git clone with an origin" };
	const ref = attempt("rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD");
	if (!ref) return { name, reason: "origin/HEAD is not set (git remote set-head origin --auto)" };
	const config = attempt("show", `${ref}:${CONFIG}`);
	if (!config) return { name, reason: `no ${CONFIG} on the default branch` };
	if (attempt("rev-parse", "--is-shallow-repository") !== "false") return { name, reason: "shallow clone" };

	const added = git("log", "--diff-filter=A", "--format=%aI", "--reverse", ref, "--", CONFIG).split("\n")[0];
	const since = new Date(added).toISOString().replace(/[-:]|\.\d+/g, "");
	const dir = (JSON.parse(config).specs?.dir ?? "docs/specs").replace(/\/+$/, "");
	const files = [];
	for (const file of git("ls-tree", "-r", "-z", "--name-only", ref, "--", `${dir}/`).split("\0")) {
		const [spec, doc, ...deeper] = file.slice(dir.length + 1).split("/");
		if (!SPEC_DIR.test(spec) || !doc?.endsWith(".md") || deeper.length || file.includes("\n")) continue;
		files.push({ spec, doc, file });
	}
	const texts = readBlobs(path, files.map(({ file }) => `${ref}:${file}`));
	const specs = new Map();
	files.forEach(({ spec, doc }, index) => {
		if (!specs.has(spec)) specs.set(spec, {});
		specs.get(spec)[doc] = texts[index];
	});
	return { name, since, specs: [...specs].filter(([, docs]) => isDelivered(docs, since)).map(([spec]) => spec).sort() };
}

// What the page shows: this repository counted at build time, the others
// from content/delivered.json.
export function deliveredTotals(own, { asOf, repos }) {
	const elsewhere = repos.reduce((sum, repo) => sum + repo.delivered, 0);
	return { total: own + elsewhere, elsewhere, asOf };
}
