import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
// Built by `npm run build`, which `npm test` runs first (pretest).
import { LOCALES, render } from "../dist-ssr/render.js";

const tokens = { midnight: "#0B1020", snow: "#F8FAFC", violet: "#7C3AED", lavender: "#A78BFA", muted: "#94A3B8" };
const RELEASE = {
	tag: "v0.1.0",
	name: "First release",
	date: "2026-12-01",
	url: "https://github.com/farofinolabs/aria-orchestrator/releases/tag/v0.1.0",
	prerelease: false,
};
// The plugin data the Overview reads (the hook count of section 03).
const plugin = { groups: [], agents: [], hooks: [{}, {}, {}, {}], workflows: [] };
const delivered = { total: 47, elsewhere: 23, asOf: "2026-12-28" };
const page = (options = {}) => render({ locale: "en-US", releases: [], tokens, plugin, delivered, ...options });
const section = (html, id) => html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`))[0];

test("brand copy stays in English in every locale: meaning, descriptor and slogan", () => {
	for (const { code } of LOCALES) {
		const html = page({ locale: code });
		for (const text of ["Agentic Reasoning and Intelligent Automation", "Agentic SDLC Orchestrator", "Complexity orchestrated. Simplicity delivered."]) {
			assert.ok(html.includes(text), `${code}: ${text}`);
		}
		const logo = html.indexOf('class="hero-mark logo"');
		const meaning = html.indexOf("Agentic Reasoning and Intelligent Automation");
		const descriptor = html.indexOf('<p class="descriptor">');
		assert.ok(logo > 0 && meaning > logo && descriptor > meaning, `${code}: logo, then meaning, then descriptor`);
	}
});

test("the hero headline is translated and has one h1", () => {
	assert.match(page(), /<h1 id="hero-title" class="display hero-title">Agents follow the process\. <em>Code makes sure\.<\/em><\/h1>/);
	assert.ok(page({ locale: "pt-BR" }).includes("<em>O código garante.</em>"));
	assert.ok(page({ locale: "es-ES" }).includes("<em>El código lo garantiza.</em>"));
	for (const { code } of LOCALES) assert.equal(page({ locale: code }).match(/<h1\b/g).length, 1, code);
});

test("without a release, install shows unpinned commands and no release line", () => {
	const install = section(page(), "install");
	assert.ok(install.includes("/plugin marketplace add farofinolabs/aria-orchestrator\n"));
	assert.ok(install.includes("/plugin install aria-orchestrator@aria"));
	assert.ok(!install.includes("Pinned to"));
	assert.ok(!install.includes("Pre-alpha"));
});

test("with a release, the marketplace command is pinned to its tag", () => {
	const install = section(page({ releases: [RELEASE] }), "install");
	assert.ok(install.includes("/plugin marketplace add farofinolabs/aria-orchestrator#v0.1.0"));
	assert.ok(install.includes("Pinned to the latest release, v0.1.0."));
});

test("install on the Overview: the two commands, a link to the full setup and a copy button holding them", () => {
	const install = section(page({ releases: [RELEASE] }), "install");
	assert.ok(install.includes("/plugin install aria-orchestrator@aria"));
	assert.ok(install.includes('href="/setup/"'));
	assert.ok(
		install.includes('data-copy="/plugin marketplace add farofinolabs/aria-orchestrator#v0.1.0\n/plugin install aria-orchestrator@aria"'),
	);
});

test("how it works: five named steps, translated", () => {
	const how = section(page(), "how");
	const names = [...how.matchAll(/<span class="display name">([^<]+)<\/span>/g)].map((match) => match[1]);
	assert.deepEqual(names, ["Spec", "Plan", "Approval", "Build", "Review"]);
	assert.ok(section(page({ locale: "pt-BR" }), "how").includes("Aprovação"));
	assert.ok(section(page({ locale: "es-ES" }), "how").includes("Aprobación"));
});

test("the page shows no plan status and no link to the plan", () => {
	const html = page();
	assert.ok(!html.includes('id="status"'));
	assert.ok(!html.includes("docs/plan"));
});

test("how it works comes before install, and install before releases", () => {
	const html = page();
	const order = ['id="how"', 'id="install"', 'id="releases"'].map((id) => html.indexOf(id));
	assert.ok(order.every((index) => index > 0));
	assert.deepEqual([...order].sort((x, y) => x - y), order);
});

test("releases: empty state, rows with a localized date, prerelease label", () => {
	assert.ok(section(page(), "releases").includes("No release yet."));
	const releases = section(page({ releases: [RELEASE, { ...RELEASE, tag: "v0.1.0-rc.1", prerelease: true }] }), "releases");
	assert.ok(releases.includes(`href="${RELEASE.url}"`));
	assert.ok(releases.includes("Dec 1, 2026"));
	assert.ok(releases.includes("pre-release"));
	assert.ok(section(page({ locale: "pt-BR", releases: [RELEASE] }), "releases").includes("1 de dez. de 2026"));
});

test("release text is escaped", () => {
	const html = page({ releases: [{ ...RELEASE, name: "<script>alert(1)</script>" }] });
	assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
	assert.ok(!html.includes("<script>alert(1)"));
});

test("html lang, hreflang alternates and canonical per locale", () => {
	const urls = { "en-US": "https://aria-orchestrator.dev/", "pt-BR": "https://aria-orchestrator.dev/pt-br/", "es-ES": "https://aria-orchestrator.dev/es/" };
	for (const { code } of LOCALES) {
		const html = page({ locale: code });
		assert.match(html, new RegExp(`<html lang="${code}"`));
		assert.ok(html.includes(`<link rel="canonical" href="${urls[code]}"/>`), code);
		assert.ok(html.includes(`<meta property="og:url" content="${urls[code]}"/>`), code);
		for (const [other, url] of Object.entries(urls)) {
			assert.ok(html.includes(`<link rel="alternate" hrefLang="${other}" href="${url}"/>`), `${code} → ${other}`);
		}
		assert.ok(html.includes('<link rel="alternate" hrefLang="x-default" href="https://aria-orchestrator.dev/"/>'));
	}
});

test("controls: language links mark the current page", () => {
	const html = page({ locale: "pt-BR" });
	const controls = html.match(/<nav class="controls"[\s\S]*?<\/nav>/)[0];
	assert.match(controls, /<a href="\/pt-br\/" hrefLang="pt-BR" lang="pt-BR" aria-current="page"[^>]*>PT<\/a>/);
	assert.match(controls, /<a href="\/" hrefLang="en-US" lang="en-US"[^>]*>EN<\/a>/);
	assert.match(controls, /<a href="\/es\/" hrefLang="es-ES" lang="es-ES"[^>]*>ES<\/a>/);
	assert.equal((controls.match(/aria-current/g) ?? []).length, 1);
});

test("exactly one inline script, in head, with no src, fetch or URL", () => {
	const html = page();
	const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
	assert.equal(scripts.length, 1);
	assert.equal(scripts[0][1].trim(), "");
	assert.doesNotMatch(scripts[0][2], /fetch|XMLHttpRequest|http/);
	assert.ok(html.indexOf("<script") < html.indexOf("</head>"));
	assert.match(scripts[0][2], /clipboard/);
});

test("no external origin except github.com and author-site links and the canonical domain", () => {
	const html = page({ releases: [RELEASE] });
	for (const [, attribute, url] of html.matchAll(/\b(src|href|srcSet|content)="(https?:\/\/[^"]+)"/g)) {
		const host = new URL(url).host;
		if (attribute === "href" && (host === "github.com" || host === "leandroaps.com.br")) continue;
		assert.equal(host, "aria-orchestrator.dev", `${attribute}="${url}"`);
	}
	assert.doesNotMatch(html, /fonts\.googleapis|api\.github\.com/);
});

test("footer has the author mark and the locale's text", () => {
	const footer = page({ locale: "es-ES" }).match(/<footer[\s\S]*<\/footer>/)[0];
	assert.match(footer, /<img src="\/author-mark\.png" srcSet="\/author-mark@2x\.png 2x" width="32" height="32" alt="" loading="lazy"/);
	const credit = footer.replace(/<!-- -->/g, "").replace(/<a href="https:\/\/leandroaps\.com\.br">([^<]*)<\/a>/, "$1");
	assert.ok(credit.includes("Diseñado y desarrollado con ❤️ por Leandro Aparecido de Siqueira. Todos los derechos reservados."));
	assert.ok(footer.includes('href="https://github.com/farofinolabs/aria-orchestrator"'));
});

test("the author's name in the footer links to the author's site", () => {
	for (const locale of ["en-US", "pt-BR", "es-ES"]) {
		const footer = page({ locale }).match(/<footer[\s\S]*<\/footer>/)[0];
		assert.ok(footer.includes('<a href="https://leandroaps.com.br">Leandro Aparecido de Siqueira</a>'), locale);
	}
});

test("preloads stay on the site: the logo and the first screen's fonts", () => {
	const preloads = [...page().matchAll(/<link rel="preload"[^>]*>/g)].map((match) => match[0]);
	assert.ok(preloads.includes('<link rel="preload" as="image" href="/aria-mark.svg"/>'));
	const fonts = preloads.filter((link) => link.includes('as="font"'));
	assert.equal(fonts.length, 3);
	for (const link of fonts) assert.match(link, /href="\/fonts\/[\w-]+\.woff2"/);
	assert.ok(!preloads.some((link) => link.includes("author-mark")));
});

test("provenance counts the hooks the plugin ships", () => {
	assert.match(section(page(), "made"), /<p class="display stat-value">4<\/p>/);
});

test("provenance shows the delivered specs and when the other repositories were counted", () => {
	const made = section(page(), "made");
	assert.match(made, /stat-value">47<\/p><p class="stat-label">specs delivered with ARIA</);
	assert.match(made, /stat-value">23<\/p>/);
	assert.ok(made.includes("counted on Dec 28, 2026."));
	for (const { code } of LOCALES) assert.ok(!section(page({ locale: code }), "made").includes("{date}"), code);
});

test("dark only: no theme toggle, one theme colour, colour-scheme dark", () => {
	const html = page();
	assert.ok(!html.includes("theme-toggle"));
	assert.equal(html.match(/<meta name="theme-color"/g).length, 1);
	assert.ok(html.includes('<meta name="color-scheme" content="dark"/>'));
	const css = readFileSync(join(import.meta.dirname, "..", "src", "styles.css"), "utf8");
	assert.doesNotMatch(css, /prefers-color-scheme|data-theme/);
});

test("fonts are self-hosted: every @font-face points at /fonts, and each file exists", () => {
	const css = readFileSync(join(import.meta.dirname, "..", "src", "styles.css"), "utf8");
	const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);
	assert.ok(urls.length >= 7);
	for (const url of urls) {
		assert.match(url, /^\/fonts\/[\w-]+\.woff2$/);
		assert.ok(existsSync(join(import.meta.dirname, "..", "public", url)), url);
	}
	assert.doesNotMatch(css, /@import|googleapis|gstatic/);
});
