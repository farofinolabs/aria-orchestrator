// The push and release gate. Plan 0001 P4, ported from bernardo-pet
// `scripts/agent-push-gate.mjs`; the release rules are spec 0002.
//
// Before a `git push` of a branch, the governance checks run on the pushed
// worktree: the config, every changed spec and its graph, and the reviews
// the change requires. A failure refuses the push with the check and the
// command that reproduces it. It is a convenience: CI stays the guarantee.
//
// A release is a closed list: a tag goes out only in one exact form, after the
// owner's click; of `gh release` and `gh api` only the listed forms run; and a
// push that is not wholly on the lists is refused.
//
// The checks are aria's own code, run in this process; nothing from the
// pushed repository is executed. The directory must still be the root of a
// registered worktree of the project, with a clean tracked tree, so the
// tree checked is the tree pushed.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { claimRelease, readRegistry, resolveCommonDir } from "./approval-registry.mjs";
import { CONFIG_FILE, ConfigError, loadConfig } from "./config.mjs";
import { buildExecutionGraph, resolveSpec } from "./execution-graph.mjs";
import { ScopeError, changedScope, classifyImpact } from "./impact.mjs";
import { commitGit, configAt, onDefaultBranch, releaseFilesAt, remoteRefs } from "./release.mjs";
import { hardenedGit } from "./run-evidence.mjs";
import { feedsInterpreterHeredoc, shellTokens } from "./shell-tokens.mjs";
import {
	graphFindings,
	planPath,
	planRuleFindings,
	specCategory,
	specFindings,
	specSnapshotFindings,
} from "./validate.mjs";

// A cheap check before the text rules: `git` then `push` in one segment,
// with global options in between, or a git alias defined in the command.
const PUSH_HINT = /\bgit\b[^\n;&|]*\bpush\b/;
const ALIAS_HINT = /\balias\./i;
const needsReading = (command) => PUSH_HINT.test(command) || (/\bgit\b/.test(command) && ALIAS_HINT.test(command));

// Prefixes that only pass the next command through.
const PASSTHROUGH = new Set(["command", "exec", "nohup", "time", "env"]);
// Prefixes that run another command, whose push the gate cannot read.
const WRAPPERS = new Set([
	"sh",
	"bash",
	"zsh",
	"dash",
	"eval",
	"xargs",
	"timeout",
	"nice",
	"sudo",
	"watch",
	"script",
	"su",
	"flock",
	"stdbuf",
]);
const WRAPPED_HINT =
	"a push wrapped in another command (sh -c, eval, xargs, timeout…) or a git alias does not go through the gate; run `git push` directly";
const RESOLVE_HINT = "push directory not resolvable from the command text; use `git -C <absolute path> push`";

// --- The accepted forms ------------------------------------------------------

// Spec 0002, R2.3: the only options a push may carry, spelled in full.
const PUSH_OPTIONS = new Set([
	"-u",
	"--set-upstream",
	"-f",
	"--force",
	"--force-with-lease",
	"--force-if-includes",
	"--no-follow-tags",
	"-q",
	"--quiet",
	"-v",
	"--verbose",
	"--progress",
	"--porcelain",
	"--no-verify",
	"-n",
	"--dry-run",
	"--atomic",
	"-d",
	"--delete",
]);
// R2.7: the git commands that may run before a branch push in the same call.
const BEFORE_PUSH = new Set(["add", "commit", "fetch", "status", "log", "diff", "show", "rev-parse", "switch", "checkout"]);
const BRANCH_FORM = "accepted: `git push [-u|--force-with-lease|--dry-run|…] origin HEAD`, or `git push origin --delete <branch>`";
const TAG_FORM_HINT =
	"accepted: `git push origin <full commit>:refs/tags/<prefix><version>`, alone in its call, after the owner approved it (`aria release plan <version>`)";
