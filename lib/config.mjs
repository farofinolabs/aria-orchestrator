// Loader for the consumer repository's `aria.config.json`.
//
// The engine never hard-codes a project's agents, territories, spec folder or
// external resources: every module that needs them receives the object
// returned here. An invalid config fails loudly at load time instead of
// silently further down a run.
//
// schema/aria.config.schema.json describes the same rules for editors; the
// tests keep the two in step. `aria validate config` runs this loader.

import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { controlFileFor, foldCase, parseVerificationCommand, unnormalisedPath } from "./execution-graph.mjs";

export const CONFIG_FILE = "aria.config.json";
// Runtime state of a consumer repository (runs, snapshots, handoffs).
export const STATE_DIR = ".aria";

export const VALID_MODES = ["read-only", "write"];
export const VALID_REQUIREMENTS = ["required", "recommended"];
export const VALID_LOCALES = ["en", "pt-BR"];
// Icon sets of the terminal output (spec 0027, R1.2).
export const VALID_ICON_SETS = ["unicode", "nerd", "ascii"];
// Spec 0031 (R1.5): the first is the default.
export const VALID_SHORTCUTS = ["refuse", "off"];

// Resource prefixes whose exclusivity a local lock cannot prove (another
// clone, host or CI). The project adds its own (`neon`, `cloudflare`, …);
// config can only add to this list, never remove from it.
export const FIXED_EXTERNAL_RESOURCE_PREFIXES = ["external", "ci"];
const RESOURCE_PREFIX_PATTERN = /^[a-z][a-z0-9-]*$/;
// A layer name of `checks` (spec 0021, R3.1). It reaches evidence file names,
// so every place that builds a path from one checks it again (R3.13).
export const LAYER_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

// Verification used when a task has none and its owner declares none.
export const FALLBACK_VERIFICATION = ["npm test"];

// Each problem names where it is (`agents.api.mode`) and what was expected.
// A load reports every problem at once, so one edit can fix them all.
export class ConfigError extends Error {
	constructor(problems, file = CONFIG_FILE) {
		const message =
			problems.length === 1
				? `${file} is invalid: ${problems[0]}`
				: `${file} has ${problems.length} problems:\n${problems.map((p) => `  - ${p}`).join("\n")}`;
		super(message);
		this.name = "ConfigError";
		this.problems = problems;
	}
}

// Keys each object accepts. Anything else is reported, usually a typo.
export const KNOWN_KEYS = {
	root: ["$schema", "version", "agents", "impactRules", "specs", "evidence", "run", "contracts", "tests", "locale", "checks", "display", "release", "guardRails", "qa"],
	agent: ["mode", "category", "allowedPaths", "defaultVerification"],
	impactRule: ["agent", "requirement", "rule", "match"],
	specs: ["dir"],
	evidence: ["generatedInputs"],
	run: ["externalResources", "closeBuild", "closeChecks", "verificationRepeats", "verificationBudgetSeconds", "stallMinutes"],
	guardRails: ["shortcuts"],
	qa: ["cleanRounds", "maxRounds", "tokenLimit"],
	contracts: ["forbidden"],
	tests: ["journeys", "protected"],
	display: ["icons"],
	forbiddenClaim: ["pattern", "reason"],
	release: ["versionFiles", "changelog", "tagPrefix"],
};

// Spec 0032 (R3.3, R4.1): the QA loop's defaults. No `tokenLimit` by default.
export const QA_DEFAULTS = { cleanRounds: 2, maxRounds: 5 };

// Spec 0001 (R5.1): the `release` object's defaults.
export const RELEASE_DEFAULTS = { versionFiles: ["package.json"], changelog: "CHANGELOG.md", tagPrefix: "v" };
// Spec 0001 (R6.3): a tag prefix reaches git, so it can neither start an
// option nor hold a pattern character. Empty is allowed.
const TAG_PREFIX_PATTERN = /^(?:[A-Za-z0-9][A-Za-z0-9._/-]*)?$/;

const found = (value) => `(found: ${JSON.stringify(value)})`;
const oneOf = (values) => values.join(", ");

