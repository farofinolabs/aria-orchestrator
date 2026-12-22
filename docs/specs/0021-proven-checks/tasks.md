# Tasks: checks the controller proves

**Spec ID:** 0021
**Status:** Implemented (R1.1 to R4.6, v0.2.16; run 20261222T162323Z-4f085a, 1103/1103 tests). Manual end-to-end check of R3.5 and R3.6 in a scratch project not run; the R3.11 and R3.12 refusals are defensive and not reachable from the CLI (the approval check refuses first); known issues SEC-0021-P13 (Medium) and SEC-0021-F1 to F4 (Low) open, accepted risk P7 (tasks.md)

Starts after spec 0020 is merged (requirements §5).

## Tasks

- [x] **T1** Write the failing tests for red checks, repeats and close checks (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.9, R1.10, R1.11, R1.12, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.10, R3.11, R3.12, R3.13, R4.6 — landed in 6960ec6 (run 20261222T162323Z-4f085a, attempt 1)

  Add the cases of `design.md` §5 to `test/run-cli.test.mjs`,
  `test/run-state.test.mjs`, `test/spec-graph.test.mjs`,
  `test/config.test.mjs`, `test/config-schema.test.mjs` and
  `test/validate.test.mjs`, including the security cases of
  SEC-0021-P1 to P5, P8, P10 and P11 (R1.10 to R1.12, R3.5, R3.10 to
  R3.13). Each test fails
  on an assertion, never on a missing import: import the module and
  check for the missing behaviour, so the red run shows the gap. The flaky
  fixture keeps its counter file under `os.tmpdir()`, outside the
  repository, because accept runs on a snapshot of the tree. Every fixture
  is a git repository under `os.tmpdir()`. Record the red run in the
  handoff.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-cli.test.mjs
    - test/run-state.test.mjs
    - test/spec-graph.test.mjs
    - test/config.test.mjs
    - test/config-schema.test.mjs
    - test/validate.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
    - node --check test/run-state.test.mjs
    - node --check test/spec-graph.test.mjs
    - node --check test/config.test.mjs
    - node --check test/config-schema.test.mjs
    - node --check test/validate.test.mjs
  ```

- [x] **T2** Write the failing tests for the skill and template texts (`test`) → R1.8, R3.9, R4.1, R4.2, R4.3, R4.4, R4.5 — landed in d5ca27d (run 20261222T162323Z-4f085a, attempt 1)

  Extend `test/test-skill.test.mjs`, `test/spec-skill.test.mjs` and
  `test/orchestrate-skill.test.mjs` (spec 0020) and
  `test/templates.test.mjs`, asserting headings and required phrases.
  Record the red run in the handoff.

  ```yaml task-meta
  id: T2
  depends_on: []
  allowed_paths:
    - test/test-skill.test.mjs
    - test/spec-skill.test.mjs
    - test/orchestrate-skill.test.mjs
    - test/templates.test.mjs
  verification:
    - node --check test/test-skill.test.mjs
    - node --check test/spec-skill.test.mjs
    - node --check test/orchestrate-skill.test.mjs
    - node --check test/templates.test.mjs
  ```

- [x] **T3** Prove red checks, catch flakes, expand and run check layers (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.9, R1.10, R1.11, R1.12, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.10, R3.11, R3.12, R3.13, R4.6 — landed in 2500eee (run 20261222T162323Z-4f085a, attempt 1)

  Per `design.md` §1 and §2: `expandChecks` in `lib/execution-graph.mjs`;
  `expect_red` and `repeat` in the plan node and `nodeDigest`
  (`planContract`, `lib/run-state.mjs`), only when declared; `provenRed`,
  `expect_red`, `repeat`, `red_evidence`, the carry rule, the anchored
  evidence ids and the close checks on `HEAD^{tree}` with the config read
  once in `lib/run-controller.mjs`, reading `expect_red` and `repeat` from
  the approved plan and listing them in `planCommand` (R1.12); the config keys, enforced when loading, in
  `lib/config.mjs` and the schema; R1.6, R1.7, R2.2, R3.3 and R4.6 in
  `lib/validate.mjs`. `runVerification` is called, not changed.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - lib/execution-graph.mjs
    - lib/run-state.mjs
    - lib/run-controller.mjs
    - lib/config.mjs
    - lib/validate.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/run-cli.test.mjs test/run-state.test.mjs test/spec-graph.test.mjs test/config.test.mjs test/config-schema.test.mjs test/validate.test.mjs
    - node --test test/tool-guard.test.mjs test/push-gate.test.mjs test/run-evidence.test.mjs test/status.test.mjs test/status-cli.test.mjs test/workflow-steps.test.mjs
  ```

  The second command is the regression guard of SEC-0021-P9: suites that
  are green before this spec and use the config loader and the plan
  digest. The two suites whose names the tool guard refuses in a Bash
  command stay out of it, so that the worker can run its own
  verification; T4's `npm test` runs them.

- [x] **T4** Write `expect_red`, check layers and the concurrency model into the skills and templates (`content`) → R1.8, R3.9, R4.1, R4.2, R4.3, R4.4, R4.5 — landed in a360456 (run 20261222T162323Z-4f085a, attempt 1)

  Update `skills/test/SKILL.md` (Prove-It with `expect_red`; invariants
  proven in the code), `skills/orchestrate/SKILL.md` (dispatch prompt and
  spec verify), `skills/spec/SKILL.md` (concurrency model; `expect_red`,
  `repeat` and `check:` in task-meta), `templates/spec/design.md` and
  `templates/spec/tasks.md` (T1 of the template shows `expect_red`). Add
  `checks` and `run.closeChecks` to the README's configuration section and
  one `## Unreleased` line to `CHANGELOG.md`. Do not bump the version.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths:
    - skills/test/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/spec/SKILL.md
    - templates/spec/design.md
    - templates/spec/tasks.md
    - README.md
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- Red runs of T1 and T2: checked by the Lead by hand, as in spec 0020.
  This spec's own tasks cannot use `expect_red` until it ships. Before T3
  is dispatched, the Lead runs T1's tests on the tree after T1 and checks
  that every failure is an assertion failure, not an import or syntax
  error (SEC-0021-P6).
- SEC-0021-P12: at close-out the Lead also runs the installed
  `aria validate contracts`, `aria validate spec` and `aria validate graph`
  on the branch, because T4's check uses the worktree's `lib/validate.mjs`,
  which T3 rewrites. The final security review diffs `lib/validate.mjs`.
- Accepted risk SEC-0021-P7: close checks run with the session's full
  environment, as task verification does (requirements §5).
- R3.5 and R3.6 end to end: in a scratch project with
  `run.closeChecks: ["unit"]`, the owner runs a one-task spec, breaks a
  test after the last accept, commits, and sees `aria run close` refuse
  with the run still `running`.
- Impact is high (`lib/**`, `schema/**`, `skills/**`; accept and close
  decide what is done): `security` reviews the plan before dispatch and the
  committed change before close, with attention to evidence ids built
  from layer names, the carry rule and the close checks running project
  code.

## Run notes and known issues

Run 20261222T162323Z-4f085a (plan digest 517bf83eac27), installed
controller 0.2.14. Two earlier runs (20261222T153418Z-4f9df4 and
20261222T160318Z-49ca71) were cancelled before approval, when the plan
security review led to R1.10 to R1.12, R3.10 to R3.13 and the T3
regression suites (SEC-0021-P1 to P12). Every task was accepted at
attempt 1 and committed alone.

- Lead checks done: P6 and P16 (T1's red run, 468 tests and 87 failures,
  all `ERR_ASSERTION`; each of P1 to P5, P8, P10 and P11 has a failing
  test), P15 (every fixture under `os.tmpdir()`), P14
  (`test/impact.test.mjs` 13/13 on T3's tree), P13 for this run (the 23
  files changed between the run's base and `HEAD` all belong to an
  accepted task), P12 (installed `aria validate spec` and `graph` 0
  findings; installed `validate contracts` reports only
  `skills/journeys/SKILL.md` without a model-policy entry, a gap between
  plugin 0.2.14 and 0.2.15 and not from this spec; `lib/validate.mjs` only
  adds checks).
- T3 went beyond the plan in three places, all stricter: `aria validate
  graph` checks every verification and `expect_red` command with
  `parseVerificationCommand` (P17); `graphProblems` refuses a plan with an
  undefined `check:<layer>` or a `repeat` outside 1 to 5; a carry is
  refused when the default repeat changed since the source run.
- Known issue SEC-0021-P13 (Medium): close checks run on `HEAD^{tree}`, so
  a commit outside every accepted delta (for example `package.json`) can
  change what they run. For now the Lead compares `base..HEAD` with the
  accepted deltas before `aria run close`.
- Known issues from the final review (Low): F1, `provenRed` dedupes on
  the raw id, so a zero-padded id (`red01`) counts apart from `red1`
  (fix: `[1-9]\d*` in the id forms); F2, accept reads
  `run.verificationRepeats` a second time through `loadConfig` after the
  digest check; F3, R1.6 and R1.7 are findings of `aria validate graph`
  only, not of `graphProblems`, so such a plan can still be approved; F4,
  the red output is not returned or kept beyond its digest while
  `failed_before_implementation` became optional, and the design
  template's `(R1.1)` inside a comment hides the R4.6 finding.
- Accepted risk SEC-0021-P7: close checks run with the session's full
  environment.

## Done criteria

- [x] `npm test` green (1103/1103 at close) and `aria validate contracts`
      with 0 findings (worktree validator).
- [x] Every R#.# verified by a test, except the manual end-to-end check of
      R3.5 and R3.6, not run.
- [x] `security` reviewed the plan before dispatch (three rounds) and the
      change before done (SEC-0021-F1 to F6).
- [x] Close-out by the Lead after `aria run close`, outside the run:
      `npm test` rerun, `aria usage` pasted into the pull request.
- [x] After `aria run close`: version bumped to 0.2.16 and CHANGELOG
      section written (`CLAUDE.md`), `Status:` updated in the three files.
- [ ] The draft pull request marked ready for review.
