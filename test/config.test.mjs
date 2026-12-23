import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	ConfigError,
	FIXED_EXTERNAL_RESOURCE_PREFIXES,
	externalResourcePattern,
	loadConfig,
	normalizeConfig,
	ownerTerritories,
	ownerVerification,
} from "../lib/config.mjs";
import { CONFIG, workspace } from "./helpers/workspace.mjs";

const withAgents = (agents, extra = {}) => ({ version: 1, agents, ...extra });
const writer = { mode: "write", category: "impl", allowedPaths: ["src/**"], defaultVerification: [] };

test("loadConfig reads aria.config.json and applies defaults", (t) => {
	const root = workspace(t);
	const config = loadConfig(root);
	assert.equal(config.specs.dir, "specs");
	assert.deepEqual(config.evidence.generatedInputs, []);
	assert.deepEqual(config.impactRules, []);
	assert.equal(config.locale, "en");
	assert.deepEqual(ownerTerritories(config).backend, CONFIG.agents.backend.allowedPaths);
	assert.deepEqual(ownerVerification(config).security, []);
});

test("a missing or malformed file is a ConfigError naming the file", (t) => {
	const root = workspace(t);
	writeFileSync(join(root, "aria.config.json"), "{ not json");
	assert.throws(() => loadConfig(root), (error) => {
		assert.ok(error instanceof ConfigError);
		assert.match(error.message, /aria\.config\.json is invalid: not valid JSON/);
		return true;
	});
	rmSync(join(root, "aria.config.json"));
	assert.throws(() => loadConfig(root), /cannot read .*ENOENT; start from templates\/aria\.config\.json/);
});

test("version must be 1", () => {
	assert.throws(() => normalizeConfig({ version: 2, agents: {} }), /version: must be 1 \(found: 2\)/);
});

test("a read-only agent with allowedPaths is rejected", () => {
	const auditor = { ...writer, mode: "read-only" };
	assert.throws(
		() => normalizeConfig(withAgents({ auditor })),
		/agents\.auditor\.allowedPaths: must be empty for a read-only agent/,
	);
});

test("agent entries are type-checked", () => {
	assert.throws(() => normalizeConfig(withAgents({ a: { ...writer, mode: "admin" } })), /mode/);
	assert.throws(() => normalizeConfig(withAgents({ a: { ...writer, category: "" } })), /category/);
	assert.throws(
		() => normalizeConfig(withAgents({ a: { ...writer, allowedPaths: "src/**" } })),
		/allowedPaths/,
	);
	assert.throws(
		() => normalizeConfig(withAgents({ a: { ...writer, defaultVerification: [1] } })),
		/defaultVerification/,
	);
});

test("an impact rule must name a declared agent", () => {
	const rule = { agent: "ghost", requirement: "required", rule: "x", match: ["a/**"] };
	assert.throws(
		() => normalizeConfig(withAgents({ a: writer }, { impactRules: [rule] })),
		/impactRules\[0\]\.agent: must name an agent declared in agents \(a\) \(found: "ghost"\)/,
	);
	const ok = normalizeConfig(withAgents({ a: writer }, { impactRules: [{ ...rule, agent: "a" }] }));
	assert.equal(ok.impactRules.length, 1);
});

test("external resources add to the fixed prefixes and never remove them", () => {
	const config = normalizeConfig(withAgents({}, { run: { externalResources: ["neon", "ci"] } }));
	assert.deepEqual(config.run.externalResources, [...FIXED_EXTERNAL_RESOURCE_PREFIXES, "neon"]);
	const pattern = externalResourcePattern(config);
	assert.ok(pattern.test("neon:test"));
	assert.ok(pattern.test("external:payments"));
	assert.ok(!pattern.test("port:3000"));
	assert.throws(
		() => normalizeConfig(withAgents({}, { run: { externalResources: ["a|b"] } })),
		/run\.externalResources\[0\]: must be a lowercase prefix/,
	);
});

