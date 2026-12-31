// Spec 0027: the icon set (R1) and the locale strings (R6.1, R6.3). Each test
// names the R#.# it proves.
//
// Contracts the implementation follows (design.md §1 names the first two):
// - `resolveIconSet({ config, env, terminal })` returns "unicode", "nerd" or
//   "ascii";
// - `createTheme({ color, truecolor, unicode, icons })` has `symbol(status)`
//   and `icon(key)`;
// - `loadStrings(locale, { experience })` in lib/experience/strings.mjs returns
//   `{ steps, words }`; the optional `experience` object stands in for the one
//   of the locale file, and every key it lacks comes from `en`.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { aria } from "./helpers/run-cli.mjs";
import { CONFIG, workspace, writeFile } from "./helpers/workspace.mjs";

for (const key of ["NO_COLOR", "FORCE_COLOR", "ARIA_ICONS", "COLORTERM"]) delete process.env[key];

const REPO = fileURLToPath(new URL("../", import.meta.url));
const readJson = (relative) => JSON.parse(readFileSync(join(REPO, relative), "utf8"));
const terminalModule = () => import("../lib/experience/terminal.mjs");

async function resolver() {
	const { resolveIconSet } = await terminalModule();
	assert.equal(typeof resolveIconSet, "function", "lib/experience/terminal.mjs must export resolveIconSet");
	return resolveIconSet;
}

const configWith = (icons) => (icons === undefined ? {} : { display: { icons } });

// --- R1.2, R1.4, R1.5 -----------------------------------------------------------

// The six rows of the R1 table: display.icons, ARIA_ICONS, Unicode, icon set.
const TABLE = [
	[undefined, undefined, true, "unicode"],
	["nerd", undefined, true, "nerd"],
	["nerd", "ascii", true, "ascii"],
	["unicode", "nerd", true, "nerd"],
	["nerd", "bogus", true, "nerd"],
	["nerd", undefined, false, "ascii"],
];

for (const [icons, override, unicode, expected] of TABLE) {
	test(`R1.2, R1.4, R1.5: display.icons ${icons ?? "(absent)"}, ARIA_ICONS ${override ?? "(unset)"}, unicode ${unicode} gives ${expected}`, async () => {
		const resolveIconSet = await resolver();
		const env = override === undefined ? {} : { ARIA_ICONS: override };
		const got = resolveIconSet({ config: configWith(icons), env, terminal: { unicode } });
		assert.equal(got, expected, `expected ${expected}, got ${got}`);
	});
}

test("R1.4: only the exact values of ARIA_ICONS override; anything else is ignored", async () => {
	const resolveIconSet = await resolver();
	const of = (config, value) => resolveIconSet({ config, env: { ARIA_ICONS: value }, terminal: { unicode: true } });
	for (const value of ["", "NERD", "Ascii", " nerd", "nerd ", "1", "toString"]) {
		assert.equal(of(configWith("ascii"), value), "ascii", `ARIA_ICONS=${JSON.stringify(value)} over display.icons ascii`);
		assert.equal(of({}, value), "unicode", `ARIA_ICONS=${JSON.stringify(value)} without display.icons`);
	}
	assert.equal(of({}, "nerd"), "nerd");
	assert.equal(of({}, "ascii"), "ascii");
	assert.equal(of(configWith("nerd"), "unicode"), "unicode");
});

test("R1.5: without Unicode the set is ascii whatever display.icons and ARIA_ICONS say", async () => {
	const resolveIconSet = await resolver();
	for (const icons of [undefined, "unicode", "nerd", "ascii"]) {
		for (const override of ["unicode", "nerd", "ascii"]) {
			const got = resolveIconSet({ config: configWith(icons), env: { ARIA_ICONS: override }, terminal: { unicode: false } });
			assert.equal(got, "ascii", `display.icons ${icons}, ARIA_ICONS ${override}: got ${got}`);
		}
	}
});

test("R1.2: a config may omit display.icons or give any of the three values", (t) => {
	for (const icons of [undefined, "unicode", "nerd", "ascii"]) {
		const root = workspace(t, { config: { ...CONFIG, ...configWith(icons) } });
		const result = aria(["validate", "config"], { cwd: root });
		assert.equal(result.code, 0, `display.icons ${icons}: expected exit 0, got ${result.code}: ${result.stdout}${result.stderr}`);
	}
	const schema = readJson("schema/aria.config.schema.json");
	assert.deepEqual(
		schema.properties.display?.properties?.icons?.enum,
		["unicode", "nerd", "ascii"],
		"the schema must declare display.icons with the three values",
	);
});

