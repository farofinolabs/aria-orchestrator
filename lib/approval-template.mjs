// The approval questions' fixed templates: a plan's (`aria run plan`) and a
// release's (`aria release plan`, spec 0002). The command hands the question to
// the Lead, and the question hook accepts a click only on that exact template,
// in any supported locale. The texts live in `locales/<locale>.json`.

import { readFileSync } from "node:fs";
import { RUN_ID_PATTERN } from "./approval-registry.mjs";
import { VALID_LOCALES } from "./config.mjs";

const LOCALES = Object.fromEntries(
	VALID_LOCALES.map((locale) => [
		locale,
		JSON.parse(readFileSync(new URL(`../locales/${locale}.json`, import.meta.url), "utf8")),
	]),
);
const sectionOf = (key) => Object.fromEntries(Object.entries(LOCALES).map(([locale, texts]) => [locale, texts[key]]));
const TEXTS = sectionOf("approval");
const RELEASE_TEXTS = sectionOf("release");

const SPEC_NAME = /[A-Za-z0-9][A-Za-z0-9._-]*/;
const PREFIX = /[0-9a-f]{12}/;
const SEMVER = /(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)/;

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

function questionOf(text, values) {
	return {
		question: fill(text.question, values),
		header: text.header,
		multiSelect: false,
		options: [
			{ label: fill(text.yes, values), description: text.yesDescription },
			{ label: fill(text.no, values), description: text.noDescription },
		],
	};
}

export function approvalQuestion({ runId, spec, prefix }, locale = "en") {
	const text = TEXTS[locale];
	if (!text) throw new Error(`unknown locale "${locale}"`);
	return questionOf(text, { runId, spec, prefix });
}

export function releaseQuestion({ version, prefix }, locale = "en") {
	const text = RELEASE_TEXTS[locale];
	if (!text) throw new Error(`unknown locale "${locale}"`);
	return questionOf(text, { version, prefix });
}

export function releaseYesLabel(version, locale) {
	return fill(RELEASE_TEXTS[locale].yes, { version });
}

export function releaseNoLabel(locale) {
	return RELEASE_TEXTS[locale].no;
}

export function yesLabel(prefix, locale) {
	return fill(TEXTS[locale].yes, { prefix });
}

export function noLabel(locale) {
	return TEXTS[locale].no;
}

function questionPattern(template) {
	const groups = {
		runId: RUN_ID_PATTERN.source.slice(1, -1),
		spec: SPEC_NAME.source,
		prefix: PREFIX.source,
		version: SEMVER.source,
	};
	const source = template
		.split(/(\{\w+\})/)
		.map((part) => {
			const key = part.match(/^\{(\w+)\}$/)?.[1];
			return key ? `(?<${key}>${groups[key]})` : RegExp.escape(part);
		})
		.join("");
	return new RegExp(`^${source}$`);
}

const patternsOf = (texts) => Object.entries(texts).map(([locale, text]) => [locale, questionPattern(text.question)]);
const PATTERNS = patternsOf(TEXTS);
const RELEASE_PATTERNS = patternsOf(RELEASE_TEXTS);

const QUESTION_KEYS = new Set(["question", "header", "options", "multiSelect"]);
const OPTION_KEYS = new Set(["label", "description"]);
const onlyKeys = (value, keys) =>
	Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => keys.has(key));

// Same fields in a fixed order, `multiSelect` absent meaning false.
function normal(question) {
	return JSON.stringify([
		question.question,
		question.header,
		question.multiSelect ?? false,
		question.options.map((option) => [option.label, option.description]),
	]);
}

// Exactly the expected question: no extra key on it or on its options.
function sameQuestion(actual, expected) {
	if (!onlyKeys(actual, QUESTION_KEYS) || !Array.isArray(actual.options)) return false;
	if (!actual.options.every((option) => onlyKeys(option, OPTION_KEYS))) return false;
	return normal(actual) === normal(expected);
}

// The values, locale and text when the input holds exactly one question in the
// exact template of one locale; otherwise `null`.
function matchTemplate(toolInput, patterns, expected) {
	const questions = toolInput?.questions;
	if (!Array.isArray(questions) || questions.length !== 1) return null;
	const [candidate] = questions;
	if (typeof candidate?.question !== "string") return null;
	for (const [locale, pattern] of patterns) {
		const match = candidate.question.match(pattern);
		if (!match) continue;
		const values = { ...match.groups };
		if (sameQuestion(candidate, expected(values, locale))) return { ...values, locale, text: candidate.question };
	}
	return null;
}

// `{ runId, spec, prefix, locale, text }` or `null`.
export const matchApprovalTemplate = (toolInput) => matchTemplate(toolInput, PATTERNS, approvalQuestion);

// `{ version, prefix, locale, text }` or `null` (spec 0002, R1.3).
export const matchReleaseTemplate = (toolInput) => matchTemplate(toolInput, RELEASE_PATTERNS, releaseQuestion);

const HEADERS = new Set([...Object.values(TEXTS), ...Object.values(RELEASE_TEXTS)].map((text) => text.header));

// The fixed start of a release's yes label: a release question with another
// header is still one that means to approve (R1.4).
const RELEASE_YES = Object.values(RELEASE_TEXTS).map((text) => text.yes.split("{")[0].toLowerCase());

// A question that means to approve something: only these produce a mark or a
// rejection. An ordinary question (which spec, a doubt) has no effect.
export function looksLikeApproval(toolInput) {
	const questions = Array.isArray(toolInput?.questions) ? toolInput.questions : [];
	return questions.some(
		(question) =>
			HEADERS.has(question?.header) ||
			(Array.isArray(question?.options) &&
				question.options.some((option) => {
					const label = String(option?.label ?? "");
					return /approv|aprov/i.test(label) || RELEASE_YES.some((start) => label.toLowerCase().startsWith(start));
				})),
	);
}