test("paths from config must stay inside the repository", () => {
	assert.throws(
		() => normalizeConfig(withAgents({}, { evidence: { generatedInputs: ["../secret"] } })),
		/generatedInputs/,
	);
	assert.throws(
		() => normalizeConfig(withAgents({}, { evidence: { generatedInputs: ["/etc/passwd"] } })),
		/generatedInputs/,
	);
	assert.throws(() => normalizeConfig(withAgents({}, { specs: { dir: "../specs" } })), /specs\.dir: must be a relative path/);
});

test("locale is en or pt-BR", () => {
	assert.equal(normalizeConfig(withAgents({}, { locale: "pt-BR" })).locale, "pt-BR");
	assert.throws(() => normalizeConfig(withAgents({}, { locale: "fr" })), /locale/);
});

test("every problem is reported at once, each with its location", () => {
	const config = {
		version: 1,
		agents: {
			api: { mode: "admin", category: "", allowedPaths: [], defaultVerification: [] },
			auditor: { mode: "read-only", category: "audit", allowedPaths: ["src/**"], defaultVerification: [] },
		},
		locale: "fr",
	};
	assert.throws(() => normalizeConfig(config), (error) => {
		assert.ok(error instanceof ConfigError);
		assert.deepEqual(error.problems, [
			'agents.api.mode: must be one of read-only, write (found: "admin")',
			'agents.api.category: must be a non-empty string (found: "")',
			"agents.auditor.allowedPaths: must be empty for a read-only agent (found: src/**)",
			'locale: must be one of en, pt-BR (found: "fr")',
		]);
		assert.match(error.message, /^aria\.config\.json has 4 problems:\n {2}- agents\.api\.mode/);
		return true;
	});
});

test("unknown keys are reported, with a suggestion when close to a known one", () => {
	assert.throws(
		() => normalizeConfig({ version: 1, agent: {} }),
		(error) => {
			assert.deepEqual(error.problems, [
				'agent: unknown key (did you mean "agents"?)',
				"agents: must be an object of agents by name (found: undefined)",
			]);
			return true;
		},
	);
	assert.throws(
		() => normalizeConfig(withAgents({ a: { ...writer, allowedPath: [] } }, { specs: { folder: "x" } })),
		(error) => {
			assert.ok(error.problems.includes('agents.a.allowedPath: unknown key (did you mean "allowedPaths"?)'));
			assert.ok(error.problems.includes("specs.folder: unknown key"));
			return true;
		},
	);
	// $schema is allowed, for editor support.
	assert.doesNotThrow(() => normalizeConfig(withAgents({}, { $schema: "./schema.json" })));
});

test("the starter template is valid", () => {
	const template = JSON.parse(readFileSync(new URL("../templates/aria.config.json", import.meta.url)));
	const config = normalizeConfig(template);
	assert.ok(Object.keys(config.agents).length > 0);
	assert.deepEqual(ownerTerritories(config).security, []);
});

test("R3.1 (0016): an agent named lead is refused, at agents.lead, with the reason", () => {
	assert.throws(
		() => normalizeConfig(withAgents({ lead: writer })),
		(error) => {
			assert.ok(error instanceof ConfigError);
			assert.ok(
				error.problems.includes('agents.lead: the name "lead" is reserved for the main session'),
				error.problems.join(" | "),
			);
			return true;
		},
	);
});

test("R3.1 (0016): the reservation holds for a read-only agent and next to valid agents, and only for the exact name", () => {
	const auditor = { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] };
	assert.throws(() => normalizeConfig(withAgents({ lead: auditor })), /agents\.lead: the name "lead" is reserved for the main session/);
	assert.throws(
		() => normalizeConfig(withAgents({ api: writer, lead: writer })),
		(error) => {
			assert.deepEqual(error.problems, ['agents.lead: the name "lead" is reserved for the main session']);
			return true;
		},
	);
	for (const name of ["leader", "lead2", "mislead", "lead-dev"]) {
		assert.doesNotThrow(() => normalizeConfig(withAgents({ [name]: writer })), name);
	}
});

