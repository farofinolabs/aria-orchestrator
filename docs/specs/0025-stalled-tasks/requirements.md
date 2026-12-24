# Requirements: stalled tasks

**Spec ID:** 0025
**Status:** Implemented (run 20261224T135124Z-d7ac99, commits 10d0434, c0ce28d, 51c37c8; release 0.2.19); every R#.# verified by npm test (1416/1416). R4.3 holds on runs with no accepted task to revalidate (design §4). Known issues: S0025-F1 Low, `aria status` labels a read-only task's progress `loop` while it is measured from the attempt start (display only); S0025-F2 Low, the accepted risk S0025-P3 (no guard stops the main session from running fail or resume on a stall). The owner's one-time manual check (a real follow-run loop stopping on an interrupted agent) is still open.

## 1. Summary

A task in `running` has no deadline. When the agent that owns it hangs in
silence, or dies (a plan usage limit, a closed laptop, a crashed session),
the run's state never changes, so `aria run observe` answers `idle` on
every tick and `/loop /aria-orchestrator:follow-run` spends ticks forever
without telling anyone. The task's locks stay held too: `recoverLock`
refuses, correctly, while the task state says `running`. The trigger was
an article on scheduled agents ("A semana do agente", Cleber Lecheta,
13/12/2026): its executor needed a watchdog for silent hangs, and a usage
limit killed one of its runs. This spec makes `observe` notice a running
task with no observable progress, stop the loop with a reason, and leave
the decision to the owner. The `follow-run` skill notifies the owner when
it stops.

## 2. Goals

- A running task whose territory has not changed for `run.stallMinutes`
  turns the next `observe` into `stop`, naming the task and the minutes
  (R1).
- Nothing changes on its own: no task is failed, no lock is released and
  no agent is retried because of elapsed time (R1.7).
- The owner can record the decision with `aria run fail --category
  stalled`, which already releases the task's locks and counts toward the
  attempt limit (R2).
- The owner learns of a `stop` without reading the terminal (R3).
- `aria status` shows how long each running task has gone without
  progress, from what the loop recorded (R4).

## 3. Non-goals

- Retrying, re-dispatching or killing an agent. The controller does not
  know the subagent's process, and a retry is the owner's decision.
- Recovering a lock by elapsed time. `recoverLock` in `lib/run-state.mjs`
  recovers only when the holder's state proves abandonment ("Elapsed time
  is never enough"); that decision stays.
- A heartbeat protocol that agents write. Progress is read from the
  worktree, which agents already write.
- Running the loop from cron, launchd or `claude -p`, or an exit code for
  `observe`. That is a later spec.
- Stalls on another host or in another clone.
- Changing `aria run resume`, or making `aria status` compute progress:
  status only reads what the loop recorded (R4.3).

## 4. User stories and acceptance criteria

"Territory" is the task's `allowed_paths` as `pathFitsTerritory` reads
them. "Last progress" of a running task is the later of its
`attempt_started_at` and its recorded `progress_at`.

### R1. As the owner, I want a silent task to stop the loop, so that a dead agent does not hold the run while the loop reports nothing

- **R1.1** WHEN `aria run observe` runs and a task is `running`, the
  controller SHALL record in the run's `loop.json`, for that task, a
  digest of the working tree's entries inside its territory and a
  `progress_at` instant.
- **R1.2** WHEN a running task's territory digest differs from the one
  recorded on the previous tick, the controller SHALL set its
  `progress_at` to the current instant.
- **R1.3** WHEN a running task has no record in `loop.json` (the first
  tick, or an unreadable file), the controller SHALL set its
  `progress_at` to the current instant, so a first observation never
  reports a stall.
- **R1.4** IF a running task's last progress is older than
  `run.stallMinutes`, THEN `observe` SHALL return `action: "stop"` with
  a `stalled` list holding, per task, `task`, `owner`, `last_progress_at`
  and `minutes`, and a `reason` that names each task, its minutes and
  `aria run fail <run> <task> --category stalled --repro "<case>"` (`--repro` is required by the CLI).
- **R1.5** The R1.4 stop SHALL take precedence over `idle`.
- **R1.6** WHILE no running task is stalled, `observe` SHALL return the
  same `action` and `reason` as before this spec, with `stalled: []`.
- **R1.7** The controller SHALL NOT change a task's state, record a
  defect, or release or recover a lock because a task is stalled.
- **R1.8** WHEN a path outside a running task's territory changes, that
  task's `progress_at` SHALL NOT change. A live sibling task does not
  hide a dead one.
- **R1.9** WHERE a task has no `allowed_paths`, its last progress SHALL
  be its `attempt_started_at`.
- **R1.10** IF `loop.json` cannot be parsed, or a recorded `progress_at`
  is not a valid ISO instant or is later than the current instant, THEN
  the controller SHALL treat the record as absent (R1.3) and SHALL NOT
  throw.
