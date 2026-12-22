import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
	ConfigError,
	KNOWN_KEYS,
	VALID_LOCALES,
	VALID_MODES,
	VALID_REQUIREMENTS,
	normalizeConfig,
} from "../lib/config.mjs";
import { CONFIG } from "./helpers/workspace.mjs";

// The loader (lib/config.mjs) is what ARIA runs; the schema is what editors
// read. These tests keep them in step: same keys, same enums, and the same
// verdict on a corpus of valid and invalid configs.

const readJson = (relative) => JSON.parse(readFileSync(new URL(`../${relative}`, import.meta.url)));
const schema = readJson("schema/aria.config.schema.json");
const template = readJson("templates/aria.config.json");

// The subset of JSON Schema 2020-12 the ARIA schema uses. A keyword outside
// it fails the test, so the schema cannot grow past what is checked here.
const SUPPORTED = new Set([
	"$schema", "$id", "$defs", "$ref", "title", "description", "default",
	"type", "const", "enum", "required", "properties", "additionalProperties",
	"items", "minLength", "maxItems", "pattern", "not", "if", "then", "propertyNames",
	// Spec 0021 (R3.8): integer ranges and a non-empty list of commands.
	"minimum", "maximum", "minItems",
]);

function typeOf(value) {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}

function valid(node, value) {
	for (const keyword of Object.keys(node)) {
		assert.ok(SUPPORTED.has(keyword), `schema keyword "${keyword}" is not supported by this test`);
	}
	if (node.$ref) return valid(schema.$defs[node.$ref.replace("#/$defs/", "")], value);
	if (node.type === "integer") {
		if (typeOf(value) !== "number" || !Number.isInteger(value)) return false;
	} else if (node.type && typeOf(value) !== node.type) return false;
	if (node.minimum !== undefined && value < node.minimum) return false;
	if (node.maximum !== undefined && value > node.maximum) return false;
	if (node.minItems !== undefined && value.length < node.minItems) return false;
	if ("const" in node && value !== node.const) return false;
	if (node.enum && !node.enum.includes(value)) return false;
	if (node.minLength !== undefined && value.length < node.minLength) return false;
	if (node.maxItems !== undefined && value.length > node.maxItems) return false;
	if (node.pattern && !new RegExp(node.pattern, "u").test(value)) return false;
	if (node.not && valid(node.not, value)) return false;
	if (node.if && valid(node.if, value) && !valid(node.then, value)) return false;
	if (node.items && !value.every((item) => valid(node.items, item))) return false;
	if (typeOf(value) === "object") {
		if (node.required && !node.required.every((key) => key in value)) return false;
		if (node.propertyNames && !Object.keys(value).every((key) => valid(node.propertyNames, key))) return false;
		for (const [key, item] of Object.entries(value)) {
			const property = node.properties?.[key];
			if (property) {
				if (!valid(property, item)) return false;
			} else if (node.additionalProperties === false) {
				return false;
			} else if (typeof node.additionalProperties === "object" && !valid(node.additionalProperties, item)) {
				return false;
			}
		}
	}
	return true;
}

function loaderAccepts(config) {
	try {
		normalizeConfig(config);
		return true;
	} catch (error) {
		if (error instanceof ConfigError) return false;
		throw error;
	}
}

const writer = { mode: "write", category: "impl", allowedPaths: ["src/**"], defaultVerification: ["npm test"] };
const auditor = { mode: "read-only", category: "audit", allowedPaths: [], defaultVerification: [] };
const base = { version: 1, agents: { api: writer, security: auditor } };
const rule = { agent: "security", requirement: "required", rule: "auth", match: ["src/auth/**"] };
const withKey = (extra) => ({ ...base, ...extra });
const withAgent = (patch) => withKey({ agents: { api: { ...writer, ...patch } } });