test("R3.1 (0016): loadConfig fails on a file with an agent named lead", (t) => {
	const root = workspace(t);
	writeFileSync(join(root, "aria.config.json"), JSON.stringify(withAgents({ lead: writer })));
	assert.throws(() => loadConfig(root), /agents\.lead: the name "lead" is reserved for the main session/);
});

test("R4.1 (0017): an agent whose name folds to lead is refused, at agents.<name>, with the reason", () => {
	for (const name of ["Lead", "LEAD", "lEaD"]) {
		assert.throws(
			() => normalizeConfig(withAgents({ [name]: writer })),
			(error) => {
				assert.ok(error instanceof ConfigError);
				assert.ok(
					error.problems.includes(`agents.${name}: the name "${name}" is reserved for the main session`) ||
						error.problems.some((problem) => problem.startsWith(`agents.${name}:`) && /reserved for the main session/.test(problem)),
					error.problems.join(" | "),
				);
				return true;
			},
			name,
		);
	}
});

test("R4.1 (0017): the case variants fail loading a file, next to valid agents, and leader stays valid", (t) => {
	const root = workspace(t);
	for (const name of ["Lead", "LEAD", "lEaD"]) {
		writeFileSync(join(root, "aria.config.json"), JSON.stringify(withAgents({ api: writer, [name]: writer })));
		assert.throws(() => loadConfig(root), new RegExp(`agents\\.${name}: .*reserved for the main session`), name);
	}
	writeFileSync(join(root, "aria.config.json"), JSON.stringify(withAgents({ api: writer, leader: writer, Leader: writer })));
	assert.doesNotThrow(() => loadConfig(root));
});

// --- Spec 0020: the `tests` section (R6.1, R6.9, R6.10) ------------------------------

const withTests = (tests) => withAgents({ a: writer }, { tests });
const problemsOf = (config) => {
	try {
		normalizeConfig(config);
	} catch (error) {
		assert.ok(error instanceof ConfigError, String(error));
		return error.problems;
	}
	return [];
};

test("R6.1: a valid tests section is accepted and kept", () => {
	const config = normalizeConfig(withTests({ journeys: "e2e/JOURNEYS.md", protected: ["e2e/**", "test/contract/**"] }));
	assert.equal(config.tests.journeys, "e2e/JOURNEYS.md");
	assert.deepEqual(config.tests.protected, ["e2e/**", "test/contract/**"]);
	assert.doesNotThrow(() => normalizeConfig(withTests({})));
	assert.doesNotThrow(() => normalizeConfig(withTests({ protected: [] })));
	assert.doesNotThrow(() => normalizeConfig(withAgents({ a: writer })), "tests is optional");
});

test("R6.1: an unknown key under tests, a numeric journeys and an empty protected entry are reported with their location", () => {
	assert.ok(problemsOf(withTests({ folder: "e2e" })).some((p) => p.startsWith("tests.folder: unknown key")));
	assert.ok(problemsOf(withTests({ journeys: 7 })).some((p) => p.startsWith("tests.journeys:")));
	assert.ok(problemsOf(withTests({ protected: [""] })).some((p) => p.startsWith("tests.protected[0]:")));
	assert.ok(problemsOf(withTests({ protected: "e2e/**" })).some((p) => p.startsWith("tests.protected:")));
	assert.ok(problemsOf(withTests({ protected: ["e2e/**", 3] })).some((p) => p.startsWith("tests.protected[1]:")));
	assert.ok(problemsOf(withAgents({ a: writer }, { tests: [] })).some((p) => p.startsWith("tests:")));
});

