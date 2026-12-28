# Tasks: plan feasibility

**Spec ID:** 0024
**Status:** Draft

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close` (R4.1, as in spec 0022), not a
     task. No task here owns this spec's directory (R3). -->

## Tasks

- [ ] **T1** Make the R4.2 test refuse the wrong advice (`test`) → R4.1, R4.2, R4.3, R4.4

  The failing tests of this spec were written and accepted, each proven
  red, in run `20261228T134325Z-641cd5`: `test/plan-feasibility.test.mjs`
  (the validator rules), `test/authoring-rules.test.mjs` (the text) and
  `test/traffic-report.test.mjs` (the traffic report). That run was
  replaced because R4.2 was wrong: it sent a branch comparison to
  `run.closeChecks`, which runs in the same snapshot with no git
  repository.

  In `test/authoring-rules.test.mjs`, change only the R4.2 test: it fails
  on a paragraph that offers `run.closeChecks` as the place for a branch
  comparison, and passes on one that rules it out and names the
  `aria-review` checks or a CI job. The other cases keep their
  assertions. The file stays red until T4 writes the text.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/authoring-rules.test.mjs
  expect_red:
    - node --test test/authoring-rules.test.mjs
  verification:
    - node --check test/authoring-rules.test.mjs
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
