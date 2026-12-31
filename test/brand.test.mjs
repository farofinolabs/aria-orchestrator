import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const path = (relative) => new URL(`../${relative}`, import.meta.url);
const read = (relative) => readFileSync(path(relative));
const tokens = JSON.parse(read("assets/brand/brand-tokens.json"));
const plugin = JSON.parse(read(".claude-plugin/plugin.json"));

// Width and height from the PNG IHDR chunk.
function pngSize(relative) {
	const bytes = read(relative);
	assert.equal(bytes.subarray(1, 4).toString(), "PNG", `${relative} is not a PNG`);
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const HEX = /^#[0-9A-F]{6}$/;

test("brand colours and status colours are hex values", () => {
	for (const [name, { value }] of Object.entries({ ...tokens.color, ...tokens.status })) {
		assert.match(value, HEX, name);
	}
	assert.equal(tokens.color.midnight.value, "#0B1020");
	assert.equal(tokens.color.violet.value, "#7C3AED");
	assert.equal(tokens.color.lavender.value, "#A78BFA");
	assert.equal(tokens.color.cyan.value, "#22D3EE");
	assert.equal(tokens.color.snow.value, "#F8FAFC");
});

test("every status has a symbol and an ASCII fallback", () => {
	for (const state of [
		"success",
		"warning",
		"error",
		"info",
		"pending",
		"running",
		"awaiting_approval",
		"skipped",
		"blocked",
	]) {
		const entry = tokens.status[state];
		assert.ok(entry, `status ${state} missing`);
		assert.ok(entry.symbol.length > 0);
		assert.match(entry.ascii, /^[\x20-\x7E]+$/, `${state} ASCII fallback`);
	}
});

// Spec 0027, R1.1.
const PRIVATE_USE = /^[\uE000-\uF8FF]$/;

test("R1.1: every status has a one-character nerd glyph from the Private Use Area", () => {
	for (const [name, entry] of Object.entries(tokens.status)) {
		assert.match(
			String(entry.nerd),
			PRIVATE_USE,
			`status ${name}: expected one character in U+E000-U+F8FF, got ${JSON.stringify(entry.nerd)}`,
		);
	}
});

// Amended: the icons of the amendment, as the table of design.md §2 gives them.
const ICONS = {
	aria: ["◆", "◆", "", "violet"],
	step: ["◆", "\uF0AE", ">>", "cyan"],
	progress: ["≡", "\uF080", "%", "lavender"],
	agents: ["◉", "\uF0C0", "@", "cyan"],
	skills: ["◈", "\uF0AD", "+", "cyan"],
	decision: ["◆", "\uF059", "[?]", "warning"],
	activity: ["◌", "\uF017", "~", "cyan"],
	message: ["•", "\uF075", "-", "muted"],
	terminal: ["❯", "\uF120", "$", "cyan"],
	file: ["◇", "\uF15B", "=", "cyan"],
	search: ["◎", "\uF002", "/", "cyan"],
	agent: ["◉", "\uF0C0", "@", "cyan"],
	web: ["◈", "\uF0AC", "^", "cyan"],
};

test("R1.1: icon has the thirteen keys, each with symbol, nerd, ascii and a color that names a token", () => {
	assert.deepEqual(Object.keys(tokens.icon ?? {}).sort(), Object.keys(ICONS).sort(), "the keys of icon");
	for (const [name, entry] of Object.entries(tokens.icon)) {
		for (const field of ["symbol", "nerd", "ascii"]) {
			assert.equal(typeof entry[field], "string", `icon ${name}.${field}: got ${JSON.stringify(entry[field])}`);
			if (!(name === "aria" && field === "ascii")) assert.notEqual(entry[field], "", `icon ${name}.${field} is empty`);
		}
		assert.ok(
			Object.hasOwn(tokens.color, entry.color) || Object.hasOwn(tokens.status, entry.color),
			`icon ${name}.color must name an entry of color or status, got ${JSON.stringify(entry.color)}`,
		);
		if (name !== "aria") assert.match(entry.nerd, PRIVATE_USE, `icon ${name}.nerd: got ${JSON.stringify(entry.nerd)}`);
		assert.match(entry.ascii, /^[\x20-\x7E]*$/, `icon ${name}.ascii must be ASCII`);
	}
	assert.equal(tokens.icon.aria.nerd, "◆", "icon.aria.nerd is the brand's own mark");
	assert.equal(tokens.icon.aria.ascii, "", "only aria keeps an empty ascii");
});

test("R1.1, R12.1: every icon holds the glyphs and the colour of the design's table", () => {
	for (const [name, [symbol, nerd, ascii, color]] of Object.entries(ICONS)) {
		assert.deepEqual(tokens.icon?.[name], { symbol, nerd, ascii, color }, `icon ${name}`);
	}
});

test("R12.2: Muted is the colour only of pending, skipped and a message with no mark", () => {
	const muted = tokens.color.muted.value;
	const isMuted = (name) => (tokens.color[name] ?? tokens.status[name])?.value === muted;
	const icons = Object.entries(tokens.icon).filter(([, entry]) => isMuted(entry.color));
	assert.deepEqual(icons.map(([name]) => name), ["message"], "the icons drawn in Muted");
	const statuses = Object.entries(tokens.status).filter(([, entry]) => entry.value === muted);
	assert.deepEqual(statuses.map(([name]) => name).sort(), ["pending", "skipped"], "the statuses drawn in Muted");
});

test("logo files referenced by the tokens exist", () => {
	for (const file of [tokens.logo.source, tokens.logo.vector, tokens.logo.mark]) {
		assert.ok(existsSync(path(file)), file);
	}
});

test("the SVG logos carry no script or external reference", () => {
	for (const file of ["assets/brand/aria-icon.svg", "assets/brand/aria-mark.svg"]) {
		const svg = read(file).toString();
		assert.doesNotMatch(svg, /<script|<foreignObject|<image|\son[a-z]+=|href=/i, file);
	}
});

test("the approved logo is a square PNG usable as avatar and plugin icon", () => {
	const { width, height } = pngSize(plugin.icon);
	assert.equal(plugin.icon, tokens.logo.source);
	assert.equal(width, height);
	assert.ok(width >= 512 && width <= 2048, "plugin icon must be 512–2048 px");
	assert.ok(statSync(path(plugin.icon)).size < 1024 * 1024, "avatar must stay under 1 MB");
});

test("site copies of the logo match their sources (the page itself is tested in site/)", () => {
	assert.deepEqual(read("site/public/aria-mark.svg"), read("assets/brand/aria-mark.svg"));
	assert.deepEqual(read("site/public/favicon.svg"), read("assets/brand/aria-icon.svg"));
});

test("site raster icons have the declared sizes", () => {
	assert.deepEqual(pngSize("site/public/favicon-32.png"), { width: 32, height: 32 });
	assert.deepEqual(pngSize("site/public/apple-touch-icon.png"), { width: 180, height: 180 });
	assert.deepEqual(pngSize("site/public/icon-192.png"), { width: 192, height: 192 });
	assert.deepEqual(pngSize("site/public/icon-512.png"), { width: 512, height: 512 });
	assert.deepEqual(pngSize("site/public/og-image.png"), { width: 1200, height: 630 });
});
