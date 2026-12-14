# Tasks: case-insensitive path checks and lead-plan visibility

**Spec ID:** 0017
**Status:** Implemented (R1.1 to R6.3, v0.2.11); the R1.1 end-to-end check on APFS is pending until the 0.2.11 plugin is installed

## Tasks

- [x] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R6.3

  Write the tests in the files listed in `design.md` §5, with the R1
  cases listed there. Fixture configs and specs are built at run time
  in an `mkdtemp` directory, as the existing tests in those files do.

  - R1.5: with no task running and a subagent payload (`agent_id`
    set), Write to `.ARIA/runs/x/manifest.json` and the Bash command
    `echo x > .ARIA/runs/x/events.jsonl` are denied as run state; the
    lower-case spellings stay denied.
  - R1.7: in a fixture whose common dir has no `.git` component (a
    bare repository, or a worktree created with `--separate-git-dir`,
    such as `<tmp>/proj.git`), a Write to the registry with the common
    dir's name in another case (`<tmp>/PROJ.git/<registry>/x`) and to
    `<tmp>/proj.git/WORKTREES/wt/GITDIR` are denied with the registry
    and pointer reasons.

  - R2.1 and R2.5: `CLAUDE.md`, `claude.md`, `Agents.md`,
    `Package.json`, `.GitHub/workflows/release.yml`,
    `.Claude/settings.json` are governance; `docs/claude.md` is not.
  - R2.2 and R2.3: a rule `["src/**", "!src/api/**"]` matches
    `SRC/app/x` and `src/API/x`, and does not match `src/api/x`.
  - R2.4: `.mcp.json`, `.husky/pre-commit`, `.gitignore`,
    `site/.gitignore`, `.gitattributes`, `.npmrc`, `.vscode/tasks.json`
    are governance; `.vscode/settings.json` is not.
  - R2.6 and R3.3: a plan workflow run (the harness
    `test/workflows.test.mjs` already uses) whose only task is a `lead`
    task on `.GitHub/workflows/x.yml` returns `high_impact: true` and
    runs the security step; an agents-only plan on `docs/x.md` stays
    low impact.
  - R3.1: `aria run plan` JSON has `verification` on every task, equal
    to the task-meta list. R3.5: the digest of an agents-only fixture
    plan equals a constant you compute on `main` before T2.
  - R3.4: `skills/orchestrate/SKILL.md` step 4 mentions the tasks'
    verification commands (a `contracts` test, as spec 0016 did for its skill wording).
  - R4.1: agents `Lead`, `LEAD` and `lEaD` each fail to load, with the
    reserved-name problem at `agents.<name>`. R4.2: the schema rejects
    them; `leader` is accepted.
  - R6.3: `aria classify` with the repository's own `aria.config.json`
    requires `security` with rule `site-build` for each of
    `site/scripts/build.mjs`, `site/worker.mjs` and
    `site/test/worker.test.mjs`, and for `site/content/x.md` alone it
    recommends `security` (rule `site`) and requires nothing. This passes before T2 (the Lead adds the rules before
    the run); say so in the handoff.

  Record the red run in the handoff, listing the tests that pass before
  T2 and T3. Change no existing assertion.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/tool-guard.test.mjs
    - test/impact.test.mjs
    - test/workflows.test.mjs
    - test/run-cli.test.mjs
    - test/contracts.test.mjs
    - test/config.test.mjs
    - test/config-schema.test.mjs
  verification:
    - node --check test/tool-guard.test.mjs
    - node --check test/impact.test.mjs
    - node --check test/workflows.test.mjs
    - node --check test/run-cli.test.mjs
    - node --check test/contracts.test.mjs
    - node --check test/config.test.mjs
    - node --check test/config-schema.test.mjs
  ```

- [x] **T2** Fold paths in the guard, impact, config and schema; show verification in the plan (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R3.1, R3.2, R3.3, R3.5, R4.1, R4.2

  Follow `design.md` §1: `foldCase` in `lib/execution-graph.mjs`; the
  guard's sensitive, `.git`, registry and `settings.json` checks,
  the `inside`/`isPointer` tests of `protectedPathProblem` and
  `subagentRunStateProblem` in `hooks/tool-guard.mjs`; `GOVERNANCE_PATH_PATTERNS` and
  `fileMatchesRule` in `lib/impact.mjs`; `checkAgent` in
  `lib/config.mjs`; `propertyNames` in the schema; `verification` in
  the plan output of `lib/run-controller.mjs`; the task schema, prompt
  and `lead` high-impact rule in `workflows/aria-plan.js`. Leave
  `pathFitsTerritory`, `CONTROL_FILES` and the approval recording
  unchanged. Make T1's tests green without editing them. In the
  pre-dispatch `security` prompt of `workflows/aria-plan.js`, name
  `aria run plan <run> --json` (or the run's `plan.json`) as where the
  reviewer reads the tasks, paths and verification (SEC-0017-Q4).

  ```yaml task-meta
  id: T2
  depends_on: [T1, T3]
  allowed_paths:
    - lib/execution-graph.mjs
    - lib/impact.mjs
    - lib/config.mjs
    - lib/run-controller.mjs
    - hooks/tool-guard.mjs
    - workflows/aria-plan.js
    - schema/aria.config.schema.json
  verification:
    - npm test
  ```

- [x] **T3** Orchestrate skill: show the verification when presenting the plan (`content`) → R3.4

  In `skills/orchestrate/SKILL.md` step 4, add one sentence: when the
  Lead presents the plan, it lists each task's verification commands
  next to its owner and paths, before the approval question, and that
  it reads them itself from `aria run plan <run-id> --json` (or the
  run's `plan.json`), not from the workflow's relayed `plan.tasks`.
  It checks the task owners there too: if any owner folds to `lead` and
  no `security` pre-review ran, it requests one before the approval
  question. Also say that a plan with a `lead` task always
  gets the `security` pre-review. Change nothing else.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - skills/orchestrate/SKILL.md
  verification:
    - node --test test/contracts.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Escape the printable-ASCII test strings of spec 0016 (`test`) → R5.1

  In the spec 0016 printable-ASCII block of `test/validate.test.mjs`, rewrite each
  non-ASCII character of `NON_ASCII_PATHS` as its `\u` escape
  (`ſ`, `K`, ` `, `é`, `́`), keeping the same
  strings and comments. Use the Edit tool, writing each escape as
  literal text (a backslash, `u`, four hex digits); the tool guard
  denies `node -e`, node on stdin and interpreter heredocs. Check with
  `grep -nP '[^\x00-\x7F]'` that the block (from its opening comment
  to the end of `NON_ASCII_PATHS`) holds no byte outside ASCII, and
  that `NON_ASCII_PATHS` still has its 7 entries. Other tests in the
  file use `→` and `–` on purpose; leave them. Change nothing else.

  ```yaml task-meta
  id: T4
  depends_on: []
  allowed_paths:
    - test/validate.test.mjs
  verification:
    - node --test test/validate.test.mjs
  ```

- [x] **T5** Close-out: rerun the suite and write the CHANGELOG (`content`) → R5.1

  Run `npm test` and `node bin/aria.mjs validate contracts`, and report
  the counts in the handoff; the Lead records them in this file's Done
  criteria after `aria run close`. This task never writes this spec's
  files: the guard and `accept` read `tasks.md` live during the run
  (#102, SEC-0017-Q1). Add the `## Unreleased`
  entries to `CHANGELOG.md` (one line each for #100, #101, #103,
  #104). Do not bump the version: the Lead does that after
  `aria run close` (`CLAUDE.md`).

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths:
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Lead checks before accepting

- T1: the red run fails on R1 to R4 assertions; the R6.3 test and R5's
  existing block pass. `git diff -U0` of the seven test files only adds
  lines: no existing line is removed or changed, unless the handoff
  justifies it (SEC-0017-Q2).
- T2: the `hooks/tool-guard.mjs` diff touches only `SENSITIVE_WRITE`,
  `RUN_STATE`, `subagentRunStateProblem`, the `.git` and registry
  check, the `inside`/`isPointer` tests of `protectedPathProblem`, the
  `settings.json` check and the Bash directory check. The
  `lib/run-controller.mjs` diff only adds `verification` to the plan
  output's task mapping, with no change to the digest or approval
  recording code. The `workflows/aria-plan.js` diff only adds
  `verification` to the task schema and prompt field list, ORs the
  `lead`-owner term into `highImpact`, and names the plan source in the
  security prompt. Any other change to these two
  files also goes back to `security` before accept. `pathFitsTerritory` and
  `CONTROL_FILES` are unchanged. `fileMatchesRule` does not fold the
  exclusions. A non-empty diff under `hooks/` goes back to `security`
  before accept.
- T4: `sed -n '/Spec 0016 R2.10/,/^];/p' test/validate.test.mjs | grep -nP '[^\x00-\x7F]'`
  prints nothing; `NON_ASCII_PATHS` still has 7 entries, and their
  escaped code points are U+017F (three times), U+212A, U+00A0, U+00E9
  and U+0301; the Kelvin case is `\u212A`, not an ASCII `K`.
  `git diff -U0 -- test/validate.test.mjs` changes lines only inside
  the `NON_ASCII_PATHS` block, and no assertion line.
- T4 accepted risk (SEC-0017-Q3): its verification runs the file it
  edits; the T4 checks above are what cover it.
- T1: every R1.5 case (Write and Bash to `.ARIA/runs/...`, `agent_id`
  set, no task running) and both R1.7 cases are present.

## Manual/external verification

- R6.1, R6.2: the Lead, outside the run, adds the `site-build` and
  `site` impact rules of `design.md` §1 to `aria.config.json`, has
  `security` review that diff, and commits them on this branch
  **before** `aria run plan`. The config is
  the run's governance: a change after the plan voids the approval.
  `aria classify` over `site/scripts/build.mjs` then requires
  `security` (rule `site-build`), which T1's R6.3 test proves.
- Pre-dispatch security review of the first plan (run
  `20261213T234335Z-482b9e`, cancelled): SEC-0017-P1 (High, run state
  case variants) and P2 to P5 (Medium/Low) are folded into this spec
  (R1.5, R3.4, R6.1, R6.3, T2, T4).
- R1.1 on a real case-insensitive disk, after release: with the new
  plugin, the Lead runs a `lead` task on `certs/**` in a scratch repo
  on APFS and checks that a Write to `certs/KEY.PEM` is denied.

## Owner decisions during the run

- T2 attempt 1 failed T1's `NotebookEdit of a key` test: the blanket
  NotebookEdit denial fired before the sensitive-set check, so the
  reason did not name the path (R1.1). The owner chose to fix the guard:
  a NotebookEdit whose folded path is sensitive is denied with the
  sensitive-set reason before the blanket denial. That line is outside
  the T2 Lead check's list; `security` reviewed it (SEC-0017-F3: it only
  denies).