// --- R1.3 -------------------------------------------------------------------------

test("R1.3: another display.icons value fails validate config, naming the key and the three values", (t) => {
	for (const icons of ["big", "Nerd", "", 3]) {
		const root = workspace(t, { config: { ...CONFIG, ...configWith(icons) } });
		const result = aria(["validate", "config"], { cwd: root });
		const output = `${result.stdout}\n${result.stderr}`;
		assert.notEqual(result.code, 0, `display.icons ${JSON.stringify(icons)}: expected a non-zero exit, got 0: ${output}`);
		for (const word of [/display\.icons/, /\bunicode\b/, /\bnerd\b/, /\bascii\b/]) {
			assert.match(output, word, `display.icons ${JSON.stringify(icons)}: the message must match ${word}`);
		}
	}
});

// --- R1.6 -------------------------------------------------------------------------

test("R1.6: the theme reads status glyphs and section icons from the token field of the set", async () => {
	const { createTheme, STATUS_NAMES } = await terminalModule();
	const tokens = readJson("assets/brand/brand-tokens.json");
	const field = { unicode: "symbol", nerd: "nerd", ascii: "ascii" };
	for (const [icons, key] of Object.entries(field)) {
		const theme = createTheme({ color: false, truecolor: false, unicode: true, icons });
		for (const name of STATUS_NAMES) {
			assert.equal(theme.symbol(name), tokens.status[name][key], `${icons} set, status ${name}`);
		}
		for (const name of Object.keys(tokens.icon)) {
			assert.equal(typeof theme.icon, "function", "the theme must have icon(key)");
			assert.equal(theme.icon(name), tokens.icon[name][key], `${icons} set, icon ${name}`);
		}
	}
});

// --- R6.1, R6.3 -------------------------------------------------------------------

function keyPaths(object, prefix = "") {
	return Object.entries(object).flatMap(([key, value]) =>
		typeof value === "object" && value !== null ? keyPaths(value, `${prefix}${key}.`) : [`${prefix}${key}`],
	);
}

const experienceOf = (locale) => {
	const { experience } = readJson(`locales/${locale}.json`);
	assert.ok(experience, `locales/${locale}.json has no experience object`);
	return experience;
};

const WORDS = [
	"step",
	"of",
	"progress",
	"agents",
	"skills",
	"waitsFor",
	"approvalPending",
	"noActiveRun",
	"decisionNeeded",
	"failed",
	"cancelled",
	// Amended: the words of R8, R10 and R11.
	"completed",
	"stopped",
	"exitCode",
	"question",
	"questions",
	"activity",
	"accepted",
	"refused",
	"inProgress",
	"canStart",
	"awaitingApproval",
	// The names of the R8.10 groups.
	"groupTerminal",
	"groupFile",
	"groupSearch",
	"groupAgent",
	"groupWeb",
];

// The `en` strings the requirements give.
const ENGLISH = {
	completed: "completed",
	stopped: "stopped",
	exitCode: "exit code",
	question: "question",
	questions: "questions",
	activity: "Activity",
	accepted: "accepted",
	refused: "refused",
	inProgress: "in progress",
	canStart: "can start",
	awaitingApproval: "awaiting approval",
};

test("R6.1: both locales hold the twelve step names and the words, under the same key paths", () => {
	const en = experienceOf("en");
	const pt = experienceOf("pt-BR");
	assert.deepEqual(keyPaths(pt).sort(), keyPaths(en).sort(), "en and pt-BR experience key paths differ");
	const wanted = [
		...Array.from({ length: 12 }, (_, index) => `steps.${index + 1}`),
		...WORDS.map((word) => `words.${word}`),
	];
	for (const [locale, experience] of [["en", en], ["pt-BR", pt]]) {
		const paths = new Set(keyPaths(experience));
		for (const path of wanted) assert.ok(paths.has(path), `${locale}: experience.${path} is missing`);
		for (const path of keyPaths(experience)) {
			const value = path.split(".").reduce((node, key) => node[key], experience);
			assert.ok(typeof value === "string" && value.trim() !== "", `${locale}: experience.${path} is empty`);
		}
	}
	assert.equal(en.steps["4"], "Plan and approval");
	assert.equal(pt.steps["4"], "Plano e aprovação");
	assert.equal(en.words.approvalPending, "approval pending");
	assert.equal(en.words.noActiveRun, "no active run");
	assert.equal(en.words.waitsFor, "waits for");
	assert.equal(en.words.skills, "Skills (declared)");
	assert.equal(pt.words.step, "Etapa");
	assert.equal(pt.words.of, "de");
	assert.equal(pt.words.failed, "falhou");
	assert.equal(pt.words.cancelled, "cancelado");
});

