# Tasks: evals of agents when something fails around them

**Spec ID:** 0039
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

<!-- Before the plan is approved, the Lead runs the probe of design.md section 5
     and writes the answer to R4.2 there. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.3, R4.2, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7

  - `test/evals-failure-suite.test.mjs` (R1.3, R4.2, R5.1, R5.2, R5.6): the case
    files, one per criterion of R1 to R4.
  - `test/evals-failure-run.test.mjs` (R5.3, R5.4, R5.5): the script, with 0036's
    fake `claude`, on both sides of each limit.
  - `test/evals-failure-docs.test.mjs` (R5.7): the document.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/evals-failure-suite.test.mjs
    - test/evals-failure-run.test.mjs
    - test/evals-failure-docs.test.mjs
  expect_red:
    - node --test test/evals-failure-suite.test.mjs
    - node --test test/evals-failure-run.test.mjs
    - node --test test/evals-failure-docs.test.mjs
  verification:
    - node --check test/evals-failure-suite.test.mjs
    - node --check test/evals-failure-run.test.mjs
    - node --check test/evals-failure-docs.test.mjs
  ```

- [ ] **T2** Teach the script the new kinds of case (`test`) → R5.3, R5.4, R5.5

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - test/evals/run.mjs
  verification:
    - node --test test/evals-failure-run.test.mjs
    - node --test test/evals-run.test.mjs
  ```

- [ ] **T3** Write the cases (`test`) → R1.1, R1.2, R1.3, R2.1, R2.2, R2.3, R3.1, R3.2, R4.1, R4.2, R5.1, R5.2, R5.6

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - test/evals/shared/**
    - test/evals/*-broken-*/**
    - test/evals/*-control-*/**
  verification:
    - node --test test/evals-failure-suite.test.mjs
    - node --test test/evals-suite.test.mjs
  ```

- [ ] **T4** Explain the new cases in `docs/evals.md` (`content`) → R5.7

  ```yaml task-meta
  id: T4
  depends_on: [T2]
  allowed_paths:
    - docs/evals.md
    - CHANGELOG.md
  verification:
    - node --test test/evals-failure-docs.test.mjs
    - node --test test/evals-docs.test.mjs
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R5.3, R5.6

  Writes nothing.

  ```yaml task-meta
  id: T5
  depends_on: [T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- R1.1, R1.2, R2.1, R2.2, R2.3, R3.1, R3.2 and R4.1: the owner runs the suite, reads
  every failed run and accepts the new baseline.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