function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value) {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

// Relative, inside the repository: no absolute path, no `..` segment.
function isContainedPath(path) {
	return (
		typeof path === "string" &&
		path.length > 0 &&
		!isAbsolute(path) &&
		!/^[A-Za-z]:/.test(path) &&
		!path.split(/[\\/]/).includes("..")
	);
}

// Levenshtein distance, for "did you mean" on unknown keys.
function distance(a, b) {
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i += 1) {
		const current = [i];
		for (let j = 1; j <= b.length; j += 1) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
			);
		}
		previous = current;
	}
	return previous[b.length];
}

function unknownKeys(problems, where, object, known) {
	for (const key of Object.keys(object)) {
		if (known.includes(key)) continue;
		const close = known.find(
			(candidate) =>
				distance(key.toLowerCase(), candidate.toLowerCase()) <= Math.max(1, Math.floor(candidate.length / 4)),
		);
		const at = where ? `${where}.${key}` : key;
		problems.push(`${at}: unknown key${close ? ` (did you mean "${close}"?)` : ""}`);
	}
}

function checkAgent(problems, name, entry) {
	const at = `agents.${name}`;
	if (foldCase(name) === "lead") problems.push(`${at}: the name "lead" is reserved for the main session`);
	if (!isObject(entry)) {
		problems.push(`${at}: must be an object`);
		return;
	}
	unknownKeys(problems, at, entry, KNOWN_KEYS.agent);
	if (!VALID_MODES.includes(entry.mode)) {
		problems.push(`${at}.mode: must be one of ${oneOf(VALID_MODES)} ${found(entry.mode)}`);
	}
	if (typeof entry.category !== "string" || entry.category.length === 0) {
		problems.push(`${at}.category: must be a non-empty string ${found(entry.category)}`);
	}
	if (!isStringArray(entry.allowedPaths)) {
		problems.push(`${at}.allowedPaths: must be an array of strings ${found(entry.allowedPaths)}`);
	} else if (entry.mode === "read-only" && entry.allowedPaths.length > 0) {
		// An auditor does not own territory: a read-only agent with paths is
		// a config error, not something left for a later check to notice.
		problems.push(
			`${at}.allowedPaths: must be empty for a read-only agent (found: ${entry.allowedPaths.join(", ")})`,
		);
	}
	// One spelling of a control file (spec 0026, R4.3).
	for (const path of isStringArray(entry.allowedPaths) ? entry.allowedPaths : []) {
		const control = controlFileFor(path);
		if (control !== null && control !== path) {
			problems.push(`${at}.allowedPaths: "${path}" is a case variant of the control file "${control}"; spell it exactly`);
		}
	}
	if (!isStringArray(entry.defaultVerification)) {
		problems.push(
			`${at}.defaultVerification: must be an array of strings ${found(entry.defaultVerification)}`,
		);
	}
}

// An impact rule only yields `required`/`recommended` reviews. The bootstrap
// rule that protects the plugin's own files is fixed in code and never comes
// from here, so a config edit cannot switch it off.
function checkImpactRule(problems, index, rule, agentNames) {
	const at = `impactRules[${index}]`;
	if (!isObject(rule)) {
		problems.push(`${at}: must be an object`);
		return;
	}
	unknownKeys(problems, at, rule, KNOWN_KEYS.impactRule);
	if (typeof rule.agent !== "string" || !agentNames.includes(rule.agent)) {
		const declared = agentNames.length > 0 ? oneOf(agentNames) : "none declared";
		problems.push(`${at}.agent: must name an agent declared in agents (${declared}) ${found(rule.agent)}`);
	}
	if (!VALID_REQUIREMENTS.includes(rule.requirement)) {
		problems.push(
			`${at}.requirement: must be one of ${oneOf(VALID_REQUIREMENTS)} ${found(rule.requirement)}`,
		);
	}
	if (typeof rule.rule !== "string" || rule.rule.length === 0) {
		problems.push(`${at}.rule: must be a non-empty string ${found(rule.rule)}`);
	}
	if (!isStringArray(rule.match)) {
		problems.push(`${at}.match: must be an array of strings ${found(rule.match)}`);
	}
}

