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

<!-- QA loop (optional). For rounds in which the `qa` agent explores the
     running app, add one fenced yaml block with the info string `qa-meta`,
     after the tasks. Keys: `steps` (items `start:`, `observe:` or `stop:`
     with a command, each written as a code span in `## Driving the app` of
     the journeys registry), `browser_tools` (exact MCP tool names),
     `scenarios` (items `S1: R#.# | <expected text>`, the criterion an R#.#
     or a J#), `hosts` (besides loopback), `not_observable` (items
     `R#.#: <reason>`), `test_task` (one task id) and `fix_tasks` (a list of
     ids). Every R#.# has a scenario or is in `not_observable`; a cited
     journey left out is not refused. `aria validate graph` checks the block.

     Its tasks are written above like any other, and stay dormant until a QA
     batch opens them:
     - one QA test task, owned by a `test` category agent, with `expect_red`,
       because it writes a failing test before the fix. Its `verification`
       passes while that test is still red;
     - one QA fix task per owner (never `lead`), depending on the test task.
       Its `verification` covers the directory of the QA tests. With more
       than one fix task, give each owner its own subdirectory, so that one
       fix is not refused for another's red test;
     - no ordinary task depends on a QA task, and each R#.# a QA task cites
       is cited by an ordinary task too.
     Keep the QA tests in a directory that `tests.protected` does not cover,
     or a fix task that never started is refused. -->

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] `Status:` updated in requirements.md, design.md and tasks.md to what
      the code actually does.
- [ ] The draft pull request marked ready for review.