const VALID = {
	"minimal": base,
	"no agents": { version: 1, agents: {} },
	"template": template,
	"test fixture": CONFIG,
	"all sections": withKey({
		$schema: "./x.json",
		impactRules: [rule],
		specs: { dir: "docs/specs" },
		evidence: { generatedInputs: ["src/generated/types.ts"] },
		run: { externalResources: ["neon", "cloudflare-d1"] },
		locale: "pt-BR",
		contracts: { forbidden: [{ pattern: "\\bDockerfile\\b", reason: "this project has no Docker" }] },
		tests: { journeys: "e2e/JOURNEYS.md", protected: ["e2e/**", "e2e", "test/contract/a.spec.ts"] },
	}),
	// R6.1, R6.9, R6.10 (0020)
	"an empty tests section": withKey({ tests: {} }),
	"tests with only journeys": withKey({ tests: { journeys: "docs/journeys.md" } }),
	"tests with an empty protected list": withKey({ tests: { protected: [] } }),
	"a protected exact file": withKey({ tests: { protected: ["e2e/a.spec.ts"] } }),
	// R2.1, R3.1, R3.4, R3.8 (0021)
	"checks with close checks and repeats": withKey({
		checks: { static: ["npm run lint", "npx tsc --noEmit"], unit: ["npm test"], "e2e-2": ["npx playwright test"] },
		run: { verificationRepeats: 3, closeChecks: ["static", "unit"] },
	}),
	"verificationRepeats at the lower bound": withKey({ run: { verificationRepeats: 1 } }),
	"verificationRepeats at the upper bound": withKey({ run: { verificationRepeats: 5 } }),
	"an empty closeChecks": withKey({ checks: { unit: ["npm test"] }, run: { closeChecks: [] } }),
};

