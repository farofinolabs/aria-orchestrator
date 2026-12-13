# Tasks: `lead` as a task owner

**Spec ID:** 0016
**Status:** Implemented (R1.1 to R5.3, v0.2.10); the R1.1 end-to-end check in a scratch repo is pending until the 0.2.10 plugin is installed

- [x] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.1, R3.2, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.2, R5.3 — landed in 07acfe8, accepted in run 20261213T015901Z-0828bd

  Write the tests in the files listed in `design.md` §5. Fixture specs
  and configs are built at run time in an `mkdtemp` directory, as the
  existing tests in those files do. R2.3 covers an overlap with a
  positive pattern, a `lead` path inside an agent's exclusion
  (allowed), and the prefix collision of R2.7 (`!docs/CODEOWNERS` with
  `docs/CODEOWNERS.bak` and `docs/CODEOWNERS/**`, refused). R2.3 and R2.4
  cover case variants: `.ARIA/**`, `.GIT/hooks/**`, `Aria.config.json`,
  `Node_modules/**` and `LIB/**` against `engine`. R2.4 covers each entry
  of the sensitive set, each value of `CONTROL_FILES`, `certs/*.pem` and
  a bare `**`, with the set written literally in the test, never read
  from the constant T3 defines (SEC-0016-D4). R2.5 also covers `.aria./**`,
  `.git /hooks/**` and `a:b`. R2.5 covers `/x`, `./x`, `a//b`, `a/./b`, `a/../b` and
  `a\\b`. R4.5 sends a payload with `agent_id` and `agent_type` `lead`,
  then `aria-orchestrator:lead`, while a `lead` task runs, and expects
  the write inside its `allowed_paths` denied. R4.6 edits a running
  `lead` task's task-meta to `lib/**` and expects the main session's
  write there denied. R1.4 fixes the digest of an agents-only fixture plan as a
  constant computed on the current `main`, before T2.

  R4.1 to R4.4 already hold once a `lead` run can exist. Their tests
  create the run through the code path that T3 opens, so they fail
  before T2 only on run creation. Say so in the handoff. Record the red
  run in the handoff, listing the tests that pass before T2 and T3.
  (SEC-0016-P7: it is T3, not T2, that opens run creation for `lead`.)

  This task's change is committed (07acfe8). Confirm that the tree holds
  it and hand off with no change if nothing is missing. Do not rewrite
  or recompute an existing assertion or constant (SEC-0016-T2).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/validate.test.mjs
    - test/run-state.test.mjs
    - test/config.test.mjs
    - test/config-schema.test.mjs
    - test/tool-guard.test.mjs
    - test/run-cli.test.mjs
    - test/contracts.test.mjs
  verification:
    - node --check test/validate.test.mjs
    - node --check test/run-state.test.mjs
    - node --check test/config.test.mjs
    - node --check test/config-schema.test.mjs
    - node --check test/tool-guard.test.mjs
    - node --check test/run-cli.test.mjs
    - node --check test/contracts.test.mjs
  ```

- [x] **T2** Skill wording for `lead` (`content`) → R5.1, R5.2, R5.3 — landed in 07acfe8, accepted in run 20261213T015901Z-0828bd

  - `skills/spec/SKILL.md`, the `tasks.md` section: the owner bullet and
    the `task-meta` bullet, as R5.1 and R5.3 say. Change nothing else in the
    file.
  - `skills/orchestrate/SKILL.md`, the steps 5–10 row of the table, as
    R5.2 says. Change nothing else in the file.
  - `CHANGELOG.md`: a `### Fixed` entry under `## Unreleased` naming #82.

  This task's change is committed (07acfe8). Confirm that the tree holds
  it and hand off with no change if nothing is missing. Do not rewrite
  or recompute an existing assertion or constant (SEC-0016-T2).

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - skills/spec/SKILL.md
    - skills/orchestrate/SKILL.md
    - CHANGELOG.md
  verification:
    - node --test test/contracts.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T3** Accept `lead` in the graph and reserve the name (`engine`) → R1.1, R1.2, R1.3, R1.4, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.1, R3.2, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6 — landed in d76003b, accepted in run 20261213T015901Z-0828bd

  As in `design.md` §1. Make T1's tests green without editing them. A
  test that looks wrong goes back to `test`. In `hooks/tool-guard.mjs`
  change only `actorOf` (R4.5) and the node filter in `actorTerritory`
  (R4.6).

  T3's implementation is committed (d76003b). Confirm that the tree
  holds it, check it against this task and the Lead checks, and hand
  off with no change if nothing is missing. Do not apply any patch from
  `.aria/handoffs/` (SEC-0016-R4, S1). Do not touch `acceptCommand` or
  `workflows/`. T3 depends on T9 so that its `npm test` is the full-suite
  gate after every change to `lib/` (SEC-0016-S2).

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2, T4, T6, T9]
  allowed_paths:
    - lib/execution-graph.mjs
    - lib/validate.mjs
    - lib/run-state.mjs
    - lib/config.mjs
    - hooks/tool-guard.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/validate.test.mjs test/run-state.test.mjs test/config.test.mjs test/config-schema.test.mjs test/tool-guard.test.mjs test/run-cli.test.mjs
    - npm test
  ```

- [x] **T4** Align the two R4.3 accept assertions with `aria run accept`'s findings (`test`) → R4.3 — landed in d76003b, accepted in run 20261213T015901Z-0828bd

  Run `20261210T223728Z-24773d` blocked here. Two tests in
  `test/run-cli.test.mjs` call `aria run accept` but expect the wording
  of `aria validate handoff` (`handoffOwnershipFindings` in
  `lib/validate.mjs`). Change only these two regexes:

  - "a handoff that names a changed file outside the lead task's paths
    is refused": match
    `change outside the allowed_paths of T1: src/lib/extra.txt`.
  - "the handoff of a lead task must come from agent lead": match
    `handoff.agent "backend" differs from the owner "lead"`.

  Both texts come from `lib/run-controller.mjs` and `lib/run-evidence.mjs`,
  are the same for every owner, and are not changed by this spec. Change
  nothing else in the file.

  This task's change is committed (d76003b). Confirm that the tree holds
  it and hand off with no change if nothing is missing. Do not rewrite
  or recompute an existing assertion or constant (SEC-0016-T2).

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - test/run-cli.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
  ```

