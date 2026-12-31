// The attempts of a run, from its recorded events only (spec 0027, R10). The
// strings returned are the file's own: `buildRunView` escapes them. Read-only.

import { join } from "node:path";
import { readJsonl, runPath } from "../run-state.mjs";

const SHOWN = 6;
// What an attempt's last event says of it: the status whose glyph it takes and
// the key of its word in `experience.words`.
const OUTCOME = {
	task_started: { status: "running", word: "inProgress" },
	task_completed: { status: "success", word: "accepted" },
	task_failed: { status: "error", word: "refused" },
};

// R8.6: under 60 s in seconds, from 60 s in whole minutes, rounded.
function durationText(milliseconds) {
	const seconds = milliseconds / 1000;
	return seconds < 60 ? `${Math.floor(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

const two = (number) => String(number).padStart(2, "0");
const localTime = (instant) => {
	const date = new Date(instant);
	return `${two(date.getHours())}:${two(date.getMinutes())}`;
};

// The event with its instant, or null when it is not a dated task event of one
// attempt.
function taskEvent(entry) {
	if (!entry || !Object.hasOwn(OUTCOME, entry.type)) return null;
	const { type, task, attempt, at } = entry;
	if (typeof task !== "string" || task === "" || !Number.isInteger(attempt) || typeof at !== "string") return null;
	const instant = Date.parse(at);
	return Number.isNaN(instant) ? null : { type, task, attempt, instant };
}

// The last 6 attempts, oldest first by their last event, as `{ task, time,
// status, word, duration }`; `duration` is null without a start to count from.
// Empty when no task was started or the events cannot be read (R10.3).
export function readActivity(root, runId, { now = Date.now() } = {}) {
	let entries;
	try {
		({ entries } = readJsonl(join(runPath(root, runId), "events.jsonl")));
	} catch {
		return [];
	}
	const attempts = new Map();
	let started = false;
	for (const event of entries.map(taskEvent).filter(Boolean)) {
		const key = JSON.stringify([event.task, event.attempt]);
		const attempt = attempts.get(key) ?? { task: event.task, since: null };
		if (event.type === "task_started") {
			started = true;
			attempt.since ??= event.instant;
		}
		attempt.last = event;
		attempts.set(key, attempt);
	}
	if (!started) return [];
	return [...attempts.values()]
		.sort((a, b) => a.last.instant - b.last.instant)
		.slice(-SHOWN)
		.map(({ task, since, last }) => {
			const end = last.type === "task_started" ? now : last.instant;
			return {
				task,
				time: localTime(last.instant),
				...OUTCOME[last.type],
				duration: since === null || end < since ? null : durationText(end - since),
			};
		});
}
