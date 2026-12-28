# Requirements: setup adopts an existing orchestration

**Spec ID:** 0019
**Status:** Implemented (R1.1 to R6.10, v0.2.13; run 20261215T121820Z-000174, 867/867 tests). Manual end-to-end check of R5/R6 not run; known issues S0019-FINAL-1, -2 and -4 open (tasks.md)

## 1. Summary

Setting ARIA up in `bernardo-pet` on 2026-12-14 showed that setup assumes an
empty repository. That repository already ran an in-repo predecessor of ARIA:
an `agents.config.json` with eleven agents, their territories, verification
and `impactRules`; project agents under `.claude/agents/`; hooks in
`.claude/settings.json` that guard the same events as the plugin's hooks;
workflows under `.claude/workflows/`; and skills with the plugin's names
under `.claude/skills/`. `aria init` ignored all of it. It proposed one
generic `code` agent over `src/**` with no verification and wrote a
`.claude/agents/code.md` nobody needed. With the plugin installed, both
sets of hooks now guard every tool call, with two approval channels.

This spec makes setup adopt `agents.config.json` as the base of the
proposed config, lets the owner replace an existing `aria.config.json`
after seeing what changes, and adds a cleanup that lists the local assets
the plugin duplicates and deletes only the ones the owner confirms, per
category. It changes two decisions of spec 0005: R2.5 and R3.7 (an
existing config is never replaced) and the non-goal "updating an existing
`aria.config.json`".

## 2. Goals

- In a repository with an `agents.config.json`, the proposed config keeps
  every agent, territory, verification and impact rule it declares, except
  what ARIA refuses (the reserved name `lead`, spec 0016 R3), and says what
  it dropped.
- An existing `aria.config.json` can be replaced only after the owner sees
  which agents and rules are added, removed or changed, and clicks.
- After setup, the owner sees every local hook, skill, agent, workflow and
  script the plugin duplicates, with the reason each was listed, and
  removes them in one confirmed step, right after setup or at any later
  time with `/aria-orchestrator:cleanup`.
- Cleanup deletes only files git can bring back: tracked, unmodified ones.
  Everything it refuses is listed with the reason.
- Nothing is written or deleted before the owner's click, as in spec 0005.

## 3. Non-goals

- Merging an existing `aria.config.json` field by field. The proposal
  replaces `agents` and `impactRules` and carries the other top-level keys
  (R2.3).
- Importing any orchestration file other than `agents.config.json` at the
  git top level, or any format other than the one `aria.config.json` uses.
- Detecting duplicates by comparing file content. Candidates come from
  names, hook events and matchers, and references (R3); the owner decides.
- Deleting files that are untracked, modified or staged, or editing
  `.claude/settings.local.json` or the user's `~/.claude/settings.json`.
- Editing the files that still reference what was removed (CI, `CLAUDE.md`,
  `package.json`). Cleanup lists them (R3.9); the owner fixes them.
- Migrating runs or approvals of the predecessor system into `.aria/`.
- Committing, staging, branching or opening a pull request. The deletions
  stay in the working tree for the owner to review and commit.
- Translating the generated files: `locale` is carried, not inferred.

## 4. User stories and acceptance criteria

### R1. As an owner with an existing orchestration, I want the proposal built from my `agents.config.json`, so that ARIA keeps the territories I already defined

- **R1.1** WHEN `aria init --dry-run --json` runs and `agents.config.json` exists at the git top level, the system SHALL build `config.agents` and `config.impactRules` from that file in place of the inference of spec 0005 R1.3 to R1.7, and SHALL set `source` to `"agents.config.json"`.
- **R1.2** WHEN `agents.config.json` is absent, the system SHALL behave as in spec 0005 and SHALL set `source` to `"inferred"`; WHEN `--from` is given, `source` SHALL be `"from"` and `agents.config.json` SHALL NOT be read.
- **R1.3** IF `agents.config.json` declares an agent whose name folds to `lead`, THEN the proposal SHALL leave that agent out, SHALL leave out every impact rule whose `agent` is that name, and `warnings` SHALL name what was left out and cite that `lead` is the main session.
- **R1.4** IF `agents.config.json` declares a top-level key other than `version`, `agents` and `impactRules`, THEN the proposal SHALL leave it out and `warnings` SHALL count the keys left out without naming them, as spec 0010 R3.4 does for `--from`.
- **R1.5** IF `agents.config.json` is not valid JSON, or the proposal built from it fails the validation of spec 0005 R1.9, THEN `aria init` SHALL exit 1, SHALL write nothing, and SHALL report the problems under the same redaction rules as a `--from` file (spec 0010 R3.1 to R3.4).
- **R1.6** The checks of spec 0005 R2.10 and R2.13 and spec 0010 R1.1 and R1.2 SHALL apply to a proposal built from `agents.config.json` before the first file is written.
- **R1.7** WHEN the proposal comes from `agents.config.json`, the system SHALL NOT create `.claude/agents/<name>.md` for an agent whose file is missing, and `warnings` SHALL name each write agent that has no agent file.
- **R1.8** IF an adopted agent's `allowedPaths` or `defaultVerification` holds a bidirectional control character (U+202A to U+202E, U+2066 to U+2069), THEN the proposal SHALL be refused as R1.5 refuses an invalid one.

