import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renderMarkdown } from "../src/content.mjs";
import { loadAgents, loadHooks, loadSkills, loadWorkflows, parseFrontmatter, parseHelpGroups } from "../src/plugin.mjs";

// The guide and reference pages, as built into dist/ (`npm test` builds first).
const ROOT = new URL("../../", import.meta.url).pathname;
const dist = (relative) => readFileSync(new URL(`../dist/${relative}`, import.meta.url), "utf8");
const ALL = ["index.html", "pt-br/index.html", "es/index.html", "agentic-sdlc/index.html", "how-aria-runs/index.html", "interface/index.html", "setup/index.html", "skills/index.html"];
const DOCS = ["agentic-sdlc", "how-aria-runs", "interface", "setup", "skills"];

test("every page has the header and footer, linking the Overview's sections and the five doc pages", () => {
	for (const file of ALL) {
		const html = dist(file);
		const header = html.match(/<header class="site-header"[\s\S]*?<\/header>/)[0];
		for (const id of ["why", "how", "docs", "releases", "install"]) assert.match(header, new RegExp(`href="(/|/pt-br/|/es/)#${id}"`), `${file}: #${id}`);
		const footer = html.match(/<footer[\s\S]*<\/footer>/)[0];
		for (const href of ["/agentic-sdlc/", "/how-aria-runs/", "/interface/", "/setup/", "/skills/"]) assert.ok(footer.includes(`href="${href}"`), `${file}: ${href}`);
	}
});

test("each doc page lists the five doc pages, with exactly one current", () => {
	for (const id of DOCS) {
		const nav = dist(`${id}/index.html`).match(/<ul class="pages">[\s\S]*?<\/nav>/)[0];
		for (const href of ["/agentic-sdlc/", "/how-aria-runs/", "/interface/", "/setup/", "/skills/"]) assert.ok(nav.includes(`href="${href}"`), `${id}: ${href}`);
		assert.equal(nav.match(/aria-current="page"/g).length, 1, id);
		assert.ok(nav.includes(`href="/${id}/" aria-current="page"`), id);
	}
});

test("the English-only pages are English, with their own title and canonical URL, and no hreflang", () => {
	for (const id of DOCS) {
		const html = dist(`${id}/index.html`);
		assert.match(html, /^<!doctype html>\n<html lang="en-US"/);
		assert.ok(html.includes(`<link rel="canonical" href="https://aria-orchestrator.dev/${id}/"/>`), id);
		assert.match(html, /<title>[^<]+ — ARIA<\/title>/);
		assert.ok(!html.includes("rel=\"alternate\""), id);
	}
});

test("every page keeps exactly one inline script and no external one", () => {
	for (const file of ALL) {
		const scripts = [...dist(file).matchAll(/<script\b([^>]*)>/g)];
		assert.equal(scripts.length, 1, file);
		assert.equal(scripts[0][1].trim(), "", file);
	}
});

test("the section anchors of each doc page point at headings that exist on it", () => {
	for (const file of DOCS.map((id) => `${id}/index.html`)) {
		const html = dist(file);
		const anchors = [...(html.match(/<ol class="anchors"[\s\S]*?<\/ol>/)?.[0] ?? "").matchAll(/href="#([^"]+)"/g)];
		assert.ok(anchors.length > 0, file);
		for (const [, id] of anchors) assert.ok(html.includes(`id="${id}"`), `${file}: #${id}`);
	}
});

test("the Setup page carries the install commands where the Markdown asks for them", () => {
	const html = dist("setup/index.html");
	assert.ok(!html.includes("<!-- install -->"));
	assert.ok(html.includes("/plugin install aria-orchestrator@aria"));
});