const INVALID = {
	"root is an array": [],
	"version 2": withKey({ version: 2 }),
	"version missing": { agents: {} },
	"agents missing": { version: 1 },
	"unknown root key": withKey({ agent: {} }),
	"mode admin": withAgent({ mode: "admin" }),
	"empty category": withAgent({ category: "" }),
	"allowedPaths a string": withAgent({ allowedPaths: "src/**" }),
	"verification not strings": withAgent({ defaultVerification: [1] }),
	"agent key missing": withKey({ agents: { api: { mode: "write", category: "x", allowedPaths: [] } } }),
	"unknown agent key": withAgent({ owner: "me" }),
	"read-only with paths": withKey({ agents: { security: { ...auditor, allowedPaths: ["src/**"] } } }),
	"impactRules not an array": withKey({ impactRules: {} }),
	"bad requirement": withKey({ impactRules: [{ ...rule, requirement: "optional" }] }),
	"empty rule name": withKey({ impactRules: [{ ...rule, rule: "" }] }),
	"unknown rule key": withKey({ impactRules: [{ ...rule, why: "x" }] }),
	"specs.dir with ..": withKey({ specs: { dir: "../specs" } }),
	"specs.dir absolute": withKey({ specs: { dir: "/specs" } }),
	"specs.dir on a Windows drive": withKey({ specs: { dir: "C:\\specs" } }),
	"specs.dir empty": withKey({ specs: { dir: "" } }),
	"unknown specs key": withKey({ specs: { folder: "x" } }),
	"generated input escapes": withKey({ evidence: { generatedInputs: ["a/../../etc"] } }),
	"resource with a pipe": withKey({ run: { externalResources: ["a|b"] } }),
	"resource in capitals": withKey({ run: { externalResources: ["Neon"] } }),
	"locale fr": withKey({ locale: "fr" }),
	"section not an object": withKey({ run: [] }),
	"forbidden claim without a reason": withKey({ contracts: { forbidden: [{ pattern: "Dockerfile" }] } }),
	"forbidden claim with an empty pattern": withKey({ contracts: { forbidden: [{ pattern: "", reason: "x" }] } }),
	"unknown forbidden claim key": withKey({ contracts: { forbidden: [{ pattern: "x", reason: "y", flags: "i" }] } }),
	"unknown contracts key": withKey({ contracts: { allow: [] } }),
	// R3.1, R3.2 (0016): `lead` is the main session's name.
	"an agent named lead": withKey({ agents: { lead: writer } }),
	"a read-only agent named lead": withKey({ agents: { lead: auditor } }),
	"lead next to valid agents": withKey({ agents: { api: writer, security: auditor, lead: writer } }),
	// R4.2 (0017): the reservation holds in every case.
	"an agent named Lead": withKey({ agents: { Lead: writer } }),
	"an agent named LEAD": withKey({ agents: { LEAD: writer } }),
	"an agent named lEaD": withKey({ agents: { lEaD: writer } }),
	"a read-only agent named LEAD": withKey({ agents: { LEAD: auditor } }),
	// R6.1, R6.10 (0020)
	"tests not an object": withKey({ tests: [] }),
	"unknown tests key": withKey({ tests: { folder: "e2e" } }),
	"numeric journeys": withKey({ tests: { journeys: 7 } }),
	"protected not an array": withKey({ tests: { protected: "e2e/**" } }),
	"protected holding an empty string": withKey({ tests: { protected: [""] } }),
	"protected holding a number": withKey({ tests: { protected: [3] } }),
	"protected with a single star": withKey({ tests: { protected: ["e2e/*.spec.ts"] } }),
	"protected with ** in the middle": withKey({ tests: { protected: ["e2e/**/x.ts"] } }),
	"protected absolute": withKey({ tests: { protected: ["/abs/**"] } }),
	"protected leaving the repository": withKey({ tests: { protected: ["../e2e/**"] } }),
	"protected with a leading ./": withKey({ tests: { protected: ["./e2e/**"] } }),
	"protected with a backslash": withKey({ tests: { protected: ["e2e\\a.spec.ts"] } }),
	"protected with an empty segment": withKey({ tests: { protected: ["e2e//a.spec.ts"] } }),
	"protected with a . segment": withKey({ tests: { protected: ["e2e/./a.spec.ts"] } }),
	"protected negated with !": withKey({ tests: { protected: ["!e2e/**"] } }),
	"journeys leaving the repository": withKey({ tests: { journeys: "../J.md" } }),
	"journeys absolute": withKey({ tests: { journeys: "/abs/J.md" } }),
	"journeys not .md": withKey({ tests: { journeys: "e2e/JOURNEYS.txt" } }),
	"journeys under .claude": withKey({ tests: { journeys: ".claude/settings.json" } }),
	"journeys under .github": withKey({ tests: { journeys: ".github/workflows/ci.md" } }),
	"journeys under .git": withKey({ tests: { journeys: ".git/J.md" } }),
	"journeys under .aria": withKey({ tests: { journeys: ".aria/J.md" } }),
	"journeys under node_modules": withKey({ tests: { journeys: "node_modules/p/J.md" } }),
	"journeys is CLAUDE.md at depth": withKey({ tests: { journeys: "docs/CLAUDE.md" } }),
	"journeys is claude.md in lower case": withKey({ tests: { journeys: "docs/claude.md" } }),
	"journeys is AGENTS.md": withKey({ tests: { journeys: "AGENTS.md" } }),
	"journeys is CLAUDE.local.md": withKey({ tests: { journeys: "CLAUDE.local.md" } }),
	"journeys is aria.config.json": withKey({ tests: { journeys: "aria.config.json" } }),
	// R2.1, R3.1, R3.4, R3.8 (0021): the same rules in the schema and the loader.
	"checks as an array": withKey({ checks: [] }),
	"a layer that is not an array": withKey({ checks: { unit: "npm test" } }),
	"an empty layer": withKey({ checks: { unit: [] } }),
	"a layer holding a number": withKey({ checks: { unit: [1] } }),
	"a layer name in capitals": withKey({ checks: { Unit: ["npm test"] } }),
	"a layer name that starts with a digit": withKey({ checks: { "1unit": ["npm test"] } }),
	"a layer name with an underscore": withKey({ checks: { a_b: ["npm test"] } }),
	"a layer name with a slash": withKey({ checks: { "a/b": ["npm test"] } }),
	"closeChecks as a string": withKey({ checks: { unit: ["npm test"] }, run: { closeChecks: "unit" } }),
	"closeChecks holding a number": withKey({ checks: { unit: ["npm test"] }, run: { closeChecks: [1] } }),
	"closeChecks holding an invalid layer name": withKey({ checks: { unit: ["npm test"] }, run: { closeChecks: ["Unit"] } }),
	"verificationRepeats 0": withKey({ run: { verificationRepeats: 0 } }),
	"verificationRepeats 6": withKey({ run: { verificationRepeats: 6 } }),
	"verificationRepeats 2.5": withKey({ run: { verificationRepeats: 2.5 } }),
	"verificationRepeats as a string": withKey({ run: { verificationRepeats: "2" } }),
	"verificationRepeats negative": withKey({ run: { verificationRepeats: -1 } }),
};

