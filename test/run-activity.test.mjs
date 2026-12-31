// Spec 0027 (amendment): the Activity section of `aria status` (R10). Each test
// names the R#.# it proves.
//
// The attempts are written as events of the run, with chosen dates, after a
// real approval: R10.2 makes the run's events the only source. The time zone
// is fixed, so that the local `HH:MM` is known.
//
// A line of the section reads, in this order (R10.1): the local time, the
// glyph, the task id, the owner, the state and the duration.

process.env.TZ = "Asia/Kolkata"; // UTC+05:30, no daylight saving time

import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { HANDOFF_T1, aria, approvedRun, create, handoff, run } from "./helpers/run-cli.mjs";
import { CONFIG, workspace, writeFile } from "./helpers/workspace.mjs";

for (const key of ["NO_COLOR", "FORCE_COLOR", "ARIA_ICONS", "COLORTERM"]) delete process.env[key];

const REPO = fileURLToPath(new URL("../", import.meta.url));
const readRepoJson = (relative) => JSON.parse(readFileSync(join(REPO, relative), "utf8"));
const TOKENS = readRepoJson("assets/brand/brand-tokens.json");
const word = (locale, key) => {
	const found = readRepoJson(`locales/${locale}.json`).experience.words[key];
	assert.ok(typeof found === "string" && found !== "", `locales/${locale}.json has no experience.words.${key}`);
	return found;
};

const COLOUR = { env: { COLORTERM: "truecolor" }, isTTY: true, platform: "darwin" };
const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(";");
const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function status(root, argv, options = {}) {
	const result = aria(["status", ...argv], { cwd: root, ...options });
	assert.equal(result.code, 0, `aria status ${argv.join(" ")}: exit ${result.code}: ${result.stdout}${result.stderr}`);
	assert.equal(result.stderr, "", "aria status writes nothing to stderr");
	return result.stdout;
}

// The lines that carry a local time are the ones of the Activity section.
const activity = (out) =>
	strip(out)
		.split("\n")
		.filter((line) => /(?<!\d)\d\d:\d\d(?!\d)/.test(line));

const eventsPath = (root, runId) => join(root, ".aria", "runs", runId, "events.jsonl");
const append = (root, runId, ...events) =>
	appendFileSync(eventsPath(root, runId), events.map((event) => `${typeof event === "string" ? event : JSON.stringify(event)}\n`).join(""));

const at = (time) => new Date(`2026-01-05T${time}Z`).toISOString();
const started = (task, attempt, time) => ({ at: at(time), type: "task_started", task, attempt });
const completed = (task, attempt, time) => ({ at: at(time), type: "task_completed", task, attempt });
const failed = (task, attempt, time) => ({ at: at(time), type: "task_failed", task, attempt });

const local = (instant) => {
	const date = new Date(instant);
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

const SEPARATOR = "[\\s·|—-]+";
const entry = (time, state, id, owner, words, duration) =>
	new RegExp(
		[escapeRegex(time), escapeRegex(TOKENS.status[state].symbol), id, owner, escapeRegex(words)].join(SEPARATOR) +
			`\\b.*(?<!\\d)${duration}\\b`,
	);

async function planned(t, config = CONFIG) {
	const root = workspace(t, { config });
	const runId = await approvedRun(root);
	return { root, runId };
}

test("the fixture's time zone is in force", () => {
	assert.equal(local(at("10:00:00")), "15:30");
});

// --- R10.1 ------------------------------------------------------------------------

test("R10.1, R10.3: a run that started no task has no Activity section", async (t) => {
	const { root, runId } = await planned(t);
	for (const argv of [[runId], [runId, "--markdown"]]) {
		const out = status(root, argv);
		assert.doesNotMatch(out, /Activity/, out);
		assert.deepEqual(activity(out), [], out);
	}
});

test("R10.1: one attempt shows its local time, glyph, id, owner, state and duration, under an Activity heading", async (t) => {
	const { root, runId } = await planned(t);
	append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, "10:00:45"));
	for (const argv of [[runId], [runId, "--markdown"]]) {
		const out = status(root, argv);
		const all = out.split("\n").map((line) => strip(line));
		const heading = all.findIndex((line) => line.includes("Activity"));
		assert.ok(heading >= 0, `expected an Activity heading in:\n${out}`);
		assert.ok(all[heading].includes(`◌ Activity`), `the heading carries the activity icon: ${all[heading]}`);
		const lines = activity(out).map((line) => line.replaceAll("`", ""));
		assert.equal(lines.length, 1, out);
		assert.match(lines[0], entry("15:30", "success", "T1", "backend", "accepted", "45 s"), lines[0]);
		assert.ok(all.indexOf(activity(out)[0]) > heading, `the line comes after the heading:\n${out}`);
		if (argv.includes("--markdown")) assert.match(out, /\*\*[^*\n]*Activity[^*\n]*\*\*/, "a bold heading in Markdown");
	}
});

