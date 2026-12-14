# Tasks: read a running task's territory from the approved plan

**Spec ID:** 0018
**Status:** Implemented (R1.1 to R4.2, v0.2.12; run 20261214T131334Z-69c3fa, 753/753 tests). Accepted risks SEC-0018-P2/T1 and SEC-0018-F1 in tasks.md; R4.2 holds for assertions, with the guard-test helper `startTask` changed (disclosed in T1)

## Tasks

- [x] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5 — landed 5afbbf2

  Write the tests in the files of `design.md` §4, with the fixtures of
  §5. Each "edited after the approval" case records the approval,
  starts the task, then rewrites `tasks.md` in the fixture.

  - R1.1, R1.2: a task approved with `allowed_paths: [docs/a.md]`;
    after start, `tasks.md` adds `docs/b.md`; the change writes
    `docs/b.md`; `accept` refuses with `outside the allowed_paths`
    naming `docs/b.md`. Without the `tasks.md` edit, a change to
    `docs/a.md` is accepted.
  - R1.3, R1.4: after start, `tasks.md` replaces the task's
    verification with a command that would create a marker file;
    `accept` runs the approved command, the marker file does not
    exist, and the evidence lists only the approved command.
    `verify` behaves the same.
  - R1.5: two tasks of different owners; after both start, `tasks.md`
    widens the second task's `allowed_paths` to cover a file the first
    task changed outside its own territory; `accept` of the first
    task still refuses that file.
  - R1.6: after start, `tasks.md` changes the task's owner; `accept`
    with a handoff whose `agent` is the approved owner has no owner
    finding; `fail` routes to the approved owner.
  - R2.1 to R2.4 (`approvedRunPlan` in `test/run-state.test.mjs`):
    returns the plan from `approved-plan.json`; with no
    `approved-plan.json`, returns `plan.json` when it hashes to the
    approval and `null` when it does not; with an `approved-plan.json`
    that does not hash, returns `null` even when `plan.json` does;
    returns `null` for a run with no approval, a non-JSON file and a
    plan naming another spec.
  - R2.3 (CLI): `accept`, `verify` and `fail` on a run whose
    `approved-plan.json` was altered each exit non-zero with
    `approved plan` in the error.
  - R2.5: a task added to `tasks.md` after the approval is refused by
    `verify` with `not in the approved plan`.
  - R3.1, R3.2 (`test/tool-guard.test.mjs`): a running `content` task
    approved on `docs/a.md`; after start, `tasks.md` adds `docs/b.md`;
    a Write by `content` to `docs/b.md` is denied with the
    out-of-territory reason; to `docs/a.md` it is allowed. The same
    with a running `lead` task (spec 0016 fixture).
  - R3.3: after start, `tasks.md` gives the task to another agent; a
    Write by that agent to the task's path is denied; by the approved
    owner it is allowed.
  - R3.4: with the run's `approved-plan.json` altered, a Write by the
    owner to the task's path is denied.
  - R3.5: with a running task, the Lead may still write
    `<specs.dir>/<spec>/tasks.md` and `.aria/handoffs/x.json`.

  Record the red run in the handoff, listing the tests that pass before
  T2 (R3.5 and the R2.2 `plan.json` case may) and why.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-cli.test.mjs
    - test/run-state.test.mjs
    - test/tool-guard.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
    - node --check test/run-state.test.mjs
    - node --check test/tool-guard.test.mjs
  ```

- [x] **T2** Read the approved plan in the controller and the guard (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R4.2 — landed e21f2b2 (attempt 3)

  Implement `design.md` §1: `approvedRunPlan` in `lib/run-state.mjs`;
  `planTask` and `withoutConcurrentWork` in `lib/run-controller.mjs`;
  `activeTasks` and `actorTerritory` in `hooks/tool-guard.mjs`. Make
  T1's tests pass without editing them, and keep every existing test
  green.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/run-state.mjs
    - lib/run-controller.mjs
    - hooks/tool-guard.mjs
  verification:
    - npm test
  ```

