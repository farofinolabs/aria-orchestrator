# Design: stalled tasks

**Spec ID:** 0025
**Status:** Draft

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
```

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `test/stalled-tasks.test.mjs` | `test` | R1, R2, through the CLI as `test/loop.test.mjs` does. |
| `test/follow-run-skill.test.mjs` | `test` | R3.1 to R3.4 on the skill, README and CHANGELOG text. |
| `lib/run-controller.mjs` | `engine` | `observeCommand`: digest, `progress`, `stalled`. |
| `lib/run-state.mjs` | `engine` | `"stalled"` in `DEFECT_CATEGORIES`. |
| `lib/config.mjs`, `schema/aria.config.schema.json` | `engine` | `run.stallMinutes`. |
| `skills/follow-run/SKILL.md`, `README.md`, `CHANGELOG.md` | `content` | R3. |

## 3. The territory digest

`observeCommand` calls `snapshotTree(root)` once per tick, only when a
task is running. For each running task it lists the tree with
`git ls-tree -r -z <tree>` and keeps the entries whose path passes
`pathFitsTerritory(path, task.allowed_paths)`. The digest is
`sha256` of the kept `mode type id path` lines, sorted. A task with no
`allowed_paths` gets no digest (R1.9).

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

## 4. Why nothing acts on its own

The precedent in `recoverLock` (`lib/run-state.mjs`) is that elapsed time
never proves abandonment. A stall is the same evidence, so it only stops
the loop (R1.7). The owner turns it into state with `aria run fail
--category stalled`. That path already records the defect, releases the
task's locks (`releaseTaskLocks`) and applies the attempt limit
(`recordDefect` → `blocked`). After that, `recoverLock` succeeds on its
own terms, because the task is no longer `running`.

## 5. Migrations and rollout

- `loop.json` is local run state. An old file without `progress` reads
  as "no record" (R1.3). Nothing to migrate.
- A new defect category does not change existing defect keys.
- `run.stallMinutes` is optional, so existing configs stay valid.
- `lib/run-controller.mjs` and `lib/run-state.mjs` are plugin guard code,
  so the `plugin-guard-code` impact rule requires a `security` review
  before dispatch and before close.
- The spec needs `lib/` changes, so its run uses the installed plugin's
  controller, not the worktree's `bin/aria`.

## 6. Risks and alternatives considered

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
  Rejected (R1.7).
- **Cost of `snapshotTree` per tick.** It runs only while a task is
  running, and once per tick for all tasks.