- [x] **T5** Tests for glob forms that reach the config or a sensitive name (`test`) → R2.8, R2.9 — landed in 223fe0a, accepted in run 20261213T015901Z-0828bd

  The final security review of run `20261211T114838Z-aa91fd` found two
  gaps in the sensitive-set rule, now R2.8 and R2.9 (SEC-0016-F1, F2). Add failing tests to
  `test/validate.test.mjs` and `test/run-cli.test.mjs` only:

  - SEC-0016-F1: a `lead` path whose glob can match `aria.config.json`
    is refused by `aria validate graph` and by `aria run plan`: `aria**`,
    `aria.config.json**`, `ARIA**`, `Aria.Config.**`. `aria.config.json.md`
    and `ariadne/**` stay accepted.
  - SEC-0016-F2: a segment holding `**` is refused when the text before
    `**`, case-folded, could start `.env` or `.dev.vars`, or could end a
    `.pem` name: `.e**`, `.E**`, `.dev**`, `app/.en**`, `key.pe**`,
    `KEY.PE**`, `certs/key.p**`. `.github/**`, `.eslintrc**` and
    `docs/**` stay accepted.

  Record the red run in the handoff. Change no existing test.

  This task's change is committed (223fe0a). Confirm that the tree holds
  it and hand off with no change if nothing is missing. Do not rewrite
  or recompute an existing assertion or constant (SEC-0016-T2).

  ```yaml task-meta
  id: T5
  depends_on: [T1, T4]
  allowed_paths:
    - test/validate.test.mjs
    - test/run-cli.test.mjs
  verification:
    - node --check test/validate.test.mjs
    - node --check test/run-cli.test.mjs
  ```

