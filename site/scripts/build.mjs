// Turns the SSR bundle into the static site in dist/: the Overview once per
// language, the English-only pages, and the files in public/. Runs after
// `vite build --ssr`.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadContent } from "../src/content.mjs";
import { fetchReleases, loadIcons, loadTokens } from "../src/data.mjs";
import { deliveredInTree, deliveredTotals } from "../src/delivered.mjs";
import { loadPlugin } from "../src/plugin.mjs";

const SITE = fileURLToPath(new URL("..", import.meta.url));
const REPO_ROOT = join(SITE, "..");
const DIST = join(SITE, "dist");

const { LOCALES, PAGES, render } = await import(join(SITE, "dist-ssr", "render.js"));

const tokens = loadTokens(join(REPO_ROOT, "assets", "brand", "brand-tokens.json"));
const releases = await fetchReleases({
	repo: "farofinolabs/aria-orchestrator",
	token: process.env.GITHUB_TOKEN,
	// A deploy never publishes an empty list because the API call failed.
	required: process.env.GITHUB_ACTIONS === "true",
});

rmSync(DIST, { recursive: true, force: true });
cpSync(join(SITE, "public"), DIST, { recursive: true });
const CONTENT = join(SITE, "content");
const plugin = loadPlugin(REPO_ROOT, JSON.parse(readFileSync(join(CONTENT, "hooks.json"), "utf8")));
const icons = loadIcons(
	join(REPO_ROOT, "assets", "brand", "brand-tokens.json"),
	JSON.parse(readFileSync(join(CONTENT, "icons.json"), "utf8")),
);
const delivered = deliveredTotals(
	deliveredInTree(REPO_ROOT).length,
	JSON.parse(readFileSync(join(CONTENT, "delivered.json"), "utf8")),
);

const write = (path, html) => {
	const file = join(DIST, path, "index.html");
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, html);
};
for (const { code, path } of LOCALES) write(path, render({ locale: code, releases, tokens, plugin, delivered }));
const docs = PAGES.filter((page) => page.path);
for (const page of docs) {
	const content = loadContent(CONTENT, page.id);
	write(page.path, render({ locale: "en-US", releases, tokens, page, content, plugin, icons }));
}
console.log(
	`Built ${LOCALES.length + docs.length} pages with ${releases.length} release(s) into dist/.`,
);
