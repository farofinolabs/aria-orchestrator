// Spec 0027 with the QA batches of spec 0032: what the run view says of dormant
// QA tasks (SEC-0027-F4 to F7). The summary is the shape `summaryCommand`
// returns for a run with a QA driver.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderRunMarkdown } from "../lib/experience/run-markdown.mjs";
import { renderRunStatus } from "../lib/experience/run-status.mjs";
import { buildRunView } from "../lib/experience/run-view.mjs";
import { loadStrings } from "../lib/experience/strings.mjs";
import { createTheme } from "../lib/experience/terminal.mjs";

const TERMINAL = { color: false, truecolor: false, unicode: true };
const contract = {
	nodes: [
		{ id: "T8", depends_on: [] },
		{ id: "T9", depends_on: ["T8"] },
		{ id: "T10", depends_on: ["T8", "T9"] },
	],
};

function rendered({ dormant, t8 = "completed" }) {
	const task = (id, owner, state) => ({ id, owner, agent_type: owner, state, reasons: [] });
	const summary = {
		run_id: "20261230T000000Z-abcdef",
		spec: "0001-example",
		state: "running",
		plan_digest: "0".repeat(64),
		approval: { valid: true, recorded: true, reasons: [] },
		tasks: [task("T8", "test", t8), task("T10", "frontend", "pending")],
		...(dormant ? { dormant } : {}),
		last_failure: null,
		next: "next step",
	};
	const view = buildRunView(summary, { contract, strings: loadStrings("en"), root: "/nowhere" });
	const theme = createTheme({ ...TERMINAL, icons: "unicode" });
	return {
		text: renderRunStatus(view, { summary, theme, icons: "unicode", terminal: TERMINAL, runDir: "x" }).join("\n"),
		markdown: renderRunMarkdown(view, { theme, icons: "unicode" }).join("\n"),
	};
}

test("SEC-0027-F4: a task does not wait for a dormant dependency", () => {
	const { text, markdown } = rendered({ dormant: ["T9"] });
	assert.doesNotMatch(text, /waits for/);
	assert.doesNotMatch(markdown, /waits for/);
});

test("SEC-0027-F4: it still waits for an unfinished dependency of the batch", () => {
	const { text, markdown } = rendered({ dormant: ["T9"], t8: "running" });
	assert.match(text, /T10 {2}waits for T8$/m);
	assert.match(markdown, /`T10` waits for `T8`$/m);
});

test("SEC-0027-F5: both views name the dormant QA tasks", () => {
	const { text, markdown } = rendered({ dormant: ["T9", "T11"] });
	assert.match(text, /^Dormant QA tasks: T9, T11\.$/m);
	assert.match(markdown, /^Dormant QA tasks: `T9`, `T11`\.$/m);
});

test("SEC-0027-F5: without a dormant task neither view has the line", () => {
	for (const dormant of [undefined, []]) {
		const { text, markdown } = rendered({ dormant });
		assert.doesNotMatch(text + markdown, /Dormant/);
	}
});

test("SEC-0027-F6: the ids of the dormant tasks print escaped", () => {
	const { text, markdown } = rendered({ dormant: ["T9\u001b[31m"] });
	assert.doesNotMatch(text + markdown, /\u001b/);
	assert.match(text, /Dormant QA tasks: T9/);
});

test("SEC-0027-F7: the qa agent's handoff line gives only the round and its result", () => {
	const skill = readFileSync(new URL("../skills/orchestrate/SKILL.md", import.meta.url), "utf8");
	const presentation = skill.split("\n## Presentation\n")[1].split("\n## ")[0].replace(/\s+/g, " ");
	assert.match(presentation, /`qa` agent[^.]*only the round and its result/);
});
