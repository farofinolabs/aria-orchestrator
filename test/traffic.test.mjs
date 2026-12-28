// Spec 0023: the traffic history script `.github/scripts/traffic.mjs`.
// The CLI is called in-process through `main({ argv, env, fetch })` with a
// fake `fetch`, never as a child process (SEC-0023-P6). Every file case uses
// a directory under os.tmpdir().

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { inspect } from "node:util";

const mod = await import(new URL("../.github/scripts/traffic.mjs", import.meta.url).href);

const TOKEN = "ghs_SECRETTOKENVALUE1234567890";
const REPO = "farofinolabs/aria-orchestrator";
const dirs = [];
after(() => {
	for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tmpFile(content) {
	const dir = mkdtempSync(join(tmpdir(), "aria-traffic-"));
	dirs.push(dir);
	const file = join(dir, "traffic.json");
	if (content !== undefined) writeFileSync(file, content);
	return file;
}

const entry = (day, count, uniques) => ({ timestamp: `${day}T00:00:00Z`, count, uniques });

function responses({ clones, views } = {}) {
	return {
		clones: clones ?? {
			count: 100, uniques: 20,
			clones: [entry("2026-12-14", 70, 21), entry("2026-12-15", 30, 9)],
		},
		views: views ?? {
			count: 20, uniques: 5,
			views: [entry("2026-12-14", 15, 4), entry("2026-12-16", 5, 2)],
		},
	};
}

// A fake fetch answering by endpoint; `status` overrides per endpoint.
function fakeFetch({ status = {}, body = responses() } = {}) {
	const calls = [];
	const fn = async (url, init) => {
		const u = String(url);
		calls.push({ url: u, init });
		const kind = u.includes("/traffic/clones") ? "clones" : u.includes("/traffic/views") ? "views" : "other";
		const code = status[kind] ?? 200;
		const payload = body[kind];
		return {
			status: code,
			ok: code >= 200 && code < 300,
			json: async () => payload,
			text: async () => JSON.stringify(payload),
		};
	};
	fn.calls = calls;
	return fn;
}

// Runs main and captures the arguments of every function of console; a
// rejection or a non-zero returned code both count as a failure. Non-strings
// are inspected, so a token inside an object or an array stays visible.
// process.stdout.write and process.stderr.write stay in place: node:test
// reports through them.
async function run({ file, repo = REPO, env = { TRAFFIC_TOKEN: TOKEN }, fetch = fakeFetch() }) {
	const out = [];
	const originals = Object.getOwnPropertyNames(console)
		.filter((name) => typeof console[name] === "function")
		.map((name) => [name, console[name]]);
	const full = { depth: Infinity, breakLength: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity };
	const show = (a) => (typeof a === "string" ? a : inspect(a, full));
	const sink = (...a) => out.push(a.map(show).join(" "));
	for (const [name] of originals) console[name] = sink;
	let failed = false, error = null;
	try {
		const code = await mod.main({ argv: ["--repo", repo, "--file", file], env, fetch });
		failed = typeof code === "number" && code !== 0;
	} catch (e) {
		failed = true;
		error = e;
	} finally {
		for (const [name, original] of originals) console[name] = original;
	}
	const text = out.join("\n") + (error ? `\n${error.message}\n${error.stack ?? ""}` : "");
	return { failed, error, text, fetch };
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const utcToday = () => new Date().toISOString().slice(0, 10);

test("module exports fetchTraffic, mergeHistory, serializeHistory and main", () => {
	for (const n of ["fetchTraffic", "mergeHistory", "serializeHistory", "main"]) {
		assert.equal(typeof mod[n], "function", n);
	}
});

test("R1.1 reads both endpoints for the repo, per day, on api.github.com", async () => {
	const file = tmpFile();
	const fetch = fakeFetch();
	const r = await run({ file, fetch });
	assert.equal(r.failed, false, r.text);
	const urls = fetch.calls.map((c) => c.url);
	assert.ok(urls.includes(`https://api.github.com/repos/${REPO}/traffic/clones?per=day`), urls.join());
	assert.ok(urls.includes(`https://api.github.com/repos/${REPO}/traffic/views?per=day`), urls.join());
	for (const u of urls) assert.ok(u.startsWith("https://api.github.com/"), u);
});

test("R1.2 R1.5 a first run on an empty history stores every day and one window", async () => {
	const file = tmpFile();
	const before = utcToday();
	const r = await run({ file });
	const after = utcToday();
	assert.equal(r.failed, false, r.text);
	const h = readJson(file);
	assert.equal(h.version, 1);
	assert.equal(h.repo, REPO);
	assert.deepEqual(h.days["2026-12-14"], { clones: { count: 70, uniques: 21 }, views: { count: 15, uniques: 4 } });
	assert.equal(Object.keys(h.days).length, 3);
	const keys = Object.keys(h.windows);
	assert.equal(keys.length, 1);
	assert.ok(keys[0] === before || keys[0] === after, keys[0]);
	assert.deepEqual(h.windows[keys[0]], { clones: { count: 100, uniques: 20 }, views: { count: 20, uniques: 5 } });
});

test("R1.2 a day in only one endpoint gets zeros for the other", async () => {
	const file = tmpFile();
	await run({ file });
	const h = readJson(file);
	assert.deepEqual(h.days["2026-12-15"], { clones: { count: 30, uniques: 9 }, views: { count: 0, uniques: 0 } });
	assert.deepEqual(h.days["2026-12-16"], { clones: { count: 0, uniques: 0 }, views: { count: 5, uniques: 2 } });
});

test("R1.3 R1.4 a stored day the API returns is replaced, one it omits is kept", async () => {
	const stored = {
		version: 1, repo: REPO,
		days: {
			"2026-12-01": { clones: { count: 1, uniques: 1 }, views: { count: 2, uniques: 1 } },
			"2026-12-14": { clones: { count: 5, uniques: 2 }, views: { count: 1, uniques: 1 } },
		},
		windows: { "2026-12-10": { clones: { count: 9, uniques: 3 }, views: { count: 4, uniques: 2 } } },
	};
	const file = tmpFile(JSON.stringify(stored));
	const r = await run({ file });
	assert.equal(r.failed, false, r.text);
	const h = readJson(file);
	assert.deepEqual(h.days["2026-12-14"], { clones: { count: 70, uniques: 21 }, views: { count: 15, uniques: 4 } });
	assert.deepEqual(h.days["2026-12-01"], stored.days["2026-12-01"]);
	assert.deepEqual(h.windows["2026-12-10"], stored.windows["2026-12-10"]);
	assert.equal(Object.keys(h.windows).length, 2);
});

test("R1.6 days and windows are sorted, keys in fixed order, two-space indent, trailing newline", async () => {
	const stored = {
		repo: REPO, windows: {}, days: {
			"2026-12-30": { views: { uniques: 1, count: 1 }, clones: { uniques: 1, count: 1 } },
			"2026-12-02": { views: { uniques: 1, count: 1 }, clones: { uniques: 1, count: 1 } },
		}, version: 1,
	};
	const file = tmpFile(JSON.stringify(stored));
	await run({ file });
	const text = readFileSync(file, "utf8");
	assert.ok(text.endsWith("}\n") && !text.endsWith("\n\n"));
	assert.ok(text.startsWith('{\n  "version": 1,\n  "repo"'), text.slice(0, 40));
	const h = JSON.parse(text);
	assert.deepEqual(Object.keys(h), ["version", "repo", "days", "windows"]);
	const days = Object.keys(h.days);
	assert.deepEqual(days, [...days].sort());
	assert.equal(days[0], "2026-12-02");
	assert.deepEqual(Object.keys(h.days["2026-12-30"]), ["clones", "views"]);
	assert.deepEqual(Object.keys(h.days["2026-12-30"].clones), ["count", "uniques"]);
	assert.equal(text, JSON.stringify(h, null, 2) + "\n");
});

test("R1.6 R1.7 the same input twice gives byte-identical output and reports unchanged", async () => {
	const file = tmpFile();
	const first = await run({ file });
	assert.equal(first.failed, false, first.text);
	const bytes1 = readFileSync(file);
	const second = await run({ file });
	assert.equal(second.failed, false, second.text);
	assert.ok(bytes1.equals(readFileSync(file)));
	assert.match(second.text, /unchanged/i);
});

test("R2.1 a 403 or 500 from either endpoint fails naming endpoint and status, file untouched", async () => {
	for (const [kind, code] of [["clones", 403], ["views", 500], ["clones", 500], ["views", 403]]) {
		const content = JSON.stringify({ version: 1, repo: REPO, days: {}, windows: {} }, null, 2) + "\n";
		const file = tmpFile(content);
		const r = await run({ file, fetch: fakeFetch({ status: { [kind]: code } }) });
		assert.equal(r.failed, true, `${kind} ${code}`);
		assert.match(r.text, new RegExp(kind));
		assert.match(r.text, new RegExp(String(code)));
		assert.equal(readFileSync(file, "utf8"), content);
	}
});

test("R2.1 a failed read on a missing file does not create it", async () => {
	const file = tmpFile();
	const r = await run({ file, fetch: fakeFetch({ status: { views: 403 } }) });
	assert.equal(r.failed, true);
	assert.equal(existsSync(file), false);
});

test("R2.2 a body missing uniques rejects and leaves the file unchanged", async () => {
	const bad = responses({ clones: { count: 5, clones: [entry("2026-12-14", 5, 1)] } });
	const content = JSON.stringify({ version: 1, repo: REPO, days: {}, windows: {} }, null, 2) + "\n";
	const file = tmpFile(content);
	const r = await run({ file, fetch: fakeFetch({ body: bad }) });
	assert.equal(r.failed, true);
	assert.equal(readFileSync(file, "utf8"), content);
});

test("R2.2 an entry without uniques, or a body without its list, rejects", async () => {
	const cases = [
		responses({ views: { count: 1, uniques: 1, views: [{ timestamp: "2026-12-14T00:00:00Z", count: 1 }] } }),
		responses({ views: { count: 1, uniques: 1 } }),
		responses({ clones: { count: 1, uniques: 1, clones: "nope" } }),
	];
	for (const body of cases) {
		const file = tmpFile();
		const r = await run({ file, fetch: fakeFetch({ body }) });
		assert.equal(r.failed, true);
		assert.equal(existsSync(file), false);
	}
});

test("R2.3 a history that is not JSON, or has no days, rejects and is not rewritten", async () => {
	for (const content of ["not json {", JSON.stringify({ version: 1, repo: REPO, windows: {} }), "[]", '{"days": 3}']) {
		const file = tmpFile(content);
		const r = await run({ file });
		assert.equal(r.failed, true, content);
		assert.equal(readFileSync(file, "utf8"), content);
	}
});

test("R2.3 a broken history fails before any request", async () => {
	const file = tmpFile("garbage");
	const fetch = fakeFetch();
	await run({ file, fetch });
	assert.equal(fetch.calls.length, 0);
});

test("R2.4 no TRAFFIC_TOKEN exits non-zero and fetch is never called", async () => {
	for (const env of [{}, { TRAFFIC_TOKEN: "" }]) {
		const file = tmpFile();
		const fetch = fakeFetch();
		const r = await run({ file, env, fetch });
		assert.equal(r.failed, true);
		assert.equal(fetch.calls.length, 0);
		assert.equal(existsSync(file), false);
	}
});

test("R2.5 no output or error message contains the token", async () => {
	const texts = [];
	texts.push((await run({ file: tmpFile() })).text);
	texts.push((await run({ file: tmpFile(), fetch: fakeFetch({ status: { clones: 403 } }) })).text);
	texts.push((await run({ file: tmpFile(), fetch: fakeFetch({ status: { views: 500 } }) })).text);
	texts.push((await run({ file: tmpFile("junk") })).text);
	texts.push((await run({ file: tmpFile(), fetch: fakeFetch({ body: responses({ views: {} }) }) })).text);
	const throwing = async () => { throw new Error(`network down ${TOKEN}`); };
	const t = await run({ file: tmpFile(), fetch: throwing });
	assert.equal(t.failed, true);
	texts.push(t.text);
	for (const text of texts) assert.ok(!text.includes(TOKEN), text);
});

test("SEC-0023-P6 a --repo that does not match the pattern rejects before any request", async () => {
	for (const repo of ["a", "a/b/c", "../x/y", "a/b?x=1", "a b/c", "a/b#f", "a/b\nc", "https://evil.test/x/y", "", "a//b", "/b"]) {
		const fetch = fakeFetch();
		const r = await run({ file: tmpFile(), repo, fetch });
		assert.equal(r.failed, true, JSON.stringify(repo));
		assert.equal(fetch.calls.length, 0, JSON.stringify(repo));
	}
});

test("SEC-0023-P6 every request goes to api.github.com whatever the environment holds", async () => {
	const fetch = fakeFetch();
	const env = {
		TRAFFIC_TOKEN: TOKEN,
		GITHUB_API_URL: "https://evil.test",
		API_URL: "https://evil.test",
		GITHUB_SERVER_URL: "https://evil.test",
		TRAFFIC_API_URL: "https://evil.test",
	};
	const r = await run({ file: tmpFile(), env, fetch });
	assert.equal(r.failed, false, r.text);
	assert.ok(fetch.calls.length >= 2);
	for (const c of fetch.calls) assert.ok(c.url.startsWith("https://api.github.com/"), c.url);
});
