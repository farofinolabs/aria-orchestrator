# Tasks: evals of the reviewing agents

**Spec ID:** 0036
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

<!-- Before the plan is approved, the Lead runs one scaffolded case by hand, with
     a limit of US$ 1, to answer what section 5 of requirements.md says is not
     documented. The answers go into design.md section 2. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.7, R1.9, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R4.1, R4.2, R4.3

  - `test/evals-suite.test.mjs` (R1, R4.1): the case files.
  - `test/evals-run.test.mjs` (R2, R3, R4.2): the script, with a fake `claude`
    and every row of the table of R3.
  - `test/evals-docs.test.mjs` (R4.3): `docs/evals.md`.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/evals-suite.test.mjs
    - test/evals-run.test.mjs
    - test/evals-docs.test.mjs
  expect_red:
    - node --test test/evals-suite.test.mjs
    - node --test test/evals-run.test.mjs
    - node --test test/evals-docs.test.mjs
  verification:
    - node --check test/evals-suite.test.mjs
    - node --check test/evals-run.test.mjs
    - node --check test/evals-docs.test.mjs
  ```

- [ ] **T2** Write the script (`test`) → R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - test/evals/run.mjs
  verification:
    - node --test test/evals-run.test.mjs
  ```

- [ ] **T3** Write the cases (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - test/evals/shared/**
    - test/evals/security-*/**
    - test/evals/pr-*/**
  verification:
    - node --test test/evals-suite.test.mjs
  ```

- [ ] **T4** Write `docs/evals.md` (`content`) → R4.3

  ```yaml task-meta
  id: T4
  depends_on: [T2]
  allowed_paths:
    - docs/evals.md
    - CHANGELOG.md
  verification:
    - node --test test/evals-docs.test.mjs
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R4.1, R4.2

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

- R1.5, R1.6 and R1.8: the owner runs the suite once, reads every failed run,
  corrects a case that fails for a reason of its own, and accepts the baseline.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
