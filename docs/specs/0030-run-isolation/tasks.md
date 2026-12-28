# Tasks: run isolation and guards

**Spec ID:** 0030
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R2.1, R2.2, R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4, R5.1, R5.2, R5.3

  One file per implementing task, on repositories built under `os.tmpdir()`:
  - `test/run-isolation.test.mjs` (R1, R2): two worktrees of one repository.
    A branch, a push with `-u` and another run's event do not refuse the
    task. Each key family of R1.3, an edited old event, an event of this run
    and a cut line do. A retry still reports a change made in attempt 1. For
    R2.1, the state changes while the verification runs.
  - `test/guard-followups.test.mjs` (R3, R4): both sides of each criterion.
  - `test/workflow-stops.test.mjs` (R5).

  In `test/workflow-fixes.test.mjs`, only the `ok` assertion of the case
  where the recorded review blocks may change (R5.3).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-isolation.test.mjs
    - test/guard-followups.test.mjs
    - test/workflow-stops.test.mjs
    - test/workflow-fixes.test.mjs
  expect_red:
    - node --test test/run-isolation.test.mjs
    - node --test test/guard-followups.test.mjs
    - node --test test/workflow-stops.test.mjs
  verification:
    - node --check test/run-isolation.test.mjs
    - node --check test/guard-followups.test.mjs
    - node --check test/workflow-stops.test.mjs
    - node --check test/workflow-fixes.test.mjs
  ```

- [ ] **T2** Compare the shared git files by content and recheck the attempt (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R2.1, R2.2

  As in design.md sections 2 and 3.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/run-evidence.mjs
    - lib/run-controller.mjs
  verification:
    - node --test test/run-isolation.test.mjs
    - node --test test/run-evidence.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/e2e.test.mjs
  ```

- [ ] **T3** Close the push gate and tool guard gaps (`engine`) → R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4

  As in design.md sections 4 and 5.

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - lib/push-gate.mjs
    - hooks/tool-guard.mjs
  verification:
    - node --test test/guard-followups.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/release-gate.test.mjs
  ```

- [ ] **T4** Say what to do after a stop, in the skill and the CHANGELOG (`content`) → R5.2

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - CHANGELOG.md
  verification:
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Correct the two workflow results (`engine`) → R5.1, R5.3

  Depends on T4 because `test/workflow-stops.test.mjs` also reads the skill.

  ```yaml task-meta
  id: T5
  depends_on: [T3, T4]
  allowed_paths:
    - workflows/aria-execute.js
    - workflows/aria-plan.js
  verification:
    - node --test test/workflow-stops.test.mjs
    - node --test test/workflow-fixes.test.mjs
    - node --test test/workflow-throws.test.mjs
    - node bin/aria.mjs validate workflows
  ```

- [ ] **T6** Run the full suite on the integrated change (`test`) → R1.1, R1.5, R2.1, R3.1, R4.1, R5.1

  Writes nothing.

  ```yaml task-meta
  id: T6
  depends_on: [T2, T3, T4, T5]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- After the release, one push from a second worktree while a task runs in the
  first: `accept` does not refuse the task.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