test("R6.10: a protected entry that does not show what it matches is reported", () => {
	const bad = [
		"e2e/*.spec.ts",
		"e2e/**/x.ts",
		"*",
		"e2e/**/",
		"e2e/***",
		"/abs/**",
		"../e2e/**",
		"e2e/../x/**",
		"./e2e/**",
		"e2e\\a.spec.ts",
		"e2e//a.spec.ts",
		"e2e/./a.spec.ts",
		"e2e/",
		".",
		"!e2e/**",
		"!e2e/a.spec.ts",
	];
	for (const entry of bad) {
		const problems = problemsOf(withTests({ protected: [entry] }));
		assert.ok(
			problems.some((p) => p.startsWith("tests.protected[0]:")),
			`protected entry ${JSON.stringify(entry)} must be reported; got ${JSON.stringify(problems)}`,
		);
	}
});

test("R6.10: an exact path, a directory and one trailing /** are accepted as protected entries", () => {
	for (const entry of ["e2e/**", "e2e", "e2e/a.spec.ts", "test/contract/**", "a.b/c-d_e/**"]) {
		assert.deepEqual(problemsOf(withTests({ protected: [entry] })), [], entry);
	}
});

test("R6.10: a journeys path that leaves the repository, is not .md or is a control file is reported", () => {
	const bad = [
		"../J.md",
		"/abs/J.md",
		"./e2e/J.md",
		"e2e\\J.md",
		"e2e//J.md",
		"e2e/JOURNEYS.txt",
		"e2e/JOURNEYS",
		".claude/settings.json",
		".claude/J.md",
		".Claude/J.md",
		".git/J.md",
		".aria/J.md",
		".github/workflows/ci.md",
		"node_modules/pkg/J.md",
		"aria.config.json",
		"CLAUDE.md",
		"docs/CLAUDE.md",
		"docs/claude.md",
		"docs/Claude.MD",
		"CLAUDE.local.md",
		"docs/claude.local.md",
		"AGENTS.md",
		"sub/agents.md",
		"CODEOWNERS",
		"docs/CODEOWNERS",
	];
	for (const entry of bad) {
		const problems = problemsOf(withTests({ journeys: entry }));
		assert.ok(
			problems.some((p) => p.startsWith("tests.journeys:")),
			`journeys ${JSON.stringify(entry)} must be reported; got ${JSON.stringify(problems)}`,
		);
	}
});

test("R6.10: ordinary journeys paths are accepted", () => {
	for (const entry of ["e2e/JOURNEYS.md", "docs/journeys.md", "J.md", "docs/CLAUDE-notes.md"]) {
		assert.deepEqual(problemsOf(withTests({ journeys: entry })), [], entry);
	}
});

test("R6.1: loadConfig reads a tests section from the file and reports a bad one", (t) => {
	const root = workspace(t);
	writeFileSync(
		join(root, "aria.config.json"),
		JSON.stringify({ ...CONFIG, tests: { journeys: "e2e/JOURNEYS.md", protected: ["e2e/**"] } }),
	);
	assert.deepEqual(loadConfig(root).tests.protected, ["e2e/**"]);
	writeFileSync(join(root, "aria.config.json"), JSON.stringify({ ...CONFIG, tests: { protected: ["e2e/*.ts"] } }));
	assert.throws(() => loadConfig(root), /tests\.protected\[0\]/);
});

// --- Spec 0021: run.verificationRepeats, checks and run.closeChecks (R2.1, R3.1, R3.4, R3.10, R3.11, R3.13) ---

// Loads without throwing, as an assertion: a config this spec accepts must not raise a ConfigError.
function accepted(config, label = "") {
	let normalized;
	assert.doesNotThrow(() => {
		normalized = normalizeConfig(config);
	}, `${label} must load`);
	return normalized;
}

function refused(config, pattern, label = "") {
	assert.throws(
		() => normalizeConfig(config),
		(error) => {
			assert.ok(error instanceof ConfigError, `${label}: ${error}`);
			assert.match(error.message, pattern, label);
			return true;
		},
		label,
	);
}

const withRun = (run, extra = {}) => withAgents({ api: writer }, { run, ...extra });
const UNIT = ["npm test"];

