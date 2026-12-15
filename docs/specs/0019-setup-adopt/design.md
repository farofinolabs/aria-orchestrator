# Design: setup adopts an existing orchestration

**Spec ID:** 0019
**Status:** Implemented (R1.1 to R6.10, v0.2.13; run 20261215T121820Z-000174, 867/867 tests). Manual end-to-end check of R5/R6 not run; known issues S0019-FINAL-1, -2 and -4 open (tasks.md)

## 1. Approach

Two modules, one skill. Adoption extends `lib/init.mjs`, the module that
already owns the proposal and its safe write (specs 0005, 0010). Cleanup is
a new module, `lib/cleanup.mjs`, because it deletes files and its rules
read the plugin's own assets, which `init` never does.

**Adoption (R1).** In `bin/aria.mjs`'s `init`, the config source is
chosen in this order: `--from` (`source: "from"`), then
`<top>/agents.config.json` (`source: "agents.config.json"`), then
`inferConfig` (`source: "inferred"`). A new function in `lib/init.mjs`:

```js
// The proposal from an agents.config.json's parsed content (R1.1, R1.3, R1.4).
export function adoptConfig(imported) // → { config, warnings }
```

It copies `agents` and `impactRules`, drops an agent whose name folds to
`lead` (the same `foldCase` as `lib/config.mjs`) and every impact rule
naming it, drops unknown top-level keys and counts them, and fills
`$schema`, `version`, `locale: "en"` and `specs.dir: "specs"` as
`inferConfig` does. The result goes through `planInit` unchanged, so every
existing check (R1.6) and the redaction of `redactProblems` (R1.5) apply.
`planInit` gains an option `skipAgentFiles` for R1.7: with it, a missing
agent file becomes a warning in place of a `create`.

**Replacement (R2).** `planInit(root, config, warnings, { replace })`:

- With `aria.config.json` present, the plan reports it as `replace` and
  computes `changes` with a new `configChanges(current, proposed)`
  (`{ added, removed, changed, impactRules: { before, after, added,
  removed, changed } }`, rules keyed by their `rule` name).
- `configChanges` reports, for each changed agent or rule, every
  differing field with its `before` and `after`, and each added agent with
  its `mode`, `allowedPaths` and `defaultVerification` (R2.1). A write
  agent whose `allowedPaths` entry covers a governance path
  (`isGovernancePath`, tested on the entry's literal prefix and on the
  governance paths that exist in the tree) or `agents.config.json` adds a
  warning (R2.9).
- `--dry-run` never refuses for an existing config (R2.1). A write without
  `--replace` is refused (R2.2), and `--dry-run` with `--replace` exits 1
  (R2.7).
- The written content is `{ ...current, agents, impactRules }` with the
  current file's key order kept (R2.3). If the current file does not parse,
  the error names the file only (R2.4).
- Before writing, `activeRuns(root)` (new, in `lib/run-state.mjs`) lists
  every run directory under `.aria/runs/` of every worktree of the
  repository (`git worktree list --porcelain` through `hardenedGit`; a
  worktree whose directory is gone is skipped) whose manifest `state` is
  not in `FINISHED_STATES`. T3 extracts the inline
  `["cancelled", "failed", "ready_for_review"]` of the lock-holder check
  into one exported constant `FINISHED_STATES` used by both; that is the
  only change it makes to existing code in `lib/run-state.mjs`; any entry refuses (R2.5). A
  missing manifest or one that does not parse counts as active, so a broken
  run never lets a replace through. A `ready_for_review` run that later
  returns to `running` meets a changed config through its plan's
  governance digest, which covers `aria.config.json` and voids the
  approval.
- `writeInit` writes the config last (spec 0010 R2.1). For this one file
  it opens with `O_WRONLY | O_NOFOLLOW | O_NONBLOCK` (no `O_TRUNC`, so a
  FIFO never hangs and nothing is cut before the check) in place of the
  create-exclusive flag, then `fstat`s the handle and requires a regular
  file with `nlink === 1` whose `dev`/`ino` equal an `lstat` of the
  realpath-checked path, and only then `ftruncate`s and writes (R2.6). A
  hard link to a file outside the repository is refused.

**Cleanup (R3, R4).** `lib/cleanup.mjs` exports:

```js
export function cleanupCandidates(root, pluginRoot) // → { candidates, references, warnings }
export function removeCandidates(root, pluginRoot, ids, { remove, writeJson }) // → { removed, references }
```

