// Entry of the SSR build: render({ locale, releases, tokens }) returns
// the full HTML document for one language.

import { renderToStaticMarkup } from "react-dom/server";
import enUS from "./locales/en-US.json";
import esES from "./locales/es-ES.json";
import ptBR from "./locales/pt-BR.json";
import { Page, PAGES, SKILLS_HEADINGS } from "./Page.jsx";
import css from "./styles.css?raw";
import clientScript from "./script.js?raw";

export { PAGES };

// Preloaded: the faces the first screen paints with. The rest load on use.
const FONTS = ["playfair-display-latin-400-normal", "playfair-display-latin-400-italic", "geist-latin-400-normal"];
export const ORIGIN = "https://aria-orchestrator.dev";

export const LOCALES = [
	{ code: "en-US", path: "/", short: "EN", name: "English", og: "en_US" },
	{ code: "pt-BR", path: "/pt-br/", short: "PT", name: "Português (Brasil)", og: "pt_BR" },
	{ code: "es-ES", path: "/es/", short: "ES", name: "Español", og: "es_ES" },
];

const STRINGS = { "en-US": enUS, "pt-BR": ptBR, "es-ES": esES };

function tokenStyles(tokens) {
	const vars = Object.entries(tokens).map(([name, value]) => `--brand-${name}: ${value};`);
	return `:root { ${vars.join(" ")} }\n${css}`;
}

function Head({ current, page, t, tokens }) {
	const overview = page.id === "overview";
	const url = `${ORIGIN}${overview ? current.path : page.path}`;
	const title = overview ? t.title : `${page.title} — ARIA`;
	const description = overview ? t.description : page.lede;
	return (
		<head>
			<meta charSet="utf-8" />
			<meta name="viewport" content="width=device-width, initial-scale=1" />
			<title>{title}</title>
			<meta name="description" content={description} />
			<meta name="theme-color" content={tokens.midnight} />
			<meta name="color-scheme" content="dark" />
			{FONTS.map((font) => (
				<link key={font} rel="preload" as="font" type="font/woff2" href={`/fonts/${font}.woff2`} crossOrigin="anonymous" />
			))}
			<link rel="canonical" href={url} />
			{overview
				? LOCALES.map(({ code, path }) => (
						<link key={code} rel="alternate" hrefLang={code} href={`${ORIGIN}${path}`} />
					))
				: null}
			{overview ? <link rel="alternate" hrefLang="x-default" href={`${ORIGIN}/`} /> : null}
			<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
			<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
			<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
			<link rel="manifest" href="/site.webmanifest" />
			<meta property="og:type" content="website" />
			<meta property="og:url" content={url} />
			<meta property="og:title" content={title} />
			<meta property="og:description" content={description} />
			<meta property="og:locale" content={current.og} />
			<meta property="og:image" content={`${ORIGIN}/og-image.png`} />
			<meta property="og:image:width" content="1200" />
			<meta property="og:image:height" content="630" />
			<meta property="og:image:alt" content="The ARIA monogram on a midnight background" />
			<meta name="twitter:card" content="summary_large_image" />
			<style dangerouslySetInnerHTML={{ __html: tokenStyles(tokens) }} />
			<script dangerouslySetInnerHTML={{ __html: clientScript }} />
		</head>
	);
}

// page: an entry of PAGES (default: the Overview). The English-only pages
// render in en-US whatever locale is asked.
export function render({ locale, releases, tokens, page = PAGES[0], content, plugin, delivered, icons }) {
	const lang = page.id === "overview" ? locale : "en-US";
	const current = LOCALES.find((entry) => entry.code === lang);
	if (!current) throw new Error(`unknown locale "${locale}"`);
	const t = STRINGS[lang];
	const headings =
		page.id === "overview" ? [] : page.id === "skills" ? SKILLS_HEADINGS : content.headings;
	const markup = renderToStaticMarkup(
		<html lang={lang}>
			<Head current={current} page={page} t={t} tokens={tokens} />
			<body>
				<Page
					page={page}
					locale={lang}
					locales={LOCALES}
					t={t}
					releases={releases}
					content={content}
					plugin={plugin}
					delivered={delivered}
					icons={icons}
					headings={headings}
					overviewPath={current.path}
				/>
			</body>
		</html>,
	);
	return `<!doctype html>\n${markup}\n`;
}