test("R6.1: the words of R8, R10 and R11 are English in en and translated in pt-BR", () => {
	const en = experienceOf("en").words;
	const pt = experienceOf("pt-BR").words;
	for (const [key, text] of Object.entries(ENGLISH)) {
		assert.equal(en[key], text, `en experience.words.${key}`);
		assert.notEqual(pt[key], en[key], `pt-BR experience.words.${key} is not translated`);
	}
	const groups = WORDS.filter((key) => key.startsWith("group"));
	for (const locale of [en, pt]) {
		assert.equal(new Set(groups.map((key) => locale[key])).size, groups.length, "each group has a name of its own");
	}
});

// SEC-0027-P20: the release question is read word for word, so it is pinned
// here as the approval question already is.
const RELEASE = {
	en: {
		header: "Release",
		question: "Publish release {version} at commit {prefix}?",
		yes: "Yes, publish {version}",
		yesDescription: "Records the approval to publish this version at this commit.",
		no: "No",
		noDescription: "No release approval is recorded.",
	},
	"pt-BR": {
		header: "Publicação",
		question: "Publicar a versão {version} no commit {prefix}?",
		yes: "Sim, publicar {version}",
		yesDescription: "Registra a aprovação para publicar esta versão neste commit.",
		no: "Não",
		noDescription: "Nenhuma aprovação de publicação é registrada.",
	},
};

test("R6.1: the whole release object of both locales is unchanged", () => {
	for (const [locale, release] of Object.entries(RELEASE)) {
		assert.deepEqual(readJson(`locales/${locale}.json`).release, release, `locales/${locale}.json release`);
	}
});

test("R6.3: a key missing from the chosen locale comes from en, key by key", async () => {
	const { loadStrings } = await import("../lib/experience/strings.mjs");
	const en = experienceOf("en");
	const pt = experienceOf("pt-BR");
	assert.equal(loadStrings("pt-BR").steps["4"], pt.steps["4"], "a present pt-BR key keeps its pt-BR string");

	const partial = structuredClone(pt);
	delete partial.words.waitsFor;
	delete partial.steps["7"];
	const strings = loadStrings("pt-BR", { experience: partial });
	assert.equal(strings.words.waitsFor, en.words.waitsFor, "missing words.waitsFor must be the en string");
	assert.equal(strings.steps["7"], en.steps["7"], "missing steps.7 must be the en string");
	assert.equal(strings.words.step, pt.words.step, "the other words stay pt-BR");
	assert.equal(strings.steps["4"], pt.steps["4"], "the other steps stay pt-BR");
});

test("R6.3: validate contracts reports a missing locale key with the locale and the key path", (t) => {
	// A plugin copy: the manifest and the locales, nothing else.
	const copy = realpathSync(mkdtempSync(join(tmpdir(), "aria-locales-")));
	t.after(() => rmSync(copy, { recursive: true, force: true }));
	writeFile(copy, ".claude-plugin/plugin.json", '{ "name": "demo" }\n');
	cpSync(join(REPO, "locales"), join(copy, "locales"), { recursive: true });
	const validate = () => {
		const result = aria(["validate", "contracts"], { cwd: copy, pluginRoot: copy });
		return { code: result.code, output: `${result.stdout}\n${result.stderr}` };
	};
	const complete = validate();
	assert.equal(complete.code, 0, `complete locales: expected no finding, got ${complete.output}`);

	const path = join(copy, "locales", "pt-BR.json");
	const pt = JSON.parse(readFileSync(path, "utf8"));
	assert.ok(pt.experience, "locales/pt-BR.json has no experience object");
	delete pt.experience.words.waitsFor;
	writeFile(copy, "locales/pt-BR.json", `${JSON.stringify(pt, null, 2)}\n`);
	const missing = validate();
	assert.equal(missing.code, 1, `a missing key: expected exit 1, got ${missing.code}: ${missing.output}`);
	assert.match(missing.output, /pt-BR/, "the finding must name the locale");
	assert.match(missing.output, /words\.waitsFor/, "the finding must name the key path");
});
