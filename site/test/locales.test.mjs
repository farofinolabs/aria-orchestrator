import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative) => JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8"));
const LOCALES = ["en-US", "pt-BR", "es-ES"];
const strings = Object.fromEntries(LOCALES.map((code) => [code, read(`../src/locales/${code}.json`)]));

// Every leaf key, as a dotted path.
function keys(object, prefix = "") {
	return Object.entries(object).flatMap(([key, value]) =>
		typeof value === "object" ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`],
	);
}

test("every locale has exactly the en-US keys, none empty", () => {
	const reference = keys(strings["en-US"]).sort();
	for (const code of LOCALES) {
		assert.deepEqual(keys(strings[code]).sort(), reference, code);
		for (const key of reference) {
			const value = key.split(".").reduce((node, part) => node[part], strings[code]);
			assert.ok(typeof value === "string" && value.trim().length > 0, `${code}: ${key} is empty`);
		}
	}
});

test("how it works has the same five steps in every locale", () => {
	for (const code of LOCALES) assert.equal(strings[code].how.steps.length, 5, code);
});

test("why ARIA has the same five rules in every locale", () => {
	for (const code of LOCALES) assert.equal(strings[code].why.rules.length, 5, code);
});

test("the docs cards name the five doc pages in every locale", () => {
	for (const code of LOCALES) assert.equal(strings[code].docs.items.length, 5, code);
});

test("footer texts are the owner's exact copy", () => {
	assert.equal(
		strings["en-US"].footer.author,
		"Designed and built with ❤️ by Leandro Aparecido de Siqueira. All rights reserved.",
	);
	assert.equal(
		strings["pt-BR"].footer.author,
		"Projetado e desenvolvido com ❤️ por Leandro Aparecido de Siqueira. Todos os direitos reservados.",
	);
	assert.equal(
		strings["es-ES"].footer.author,
		"Diseñado y desarrollado con ❤️ por Leandro Aparecido de Siqueira. Todos los derechos reservados.",
	);
});

test("fixed English copy from the spec", () => {
	const en = strings["en-US"];
	assert.equal(en.install.latest, "Pinned to the latest release, {tag}.");
	assert.equal(en.releases.empty, "No release yet.");
});