`pluginRoot` is `resolve(dirname(fileURLToPath(import.meta.url)), "..")`
from `bin/aria.mjs`. The plugin's skill names are the directory names of
`<pluginRoot>/skills/`, its agent names the basenames of
`<pluginRoot>/agents/*.md`, its hook keys the `(event, matcher)` pairs of
`<pluginRoot>/hooks/hooks.json` (a missing `matcher` is `""`).

Candidate ids are opaque and shell-safe (R3.12): `<category>:` followed by
the first 12 hex digits of `sha256(category + "\0" + path + "\0" + blob)`,
where `blob` is the file's blob id from `git ls-files -s` (for a skill
directory, the sorted blob ids of its files), with `"\0" + event + "\0" +
matcher + "\0" + group + "\0" + hook + "\0" + command` appended for a hook.
An id therefore stops matching when the file or the hook changes between
the dry-run and `--remove` (a pull, a checkout, a reorder). They
are stable while the tree does not change, and they never carry a file
name or a matcher, so a Bash command built from them has nothing to
expand. `--remove` refuses an id that does not match
`^(hooks|skills|agents|workflows|scripts|other):[0-9a-f]{12}$` before it
looks anything up (R4.2). A candidate path with a character outside
`[A-Za-z0-9._/@+-]` is blocked as "unsafe file name" (R3.8). The rules are
applied in the order R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, and a path that
is already a candidate is not listed twice.

A hooks candidate is one command inside a matcher group, identified by
event, matcher, group index and hook index, so removing it never takes a
sibling command of the same group with it (R3.2, R4.3). Hooks are never
preselected (R3.2): an equal event and matcher says the
hook runs on the same calls, not that it enforces the same rule. Each
hooks candidate carries its `command`, which the text output and the
skill show. Scripts follow their hook and are not preselected either.

The protected-file test (R3.13) reuses `isGovernancePath` from
`lib/impact.mjs`, not a second list, and applies to scripts, workflows,
other and agents candidates alike. It exempts only what cleanup exists to
empty: scripts under `.claude/hooks/`, workflows under
`.claude/workflows/`, and agent files whose name is not a configured
agent. It adds `agents.config.json` (except as the R3.7 candidate),
`.claude/settings.local.json`, `.git/**`, `.aria/**`, configured agents'
files, every file under `.claude/skills/` and other candidates' paths.
Hooks candidates are outside that test by construction (R3.14): they are
blocked together when `.claude/settings.json` is untracked, modified,
staged, a symbolic link or hard-linked, so a rewrite followed by
`git restore` can never lose the owner's uncommitted edits. A path with a
`.` or `..` segment is an "unsafe file name" (R3.8): a hook argument such as
`$CLAUDE_PROJECT_DIR/.claude/settings.json` must never make that file
removable.

Script paths come from a hook command with one regular expression:
`\$\{?CLAUDE_PROJECT_DIR\}?/([^"'\s]+)`. A match that is not a regular file
inside the top level is ignored with a warning. The same expression runs
over the hook entries that are not candidates: a script one of them names
is blocked ("named by a kept hook: <Event> <matcher>", R3.3). For that
block, a kept hook names a script when its command contains the script's
top-level-relative path as a literal substring, so `"$CLAUDE_PROJECT_DIR"/x`
and `cd "$CLAUDE_PROJECT_DIR" && node x` count too; the regex is used
only to discover candidates, and that
entry is listed in `references` with path `.claude/settings.json` (R3.9).

Every git call goes through `hardenedGit` from `lib/run-evidence.mjs`
(hardened flags, no global or system config, `GIT_OPTIONAL_LOCKS=0`), so
the consumer's fsmonitor, hooks or filters never run (R4.10). Git state
comes from three read-only calls run once for the whole
listing: `git ls-files -v -z` (tracked, with the tag that marks
skip-worktree `S` and assume-unchanged lowercase entries, both blocked:
git diff never shows their local edits, and `git restore` cannot bring
them back), `git diff --name-only -z` (modified), `git diff --cached
--name-only -z` (staged). `blocked` is the
first reason that holds, in the order of R3.8. A skill directory is
walked with `readdirSync` and `lstatSync`, never following a link, and is
blocked when any entry is a symbolic link or a file that is not tracked
and unmodified, git-ignored files included (R4.4): git's listings alone
would miss ignored files that a recursive delete removes for good.

`references` (R3.9) uses `git grep -n -F -z` with one `-e <path>` per
candidate path, limited by `:(exclude,literal)<path>` pathspecs for the
candidates and `<specs.dir>`, so a `*` or `[` in a name is never read as a
glob. Output is parsed, never echoed raw.