### R2. As an owner with an `aria.config.json` already written, I want to replace it after seeing the difference, so that a wrong first setup is not permanent

- **R2.1** WHEN `aria init --dry-run --json` runs and `aria.config.json` exists, the system SHALL exit 0 with `ok: true`, report the config file with `action: "replace"`, and print `changes`: the agents added, removed and changed (an agent is changed when its `mode`, `category`, `allowedPaths` or `defaultVerification` differs), and `impactRules`: the number of rules before and after, and the rules added, removed and changed by their `rule` name (a rule is changed when its `agent`, `requirement` or `match` differs). Each changed agent or rule SHALL be `{ name, fields }`, where `fields` maps every field that differs to `{ before, after }`; each added agent SHALL carry its `mode`, `allowedPaths` and `defaultVerification`.
- **R2.2** IF `aria.config.json` exists and `aria init` runs without `--dry-run` and without `--replace`, THEN the system SHALL exit 1 naming the file and `--replace`, and SHALL write nothing.
- **R2.3** WHEN the system replaces `aria.config.json`, the new file SHALL take `agents` and `impactRules` from the proposal, and every other top-level key (`$schema`, `version`, `locale`, `specs`, `evidence`, `run`, `contracts`) from the current file when the current file has it.
- **R2.4** IF the current `aria.config.json` cannot be read as JSON, THEN `aria init --replace` SHALL exit 1 naming the file without printing its content, and SHALL write nothing.
- **R2.5** IF a run under `.aria/runs/` of any worktree of the repository (as `git worktree list --porcelain` lists them, the current one included, resolved from the git top level and never from the current directory) is in a state other than `cancelled`, `failed` or `ready_for_review` (the states `lib/run-state.mjs` already counts as finished), or has a manifest that is missing, cannot be read or holds a state the system does not know, THEN `aria init --replace` SHALL exit 1 naming the run, and SHALL write nothing.
- **R2.6** WHEN `aria init --replace` writes, the system SHALL write `aria.config.json` last, as spec 0010 R2.1 requires, through an open with `O_NOFOLLOW` and without `O_TRUNC`, then an `fstat` of the handle that requires a regular file with one link whose device and inode equal an `lstat` of the path checked inside the top level, and only then a truncate and the write, and SHALL NOT change any `.claude/agents/<name>.md` that already exists.
- **R2.7** IF `aria init` is given both `--dry-run` and `--replace`, THEN it SHALL exit 1 and write nothing.
- **R2.8** IF `aria init --replace` is given a `--root` that is not the git top level of the current directory, THEN it SHALL exit 1 and write nothing, as `requireOwnCheckout` does for approvals.
- **R2.9** WHEN the proposal gives a write agent an `allowedPaths` entry that covers a path `isGovernancePath` (`lib/impact.mjs`) matches, or that equals or contains `agents.config.json`, THEN `warnings` SHALL name the agent and the entry. This replaces spec 0005 R2.5 for `--dry-run`.

### R3. As an owner, I want a list of the local assets the plugin duplicates, so that I can see what to remove and why