test("R10.1: the duration follows the R8.6 rule on both sides of each limit", async (t) => {
	for (const [end, duration] of [
		["10:00:59", "59 s"],
		["10:01:00", "1 min"],
		["10:01:29", "1 min"],
		["10:01:30", "2 min"],
	]) {
		const { root, runId } = await planned(t);
		append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, end));
		const lines = activity(status(root, [runId]));
		assert.equal(lines.length, 1, lines.join("\n"));
		assert.match(lines[0], new RegExp(`(?<!\\d)${duration}\\b`), `ended ${end}: expected ${duration}, got ${lines[0]}`);
	}
});

const SIX = [
	["T1", 1, "10:00:00", "10:00:10"],
	["T1", 2, "10:10:00", "10:10:20"],
	["T3", 1, "10:20:00", "10:20:30"],
	["T1", 3, "10:30:00", "10:30:40"],
	["T3", 2, "10:40:00", "10:40:50"],
	["T2", 1, "10:50:00", "10:50:55"],
];
const events = (attempts) => attempts.flatMap(([task, number, from, to]) => [started(task, number, from), completed(task, number, to)]);
const ends = (attempts) => attempts.map(([task, , , to]) => `${local(at(to))} ${task}`);
const shown = (out) =>
	activity(out).map((line) => {
		const found = /(\d\d:\d\d).*?\b(T\d+)\b/.exec(line.replaceAll("`", ""));
		return found ? `${found[1]} ${found[2]}` : line;
	});

test("R10.1: 6 attempts show all 6, oldest first; with 7 the oldest is left out", async (t) => {
	const { root, runId } = await planned(t);
	append(root, runId, ...events(SIX));
	for (const argv of [[runId], [runId, "--markdown"], [runId, "--verbose"]]) {
		assert.deepEqual(shown(status(root, argv)), ends(SIX), `6 attempts: ${argv.slice(1)}`);
	}
	const seventh = ["T2", 2, "11:00:00", "11:00:05"];
	append(root, runId, ...events([seventh]));
	for (const argv of [[runId], [runId, "--markdown"], [runId, "--verbose"]]) {
		assert.deepEqual(shown(status(root, argv)), ends([...SIX.slice(1), seventh]), `7 attempts: ${argv.slice(1)}`);
	}
});

test("R10.1, R10.2: a refused attempt and the accepted one after it are two lines; a running task is in progress", async (t) => {
	const { root, runId } = await planned(t);
	const since = new Date(Date.now() - 12 * 60_000).toISOString();
	append(
		root,
		runId,
		started("T1", 1, "10:00:00"),
		failed("T1", 1, "10:03:00"),
		started("T1", 2, "10:05:00"),
		completed("T1", 2, "10:06:00"),
		{ at: since, type: "task_started", task: "T3", attempt: 1 },
	);
	const lines = activity(status(root, [runId]));
	assert.equal(lines.length, 3, lines.join("\n"));
	assert.match(lines[0], entry("15:33", "error", "T1", "backend", "refused", "3 min"), lines[0]);
	assert.match(lines[1], entry("15:36", "success", "T1", "backend", "accepted", "1 min"), lines[1]);
	assert.match(lines[2], entry(local(since), "running", "T3", "backend", "in progress", "12 min"), lines[2]);
});