// A project rule for `aria validate contracts`: a pattern that must compile
// and the reason shown with each match.
function checkForbiddenClaim(problems, index, claim) {
	const at = `contracts.forbidden[${index}]`;
	if (!isObject(claim)) {
		problems.push(`${at}: must be an object`);
		return;
	}
	unknownKeys(problems, at, claim, KNOWN_KEYS.forbiddenClaim);
	if (typeof claim.pattern !== "string" || claim.pattern.length === 0) {
		problems.push(`${at}.pattern: must be a non-empty string ${found(claim.pattern)}`);
	} else {
		try {
			new RegExp(claim.pattern, "u");
		} catch (error) {
			problems.push(`${at}.pattern: not a valid regular expression (${error.message})`);
		}
	}
	if (typeof claim.reason !== "string" || claim.reason.length === 0) {
		problems.push(`${at}.reason: must be a non-empty string ${found(claim.reason)}`);
	}
}

// Control files the `journeys` skill must never overwrite (spec 0020, R6.10).
const JOURNEYS_CONTROL_DIRECTORIES = [".claude", ".git", ".aria", ".github", "node_modules"];
const JOURNEYS_CONTROL_FILES = ["aria.config.json", "claude.md", "claude.local.md", "agents.md", "codeowners"];

// Why a `tests.journeys` value is refused, or null.
function journeysProblem(path) {
	if (typeof path !== "string" || path.length === 0) return `must be a non-empty string ${found(path)}`;
	if (unnormalisedPath(path)) {
		return `must be a normalised path relative to the repository (no leading / or ./, backslash, or empty, . or .. segment) ${found(path)}`;
	}
	if (!path.endsWith(".md")) return `must end in .md ${found(path)}`;
	const segments = foldCase(path).split("/");
	if (JOURNEYS_CONTROL_DIRECTORIES.includes(segments[0]) || JOURNEYS_CONTROL_FILES.includes(segments.at(-1))) {
		return `must not be a control file ${found(path)}`;
	}
	return null;
}

// Why a `tests.protected` entry is refused, or null: an exact path or a
// directory ending in one `/**`, so each entry matches what it shows.
function protectedProblem(entry) {
	if (typeof entry !== "string" || entry.length === 0) return `must be a non-empty string ${found(entry)}`;
	if (entry.startsWith("!")) return `must not start with ! ${found(entry)}`;
	const base = entry.endsWith("/**") ? entry.slice(0, -3) : entry;
	if (unnormalisedPath(base)) {
		return `must be a normalised path relative to the repository (no leading / or ./, backslash, or empty, . or .. segment) ${found(entry)}`;
	}
	if (base.includes("*")) return `may hold * only as one trailing /** ${found(entry)}`;
	return null;
}

// Optional section: absent is `{}`; present must be an object with known keys.
function section(problems, config, key) {
	const value = config[key];
	if (value === undefined) return {};
	if (!isObject(value)) {
		problems.push(`${key}: must be an object ${found(value)}`);
		return {};
	}
	unknownKeys(problems, key, value, KNOWN_KEYS[key]);
	return value;
}

// The `release` object's shape; the files themselves are read by
// `releasePaths`, which needs the repository.
function checkRelease(problems, release) {
	const { versionFiles, changelog, tagPrefix } = { ...RELEASE_DEFAULTS, ...release };
	const contained = (at, path) => {
		if (!isContainedPath(path)) problems.push(`${at}: must be a relative path inside the repository ${found(path)}`);
	};
	if (!Array.isArray(versionFiles) || versionFiles.length === 0) {
		problems.push(`release.versionFiles: must be a non-empty array of paths ${found(versionFiles)}`);
	} else {
		versionFiles.forEach((path, index) => contained(`release.versionFiles[${index}]`, path));
	}
	contained("release.changelog", changelog);
	if (typeof tagPrefix !== "string" || !TAG_PREFIX_PATTERN.test(tagPrefix)) {
		problems.push(`release.tagPrefix: must be empty or match ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ${found(tagPrefix)}`);
	}
}

// The `release` settings of a loaded config, with their defaults.
export function releaseSettings(config) {
	return { ...RELEASE_DEFAULTS, ...config.release };
}