`removeCandidates` re-runs `cleanupCandidates`, checks every id (R4.2),
`activeRuns` (R4.5) and the blocked state (R4.6) before the first removal,
then removes in the order hooks, others, scripts, workflows, agents,
skills. Hook removal parses `.claude/settings.json`, deletes the hooks by
index from the highest down, prunes groups left with no hook, empty event
arrays and an empty `hooks`, and
writes back with two-space indentation and a trailing newline (R4.3),
through the same open, `fstat`, `ftruncate` sequence as the config
replace (R4.9). It never calls git for writing (R4.7).

The text output passes every path, reason, command and warning through
`escapeControl` from `lib/terminal-text.mjs` (R3.11).

**CLI.** `aria init [--dry-run] [--from <file>] [--replace] [--json]` and
`aria cleanup [--dry-run] [--remove <id>...] [--json]`. `--dry-run` and
`--remove` are exclusive; `aria cleanup` with neither behaves as
`--dry-run`. `init --replace` and `cleanup --remove` call
`requireOwnCheckout`, so `--root` cannot aim them at another repository
(R2.8, R4.11). The `other` and `workflows` rules (R3.6) skip `.claude/agents/`,
`.claude/skills/` and paths inside a candidate directory, and require the
file to name a scripts candidate; neither is preselected.

**Skills (R5, R6).** A new `skills/cleanup/SKILL.md` holds the whole
cleanup dialogue: run `aria cleanup --dry-run --json`, stop with a pointer
to setup or a "nothing to remove" note, list the candidates by category,
ask one question per category (at most four questions per
`AskUserQuestion` call, so two calls for six categories), ask the final
Remove/Cancel question listing the ids, run `--remove`, then the restart
note. The skill single-quotes each id in the `--remove` command, offers
"Remove the preselected (N)" only when N > 0, shows each hook's
`command`, and uses a typed id only when the dry-run output lists it
(R6.4, R6.6). Its frontmatter sets `disable-model-invocation: true`
(R6.10). The final Remove question's description lists, for each id, its
category and path, and for a hook its event, matcher and command, all
copied from the dry-run output (R6.5). Both `aria init --json` and
`aria cleanup --json` print through `jsonText`, which escapes bidi and C1
controls (R3.11), and adoption refuses bidi controls in `allowedPaths`
and `defaultVerification` (R1.8). `skills/setup/SKILL.md` keeps its three steps and adds the `source`
line, the Replace/Adjust/Cancel question when the plan says `replace`, and
a step 4 that offers "Clean up now" or "Later" and, on "now", follows the
cleanup skill's steps, so the dialogue is written once. Neither
frontmatter has `allowed-tools`. `skills/help/SKILL.md` lists cleanup in
the Start group.

## 2. Interfaces and data

`aria init --dry-run --json` gains two fields: `source` and, when the
config exists, `changes`. `files[].action` gains `replace`.

```json
{ "ok": true, "source": "agents.config.json",
  "config": { "...": "..." },
  "files": [{ "path": "aria.config.json", "action": "replace" }],
  "changes": { "added": [{ "name": "backend", "mode": "write", "allowedPaths": ["src/server/**"], "defaultVerification": ["npm test"] }], "removed": ["code"], "changed": [],
               "impactRules": { "before": 0, "after": 5,
                 "added": ["backend-review"], "removed": [], "changed": [] } },
  "warnings": ["agent \"lead\" left out: \"lead\" is the main session (spec 0016)"] }
```

`aria cleanup --dry-run --json`:

```json
{ "ok": true,
  "candidates": [
    { "id": "hooks:3f9a0c21b7e4", "category": "hooks",
      "path": ".claude/settings.json",
      "command": "node \"$CLAUDE_PROJECT_DIR/scripts/old-guard.mjs\"",
      "reason": "same event and matcher as a plugin hook", "selected": false, "blocked": null },
    { "id": "agents:91c4e07d2a5b", "category": "agents", "path": ".claude/agents/code.md",
      "reason": "not an agent of aria.config.json", "selected": false, "blocked": "untracked" }
  ],
  "references": [{ "path": "package.json", "line": 12, "target": "scripts/agent-run.mjs" }],
  "warnings": [] }
```

## 3. Migrations and rollout

No stored data. The CLI change is additive: a repository with no
`agents.config.json` and no `aria.config.json` gets exactly the spec 0005
proposal (R1.2), and `aria init` without `--replace` still refuses to
overwrite. Cleanup is new and runs only on request. Rollback is a plugin
downgrade; files a cleanup removed come back with `git restore`.

## 4. Risks and alternatives considered

