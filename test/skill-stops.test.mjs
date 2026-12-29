// Spec 0030: what the `orchestrate` skill tells the Lead after a stop (R5.2)
// and about the ignored approvals (R1.10). Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const skill = () => readFileSync(new URL("../skills/orchestrate/SKILL.md", import.meta.url), "utf8");

// The paragraphs of the `## Workflows` section that say when to use the manual
// protocol, each on one line, so that wrapping changes nothing.
function fallback() {
	const body = skill();
	const at = body.search(/^## Workflows\s*$/m);
	assert.ok(at >= 0, "the skill has no `## Workflows` section");
	const rest = body.slice(at + 3);
	const end = rest.search(/^## /m);
	const paragraphs = (end < 0 ? rest : rest.slice(0, end)).split(/\n\s*\n/).map((paragraph) => paragraph.replace(/\s+/g, " "));
	const found = paragraphs.filter((paragraph) => /manual protocol/i.test(paragraph));
	assert.ok(found.length > 0, "no paragraph of `## Workflows` names the manual protocol");
	return found.join(" ");
}

test("R5.2: the manual protocol is only for a missing Workflow tool or a diagnosis that names a missing runtime capability", () => {
	const text = fallback();
	for (const pattern of [/\bonly\b/i, /not offered/i, /diagnosis/i, /runtime/i, /capabilit/i]) {
		assert.match(text, pattern, `expected ${pattern}, observed: ${text}`);
	}
});

test("R5.2: for any other diagnosis the Lead does what the text says", () => {
	const text = fallback();
	const other = text
		.split(/(?<=[.!?])\s+(?=[A-Z`*(])/)
		.find((sentence) => /\b(other|otherwise|else)\b/i.test(sentence) && /\b(do|follow)\b[^.]*\b(says|say|text|told|instruct\w*|it)\b/i.test(sentence));
	assert.ok(other, `expected a sentence that says to do what any other diagnosis says, observed: ${text}`);
});

test("R1.10: the Lead reads registry_ignored with aria status --json and shows it to the owner before aria-review or run close", () => {
	const body = skill().replace(/\s+/g, " ");
	const at = body.indexOf("registry_ignored");
	assert.ok(at >= 0, "the skill does not name registry_ignored");
	const around = body.slice(Math.max(0, at - 500), at + 500);
	assert.match(around, /aria status [^`]*--json/, `observed: ${around}`);
	assert.match(around, /\bshows?\b[^.]*\bowner\b/i, `observed: ${around}`);
	assert.match(around, /before[^.]*aria-review/i, `observed: ${around}`);
	assert.match(around, /before[^.]*run close/i, `observed: ${around}`);
});
