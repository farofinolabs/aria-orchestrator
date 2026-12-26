// Spec 0001, R5.4: the release commands and their config are documented.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const read = (name) => readFileSync(join(import.meta.dirname, "..", name), "utf8");

test("R5.4: README.md documents the three commands and the release keys with their defaults", () => {
	const readme = read("README.md");
	for (const command of ["aria release check", "aria release prepare <version>", "aria release notes <version>"]) {
		assert.ok(readme.includes(command), `README.md: expected "${command}", not found`);
	}
	// Each key with its default in the same block (paragraph, list or table).
	const blocks = readme.split(/\n\s*\n/);
	const defaults = {
		"release.versionFiles": /\[\s*"package\.json"\s*\]/,
		"release.changelog": /CHANGELOG\.md/,
		"release.tagPrefix": /`"?v"?`|"v"/,
	};
	for (const [key, value] of Object.entries(defaults)) {
		const naming = blocks.filter((block) => block.includes(key));
		assert.ok(naming.length > 0, `README.md: expected "${key}", not found`);
		assert.ok(
			naming.some((block) => value.test(block)),
			`README.md: expected the default ${value} beside "${key}", got:\n${naming.join("\n---\n")}`,
		);
	}
});

test("R5.4: CHANGELOG.md has an entry naming `aria release`", () => {
	// An entry is a list item with its continuation lines; the section heading
	// it sits under changes at close-out.
	const entries = read("CHANGELOG.md")
		.split(/\n(?=- |#|\n)/)
		.filter((chunk) => chunk.startsWith("- "));
	const naming = entries.filter((entry) => /\baria release\b/.test(entry));
	assert.ok(naming.length > 0, `CHANGELOG.md: expected an entry naming "aria release", found none in ${entries.length} entries`);
});
