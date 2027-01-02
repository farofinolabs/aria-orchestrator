# Tasks: guard limits

**Spec ID:** 0035
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests and mend the fixture copy (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R3.4, R4.1, R4.2, R4.3, R5.1, R5.2, R5.3, R5.4

  - `test/guard-limits.test.mjs` (R1 to R4): both sides of each criterion,
    with every example of the text. R2.1 as the main session and as a
    subagent; R2.2 also with no run.
  - `test/controller-limits.test.mjs` (R5.1, R5.2, R5.4): R5.2 for
    `hardenedGit`, the two `git archive` calls, `resolveCommonDir`,
    `ownBranches`, `defaultBase` and `pushConfigProblem`; for `git archive`
    through `aria run accept`, which writes no evidence; for `worktree add`,
    which has no limit;
    and for a failure that is not a timeout, which keeps its `status` and
    `stderr`. The limits come from `lib/git-time.mjs` (design.md section 5). This file does
    not use the tool guard: T3 is verified before T2.
  - `test/release-gate.test.mjs` (R5.3): only how `project()` copies the
    fixture may change. Every case keeps its assertions.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/guard-limits.test.mjs
    - test/controller-limits.test.mjs
    - test/release-gate.test.mjs
  expect_red:
    - node --test test/guard-limits.test.mjs
    - node --test test/controller-limits.test.mjs
  verification:
    - node --check test/guard-limits.test.mjs
    - node --check test/controller-limits.test.mjs
    - node --test test/release-gate.test.mjs
  ```

- [ ] **T2** Bound the guard's work and close the gaps (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R3.4, R4.1, R4.2, R4.3

  As in design.md sections 2 to 4. In `lib/shell-tokens.mjs` and
  `lib/push-gate.mjs` only the slow expressions and the repeated scans change,
  with the same answers. The handoff lists every expression and loop that was
  checked (SEC-0035-D1, E1).

  ```yaml task-meta
  id: T2
  depends_on: [T1, T3]
  allowed_paths:
    - hooks/tool-guard.mjs
    - lib/shell-tokens.mjs
    - lib/push-gate.mjs
  verification:
    - node --test test/guard-limits.test.mjs
    - node --test test/guard-followups.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/qa-guard.test.mjs
    - node --test test/spec-worktree-guard.test.mjs
    - node --test test/push-gate.test.mjs
  ```

- [ ] **T3** Put time limits where a check can hang (`engine`) → R5.1, R5.2, R5.4

  As in design.md section 5. Runs before T2, which uses `lib/git-time.mjs`. In
  `lib/push-gate.mjs` only `defaultBase` and `pushConfigProblem` change.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - lib/git-time.mjs
    - lib/workflow-check.mjs
    - lib/run-evidence.mjs
    - lib/approval-registry.mjs
    - lib/run-state.mjs
    - lib/run-controller.mjs
    - lib/push-gate.mjs
    - lib/spec-worktree.mjs
  verification:
    - node --test test/controller-limits.test.mjs
    - node --test test/run-evidence.test.mjs
    - node --test test/run-state.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/question-hook.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/spec-worktree-cli.test.mjs
    - node --test test/workflow-throws.test.mjs
    - node bin/aria.mjs validate workflows
  ```

- [ ] **T4** Describe the changes and the new refusals (`content`) → R1.1, R1.5, R2.2, R2.4, R3.1, R4.3, R5.2

  Entries under `## Unreleased` in `CHANGELOG.md`, with the false refusals of
  design.md section 6. The README changes only where it describes these
  checks.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths:
    - CHANGELOG.md
    - README.md
  verification:
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R2.3, R2.4, R3.1, R4.1, R5.1, R5.2, R5.3, R5.4

  Writes nothing.

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review, which
      also reads the change to `test/release-gate.test.mjs` (SEC-0035-P9).
- [ ] `Status:` updated in the three files at close-out, by the Lead.
