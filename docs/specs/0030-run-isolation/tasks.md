# Tasks: run isolation and guards

**Spec ID:** 0030
**Status:** Implemented (run 20261229T140836Z-70d78b, which carried T4 and T5 from 20261229T004621Z-f5dca2, commits 80f3be3 and c47ae6e; release 0.2.27); every R#.# verified by npm test (2161/2161). Not verified yet: one push from a second worktree while a task runs in the first, by hand, after the release. Known issues (final security reviews, nothing Critical or High): SEC-0030-F3 and F4 (Medium, already on main), F5, F6, F7, F11 and F12 (Low), in design.md section 8; the first five go to a new spec

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [x] **T1** Write the failing tests for the final review's findings (`test`) → R1.10, R1.13, R1.14, R1.15, R1.16, R2.1, R4.6

  The tests of every other criterion were written and accepted, each proven
  red, in run `20261229T004621Z-f5dca2` (commit `80f3be3`). This task adds
  the cases below (design.md section 8). Every existing case keeps its
  assertions.

  In `test/run-isolation.test.mjs`, from the main checkout and from the
  linked one:
  - **R1.13:** another run's entry moved away during the task, with an
    approval of that run appended, is refused; moved away with no approval is
    refused too, and names `.aria/runs` and the missing run id; a run
    created during the task is not a change, and an approval of that new run
    is refused. With the entry moved away and an approval appended, the
    findings name both `.aria/runs` and the registry, and `registry_ignored`
    is empty; the same holds for a consumed entry of that run. Attempt 2
    reports the missing entry again. A name that is not a run id may
    disappear. A second task started while the entry is missing does not
    ignore an approval of that run.
  - **R1.14:** a task carried to a new run keeps `registry_ignored` in
    `aria status <run> --json`, also after a second carry; an item of
    another shape is not copied, and the plan's `carried` entries hold no
    such list.
  - **R1.15:** two appended lines with one event id and two sibling run ids
    are both listed.
  - These may be green from the start: a config change made after the last
    verification is refused (R1.10), where the case proves that the change was
    made and expects a finding that starts with `sensitive set changed during
    the task:`, not the one of the comparison around the verification; a config git cannot parse accepts
    nothing and the error names it (R1.16); an attempt superseded during a
    differential check writes no more evidence (R2.1).

  In `test/guard-followups.test.mjs`:
  - **R4.6:** `uniq - .git/x`, `uniq -c - .git/x` and `uniq -- - .git/x` are
    denied to a subagent while a task runs, and `uniq - out` to a read-only
    agent; `uniq -c a`, `uniq -` and `sort a | uniq -c` stay allowed.
    `uniq a -c`, `uniq -f1 a out` and `uniq -f 1 a` are denied to a read-only
    agent.

  The handoff lists each new case of R1.13, R1.14, R1.15 and R4.6 with the
  failure observed before the implementation, or says that it was green.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-isolation.test.mjs
    - test/guard-followups.test.mjs
  expect_red:
    - node --test test/run-isolation.test.mjs
    - node --test test/guard-followups.test.mjs
  verification:
    - node --check test/run-isolation.test.mjs
    - node --check test/guard-followups.test.mjs
  ```

- [x] **T2** Keep this worktree's runs own, and the disclosure whole (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R1.14, R1.15, R1.16, R2.1, R2.2

  Sections 2 and 3 of design.md were accepted in run
  `20261229T004621Z-f5dca2`. This task fixes SEC-0030-F1, F8 and F9 as in
  section 8. R1.16 needs no change in the code.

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

- [x] **T3** Count every operand of `uniq` (`engine`) → R3.1, R3.2, R3.3, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6

  Sections 4 and 5 of design.md were accepted in run
  `20261229T004621Z-f5dca2`. This task fixes SEC-0030-F2 as in section 8, and
  nothing else in the guard.

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - hooks/tool-guard.mjs
  verification:
    - node --test test/guard-followups.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/release-gate.test.mjs
  ```

- [x] **T4** Say what to do after a stop, in the skill and the CHANGELOG (`content`) → R1.10, R5.2

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - CHANGELOG.md
  verification:
    - node --test test/skill-stops.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Correct the workflow results (`engine`) → R2.3, R5.1, R5.3

  ```yaml task-meta
  id: T5
  depends_on: [T3]
  allowed_paths:
    - workflows/aria-execute.js
    - workflows/aria-plan.js
  verification:
    - node --test test/workflow-stops.test.mjs
    - node --test test/workflow-fixes.test.mjs
    - node --test test/workflow-throws.test.mjs
    - node bin/aria.mjs validate workflows
  ```

- [x] **T6** Run the full suite on the integrated change (`test`) → R1.1, R1.5, R2.1, R3.1, R4.1, R5.1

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

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] No open Critical or High finding in the final `security` review.
- [x] `Status:` updated in the three files at close-out, by the Lead.
