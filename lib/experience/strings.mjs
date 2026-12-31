// The words of the presentation surfaces (spec 0027, R6), from the
// `experience` object of `locales/<locale>.json`. Read-only.

import { readFileSync } from "node:fs";
import { VALID_LOCALES } from "../config.mjs";

const experienceOf = (locale) =>
	JSON.parse(readFileSync(new URL(`../../locales/${locale}.json`, import.meta.url), "utf8")).experience;

// `{ steps, words }`, every key the locale lacks taken from `en` (R6.3). An
// unknown locale is `en`. `experience` replaces the locale file's object.
export function loadStrings(locale, { experience } = {}) {
	const en = experienceOf("en");
	const chosen = experience ?? experienceOf(VALID_LOCALES.includes(locale) ? locale : "en");
	const merged = (group) =>
		Object.fromEntries(
			Object.entries(en[group]).map(([key, text]) => [
				key,
				typeof chosen?.[group]?.[key] === "string" ? chosen[group][key] : text,
			]),
		);
	return { steps: merged("steps"), words: merged("words") };
}