test("the Skills page lists exactly what the repository ships", () => {
	const html = dist("skills/index.html");
	const ids = (section) => [...html.match(new RegExp(`<section id="${section}"[\\s\\S]*?</section>`))[0].matchAll(/<li id="([^"]+)" class="entry"/g)].map((m) => m[1]).sort();

	const skills = readdirSync(join(ROOT, "skills"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
	assert.deepEqual(ids("skills-list"), skills);

	const agents = readdirSync(join(ROOT, "agents")).filter((f) => f.endsWith(".md")).map((f) => `agent-${f.replace(/\.md$/, "")}`).sort();
	assert.deepEqual(ids("agents"), agents);

	const hookScripts = [...new Set([...readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8").matchAll(/hooks\/([\w-]+)\.mjs/g)].map((m) => m[1]))].sort();
	assert.deepEqual(ids("hooks"), hookScripts);

	const workflows = readdirSync(join(ROOT, "workflows")).filter((f) => f.endsWith(".js")).map((f) => f.replace(/\.js$/, "")).sort();
	assert.deepEqual(ids("workflows"), workflows);
});

test("content/hooks.json describes every hook script and nothing else", () => {
	const described = Object.keys(JSON.parse(readFileSync(new URL("../content/hooks.json", import.meta.url), "utf8"))).sort();
	const run = loadHooks(ROOT, Object.fromEntries(described.map((s) => [s, "x"]))).map((h) => h.script).sort();
	assert.deepEqual(described, run);
});

test("frontmatter: plain values, folded blocks and lists", () => {
	const meta = parseFrontmatter("---\nname: spec\ndescription: >\n  Write a spec\n  and close it.\neffort: high\nskills:\n  - security\n---\nbody");
	assert.deepEqual(meta, { name: "spec", description: "Write a spec and close it.", effort: "high", skills: ["security"] });
});

test("help groups keep their order and their one-line summaries", () => {
	const groups = parseHelpGroups(
		"## 1. Slash commands\n\n## Start\n\n- `/aria-orchestrator:setup` - set up.\n\n## Help\n\n- `/aria-orchestrator:help` - this list.\n\n## 2. The `aria` commands\n",
	);
	assert.deepEqual(groups, [
		{ name: "Start", items: [{ skill: "setup", summary: "set up." }] },
		{ name: "Help", items: [{ skill: "help", summary: "this list." }] },
	]);
});

// A throwaway plugin tree for the build's refusals.
function fixture({ skills = {}, help = [], agents = {}, workflows = {} }) {
	const root = mkdtempSync(join(tmpdir(), "aria-site-"));
	for (const [name, text] of Object.entries(skills)) {
		mkdirSync(join(root, "skills", name), { recursive: true });
		writeFileSync(join(root, "skills", name, "SKILL.md"), text);
	}
	const lines = help.map((name) => `- \`/aria-orchestrator:${name}\` - ${name}.`).join("\n");
	mkdirSync(join(root, "skills", "help"), { recursive: true });
	writeFileSync(join(root, "skills", "help", "SKILL.md"), `---\ndescription: help\n---\n## 1. Slash commands\n\n## Start\n\n${lines}\n\n## 2. x\n`);
	mkdirSync(join(root, "agents"));
	for (const [file, text] of Object.entries(agents)) writeFileSync(join(root, "agents", file), text);
	mkdirSync(join(root, "workflows"));
	for (const [file, text] of Object.entries(workflows)) writeFileSync(join(root, "workflows", file), text);
	return root;
}

test("the build refuses a skill without a description", () => {
	const root = fixture({ skills: { spec: "---\nname: spec\n---\n" }, help: ["spec", "help"] });
	assert.throws(() => loadSkills(root), /skills\/spec\/SKILL\.md has no description/);
});

test("the build refuses a skill missing from the help groups, and a help line with no skill", () => {
	const ok = "---\ndescription: d\n---\n";
	assert.throws(() => loadSkills(fixture({ skills: { spec: ok }, help: ["help"] })), /missing from the help groups: spec/);
	assert.throws(() => loadSkills(fixture({ skills: {}, help: ["help", "ghost"] })), /lists "ghost"/);
});

test("the build refuses an agent without a description or a model", () => {
	assert.throws(() => loadAgents(fixture({ agents: { "pr.md": "---\nname: pr\nmodel: sonnet\n---\n" } })), /no description/);
	assert.throws(() => loadAgents(fixture({ agents: { "pr.md": "---\nname: pr\ndescription: d\n---\n" } })), /no model/);
});

test("the build refuses a hook with no description, and a description for no hook", () => {
	assert.throws(() => loadHooks(ROOT, {}), /no description for/);
	const all = Object.fromEntries(loadHooks(ROOT, new Proxy({}, { get: () => "x" })).map((h) => [h.script, "x"]));
	assert.throws(() => loadHooks(ROOT, { ...all, "ghost.mjs": "x" }), /ghost\.mjs/);
});

test("the build refuses a workflow without meta.description", () => {
	assert.throws(() => loadWorkflows(fixture({ workflows: { "w.js": 'export const meta = { name: "w" }' } })), /no meta\.name or meta\.description/);
});

test("Markdown headings get ids, and the ## ones are listed", () => {
	const { html, headings } = renderMarkdown("## The problem\n\ntext\n\n### Specs before code\n\n## Who does what\n");
	assert.ok(html.includes('<h2 id="the-problem">The problem</h2>'));
	assert.ok(html.includes('<h3 id="specs-before-code">'));
	assert.deepEqual(headings, [
		{ id: "the-problem", text: "The problem" },
		{ id: "who-does-what", text: "Who does what" },
	]);
});

test("the flowchart of How ARIA runs has the twelve steps in order, from the intent to the release", () => {
	const flow = dist("how-aria-runs/index.html").match(/<ol class="run">[\s\S]*?<\/ol>/)[0];
	const titles = [...flow.matchAll(/<b>([^<]+)<\/b>/g)].map(([, title]) => title);
	assert.equal(titles[0], "Intent");
	assert.equal(titles.at(-1), "Release");
	const steps = titles.flatMap((title) => {
		const [, first, last] = title.match(/^(\d+)(?:–(\d+))?\. /) ?? [];
		return first ? Array.from({ length: Number(last ?? first) - Number(first) + 1 }, (_, index) => Number(first) + index) : [];
	});
	assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
	const actor = (title) => flow.match(new RegExp(`<li class="([^"]+)"><b>${title}</b><small>([^<]+)</small>`)).slice(1);
	for (const title of ["4\\. Your click", "Review and merge"]) assert.deepEqual(actor(title), ["you gate", "You"], title);
});

test("the drawing of How ARIA runs is real text, with a lane for each actor and the same steps as the list", () => {
	const drawing = dist("how-aria-runs/index.html").match(/<figure class="flowchart">[\s\S]*?<\/figure>/)[0];
	const texts = (name) => [...drawing.matchAll(new RegExp(`<text class="${name}"[^>]*>([^<]+)</text>`, "g"))].map(([, text]) => text);
	assert.deepEqual(texts("lane-name"), ["You", "The Lead", "Role agents", "Code"]);
	const names = texts("node-name");
	assert.equal(names[0], "Intent");
	assert.equal(names.at(-1), "Release");
	const numbers = names.flatMap((name) => (name.match(/^[\d–]+(?=\.)/)?.[0] ?? "").split("–").filter(Boolean).map(Number));
	assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
	assert.doesNotMatch(drawing, /<(image|script|foreignObject)\b/);
});

test("the text of Agentic SDLC links to the flowchart", () => {
	const text = dist("agentic-sdlc/index.html").match(/<div class="prose"[\s\S]*?<\/main>/)[0];
	assert.ok(text.includes('href="/how-aria-runs/"'));
});

test("the visual interface lists every icon of the brand tokens in its colour", () => {
	const html = dist("interface/index.html");
	assert.ok(!html.includes("<!-- icons -->"));
	const brand = JSON.parse(readFileSync(join(ROOT, "assets/brand/brand-tokens.json"), "utf8"));
	const rows = [...html.matchAll(/<span class="icon" style="color:([^"]+)">([^<]+)<\/span>/g)].map(([, color, symbol]) => [color, symbol]);
	const expected = [
		...Object.values(brand.status).map((entry) => [entry.value, entry.symbol]),
		...Object.values(brand.icon).map((entry) => [(brand.color[entry.color] ?? brand.status[entry.color]).value, entry.symbol]),
	];
	assert.deepEqual(rows, expected);
});