- [x] **T6** Glob-aware config and segment checks (`engine`) → R2.8, R2.9 — landed in 565a5a4, accepted in run 20261213T015901Z-0828bd

  In `lib/execution-graph.mjs` only. Refuse a `lead` path when
  `path === CONFIG_FILE` or `pathFitsTerritory(CONFIG_FILE, [path])`,
  both case-folded (SEC-0016-F1). For a segment holding `**`, take the
  case-folded text before `**`. Refuse it when `.env` or `.dev.vars`
  starts with that text, or that text starts with one of them, or when
  that text ends with a prefix of `.pem` that begins with `.p`
  (SEC-0016-F2). `.eslintrc**` must stay accepted. Make T5's tests
  green without editing them.

  T6's implementation is committed (565a5a4). Confirm that the tree
  holds it, check it against this task, and hand off with no change if
  nothing is missing. Do not apply any patch from `.aria/handoffs/`
  (SEC-0016-R4, S1). T6 does not depend on T3 and does not run the
  whole suite: T3, which depends on T6 and T9, reruns `npm test` after
  them.

  ```yaml task-meta
  id: T6
  depends_on: [T5, T7]
  allowed_paths:
    - lib/execution-graph.mjs
  verification:
    - node --test test/validate.test.mjs test/run-cli.test.mjs
  ```

- [x] **T7** Read the refused path from `run create`'s JSON, not the raw text (`test`) → R2.9 — landed in dd2d091, accepted in run 20261213T015901Z-0828bd

  Run `20261211T134213Z-6ce13e` stopped here. The R2.9 refusal tests in
  `test/run-cli.test.mjs` look for `"<path>"` in stdout, but the output
  is JSON, where the quotes are escaped (`\"aria**\"`). Parse stdout and
  assert that some entry of `problems` includes the path, quoted as the
  graph check writes it (`lead path "aria**"`). Change nothing else in
  the file.

  This task's change is committed (dd2d091). Confirm that the tree holds
  it and hand off with no change if nothing is missing. Do not rewrite
  or recompute an existing assertion or constant (SEC-0016-T2).

  ```yaml task-meta
  id: T7
  depends_on: [T5]
  allowed_paths:
    - test/run-cli.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
  ```

- [x] **T8** Tests for lead paths outside printable ASCII (`test`) → R2.10, R2.11 — landed in 36ed4e9, accepted in run 20261213T015901Z-0828bd

  The final security review of run `20261211T223748Z-8ab45f` found that
  a `lead` path written with `\u017F` (U+017F) passes every check and, on
  APFS, opens the ASCII name (SEC-0016-R1). Add failing tests to
  `test/validate.test.mjs` and `test/run-cli.test.mjs` only. Write each
  non-ASCII character as a `\u` escape in the source.

  - `aria validate graph` (through `graphFindings`) refuses each of these
    with a finding that names the task and the path:
    `aria.config.j\u017Fon`, `te\u017Ft/**`, `site/.dev.var\u017F`,
    `\u212Aeys/x` (Kelvin sign), `a\u00A0b/x` (no-break space),
    `caf\u00E9/x` and `e\u0301/x` (a combining accent).
  - `.github/workflows/ci.yml` and `scripts/release.sh` stay accepted.
  - `aria run plan` (`run create`, R2.11) refuses `aria.config.j\u017Fon`
    and `te\u017Ft/**`. Parse stdout as JSON, as T7 does, and assert that
    some entry of `problems` includes the path.

  Record the red run in the handoff. Change no existing test.

  ```yaml task-meta
  id: T8
  depends_on: [T6, T7]
  allowed_paths:
    - test/validate.test.mjs
    - test/run-cli.test.mjs
  verification:
    - node --check test/validate.test.mjs
    - node --check test/run-cli.test.mjs
  ```