// R3.2 (0016): only the exact name is reserved.
const NEAR_LEAD = ["leader", "lead2", "mislead", "lead-dev"];

// Rules the schema cannot express; only the loader checks them.
const LOADER_ONLY = {
	"impact rule names an undeclared agent": withKey({ impactRules: [{ ...rule, agent: "ghost" }] }),
	"forbidden claim that is not a regular expression": withKey({ contracts: { forbidden: [{ pattern: "a(", reason: "x" }] } }),
};

for (const [name, config] of Object.entries(VALID)) {
	test(`schema and loader both accept: ${name}`, () => {
		assert.equal(valid(schema, config), true, "schema");
		assert.equal(loaderAccepts(config), true, "loader");
	});
}

for (const [name, config] of Object.entries(INVALID)) {
	test(`schema and loader both reject: ${name}`, () => {
		assert.equal(valid(schema, config), false, "schema");
		assert.equal(loaderAccepts(config), false, "loader");
	});
}

for (const name of NEAR_LEAD) {
	test(`R3.2 (0016): schema and loader both accept an agent named ${name}`, () => {
		const config = withKey({ agents: { [name]: writer } });
		assert.equal(valid(schema, config), true, "schema");
		assert.equal(loaderAccepts(config), true, "loader");
	});
}

test("rules only the loader can check are documented in the schema", () => {
	for (const config of Object.values(LOADER_ONLY)) {
		assert.equal(valid(schema, config), true);
		assert.equal(loaderAccepts(config), false);
	}
	assert.match(schema.description, /impact rule must name an agent declared/);
	assert.match(schema.description, /forbidden claim pattern must compile/);
});

test("schema and loader declare the same keys and enums", () => {
	const keys = (node) => Object.keys(node.properties).sort();
	assert.deepEqual(keys(schema), [...KNOWN_KEYS.root].sort());
	assert.deepEqual(keys(schema.$defs.agent), [...KNOWN_KEYS.agent].sort());
	assert.deepEqual(keys(schema.$defs.impactRule), [...KNOWN_KEYS.impactRule].sort());
	assert.deepEqual(keys(schema.$defs.forbiddenClaim), ["pattern", "reason"]);
	for (const section of ["specs", "evidence", "run", "contracts", "tests"]) {
		assert.deepEqual(keys(schema.properties[section]), [...KNOWN_KEYS[section]].sort());
	}
	assert.deepEqual(schema.$defs.agent.properties.mode.enum, VALID_MODES);
	assert.deepEqual(schema.$defs.impactRule.properties.requirement.enum, VALID_REQUIREMENTS);
	assert.deepEqual(schema.properties.locale.enum, VALID_LOCALES);
});

test("defaults in the schema are the loader's defaults", () => {
	const config = normalizeConfig({ version: 1, agents: {} });
	assert.equal(config.specs.dir, schema.properties.specs.properties.dir.default);
	assert.equal(config.locale, schema.properties.locale.default);
	assert.deepEqual(config.impactRules, schema.properties.impactRules.default);
	assert.deepEqual(config.evidence.generatedInputs, schema.properties.evidence.properties.generatedInputs.default);
	assert.deepEqual(config.contracts.forbidden, schema.properties.contracts.properties.forbidden.default);
});

test("the template points editors at the schema in this repository", () => {
	assert.equal(
		template.$schema,
		"https://raw.githubusercontent.com/farofinolabs/aria-orchestrator/main/schema/aria.config.schema.json",
	);
});

// --- Spec 0021 (R3.8): checks, run.closeChecks and run.verificationRepeats are in both ---

