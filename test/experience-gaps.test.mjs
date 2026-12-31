// Spec 0027, T19: what T15 found no test noticing. R3.10, one case for each
// escapeControl call, and R2.9, the two sentences of the setup skill's status
// line step.
//
// Locale words come from the plugin's own `locales/`, so those cases run the
// real command from a copy of the plugin with one string changed. The run's
// state, spec and id, the task ids and the fields of the last failure are
// validated before `aria status` reads them from disk, so those cases give
// `buildRunView` the value and render it with the real renderers.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderRunMarkdown } from "../lib/experience/run-markdown.mjs";
import { renderRunStatus } from "../lib/experience/run-status.mjs";
import { buildRunView } from "../lib/experience/run-view.mjs";
import { loadStrings } from "../lib/experience/strings.mjs";
import { createTheme } from "../lib/experience/terminal.mjs";
import { create, run } from "./helpers/run-cli.mjs";
import { workspace } from "./helpers/workspace.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));

// ESC and a bidi override (RLO), and how each must be shown.
const poisoned = (label) => `${label}\u001b\u202e`;
const shown = (label) => `${label}\\u001b\\u202e`;
const RAW = /[\u001b\u202e]/;

// The one line that `anchor` picks holds the escaped form, and no line holds a
// raw character.
function assertEscaped(surface, output, anchor, label) {
	assert.doesNotMatch(output, RAW, `${surface}: a raw control character in ${JSON.stringify(output)}`);
	const line = output.split("\n").find((candidate) => anchor.test(candidate));
	assert.ok(line !== undefined, `${surface}: expected a line matching ${anchor} in ${JSON.stringify(output)}`);
	assert.ok(
		line.includes(shown(label)),
		`${surface}: expected ${JSON.stringify(shown(label))} on the line, got ${JSON.stringify(line)}`,
	);
}

// --- R3.10: strings of the locale files -------------------------------------------

// A copy of the plugin whose `en` experience object `change` has edited.
function pluginWith(t, change) {
	const copy = realpathSync(mkdtempSync(join(tmpdir(), "aria-poisoned-plugin-")));
	t.after(() => rmSync(copy, { recursive: true, force: true }));
	for (const entry of [".claude-plugin", "assets", "bin", "lib", "locales", "package.json", "schema", "templates"]) {
		cpSync(join(REPO, entry), join(copy, entry), { recursive: true });
	}
	const path = join(copy, "locales", "en.json");
	const locale = JSON.parse(readFileSync(path, "utf8"));
	change(locale.experience);
	writeFileSync(path, `${JSON.stringify(locale, null, 2)}\n`);
	return copy;
}

function spawned(plugin, root, argv, input = "") {
	const result = spawnSync(process.execPath, [join(plugin, "bin", "aria.mjs"), ...argv], {
		cwd: root,
		input,
		encoding: "utf8",
		timeout: 20_000,
		env: { PATH: process.env.PATH, HOME: root, TERM: "xterm-256color", WT_SESSION: "1", NO_COLOR: "1" },
	});
	assert.equal(result.status, 0, `aria ${argv.join(" ")}: exit ${result.status}: ${result.stdout}${result.stderr}`);
	return result.stdout;
}

const statusLineOf = (plugin, root) =>
	spawned(plugin, root, ["statusline"], JSON.stringify({ workspace: { current_dir: root } }));

test("R3.10: a control character in a locale word is shown escaped by status, --markdown and statusline", (t) => {
	const words = ["progress", "agents", "waitsFor", "approvalPending"];
	const plugin = pluginWith(t, (experience) => {
		for (const word of words) experience.words[word] = poisoned(word);
	});
	const root = workspace(t);
	const runId = create(root);
	const planned = run(root, ["plan", runId]);
	assert.equal(planned.code, 0, planned.stdout + planned.stderr);

	for (const argv of [["status", runId], ["status", runId, "--markdown"]]) {
		const out = spawned(plugin, root, argv);
		const surface = argv.join(" ");
		assertEscaped(surface, out, /progress/, "progress");
		assertEscaped(surface, out, /agents/, "agents");
		assertEscaped(surface, out, /\bT2\b.*waitsFor/, "waitsFor");
	}
	assertEscaped("statusline", statusLineOf(plugin, root), /ARIA/, "approvalPending");
});

test("R3.10: a control character in a step name is shown escaped by status and --markdown", (t) => {
	const plugin = pluginWith(t, (experience) => {
		experience.steps["3"] = poisoned("stepname");
	});
	const root = workspace(t);
	const runId = create(root);
	for (const argv of [["status", runId], ["status", runId, "--markdown"]]) {
		assertEscaped(argv.join(" "), spawned(plugin, root, argv), /ARIA · Step 3 of 12/, "stepname");
	}
});

test("R3.10: a control character in the no-run word is shown escaped by statusline", (t) => {
	const plugin = pluginWith(t, (experience) => {
		experience.words.noActiveRun = poisoned("norun");
	});
	const root = workspace(t);
	assertEscaped("statusline", statusLineOf(plugin, root), /ARIA/, "norun");
});

// --- R3.10: strings of the run ----------------------------------------------------