- **R1.11** IF a running task's `attempt_started_at` is missing, not a
  valid ISO instant, or later than the current instant, THEN its last
  progress SHALL be its recorded `progress_at` alone, and a stall SHALL
  never be computed from a value that is not a number.

### R2. As the owner, I want to record a stall as a failure, so that the run moves on through the paths that already exist

- **R2.1** The config SHALL accept `run.stallMinutes`, an integer from 5
  to 1440, defaulting to 30 when absent.
- **R2.2** IF `run.stallMinutes` is not an integer from 5 to 1440, THEN
  `aria validate config` SHALL report it, naming the key and the value
  found.
- **R2.3** WHEN the owner runs `aria run fail <run> <task> --category
  stalled`, the controller SHALL accept the category, mark the task
  `failed` and release its locks, as for any other category.
- **R2.4** WHEN a task has failed with `stalled` as many times as the
  attempt limit allows, the controller SHALL block the run, as for any
  other category.

### R3. As the owner, I want to be told when the loop stops, so that a stop does not wait for me to open the terminal

- **R3.1** WHEN `observe` returns `stop`, the `follow-run` skill SHALL
  tell the Lead to send one push notification, when the session offers
  a notification tool, holding the run id and the controller's `reason`.
- **R3.2** The `follow-run` skill SHALL say that the notification holds
  only the controller's output, never handoff text, check output or
  pull request comments.
- **R3.3** WHEN the stop has a non-empty `stalled` list, the `follow-run`
  skill SHALL tell the Lead to bring the decision to the owner (fail the
  task with `stalled`, or keep waiting) and SHALL NOT run `aria run fail`
  on its own.
- **R3.4** WHEN the owner knows the stall comes from an interrupted
  session (a plan usage limit, a closed session or laptop), the
  `follow-run` skill SHALL name `aria run resume <run>` as the option
  instead of `aria run fail`. `resume` marks the running task `unknown`
  for a new start without using an attempt.
- **R3.5** The README SHALL describe `run.stallMinutes` and what a stall
  stop means. `CHANGELOG.md` SHALL name `run.stallMinutes`, in
  `## Unreleased` or in a released section, so the check stays green
  after the release close-out moves the entry.

### R4. As the owner, I want `aria status` to show how long each running task has gone without progress, so that a stall notification can be checked where I look first

- **R4.1** WHEN `aria status` reports a run with a task in `running`, the
  summary SHALL give that task `last_progress_at`, `minutes` and
  `progress_source`. The source is `loop` when the run's `loop.json`
  holds a `progress` record for the task, and `attempt_start` otherwise.
- **R4.2** IF a running task's `minutes` exceed `run.stallMinutes`, THEN
  its summary entry SHALL carry `stalled: true`, and the rendered status
  SHALL label the task as stalled, with its minutes.
- **R4.3** Computing the R4.1 fields SHALL NOT write `loop.json` or call
  `snapshotTree`. The file's bytes, and the count of loose objects in
  `.git/objects`, are the same before and after `aria status` on a run
  where no accepted task has to be revalidated. (Validating an accepted
  task, carried or a dependency of a pending one, needs the current tree.
  That snapshot predates this spec, and `readyCommand` takes it only when
  such a task exists.)
- **R4.4** WHILE no task is `running`, the summary entries SHALL carry
  none of the R4.1 fields.

## 5. Constraints and assumptions

- A live agent writes inside its territory more often than once every
  `run.stallMinutes`. A task that thinks or runs a long command for longer
  without writing is reported as stalled. It costs only a stop, and the
  owner can raise the threshold.
- A read-only task (no `allowed_paths`) gives no signal from the
  worktree, so R1.9 measures it from its start. A long review on a low
  threshold is reported, and nothing else happens.
- `observe` already runs once per tick, and the digest reuses the tree
  it computes. The cost on a large worktree is one `snapshotTree` per
  tick.
- Tests set the clock by rewriting `attempt_started_at` and
  `progress_at` in the run's files. No clock is injected into the CLI.

## 6. Decisions (owner, 2026-12-24)

- **Default of 30 minutes, not the article's 25.** The signal here is a
  write inside the territory, which is sparser than a log line. A long
  `npm test` or a read-only review passes 25 minutes without writing,
  and every false stall costs the owner's attention. The retro can tune
  `run.stallMinutes` later.
- **`follow-run` never fails a task on its own, even after a second
  stall (R3.3).** A second stall is the same time-only evidence. Failing
  and re-dispatching a task whose agent is still alive puts two writers
  on one territory, and a retry after a usage limit dies the same way.
  Revisit with retro data on real and false stalls.
- **`aria status` shows progress, read-only (R4).** It is the first
  command the owner runs after a notification. It reads what the loop
  recorded and computes nothing.
- **Interrupted sessions resume instead of failing (R3.4).**

## 7. Open questions

- None.
