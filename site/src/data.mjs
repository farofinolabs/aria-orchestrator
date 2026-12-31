// Data the page is built from. Everything here runs at build time, in Node;
// nothing reaches the browser.

import { readFileSync } from "node:fs";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// Colours from assets/brand/brand-tokens.json, the brand's single source.
export function loadTokens(path) {
	const { color } = readJson(path);
	return {
		midnight: color.midnight.value,
		snow: color.snow.value,
		violet: color.violet.value,
		lavender: color.lavender.value,
		muted: color.muted.value,
	};
}

// Every status and section icon of the brand tokens, with its meaning from
// content/icons.json. An icon with no meaning, or a meaning with no icon,
// stops the build, so the page never misses one.
export function loadIcons(path, meanings) {
	const { color, status, icon } = readJson(path);
	const rows = [
		...Object.entries(status).map(([name, entry]) => [`status.${name}`, entry, entry.value]),
		...Object.entries(icon).map(([name, entry]) => [`icon.${name}`, entry, (color[entry.color] ?? status[entry.color])?.value]),
	];
	const known = new Set(rows.map(([id]) => id));
	for (const id of Object.keys(meanings)) {
		if (!known.has(id)) throw new Error(`icons.json names "${id}", which the brand tokens do not have`);
	}
	return rows.map(([id, entry, value]) => {
		if (!meanings[id]) throw new Error(`icons.json has no meaning for "${id}"`);
		if (!/^#[0-9A-F]{6}$/i.test(value ?? "")) throw new Error(`"${id}" has no colour`);
		const code = entry.nerd.codePointAt(0);
		const isPrivate = code >= 0xe000 && code <= 0xf8ff;
		return {
			id,
			symbol: entry.symbol,
			ascii: entry.ascii,
			nerd: isPrivate ? `U+${code.toString(16).toUpperCase()}` : entry.nerd,
			color: value,
			meaning: meanings[id],
		};
	});
}

const MAX_RELEASES = 5;

// GitHub release objects → the rows the page shows: no drafts, newest
// first, at most five.
export function normalizeReleases(raw) {
	return raw
		.filter((release) => !release.draft && release.published_at)
		.sort((a, b) => b.published_at.localeCompare(a.published_at))
		.slice(0, MAX_RELEASES)
		.map((release) => ({
			tag: release.tag_name,
			name: release.name || release.tag_name,
			date: release.published_at.slice(0, 10),
			url: release.html_url,
			prerelease: Boolean(release.prerelease),
		}));
}

// Releases from the GitHub API. A deploy (`required`) fails rather than
// publish an empty list when the call fails; a local build without a token
// warns and shows none.
export async function fetchReleases({ repo, token, required, fetchImpl = fetch }) {
	if (!token) {
		if (required) throw new Error("fetching releases needs a GitHub token (GITHUB_TOKEN)");
		console.warn("No GITHUB_TOKEN: building without releases.");
		return [];
	}
	const url = `https://api.github.com/repos/${repo}/releases?per_page=20`;
	const response = await fetchImpl(url, {
		headers: {
			Accept: "application/vnd.github+json",
			"User-Agent": "aria-site-build",
			Authorization: `Bearer ${token}`,
		},
	});
	if (!response.ok) throw new Error(`GitHub releases request failed: HTTP ${response.status}`);
	return normalizeReleases(await response.json());
}
