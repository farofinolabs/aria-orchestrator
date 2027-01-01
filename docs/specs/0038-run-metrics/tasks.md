# Tasks: metrics over the runs

**Spec ID:** 0038
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9

  - `test/run-metrics.test.mjs` (R1, R2, R3.1, R3.2, R4): every example of the
    text, a carried task, a run with no plan, two runs of one branch, a broken
    run.
  - `test/run-metrics-docs.test.mjs` (R3.3 to R3.5, R4.9): the retro skill, the
    help and the README.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-metrics.test.mjs
    - test/run-metrics-docs.test.mjs
  expect_red:
    - node --test test/run-metrics.test.mjs
    - node --test test/run-metrics-docs.test.mjs
  verification:
    - node --check test/run-metrics.test.mjs
    - node --check test/run-metrics-docs.test.mjs
  ```

- [ ] **T2** Compute and print the metrics (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/run-metrics.mjs
    - lib/retro.mjs
    - bin/aria.mjs
  verification:
    - node --test test/run-metrics.test.mjs
    - node --test test/retro-cli.test.mjs
    - node --test test/cli.test.mjs
  ```

- [ ] **T3** Give the recurring defects to the retro and document the command (`content`) → R3.3, R3.4, R3.5, R4.9

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/retro/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/run-metrics-docs.test.mjs
    - node --test test/retro-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Run the full suite on the integrated change (`test`) → R1.2, R2.1, R3.1, R4.6

  Writes nothing.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- After the release, the owner runs `aria metrics` in this repository and checks
  one spec's row against its run records.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