## Accepted risks (final review, run 20261214T001952Z-a70c10)

- SEC-0017-F1 / T2-L2 (Low): the `handoffs` exception of `RUN_STATE` is
  tested folded, so with no task running a subagent may write
  `.aria/HANDOFFS/x` or `.aria/handoff\u017F/x`. On a case-insensitive disk
  that is the handoffs directory; on a case-sensitive one nothing reads
  it. During a task the territory check still refuses it.
- SEC-0017-F2 / T2-L1 (Low): the guard folds the `.claude/settings.json`
  territory lookup, while the controller's planned-edit tolerance
  (`lib/run-controller.mjs`) compares it exactly. Reachable only through
  a governance-reviewed config; it fails closed (the approval is voided).
- T2-L3 (Low): `toUpperCase().toLowerCase()` folds Greek sigma by
  position, so a future non-ASCII impact rule next to `*` could miss a
  file. No rule has a non-ASCII character today.
- SEC-0017-R2 / F4 (Low): the `lead` high-impact term reads the
  controller's relayed `plan.tasks`; the orchestrate skill's step 4 check
  is the backstop.
- Config review L1 (Low): `site/src/styles.css` and content Markdown are
  inlined as raw markup; they stay recommended.
- Out of scope, follow-ups proposed: NTFS/Win32 aliases (SEC-0017-D5),
  `assets/brand/**` and the root `.nvmrc` matching no rule (config
  review L2), the four Low items above.

## Done criteria

- [x] `npm test` green (729 of 729; `validate contracts` 24 files, 0
  findings).
- [ ] Every R#.# verified by `npm test`, or by the manual check above. Open: every R#.# passes `npm test`; the R1.1 manual end-to-end check on APFS waits for the 0.2.11 release.
- [x] `security` reviewed the plan before dispatch and the change
  before done (`hooks/**`, `lib/**`, `workflows/**`, `schema/**`,
  `skills/**`); nothing Critical or High at close.
- [x] After `aria run close`: `aria usage` table in the pull request,
  version bumped and CHANGELOG section moved (`CLAUDE.md`), `Status:`
  updated in the three files.
- [x] The pull request says `Fixes #100`, `Fixes #101`, `Fixes #103`,
  `Fixes #104` (they close on merge).
- [x] The draft pull request marked ready for review.