- **Deleting the owner's work.** Mitigated by the tracked-and-unmodified
  rule (R3.8, R4.4), the re-check before the first removal (R4.6), the
  per-category and final questions (R6.4, R6.5) and the permission prompt
  (R6.7). Rejected: moving files to an archive folder (leaves clutter the
  owner must still delete) and a report only (the owner asked for removal).
- **A name match removes a tailored project skill.** A local skill named
  like an agent of the config (`security`, `test`, `presenter` in
  bernardo-pet) is listed unselected (R3.4).
- **Replacing territories under a running task.** Refused while any run is
  not `cancelled`, `failed` or `ready_for_review` (R2.5, R4.5). A run that
  leaves `ready_for_review` again meets the changed config through its
  plan's governance digest (`lib/run-state.mjs`), which voids its approval.
- **`lib/run-state.mjs` and `bin/aria.mjs` in T3's and T4's paths.** T3
  only adds `activeRuns` and the extracted `FINISHED_STATES`; the final
  review checks that the diff to `lib/run-state.mjs` only adds code apart
  from replacing the inline literal with that constant (S0019-PLAN-17,
  S0019-PLAN-37), and that the diff to `bin/aria.mjs` only adds the
  source selection, `--replace`, the `cleanup` command and help lines,
  leaving `run approve`, `record-approval`, `cancel`, `requireOwnCheckout`
  and `gitTopLevel` unchanged (S0019-PLAN-30, S0019-PLAN-31).
- **Shell injection through ids.** Ids are opaque hex (R3.12), checked by
  format before lookup (R4.2), single-quoted by the skill (R6.6), and
  unsafe file names are blocked (R3.8).
- **Removing an owner's own policy hook.** Hooks are listed with their
  command and never preselected (R3.2); a script a kept hook still needs is
  blocked (R3.3).
- **Removing the old guard leaves a gap.** The plugin's hooks are active
  once the plugin is enabled, which setup requires; removal only takes
  effect after restart (R6.8), when the plugin's hooks load.
- **Field-by-field merge** was rejected by the owner: it keeps generic
  agents such as `code` next to the imported ones.
- **`git rm`** was rejected (R4.7): staging is the owner's step, and a
  plain delete keeps the change visible in `git status`.

## 5. Verification

| Requirement | Proof |
|---|---|
| R1.1–R1.8 | `test/init-cli.test.mjs`, fixtures with `agents.config.json` |
| R2.1–R2.9 | `test/init-cli.test.mjs`, fixtures with an existing config and a fake active run |
| R3.1–R3.14 | `test/cleanup-cli.test.mjs`, a git fixture holding the bernardo-pet shape |
| R4.1–R4.11 | `test/cleanup-cli.test.mjs` |
| R5.1–R5.5 | `test/setup-skill.test.mjs` (skill text) and a manual run in a scratch repository |
| R6.1–R6.10 | `test/cleanup-skill.test.mjs` (skill text), `test/help-skill.test.mjs`, and the same manual run |

**Fixture (cleanup).** A temporary git repository with: `aria.config.json`
(agents `backend`, `test`, `security`); `agents.config.json`;
`.claude/settings.json` with a `PreToolUse` `Bash` hook calling
`node "$CLAUDE_PROJECT_DIR/scripts/old-guard.mjs"` and a `Notification`
hook the plugin does not have; a `PreToolUse` `Bash` group holding two
commands (`old-guard.mjs` and `secret-scan.sh`), of which removing one
keeps the other; a `PreToolUse` `Write|Edit` hook (not a
candidate) that also calls `scripts/shared-guard.mjs`, which the `Bash`
hook names too; `scripts/old-guard.mjs`, `scripts/shared-guard.mjs`;
a hook whose matcher is `Write|Edit|MultiEdit|NotebookEdit|Bash|mcp__.*`;
`.claude/workflows/x$(touch pwned).js` naming a script (blocked as
unsafe); a git-ignored `.claude/skills/spec/.env`; `.claude/settings.json`
replaced by a symbolic link in one case;
`.claude/workflows/old-plan.js` naming `scripts/old-guard.mjs`;
`.claude/skills/spec/`, `.claude/skills/security/`, `.claude/skills/frontend/`;
`.claude/agents/controller.md`, `backend.md` (a configured agent that
names `scripts/old-guard.mjs`, never listed), `extra.md`; a file in
`.claude/skills/security/` naming that script (never listed on its own); `package.json`
naming `scripts/old-guard.mjs`. Committed, then one file modified and one
untracked file added, to cover R3.8. Every test runs the CLI with its working
directory set to a repository under `os.tmpdir()` (not `--root`), reads
the index digest before any `git --no-optional-locks status`, and asserts that this repository's tree is unchanged
after the suite.
