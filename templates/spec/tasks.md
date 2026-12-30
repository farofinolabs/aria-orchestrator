# Tasks: <title>

**Spec ID:** NNNN
**Status:** Draft

<!-- T1..Tn in execution order. Each task names its owner (an agent in
     aria.config.json, or `lead` for the main session), cites the R#.# it
     satisfies, and carries a task-meta block: depends_on, allowed_paths
     (inside the owner's territory, or [] for no writes) and verification
     (the command that proves the task is done, decided before the code).
     A test that proves a behaviour comes before the implementation it
     proves, and fails first. Check with:
       aria validate spec NNNN-slug
       aria validate graph NNNN-slug -->

<!-- No task closes the spec. The Status: lines are always written by the
     Lead at close-out, after `aria run close`, never by a task. Where the
     project releases on every merge, the version bump and the released
     CHANGELOG section are the Lead's too; a task may still add an entry
     under `## Unreleased`. -->

- [ ] **T1** Write the failing test for R1.1 and R1.2 (`test`) → R1.1, R1.2

  The test fails before T2 and passes after it. `expect_red` declares the
  red check: the controller runs it before the implementation and records
  the red run.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - e2e/**
  expect_red:
    - npm test -- e2e/r1-1.test.mjs
  verification:
    - npm test
  ```

- [ ] **T2** Implement R1.1 and R1.2 (`backend`) → R1.1, R1.2

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - src/lib/**
  verification:
    - npm test -- e2e/r1-1.test.mjs
    - npm test
  ```

<!-- A task that promises unchanged behaviour declares `differential`: the
     command (written in the baseline task, in a directory the changing task
     does not own), the baseline task it depends on, and the approved
     differences, each with a reason. Add to the changing task's task-meta:

       differential:
         command: node test/diff/cases.mjs
         baseline: T1
         approved:
           - case: "rounding/0.005"
             reason: "half-up rounding replaces banker's rounding"
-->

<!-- `aria run accept` refuses a task that adds a line which focuses or skips
     a test, or silences a check. A task that needs such a line names the
     exact files, inside its allowed_paths, in its task-meta; the owner sees
     them before approving:

       allows_shortcuts:
         - src/lib/legacy.ts
-->

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] `Status:` updated in requirements.md, design.md and tasks.md to what
      the code actually does.
- [ ] The draft pull request marked ready for review.