- [x] **T3** Close-out: rerun the suite and write the CHANGELOG (`content`) → R4.1, R4.2 — landed 0212957

  Run `npm test` and `node bin/aria.mjs validate contracts` and report
  the counts in the handoff; the Lead records them in this file's Done
  criteria after `aria run close`. Add one `## Unreleased` line to
  `CHANGELOG.md` for #102 (R4.1). This task never writes this spec's
  files. Do not bump the version: the Lead does that after
  `aria run close` (`CLAUDE.md`).

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Lead checks before accepting

- T1: the red run fails on R1, R2 and R3 assertions. `git diff -U0` of
  the three test files only adds lines, unless the handoff justifies a
  change.
- T2: the `lib/run-controller.mjs` diff touches only `planTask`,
  `withoutConcurrentWork`, its call in `acceptCommand`, and optionally
  `approvedSourcePlan` delegating to `approvedRunPlan` with the same
  result. `runContract`, `approvalStatus`, `planDigest`,
  `recordApproval` and `closeCommand` are unchanged. The
  `hooks/tool-guard.mjs` diff touches only `activeTasks` and
  `actorTerritory` (and imports). Any other change goes back to
  `security` before accept. A non-empty diff under `hooks/` goes to
  `security` before accept.
- T2: the spec 0014 tests (`R1.3` to `R1.5 (0014)`) and the spec 0016
  running-`lead` tests pass unchanged (R4.2).

## Manual/external verification

- None beyond the tests. The impact is high (`lib/**`, `hooks/**`):
  `security` reviews the plan before dispatch and the committed change
  before close.

## Run notes (run 20261214T131334Z-69c3fa)

- T2 attempt 1 was not accepted: the `aria-execute` controller step runs
  `aria run accept` under a 120 s Bash limit, and `npm test` takes about
  165 s here, so the accept never finished. From then on the Lead ran
  `start` and `accept` by hand (manual protocol), with the workers
  dispatched directly.
- T2 attempt 2 fixed SEC-0018-P3 (`activeTasks` spreads the task state
  first; the plan cache is keyed by the manifest's run id). Its handoff
  was refused for missing evidence entries; attempt 3 resent it with
  evidence for every requirement, with no code change.
- `security` reviewed the `hooks/` diff after T2 (blocks: no;
  SEC-0018-T2 cleared the `startCommand` lookup change) and the whole
  change before close (blocks: no).
- R4.2: every spec 0014 and 0016 test assertion is unchanged, but T1
  changed the guard-test helper `startTask` (and `startLeadTask`) to
  record a fake approval, since a running task with no approved plan now
  gets no territory. The handoff disclosed it.

## Accepted risks

- SEC-0018-P2 / SEC-0018-T1 (Low): the guard reads a running task's
  territory and `owner_problems` from the plan as approved, so a change
  to `aria.config.json` mid-run reaches the guard only when `close`
  voids the approval through the governance digest.
- SEC-0018-F1 (Low): spec 0016 R4.6 now reads "the approved plan's node
  has owner problems". A path that R2 refuses, added to `tasks.md`
  mid-run, stays denied, but no longer removes the task's approved
  territory; `close` still voids the approval. The 0016 R4.6 tests now
  prove the approved-plan form.

## Done criteria

- [x] `npm test` green (753 of 753 after T3; `aria gate` 4/4,
  `validate contracts` 0 findings).
- [x] Every R#.# verified by `npm test` or T3's CHANGELOG line (final
  security review mapped each one; two R2.3 cases are unit-level only).
- [x] `security` reviewed the plan before dispatch and the change before
  done.
- [x] After `aria run close`: `aria usage` table in the pull request,
  version bumped and CHANGELOG section written (`CLAUDE.md`), `Status:`
  updated in the three files.
- [ ] Issue #102 closed by the pull request. Open: the PR says
  `Fixes #102`, so it closes on merge.
- [x] The draft pull request marked ready for review.