- **R3.1** WHEN `aria cleanup --dry-run --json` runs, the system SHALL print one JSON object `{ ok, candidates, references, warnings }` and SHALL write nothing. Each candidate SHALL be `{ id, category, path, reason, selected, blocked }`, plus `command` for a `hooks` candidate, where `category` is one of `hooks`, `skills`, `agents`, `workflows`, `scripts`, `other`, and `blocked` is `null` or the reason it cannot be removed.
- **R3.2** The system SHALL list as a `hooks` candidate each hook (one command inside a matcher group) of `.claude/settings.json` whose group's event and `matcher` equal those of an entry of the plugin's `hooks/hooks.json` (since spec 0002 T6, a plugin matcher also counts without its `Monitor` alternative), with `selected: false`, the reason "same event and matcher as a plugin hook", and `command` set to that hook's command. A matching event and matcher does not mean the hook enforces the same rule, so the owner selects hooks.
- **R3.3** The system SHALL list as a `scripts` candidate each file under the git top level that a `hooks` candidate's command names through `$CLAUDE_PROJECT_DIR`, with `selected: false`; IF the command of a hook of `.claude/settings.json` that is not a candidate contains the candidate's top-level-relative path as a literal substring (whatever form names it: `$CLAUDE_PROJECT_DIR/<path>`, `"$CLAUDE_PROJECT_DIR"/<path>`, a relative path after `cd`), THEN that candidate SHALL be blocked naming that hook's event and matcher.
- **R3.4** The system SHALL list as a `skills` candidate each directory `.claude/skills/<name>/` whose `<name>` equals a skill of the plugin, with `selected: true`, unless `<name>` is an agent of `aria.config.json`, in which case `selected` SHALL be `false`.
- **R3.5** The system SHALL list as an `agents` candidate each file `.claude/agents/<name>.md` whose `<name>` is not an agent of `aria.config.json`, with `selected: true` when `<name>` equals an agent of the plugin and `false` otherwise.
- **R3.6** The system SHALL list as a `workflows` candidate each file under `.claude/workflows/` that contains the path of a `scripts` candidate, and as an `other` candidate each other file under `.claude/` that contains such a path, except `settings.json`, `settings.local.json`, anything under `.claude/agents/` or `.claude/skills/` (owned by R3.4 and R3.5) and any path inside a candidate directory; both with `selected: false`.
- **R3.7** IF `aria.config.json` exists and `agents.config.json` exists at the git top level, THEN the system SHALL list `agents.config.json` as an `other` candidate with `selected: false`.
- **R3.8** IF the file of a `skills`, `agents`, `workflows`, `scripts` or `other` candidate is untracked, modified, staged, a symbolic link, has more than one hard link, is flagged skip-worktree or assume-unchanged in the index (`git ls-files -v` tag `S` or a lowercase tag), resolves outside the git top level, or has a path with a character outside `A-Z a-z 0-9 . _ - / @ +` or a `.` or `..` segment ("unsafe file name"), THEN its `blocked` SHALL name that reason and its `selected` SHALL be `false`.
- **R3.9** For each candidate with a path, `references` SHALL list every tracked file outside the candidates and outside `<specs.dir>` that contains that path, and every hook of `.claude/settings.json` that is not a candidate and whose command contains that path as a literal substring, as `{ path, line, target }`.
- **R3.10** IF `aria.config.json` is missing, THEN `aria cleanup` SHALL exit 1 naming `/aria-orchestrator:setup`, and SHALL write nothing.
- **R3.11** The text output of `aria cleanup --dry-run` SHALL group the candidates by category and show each one's `reason`, `blocked` and `command`, with every path, reason, command and warning passed through `escapeControl` (`lib/terminal-text.mjs`); the `--json` output of `aria cleanup` and `aria init` SHALL be printed through `jsonText` from the same module.
- **R3.12** Each candidate's `id` SHALL be `<category>:<12 lowercase hex>`, the hex being the start of a SHA-256 of the category, the path, the git blob id of a file (or of every file of a directory) and, for a hook, its event, matcher, group index, hook index and command, so that an id denotes the content the owner saw and so that an id never carries a file name, a matcher or a shell character.
- **R3.13** IF the path of a `scripts`, `workflows`, `other` or `agents` candidate is a governance path as `isGovernancePath` (`lib/impact.mjs`) defines it, THEN that candidate SHALL be blocked as "protected file", except a `scripts` candidate under `.claude/hooks/`, a `workflows` candidate under `.claude/workflows/` and an `agents` candidate under `.claude/agents/` whose name is not an agent of `aria.config.json`. The following SHALL also be blocked as "protected file": `agents.config.json` other than as the R3.7 candidate, `.claude/settings.local.json`, anything under `.git/` or `.aria/`, `.claude/agents/<name>.md` for an agent of `aria.config.json`, any file under `.claude/skills/` (a skill is removed only as an R3.4 directory), and the path of another candidate.
- **R3.14** A `hooks` candidate SHALL NOT be subject to R3.13: its path is always `.claude/settings.json`. IF `.claude/settings.json` is untracked, modified, staged, flagged skip-worktree or assume-unchanged, a symbolic link or has more than one hard link, THEN every `hooks` candidate SHALL be blocked naming that reason, so that `git restore` never discards the owner's uncommitted edits to that file.

