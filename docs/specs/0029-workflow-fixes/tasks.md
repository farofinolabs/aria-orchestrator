# Tasks: workflow fixes

**Spec ID:** 0029
**Status:** Implemented (run 20261228T031415Z-ece29d, commits cc5abd3, 6c32bf4, 47fa215, 8c97271; release 0.2.25); every R#.# verified by npm test (1846/1846) on a simulated runtime. Not verified yet: the behaviour of the real model in a workflow, which needs a run on the installed release. Known issues (final security review, nothing Critical or High), all taken to spec 0030: SEC-0029-F5, `accept` does not check the task's state again before it writes; F7, the stop after a lost `start` does not say how to free the task; F8, the `orchestrate` skill sends every `diagnosis` to the manual protocol; F9, `aria-plan` returns `ok: true` when the recorded review blocks and the new one does not.

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [x] **T1** Write the failing tests and adapt the controller stubs (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R3.12, R3.13, R3.14, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6

  `test/workflow-fixes.test.mjs` runs the workflows on
  `test/helpers/workflow-runtime.mjs`:
  - **R1.1 to R1.5:** read the schema and the prompt of the `work:` call.
    For R1.4, build a handoff from the schema's own properties and pass it
    to `handoffCoverageProblems`, with and without `expect_red`.
  - **R1.6:** `blocked`, `failed` and a missing status each give one `fail:`
    call with the fixed reproduction, and no `accept:` call. Text the worker
    wrote is not in the `fail:` prompt.
  - **R2:** every row of the table, with `recordDefect` and
    `taskIsBlockedByDefects`; five failures of one task still block.
  - **R3:** for every raw step, a valid stdout, one with whitespace, one in a
    code fence, and bad ones (missing, empty, prose, prose around a fence,
    `[]`, `null`, a cut JSON, text with ESC, U+2028 and U+0085). A bad one gives a diagnosis with the step's name, on one line,
    with at most 200 characters quoted. `aria-review` resolves the spec from
    the whole `run status` JSON. A graph check that is not ok runs no
    `create:` step. An invalid run id from `run create` runs no `plan:` step.
    A different run id, `approval.valid: "false"` and `ok: "true"` are
    refused. One case each for R3.10, R3.11 (garbled, and a different
    `blocks_dispatch`) and R3.12. The three copies of the parser are equal.
  - **R4:** an `accept` with no decision, for a status of `completed`,
    `failed`, `running` and unreadable; the unreadable one beside a second
    task of the same round, which finishes. The prompt of R4.5, and
    `timed_out: true` with a status of `running`: no `fail:` call.

  `test/workflow-fixes-docs.test.mjs` covers R1.7, R3.8 (the frontmatter compared
  with a literal copy) and checks that the `orchestrate` skill says a
  repeated `handoff_incomplete` is retried up to the third failure.

  In the existing files, change only the stubs' return shape and the
  assertions on the old schema of a raw step (for example R3.2 (0017) in
  `test/workflows.test.mjs`, which keeps its assertion on the returned
  verification). Remove no test, and list in the
  handoff's `evidence` every changed assertion of an existing test, with the
  reason (SEC-0029-P6). In `simulated-team.mjs`, a worker's handoff
  loses every field its schema does not list, so the e2e tests fail if the
  schema drifts.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/workflow-fixes.test.mjs
    - test/workflow-fixes-docs.test.mjs
    - test/workflow-steps.test.mjs
    - test/workflows.test.mjs
    - test/pre-review.test.mjs
    - test/e2e.test.mjs
    - test/helpers/simulated-team.mjs
  expect_red:
    - node --test test/workflow-fixes.test.mjs
    - node --test test/workflow-fixes-docs.test.mjs
    - node --test test/e2e.test.mjs
  verification:
    - node --check test/workflow-fixes.test.mjs
    - node --check test/workflow-fixes-docs.test.mjs
    - node --check test/workflow-steps.test.mjs
    - node --check test/workflows.test.mjs
    - node --check test/pre-review.test.mjs
    - node --check test/e2e.test.mjs
    - node --check test/helpers/simulated-team.mjs
  ```

- [x] **T5** Write the failing tests for the final review's findings (`test`) → R3.15, R3.16, R3.17, R4.7, R4.8

  `test/workflow-throws.test.mjs`, on `test/helpers/workflow-runtime.mjs`:
  - **R4.7:** in `aria-execute`, a throw of the first status, of `accept`
    (with a following status of `completed`, `running` and unreadable), of
    the status after an undecided `accept`, of the status between rounds, of
    `start` and of `run fail`. In `aria-plan`, of each of its five control
    steps and of `security`. In `aria-review`, of `run status`, a gate,
    `scope`, `security` and `run close`. No case rejects the workflow, loses collected outcomes,
    gates or findings, or starts a new round after an unreadable state.
  - **R3.15:** for each place that puts an outside string in `diagnosis`,
    `next`, `blocked`, `plan.error` or a `log` line, a 600-character text with a newline,
    ESC, U+007F, U+009B and U+2028 arrives on one line, escaped and cut.
    The quoting helper is equal in the three workflows.
  - **R3.16:** both directions. **R3.17 and R4.8:** one case each, plus a status with one task
    that still works.

  Do not edit a file of T1.

  ```yaml task-meta
  id: T5
  depends_on: [T1]
  allowed_paths:
    - test/workflow-throws.test.mjs
  expect_red:
    - node --test test/workflow-throws.test.mjs
  verification:
    - node --check test/workflow-throws.test.mjs
  ```

- [x] **T2** Fix the three workflows and the no-progress rule (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.9, R3.10, R3.11, R3.12, R3.13, R3.14, R3.15, R3.16, R3.17, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8

  As in design.md §2 to §6. In `lib/run-state.mjs`, change only
  `noProgress` and its two callers. The work of the cancelled run is at
  `HEAD` (ee90c86); what is left is design.md §6.

  ```yaml task-meta
  id: T2
  depends_on: [T1, T5]
  allowed_paths:
    - workflows/aria-execute.js
    - workflows/aria-plan.js
    - workflows/aria-review.js
    - lib/run-state.mjs
  verification:
    - node --test test/workflow-throws.test.mjs
    - node --test test/workflow-fixes.test.mjs
    - node --test test/workflow-steps.test.mjs
    - node --test test/workflows.test.mjs
    - node --test test/pre-review.test.mjs
    - node --test test/e2e.test.mjs
    - node --test test/run-state.test.mjs
    - node bin/aria.mjs validate workflows
  ```

- [x] **T3** Update the controller's instructions, the skill and the CHANGELOG (`content`) → R1.7, R2.1, R3.8

  In `agents/controller.md`, the body only. In
  `skills/orchestrate/SKILL.md`, one sentence beside the existing
  `handoff_incomplete` rule and one for R1.7. In `CHANGELOG.md`, entries under
  `## Unreleased` that cite #131 and #126.

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - agents/controller.md
    - skills/orchestrate/SKILL.md
    - CHANGELOG.md
  verification:
    - node --test test/workflow-fixes-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Run the full suite on the integrated change (`test`) → R1.4, R2.3, R3.9, R4.2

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

- `security`, on the plan and on the final diff: `workflows/**`, `lib/**`,
  `agents/**` and `skills/**` are high impact. The final review also reads the
  diff of the four existing test files T1 changes and confirms that no test
  and no refusal assertion was lost. Tests before this spec: workflow-steps
  22, workflows 15, pre-review 20, e2e 6 (SEC-0029-P6).
- The owner or the Lead, after the release is installed: the next run
  dispatched by `aria-execute` has a write task accepted, and `aria-review`
  resolves its spec. The tests use a simulated runtime, so they do not prove
  how the real model answers.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [ ] The pull request marked ready for review.