test("R3.8 (0021): the schema and the loader declare checks, closeChecks and verificationRepeats", () => {
	assert.ok(KNOWN_KEYS.root.includes("checks"), "the loader knows the root key checks");
	assert.ok(KNOWN_KEYS.run.includes("closeChecks") && KNOWN_KEYS.run.includes("verificationRepeats"), "the loader knows the run keys");
	assert.ok(schema.properties.checks, "the schema describes checks");
	const run = schema.properties.run.properties;
	assert.ok(run.closeChecks, "the schema describes run.closeChecks");
	assert.ok(run.verificationRepeats, "the schema describes run.verificationRepeats");
	assert.equal(run.verificationRepeats.type, "integer");
	assert.equal(run.verificationRepeats.minimum, 1);
	assert.equal(run.verificationRepeats.maximum, 5);
	assert.equal(run.verificationRepeats.default, 1);
	assert.equal(normalizeConfig({ version: 1, agents: {} }).run.verificationRepeats, run.verificationRepeats.default);
});

test("R3.8 (0021): the schema says that a closeChecks name must be a layer checks defines", () => {
	assert.match(schema.description, /closeChecks/);
});

test("R3.4, R3.8 (0021): a closeChecks name that checks does not define is a loader-only rule, and the schema says so", () => {
	const config = withKey({ checks: { unit: ["npm test"] }, run: { closeChecks: ["ghost"] } });
	assert.equal(valid(schema, config), true, "the schema cannot see which layers checks defines");
	assert.equal(loaderAccepts(config), false);
	assert.match(schema.description, /closeChecks[\s\S]*checks|checks[\s\S]*closeChecks/);
});

// --- Spec 0022 (R3.2): run.verificationBudgetSeconds is in both, with the same rule ---

const BUDGET_VALID = {
	"budget at the lower bound": withKey({ run: { verificationBudgetSeconds: 1 } }),
	"budget at the upper bound": withKey({ run: { verificationBudgetSeconds: 3600 } }),
	"budget beside the keys of spec 0021": withKey({ checks: { unit: ["npm test"] }, run: { verificationBudgetSeconds: 60, verificationRepeats: 2, closeChecks: ["unit"] } }),
};

const BUDGET_INVALID = {
	"budget 0": withKey({ run: { verificationBudgetSeconds: 0 } }),
	"budget 3601": withKey({ run: { verificationBudgetSeconds: 3601 } }),
	"budget 1.5": withKey({ run: { verificationBudgetSeconds: 1.5 } }),
	"budget negative": withKey({ run: { verificationBudgetSeconds: -1 } }),
	"budget as a string": withKey({ run: { verificationBudgetSeconds: "60" } }),
	"budget null": withKey({ run: { verificationBudgetSeconds: null } }),
	"budget true": withKey({ run: { verificationBudgetSeconds: true } }),
};

for (const [name, config] of Object.entries(BUDGET_VALID)) {
	test(`R3.2 (0022): schema and loader both accept: ${name}`, () => {
		assert.equal(valid(schema, config), true, "schema");
		assert.equal(loaderAccepts(config), true, "loader");
	});
}

for (const [name, config] of Object.entries(BUDGET_INVALID)) {
	test(`R3.2 (0022): schema and loader both reject: ${name}`, () => {
		assert.equal(valid(schema, config), false, "schema");
		assert.equal(loaderAccepts(config), false, "loader");
		assert.equal(loaderRejection(config).includes("unknown key"), false, "the loader rejects the value, not the key");
	});
}

function loaderRejection(config) {
	try {
		normalizeConfig(config);
		return "";
	} catch (error) {
		if (error instanceof ConfigError) return error.message;
		throw error;
	}
}

test("R3.2 (0022): the schema describes run.verificationBudgetSeconds as an integer from 1 to 3600, and the loader knows the key", () => {
	assert.ok(KNOWN_KEYS.run.includes("verificationBudgetSeconds"), "the loader knows the run key");
	const budget = schema.properties.run.properties.verificationBudgetSeconds;
	assert.ok(budget, "the schema describes run.verificationBudgetSeconds");
	assert.equal(budget.type, "integer");
	assert.equal(budget.minimum, 1);
	assert.equal(budget.maximum, 3600);
	assert.ok(typeof budget.description === "string" && budget.description.length > 0);
	assert.equal("default" in budget, false, "no default: absent means no slow field (R3.5)");
});