test("R10.1: the attempts of real commands show", async (t) => {
	const { root, runId } = await planned(t);
	assert.equal(run(root, ["start", runId, "T1"]).code, 0);
	writeFile(root, "src/lib/new.txt", "new\n");
	assert.equal(run(root, ["accept", runId, "T1", handoff(root, "t1.json", HANDOFF_T1)]).code, 0);
	assert.equal(run(root, ["start", runId, "T3"]).code, 0);
	assert.equal(run(root, ["fail", runId, "T3", "--category", "other", "--repro", "gave up"]).code, 0);
	const lines = activity(status(root, [runId]));
	assert.equal(lines.length, 2, lines.join("\n"));
	assert.match(lines[0], /\bT1\b.*\bbackend\b.*\baccepted\b/);
	assert.match(lines[1], /\bT3\b.*\bbackend\b.*\brefused\b/);
});

test("R10.1: the section in pt-BR and in the nerd set", async (t) => {
	const { root, runId } = await planned(t, { ...CONFIG, locale: "pt-BR", display: { icons: "nerd" } });
	append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, "10:00:45"));
	const out = status(root, [runId]);
	assert.ok(out.includes(`${TOKENS.icon.activity?.nerd} ${word("pt-BR", "activity")}`), out);
	const [line] = activity(out);
	assert.ok(line, out);
	assert.ok(line.includes(TOKENS.status.success.nerd), line);
	assert.ok(line.includes(word("pt-BR", "accepted")), line);
});

// --- R10.2, R10.3 -----------------------------------------------------------------

test("R10.2: a broken line and events with no valid date are left out without failing", async (t) => {
	const { root, runId } = await planned(t);
	append(
		root,
		runId,
		started("T1", 1, "10:00:00"),
		"{ not json",
		{ type: "task_started", task: "T2", attempt: 1 },
		{ at: "yesterday", type: "task_started", task: "T3", attempt: 1 },
		{ at: "yesterday", type: "task_completed", task: "T1", attempt: 1 },
	);
	for (const argv of [[runId], [runId, "--markdown"]]) {
		const out = status(root, argv);
		const lines = activity(out).map((line) => line.replaceAll("`", ""));
		assert.equal(lines.length, 1, `only T1 has a dated event:\n${out}`);
		assert.match(lines[0], /15:30.*\bT1\b.*\bbackend\b.*\bin progress\b/, lines[0]);
		assert.doesNotMatch(out, /Invalid Date|NaN|undefined/);
	}
});

test("R10.2: events of other types make no line", async (t) => {
	const { root, runId } = await planned(t);
	append(
		root,
		runId,
		{ at: at("09:00:00"), type: "resumed" },
		{ at: at("09:00:01"), type: "defect_recorded", task: "T2", attempt: 1 },
		started("T1", 1, "10:00:00"),
		completed("T1", 1, "10:00:45"),
	);
	assert.equal(activity(status(root, [runId])).length, 1);
});

test("R10.3: when the events cannot be read there is no Activity section, and status does not fail", (t) => {
	for (const [label, damage] of [
		["no events file", () => {}],
		["a directory in place of the file", (path) => mkdirSync(path)],
	]) {
		const root = workspace(t);
		const runId = create(root);
		rmSync(eventsPath(root, runId));
		damage(eventsPath(root, runId));
		const out = status(root, [runId]);
		assert.doesNotMatch(out, /Activity/, `${label}: ${out}`);
		assert.deepEqual(activity(out), [], `${label}: ${out}`);
	}
});

// --- R10.4 ------------------------------------------------------------------------

test("R10.4: --json has no activity", async (t) => {
	const { root, runId } = await planned(t);
	append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, "10:00:45"));
	const out = status(root, [runId, "--json"]);
	assert.doesNotMatch(out, /activity|10:00:45/i, out);
	assert.equal(activity(status(root, [runId])).length, 1, "the text view does show it");
});