test("R2.1: run.verificationRepeats is an integer from 1 to 5 and defaults to 1", () => {
	assert.equal(accepted(withAgents({ api: writer })).run.verificationRepeats, 1, "default");
	for (const value of [1, 2, 3, 4, 5]) {
		assert.equal(accepted(withRun({ verificationRepeats: value }), String(value)).run.verificationRepeats, value);
	}
	for (const value of [0, 6, -1, 2.5, "2", null, true, [], {}]) {
		refused(withRun({ verificationRepeats: value }), /run\.verificationRepeats/, JSON.stringify(value));
	}
});

test("R3.1: checks maps a lowercase layer name to a non-empty array of commands, and the loader keeps it", () => {
	const checks = { static: ["npm run lint", "npx tsc --noEmit"], unit: UNIT, "e2e-2": ["npx playwright test"] };
	assert.deepEqual(accepted(withAgents({ api: writer }, { checks })).checks, checks);
});

test("R3.1: any other shape of checks is reported at checks, with its location", () => {
	const bad = {
		"an array": [],
		"a string": "npm test",
		"a layer that is not an array": { unit: "npm test" },
		"an empty layer": { unit: [] },
		"a command that is not a string": { unit: [1] },
		"an empty command": { unit: [""] },
		"a layer name in capitals": { Unit: UNIT },
		"a layer name that starts with a digit": { "1unit": UNIT },
		"a layer name with an underscore": { a_b: UNIT },
		"an empty layer name": { "": UNIT },
		"a layer name with a slash": { "a/b": UNIT },
		"a layer name that climbs out": { "../evil": UNIT },
		"a layer name with a trailing newline": { "unit\n": UNIT },
	};
	assert.ok(accepted(withAgents({ api: writer }, { checks: { unit: UNIT } })).checks, "control");
	for (const [label, checks] of Object.entries(bad)) {
		refused(withAgents({ api: writer }, { checks }), /checks/, label);
	}
});

test("R3.4: run.closeChecks lists layer names that checks defines", () => {
	const config = withRun({ closeChecks: ["static", "unit"] }, { checks: { static: UNIT, unit: UNIT } });
	assert.deepEqual(accepted(config).run.closeChecks, ["static", "unit"]);
	assert.deepEqual(accepted(withRun({ closeChecks: [] }, { checks: { unit: UNIT } })).run.closeChecks, []);
});

test("R3.4: a closeChecks name that checks does not define, or a closeChecks of another shape, is reported at run.closeChecks", () => {
	assert.ok(accepted(withRun({ closeChecks: ["unit"] }, { checks: { unit: UNIT } })), "control");
	refused(withRun({ closeChecks: ["ghost"] }, { checks: { unit: UNIT } }), /run\.closeChecks[\s\S]*ghost|ghost[\s\S]*run\.closeChecks/, "an undefined layer");
	refused(withRun({ closeChecks: ["unit"] }), /run\.closeChecks[\s\S]*unit|unit[\s\S]*run\.closeChecks/, "no checks at all");
	for (const closeChecks of ["unit", 1, [1], [""], ["Unit"], [["unit"]], null]) {
		refused(withRun({ closeChecks }, { checks: { unit: UNIT } }), /run\.closeChecks/, JSON.stringify(closeChecks));
	}
});

test("R3.10, R3.11 (SEC-0021-P3): a layer that would resolve to no command at close cannot be loaded", () => {
	assert.ok(accepted(withRun({ closeChecks: ["unit"] }, { checks: { unit: UNIT } })), "control");
	refused(withRun({ closeChecks: ["unit"] }, { checks: { unit: [] } }), /checks/, "an empty layer cited by closeChecks");
});

test("R3.10 (SEC-0021-P3): loadConfig fails on a file with an undefined closeChecks layer or a broken checks, as for any invalid config", (t) => {
	const root = workspace(t);
	const write = (patch) => writeFileSync(join(root, "aria.config.json"), JSON.stringify({ ...CONFIG, ...patch }));
	write({ checks: { unit: UNIT }, run: { ...CONFIG.run, closeChecks: ["unit"] } });
	let loaded;
	assert.doesNotThrow(() => {
		loaded = loadConfig(root);
	}, "a valid checks and closeChecks load");
	assert.deepEqual(loaded.run.closeChecks, ["unit"]);
	write({ checks: { unit: UNIT }, run: { ...CONFIG.run, closeChecks: ["ghost"] } });
	assert.throws(() => loadConfig(root), (error) => error instanceof ConfigError && /ghost/.test(error.message));
	write({ checks: { "../evil": UNIT } });
	assert.throws(() => loadConfig(root), (error) => error instanceof ConfigError && /checks/.test(error.message) && !/unknown key/.test(error.message));
});