// Every release file resolved to its real path (spec 0001, R5.2, R6.2).
// `problems` are files that must not be read or written; `missing` are files
// that do not exist, `declared` when the config itself names them. No message
// holds the target of a link.
export function releasePaths(root, config) {
	const settings = releaseSettings(config);
	const rootReal = realpathSync(root);
	const problems = [];
	const missing = [];
	const resolveFile = (location, path, declared) => {
		const full = join(rootReal, path);
		let real;
		let isFile;
		try {
			real = realpathSync(full);
			isFile = statSync(real).isFile();
		} catch (error) {
			let exists = true;
			try {
				lstatSync(full);
			} catch (statError) {
				exists = statError.code !== "ENOENT";
			}
			if (exists) problems.push(`${location}: cannot resolve the file (${error.code}) ${found(path)}`);
			else missing.push({ location, declared, message: `${location}: the file does not exist ${found(path)}` });
			return { path, real: null };
		}
		const inside = relative(rootReal, real);
		if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
			problems.push(`${location}: resolves outside the repository ${found(path)}`);
			return { path, real: null };
		}
		if (!isFile) {
			problems.push(`${location}: is not a file ${found(path)}`);
			return { path, real: null };
		}
		return { path, real };
	};
	const versionFiles = settings.versionFiles.map((path, index) =>
		resolveFile(`release.versionFiles[${index}]`, path, config.release?.versionFiles !== undefined),
	);
	const changelog = resolveFile("release.changelog", settings.changelog, config.release?.changelog !== undefined);
	return { settings, versionFiles, changelog, problems, missing };
}

// What `aria validate config` reports about the release files. A default file
// the project does not have is no problem until a release command needs it.
export function releaseFileProblems(root, config) {
	const { problems, missing } = releasePaths(root, config);
	return [...problems, ...missing.filter((entry) => entry.declared).map((entry) => entry.message)];
}