// --- R12.1 ------------------------------------------------------------------------

test("R12.1: the activity icon is Cyan", async (t) => {
	const { root, runId } = await planned(t);
	append(root, runId, started("T1", 1, "10:00:00"));
	const out = status(root, [runId], { terminal: COLOUR });
	const line = out.split("\n").find((entry) => entry.includes("Activity"));
	assert.ok(line, out);
	assert.ok(line.includes("◌"), `the activity icon: ${JSON.stringify(line)}`);
	const before = line.slice(0, line.indexOf("◌"));
	const codes = [...before.matchAll(/\x1b\[(?:38;2;(\d+;\d+;\d+)|39)m/g)];
	assert.equal(codes.at(-1)?.[1], rgb(TOKENS.color.cyan.value), JSON.stringify(line));
});

// --- R10.5 ------------------------------------------------------------------------

const CONTROL_OWNER = "x\u001b]52;c;Zm9v\u0007";

function ownerProject(t, owner) {
	const tasks =
		"# Tasks\n\n**Spec ID:** 0001\n**Status:** Approved\n\n- [ ] **T1** Task (`backend`) → R1.1\n\n" +
		`  \`\`\`yaml task-meta\n  id: T1\n  owner: ${owner}\n  depends_on: []\n  allowed_paths:\n    - src/lib/**\n` +
		"  verification:\n    - node tools/check.mjs\n  ```\n";
	return workspace(t, {
		tasks,
		config: { ...CONFIG, agents: { ...CONFIG.agents, [owner.toLowerCase()]: CONFIG.agents.backend } },
	});
}

const outsideSpans = (text) => text.replace(/`[^`\n]*`/g, "");

test("R10.5, R3.10: an owner with control characters is escaped in the Activity line", async (t) => {
	const root = ownerProject(t, CONTROL_OWNER);
	const runId = await approvedRun(root);
	append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, "10:00:45"));
	const escaped = "x\\u001b]52;c;zm9v\\u0007";
	for (const argv of [[runId], [runId, "--markdown"]]) {
		const out = status(root, argv);
		assert.doesNotMatch(out, /[\u001b\u0007]/, JSON.stringify(out));
		const [line] = activity(out);
		assert.ok(line?.includes(escaped), `the owner, escaped, in the line: ${out}`);
	}
});

test("R10.5, R4.5: an owner shaped like a link is in a code span of the Activity line", async (t) => {
	const root = ownerProject(t, "[x](http://e)");
	const runId = await approvedRun(root);
	append(root, runId, started("T1", 1, "10:00:00"), completed("T1", 1, "10:00:45"));
	const out = status(root, [runId, "--markdown"]);
	const [line] = activity(out);
	assert.ok(line?.includes("`[x](http://e)`"), `the owner in a code span: ${out}`);
	assert.doesNotMatch(outsideSpans(out), /\]\(|http:/, `never outside a code span:\n${out}`);
});

test("R10.5: a hostile task id in an event prints no control byte and no link", async (t) => {
	const { root, runId } = await planned(t);
	const hostile = ["T9\u001b]52;c;Zm9v\u0007\u009b\u202e", "[y](http://e)", "a`[z](http://e)"];
	append(
		root,
		runId,
		started("T1", 1, "10:00:00"),
		completed("T1", 1, "10:00:45"),
		...hostile.map((task, index) => started(task, 1, `10:1${index}:00`)),
	);
	for (const argv of [[runId], [runId, "--markdown"], [runId, "--debug"]]) {
		const out = status(root, argv);
		assert.doesNotMatch(out, /[\u001b\u0007\u009b\u202e]/, JSON.stringify(out));
		assert.ok(activity(out).some((line) => /15:30.*\bT1\b/.test(line.replaceAll("`", ""))), `T1 still shows:\n${out}`);
		if (argv.includes("--markdown")) {
			assert.doesNotMatch(outsideSpans(out), /\]\(|http:|Zm9v/, `never outside a code span:\n${out}`);
		}
	}
});
