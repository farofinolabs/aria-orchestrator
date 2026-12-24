# Requirements: stalled tasks

**Spec ID:** 0025
**Status:** Draft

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
- Changing `aria status` or `aria run resume`.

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
  `aria run fail <run> <task> --category stalled`.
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
- **R3.4** The README SHALL describe `run.stallMinutes` and what a stall
  stop means. `CHANGELOG.md` SHALL list the change under `## Unreleased`.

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

## 6. Open questions

- Is 30 minutes the right default? The article used 25.
- After a second stall of the same task, should `follow-run` be allowed
  to fail it on its own? This spec says no (R3.3).
- Should `aria status` show stalled tasks too? Not here (non-goals).