// --- Spec 0022: run.verificationBudgetSeconds (R3.2) ---

test("R3.2: run.verificationBudgetSeconds is an integer from 1 to 3600, and the loader keeps it", () => {
	for (const value of [1, 2, 60, 3599, 3600]) {
		assert.equal(accepted(withRun({ verificationBudgetSeconds: value }), String(value)).run.verificationBudgetSeconds, value);
	}
});

test("R3.2: any other value of run.verificationBudgetSeconds is reported at run.verificationBudgetSeconds", () => {
	assert.ok(accepted(withRun({ verificationBudgetSeconds: 1 })), "control");
	for (const value of [0, 3601, -1, 1.5, 0.5, "60", "", null, true, false, [], {}, [60], NaN, Infinity]) {
		refused(withRun({ verificationBudgetSeconds: value }), /run\.verificationBudgetSeconds(?!: unknown key)/, JSON.stringify(value));
	}
});

test("R3.2, R3.5: without run.verificationBudgetSeconds the loader sets none, so accept reports no slow command", () => {
	assert.equal(accepted(withRun({ verificationBudgetSeconds: 60 })).run.verificationBudgetSeconds, 60, "the key is known");
	assert.equal(Object.hasOwn(accepted(withAgents({ api: writer })).run, "verificationBudgetSeconds"), false);
	assert.equal(Object.hasOwn(accepted(withRun({ verificationRepeats: 2 })).run, "verificationBudgetSeconds"), false);
});

test("R3.2 (SEC-0022-P21): loadConfig accepts every config that passed before this spec, and the new key beside the old ones", (t) => {
	const root = workspace(t);
	const before = {
		"the fixture config": CONFIG,
		"the template": JSON.parse(readFileSync(new URL("../templates/aria.config.json", import.meta.url), "utf8")),
		"this repository's config": JSON.parse(readFileSync(new URL("../aria.config.json", import.meta.url), "utf8")),
		"a run section with every key of spec 0021": { ...CONFIG, checks: { unit: UNIT }, run: { ...CONFIG.run, verificationRepeats: 3, closeChecks: ["unit"] } },
		"an empty run section": { ...CONFIG, run: {} },
		"no run section": (({ run, ...rest }) => rest)(CONFIG),
	};
	for (const [label, config] of Object.entries(before)) {
		writeFileSync(join(root, "aria.config.json"), JSON.stringify(config));
		assert.doesNotThrow(() => loadConfig(root), label);
		const budgeted = { ...config, run: { ...config.run, verificationBudgetSeconds: 60 } };
		writeFileSync(join(root, "aria.config.json"), JSON.stringify(budgeted));
		let loaded;
		assert.doesNotThrow(() => {
			loaded = loadConfig(root);
		}, `${label}, with the budget`);
		assert.equal(loaded.run.verificationBudgetSeconds, 60, label);
	}
});

test("R3.2: loadConfig fails on a file whose budget is out of range, naming the key", (t) => {
	const root = workspace(t);
	writeFileSync(join(root, "aria.config.json"), JSON.stringify({ ...CONFIG, run: { ...CONFIG.run, verificationBudgetSeconds: 0 } }));
	assert.throws(() => loadConfig(root), (error) => {
		assert.ok(error instanceof ConfigError, String(error));
		assert.match(error.message, /run\.verificationBudgetSeconds/);
		assert.doesNotMatch(error.message, /unknown key/, "the value is out of range, the key is known");
		return true;
	});
});
