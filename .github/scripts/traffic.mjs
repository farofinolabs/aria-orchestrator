#!/usr/bin/env node
// Spec 0023: keep the repository's traffic history in traffic.json.
//
// Reads GET /repos/{repo}/traffic/clones and /traffic/views (per day) with
// the App token in TRAFFIC_TOKEN, merges them into the history file and
// writes it only when it changed. The history is read and validated before
// any request (R2.3, R2.4), every response is checked for its status and
// then its shape (R2.1, R2.2), and no message ever carries the token or a
// request header (R2.5).
//
// Usage: node .github/scripts/traffic.mjs --repo <owner/name> --file <path>

import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// Fixed on purpose: no environment variable can redirect the token
// (SEC-0023-P6).
const API = "https://api.github.com";
const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const KINDS = ["clones", "views"];

const zero = () => ({ count: 0, uniques: 0 });

function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value) {
	return Number.isInteger(value) && value >= 0;
}

function emptyHistory(repo) {
	return { version: 1, repo, days: {}, windows: {} };
}

// R2.3: a history that is not JSON, or has no `days` object, is refused.
export function parseHistory(text, repo) {
	let data;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error("history file is not valid JSON");
	}
	if (!isObject(data)) throw new Error("history file is not a JSON object");
	if (!isObject(data.days)) throw new Error("history file has no days object");
	if (data.windows !== undefined && !isObject(data.windows)) {
		throw new Error("history file has a windows value that is not an object");
	}
	return {
		version: 1,
		repo: typeof data.repo === "string" ? data.repo : repo,
		days: data.days,
		windows: data.windows ?? {},
	};
}

// R2.2: the body must hold the 14-day totals and the per-day list.
function checkShape(kind, body) {
	const fail = (what) => {
		throw new Error(`traffic/${kind}: unexpected response shape (${what})`);
	};
	if (!isObject(body)) fail("body is not an object");
	if (!isCount(body.count) || !isCount(body.uniques)) fail("count or uniques missing");
	if (!Array.isArray(body[kind])) fail(`${kind} list missing`);
	for (const item of body[kind]) {
		if (!isObject(item) || typeof item.timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(item.timestamp)) {
			fail("entry without a timestamp");
		}
		if (!isCount(item.count) || !isCount(item.uniques)) fail("entry count or uniques missing");
	}
	return body;
}

// Reads both endpoints. Errors name the endpoint and the status only (R2.1,
// R2.5); a network error's own message is never repeated, since it may
// quote the request.
export async function fetchTraffic({ repo, token, fetch }) {
	const result = {};
	for (const kind of KINDS) {
		const endpoint = `traffic/${kind}`;
		let response;
		try {
			response = await fetch(`${API}/repos/${repo}/${endpoint}?per=day`, {
				headers: {
					Accept: "application/vnd.github+json",
					Authorization: `Bearer ${token}`,
					"User-Agent": "aria-orchestrator-traffic",
					"X-GitHub-Api-Version": "2022-11-28",
				},
			});
		} catch {
			throw new Error(`${endpoint}: request failed before a response`);
		}
		if (response.status !== 200) {
			throw new Error(`${endpoint}: HTTP ${response.status}`);
		}
		let body;
		try {
			body = await response.json();
		} catch {
			throw new Error(`${endpoint}: response is not JSON`);
		}
		result[kind] = checkShape(kind, body);
	}
	return result;
}

// R1.2 to R1.5: every day in the response replaces the stored one, a day the
// API omits is kept, and today's window replaces only today's.
export function mergeHistory(history, traffic, today) {
	const days = { ...history.days };
	const fresh = {};
	for (const kind of KINDS) {
		for (const item of traffic[kind][kind]) {
			const day = item.timestamp.slice(0, 10);
			fresh[day] ??= { clones: zero(), views: zero() };
			fresh[day][kind] = { count: item.count, uniques: item.uniques };
		}
	}
	Object.assign(days, fresh);
	const windows = { ...history.windows };
	windows[today] = {
		clones: { count: traffic.clones.count, uniques: traffic.clones.uniques },
		views: { count: traffic.views.count, uniques: traffic.views.uniques },
	};
	const merged = { version: 1, repo: history.repo, days, windows };
	const changed = serializeHistory(merged) !== serializeHistory(history);
	return { history: merged, changed };
}

function record(value) {
	const pair = (v) => ({ count: v?.count ?? 0, uniques: v?.uniques ?? 0 });
	return { clones: pair(value?.clones), views: pair(value?.views) };
}

function sorted(map) {
	const out = {};
	for (const key of Object.keys(map).sort()) out[key] = record(map[key]);
	return out;
}

// R1.6: sorted keys, fixed inner order, two-space indent, trailing newline.
export function serializeHistory(history) {
	const data = {
		version: 1,
		repo: history.repo,
		days: sorted(history.days),
		windows: sorted(history.windows),
	};
	return `${JSON.stringify(data, null, 2)}\n`;
}

function parseArgs(argv) {
	const args = {};
	for (let i = 0; i < argv.length; i += 2) {
		const flag = argv[i];
		const value = argv[i + 1];
		if ((flag !== "--repo" && flag !== "--file") || value === undefined) {
			throw new Error("usage: traffic.mjs --repo <owner/name> --file <path>");
		}
		args[flag.slice(2)] = value;
	}
	if (args.repo === undefined || args.file === undefined) {
		throw new Error("usage: traffic.mjs --repo <owner/name> --file <path>");
	}
	return args;
}

async function readExisting(file) {
	try {
		return await readFile(file, "utf8");
	} catch (error) {
		if (error.code === "ENOENT") return undefined;
		throw new Error(`cannot read history file (${error.code ?? "error"})`);
	}
}

// Writes through a temporary file in the same directory, then renames it, so
// an interrupted run never leaves a half-written history.
async function writeAtomic(file, text) {
	const temp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
	try {
		await writeFile(temp, text);
		await rename(temp, file);
	} catch (error) {
		await rm(temp, { force: true });
		throw new Error(`cannot write history file (${error.code ?? "error"})`);
	}
}

export async function main({ argv, env, fetch, now = new Date() }) {
	const token = env.TRAFFIC_TOKEN;
	const redact = (text) => (token ? String(text).split(token).join("***") : String(text));
	try {
		const { repo, file } = parseArgs(argv);
		if (!REPO_PATTERN.test(repo)) throw new Error("--repo must look like owner/name");
		if (!token) throw new Error("TRAFFIC_TOKEN is not set");
		const existing = await readExisting(file);
		const history = existing === undefined ? emptyHistory(repo) : parseHistory(existing, repo);
		const traffic = await fetchTraffic({ repo, token, fetch });
		const today = now.toISOString().slice(0, 10);
		const { history: merged } = mergeHistory(history, traffic, today);
		const text = serializeHistory(merged);
		if (existing === text) {
			console.log(`traffic history unchanged (${Object.keys(merged.days).length} days)`);
			return 0;
		}
		await writeAtomic(file, text);
		console.log(`traffic history written: ${Object.keys(merged.days).length} days, ${Object.keys(merged.windows).length} windows`);
		return 0;
	} catch (error) {
		console.error(`traffic: ${redact(error.message)}`);
		return 1;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	process.exitCode = await main({ argv: process.argv.slice(2), env: process.env, fetch: globalThis.fetch });
}
