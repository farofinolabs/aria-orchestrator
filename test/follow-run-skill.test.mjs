// Spec 0025 (R3): what the `follow-run` skill tells the Lead on a `stop`, and
// where `run.stallMinutes` is documented. Each test names the R#.# it proves.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

// The text of step 2's `stop` action, up to the `idle` action, on one line.
function stopBullet() {
	const body = read("skills/follow-run/SKILL.md");
	const from = body.indexOf("- `stop`:");
	const to = body.indexOf("- `idle`:");
	assert.ok(from >= 0 && to > from, "expected the `stop` and `idle` actions in the follow-run skill");
	return body.slice(from, to).replace(/\s+/g, " ");
}

function says(text, pattern, label) {
	assert.match(text, pattern, `${label}: expected ${pattern} in: ${text}`);
}

test("R3.1: on stop, one push notification with the run id and the reason, when a tool exists", () => {
	const stop = stopBullet();
	says(stop, /\bone\b[^.]*push notification|push notification[^.]*\b(one|once)\b/i, "one notification");
	says(stop, /(when|if)[^.]*\bsession\b[^.]*notification tool/i, "only when the session offers a tool");
	says(stop, /run id/i, "the run id");
	says(stop, /notification[\s\S]*`reason`/i, "the controller's reason");
});

test("R3.2: the notification holds only the controller's output", () => {
	const stop = stopBullet();
	says(stop, /\bonly\b[^.]*(controller|`observe`)|(controller|`observe`)[^.]*\bonly\b/i, "only the controller's output");
	says(stop, /\b(never|no|not)\b[^.]*handoff/i, "never handoff text");
	says(stop, /check output/i, "never check output");
	says(stop, /pull request comment/i, "never pull request comments");
});

test("R3.3: a stalled stop goes to the owner, and the Lead never fails the task on its own", () => {
	const stop = stopBullet();
	says(stop, /`stalled`/, "the stalled list");
	says(stop, /\bowner\b/i, "the owner decides");
	says(stop, /aria run fail [^`]*--category stalled --repro/, "the fail option");
	says(stop, /keep waiting/i, "the waiting option");
	says(
		stop,
		/\b(never|do not|don't|must not)\b[^.]*\brun\b[^.]*aria run fail|\brun nothing\b|\b(run|runs) (neither|none)\b|aria run fail[^.]*\b(never|not)\b[^.]*\bown\b/i,
		"the Lead runs no command on its own",
	);
});

test("R3.4: for an interrupted session, the option is aria run resume", () => {
	const stop = stopBullet();
	says(stop, /aria run resume/, "resume");
	says(stop, /interrupted|usage limit|closed (session|laptop)/i, "when the session was interrupted");
});

test("R3.5: the README describes run.stallMinutes and the stall stop", () => {
	const paragraphs = read("README.md")
		.split(/\n\s*\n/)
		.filter((paragraph) => paragraph.includes("run.stallMinutes"))
		.join(" ")
		.replace(/\s+/g, " ");
	assert.ok(paragraphs.length > 0, "README.md does not name run.stallMinutes");
	says(paragraphs, /stall(ed)?\b/i, "what a stall is");
	says(paragraphs, /\bstops?\b/i, "that observe stops");
});

// No `## Unreleased` requirement: the release close-out moves the entry.
test("R3.5: the CHANGELOG names run.stallMinutes", () => {
	assert.ok(read("CHANGELOG.md").includes("run.stallMinutes"), "CHANGELOG.md does not name run.stallMinutes");
});
