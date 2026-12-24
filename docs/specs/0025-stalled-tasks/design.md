# Design: stalled tasks

**Spec ID:** 0025
**Status:** Implemented (run 20261224T135124Z-d7ac99, commits 10d0434, c0ce28d, 51c37c8; release 0.2.19); every R#.# verified by npm test (1416/1416). R4.3 holds on runs with no accepted task to revalidate (design §4). Known issues: S0025-F1 Low, `aria status` labels a read-only task's progress `loop` while it is measured from the attempt start (display only); S0025-F2 Low, the accepted risk S0025-P3 (no guard stops the main session from running fail or resume on a stall). The owner's one-time manual check (a real follow-run loop stopping on an interrupted agent) is still open.

## 1. Overview

```text
aria run observe
  ├─ summaryCommand (unchanged)
  ├─ snapshotTree(root) once ─► per running task: digest of its territory
  ├─ loop.json: { last_key, observed_at, head, checks,
  │               progress: { T#: { digest, progress_at } } }   R1.1–R1.3
  └─ stalled = running tasks with last progress older than stallMinutes
       non-empty → action "stop" before the idle check             R1.4, R1.5

aria run fail --category stalled   (DEFECT_CATEGORIES + "stalled")  R2.3, R2.4
skills/follow-run: notify on stop; stalled → owner decides          R3
aria status: reads loop.json progress, computes nothing              R4
```

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `test/stalled-tasks.test.mjs` | `test` | R1, R2 and R4, through the CLI as `test/loop.test.mjs` and `test/status-cli.test.mjs` do. |
| `test/follow-run-skill.test.mjs` | `test` | R3.1 to R3.5 on the skill, README and CHANGELOG text. |
| `lib/run-controller.mjs` | `engine` | `observeCommand`: digest, `progress`, `stalled`. |
| `lib/run-state.mjs` | `engine` | `"stalled"` in `DEFECT_CATEGORIES`. |
| `lib/config.mjs`, `schema/aria.config.schema.json` | `engine` | `run.stallMinutes`. |
| `lib/run-controller.mjs` (`summaryCommand`), `lib/experience/run-status.mjs` | `engine` | R4: progress fields and the stalled label. |
| `skills/follow-run/SKILL.md`, `README.md`, `CHANGELOG.md` | `content` | R3. |

## 3. The territory digest

`observeCommand` calls `snapshotTree(root)` once per tick, only when a
task is running. For each running task it lists the tree with
`git ls-tree -r -z <tree>` and keeps the entries whose path passes
`pathFitsTerritory(path, task.allowed_paths)`. The digest is
`sha256` of the kept `mode type id path` lines, sorted. A task with no
`allowed_paths` gets no digest (R1.9).

Every instant read from state goes through one parser: a value that is
not a string, not a valid ISO instant, or later than now reads as absent
(R1.10, R1.11). Reading `loop.json` is wrapped in a `try`; a parse
error reads as no record. Today `observeCommand` parses it with no
`try`, so that changes too. `Math.max` never sees `NaN`: when both
instants are absent, last progress is now.

`loop.json` gains `progress`, keyed by task id. A record is kept only for
tasks in `running` this tick: a task that left `running` loses its
record, so a later attempt starts clean (R1.3). The rest of `loop.json`
and the idle key stay as they are. A tree that changes only inside a
territory must not turn an idle tick into `work` (R1.6).

The stall check comes after the stop states and the approval check, and
before `!changed → idle`:

```js
last = max(Date.parse(state.attempt_started_at), Date.parse(progress_at))
stalled if now - last > stallMinutes * 60_000
```

## 4. Status reads, the loop writes (R4)

`summaryCommand` reads `loop.json` if it exists and, for each `running`
task, takes `progress_at` from `progress.<task>` (source `loop`) or falls
back to `attempt_started_at` (source `attempt_start`). It computes
`minutes` and `stalled` against `run.stallMinutes`. It never calls
`snapshotTree` and never writes (R4.3). The snapshot that already exists
in `readyCommand`/`allTaskStates`, which validates accepted tasks, is taken
only when an accepted task has to be validated, not on every call. This
is the one change outside the progress code, and the final `security`
review checks it. An unreadable `loop.json` reads
as no record.

`observeCommand` calls `summaryCommand` before it updates `loop.json`, so
the summary inside a tick sees the previous tick's record. `observe`
computes its own `stalled` list after the update, and that list decides
the action. The summary's fields are only displayed.

`renderRunStatus` adds `stalled <minutes> min` to a stalled task's line,
and `last progress <minutes> min (<source>)` to every running task in the
standard and debug verbosities.

## 5. Why nothing acts on its own

The precedent in `recoverLock` (`lib/run-state.mjs`) is that elapsed time
never proves abandonment. A stall is the same evidence, so it only stops
the loop (R1.7). The owner turns it into state with `aria run fail
--category stalled`. That path already records the defect, releases the
task's locks (`releaseTaskLocks`) and applies the attempt limit
(`recordDefect` → `blocked`). After that, `recoverLock` succeeds on its
own terms, because the task is no longer `running`.

## 6. Migrations and rollout

- `loop.json` is local run state. An old file without `progress` reads
  as "no record" (R1.3). Nothing to migrate.
- A new defect category does not change existing defect keys.
- `run.stallMinutes` is optional, so existing configs stay valid.
- `lib/run-controller.mjs` and `lib/run-state.mjs` are plugin guard code,
  so the `plugin-guard-code` impact rule requires a `security` review
  before dispatch and before close.
- The spec needs `lib/` changes, so its run uses the installed plugin's
  controller, not the worktree's `bin/aria`.

## 7. Risks and alternatives considered

- **False stalls on long silent work** (a long `npm test` inside a task,
  a read-only review). The cost is one stop and a notification. Rejected
  alternative: a per-task timeout in `task-meta`. It adds a field to every
  plan for a rare case, and the global threshold can be raised.
- **File mtimes instead of a tree digest.** That is stateless and cheaper,
  but it misses deletions, and an mtime in the future would hide a stall.
  Rejected.
- **A heartbeat file each agent touches.** It is precise, but every agent
  prompt would have to change, and a hung agent cannot touch anything
  anyway. Rejected (non-goal).
- **Auto-fail on stall.** It would retry a task whose agent may still be
  alive and writing a moment later, with two writers on one territory.
  Rejected (R1.7), also after a second stall (requirements §6).
- **`fail` after an interrupted session.** It spends an attempt on a
  failure that is not the task's. `resume` already marks the task
  `unknown` for a new start, so the skill names it for that case (R3.4).
- **Cost of `snapshotTree` per tick.** It runs only while a task is
  running, and once per tick for all tasks.
