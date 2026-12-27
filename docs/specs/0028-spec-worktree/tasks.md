# Tasks: a new spec goes in a new worktree

**Spec ID:** 0028
**Status:** Implemented (run 20261227T142346Z-9b025c, commits a4a349a, 9813822; release 0.2.23); every R#.# verified by npm test (1689/1689 after merging 0.2.22). Known issues (final security review, all Low): S1, an apostrophe in a comment hides `aria spec worktree` from the subagent rule, a flaw the older `ariaSubcommands` rules share; S2, `env bash -c 'aria spec worktree …'` passes for a subagent while no task runs; S3 to S5, reader limits listed in design.md section 7; S6, an interrupted `aria spec worktree` can leave its branch behind, so its number counts as used (not reproduced). Deviation: R4.3's rule is in `AGENTS.md`, which `CLAUDE.md` imports, because 0.2.22 moved the repository's rules there; T1 wrote it in `CLAUDE.md` and the merge moved it.

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [x] **T1** Write the rule in `CLAUDE.md` (`lead`) → R4.3

  Add a section `## A new spec during a run goes in a new worktree (spec
  0028)`: while a run is unfinished in a checkout, never `git switch` or
  `git checkout` a branch there, nor create another spec's directory;
  run `aria spec next`, then `aria spec worktree <NNNN-slug>`, and write
  the spec from a session opened in the printed path (this session's guard
  denies a write outside its checkout while a task runs).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - CLAUDE.md
  verification:
    - node bin/aria.mjs validate contracts
  ```

- [x] **T2** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4

  Create three files on `test/helpers/workspace.mjs` and
  `test/helpers/run-cli.mjs`: `test/spec-worktree-guard.test.mjs` (R1),
  `test/spec-worktree-cli.test.mjs` (R2, R3) and
  `test/spec-worktree-docs.test.mjs` (R4):
  - **R1:** every row of the R1 table, through `hooks/tool-guard.mjs` with
    a main-session payload (no `agent_id`), built as
    `test/tool-guard.test.mjs` builds its run fixtures; R1.7 with the run
    in a second `git worktree` of the fixture repo; R1.8 with
    `Docs/Specs/0001-x/a.md` allowed, and `docs/specs/0002-y/a.md` and
    `Docs/Specs/0002-y/a.md` denied. Also denied: `git checkout -b x --`,
    `git --git-dir=.git switch main`, `/usr/bin/git switch main`,
    `A=1 git switch main` and `(git switch main)`. R1.6's reason names
    `.aria/runs/<run-id>`; R1.10's names `aria.config.json`, and with the config invalid
    `ls 2>/dev/null` is not denied; every R1.1 and
    R1.2 denial's contains the run id and `aria spec worktree`.
    R1.9 with a subagent payload (`agent_id`, and `agent_type` of a writer
    and of the `controller`), with and without a running task, for
    `aria spec worktree`, `node bin/aria.mjs spec worktree` and
    `env aria spec worktree`; `aria spec next` not denied by that rule.
  - **R2:** in a fixture repo with a bare `origin`: the created path,
    branch and base; `--base`; no `origin/main` → `main`; neither → exit 1;
    `0028-Bad_Name`, a used number, an existing directory → exit 1 with
    `git worktree list` unchanged; `--json` keys; no spec directory in the
    new worktree; the shared `.git/config` byte-identical before and after,
    from `origin/main` and with `--base origin/<branch>` (R2.9). From a
    linked worktree, the new directory is still named after the main one
    (R2.1). `--base=--track`, `--base=--force` and an unknown ref → exit 1,
    no branch, no worktree (R2.2). A `worktree add` that fails late (a
    registered worktree whose directory was deleted) → exit 1 and no
    `spec-NNNN-slug` branch left (R2.10). `--root` at another repository →
    exit 1 (R2.11).
  - **R3:** every row of the R3 table; a `20260101-notes` directory uses no
    number (R3.2).
  - **R4.1 to R4.4:** the skills, README and `CLAUDE.md` name
    `aria spec worktree` (and `CLAUDE.md` cites spec 0028), as
    `test/spec-skill.test.mjs` checks text. R4.3 already passes after T1.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - test/spec-worktree-guard.test.mjs
    - test/spec-worktree-cli.test.mjs
    - test/spec-worktree-docs.test.mjs
  expect_red:
    - node --test test/spec-worktree-guard.test.mjs
    - node --test test/spec-worktree-cli.test.mjs
    - node --test test/spec-worktree-docs.test.mjs
  verification:
    - node --check test/spec-worktree-guard.test.mjs
    - node --check test/spec-worktree-cli.test.mjs
    - node --check test/spec-worktree-docs.test.mjs
  ```

- [x] **T3** `aria spec next` and `aria spec worktree` (`engine`) → R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R3.1, R3.2, R3.3

  As in design.md §5.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - lib/spec-worktree.mjs
    - lib/run-state.mjs
    - bin/aria.mjs
  verification:
    - node --test test/spec-worktree-cli.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/run-state.test.mjs
  ```

- [x] **T4** The guard rule (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10

  As in design.md §3 and §4. T4 depends on T3 because both edit
  `lib/run-state.mjs`.

  ```yaml task-meta
  id: T4
  depends_on: [T3]
  allowed_paths:
    - lib/run-state.mjs
    - hooks/tool-guard.mjs
  verification:
    - node --test test/spec-worktree-guard.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/hooks-wiring.test.mjs
  ```

- [x] **T5** The rule in the skills, README and CHANGELOG (`content`) → R4.1, R4.2, R4.3, R4.4

  `skills/spec/SKILL.md`: a section "Where a new spec is written" before
  "Numbering and status", and `aria spec next` in "Numbering and status".
  `skills/orchestrate/SKILL.md`: one paragraph near "Cancelling a
  superseded run". Both say to write the spec from a session opened in the
  new worktree. README command table and `## Unreleased`.

  ```yaml task-meta
  id: T5
  depends_on: [T1, T3]
  allowed_paths:
    - skills/spec/SKILL.md
    - skills/orchestrate/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/spec-worktree-docs.test.mjs
    - node --test test/spec-skill.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T6** Final security review (`security`) → R1.1, R1.2, R1.6, R1.9, R1.10, R2.2, R2.4

  Read-only. Checks that the new rule only narrows the Lead (never allows
  what was denied before), that `createSpecWorktree` never passes a name or
  base through a shell, that an unreadable manifest closes, that a subagent
  cannot run `aria spec worktree`, and that an invalid config stays
  repairable.

  ```yaml task-meta
  id: T6
  depends_on: [T4, T5]
  allowed_paths: []
  verification:
    - npm test
  ```

- [x] **T7** Run the full suite on the integrated change (`test`) → R1.1, R1.6, R2.1, R3.3, R4.4

  ```yaml task-meta
  id: T7
  depends_on: [T6]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- `security` reviews the plan before dispatch: `plugin-guard-code` covers
  `hooks/**`, `lib/**`, `bin/**` and `skills/**`, and T1 is a `lead` task
  on an instruction file, so every later task depends on it.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [ ] The pull request marked ready for review.