- [x] **T9** Refuse lead paths outside printable ASCII (`engine`) → R2.10, R2.11 — landed in 36ed4e9, accepted in run 20261213T015901Z-0828bd

  In `lib/execution-graph.mjs` only. Refuse a `lead` path that holds any
  character outside U+0020 to U+007E, before the overlap and sensitive
  checks, with the message
  `<task>: lead path "<path>" holds a character outside printable ASCII`
  (`design.md` §1). Run the check on the original path, before any
  case folding: the Kelvin sign U+212A lower-cases to ASCII `k`, so a
  check on the folded path would miss it (SEC-0016-S3). Change only
  `leadTaskProblems` (SEC-0016-S4). `run plan` already reports every graph problem, so
  R2.11 needs no change outside this file. Do not start from a patch
  kept in `.aria/handoffs/` (SEC-0016-R4). Make T8's tests green without
  editing them.

  ```yaml task-meta
  id: T9
  depends_on: [T8]
  allowed_paths:
    - lib/execution-graph.mjs
  verification:
    - node --test test/validate.test.mjs test/run-cli.test.mjs
  ```

## Lead checks before accepting

- T1, T2, T4, T5, T7 (SEC-0016-T2): each delta is empty, and
  `AGENTS_ONLY_DIGEST` in `test/run-state.test.mjs` equals its value at
  07acfe8.
- T3 (SEC-0016-T4): in this run the delta is empty. A non-empty delta
  under `hooks/` or `lib/run-state.mjs` goes back to `security` before
  accept.
- T3 (SEC-0016-D3): the `hooks/tool-guard.mjs` diff is limited to
  `actorOf` and the node filter in `actorTerritory`; the `lib/run-state.mjs`
  diff to `planContract` and `graphProblems`; the `lib/config.mjs` diff
  to `checkAgent`. `CONTROL_FILES`, the approval recording and the
  sensitive snapshot are unchanged, and `workflows/` and `acceptCommand`
  are untouched, and `planContract` adds `owner_problems` only when the
  list is not empty.
- T8 (SEC-0016-S3): the Kelvin case in the source is the escape
  `\u212A`, not an ASCII `K`, and the red run fails on the R2.10 and
  R2.11 assertions.
- T9 (SEC-0016-S4): the diff is limited to `leadTaskProblems` in
  `lib/execution-graph.mjs`, and the ASCII check reads the unfolded
  path.

## Manual/external verification

- R1.1 end to end, after release: in a scratch repo with the new
  plugin, a spec with a `lead` task on `.github/**` passes
  `aria validate graph`. The Lead does this after the plugin pin is
  bumped (outside this run, which uses the pinned earlier plugin).

## Done criteria

- [x] `npm test` green (700 of 700 after merging main).
- [ ] Every R#.# verified by `npm test`, or by the manual check above. Open: every R#.# passes `npm test`; the R1.1 manual end-to-end check waits for the 0.2.10 release.
- [x] `security` reviewed the plan before dispatch and the change before
  done (`lib/**`, `hooks/**`, `schema/**`, `skills/**`).
- [x] Follow-up issue opened (#100) for the case-sensitive `SENSITIVE_WRITE`
  and `.git` checks of the tool guard (SEC-0016-P2).
- [x] Follow-up issue opened (#101) for an impact rule on `site/**`
  (SEC-0016-D7).
- [x] Follow-up issue opened (#102) to read a running `lead` task's
  `allowed_paths` from the approved plan, not from `tasks.md`
  (SEC-0016-T5, accepted risk until then).
- [x] After `aria run close`: `aria usage` table in the pull request,
  version bumped and CHANGELOG section written (`CLAUDE.md`), `Status:`
  updated in the three files.
- [ ] Issue #82 closed by the pull request. Open: PR #92 says `Fixes #82`, so it closes on merge.
- [x] The draft pull request marked ready for review.
