# Tasks: plan feasibility

**Spec ID:** 0024
**Status:** Draft

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close` (R4.1, as in spec 0022), not a
     task. No task here owns this spec's directory (R3). -->

## Tasks

- [ ] **T1** Write the failing tests for the validator rules and the text (`test`) → R1.1, R1.2, R2.1, R2.2, R3.1, R3.2, R4.1, R4.2, R4.3, R4.4

  Create `test/plan-feasibility.test.mjs`. Build fixture specs under
  `os.tmpdir()` (an `aria.config.json` and one spec, `Status: Draft`)
  and run the `validate spec` and `validate graph` commands of
  `bin/aria.mjs` on them, as `test/cli.test.mjs` does, so the tests cover
  what the owner sees and not internal function names. Cases:
  - **R1:** `check --base origin/main`, `git-ish refs/heads/x` and
    `HEAD~1` are each reported with the task, the command and the
    argument by both commands, also in `expect_red` and through a
    `check:<layer>`; `publish-info /dev/null` and `npm test` are not reported.
  - **R2:** `.github/workflows/x.yml` with only `node --test ...` is
    reported, and so is `.github/**`; the same task with `npm test` added
    is not. `.GitHub/workflows/x.yml` is reported; `.github/**` with
    `!.github/workflows/**` is not.
  - **R3:** a `content` task with `docs/specs/<spec>/**` or
    `docs/specs/<spec>/tasks.md` is reported; with `docs/specs/<spec>/notes.md`
    it is not; a `lead` task with the glob is not. Also reported: a task
    with no `allowed_paths` that inherits `docs/**`, a case variant of the
    path, and a `specs.dir` of `./docs/specs`. A `!` exclusion that covers
    `tasks.md` is not reported.
  - `Approved` fixtures get the same findings as `Draft` ones.
  - `verification: npm test` on one line makes `aria validate spec` report
    a finding for that spec and still check the others.
  - The same fixtures with `Status: Implemented` put the texts in `info`,
    not in findings.
  - `aria gate` refuses a changed `Draft` spec that breaks R1, R2 or R3, as the
    commands do.

  Create `test/authoring-rules.test.mjs` (R4): `skills/spec/SKILL.md`
  names the close-out rule and the snapshot rule;
  `templates/spec/tasks.md` names the close-out rule;
  `templates/spec/design.md` has the CI pipeline checklist with
  `persist-credentials: false` and an Environment; `skills/test/SKILL.md`
  forbids replacing `process.stdout.write`.

  Create `test/traffic-report.test.mjs`: it runs `node --test
  test/traffic.test.mjs` as a child process and checks that the reported
  `tests` count equals the number of `test(` calls in the file (R5.1).
  It also checks that the 17 test names the file has today are all still
  reported (R5.2), and that `.github/scripts/traffic.mjs` names neither
  `process.stdout` nor `process.stderr`: the token test sees only
  `console.*` after T3 (SEC-0024-P3).
  The child's environment drops `NODE_TEST_CONTEXT`, as
  `test/release-gate.test.mjs` does; with it, a nested `node --test` does
  not report as a run of its own.

  One file per implementing task (T2, T4, T3), so each task's
  verification runs only its own file. All three are red before their
  task: the rules, the text and the fix do not exist yet.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/plan-feasibility.test.mjs
    - test/authoring-rules.test.mjs
    - test/traffic-report.test.mjs
  expect_red:
    - node --test test/plan-feasibility.test.mjs
    - node --test test/authoring-rules.test.mjs
    - node --test test/traffic-report.test.mjs
  verification:
    - node --check test/plan-feasibility.test.mjs
    - node --check test/authoring-rules.test.mjs
    - node --check test/traffic-report.test.mjs
  ```

- [ ] **T2** Add the three validator rules (`engine`) → R1.1, R1.2, R2.1, R2.2, R3.1, R3.2

  The rules in `lib/validate.mjs` and their callers in `bin/aria.mjs` and
  `lib/push-gate.mjs`, as in design.md §3. Then check that the rules would have caught spec
  0023's first plan: on a copy of `docs/specs/0023-traffic-history/` at
  commit `5a51193` with `Status: Draft`, `aria validate spec` reports T5
  (R1) and `aria validate graph` reports T3 (R2) and T4 (R3). Record that
  output in the handoff, and that `aria validate spec` and `aria validate
  graph` still report no finding on the specs on main. The full suite
  runs in T5, once T3 and T4 have turned their tests green.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/validate.mjs
    - bin/aria.mjs
    - lib/push-gate.mjs
  verification:
    - node --test test/plan-feasibility.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/push-gate.test.mjs
  ```

- [ ] **T3** Report every test in spec 0023's traffic test (`test`) → R5.1, R5.2

  In `test/traffic.test.mjs`, `run()` captures `console.log`,
  `console.error` and `console.warn` only, and no longer replaces
  `process.stdout.write` or `process.stderr.write`. Every existing case
  keeps its assertions (R5.2). Before the change,
  `test/traffic-report.test.mjs` is red; after it, both files pass.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - test/traffic.test.mjs
  verification:
    - node --test test/traffic-report.test.mjs
    - node --test test/traffic.test.mjs
  ```

- [ ] **T4** Write the authoring rules in the skills and templates (`content`) → R4.1, R4.2, R4.3, R4.4

  As in design.md §4. Keep the existing text of each file; add, do not
  rewrite. Add the new rules to `## Unreleased` in `CHANGELOG.md`,
  with the upgrade note of design.md §5.

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - skills/spec/SKILL.md
    - skills/test/SKILL.md
    - templates/spec/tasks.md
    - templates/spec/design.md
    - CHANGELOG.md
  verification:
    - node --test test/authoring-rules.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R3.1, R4.1, R5.1

  Reruns every test together once T2 to T4 are accepted; writes nothing.
  After `aria run close`, the Lead writes the close-out commit (version,
  CHANGELOG, `Status:`, R4.1) and marks the pull request ready.

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- None. Every criterion has a test in T1.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [ ] The pull request marked ready for review.