### R4. As an owner, I want cleanup to remove only what I confirmed and what git can restore, so that a wrong click costs one `git restore`

- **R4.1** WHEN `aria cleanup --remove <id>...` runs, the system SHALL delete exactly the candidates named, SHALL exit 0, and SHALL print each path it removed.
- **R4.2** IF an id given to `--remove` does not match `^(hooks|skills|agents|workflows|scripts|other):[0-9a-f]{12}$`, is not a current candidate, or names a candidate whose `blocked` is not `null`, THEN `aria cleanup` SHALL exit 1 naming it, and SHALL remove nothing.
- **R4.3** WHEN a `hooks` candidate is removed, the system SHALL remove only that one hook from its matcher group in `.claude/settings.json`, SHALL remove a group left with no hook, an event array left empty and a `hooks` object left empty, and SHALL keep every other key and value of the file.
- **R4.4** WHEN a `skills` candidate is listed or removed, the system SHALL walk its directory with `readdir` and `lstat`, never following a link, and SHALL delete it only if every entry is a tracked, unmodified regular file or a directory; IF an entry is untracked (git-ignored included), modified, staged, flagged skip-worktree or assume-unchanged, or a symbolic link, THEN that candidate SHALL be blocked (R3.8).
- **R4.5** IF a run under `.aria/runs/` is active as R2.5 defines it, THEN `aria cleanup --remove` SHALL exit 1 naming the run, and SHALL remove nothing.
- **R4.6** The system SHALL make every check of R4.2 and R4.5, and re-run the checks of R3.8 for each named candidate, before it removes the first one.
- **R4.7** The system SHALL NOT run a git command that writes the index, a ref or the working tree; it SHALL only delete files and rewrite `.claude/settings.json`.
- **R4.8** WHEN `aria cleanup --remove` finishes, the output SHALL list the `references` of R3.9 for the removed paths and SHALL name `git restore` as the way back.
- **R4.9** WHEN the system rewrites `.claude/settings.json`, it SHALL use the same write as R2.6: an open with `O_NOFOLLOW` and without `O_TRUNC`, then an `fstat` of the handle that requires a regular file with one link whose device and inode equal an `lstat` of the path checked inside the top level, and only then a truncate and the write.
- **R4.10** The system SHALL run every git command through `hardenedGit` (`lib/run-evidence.mjs`), so that a repository's fsmonitor, hooks, external diff or filters never run during a listing or a removal. The one exception is the existing top-level check of `requireOwnCheckout` (R4.11), whose `gitTopLevel` SHALL stay unchanged because the approval commands share it.
- **R4.11** IF `aria cleanup --remove` is given a `--root` that is not the git top level of the current directory, THEN it SHALL exit 1 and change nothing, as `requireOwnCheckout` does for approvals.

### R5. As an owner, I want `/aria-orchestrator:setup` to walk me through adoption with clicks, so that I approve each step from the dialog

- **R5.1** WHEN `aria init --dry-run --json` reports `source: "agents.config.json"`, the `setup` skill SHALL say so and show the agents, paths, verification, impact rules and warnings from that output, never invented.
- **R5.2** WHEN the output reports the config with `action: "replace"`, the skill SHALL show `changes`, including the impact rules added, removed and changed, the before and after values of every changed field, and every warning of R2.9, and ask with `AskUserQuestion`, with the options Replace, Adjust and Cancel; Replace SHALL run `aria init --replace`, with `--from <file>` when adjusted. This replaces spec 0005 R3.7.
- **R5.3** WHEN a write or a replace succeeds and `aria cleanup --dry-run --json` lists at least one unblocked candidate, the skill SHALL ask with the options "Clean up now" and "Later", and SHALL say that `/aria-orchestrator:cleanup` does it at any time.
- **R5.4** WHEN the owner picks "Clean up now", the skill SHALL follow the `cleanup` skill's steps (R6.2 to R6.8); WHEN the owner picks "Later", it SHALL remove nothing.
- **R5.5** The skill's frontmatter SHALL NOT pre-approve `aria init --replace`, so that it keeps Claude Code's permission prompt.

### R6. As an owner who set ARIA up earlier, I want `/aria-orchestrator:cleanup` on its own, so that I can remove the duplicated assets whenever I decide to