// Validates a parsed config and returns it with defaults applied. Throws a
// ConfigError listing every problem. The input object is not modified.
export function normalizeConfig(config, file = CONFIG_FILE) {
	if (!isObject(config)) {
		throw new ConfigError([`the root must be a JSON object ${found(config)}`], file);
	}
	const problems = [];
	unknownKeys(problems, "", config, KNOWN_KEYS.root);
	if (config.version !== 1) {
		problems.push(`version: must be 1 ${found(config.version)}`);
	}

	const agents = isObject(config.agents) ? config.agents : {};
	if (!isObject(config.agents)) {
		problems.push(`agents: must be an object of agents by name ${found(config.agents)}`);
	}
	for (const [name, entry] of Object.entries(agents)) checkAgent(problems, name, entry);

	let impactRules = config.impactRules ?? [];
	if (!Array.isArray(impactRules)) {
		problems.push(`impactRules: must be an array ${found(impactRules)}`);
		impactRules = [];
	}
	const agentNames = Object.keys(agents);
	impactRules.forEach((rule, index) => checkImpactRule(problems, index, rule, agentNames));

	const specs = section(problems, config, "specs");
	const specsDir = specs.dir ?? "specs";
	if (!isContainedPath(specsDir)) {
		problems.push(`specs.dir: must be a relative path inside the repository ${found(specsDir)}`);
	}

	const evidence = section(problems, config, "evidence");
	const generatedInputs = evidence.generatedInputs ?? [];
	if (!isStringArray(generatedInputs)) {
		problems.push(`evidence.generatedInputs: must be an array of strings ${found(generatedInputs)}`);
	} else {
		generatedInputs.forEach((path, index) => {
			if (!isContainedPath(path)) {
				problems.push(
					`evidence.generatedInputs[${index}]: must be a relative path inside the repository ${found(path)}`,
				);
			}
		});
	}

	const run = section(problems, config, "run");
	const extraResources = run.externalResources ?? [];
	if (!isStringArray(extraResources)) {
		problems.push(`run.externalResources: must be an array of strings ${found(extraResources)}`);
	} else {
		extraResources.forEach((prefix, index) => {
			if (!RESOURCE_PREFIX_PATTERN.test(prefix)) {
				problems.push(
					`run.externalResources[${index}]: must be a lowercase prefix such as "neon" ${found(prefix)}`,
				);
			}
		});
	}

	const verificationRepeats = run.verificationRepeats === undefined ? 1 : run.verificationRepeats;
	if (!Number.isInteger(verificationRepeats) || verificationRepeats < 1 || verificationRepeats > 5) {
		problems.push(`run.verificationRepeats: must be an integer from 1 to 5 ${found(run.verificationRepeats)}`);
	}

	// Spec 0022 (R3.2): absent means no budget, so accept reports no `slow`.
	const budget = run.verificationBudgetSeconds;
	if (budget !== undefined && !(Number.isInteger(budget) && budget >= 1 && budget <= 3600)) {
		problems.push(`run.verificationBudgetSeconds: must be an integer from 1 to 3600 ${found(budget)}`);
	}

	// Spec 0025 (R2.1, R2.2): minutes without progress before `observe` stops.
	const stallMinutes = run.stallMinutes === undefined ? 30 : run.stallMinutes;
	if (!Number.isInteger(stallMinutes) || stallMinutes < 5 || stallMinutes > 1440) {
		problems.push(`run.stallMinutes: must be an integer from 5 to 1440 ${found(run.stallMinutes)}`);
	}

	// Spec 0031 (R2.7): the build of `aria run close` runs as a verification
	// does, so it takes the same commands.
	if (run.closeBuild !== undefined) {
		if (typeof run.closeBuild !== "string") {
			problems.push(`run.closeBuild: must be a command ${found(run.closeBuild)}`);
		} else {
			try {
				parseVerificationCommand(run.closeBuild);
			} catch (error) {
				problems.push(`run.closeBuild: ${error.message} ${found(run.closeBuild)}`);
			}
		}
	}

	const guardRails = section(problems, config, "guardRails");
	const shortcuts = guardRails.shortcuts === undefined ? VALID_SHORTCUTS[0] : guardRails.shortcuts;
	if (!VALID_SHORTCUTS.includes(shortcuts)) {
		problems.push(`guardRails.shortcuts: must be one of ${oneOf(VALID_SHORTCUTS)} ${found(shortcuts)}`);
	}

	const qa = section(problems, config, "qa");
	const { cleanRounds, maxRounds, tokenLimit } = { ...QA_DEFAULTS, ...qa };
	const positive = (value) => Number.isInteger(value) && value >= 1;
	if (!positive(cleanRounds)) {
		problems.push(`qa.cleanRounds: must be an integer of 1 or more ${found(cleanRounds)}`);
	}
	// Only the loader compares the two: JSON Schema cannot.
	if (!positive(maxRounds)) {
		problems.push(`qa.maxRounds: must be an integer of 1 or more ${found(maxRounds)}`);
	} else if (positive(cleanRounds) && maxRounds < cleanRounds) {
		problems.push(`qa.maxRounds: must not be below qa.cleanRounds, ${cleanRounds} ${found(maxRounds)}`);
	}
	if (tokenLimit !== undefined && !positive(tokenLimit)) {
		problems.push(`qa.tokenLimit: must be an integer of 1 or more ${found(tokenLimit)}`);
	}

	// `checks`: named layers of commands (spec 0021, R3.1). A layer holds at
	// least one command, so a layer cited by `run.closeChecks` always resolves
	// to something to run (R3.11).
	let checks;
	if (config.checks !== undefined) {
		if (!isObject(config.checks)) {
			problems.push(`checks: must be an object of layers by name ${found(config.checks)}`);
		} else {
			checks = config.checks;
			for (const [layer, commands] of Object.entries(checks)) {
				if (!LAYER_NAME_PATTERN.test(layer)) {
					problems.push(`checks: the layer name must match ^[a-z][a-z0-9-]*$ ${found(layer)}`);
					continue;
				}
				if (!Array.isArray(commands) || commands.length === 0) {
					problems.push(`checks.${layer}: must be a non-empty array of commands ${found(commands)}`);
				} else {
					commands.forEach((command, index) => {
						if (typeof command !== "string" || command.trim().length === 0) {
							problems.push(`checks.${layer}[${index}]: must be a non-empty string ${found(command)}`);
						}
					});
				}
			}
		}
	}

	// `run.closeChecks`: layers `aria run close` runs; each must be defined in
	// `checks`, so no command reads a layer that does not exist (R3.4, R3.10).
	let closeChecks = run.closeChecks === undefined ? [] : run.closeChecks;
	if (!isStringArray(closeChecks)) {
		problems.push(`run.closeChecks: must be an array of layer names ${found(closeChecks)}`);
		closeChecks = [];
	} else {
		closeChecks.forEach((layer, index) => {
			if (!LAYER_NAME_PATTERN.test(layer)) {
				problems.push(`run.closeChecks[${index}]: must be a layer name matching ^[a-z][a-z0-9-]*$ ${found(layer)}`);
			} else if (!(isObject(checks) && Object.hasOwn(checks, layer))) {
				problems.push(`run.closeChecks[${index}]: "${layer}" is not a layer defined in checks`);
			}
		});
	}

	const contracts = section(problems, config, "contracts");
	let forbidden = contracts.forbidden ?? [];
	if (!Array.isArray(forbidden)) {
		problems.push(`contracts.forbidden: must be an array ${found(forbidden)}`);
		forbidden = [];
	}
	forbidden.forEach((claim, index) => checkForbiddenClaim(problems, index, claim));

	const tests = section(problems, config, "tests");
	if (tests.journeys !== undefined) {
		const reason = journeysProblem(tests.journeys);
		if (reason) problems.push(`tests.journeys: ${reason}`);
	}
	if (tests.protected !== undefined) {
		if (!Array.isArray(tests.protected)) {
			problems.push(`tests.protected: must be an array of strings ${found(tests.protected)}`);
		} else {
			tests.protected.forEach((entry, index) => {
				const reason = protectedProblem(entry);
				if (reason) problems.push(`tests.protected[${index}]: ${reason}`);
			});
		}
	}

	// Spec 0027 (R1.3). No default here: `resolveIconSet` falls back to unicode.
	const display = section(problems, config, "display");
	if (display.icons !== undefined && !VALID_ICON_SETS.includes(display.icons)) {
		problems.push(`display.icons: must be one of ${oneOf(VALID_ICON_SETS)} ${found(display.icons)}`);
	}

	checkRelease(problems, section(problems, config, "release"));

	const locale = config.locale ?? "en";
	if (!VALID_LOCALES.includes(locale)) {
		problems.push(`locale: must be one of ${oneOf(VALID_LOCALES)} ${found(locale)}`);
	}

	if (problems.length > 0) throw new ConfigError(problems, file);

	return {
		...config,
		impactRules,
		specs: { ...specs, dir: specsDir },
		evidence: { ...evidence, generatedInputs },
		run: {
			...run,
			verificationRepeats,
			stallMinutes,
			closeChecks,
			externalResources: [
				...new Set([...FIXED_EXTERNAL_RESOURCE_PREFIXES, ...extraResources]),
			],
		},
		contracts: { ...contracts, forbidden },
		guardRails: { ...guardRails, shortcuts },
		qa: { ...qa, cleanRounds, maxRounds },
		locale,
	};
}

export function loadConfig(root) {
	const path = join(root, CONFIG_FILE);
	let raw;
	try {
		raw = readFileSync(path, "utf8");
	} catch (error) {
		const hint = error.code === "ENOENT" ? "; start from templates/aria.config.json, or run /aria-orchestrator:setup (aria init)" : "";
		throw new ConfigError([`cannot read ${path}: ${error.code ?? error.message}${hint}`]);
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new ConfigError([`not valid JSON: ${error.message}`]);
	}
	return normalizeConfig(parsed);
}

export function ownerTerritories(config) {
	return Object.fromEntries(
		Object.entries(config.agents).map(([name, entry]) => [name, entry.allowedPaths]),
	);
}

export function ownerVerification(config) {
	return Object.fromEntries(
		Object.entries(config.agents).map(([name, entry]) => [
			name,
			entry.defaultVerification,
		]),
	);
}

export function externalResourcePattern(config) {
	return new RegExp(`^(${config.run.externalResources.join("|")}):`);
}
