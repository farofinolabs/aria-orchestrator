# Tasks: stalled tasks

**Spec ID:** 0025
**Status:** Implemented (run 20261224T135124Z-d7ac99, commits 10d0434, c0ce28d, 51c37c8; release 0.2.19); every R#.# verified by npm test (1416/1416). R4.3 holds on runs with no accepted task to revalidate (design §4). Known issues: S0025-F1 Low, `aria status` labels a read-only task's progress `loop` while it is measured from the attempt start (display only); S0025-F2 Low, the accepted risk S0025-P3 (no guard stops the main session from running fail or resume on a stall). The owner's one-time manual check (a real follow-run loop stopping on an interrupted agent) is still open.

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task. No task here owns
     this spec's directory. -->

## Tasks

- [x] **T1** Write the failing tests for stall detection, the config key, the category, the status fields and the skill text (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4 — landed: test/stalled-tasks.test.mjs, test/follow-run-skill.test.mjs (78ec356, 10d0434)

  Create `test/stalled-tasks.test.mjs`, built on `test/helpers/run-cli.mjs`
  and `test/helpers/workspace.mjs` as `test/loop.test.mjs` is. Approve a
  run, `select` it, and `start` a task. Cases:
  - **R1.1, R1.3:** the first `observe` writes `progress.<task>` with a
    digest and `progress_at`, and reports `stalled: []`.
  - **R1.2:** write a file inside the territory, then `observe`:
    `progress_at` moves forward.
  - **R1.4, R1.5:** move `attempt_started_at` and `progress_at` 31 minutes
    back, then `observe` twice without changes. Both ticks answer `stop`
    (not `idle`), with `stalled[0]` holding `task`, `owner`,
    `last_progress_at` and `minutes >= 31`, and a `reason` that names the
    task and `--category stalled --repro`.
  - **R1.6:** with recent progress, the action and reason are the same as
    in the existing `loop.test.mjs` cases, and `stalled` is `[]`.
  - **R1.7:** after a stall stop, the task state is still `running`, the
    defects file is unchanged and the lock file is still there.
  - **R1.8:** two running tasks with disjoint territories. Write only in
    T-a's territory and move both clocks back: only T-b is stalled.
  - **R1.10:** a `loop.json` that is not JSON, and one whose `progress_at`
    is `"garbage"` or one hour in the future: `observe` exits 0 and
    treats the record as absent (no stall on that tick, `progress_at`
    rewritten to now).
  - **R1.11:** `attempt_started_at` set to `"garbage"`, with a recorded
    `progress_at` 31 minutes back: the task is stalled; with no record,
    it is not.
  - **R1.9:** a task with `allowed_paths: []` and `attempt_started_at`
    31 minutes back is stalled even after a write elsewhere.
  - **R2.1, R2.2:** `run.stallMinutes: 10` changes the threshold (an
    11-minute gap stalls). `4`, `1441` and `"30"` are reported by
    `aria validate config` with the key and the value.
  - **R2.3, R2.4:** `fail --category stalled --repro "<case>"` marks the task `failed` and
    removes the task's own locks. Repeated up to the attempt limit, it blocks the run.
    Locks: `releaseTaskLocks` releases only a task's `resource:` keys. The
    `worktree:` lock belongs to the run and stays until `close` or `cancel`,
    for every category. So use a task with an `exclusive_resources` entry
    and assert that its `resource:` lock is gone and the `worktree:` lock
    is still there, never an empty lock directory.
  - **R4.1:** `aria status --json` on a running task with a `loop.json`
    record gives `progress_source: "loop"` and that `last_progress_at`.
    Without a record it gives `attempt_start` and `attempt_started_at`.
  - **R4.2:** with both instants 31 minutes back, the entry has
    `stalled: true` and the text output labels the task stalled with its
    minutes.
  - **R4.3:** on a run without carried tasks, the bytes of `loop.json`
    and the count of loose objects in `.git/objects` are equal before
    and after `aria status`, and a run with no `loop.json` still has none after it.
  - **R4.4:** a run with no running task has none of the fields.

  Create `test/follow-run-skill.test.mjs` (R3): `skills/follow-run/SKILL.md`
  tells the Lead to notify on `stop` with the run id and the `reason`,
  limits the notification to the controller's output, and for `stalled`
  brings the decision to the owner without running `aria run fail`. For a
  stall from an interrupted session, it names `aria run resume`.
  `README.md` names `run.stallMinutes`, and `CHANGELOG.md` has an entry
  (R3.5: it names `run.stallMinutes`, without requiring the
  `## Unreleased` heading).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/stalled-tasks.test.mjs
    - test/follow-run-skill.test.mjs
  expect_red:
    - node --test test/stalled-tasks.test.mjs
    - node --test test/follow-run-skill.test.mjs
  verification:
    - node --check test/stalled-tasks.test.mjs
    - node --check test/follow-run-skill.test.mjs
  ```

- [x] **T2** Detect stalled tasks in `observe` and show progress in `status`, add the config key and the category (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R2.1, R2.2, R2.3, R2.4, R4.1, R4.2, R4.3, R4.4 — landed: lib/ and schema/ (c0ce28d)

  As in design.md §3 to §5. The idle key is unchanged. `stalled` is
  computed only after the stop-state and approval checks.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/run-controller.mjs
    - lib/run-state.mjs
    - lib/config.mjs
    - schema/aria.config.schema.json
    - lib/experience/run-status.mjs
  verification:
    - node --test test/stalled-tasks.test.mjs
    - node --test test/loop.test.mjs
    - node --test test/status-cli.test.mjs
  ```

- [x] **T3** Notify on stop and document the threshold (`content`) → R3.1, R3.2, R3.3, R3.4, R3.5 — landed: skills/follow-run/SKILL.md, README.md, CHANGELOG.md (51c37c8)

  In `skills/follow-run/SKILL.md`, step 2 `stop`: one push notification
  when the session offers a notification tool (run id and `reason` only).
  For a non-empty `stalled`, give the owner the decisions and run
  nothing: `aria run fail <run> <task> --category stalled --repro "<case>"`,
  keep waiting, or
  `aria run resume` when the session was interrupted. In `README.md`, document `run.stallMinutes` beside the other
  `run.*` keys. Add the `CHANGELOG.md` entry under `## Unreleased`. Add to
  the existing text; do not rewrite it.

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - skills/follow-run/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/follow-run-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Run the full suite on the integrated change (`test`) → R1.4, R1.7, R2.3, R3.1, R4.3 — landed: npm test 1416/1416, validate contracts 0 findings (accepted, no files)

  Reruns every test together once T2 and T3 are accepted; writes
  nothing. After `aria run close`, the Lead writes the close-out commit
  (version, CHANGELOG section, `Status:`) and marks the pull request
  ready.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- `security` (plan and final diff): the `plugin-guard-code` impact rule
  covers every path of T2 and `skills/follow-run/SKILL.md`. The final
  review checks that the only change in `lib/run-state.mjs` is
  `"stalled"` in `DEFECT_CATEGORIES` (lock code untouched), that
  `observeCommand` writes no task state, defect or lock on a stall
  (R1.7), and that the stalled branch of the skill gives the Lead no
  command to run (S0025-P5, S0025-P3). It also covers the close-out
  version bump in `package.json`.
- Accepted risk (S0025-P3): no guard stops the main session from running
  `aria run fail` or `aria run resume` on a stall. R3.3 rests on the
  skill's wording, and the owner accepts it with this plan.
- T3 depends on T2 (S0025-P4), so `validate contracts` in T3 never runs
  on a half-written `lib/`.
- The owner, once: a real `/loop /aria-orchestrator:follow-run` with an
  agent interrupted mid-task stops with a stall and sends one
  notification.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [ ] The pull request marked ready for review.