// R2.1: the whole call, with nothing else in it.
const TAG_FORM =
	/^\s*git[ \t]+push[ \t]+origin[ \t]+(['"]?)([0-9a-f]{40}|[0-9a-f]{64}):refs\/tags\/([^\s'"$`\\;&|<>()*?[\]{}:]+)\1(?:[ \t]+2>&1)?\s*$/;
const unlistedOption = (option) => `\`git push ${option}\` is not an accepted option`;
const SEPARATE =
	"before a push, one call holds only `cd <path>` and `git add|commit|fetch|status|log|diff|show|rev-parse|switch|checkout`; push in a separate call";

const ALIAS_KEY = /^alias\./i;
const ALIAS_ENV = /^GIT_CONFIG_(KEY_\d+=alias\.|PARAMETERS=)/i;

const isGitToken = (token) => token === "git" || token.endsWith("/git");
const isAssignment = (token) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
const unresolvable = (token) => token.includes("$") || token.includes("`") || token.startsWith("~");
const baseName = (word) => word.split("/").at(-1);

// R2.9: a backslash-newline joins two lines, as the shell does.
export function joinContinuations(command) {
	return command.replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1");
}

// --- The text rules ----------------------------------------------------------

// A `git … push` the gate would not read as a push at the head of a segment,
// or a git alias in any spelling, by option or by environment.
function hiddenPush(tokens) {
	if (tokens.some((token) => ALIAS_ENV.test(token))) return true;
	let start = 0;
	while (start < tokens.length && (isAssignment(tokens[start]) || PASSTHROUGH.has(tokens[start]))) start += 1;
	const head = tokens[start];
	if (head && isGitToken(head)) {
		for (let at = start + 1; at < tokens.length; at += 1) {
			const token = tokens[at];
			const next = tokens[at + 1] ?? "";
			if (token === "-c" && ALIAS_KEY.test(next)) return true;
			if (/^--config-env=alias\./i.test(token)) return true;
			if (token === "--config-env" && ALIAS_KEY.test(next)) return true;
		}
		return false;
	}
	if (head && WRAPPERS.has(head.split("/").at(-1)) && tokens.some((token) => PUSH_HINT.test(token))) return true;
	const gitAt = tokens.findIndex((token, index) => index > start && isGitToken(token));
	return gitAt !== -1 && tokens.slice(gitAt + 1).includes("push");
}

// Reads one `git … push …` segment; `null` when it is not a push.
function parseGit(tokens) {
	let index = 0;
	const env = [];
	while (index < tokens.length) {
		const token = tokens[index];
		if (isAssignment(token)) env.push(token);
		else if (!PASSTHROUGH.has(token)) break;
		index += 1;
	}
	const head = tokens[index];
	if (!head || !isGitToken(head)) return null;
	const globals = { dirs: [], gitDirFlag: false };
	index += 1;
	while (index < tokens.length && tokens[index].startsWith("-")) {
		const option = tokens[index];
		if (option === "-C") {
			globals.dirs.push(tokens[index + 1] ?? "");
			index += 2;
		} else if (option === "-c") {
			index += 2;
		} else if (/^--(git-dir|work-tree|namespace)(=|$)/.test(option)) {
			globals.gitDirFlag = true;
			index += option.includes("=") ? 1 : 2;
		} else {
			index += 1;
		}
	}
	if (tokens[index] !== "push") return null;
	const args = tokens.slice(index + 1);
	const options = new Set();
	const positionals = [];
	for (let at = 0; at < args.length; at += 1) {
		const arg = args[at];
		if (arg === "-o" || arg === "--push-option" || arg === "--repo") at += 1;
		else if (arg.startsWith("-")) options.add(arg.split("=")[0]);
		else positionals.push(arg);
	}
	return {
		globals,
		gitEnv: env.some((token) => /^GIT_(DIR|WORK_TREE)=/.test(token)),
		options,
		remote: positionals[0],
		refspecs: positionals.slice(1),
	};
}

function pushIntent(push) {
	if (push.options.has("--delete") || push.options.has("-d")) return "delete";
	if (push.refspecs.length > 0 && push.refspecs.every((spec) => spec.startsWith(":"))) return "delete";
	if (push.options.has("--tags") && push.refspecs.length === 0) return "tags";
	return "branch";
}

// The pushes the command's text shows, segment by segment, quotes or not:
// `{ pushes: [{ dir, push }] }` or `{ error }`.
function readSegments(command, cwd) {
	if (!needsReading(command)) return { pushes: [] };
	// A lone `&` separates commands too; redirections (`2>&1`, `&>`) do not.
	const segments = command.replace(/\d*>&\d+|&>>?/g, " ").split(/\|\||&&|;|\||\n|&/);
	let current = cwd;
	let cdProblem = null;
	const pushes = [];
	for (const raw of segments) {
		const segment = raw.trim();
		if (!segment) continue;
		const grouped = /^[({]/.test(segment) || /[)}]$/.test(segment);
		// A push inside a command substitution is never read by the gate.
		const opener = segment.search(/\$\(|`|<\(|>\(/);
		if (opener !== -1 && /\bgit\b.*\bpush\b/.test(segment.slice(opener))) return { error: WRAPPED_HINT };
		// `\git` is git itself, without a shell alias.
		const tokens = shellTokens(segment.replace(/^[({]\s*|\s*[)}]$/g, "")).map((token) =>
			token.replace(/^\\+(?=(\S*\/)?git$)/, ""),
		);
		const [head, ...rest] = tokens;
		if (head === "cd") {
			const target = rest.filter((token) => !token.startsWith("-") || token === "-")[0];
			if (grouped || !target || target === "-" || unresolvable(target)) cdProblem = RESOLVE_HINT;
			else current = resolve(current, target);
			continue;
		}
		if (head === "pushd" || head === "popd") {
			cdProblem = RESOLVE_HINT;
			continue;
		}
		if (hiddenPush(tokens)) return { error: WRAPPED_HINT };
		const push = parseGit(tokens);
		if (!push) continue;
		const unlisted = [...push.options].find((option) => !PUSH_OPTIONS.has(option));
		if (pushIntent(push) !== "branch") {
			if (unlisted) return { error: unlistedOption(unlisted) };
			continue;
		}
		// A tag leaves only in the exact form, which the caller has handled.
		const tags = push.refspecs.filter((spec) => spec.includes("refs/tags/"));
		if (tags.length > 1) return { error: "one push names more than one tag" };
		if (tags.length === 1) {
			if (TAG_FORM.test(command)) continue;
			return { error: "a tag is not pushed like this" };
		}
		if (cdProblem || grouped || push.gitEnv || push.globals.gitDirFlag) return { error: RESOLVE_HINT };
		if (push.globals.dirs.length > 1) return { error: `${RESOLVE_HINT} (more than one -C in one git)` };
		const [dashC] = push.globals.dirs;
		if (dashC !== undefined && (dashC === "" || unresolvable(dashC))) return { error: RESOLVE_HINT };
		if (push.options.has("--all") || push.options.has("--mirror")) {
			return { error: "a push with `--all` or `--mirror` does not go through the gate; push the current branch" };
		}
		if ([push.remote, ...push.refspecs].some((token) => token && unresolvable(token))) return { error: RESOLVE_HINT };
		if (unlisted) return { error: unlistedOption(unlisted) };
		pushes.push({ dir: dashC === undefined ? current : resolve(current, dashC), push });
	}
	return { pushes };
}

// --- The shell reader --------------------------------------------------------

// Cuts a command into the simple commands a shell would run, quotes and
// escapes resolved, substitutions included (before the command that holds
// them). Not a shell: variables, shell aliases and script files stay beyond it
// (spec 0002, design.md §4). A heredoc body is data for `cat`, `tee`, `git`
// and `gh`, and code for anything else.
//
// A word is `{ value, raw, dyn, split, glob }`: `dyn` holds an expansion,
// `split` an unquoted one, which may become several words.
//
// Spec 0030, R3.3: given the `depth` of the text, substitutions and subshells
// nested past the limit throw `Overflow`. A command's `level` says how deep in
// them it is.
function lexShell(command, depth) {
	const commands = [];
	let error = false;
	let level = 0;
	const nest = (read) => {
		level += 1;
		if (depth !== undefined && depth + level > MAX_DEPTH) throw new Overflow();
		const result = read();
		level -= 1;
		return result;
	};
	// Whether a newline or a `&` starts another command (spec 0002, R4.3). A
	// newline after a `|` continues the pipe.
	let broken = false;
	let chains = false;
	let piped = false;

	function reader(text, inner) {
		let word = null;
		const begin = (at) => {
			word ??= { value: "", start: at, dyn: false, split: false, glob: false };
		};

		// `$…` or a backquote at `at`; the index after it.
		function expansion(at) {
			const holder = word;
			holder.dyn = true;
			if (text[at] === "`") {
				let end = at + 1;
				while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
				if (end >= text.length) error = true;
				nest(() => reader(text.slice(at + 1, end).replace(/\\([`$\\])/g, "$1"), "substitution").scan(0, null, false));
				holder.value += text.slice(at, end + 1);
				return end + 1;
			}
			if (text[at + 1] === "(") {
				const end = nest(() => reader(text, "substitution").scan(at + 2, ")", false));
				holder.value += text.slice(at, end);
				return end;
			}
			holder.value += "$";
			return at + 1;
		}

		// The text of double quotes, or of an unquoted heredoc body.
		function quoted(at, heredoc) {
			let index = at;
			while (index < text.length) {
				const char = text[index];
				const next = text[index + 1] ?? "";
				if (char === '"' && !heredoc) return index + 1;
				if (char === "\\") {
					if (next === "\n") index += 2;
					else if ('"\\$`'.includes(next)) {
						word.value += next;
						index += 2;
					} else {
						word.value += char;
						index += 1;
					}
				} else if (char === "`" || (char === "$" && /[A-Za-z0-9_{(@*#?$!-]/.test(next))) {
					index = expansion(index);
				} else {
					word.value += char;
					index += 1;
				}
			}
			if (!heredoc) error = true;
			return index;
		}

		// Reads from `at` up to `closer` (`)` or the end); the index after it.
		function scan(at, closer, grouped) {
			let words = [];
			let redirects = [];
			let pending = null;
			let heredocs = [];
			let index = at;
			const endWord = () => {
				if (word === null) return;
				word.raw = text.slice(word.start, index);
				if (pending) redirects.push({ op: pending, target: word });
				else words.push(word);
				pending = null;
				word = null;
			};
			const endCommand = () => {
				endWord();
				pending = null;
				if (words.length > 0 || redirects.length > 0) {
					commands.push({ words, redirects, inner, grouped, level });
					chains ||= broken;
					piped = false;
				}
				words = [];
				redirects = [];
			};
			// A body without its terminator is left to be read as commands.
			const bodies = () => {
				for (const heredoc of heredocs) {
					let line = index;
					let end = -1;
					while (line < text.length) {
						const newline = text.indexOf("\n", line);
						const stop = newline < 0 ? text.length : newline;
						const content = text.slice(line, stop);
						if ((heredoc.dash ? content.replace(/^\t+/, "") : content) === heredoc.delimiter) {
							end = stop + 1;
							break;
						}
						line = stop + 1;
					}
					if (end < 0) break;
					const body = text.slice(index, line);
					if (heredoc.code) reader(body, "heredoc").scan(0, null, false);
					else if (!heredoc.quoted) reader(body, "substitution").substitutions();
					index = end;
				}
				heredocs = [];
			};

			while (index < text.length) {
				const char = text[index];
				const next = text[index + 1] ?? "";
				if (char === "\\") {
					if (next !== "\n") {
						begin(index);
						word.value += next;
					}
					index += 2;
				} else if (char === "'") {
					begin(index);
					let end = text.indexOf("'", index + 1);
					if (end < 0) {
						error = true;
						end = text.length;
					}
					word.value += text.slice(index + 1, end);
					index = end + 1;
				} else if (char === '"') {
					begin(index);
					index = quoted(index + 1, false);
				} else if (char === "$" && next === "'") {
					begin(index);
					let end = index + 2;
					while (end < text.length && text[end] !== "'") end += text[end] === "\\" ? 2 : 1;
					if (end >= text.length) error = true;
					word.value += text.slice(index + 2, end);
					word.dyn = true;
					index = end + 1;
				} else if (char === "$" && next === '"') {
					begin(index);
					word.dyn = true;
					index += 1;
				} else if (char === "$" || char === "`") {
					begin(index);
					word.split = true;
					index = expansion(index);
				} else if ((char === "<" || char === ">") && next === "(") {
					begin(index);
					word.dyn = true;
					word.split = true;
					const end = nest(() => reader(text, "substitution").scan(index + 2, ")", false));
					word.value += text.slice(index, end);
					index = end;
				} else if (char === "#" && word === null) {
					const newline = text.indexOf("\n", index);
					index = newline < 0 ? text.length : newline;
				} else if (char === " " || char === "\t" || char === "\r") {
					endWord();
					index += 1;
				} else if (char === "\n") {
					const continues = piped && word === null && words.length === 0;
					endCommand();
					broken ||= !continues && commands.length > 0;
					index += 1;
					bodies();
				} else if (char === "&" && next === ">") {
					endWord();
					pending = text[index + 2] === ">" ? "&>>" : "&>";
					index += pending.length;
				} else if (char === ";" || char === "|" || char === "&") {
					endCommand();
					if (char === "|") piped = true;
					if (char === "&") broken ||= commands.length > 0;
					index += 1;
				} else if (char === "<" || char === ">") {
					// `2>`: the digits are the descriptor, not a word.
					if (word !== null && /^\d+$/.test(text.slice(word.start, index))) word = null;
					endWord();
					const [op] = /^(<<<|<<-|<<|<&|<>|<|>>|>&|>\||>)/.exec(text.slice(index, index + 3));
					index += op.length;
					if (op !== "<<" && op !== "<<-") {
						pending = op;
						continue;
					}
					const found = /^[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|(\\?)([^\s;&|<>()'"]+))/.exec(text.slice(index));
					if (!found) continue;
					index += found[0].length;
					const lineStart = text.lastIndexOf("\n", index) + 1;
					const newline = text.indexOf("\n", index);
					const line = text.slice(lineStart, newline < 0 ? text.length : newline);
					heredocs.push({
						delimiter: found[1] ?? found[2] ?? found[4],
						quoted: found[4] === undefined || found[3] !== "",
						dash: op === "<<-",
						code:
							feedsInterpreterHeredoc(line) ||
							/\|\s*$/.test(line) ||
							!["cat", "tee", "git", "gh"].includes(baseName(words[0]?.value ?? "")),
					});
					redirects.push({ op, target: null });
				} else if (char === "(") {
					// `(( … ))` is arithmetic: its `<<` opens no heredoc.
					const arithmetic = next === "(" && word === null && words.length === 0 && /^\(\([^'"`$()]*\)\)/.exec(text.slice(index));
					if (arithmetic) {
						index += arithmetic[0].length;
						continue;
					}
					endCommand();
					// A heredoc body read as code may be no shell: its parentheses
					// are not counted.
					const subshell = () => scan(index + 1, ")", true);
					index = inner === "heredoc" ? subshell() : nest(subshell);
				} else if (char === ")") {
					endCommand();
					index += 1;
					if (closer === ")") return index;
				} else {
					begin(index);
					if (char === "{" && /^\{[^\s{}]*(,|\.\.)[^\s{}]*\}/.test(text.slice(index))) {
						word.dyn = true;
						word.split = true;
					}
					if (char === "*" || char === "?" || char === "[") word.glob = true;
					word.value += char;
					index += 1;
				}
			}
			endCommand();
			if (closer) error = true;
			return index;
		}

		// Only the substitutions of a heredoc body run.
		function substitutions() {
			begin(0);
			quoted(0, true);
			word = null;
		}

		return { scan, substitutions };
	}

	reader(command, null).scan(0, null, false);
	return { commands, error, chains };
}

// Spec 0030, R4.2, for the tool guard: the simple commands of a call.
export const simpleCommands = (command) => lexShell(command).commands;

// Spec 0002, R4.3, for the tool guard: a newline or a `&` outside quotes
// starts another command.
export const startsAnotherCommand = (command) => lexShell(command).chains;

// ...and the text is one command: what a substitution runs counts as another.
export function isOneCommand(command) {
	const { commands, error } = lexShell(command);
	return !error && commands.length === 1;
}

// Words a shell reads before the program it runs.
const KEYWORDS = new Set(["!", "if", "then", "else", "elif", "do", "while", "until", "{", "}", "builtin", "coproc", "noglob"]);
// Programs that run another command named among their arguments.
const RUNNERS = new Set([
	...WRAPPERS,
	"ksh",
	"fish",
	"doas",
	"ionice",
	"setsid",
	"caffeinate",
	"parallel",
	"find",
	"trap",
	"chronic",
	"unbuffer",
]);
// ...and those that add arguments of their own to it.
const APPENDERS = new Set(["xargs", "parallel", "find"]);
const TOOLS = new Set(["git", "gh", "git-push", "git-send-pack"]);
// Spec 0030, R3.1: a shell named among the arguments of an unknown program.
const SHELL_PROGRAMS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

// Spec 0030, R3.3: how deep nested commands are read, and how many in a call.
// The first overflow ends the whole reading.
const MAX_DEPTH = 8;
const MAX_COMMANDS = 10_000;
const TOO_DEEP = "the command is too deeply nested or too long to be read; run it as separate, simpler commands";
class Overflow extends Error {}
const EXEC_ACTION = /^-(exec|execdir|ok|okdir)$/;

function program(words) {
	let at = 0;
	let prefixed = false;
	const assigned = [];
	for (; at < words.length; at += 1) {
		const word = words[at];
		if (/^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/.test(word.raw)) assigned.push(word.value);
		else if (PASSTHROUGH.has(baseName(word.value))) {
			while (words[at + 1]?.value.startsWith("-")) {
				at += 1;
				if (/^-[uCP]$/.test(words[at].value)) at += 1;
			}
		} else if (!KEYWORDS.has(word.value)) break;
		prefixed = true;
	}
	const head = words[at];
	return { head, name: baseName(head?.value ?? ""), args: words.slice(at + 1), assigned, prefixed };
}

// R2.13: the commands `git submodule foreach`, `git bisect run` and
// `git rebase --exec` run, each as its words.
function gitRuns(args) {
	const { sub, rest } = readGit(args);
	if (sub?.value === "submodule" || sub?.value === "bisect") {
		let at = rest.findIndex((word) => !word.value.startsWith("-"));
		if (rest[at]?.value !== (sub.value === "submodule" ? "foreach" : "run")) return [];
		at += 1;
		while (sub.value === "submodule" && rest[at]?.value.startsWith("-")) at += 1;
		return [rest.slice(at)];
	}
	if (sub?.value !== "rebase") return [];
	const runs = [];
	rest.forEach((word, at) => {
		// `--exec` in any unique abbreviation, and `-x` after other flags.
		const option = /^(--ex(ec?)?(=|$)|-[ikmnpqvfr]*x)/.exec(word.value);
		if (!option) return;
		const attached = word.value.slice(option[0].length);
		if (attached) runs.push([{ ...word, value: attached }]);
		else if (rest[at + 1]) runs.push([rest[at + 1]]);
	});
	return runs;
}

// Where `xargs` or `parallel` starts its program; `unsure` when an option the
// gate does not know may take the next word.
function appendedCommand(name, args) {
	let at = 0;
	let unsure = false;
	let replace;
	while (args[at]?.value.startsWith("-")) {
		const option = args[at].value;
		at += 1;
		if (option === "--") break;
		if (name === "parallel") {
			unsure = true;
		} else if (option.startsWith("--")) {
			if (/^--(arg-file|delimiter|max-args|max-procs|max-chars|process-slot-var)$/.test(option)) at += 1;
			else if (/^--replace=./.test(option)) replace = option.slice("--replace=".length);
			else if (
				!/^--(arg-file|delimiter|max-args|max-procs|max-chars|process-slot-var|max-lines|eof)=|^--(null|no-run-if-empty|verbose|interactive|open-tty|exit|show-limits|max-lines|replace|eof)$/.test(
					option,
				)
			) {
				unsure = true;
			}
		} else {
			const cluster = /^-[0rtpxo]*(?:([InPLsEdaJRS])(.*)|i(.*)|[el].*)?$/.exec(option);
			if (!cluster) {
				unsure = true;
				continue;
			}
			const [, letter, attached, replaced] = cluster;
			if (letter === "I" || letter === "J") replace = attached || args[at]?.value;
			else if (replaced) replace = replaced;
			if (letter && !attached) at += 1;
		}
	}
	if (args[at] && unreadable(args[at])) unsure = true;
	return { at, unsure, replace };
}

// The commands a runner that appends arguments starts: after `-exec` and its
// like for `find`, the program of `xargs` or `parallel`. When that place is
// not certain, the first `git` or `gh` among the arguments.
function appendedRuns(name, args) {
	const first = args.findIndex((word) => TOOLS.has(baseName(word.value)));
	if (name === "find") {
		// Before the runs are cut out: their cost grows with the square.
		if (args.filter((word) => EXEC_ACTION.test(word.value)).length > MAX_COMMANDS) throw new Overflow();
		const runs = args.flatMap((word, at) => {
			if (!EXEC_ACTION.test(word.value)) return [];
			const end = args.findIndex(
				(other, index) => index > at && (other.value === ";" || (other.value === "+" && args[index - 1].value === "{}")),
			);
			return [{ words: args.slice(at + 1, end < 0 ? args.length : end) }];
		});
		// An unquoted expansion may be the `-exec` itself.
		if (first >= 0 && args.some((word) => word.split)) runs.push({ words: args.slice(first), unsure: true });
		return runs;
	}
	const { at, unsure, replace } = appendedCommand(name, args);
	const start = unsure ? first : at;
	if (start < 0) return [];
	let words = args.slice(start);
	// What follows `:::` is input to `parallel`, not arguments of `git` or `gh`.
	const inputs = name === "parallel" ? words.findIndex((word) => word.value.startsWith(":::")) : -1;
	if (inputs >= 0 && TOOLS.has(program(words).name)) words = words.slice(0, inputs);
	return [{ words, unsure, replace }];
}

// R2.13: `git` or `gh` whose subcommand is left to what the runner appends.
function withoutSubcommand(tool, args, replace) {
	if (tool !== "git" && tool !== "gh") return false;
	const word = tool === "git" ? readGit(args).sub : subcommand(args).word;
	return !word || /\{[^{}\s]*\}/.test(word.value) || Boolean(replace && word.value.includes(replace));
}

// Every `git` and `gh` the command runs, however it is wrapped.
function invocationsOf(command) {
	const found = [];
	let unparsed = false;
	let read = 0;

	const code = (text, context) => {
		const depth = context.depth + 1;
		if (depth > MAX_DEPTH) throw new Overflow();
		const nested = lexShell(text, depth);
		unparsed ||= nested.error;
		for (const entry of nested.commands) visit(entry.words, entry.redirects, { ...context, depth: depth + entry.level });
	};

	// R3.3 (spec 0030): every step into a nested command adds to the depth, and
	// every command read counts.
	function visit(words, redirects, context) {
		read += 1;
		if (read > MAX_COMMANDS || context.depth > MAX_DEPTH) throw new Overflow();
		const { head, name, args, prefixed } = program(words);
		if (!head) return;
		const next = { ...context, prefixed: context.prefixed || prefixed };
		const deeper = { ...next, wrapped: true, depth: next.depth + 1 };
		if (TOOLS.has(name)) {
			const bare =
				next.appends &&
				(!next.unsure || /\b(push|release)\b/.test(command)) &&
				withoutSubcommand(name, args, next.replace);
			found.push({ tool: name, head, args, redirects, ...next, bare });
			for (const run of name === "git" ? gitRuns(args) : []) {
				if (run.length === 1) code(run[0].value, { ...next, wrapped: true });
				else visit(run, [], deeper);
			}
			return;
		}
		if (/\s/.test(head.value)) code(head.value, { ...next, wrapped: true });
		const at = args.findIndex((word) => TOOLS.has(baseName(word.value)));
		if (RUNNERS.has(name)) {
			const wrapped = { ...next, wrapped: true, appends: next.appends || APPENDERS.has(name) };
			const run = { ...wrapped, depth: wrapped.depth + 1 };
			if (APPENDERS.has(name)) {
				for (const { words, unsure, replace } of appendedRuns(name, args)) {
					visit(words, [], { ...run, unsure: run.unsure || unsure, replace: replace ?? run.replace });
				}
			} else if (at >= 0) visit(args.slice(at), [], run);
			if (name === "eval") code(args.map((word) => word.value).join(" "), wrapped);
			else for (const word of args) if (/\s/.test(word.value)) code(word.value, wrapped);
			for (const { op, target } of redirects) if (op === "<<<" && target) code(target.value, wrapped);
			return;
		}
		// R3.1 (spec 0030): a shell under an unknown program is read as a wrapped
		// command, whatever word comes before it.
		const shell = args.findIndex((word) => SHELL_PROGRAMS.has(baseName(word.value)));
		if (shell >= 0) visit(args.slice(shell), redirects, deeper);
		if (at < 0) return;
		const later = args.slice(at + 1).map((word) => word.value);
		const tool = baseName(args[at].value);
		const acts = tool === "gh" ? later.includes("release") || later.includes("api") : later.includes("push");
		// A program `xargs` or `find` starts may itself run a push.
		const sends = next.appends && (tool === "git-push" || tool === "git-send-pack" || later.includes("send-pack"));
		if (acts || sends) visit(args.slice(at), [], deeper);
	}

	try {
		const { commands, error } = lexShell(command, 0);
		unparsed ||= error;
		commands.forEach((entry, at) => {
			const context = { at, wrapped: entry.inner !== null, prefixed: false, appends: false, depth: entry.level };
			visit(entry.words, entry.redirects, context);
		});
		return { commands, invocations: found, error: unparsed };
	} catch (error) {
		if (!(error instanceof Overflow)) throw error;
		return { commands: [], invocations: [], error: true, tooDeep: true };
	}
}

const WITHOUT_SUBCOMMAND =
	"`git` or `gh` run by xargs, parallel or find with no subcommand written takes it from the input; write the subcommand";

// The arguments of every push the command runs (R2.14).
function pushArguments(command) {
	return invocationsOf(command).invocations.flatMap(({ tool, args }) => {
		if (tool === "git-push") return [args];
		if (tool !== "git") return [];
		const { sub, rest, unknown } = readGit(args);
		if (sub?.value === "push") return [rest];
		return unknown && args.some((word) => word.value === "push") ? [args] : [];
	});
}

// R2.14: the one accepted form a refused push is told, chosen from the push's
// own arguments; null when the command pushes nothing.
function acceptedForm(command, cwd) {
	const pushes = pushArguments(command);
	if (pushes.length === 0) return null;
	let tagName = /^v\d+\.\d+\.\d+$/;
	try {
		tagName = releaseTagName(cwd);
	} catch {
		// An unreadable config leaves the default prefix.
	}
	const namesTag = ({ value }) =>
		/^--(tags|tag|follow-tags)(=|$)/.test(value) || value.includes("refs/tags/") || tagName.test(value.replace(/^\+/, "").split(":")[0]);
	return pushes.some((args) => args.some(namesTag)) ? TAG_FORM_HINT : BRANCH_FORM;
}

// --- git ---------------------------------------------------------------------

const GIT_VALUE_GLOBALS = new Set([
	"-C",
	"-c",
	"--git-dir",
	"--work-tree",
	"--namespace",
	"--config-env",
	"--attr-source",
	"--super-prefix",
	"--shallow-file",
]);
const GIT_FLAG_GLOBALS = new Set([
	"-p",
	"-P",
	"--paginate",
	"--no-pager",
	"--no-replace-objects",
	"--bare",
	"--literal-pathspecs",
	"--glob-pathspecs",
	"--noglob-pathspecs",
	"--icase-pathspecs",
	"--no-optional-locks",
	"--no-lazy-fetch",
	"--no-advice",
	"--version",
	"-v",
	"--help",
	"-h",
	"--html-path",
	"--man-path",
	"--info-path",
	"--exec-path",
]);
// Built into git, so no alias can take these names.
const BUILTINS = new Set(
	"add am apply bisect blame branch cat-file check-ignore check-ref-format checkout cherry-pick clean clone commit config describe diff fetch for-each-ref grep help init log ls-files ls-remote merge merge-base mv pull rebase reflog remote reset restore rev-list rev-parse revert rm shortlog show show-ref stash status switch symbolic-ref tag update-ref version worktree".split(
		" ",
	),
);

function readGit(args) {
	const globals = [];
	let unknown = false;
	let index = 0;
	while (index < args.length && args[index].value.startsWith("-")) {
		const option = args[index].value;
		if (GIT_VALUE_GLOBALS.has(option)) {
			globals.push({ name: option, value: args[index + 1] });
			index += 2;
			continue;
		}
		const name = option.split("=")[0];
		const attached = option.includes("=") && (GIT_VALUE_GLOBALS.has(name) || name === "--exec-path");
		if (!GIT_FLAG_GLOBALS.has(option) && !attached) unknown = true;
		globals.push({ name });
		index += 1;
	}
	return { globals, unknown, sub: args[index], rest: args.slice(index + 1) };
}

const disguised = (word) => /['"\\$`]/.test(word.raw);
const unreadable = (word) => word.dyn || word.split || word.glob;
const literalDir = (word) => Boolean(word) && !unreadable(word) && word.value !== "" && !word.value.startsWith("~");
const harmlessRedirect = ({ op, target }) =>
	["<", "<<", "<<-", "<<<"].includes(op) ||
	((op === ">&" || op === "<&") && /^(\d+|-)$/.test(target?.value ?? "")) ||
	target?.value === "/dev/null";
const colorOrPager = (word) => Boolean(word) && /^(color\.[^=]*|core\.pager)(=|$)/i.test(word.value);

// R2.3 and R2.5, without reading anything: `{ push }` or `{ error }`.
function readPush(invocation, git, where) {
	const fail = (message) => ({ error: message });
	if (invocation.wrapped) return { error: WRAPPED_HINT };
	if (where.problem) return { error: RESOLVE_HINT };
	if (invocation.prefixed) return fail("a push takes no environment assignment or command before `git`");
	let dashC;
	for (const { name, value } of git.globals) {
		if (name === "-C" && dashC === undefined) {
			if (!literalDir(value)) return { error: RESOLVE_HINT };
			dashC = value.value;
		} else if (name !== "-c" || !colorOrPager(value)) {
			return fail(`\`git ${name}\` is not accepted before \`push\``);
		}
	}
	if (!invocation.redirects.every(harmlessRedirect)) return fail("the output of a push is not redirected to a file");
	if (git.rest.some(unreadable)) return { error: RESOLVE_HINT };
	const options = new Set();
	const positionals = [];
	for (const { value } of git.rest) {
		if (!value.startsWith("-")) positionals.push(value);
		else if (PUSH_OPTIONS.has(value)) options.add(value);
		else return fail(unlistedOption(value));
	}
	// Without a remote, git would read a tag refspec as the repository.
	if (positionals[0]?.includes("refs/tags/")) return fail("a tag is not pushed like this");
	const refspecs = positionals.slice(1);
	const deleting = options.has("-d") || options.has("--delete");
	for (const spec of deleting ? [] : refspecs) {
		if (spec.startsWith(":")) {
			if (spec === ":") return fail("refspec `:` pushes every matching branch");
			continue;
		}
		const [, destination, extra] = spec.split(":");
		if (spec === "tag" || spec.includes("refs/tags/")) return fail("a tag is not pushed like this");
		if (spec.startsWith("+") || extra !== undefined || (destination !== undefined && !destination.startsWith("refs/heads/"))) {
			return fail(`refspec "${spec}" may only send the current branch to \`refs/heads/\``);
		}
	}
	const removes = deleting || (refspecs.length > 0 && refspecs.every((spec) => spec.startsWith(":")));
	const dir = dashC === undefined ? where.dir : resolve(where.dir, dashC);
	return { push: { kind: removes ? "delete" : "branch", dir, at: invocation.at, push: { options, refspecs } } };
}

// --- gh ----------------------------------------------------------------------

const RELEASE_READS = new Set(["view", "list", "download", "verify", "verify-asset"]);
const GRAPHQL_MUTATIONS = new Set([
	"addComment",
	"addPullRequestReviewThreadReply",
	"resolveReviewThread",
	"unresolveReviewThread",
	"minimizeComment",
	"markPullRequestReadyForReview",
	"convertPullRequestToDraft",
]);

// The first word that is a subcommand; `odd` says a flag the gate does not
// know came before it, so it may be that flag's value.
function subcommand(args) {
	let odd = false;
	let index = 0;
	while (index < args.length && args[index].value.startsWith("-")) {
		const option = args[index].value;
		if (option === "-R" || option === "--repo") index += 2;
		else {
			if (!/^(-R.|--repo=)/.test(option) && !["--help", "--version", "-h"].includes(option)) odd = true;
			index += 1;
		}
	}
	return { word: args[index], rest: args.slice(index + 1), odd };
}

// R3.2 and R3.6: `{ tag }` or `{ error }`.
function readReleaseWrite(sub, args) {
	const form =
		sub === "create"
			? "accepted: `gh release create <tag> --verify-tag [--title <t>] [--notes <n> | --notes-file <f>] [--latest] [--prerelease]`"
			: "accepted: `gh release edit <tag> [--title <t>] [--notes <n> | --notes-file <f>] [--latest] [--prerelease]`";
	const fail = (message) => ({ error: `${message}. ${form}` });
	if (args.some(unreadable)) return fail("write every word of `gh release` out, or quote it with single quotes");
	const positionals = [];
	let verified = false;
	let skipped = 0;
	for (let index = 0; index < args.length; index += 1) {
		const value = args[index].value;
		if (["--title", "-t", "--notes", "-n", "--notes-file", "-F"].includes(value)) {
			if (index + 1 >= args.length) return fail(`\`${value}\` has no value`);
			index += 1;
		} else if (/^--(title|notes|notes-file)=/.test(value) || /^--(latest|prerelease)(=(true|false))?$/.test(value)) {
			continue;
		} else if (sub === "create" && (value === "--verify-tag" || value === "--verify-tag=true")) {
			verified = true;
		} else if (/^(-R|--repo(=|$))/.test(value)) {
			return fail("`gh release` is not pointed at another repository (`--repo`)");
		} else if (value.startsWith("-")) {
			return fail(`\`gh release ${sub} ${value}\` is not an accepted option`);
		} else if (skipped < 2 && value === ["release", sub][skipped]) {
			skipped += 1;
		} else positionals.push(value);
	}
	if (positionals.length !== 1) return fail("name exactly one argument, the tag; `gh` uploads every other one as a file");
	if (sub === "create" && !verified) return fail("`--verify-tag` is required, or `gh` creates the tag itself");
	return { tag: positionals[0] };
}

const API_LONG = new Map([
	["--method", "method"],
	["--raw-field", "field"],
	["--field", "field"],
	["--input", "input"],
	["--header", "header"],
	["--hostname", "hostname"],
	["--jq", null],
	["--template", null],
	["--preview", null],
	["--cache", null],
]);
const API_SHORT = { X: "--method", f: "--raw-field", F: "--field", H: "--header", q: "--jq", t: "--template", p: "--preview" };
const API_FLAGS = new Set(["--include", "--paginate", "--silent", "--slurp", "--verbose", "--help"]);

const startsExpanded = (word) => word.dyn && /^"?[$`{<>]/.test(word.raw);

// The arguments of `gh api`. `opaque` says a word may become other arguments
// than the ones written.
function parseApi(args) {
	const api = { unknown: null, opaque: false, methods: [], fields: [], input: false, headers: [], hostname: false, positionals: [] };
	const take = (kind, value, word) => {
		if (word?.split) api.opaque = true;
		if (kind === "method") api.methods.push(value);
		else if (kind === "field") api.fields.push({ text: value, word });
		else if (kind === "header") api.headers.push(value);
		else if (kind === "input") api.input = true;
		else if (kind === "hostname") api.hostname = true;
	};
	let options = true;
	for (let index = 0; index < args.length; index += 1) {
		const word = args[index];
		const { value } = word;
		if (!options || !value.startsWith("-") || value === "-") {
			// An unquoted expansion may split into options, a field among them.
			if (word.split || startsExpanded(word)) api.opaque = true;
			api.positionals.push(word);
			continue;
		}
		if (word.split) api.opaque = true;
		if (value === "--") options = false;
		else if (value.startsWith("--")) {
			const equals = value.indexOf("=");
			const name = equals < 0 ? value : value.slice(0, equals);
			if (API_FLAGS.has(name)) continue;
			if (!API_LONG.has(name)) api.unknown ??= name;
			else if (equals >= 0) take(API_LONG.get(name), value.slice(equals + 1), word);
			else {
				index += 1;
				take(API_LONG.get(name), args[index]?.value ?? "", args[index]);
			}
		} else {
			// A cluster of short flags: `-i`, then one that takes the rest.
			for (let at = 1; at < value.length; at += 1) {
				const letter = value[at];
				if (letter === "i") continue;
				if (!Object.hasOwn(API_SHORT, letter)) {
					api.unknown ??= `-${letter}`;
					break;
				}
				const kind = API_LONG.get(API_SHORT[letter]);
				const attached = value.slice(at + 1).replace(/^=/, "");
				if (at + 1 < value.length) take(kind, attached, word);
				else {
					index += 1;
					take(kind, args[index]?.value ?? "", args[index]);
				}
				break;
			}
		}
	}
	return api;
}

// R3.3: the one rule for what only reads. What is not provably a GET is not.
function isGet(api) {
	if (api.unknown || api.opaque || api.headers.some((header) => /x-http-method/i.test(header))) return false;
	if (api.methods.length > 0) return api.methods.every((method) => method === "GET");
	return api.fields.length === 0 && !api.input;
}

// A leading slash and the full URL name the same endpoint.
const apiPath = (endpoint) => endpoint.replace(/^https:\/\/api\.github\.com(?=\/|$)/i, "").replace(/^\/+/, "");

// R3.3: the only endpoints a request that is not a GET may name.
function writableEndpoint(word) {
	if (!word || word.dyn || word.split || /[%\\]/.test(word.value)) return false;
	const segments = apiPath(word.value)
		.split(/[?#]/)[0]
		.split("/")
		.filter(Boolean);
	if (segments.some((segment) => segment === "." || segment === "..")) return false;
	const [repos, , , kind, , action] = segments;
	if (repos !== "repos" || (kind !== "issues" && kind !== "pulls")) return false;
	return !(kind === "pulls" && action?.toLowerCase() === "merge");
}

// The definitions of a GraphQL document, or null when it cannot be read.
function readGraphql(text) {
	const pattern =
		/([\s,\uFEFF]+|#[^\n\r]*)|("""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\\n])*")|(\.\.\.|[_A-Za-z]\w*|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[!$&()*:=@[\]{|}])/y;
	const tokens = [];
	while (pattern.lastIndex < text.length) {
		const match = pattern.exec(text);
		if (!match) return null;
		if (match[2] !== undefined) tokens.push('""');
		else if (match[3] !== undefined) tokens.push(match[3]);
	}
	const document = { operations: 0, mutation: false, fragment: tokens.includes("..."), fields: [] };
	let index = 0;
	while (index < tokens.length) {
		const kind = tokens[index] === "{" ? "query" : tokens[index];
		if (!["query", "mutation", "subscription", "fragment"].includes(kind)) return null;
		if (kind === "fragment") document.fragment = true;
		else document.operations += 1;
		document.mutation ||= kind === "mutation";
		let parens = 0;
		while (index < tokens.length && !(tokens[index] === "{" && parens === 0)) {
			if (tokens[index] === "(") parens += 1;
			if (tokens[index] === ")") parens -= 1;
			index += 1;
		}
		let braces = 0;
		for (; index < tokens.length; index += 1) {
			const token = tokens[index];
			if (token === "(") parens += 1;
			else if (token === ")") parens -= 1;
			else if (parens !== 0) continue;
			else if (token === "{") braces += 1;
			else if (token === "}") {
				braces -= 1;
				if (braces === 0) break;
			} else if (braces === 1 && kind === "mutation") {
				if (token === "@") index += 1;
				// `alias: field`: the field is what runs.
				else if (/^[_A-Za-z]/.test(token) && tokens[index + 1] !== ":") document.fields.push(token);
			}
		}
		if (braces !== 0 || index >= tokens.length) return null;
		index += 1;
	}
	return document;
}

// R3.7: a literal query with no mutation but the listed ones.
function graphqlProblem(api) {
	if (api.unknown) return `\`gh api ${api.unknown}\` is not an option the gate knows`;
	if (api.opaque || api.input) return "`gh api graphql` takes its query written in the command, not from a file, input or variable";
	const queries = [];
	for (const { text, word } of api.fields) {
		const equals = text.indexOf("=");
		const key = text.slice(0, equals);
		if (equals < 0 || /[$`]/.test(key) || key.startsWith("query[")) {
			return `\`gh api graphql\`: the field "${text}" cannot be read`;
		}
		if (key === "query") queries.push({ query: text.slice(equals + 1), word });
	}
	if (queries.length === 0) return "`gh api graphql` needs a literal `-f query=…`";
	for (const { query, word } of queries) {
		if (unreadable(word) || query.startsWith("@")) {
			return "`gh api graphql` takes its query written in the command, not from a file, input or variable";
		}
		const document = readGraphql(query);
		if (!document) return "`gh api graphql`: the query cannot be read";
		if (!document.mutation) continue;
		if (queries.length > 1 || document.fragment || document.operations !== 1) {
			return "a GraphQL mutation runs alone: one `query` field, one operation and no fragment";
		}
		const other = document.fields.find((field) => !GRAPHQL_MUTATIONS.has(field));
		if (other) return `the GraphQL mutation \`${other}\` is not accepted (only ${[...GRAPHQL_MUTATIONS].join(", ")})`;
	}
	return null;
}

function apiProblem(invocation, api) {
	const wrapped = invocation.wrapped || invocation.prefixed;
	const [endpoint, ...more] = api.positionals;
	const path = endpoint ? apiPath(endpoint.value) : "";
	if (path.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase() === "graphql") {
		if (wrapped || invocation.appends) return "a wrapped `gh api graphql` is not read; run it directly";
		if (more.length > 0 || /[?#]/.test(path)) return "`gh api graphql` takes one endpoint and no query string";
		return graphqlProblem(api);
	}
	if (isGet(api) && more.length === 0) {
		return invocation.appends ? "`gh api` under xargs or find may stop being a GET; run it directly" : null;
	}
	if (wrapped) return "a `gh api` that is not a GET does not run wrapped, prefixed or substituted; run it directly";
	if (api.unknown) return `\`gh api ${api.unknown}\` is not an option the gate knows`;
	if (api.opaque || api.hostname || more.length > 0 || !writableEndpoint(endpoint)) {
		return "`gh api` other than a GET is accepted only on `repos/<owner>/<repo>/issues` or `…/pulls`, written out, and never `pulls/<number>/merge`";
	}
	return null;
}

// Whether any command of the call assigns or exports a matching variable.
function assigns(commands, pattern) {
	return commands.some(({ words }) => {
		const { assigned, name, args } = program(words);
		const exported = ["export", "declare", "typeset"].includes(name) ? args.map((arg) => arg.value) : [];
		return [...assigned, ...exported].some((entry) => pattern.test(entry));
	});
}

// SEC-0002-P35: the aliases are read before the call runs, so a call may not
// make one, or move gh's config, and then use it.
function ghConfigProblem(commands, calls) {
	if (calls.length === 0) return null;
	const defines = calls.some(({ args }) => {
		const { word, rest } = subcommand(args);
		return word?.value === "alias" && rest.some((arg) => arg.value === "set" || arg.value === "import");
	});
	if (defines && calls.length > 1) return "`gh alias set` or `import` runs in its own call, before any other `gh` command";
	return assigns(commands, /^(GH_CONFIG_DIR|XDG_CONFIG_HOME|HOME)(=|$)/)
		? "a call that runs `gh` does not move its config (GH_CONFIG_DIR, XDG_CONFIG_HOME, HOME)"
		: null;
}

// --- The closed list ---------------------------------------------------------

// Everything the command's text says, without running a process: `{ error }`
// or the pushes, the git subcommands and gh commands still to look up, and the
// release writes still to check.
function readClosedList(command, cwd) {
	const { commands, invocations, error, tooDeep } = invocationsOf(command);
	// R3.3 (spec 0030): refused whatever words it holds.
	if (tooDeep) return { error: TOO_DEEP };
	if (error && /\b(git|gh)\b/.test(command)) {
		return { error: "the command cannot be parsed; write `git` and `gh` commands plainly" };
	}

	// Where each command runs, following `cd`.
	const places = [];
	let dir = cwd;
	let problem = false;
	for (const { words, inner, grouped } of commands) {
		places.push({ dir, problem: problem || grouped });
		const { head, name, args } = program(words);
		if (inner !== null || !head) continue;
		if (name === "pushd" || name === "popd") problem = true;
		if (name !== "cd") continue;
		const target = args.filter((arg) => !arg.value.startsWith("-") || arg.value === "-")[0];
		if (grouped || !literalDir(target) || target.value === "-") problem = true;
		else dir = resolve(dir, target.value);
	}

	// R2.7: whether only `cd` and the listed git commands come before.
	const mayPrecede = ({ words, redirects, inner, grouped }) => {
		const { head, args, prefixed } = program(words);
		if (inner !== null || grouped || prefixed || !head || !redirects.every(harmlessRedirect)) return false;
		if (head.value === "cd") return args.length === 1 && literalDir(args[0]);
		if (head.value !== "git") return false;
		const { globals, unknown, sub } = readGit(args);
		const plain = globals.every(({ name, value }) => (name === "-C" ? literalDir(value) : name === "-c" && colorOrPager(value)));
		return !unknown && plain && Boolean(sub) && !disguised(sub) && BEFORE_PUSH.has(sub.value);
	};

	// The call points git at another config than the one the lookups read.
	const movedConfig = assigns(commands, /^(GIT_CONFIG\w*|GIT_DIR|XDG_CONFIG_HOME|HOME)(\+?=|$)/);
	const pushes = [];
	const lookups = [];
	const aliases = [];
	const releases = [];
	const calls = [];
	for (const invocation of invocations) {
		const { tool, args } = invocation;
		const where = places[invocation.at];
		if (invocation.bare) return { error: WITHOUT_SUBCOMMAND };
		if (tool === "git-push") return { error: `\`${tool}\` is not accepted` };
		if (tool === "git-send-pack") return { error: `\`${tool}\` is not accepted. ${BRANCH_FORM}` };
		if (tool === "git") {
			const git = readGit(args);
			if (git.unknown && args.some((word) => word.value === "push" || word.value === "send-pack")) {
				return { error: "an option before the git subcommand is not accepted" };
			}
			if (!git.sub) continue;
			if (disguised(git.sub)) return { error: `write the git subcommand plainly, not as ${git.sub.raw}` };
			if (git.sub.value === "send-pack") return { error: `\`git send-pack\` is not accepted. ${BRANCH_FORM}` };
			if (git.sub.value !== "push") {
				const dashC = git.globals.filter((option) => option.name === "-C");
				const known = !where.problem && dashC.every((option) => literalDir(option.value));
				const at = known ? resolve(where.dir, ...dashC.map((option) => option.value.value)) : null;
				const moved =
					movedConfig ||
					git.globals.some(({ name, value }) =>
						name === "-c" ? !colorOrPager(value) : ["--config-env", "--git-dir", "--exec-path"].includes(name),
					);
				lookups.push({ sub: git.sub.value, dir: at, moved });
				continue;
			}
			const read = readPush(invocation, git, where);
			if (read.error) return read;
			const before = commands.slice(0, invocation.at);
			pushes.push({ ...read.push, preceded: !before.every(mayPrecede) });
			continue;
		}

		calls.push(invocation);
		const { word, rest, odd } = subcommand(args);
		if (odd && args.some((arg) => arg.value === "release" || arg.value === "api")) {
			return { error: "write `gh release` and `gh api` with no other option before the subcommand" };
		}
		if (!word) continue;
		if (unreadable(word)) return { error: "write the gh subcommand plainly" };
		if (word.value === "api") {
			const found = apiProblem(invocation, parseApi(rest));
			if (found) return { error: found };
			continue;
		}
		if (word.value !== "release") {
			const positionals = rest.filter((arg) => !arg.value.startsWith("-")).map((arg) => arg.value);
			aliases.push([word.value, ...positionals]);
			continue;
		}
		const sub = subcommand(rest);
		const name = sub.word && !unreadable(sub.word) && !sub.odd ? sub.word.value : null;
		if (RELEASE_READS.has(name)) continue;
		if (name !== "create" && name !== "edit") {
			return {
				error: "`gh release` runs only `view`, `list`, `download`, `verify`, `verify-asset`, `create` and `edit`; the owner does the rest by hand",
			};
		}
		if (invocation.wrapped || commands.length !== 1 || invocation.prefixed || commands[0].grouped) {
			return { error: `\`gh release ${name}\` is the only command of its call, not wrapped, prefixed or substituted` };
		}
		if (!invocation.redirects.every(harmlessRedirect)) return { error: `the output of \`gh release ${name}\` is not redirected` };
		const read = readReleaseWrite(name, args);
		if (read.error) return read;
		releases.push({ sub: name, tag: read.tag });
	}
	const config = ghConfigProblem(commands, calls);
	return config ? { error: config } : { pushes, lookups, aliases, releases };
}

// `{ pushes: [{ dir, push }] }` or `{ error }`. Runs no process.
export function readCommand(command, cwd) {
	const read = readSegments(joinContinuations(command), cwd);
	if (read.error) return read;
	const closed = readClosedList(command, cwd);
	return closed.error ? { error: closed.error } : read;
}

// --- For the tool guard ------------------------------------------------------

// Spec 0002, R4.1: why a subagent may not run the command, or null.
export function subagentReleaseProblem(command) {
	const { invocations, error, tooDeep } = invocationsOf(command);
	const push = "`git push` belongs to the main session";
	const release = "`gh release` other than `view` and `list` belongs to the main session";
	if (tooDeep) return TOO_DEEP;
	if (error && /\b(git|gh)\b/.test(command) && /\b(push|release)\b/.test(command)) {
		return "a command that cannot be parsed, naming a push or a release, is not run by a subagent";
	}
	for (const { tool, args, bare } of invocations) {
		if (bare) return WITHOUT_SUBCOMMAND;
		if (tool === "git-push" || tool === "git-send-pack") return push;
		if (tool === "git") {
			const { sub, unknown } = readGit(args);
			if (sub && (sub.value === "push" || sub.value === "send-pack" || sub.dyn)) return push;
			if (unknown && args.some((word) => word.value === "push")) return push;
			continue;
		}
		const { word, rest, odd } = subcommand(args);
		if (odd && args.some((arg) => arg.value === "release")) return release;
		if (word?.value !== "release") continue;
		const sub = subcommand(rest);
		if (sub.odd || (sub.word?.value !== "view" && sub.word?.value !== "list")) return release;
	}
	return null;
}

// R3.4: one plain `gh api` that reads a repository.
export function prApiAllowed(command) {
	const { commands, error } = lexShell(command);
	if (error || commands.length !== 1) return false;
	const [{ words, inner, grouped }] = commands;
	const [head, verb, ...args] = words;
	if (inner !== null || grouped || head?.value !== "gh" || verb?.value !== "api") return false;
	const api = parseApi(args);
	const [endpoint, ...more] = api.positionals;
	if (!isGet(api) || api.hostname || more.length > 0 || !endpoint || endpoint.dyn) return false;
	const path = apiPath(endpoint.value);
	return /^repos\/[\w./{}-]+$/.test(path) && !path.split("/").includes("..");
}

// --- git config, aliases -----------------------------------------------------

// Plain git, with the global and system config the push itself would use.
// Reading a config runs nothing from the repository.
function plainGit(dir, args) {
	return execFileSync("git", args, {
		cwd: dir,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		maxBuffer: 16 * 1024 * 1024,
	});
}

// `[key, value]` in order, a key without `=` having a null value; or null.
function gitConfig(dir) {
	try {
		return plainGit(dir, ["config", "--null", "--list"])
			.split("\0")
			.filter(Boolean)
			.map((entry) => {
				const newline = entry.indexOf("\n");
				return newline < 0 ? [entry, null] : [entry.slice(0, newline), entry.slice(newline + 1)];
			});
	} catch {
		return null;
	}
}

const isDirectory = (dir) => existsSync(dir) && statSync(dir).isDirectory();
const isFalse = (value) => value !== null && /^(false|no|off|0|)$/i.test(value);

// A push refspec of the config that can only send branches.
function onlyBranches(value) {
	if (value === null) return false;
	const spec = value.replace(/^\+/, "");
	if (spec === ":" || spec.startsWith("^")) return true;
	const [source, destination] = spec.split(":");
	const branch = (ref) => ref === "HEAD" || ref === "@" || ref.startsWith("refs/heads/");
	if (destination === undefined) return branch(source);
	return (source === "" || branch(source)) && destination.startsWith("refs/heads/");
}

// R2.6: a setting that would send tags along with a push, or a config that
// cannot be read.
function pushConfigProblem(dir) {
	if (!isDirectory(dir)) return RESOLVE_HINT;
	const config = gitConfig(dir);
	if (!config) return "the git config cannot be read (`git config --list`); fix it before pushing";
	const last = new Map(config);
	if (last.has("push.followtags") && !isFalse(last.get("push.followtags"))) {
		return "the git config sets `push.followTags`, which sends tags with a push; unset it";
	}
	for (const [key, value] of last) {
		if (/^remote\.[\s\S]*\.mirror$/.test(key) && !isFalse(value)) {
			return `the git config sets \`${key}\`, which sends every ref with a push; unset it`;
		}
	}
	let branch = null;
	try {
		branch = git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	} catch {
		// A detached HEAD has no branch setting.
	}
	for (const [key, value] of config) {
		if (/^remote\.[\s\S]*\.push$/.test(key) && !onlyBranches(value)) {
			return `the git config sets \`${key}\` to "${value}", which may send tags with a push; unset it`;
		}
		if (branch !== null && key === `branch.${branch}.merge` && !value?.startsWith("refs/heads/")) {
			return `the git config sets \`${key}\` to "${value}", which is not a branch; set it to refs/heads/`;
		}
	}
	return null;
}

function aliasValues(name, config) {
	const lower = name.toLowerCase();
	const keys = new Set([`alias.${lower}`, `alias.${lower}.command`]);
	return config.filter(([key]) => keys.has(key.toLowerCase())).map(([, value]) => value);
}

// R2.10: why `git <name>` is refused, or null. Followed through other aliases.
// A name that is also an installed command is read as the alias too: the gate
// does not rely on which of the two git picks.
function aliasProblem(name, config, installed, seen = new Set()) {
	const lower = name.toLowerCase();
	const values = aliasValues(name, config);
	if (values.length === 0) {
		return installed().has(name) ? null : `\`git ${name}\` is neither a git command installed here nor an alias`;
	}
	if (seen.has(lower)) return `the git alias \`${name}\` refers to itself`;
	seen.add(lower);
	for (const value of values) {
		if (value === null || value.startsWith("!")) return `the git alias \`${name}\` runs a shell command; run it directly`;
		const { globals, unknown, sub } = readGit(lexShell(value).commands[0]?.words ?? []);
		if (unknown || !sub || globals.some((option) => option.name === "--config-env")) {
			return `the git alias \`${name}\` cannot be read`;
		}
		if (sub.value === "push" || sub.value === "send-pack") {
			return `the git alias \`${name}\` runs a push, which does not go through the gate; run \`git push\``;
		}
		if (BUILTINS.has(sub.value)) continue;
		const found = aliasProblem(sub.value, config, installed, seen);
		if (found) return found;
	}
	return null;
}

function subcommandProblem(lookups) {
	let commands;
	const installed = () => {
		commands ??= new Set(plainGit(process.cwd(), ["--list-cmds=builtins,main,others"]).split("\n"));
		return commands;
	};
	for (const { sub, dir, moved } of lookups) {
		if (BUILTINS.has(sub)) continue;
		if (moved) return `\`git ${sub}\` may be an alias of a config the gate does not read; drop the option or variable that moves it`;
		const config = dir !== null && isDirectory(dir) ? gitConfig(dir) : null;
		if (!config) {
			if (installed().has(sub)) continue;
			return `\`git ${sub}\` is not a git command installed here, and its aliases cannot be read`;
		}
		const problem = aliasProblem(sub, config, installed);
		if (problem) return problem;
	}
	return null;
}

// R3.9: local, and without telemetry or update checks.
function ghAliases() {
	const output = execFileSync("gh", ["alias", "list"], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 10_000,
		env: {
			...process.env,
			GH_TELEMETRY: "false",
			DO_NOT_TRACK: "1",
			GH_NO_UPDATE_NOTIFIER: "1",
			GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
		},
	});
	const aliases = [];
	for (const line of output.split("\n")) {
		if (!line.trim()) continue;
		if (/^\s/.test(line) && aliases.length > 0) {
			aliases.at(-1).text += `\n${line}`;
			continue;
		}
		const match = /^(?:'([^']*)'|"([^"]*)"|([^:'"]+)):(?:\s(.*))?$/.exec(line);
		if (!match) throw new Error("unreadable line in `gh alias list`");
		aliases.push({ name: (match[1] ?? match[2] ?? match[3]).trim().split(/\s+/), text: match[4] ?? "" });
	}
	return aliases;
}

function ghAliasProblem(used) {
	if (used.length === 0) return null;
	let aliases;
	try {
		aliases = ghAliases();
	} catch {
		return "the gh aliases cannot be read (`gh alias list`), so this gh command is not run";
	}
	for (const words of used) {
		for (const { name, text } of aliases) {
			if (!name.every((part, index) => words[index] === part)) continue;
			const expansion = text.replace(/^\s*[|>][-+\d]*\s*/, "").replace(/^\s*['"]?/, "");
			if (expansion.startsWith("!") || /release|api/.test(text)) {
				return `the gh alias \`${name.join(" ")}\` runs a release, an API call or a shell; write the command out`;
			}
		}
	}
	return null;
}

// --- Worktree confinement and state ------------------------------------------

// Every refspec's source is HEAD or the current branch. A branch named like a
// release tag, or like a ref, is not named by its short name (R2.3).
function refspecProblem(push, branch, tagName) {
	const allowed = new Set(["HEAD", "@", `refs/heads/${branch}`]);
	if (!tagName.test(branch) && !branch.startsWith("refs/") && branch !== "tag") allowed.add(branch);
	for (const spec of push.refspecs) {
		const source = spec.split(":")[0];
		if (!allowed.has(source)) {
			return `refspec "${spec}" sends content other than the checked HEAD; push the current branch`;
		}
	}
	return null;
}

function releaseTagName(dir) {
	let prefix = "v";
	try {
		prefix = loadConfig(dir).release?.tagPrefix ?? prefix;
	} catch (error) {
		// The checks that follow report the config.
		if (!(error instanceof ConfigError)) throw error;
	}
	return new RegExp(`^${RegExp.escape(prefix)}\\d+\\.\\d+\\.\\d+$`);
}

const git = (dir, args) => hardenedGit(dir, args).trim();

function registeredWorktrees(projectDir) {
	return git(projectDir, ["worktree", "list", "--porcelain"])
		.split("\n")
		.filter((line) => line.startsWith("worktree "))
		.map((line) => line.slice("worktree ".length))
		.filter((path) => existsSync(path))
		.map((path) => realpathSync(path));
}

// The branch the change is compared with: the remote's default branch.
export function defaultBase(dir) {
	try {
		return git(dir, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
	} catch {
		for (const name of ["main", "master"]) {
			try {
				git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`]);
				return `refs/remotes/origin/${name}`;
			} catch {
				// Try the next name.
			}
		}
	}
	return null;
}

// The directory is the root of a registered worktree of the project.
function confined(dir, projectDir) {
	if (!isDirectory(dir)) return { error: RESOLVE_HINT };
	const real = realpathSync(dir);
	if (!projectDir) return { error: "CLAUDE_PROJECT_DIR is not set; run `aria gate` by hand" };
	let worktrees;
	try {
		worktrees = registeredWorktrees(projectDir);
	} catch (error) {
		return { error: `cannot list the worktrees: ${error.message.split("\n")[0]}` };
	}
	if (!worktrees.includes(real)) {
		return { error: `${real} is not the root of a registered worktree of the project; push from the worktree root` };
	}
	return { dir: real };
}

function prepare(dir, { projectDir, push, manual }) {
	if (!isDirectory(dir)) return { error: RESOLVE_HINT };
	const real = realpathSync(dir);
	if (!manual) {
		const place = confined(real, projectDir);
		if (place.error) return place;
		// `skip-worktree` (S) and `assume-unchanged` (lower case) hide changes
		// from the status.
		const hidden = git(real, ["ls-files", "-v"])
			.split("\n")
			.filter((line) => /^(S|[a-z]) /.test(line));
		if (hidden.length > 0) {
			return {
				error: `the tree cannot be checked: ${hidden.length} file(s) marked skip-worktree or assume-unchanged (${hidden[0].slice(2)}); clear the mark before pushing`,
			};
		}
		if (git(real, ["status", "--porcelain", "--untracked-files=no"])) {
			return { error: "the tracked tree has changes: commit or stash them before pushing" };
		}
	}
	if (push) {
		const problem = refspecProblem(push, git(real, ["rev-parse", "--abbrev-ref", "HEAD"]), releaseTagName(real));
		if (problem) return { error: problem };
	}
	const base = defaultBase(real);
	if (!base) {
		return {
			error: "no origin default branch to compare with; run `git fetch origin && git remote set-head origin --auto`",
		};
	}
	return { dir: real, base };
}

// --- Checks -----------------------------------------------------------------

const deny = (message, checks = []) => ({ allow: false, checks, message });

function failure(name, findings, reproduce, checks) {
	return deny(`${name} failed\n${findings.map((line) => `  - ${line}`).join("\n")}\nreproduce: ${reproduce}`, checks);
}

export function runChecks({ dir, base }) {
	const checks = [];
	let config;
	try {
		config = loadConfig(dir);
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		return failure("validate config", error.problems, "aria validate config", checks);
	}
	checks.push("validate config");
	let scope;
	try {
		scope = changedScope(dir, { base, head: "HEAD" }, config);
	} catch (error) {
		if (error instanceof ScopeError) return deny(error.message, checks);
		throw error;
	}
	const specsDir = join(dir, config.specs.dir);
	for (const id of scope.specs) {
		const { name } = resolveSpec(specsDir, id);
		if (!name) continue; // the spec was removed
		const spec = [...specFindings(specsDir, name).findings, ...specSnapshotFindings(specsDir, name, config).findings];
		if (spec.length > 0) return failure(`validate spec ${name}`, spec, `aria validate spec ${name}`, checks);
		checks.push(`validate spec ${name}`);
		const category = specCategory(specsDir, name);
		if (category === "Superseded" || !existsSync(join(specsDir, name, "tasks.md"))) continue;
		// A closed spec passes the step above with this as information only; the
		// push is still refused, since its graph cannot be checked.
		let built;
		try {
			built = buildExecutionGraph(specsDir, name, config);
		} catch (error) {
			return failure(`validate graph ${name}`, [`the execution graph cannot be built: ${error.message}`], `aria validate graph ${name}`, checks);
		}
		const plan = planRuleFindings(built, category, planPath(config, name));
		const graph = [...graphFindings(built, config), ...plan.findings];
		if (graph.length > 0) return failure(`validate graph ${name}`, graph, `aria validate graph ${name}`, checks);
		checks.push(`validate graph ${name}`);
	}
	const impact = classifyImpact(scope.files, config, []);
	if (impact.undeclared.length > 0) {
		return failure(
			"classify",
			[`required reviewer(s) not declared in ${CONFIG_FILE}: ${impact.undeclared.join(", ")}`],
			`aria classify --base ${scope.base} --head HEAD`,
			checks,
		);
	}
	checks.push("classify");
	return { allow: true, checks };
}

// --- Releases ----------------------------------------------------------------

// R2.11: `origin` pushes only where it fetches.
function pushUrlProblem(dir) {
	const urls = (flags) => plainGit(dir, ["remote", "get-url", ...flags, "--all", "origin"]).split("\n").filter(Boolean);
	try {
		const [fetched] = urls([]);
		if (fetched && urls(["--push"]).every((url) => url === fetched)) return null;
	} catch {
		return "cannot read the URLs of `origin`";
	}
	return "`origin` pushes somewhere else than it fetches (`remote.origin.pushurl` or `pushInsteadOf`); remove that setting";
}

// The registry of the project, where the question hook records (R2.11).
function releaseRegistry(projectDir) {
	const commonDir = resolveCommonDir(realpathSync(projectDir));
	if (!commonDir) throw new Error("cannot resolve the approval registry of the project");
	return { commonDir, lines: readRegistry(commonDir).releases };
}

const installedHookDigest = () =>
	createHash("sha256")
		.update(readFileSync(new URL("../hooks/question-hook.mjs", import.meta.url)))
		.digest("hex");

// R2.1 to R2.4 and R2.11: every check, and only then the approval is spent.
function tagPushDecision({ commit, tag }, { cwd, projectDir }) {
	const config = pushConfigProblem(cwd);
	if (config) return deny(config);
	const place = confined(cwd, projectDir);
	if (place.error) return deny(place.error);
	const { dir } = place;
	const url = pushUrlProblem(dir);
	if (url) return deny(url);
	let resolved = null;
	try {
		resolved = commitGit(dir, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]).trim();
	} catch {
		// Reported below.
	}
	if (resolved !== commit) return deny(`${commit} is not the full id of a commit of this repository; run \`git fetch origin\``);
	const { settings, problem } = configAt(dir, commit);
	if (problem) return deny(problem);
	const version = tag.startsWith(settings.tagPrefix) ? tag.slice(settings.tagPrefix.length) : "";
	if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
		return deny(`${tag} is not \`${settings.tagPrefix}MAJOR.MINOR.PATCH\`, the release tag of commit ${commit}`);
	}
	if (!onDefaultBranch(dir, commit)) {
		return deny(`${commit} is not reachable from origin's default branch; merge it and run \`git fetch origin\``);
	}
	const { findings } = releaseFilesAt(dir, commit, version);
	if (findings.length > 0) {
		// R2.2: the condition, and the command that fixes it.
		return deny(`${findings.join("\n")}\nrun \`aria release prepare ${version}\`, merge it and approve the new commit`);
	}

	const { commonDir, lines } = releaseRegistry(projectDir);
	const again = `run \`aria release plan ${version}\` and have the owner approve it`;
	// Only the newest approval of a version counts, and a consumption spends
	// every approval before it.
	const newest = lines.findLastIndex((line) => line.type === "release_approval" && line.version === version);
	const approval = lines[newest];
	if (!approval || approval.commit !== commit) return deny(`no release approval of ${version} at ${commit}; ${again}`);
	if (approval.hook_digest !== installedHookDigest()) {
		return deny(`the release approval of ${version} was not recorded by the installed question hook; ${again}`);
	}
	const used = `the release approval of ${version} is already used; ${again}`;
	if (lines.slice(newest + 1).some((line) => line.type === "release_consumed" && line.version === version)) return deny(used);
	if (!claimRelease(commonDir, { eventId: approval.event_id, version })) return deny(used);
	return { allow: true, checks: ["release approval"] };
}

// R3.2: the tag is on the remote, at the commit of an approval that a tag push
// used, and is that approval's tag.
function publishedProblem(tag, dir, projectDir) {
	const { lines } = releaseRegistry(projectDir);
	const consumed = new Set(lines.filter((line) => line.type === "release_consumed").map((line) => line.event_id));
	const approved = lines.filter((line) => {
		if (line.type !== "release_approval" || !consumed.has(line.event_id)) return false;
		const { settings } = configAt(dir, line.commit);
		return Boolean(settings) && `${settings.tagPrefix}${line.version}` === tag;
	});
	if (approved.length === 0) {
		return `no used release approval for the tag ${tag}; approve it (\`aria release plan <version>\`) and push the tag first`;
	}
	const refs = remoteRefs(dir, ["--tags", "origin"]);
	if (!refs) return "cannot check the tag on the remote: git ls-remote --tags origin failed";
	const commit = refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`);
	if (!commit) return `the tag ${tag} is not on the remote; push it first`;
	if (!approved.some((line) => line.commit === commit)) {
		return `the tag ${tag} is at commit ${commit} on the remote, which is not the approved one`;
	}
	return null;
}

// R2.11 and R3.5.
function releaseWriteProblem({ sub, tag }, { cwd, projectDir }) {
	const place = confined(cwd, projectDir);
	if (place.error) return place.error;
	const { dir } = place;
	const url = pushUrlProblem(dir);
	if (url) return url;
	const variable = ["GH_REPO", "GH_HOST"].find((name) => process.env[name] !== undefined);
	if (variable) return `\`${variable}\` is set, which points \`gh\` elsewhere; unset it`;
	const config = gitConfig(dir);
	if (!config) return "the git config cannot be read (`git config --list`)";
	const remotes = plainGit(dir, ["remote"]).split("\n").filter(Boolean);
	if (remotes.length !== 1 || remotes[0] !== "origin") {
		const marked = new Map(config.filter(([key]) => /^remote\.[\s\S]*\.gh-resolved$/.test(key)));
		if (marked.size !== 1 || marked.get("remote.origin.gh-resolved") !== "base") {
			return "with more than one remote, `origin` alone must be gh's default repository: run `gh repo set-default` for it";
		}
	}
	return sub === "create" ? publishedProblem(tag, dir, projectDir) : null;
}

// --- Decision ---------------------------------------------------------------

// The hook: `{ allow, checks, message? }`. A command that neither pushes nor
// writes a release is allowed without checking the repository.
export function gate({ command, cwd, projectDir, agentId }) {
	if (typeof command !== "string") return { allow: true, checks: [] };
	// A refused push ends with the form it should have had (R2.14). A finding
	// of `aria gate`'s checks does not.
	const refuse = (message, checks) => {
		const form = acceptedForm(command, cwd);
		return deny(form ? `${message}\n${form}` : message, checks);
	};
	const exact = TAG_FORM.exec(joinContinuations(command));
	if (exact) {
		// Before any approval is read (R2.8).
		if (agentId !== undefined) return deny("a subagent does not push a tag; the main session does");
		const result = tagPushDecision({ commit: exact[2], tag: exact[3] }, { cwd, projectDir });
		return result.allow ? result : refuse(result.message);
	}
	const read = readSegments(joinContinuations(command), cwd);
	if (read.error) return refuse(read.error);
	const closed = readClosedList(command, cwd);
	if (closed.error) return refuse(closed.error);
	if (closed.pushes.some((push) => push.preceded)) return refuse(SEPARATE);
	const found = subcommandProblem(closed.lookups) ?? ghAliasProblem(closed.aliases);
	if (found) return deny(found);

	for (const dir of new Set([...closed.pushes, ...read.pushes].map((entry) => entry.dir))) {
		const problem = pushConfigProblem(dir);
		if (problem) return refuse(problem);
	}
	const checks = [];
	const checked = new Set();
	const branches = [...read.pushes, ...closed.pushes.filter((entry) => entry.kind === "branch")];
	for (const { dir, push } of branches) {
		const prepared = prepare(dir, { projectDir, push, manual: false });
		if (prepared.error) return refuse(prepared.error, checks);
		if (checked.has(prepared.dir)) continue;
		checked.add(prepared.dir);
		const result = runChecks(prepared);
		if (!result.allow) return result;
		checks.push(...result.checks);
	}
	for (const release of closed.releases) {
		const problem = releaseWriteProblem(release, { cwd, projectDir });
		if (problem) return deny(problem, checks);
	}
	return { allow: true, checks };
}

// `aria gate`: the same checks on the worktree of `cwd`, without the
// confinement and clean-tree rules a push needs.
export function manualGate({ cwd }) {
	let top;
	try {
		top = git(cwd, ["rev-parse", "--show-toplevel"]);
	} catch {
		return deny(`${cwd} is not inside a git worktree`);
	}
	const prepared = prepare(top, { manual: true });
	if (prepared.error) return deny(prepared.error);
	return runChecks(prepared);
}
