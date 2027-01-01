# Tasks: the trace of a run

**Spec ID:** 0037
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.2, R5.3, R5.4

  - `test/run-trace.test.mjs` (R1 to R4): both sides of each limit of R2, an
    attempt with no end, a retry, a call exactly at the start and at the end of
    an attempt, a failing test that prints a guard's name, the leak marker.
  - `test/run-trace-docs.test.mjs` (R5): the two skills, the help and the
    README.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-trace.test.mjs
    - test/run-trace-docs.test.mjs
  expect_red:
    - node --test test/run-trace.test.mjs
    - node --test test/run-trace-docs.test.mjs
  verification:
    - node --check test/run-trace.test.mjs
    - node --check test/run-trace-docs.test.mjs
  ```

- [ ] **T2** Read the logs, assign the calls and write the trace (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6

  The help text of `bin/aria.mjs` is written here too; T3 documents it.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/run-trace.mjs
    - lib/token-usage.mjs
    - bin/aria.mjs
    - hooks/tool-guard.mjs
  verification:
    - node --test test/run-trace.test.mjs
    - node --test test/token-usage.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/cli.test.mjs
  ```

- [ ] **T3** Put the trace in the close-out, the retro and the README (`content`) → R5.1, R5.2, R5.3, R5.4

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - skills/retro/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/run-trace-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node --test test/retro-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Run the full suite on the integrated change (`test`) → R1.1, R3.1, R4.1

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

- After the release, the Lead traces one real run and compares three refusals
  with the session log.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