// What `buildRunView` reads of a summary and its plan contract, rendered as
// `aria status` and `aria status --markdown` render it.
function rendered(t, { summary: change = {}, contract = { nodes: [] } } = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "aria-view-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const summary = {
		run_id: "20260101T000000Z-aaaaaa",
		spec: "0001-fixture",
		state: "running",
		approval: { recorded: true, valid: true, reasons: [] },
		tasks: [{ id: "T1", owner: "backend", state: "pending" }],
		last_failure: null,
		next: "nothing",
		...change,
	};
	const view = buildRunView(summary, { contract, strings: loadStrings("en"), root, activity: false });
	const theme = createTheme({ color: false, truecolor: false, unicode: true, icons: "unicode" });
	const text = renderRunStatus(view, {
		summary,
		theme,
		icons: "unicode",
		terminal: { color: false, unicode: true },
		runDir: ".aria/runs/x",
	});
	return { text: text.join("\n"), markdown: renderRunMarkdown(view, { theme, icons: "unicode" }).join("\n") };
}

function assertBoth(output, anchor, label) {
	assertEscaped("status", output.text, anchor, label);
	assertEscaped("status --markdown", output.markdown, anchor, label);
}

test("R3.10: a control character in a task id is shown escaped on the task's line", (t) => {
	const output = rendered(t, {
		summary: { tasks: [{ id: poisoned("taskid"), owner: "backend", state: "pending" }] },
	});
	assertBoth(output, /backend.*taskid/, "taskid");
});

test("R3.10: a control character in an id a task waits for is shown escaped on its line", (t) => {
	const output = rendered(t, {
		summary: { tasks: [{ id: "T2", owner: "backend", state: "pending" }] },
		contract: { nodes: [{ id: "T2", owner: "backend", depends_on: [poisoned("waited")] }] },
	});
	assertBoth(output, /T2.*waits for/, "waited");
});

test("R3.10: a control character in the run's state is shown escaped in the title", (t) => {
	const output = rendered(t, { summary: { state: poisoned("state") } });
	assertBoth(output, /ARIA ·/, "state");
});

test("R3.10: a control character in the run's spec is shown escaped on the second line", (t) => {
	const output = rendered(t, { summary: { spec: poisoned("specname") } });
	assertBoth(output, /^\s*spec /, "specname");
});

test("R3.10: a control character in the run id is shown escaped on the second line", (t) => {
	const output = rendered(t, { summary: { run_id: poisoned("runid") } });
	assertBoth(output, /^\s*spec .*run /, "runid");
});

// `--markdown` prints no last failure line: the text output only.
const failureLine = (t, fields) =>
	rendered(t, {
		summary: { last_failure: { task: "T1", category: "other", attempts: 1, requirement: "R1.1", ...fields } },
	}).text;

test("R3.10: a control character in the last failure's task is shown escaped", (t) => {
	assertEscaped("status", failureLine(t, { task: poisoned("failedtask") }), /last failure:/, "failedtask");
});

test("R3.10: a control character in the last failure's category is shown escaped", (t) => {
	assertEscaped("status", failureLine(t, { category: poisoned("category") }), /last failure:/, "category");
});

test("R3.10: a control character in the last failure's requirement is shown escaped", (t) => {
	assertEscaped("status", failureLine(t, { requirement: poisoned("requirement") }), /last failure:/, "requirement");
});

// --- R2.9 -------------------------------------------------------------------------

// The sentences of the one numbered step of the status line section that holds
// `marker`, so that a sentence elsewhere in the file cannot stand in for one.
function setupStep(marker) {
	const skill = readFileSync(join(REPO, "skills", "setup", "SKILL.md"), "utf8");
	const section = skill.split(/^## /m).find((part) => /^[^\n]*status line/i.test(part));
	assert.ok(section, "skills/setup/SKILL.md has no status line section");
	const steps = section.split(/^(?=\d+\. )/m).filter((part) => /^\d+\. /.test(part));
	const found = steps.filter((step) => marker.test(step));
	assert.equal(found.length, 1, `expected one step matching ${marker}, got ${found.length}`);
	// The last step ends at the first paragraph that is not indented under it.
	const body = found[0].split(/\n\s*\n(?=\S)/)[0];
	return body.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z])/);
}

function assertSentence(sentences, patterns, what) {
	assert.ok(
		sentences.some((sentence) => patterns.every((pattern) => pattern.test(sentence))),
		`expected a sentence that says to ${what} (${patterns.join(" ")}), got:\n${sentences.join("\n")}`,
	);
}

test("R2.9: the ignore step writes nothing until the owner agrees to ignore the settings file", () => {
	assertSentence(
		setupStep(/git check-ignore/),
		[/not ignored/i, /write nothing until the owner agrees to ignore/i],
		"write nothing until the owner agrees to ignore the file",
	);
});

test("R2.9: the look step shows an existing statusLine and asks before replacing it", () => {
	assertSentence(
		setupStep(/Read the file/),
		[/statusLine`? already exists/i, /\bshow (it|the)/i, /\bask\b[^.]*before replacing/i],
		"show an existing statusLine and ask before replacing it",
	);
});
