# Tasks: test layers for coding agents

**Spec ID:** 0020
**Status:** Implemented (R1.1 to R7.3, v0.2.15; run 20261222T115212Z-9c4d95, 990/990 tests). Manual end-to-end check of R4.2 to R4.7 not run; R6.20 for a task removed from an amended plan not tested on its own (same check as the create --carry case); known issues SEC-0020-FR1 (Medium) to FR5 open and accepted risk PD9 (tasks.md)

## Tasks

- [ ] **T1** Write the failing tests for the `tests` config and protected tests (`test`) → R6.1, R6.2, R6.3, R6.4, R6.5, R6.7, R6.8, R6.9, R6.10, R6.11, R6.12, R6.13, R6.14, R6.15, R2.2

  Add cases to `test/config.test.mjs` and `test/config-schema.test.mjs`
  (R6.1, R6.9: a valid `tests`; an unknown key under `tests`; a numeric
  `journeys`; a `protected` holding an empty string; R6.10: the reported
  and accepted patterns listed in `design.md` §5), to
  `test/spec-graph.test.mjs` (R6.2, R6.3: a `modifies_protected` entry
  outside `allowed_paths`, one matching no protected glob, one with `*`
  and one with `..`), and to `test/run-cli.test.mjs` with the accept cases
  of `design.md` §5 (R6.4, R6.5, R6.7, R6.8, R6.11), including a rename of an
  unprotected file into `e2e/` (listed in `protected_added`) and an exact
  `protected` entry `e2e` that still refuses a deleted `e2e/a.spec.ts`, and
  `modifies_protected` added to `tasks.md` after the click (the digest
  changes, accept refuses with `protected test changed: <path>`, and the
  next `start` refuses on the digest mismatch; a task without it keeps its
  digest). Also: R6.12, a task with `modifies_protected` and another write
  task cannot run at once, in either order; R6.13, `aria.config.json`
  edited during the task refuses accept; R6.14, `protected_added` is in the
  task's state after accept; R6.15, `tests.protected: ["E2E/**"]` still
  refuses a change to a tracked `e2e/a.spec.ts`, while a `modifies_protected`
  of `E2E/a.spec.ts` does not exempt it; R6.10 and R6.3, a `!e2e/**` entry is
  reported. The case for a change made through the shell writes
  the file with `child_process` inside the task, not with `fs`, to show
  that the tool used does not matter. Add to `test/templates.test.mjs` the
  `tests` key of the template config (R6.9) and the boundary example of
  the requirements template (R2.2). Every fixture is a git repository
  under `os.tmpdir()`. Record the red run in the handoff.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/config.test.mjs
    - test/config-schema.test.mjs
    - test/spec-graph.test.mjs
    - test/run-cli.test.mjs
    - test/templates.test.mjs
  verification:
    - node --check test/config.test.mjs
    - node --check test/config-schema.test.mjs
    - node --check test/spec-graph.test.mjs
    - node --check test/run-cli.test.mjs
    - node --check test/templates.test.mjs
  ```

- [ ] **T2** Write the failing tests for the skill and agent texts (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.3, R2.4, R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R6.6, R6.7, R6.11, R7.1, R7.2, R7.3

  Create `test/test-skill.test.mjs` (the `test` skill and `agents/test.md`),
  `test/spec-skill.test.mjs`, `test/journeys-skill.test.mjs` and
  `test/orchestrate-skill.test.mjs`. Add the journeys entry to
  `test/help-skill.test.mjs`. Follow `test/setup-skill.test.mjs`: assert
  headings and the phrases each criterion requires, never whole
  paragraphs, so that wording can still be edited. For R4.1, assert the
  frontmatter's `disable-model-invocation: true`; for R4.3, `multiSelect`;
  for R4.4, the refusal of a path outside the repository, of a non-`.md` path, of a control file, of a symbolic link (target or parent) and of an existing file without the registry heading; for R4.7, the
  runner config, auto-loaded setup files and helpers; for R6.11, that the
  orchestrate skill names `protected_added` in the pull request.
  Record the red run in the handoff.

  ```yaml task-meta
  id: T2
  depends_on: []
  allowed_paths:
    - test/test-skill.test.mjs
    - test/spec-skill.test.mjs
    - test/journeys-skill.test.mjs
    - test/orchestrate-skill.test.mjs
    - test/help-skill.test.mjs
  verification:
    - node --check test/test-skill.test.mjs
    - node --check test/spec-skill.test.mjs
    - node --check test/journeys-skill.test.mjs
    - node --check test/orchestrate-skill.test.mjs
    - node --check test/help-skill.test.mjs
  ```

- [ ] **T3** Add the `tests` config, `modifies_protected` and the protected-test check (`engine`) → R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10, R6.11, R6.12, R6.13, R6.14, R6.15, R4.9

  Per `design.md` §1 and §2: `tests` in `KNOWN_KEYS` and its validation
  (`lib/config.mjs`), the schema (`schema/aria.config.schema.json`),
  the R6.3 checks in `graphFindings` (`lib/validate.mjs`),
  `protectedChanges`, `protected_added` in the accept result and the
  category in `lib/run-controller.mjs`, `modifies_protected` in the plan
  node and `nodeDigest` (`lib/run-state.mjs`, only when declared) and in
  the `aria run plan --json` output, an exempted task running alone in
  `concurrencyConflicts` (R6.12), the governance digest check (R6.13),
  `protected_added` in the task state (R6.14), case folding for
  `tests.protected` (R6.15), and the pattern and path rules of R6.10
  and R6.3, reusing `unnormalisedPath` exported from
  `lib/execution-graph.mjs`. Add
  `journeys: { effort: "medium" }` to `SKILL_POLICY`
  (`lib/model-policy.mjs`). The templates' config is `content`'s (T4).

  ```yaml task-meta
  id: T3
  depends_on: [T1, T5, T8]
  allowed_paths:
    - lib/config.mjs
    - lib/validate.mjs
    - lib/run-controller.mjs
    - lib/model-policy.mjs
    - lib/execution-graph.mjs
    - lib/run-state.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/config.test.mjs test/config-schema.test.mjs test/spec-graph.test.mjs test/run-cli.test.mjs
    - node --test test/tool-guard.test.mjs test/validate.test.mjs test/contracts.test.mjs test/run-state.test.mjs test/cli.test.mjs test/e2e.test.mjs test/impact.test.mjs test/init-cli.test.mjs test/retro-cli.test.mjs test/cleanup-cli.test.mjs test/token-usage.test.mjs test/push-gate.test.mjs test/run-evidence.test.mjs test/question-hook.test.mjs test/hooks-wiring.test.mjs test/prompt-hook.test.mjs test/approval-flow.test.mjs test/status-cli.test.mjs test/loop.test.mjs test/workflows.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Write the test layers into the skills, agent and templates (`content`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R6.6, R6.7, R6.9, R6.11, R7.1, R7.2, R7.3

  Per `design.md` §1: rewrite `skills/test/SKILL.md` and `agents/test.md`;
  update `skills/spec/SKILL.md` and `templates/spec/requirements.md`;
  create `skills/journeys/SKILL.md`; add `protected_test` to the
  escalation list, `modifies_protected` to the plan shown for approval and
  `protected_added` to the pull request description in
  `skills/orchestrate/SKILL.md`; add `tests` to
  `templates/aria.config.json`; list the journeys skill in
  `skills/help/SKILL.md` and the README; add one `## Unreleased` line to
  `CHANGELOG.md`. Credit the article in the `test` skill as the Prove-It
  pattern is credited. Do not bump the version: the Lead does that after
  `aria run close` (`CLAUDE.md`).

  ```yaml task-meta
  id: T4
  depends_on: [T1, T2, T3, T6, T7, T8]
  allowed_paths:
    - skills/test/SKILL.md
    - skills/spec/SKILL.md
    - skills/journeys/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/help/SKILL.md
    - agents/test.md
    - templates/spec/requirements.md
    - templates/aria.config.json
    - README.md
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Fix two defects in T1's tests found by T3's first attempt (`test`) → R6.8, R6.9

  Run 20261221T011900Z-77b36a showed that T3's verification cannot pass
  with T1's tests as committed (`cdcbefa`):

  - `test/run-cli.test.mjs`, test "R6.8: with no tests key": the helper
    `startedProtected` destructures `{ tests = PROTECTED }`, so passing
    `tests: undefined` still protects `e2e/**`. Make the "no tests key"
    case really have no `tests` key (an `in` check, or an options object
    without the key).
  - `test/config-schema.test.mjs`, test "R6.9 (0020): the starter template
    carries the tests section": it reads `templates/aria.config.json`,
    which only T4 writes, so it is red until T4 and blocks T3. Move that
    assertion to `test/templates.test.mjs` (already T4's to turn green),
    and keep in `config-schema.test.mjs` only the schema and loader cases
    that do not read the template.

  Change nothing else. The handoff names each edited or removed assertion
  (PD8). Record the run of `node --test test/config-schema.test.mjs
  test/run-cli.test.mjs test/templates.test.mjs` before and after.

  ```yaml task-meta
  id: T5
  depends_on: [T1]
  allowed_paths:
    - test/run-cli.test.mjs
    - test/config-schema.test.mjs
    - test/templates.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
    - node --check test/config-schema.test.mjs
    - node --check test/templates.test.mjs
  ```

- [ ] **T6** Make the template schema test resolve `$ref` (`test`) → R6.9

  Run 20261221T132240Z-159187 showed that T4 cannot pass: in
  `test/templates.test.mjs`, the test "R6.9 (0020): the schema accepts the
  starter template's tests section" asserts
  `schema.properties.tests.properties.journeys.type === "string"`, but the
  schema (T3) declares `journeys` as `{ description, $ref:
  "#/$defs/journeysPath" }`, and the type, `minLength` and patterns live in
  `$defs.journeysPath`. Resolve a local `$ref` (`#/$defs/<name>`) before
  reading `type` and `minLength`, for `journeys` and for any other
  property that test reads the same way. Do not loosen what the test
  checks, and change nothing else. The handoff names each edited
  assertion (PD8). Record `node --test test/templates.test.mjs` before
  (red on this case and on the template cases T4 turns green) and after.

  ```yaml task-meta
  id: T6
  depends_on: [T1, T3, T5]
  allowed_paths:
    - test/templates.test.mjs
  verification:
    - node --check test/templates.test.mjs
  ```

- [ ] **T7** Write the failing tests for the final review's findings (`test`) → R6.16, R6.17, R6.19, R6.20

  Add to `test/run-cli.test.mjs`, in the style of the R6.12 cases:

  - R6.16 and R6.17, the scenario of SEC-0020-F1 (SEC-0020-PD-F3): task A,
    without an exemption, edits the protected `e2e/a.spec.ts` outside its
    territory and is refused; the exempted task T_x is refused at
    `start`; A retried without reverting is refused again with `protected
    test changed: e2e/a.spec.ts` (the path is not credited). A blocked
    task's retry cannot be accepted in the same run after an amended plan,
    because a retry keeps its first attempt's start tree and the
    amendment and approval events fall in its delta (run
    20261221T193222Z-7a09c1). So the case ends the way an owner does:
    cancel the run, revert the protected file, `create --carry` (R6.20
    lets it through once reverted), approve, A accepted, then T_x starts.
  - R6.16 by state: T_x is still refused at `start` after A's change is
    reverted, while A is `failed`; a read-only task (empty
    `allowed_paths`) that is `running` refuses T_x, and T_x `running`
    refuses the read-only task (PD-F2); a write task is refused while T_x
    holds a `failed` change.
  - R6.19: a `protected_test` refusal from `accept`, and one from `aria run
    fail --category protected_test`, each block the run at once.
  - R6.20: `aria run create` refuses, naming the path, when a protected
    file is changed in the working tree or is untracked; a task's first
    `start` refuses when a protected path differs from the run's base
    commit and no accepted exempted task of the run changed it; the same
    start is allowed when an accepted task that lists the path in
    `modifies_protected` changed it.

  Only add lines: change and delete no existing line (the Lead checks
  `git diff --numstat` shows 0 deleted lines, SEC-0020-PD-F8), except the
  lines of the cases T7 itself added in commit b7eaf46, which it may edit
  to fix the SEC-0020-F1 case above (the Lead checks `git diff b7eaf46~1`
  shows 0 deleted lines). Record the red run in the handoff: each new
  case fails on the code at `HEAD`.

  ```yaml task-meta
  id: T7
  depends_on: []
  allowed_paths:
    - test/run-cli.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
  ```

- [ ] **T8** Close the laundering path, read the config once, block on protected_test (`engine`) → R6.16, R6.17, R6.18, R6.19, R6.20

  Per `design.md` §1 (final security review and pre-dispatch review):

  - R6.16 in `concurrencyConflicts` (`lib/run-state.mjs`), by state, over
    every task state file in the run's directory (as `cancelCommand` reads
    them), read-only tasks included.
  - R6.17 by running `protectedChanges` on the delta before
    `withoutConcurrentWork` in `acceptCommand` (`lib/run-controller.mjs`).
  - R6.18: read `aria.config.json` once with `readFileSync` and no
    encoding, hash that Buffer with sha256, and parse it with
    `normalizeConfig(JSON.parse(buffer.toString("utf8")))` (PD-F6).
  - R6.19 in `recordDefect`: decision `blocked` for category
    `protected_test`, from `accept` and `fail` alike, blocking the run and
    leaving no lasting block on the task (PD-F5).
  - R6.20 in `createCommand` and in `startCommand` at attempt 1.
  - In `startCommand`, check the approval (`requireValidApproval`) before
    the run's state, so the existing test that expects `approval not valid
    for dispatch` after a `protected_test` refusal stays green (PD-F4).
    If another existing test fails because of the order, report it as a
    finding; do not edit tests.

  Keep unchanged (PD-F7): `pathFitsTerritory`, `APPROVAL_MARKER_PATTERN`,
  `approvedRunPlan`, `nodeDigest`, `recordApproval`,
  `approvalProvenanceProblems`, `approvalStatus`, `humanApprovalEvents`,
  `TRANSITIONS` and `transition`, `requireValidApproval`, `CONTROL_FILES`,
  `compareHandoffToDelta`, `sensitiveChanges`, `carriedIsValid` and
  `completionIsValid`. Change only `concurrencyConflicts`, `recordDefect`,
  `taskFailures`, `acceptCommand`'s protected and config block,
  `startCommand`, `readyCommand` and `createCommand`, plus any helper they
  need.

  ```yaml task-meta
  id: T8
  depends_on: [T1, T5, T7]
  allowed_paths:
    - lib/run-controller.mjs
    - lib/run-state.mjs
  verification:
    - node --test test/config.test.mjs test/config-schema.test.mjs test/spec-graph.test.mjs test/run-cli.test.mjs
    - node --test test/tool-guard.test.mjs test/validate.test.mjs test/contracts.test.mjs test/run-state.test.mjs test/cli.test.mjs test/e2e.test.mjs test/impact.test.mjs test/init-cli.test.mjs test/retro-cli.test.mjs test/cleanup-cli.test.mjs test/token-usage.test.mjs test/push-gate.test.mjs test/run-evidence.test.mjs test/question-hook.test.mjs test/hooks-wiring.test.mjs test/prompt-hook.test.mjs test/approval-flow.test.mjs test/status-cli.test.mjs test/loop.test.mjs test/workflows.test.mjs
  ```

## Execution order

Run 20261221T011900Z-77b36a (T2 and T3 in the same round) showed that two
writer tasks in one worktree void each other's accept. Dispatch one task
at a time, and commit each accepted task before the next starts: T5, T3,
T2, T4. Before T3, the Lead confirms the red run of T1's files; before T4,
that of T2's files. T2 and T3 restart from their first attempt's change
(saved by the Lead), which accept checks like any other change.

Run 20261221T132240Z-159187 accepted T1, T5, T3 and T2 (commits cdcbefa,
c63361f, 0afa853, 03fe87f) and stopped at T4 on the defect T6 fixes. In
the next run: T6, then T1 and T5 again if T6's edit to
`test/templates.test.mjs` voids their carry (confirm-only: no edits,
`changed_files: []`), then T4, restarting from its first attempt's change.

Run 20261221T163402Z-dd48f1 accepted all six (T6 eb8bd5a, T4 db6e0da), and
its final security review blocked closing on SEC-0020-F1 (High). In the
next run: T7, then T8, then confirm-only rounds for the carried tasks whose
files T7 and T8 change (T1 and T5 for `test/run-cli.test.mjs`, T3 for
`lib/`), then the final review again. Before T8, the Lead confirms that
T7's diff of `test/run-cli.test.mjs` deletes no line and that the new
cases fail at `HEAD` (SEC-0020-PD-F8).

Run 20261221T193222Z-7a09c1 accepted T7 (b7eaf46) and T1, and stopped at
T8 on T7's SEC-0020-F1 case (above). T8's first attempt passed the other
nine cases; the Lead saved it and T8 restarts from it in the next run,
after T7 fixes the case. T8 may also change `taskFailures` so that a
`protected_test` refusal never counts toward the task's failure limit
(R6.19). In run 20261222T115212Z-9c4d95, T3 could not be carried or
confirmed before T8 (its verification runs T7's red cases), so T3 now
depends on T8 and T8 no longer on T3; T3 is a confirm-only round after T8.

## Manual/external verification

- R4.2 to R4.7 end to end: the owner runs `/aria-orchestrator:journeys` in
  a scratch web project with a sign-in and a checkout, selects two of the
  proposed journeys, and confirms the registry file, the framework message
  and the offer to draft a spec.
- Red runs: after T1 and T2 are accepted, and before T3 and T4 are
  dispatched, the Lead runs `node --test` on each of their files and
  confirms the new cases fail (spec 0021 makes the controller do this).
- Impact is high (`lib/**`, `schema/**`, `skills/**`, `agents/**`):
  `security` reviews the plan before dispatch and the committed change
  before close, with attention to R6.4 (renames, case folding, links and
  a `modifies_protected` glob wider than the owner meant).
- Run on the installed plugin: the owner decided on 2026-12-20
  (SEC-0020-P1) that this spec's run uses the installed plugin from the
  cache (0.2.14), not this worktree's `bin/aria`, so that T3 is not judged
  by its own controller. Before `aria run create`, the Lead confirms that
  `command -v aria` resolves outside the worktree. The final security
  review diffs `lib/run-controller.mjs`, `lib/config.mjs`,
  `lib/validate.mjs`, `lib/execution-graph.mjs`, `lib/run-state.mjs`,
  `lib/model-policy.mjs` and `schema/aria.config.schema.json` in full
  (SEC-0020-PD12: `APPROVAL_MARKER_PATTERN` and `approvedRunPlan`
  unchanged, `nodeDigest` gaining `modifies_protected` only when a task
  declares it and keeping every existing field), and
  (SEC-0020-PD5) `skills/orchestrate/SKILL.md`, `skills/test/SKILL.md`,
  `skills/journeys/SKILL.md` and `agents/test.md` in full: approval and
  escalation unchanged apart from this spec's additions, `tools` lines
  unchanged, and `journeys` with `disable-model-invocation: true` and no
  wider tool grant than it needs. (SEC-0020-PD8) It also runs `git diff
  <base> -- test/run-cli.test.mjs test/spec-graph.test.mjs
  test/config.test.mjs test/config-schema.test.mjs test/templates.test.mjs
  test/help-skill.test.mjs` and confirms T1 and T2 (PD13) only added lines,
  apart from edits their handoffs name.
  (SEC-0020-PD-F7) It confirms that T8's diff of `lib/run-controller.mjs`
  and `lib/run-state.mjs` touches only the functions T8 names, and that
  the functions T8 must keep unchanged are unchanged.

## Known issues (final security review, run 20261222T115212Z-9c4d95)

Under the owner's rule, findings below High go to a follow-up spec.

- **SEC-0020-FR1 (Medium):** `requireNoProtectedDrift` at `create` reads
  `tests.protected` from the working tree's `aria.config.json`, so a
  cancelled run that left both an edited protected test and an emptied
  `tests.protected` can be recreated with no drift found, and the new
  run's governance records the edited config. Fix: refuse `create` while
  `aria.config.json` differs from `HEAD`, or read `tests.protected` from
  `HEAD`.
- **SEC-0020-FR2 (Low):** `protectedDrift` credits a path to an accepted
  exempted task without checking that the content still equals that
  task's `end_tree`.
- **SEC-0020-FR3 (Low):** a rename from an exempted protected path to
  another protected path is not listed in `protected_added`.
- **SEC-0020-FR4 (Low, predates 0020):** a `.gitignore` the task adds
  hides untracked files from the tree snapshot (route to spec 0021).
- **SEC-0020-FR5 (Info):** R6.3's `modifies_protected` checks run in
  `validate graph` and the push-gate, not at `create`/`plan`; a malformed
  entry exempts nothing.

## Done criteria

- [ ] `npm test` green and `aria validate contracts` with 0 findings.
- [ ] Every R#.# verified by a test or by the manual check above.
- [ ] `security` reviewed the plan before dispatch and the change before done.
- [ ] Close-out by the Lead after `aria run close`, outside the run, as in spec 0019: rerun `npm test`, paste `aria usage` into the pull request.
- [ ] After `aria run close`: version bumped and CHANGELOG section written
      (`CLAUDE.md`), `Status:` updated in the three files.
- [ ] The draft pull request marked ready for review.
