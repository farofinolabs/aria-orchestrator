# Requirements: read a running task's territory from the approved plan

**Spec ID:** 0018
**Status:** Implemented (R1.1 to R4.2, v0.2.12; run 20261214T131334Z-69c3fa, 753/753 tests). Accepted risks SEC-0018-P2/T1 and SEC-0018-F1 in tasks.md; R4.2 holds for assertions, with the guard-test helper `startTask` changed (disclosed in T1)

## 1. Summary

While a task runs, the tool guard (`actorTerritory` in
`hooks/tool-guard.mjs`) and `aria run accept`, `verify` and `fail` (through
`planTask` in `lib/run-controller.mjs`) read the task's `allowed_paths`,
owner and `verification` from `tasks.md` on disk. Only `aria run start`
checks that `tasks.md` still matches the approval. The 0016 security review
found the gap (SEC-0016-T5, SEC-0016-U2, SEC-0016-V4; issue #102): a writer
whose territory covers the spec directory can widen a running task's
`allowed_paths` in `tasks.md`, the task writes there, `accept` passes, and
reverting `tasks.md` before `run close` makes the plan digest match the
approval again. This spec makes every check made during a running task read
the plan the owner approved, `approved-plan.json` (spec 0014 R1.1).

## 2. Goals

- Editing `tasks.md` after the approval changes neither the paths the guard
  lets a running task's owner write, nor the paths `accept` lets that task's
  change hold, nor the commands `accept` and `verify` run.
- A running task whose approved plan cannot be read, or does not hash to
  the recorded approval, gets no territory from that plan and cannot be
  accepted (fail closed).

## 3. Non-goals

- Any change to the plan contract's shape, to `planDigest`, to
  `record-approval` or to what `approved-plan.json` holds (spec 0014 R1).
  Existing approvals stay valid.
- `aria run plan`, `aria status`, readiness and `aria run close` keep
  reading `tasks.md`. A `tasks.md` that differs from the approval still
  voids it there, as today (`approvalStatus`).
- `aria run start` keeps its check that `tasks.md` matches the approval
  (`requireValidApproval`); it is not relaxed.
- The Lead's own territory during a run (`<specs.dir>/<spec>/**` and
  `.aria/handoffs/**`) is unchanged. Editing `tasks.md` mid-run stays
  allowed and still voids the approval at `close`.
- Checking the approval's provenance (registry event, hook digest) inside
  the tool guard. The guard checks the digest only; `start` and `close`
  keep the provenance check (spec 0011).
- Items 1 and 2 of issue #70: spec 0019.
- Writing `approved-plan.json` into runs approved before spec 0014. Their
  `plan.json` is used when it hashes to the approval (R2.2).

## 4. User stories and acceptance criteria

### R1. As the owner, I want `accept`, `verify` and `fail` to use the plan I approved, so that a `tasks.md` edited during the run cannot widen a task or swap its check

- **R1.1** WHEN `aria run accept` checks a running task's change against
  its `allowed_paths`, the system SHALL take those paths from the run's
  approved plan.
- **R1.2** IF `tasks.md` was edited after the approval to add a path to a
  running task's `allowed_paths`, and the task's change holds a file that
  only the added path covers, THEN `aria run accept` SHALL refuse the task
  with the `outside the allowed_paths` finding naming that file.
- **R1.3** WHEN `aria run accept` or `aria run verify` runs a task's
  verification, the system SHALL run the commands listed for that task in
  the approved plan.
- **R1.4** IF `tasks.md` was edited after the approval to change a running
  task's `verification`, THEN `aria run accept` SHALL NOT run any command
  that appears only in `tasks.md`.
- **R1.5** WHEN `aria run accept` checks whether a file outside the task's
  territory belongs to another task of the run (concurrent work), the
  system SHALL take that other task's `allowed_paths` from the approved
  plan.
- **R1.6** WHEN `aria run accept` compares the handoff's `agent` with the
  task's owner, and when `aria run fail` routes a failure, the system SHALL
  take the owner from the approved plan.

### R2. As the owner, I want the approved plan read only when it is provably the one I approved, so that a missing or altered file never falls back to `tasks.md`

- **R2.1** The system SHALL read a run's approved plan from
  `approved-plan.json` in the run directory.
- **R2.2** IF the run has no `approved-plan.json` (approved before spec
  0014), THEN the system SHALL read the run's `plan.json` instead, under
  the same check as R2.3.
- **R2.3** IF the run has no recorded approval, or the plan file read
  under R2.1 or R2.2 is not valid JSON, names another spec than the run's
  manifest, or does not hash (`planDigest`) to the manifest's
  `approval.digest`, THEN `aria run accept`, `verify` and `fail` SHALL
  refuse with an error that contains `approved plan`, and the system SHALL
  NOT read the task from `tasks.md`.
- **R2.4** IF `approved-plan.json` exists and fails the check of R2.3,
  THEN the system SHALL NOT fall back to `plan.json` (as spec 0014 R1.5).
- **R2.5** IF the task named to `accept`, `verify` or `fail` is not in the
  approved plan (it was added to `tasks.md` after the approval), THEN the
  command SHALL refuse with an error that contains
  `not in the approved plan`.

### R3. As the owner, I want the tool guard to give a running task the territory I approved, so that a widened `tasks.md` cannot let its owner write further

- **R3.1** WHILE a task runs, the tool guard SHALL build that task's
  contribution to its owner's territory from the task's owner and
  `allowed_paths` in the run's approved plan.
- **R3.2** IF `tasks.md` was edited after the approval to add a path to a
  running task's `allowed_paths`, THEN the tool guard SHALL deny that
  task's owner a write to a file only the added path covers, with the
  reason the guard gives today for a path outside the territory.
- **R3.3** IF `tasks.md` was edited after the approval to change a running
  task's owner, THEN the tool guard SHALL give that task's `allowed_paths`
  to the approved owner only, and the new owner named in `tasks.md` SHALL
  get no territory from that task.
- **R3.4** IF a running task's approved plan cannot be read or fails the
  check of R2.3, THEN the tool guard SHALL add no territory from that
  task, so a write by its owner outside every other running task's
  territory is denied.
- **R3.5** WHILE a task runs, the tool guard SHALL keep giving the Lead
  `<specs.dir>/<spec>/**` and `.aria/handoffs/**`, and the controller
  agents `.aria/handoffs/**`, as it does today.

### R4. As the Lead, I want the 0016 accepted risk retired in the record, so that later specs stop working around it

- **R4.1** WHEN this spec ships, `CHANGELOG.md` SHALL list, under
  `## Unreleased`, that the guard and `accept` read a running task's
  territory and verification from the approved plan, citing #102.
- **R4.2** The system SHALL keep every existing test of spec 0014 (the
  `--carry` source plan) and spec 0016 (a running `lead` task's
  territory) passing unchanged.

## 5. Constraints and assumptions

- `approved-plan.json` hashes to `approval.digest` when read back
  (`canonicalJson` is stable over a JSON round trip); spec 0014's R1.5 test
  already relies on it.
- `.aria/runs/**` is run state that the tool guard denies to every writer
  (spec 0017 R1.5), so the manifest's digest and `approved-plan.json` are
  not writable through the tools the guard sees.
- The guard runs on every tool call. Reading and hashing one plan per
  running run must stay cheap: at most three tasks run at once
  (`MAX_CONCURRENT_TASKS`), usually in one run.

## 6. Open questions

- None. The issue states the expected behaviour; the fallback for runs
  approved before spec 0014 follows spec 0014 R1.4 and R1.5.
