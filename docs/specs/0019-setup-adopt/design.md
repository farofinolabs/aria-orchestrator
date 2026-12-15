# Design: setup adopts an existing orchestration

**Spec ID:** 0019
**Status:** Draft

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
  (`{ added, removed, changed, impactRules: { before, after } }`).
- `--dry-run` never refuses for an existing config (R2.1). A write without
  `--replace` is refused (R2.2).
- The written content is `{ ...current, agents, impactRules }` with the
  current file's key order kept (R2.3). If the current file does not parse,
  the error names the file only (R2.4).
- Before writing, `activeRuns(root)` (new, in `lib/run-state.mjs`) lists
  every manifest under `.aria/runs/` whose `state` is not `closed` or
  `cancelled`; any entry refuses (R2.5). A manifest that does not parse
  counts as active, so a broken run never lets a replace through.
- `writeInit` writes the config last (spec 0010 R2.1) with
  `writeFileSync` in place of the create-exclusive flag for this one file,
  after re-checking it is a regular file inside the top level.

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

Candidate ids are stable strings: `hooks:<Event>:<matcher>:<index>` (index
of the entry in that event's array), `skills:<name>`, `agents:<name>`,
`workflows:<file>`, `scripts:<path>`, `other:<path>`. The rules are
applied in the order R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, and a path that
is already a candidate is not listed twice.

Script paths come from a hook command with one regular expression:
`\$\{?CLAUDE_PROJECT_DIR\}?/([^"'\s]+)`. A match that is not a regular file
inside the top level is ignored with a warning.

Git state comes from three read-only calls run once for the whole
listing: `git ls-files -z` (tracked), `git diff --name-only -z`
(modified), `git diff --cached --name-only -z` (staged). `blocked` is the
first reason that holds, in the order of R3.8. For a skill directory, the
directory is blocked when any file under it is blocked (R4.4).

`references` (R3.9) uses `git grep -n -F -z` with one `-e <path>` per
candidate path, limited by pathspecs that exclude the candidates and
`<specs.dir>`. Output is parsed, never echoed raw.

`removeCandidates` re-runs `cleanupCandidates`, checks every id (R4.2),
`activeRuns` (R4.5) and the blocked state (R4.6) before the first removal,
then removes in the order hooks, others, scripts, workflows, agents,
skills. Hook removal parses `.claude/settings.json`, deletes the entries by
index from the highest down, prunes empty arrays and an empty `hooks`, and
writes back with two-space indentation and a trailing newline (R4.3). It
never calls git for writing (R4.7).

**CLI.** `aria init [--dry-run] [--from <file>] [--replace] [--json]` and
`aria cleanup [--dry-run] [--remove <id>...] [--json]`. `--dry-run` and
`--remove` are exclusive; `aria cleanup` with neither behaves as
`--dry-run`.

**Skills (R5, R6).** A new `skills/cleanup/SKILL.md` holds the whole
cleanup dialogue: run `aria cleanup --dry-run --json`, stop with a pointer
to setup or a "nothing to remove" note, list the candidates by category,
ask one question per category (at most four questions per
`AskUserQuestion` call, so two calls for six categories), ask the final
Remove/Cancel question listing the ids, run `--remove`, then the restart
note. `skills/setup/SKILL.md` keeps its three steps and adds the `source`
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
  "changes": { "added": ["backend"], "removed": ["code"], "changed": [],
               "impactRules": { "before": 0, "after": 5 } },
  "warnings": ["agent \"lead\" left out: \"lead\" is the main session (spec 0016)"] }
```

`aria cleanup --dry-run --json`:

```json
{ "ok": true,
  "candidates": [
    { "id": "hooks:PreToolUse:Bash:1", "category": "hooks",
      "path": ".claude/settings.json",
      "reason": "same event and matcher as the plugin hook", "selected": true, "blocked": null },
    { "id": "agents:code", "category": "agents", "path": ".claude/agents/code.md",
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
  not closed or cancelled (R2.5, R4.5); spec 0018 SEC-0018-P2 already
  covers a config change mid-run.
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
| R1.1–R1.7 | `test/init-cli.test.mjs`, fixtures with `agents.config.json` |
| R2.1–R2.6 | `test/init-cli.test.mjs`, fixtures with an existing config and a fake active run |
| R3.1–R3.11 | `test/cleanup-cli.test.mjs`, a git fixture holding the bernardo-pet shape |
| R4.1–R4.8 | `test/cleanup-cli.test.mjs` |
| R5.1–R5.5 | `test/setup-skill.test.mjs` (skill text) and a manual run in a scratch repository |
| R6.1–R6.9 | `test/cleanup-skill.test.mjs` (skill text), `test/help-skill.test.mjs`, and the same manual run |

**Fixture (cleanup).** A temporary git repository with: `aria.config.json`
(agents `backend`, `test`, `security`); `agents.config.json`;
`.claude/settings.json` with a `PreToolUse` `Bash` hook calling
`node "$CLAUDE_PROJECT_DIR/scripts/old-guard.mjs"` and a `Notification`
hook the plugin does not have; `scripts/old-guard.mjs`;
`.claude/workflows/old-plan.js` naming `scripts/old-guard.mjs`;
`.claude/skills/spec/`, `.claude/skills/security/`, `.claude/skills/frontend/`;
`.claude/agents/controller.md`, `backend.md`, `extra.md`; `package.json`
naming `scripts/old-guard.mjs`. Committed, then one file modified and one
untracked file added, to cover R3.8.