- **R6.1** The plugin SHALL ship a `cleanup` skill, so that `/aria-orchestrator:cleanup` runs it without running setup.
- **R6.2** WHEN the skill runs, it SHALL run `aria cleanup --dry-run --json`; IF it reports that `aria.config.json` is missing, THEN the skill SHALL point to `/aria-orchestrator:setup` and stop; IF it lists no unblocked candidate, THEN the skill SHALL say so, list the blocked ones with their reasons, and stop.
- **R6.3** The skill SHALL show every candidate grouped by category, with its reason, its `blocked` and the `references`, all from that output and never invented.
- **R6.4** The skill SHALL ask one single-choice question per category that has an unblocked candidate, with the options "Remove the preselected (N)" (only when N > 0), "Remove all (M)" and "Keep all", where N and M are counts from the output; for `hooks` it SHALL show each candidate's `command`. A typed answer SHALL name the ids to remove, and the skill SHALL use only ids that appear in the output.
- **R6.5** Before removing, the skill SHALL ask one final question with the options Remove and Cancel, whose Remove `description` lists every id to be removed with its category and path, and for a `hooks` candidate its event, matcher and `command`, all from the dry-run output, and SHALL remove nothing before the owner picks Remove.
- **R6.6** WHEN the owner picks Remove, the skill SHALL run `aria cleanup --remove` with exactly the confirmed ids, each in single quotes, then show its output and point the owner to `git status`, `git restore` and the references left to fix.
- **R6.7** The skill's frontmatter SHALL NOT pre-approve `aria cleanup --remove`, so that it keeps Claude Code's permission prompt.
- **R6.8** WHEN hooks were removed, the skill SHALL tell the owner to restart Claude Code, since the session keeps the hooks it loaded.
- **R6.9** The `help` skill SHALL list `/aria-orchestrator:cleanup` next to `/aria-orchestrator:setup`.
- **R6.10** The `cleanup` skill's frontmatter SHALL set `disable-model-invocation: true`, so that only the owner starts it; setup still follows its steps (R5.4).

## 5. Constraints and assumptions

- Node 24, ES modules, no dependencies, synchronous, like `lib/init.mjs`.
- The plugin's own `skills/`, `agents/` and `hooks/hooks.json` are read
  relative to the `aria` binary's plugin root, so the candidate rules
  follow the installed version.
- `git` is on `PATH`; tracked and unmodified are read with read-only git
  commands (`ls-files`, `diff --quiet`, `diff --cached --quiet`).
- With no running task, the plugin's tool guard does not limit where the
  main session writes (spec 0005 §5). A predecessor's own guard may still
  refuse `aria cleanup`; that is the repository's rule, not ARIA's.
- `aria.config.json`, `.claude/agents/**` and `.claude/settings.json` are
  governance paths in a consumer repository; the change cleanup leaves in
  the working tree goes through that repository's review.
- Accepted risk (S0019-PLAN-25): the `setup` skill can still be started by
  the model, and on "Clean up now" it follows the cleanup steps, so
  `disable-model-invocation` on cleanup alone does not stop a model-started
  cleanup. Every step still waits for an `AskUserQuestion` click, and
  setup's description keeps its trigger narrow (no `aria.config.json` yet,
  an `agents.config.json` to adopt, or the owner typing the command).
- Accepted risk (S0019-PLAN-26): `agents.config.json` feeds the proposal
  but is not a governance path in `lib/impact.mjs`; the owner still sees
  `changes` before Replace. Adding it is left to a later spec.
- Accepted risk (S0019-PLAN-29): `aria init --replace` and `aria cleanup
  --remove` write through Node, so the tool guard's path checks do not see
  what they write, and they are not on the guard's subagent lead-only list.
  During a run the barrier is `activeRuns` (R2.5, R4.5), which reads the
  runs of every worktree of the repository (S0019-PLAN-34). Adding both
  commands to the lead-only list in `hooks/tool-guard.mjs` is left to a
  later spec; the final review checks that `activeRuns` reads the git top
  level and treats an unknown state as active.
- Accepted risk (S0019-PLAN-16): the permission prompt of R5.5 and R6.7 is
  not guaranteed. Auto mode or an allow rule such as `Bash(node:*)` skips
  it, and the skill's Remove/Cancel question is enforced by the skill text,
  not by code. Cleanup's real safety net is that it deletes only tracked,
  unmodified files (`git restore` brings them back) and refuses while a run
  is active; without a run the main session could delete those files
  directly anyway.

## 6. Open questions

- None. Cleanup is both a step of setup (R5.3) and its own skill (R6), by the owner's decision of 2026-12-14.
