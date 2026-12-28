# Requirements: workflow fixes

**Spec ID:** 0029
**Status:** Implemented (run 20261228T031415Z-ece29d, commits cc5abd3, 6c32bf4, 47fa215, 8c97271; release 0.2.25); every R#.# verified by npm test (1846/1846) on a simulated runtime. Not verified yet: the behaviour of the real model in a workflow, which needs a run on the installed release. Known issues (final security review, nothing Critical or High), all taken to spec 0030: SEC-0029-F5, `accept` does not check the task's state again before it writes; F7, the stop after a lost `start` does not say how to free the task; F8, the `orchestrate` skill sends every `diagnosis` to the manual protocol; F9, `aria-plan` returns `ok: true` when the recorded review blocks and the new one does not.

## 1. Summary

Two defects make the workflows unreliable. `aria-execute` never asks a
worker for `understood` and `plausible_wrong`, which `aria run accept` has
required since spec 0022, so every write task it dispatches is refused and
the second refusal blocks the run (issue #131). And the workflows let the
`controller` agent, a model, pick fields out of a command's JSON, so a
wrong pick stops the run although the command's output was right (issue
#126). This is delivery 1 of the roadmap (#139).

## 2. Goals

- A write task dispatched by `aria-execute` can be accepted on its first
  attempt (R1).
- The handoff schema of `aria-execute` and the rules of `accept` cannot
  drift apart again without a red test (R1.4, R1.5).
- An incomplete handoff costs a retry, not the run (R2).
- No workflow decision depends on a model extracting a field from JSON,
  except in the two steps that R3.6 names (R3).
- A garbled answer from a control step never turns an accepted task into a
  failed one (R4).

## 3. Non-goals

- Changing what `accept` requires from a handoff, or the handoff contract
  number.
- Making `aria run accept` itself refuse a handoff whose `status` is not
  `completed`. R1.6 closes the case in the workflow and R1.7 in the manual
  protocol; the controller's own check is left for a later spec.
- The steps that run commands which print no JSON: the gates and the
  `scope` step of `aria-review`.
- Changing the `controller` agent's model, tools or guard rules.
- Runs in sibling worktrees (issue #127).

## 4. User stories and acceptance criteria

A "control step" is an `agent()` call of a workflow to the `controller`
agent. A "raw step" is a control step whose schema asks for the command's
`stdout` as one string.

### R1. As the owner, I want `aria-execute` to ask for the whole handoff, so that `accept` can accept a write task

- **R1.1** The schema `aria-execute` gives a worker SHALL require
  `understood`, an object whose values are strings, and `plausible_wrong`,
  a list of objects that require the strings `requirement`,
  `implementation` and `caught_by`.
- **R1.2** The worker prompt SHALL ask the worker to write `understood`
  before its first edit, with one sentence in its own words for each
  `R#.#` the task cites and for no other.
- **R1.3** The worker prompt SHALL ask for one `plausible_wrong` entry per
  cited `R#.#` when the task-meta has `expect_red`, and for an empty list
  otherwise.
- **R1.4** A handoff that holds only the fields of the schema of R1.1
  SHALL be able to pass `handoffCoverageProblems` with no problem, for a
  write task with `expect_red` and for one without it.
- **R1.5** The worker prompt SHALL tell the worker to stop with status
  `blocked`, name the criterion and edit nothing, when its reading
  conflicts with the spec's text or examples.
- **R1.6** IF a worker returns a handoff whose `status` is not
  `completed`, THEN `aria-execute` SHALL NOT run `aria run accept` for it,
  and SHALL record the failure with `aria run fail`, category `other` and
  reproduction `worker-returned-blocked`, `worker-returned-failed` or
  `worker-returned-no-status`, never text the worker wrote.
- **R1.7** The `orchestrate` skill SHALL say that a handoff whose `status`
  is not `completed` is never given to `aria run accept`: the Lead records
  it with `aria run fail`, category `other` and the reproduction of R1.6
  (SEC-0029-P1).

### R2. As the owner, I want an incomplete handoff to be retried, so that a missing field does not block the run as "no progress"

- **R2.1** WHEN the same `handoff_incomplete` defect repeats with an
  unchanged tree, the controller SHALL NOT block the task or the run for
  lack of progress.
- **R2.2** The limits of three failures of one defect and five failures of
  one task SHALL still count `handoff_incomplete` failures.
- **R2.3** For every other category, two failures in a row of the same
  defect with an unchanged tree SHALL still block.

| Failures of one defect, unchanged tree | `handoff_incomplete` | `verification_failed` |
|---|---|---|
| 1 | `route_to_owner` | `route_to_owner` |
| 2 | `route_to_owner` | `blocked` (no progress) |
| 3 | `blocked` (third failure) | already blocked |

### R3. As the owner, I want the script to parse the controller's JSON, so that a model's wrong pick cannot stop a run

- **R3.1** These control steps SHALL be raw steps: in `aria-plan`, the
  graph check, `run create`, `run plan`, `classify` and `record-review`; in
  `aria-execute`, `status` and `run fail`; in `aria-review`, `run status`
  and `run close`.
- **R3.2** The workflow SHALL read every field it uses from a raw step by
  parsing `stdout` in the script.
- **R3.3** WHEN `stdout` is a JSON object with whitespace around it, or when
  the whole trimmed text is one Markdown code fence, the script SHALL parse
  it. Text before or after a fence is not JSON (SEC-0029-P5).
- **R3.4** IF `stdout` is missing, is not JSON or is JSON but not an
  object, THEN the workflow SHALL treat the step as failed and return a
  diagnosis that names the step and quotes at most 200 characters of the
  output on one line, with control characters, U+2028, U+2029 and U+0085
  escaped. R3.10 to R3.12 name the exceptions.
- **R3.5** `aria-plan` SHALL run the graph check, `run create` and
  `run plan` as three control steps with one exact command each, and SHALL
  take the run id of the third from the parsed output of the second. IF
  the graph check does not report `ok: true`, THEN it SHALL NOT run the
  other two.
- **R3.6** `run start` and `run accept` in `aria-execute` SHALL NOT be raw
  steps: their output carries earlier findings and the tail of the
  project's own check output.
- **R3.7** Every value from a parsed output SHALL pass its pattern check
  before it goes into a command, including the run id of `run create` before
  `run plan` runs (SEC-0029-P4).
- **R3.8** The `controller` agent's instructions SHALL say to return the
  command's stdout complete and unchanged when the prompt asks for
  `stdout`, and its frontmatter SHALL stay as it is.
- **R3.9** The result each workflow returns to the Lead SHALL keep the
  field names it has before this spec.
- **R3.10** IF the `classify` step fails, THEN the plan SHALL count as high
  impact and the security review SHALL run (SEC-0029-P3).
- **R3.11** IF the `record-review` step fails, or the `blocks_dispatch` it
  prints differs from the security result, THEN `aria-plan` SHALL keep the
  security findings in its result and say that the review was not recorded
  (SEC-0029-P3, P8).
- **R3.12** IF the output of `run fail` cannot be parsed, THEN
  `aria-execute` SHALL NOT run the command again; the next `status` decides
  (SEC-0029-P3).
- **R3.13** IF a field the workflow uses has a type other than the expected
  one, THEN the step SHALL count as failed. `ok` and `approval.valid` count
  only when they are exactly `true` (SEC-0029-P4).
- **R3.14** IF the `run_id` of `run plan` differs from that of `run create`,
  or the `run_id` in another raw output differs from the run its command
  named, THEN the step SHALL count as failed (SEC-0029-P4).
- **R3.15** Every string that comes from a parsed output, from an agent's
  `error` or from an exception and goes into a workflow's `diagnosis`,
  `next`, `blocked`, `plan.error` or a `log` line SHALL be quoted once, on
  one line, with at most 200 characters of the source and the escapes of
  R3.4. A value that passed its pattern check (R3.7) may go in as it is
  (SEC-0029-F3, P11).
- **R3.16** IF `record-review` reports `ok: true` for this run with a
  boolean `blocks_dispatch` that differs from the security result, THEN
  `next` SHALL say that this review was not recorded and that a different
  one is. WHEN the recorded one does not block, it SHALL say to record the
  correct review before the approval question. WHEN the recorded one
  blocks, it SHALL say that the controller keeps the blocking record for
  this plan, so the plan has to change or the owner has to decide
  (SEC-0029-F2, P10).
- **R3.17** IF the `tasks` list of `aria status` is empty, THEN the step
  SHALL count as failed (SEC-0029-F4).

### R4. As the owner, I want a garbled answer checked against the run's state, so that it never fails an accepted task

- **R4.1** IF the `accept` step returns no decision (no result, or neither
  `ok: true` nor a finding), THEN `aria-execute` SHALL read
  `aria status` before it records anything.
- **R4.2** WHEN that status says the task is not `running`, `aria-execute`
  SHALL NOT run `aria run fail`, and SHALL report the task as accepted
  only if the status says `completed`.
- **R4.3** WHEN that status says the task is `running`, `aria-execute`
  SHALL record the failure with reproduction `accept-command-error`, as
  before this spec.
- **R4.4** IF that status cannot be read, THEN `aria-execute` SHALL record
  nothing for the task and SHALL stop, naming the task in its diagnosis: the
  other tasks of the round finish, no new round starts, and the result has
  `ok: false` and the outcomes so far (SEC-0029-P7).
- **R4.5** The `accept` step's prompt SHALL tell the controller to run the
  command in the foreground with a timeout of 600000 ms, and to return
  `timed_out: true` when it timed out or moved to the background
  (SEC-0029-P2).
- **R4.6** IF the `accept` step returns `timed_out: true`, THEN `aria-execute` SHALL act as in R4.4, because
  `running` does not prove that `accept` ended.
- **R4.7** IF the agent of a control step throws, THEN the workflow SHALL
  treat it as a step that returned no result: R3.4, R3.10 to R3.12 and R4.1
  to R4.4 apply, and the outcomes, gates and security results already
  collected stay in the result (SEC-0029-F1). A `start` step with no result
  dispatches no worker and records nothing; its outcome and log say that
  the start gave no result, and no new round starts (SEC-0029-P12). The
  same holds for the `security` agent of `aria-plan` and `aria-review`: a
  throw counts as a missing review (SEC-0029-P14).
- **R4.8** The diagnosis of the stop of R4.4 SHALL say what to do with a
  task that is still `running` after `accept` ended: run `aria run accept`
  again by hand, or record `aria run fail` (SEC-0029-F6).

## 5. Constraints and assumptions

- A workflow script cannot run a command or read a file: every output
  passes through an agent. A raw step lowers the risk of a wrong pick but
  a model still copies the text, so R3.4 stays necessary.
- A task whose verification takes over 10 minutes cannot be accepted through
  `aria-execute` without the stop of R4.6. The Lead then waits for `accept`
  to end and runs the workflow again.
- The outputs of the raw steps are small: 0.4 to 2 KB on a run of four
  tasks. `run plan` grows with the tasks.
- The installed plugin (0.2.24) has the defect of R1, so this spec's own
  run uses the manual protocol of the `orchestrate` skill.
- A run already in progress is not affected: no state file, plan contract
  or digest changes.

## 6. Open questions

- None.
