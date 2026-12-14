# Design: read a running task's territory from the approved plan

**Spec ID:** 0018
**Status:** Implemented (R1.1 to R4.2, v0.2.12; run 20261214T131334Z-69c3fa, 753/753 tests). Accepted risks SEC-0018-P2/T1 and SEC-0018-F1 in tasks.md; R4.2 holds for assertions, with the guard-test helper `startTask` changed (disclosed in T1)

## 1. Approach

**One reader (R2).** Add to `lib/run-state.mjs`, next to `runContract`:

```js
// The plan the owner approved for this run, or null (R2.1 to R2.4).
export function approvedRunPlan(root, manifest)
```

It returns `null` when `manifest.approval` is missing. Otherwise it reads
`<run>/approved-plan.json` if that file exists, and `<run>/plan.json` only
if it does not (R2.2, R2.4). It returns the parsed plan only when it is an
object with `spec === manifest.spec`, an array `nodes`, and
`planDigest(plan) === manifest.approval.digest`. Any read or parse error
returns `null`. It never throws and never reads `tasks.md`.

`approvedSourcePlan` in `lib/run-controller.mjs` (the `--carry` source)
already does the same file choice and digest check, plus its provenance
checks. It may call `approvedRunPlan` for the first part. Its behaviour and
its tests (spec 0014 R1.3 to R1.5, R2.3) do not change (R4.2).

**Controller (R1, R2.3, R2.5).** In `lib/run-controller.mjs`:

- `planTask(root, manifest, taskId)` reads `approvedRunPlan`. A `null`
  plan throws `run <id> has no readable approved plan (approved plan
  digest mismatch, missing or unreadable)`. A task id not in its nodes
  throws `<task> is not in the approved plan of <spec>`. `planTask`
  serves `start`, `verify`, `accept` and `fail`.
- `startCommand` keeps `requireValidApproval` before anything else, so at
  `start` the approved plan and `tasks.md` are the same plan.
- `withoutConcurrentWork` iterates the approved plan's nodes, not
  `runContract`'s (R1.5). It gets them from the caller (`acceptCommand`
  already has the plan from `planTask`), so one plan is read per command.
- `verifyTask` and `compareHandoffToDelta` (`lib/run-evidence.mjs`) keep taking the `task` object; it now
  comes from the approved plan, so R1.1, R1.3, R1.4 and R1.6 follow.
- `runContract`, `approvalStatus`, `readiness`, `closeCommand`,
  `planCommand` and `statusCommand` are unchanged (non-goals).

**Tool guard (R3).** In `hooks/tool-guard.mjs`:

- `activeTasks` already reads each running run's manifest; it adds the
  manifest to each task entry it returns (`manifest`), so the guard reads
  it once.
- `actorTerritory` replaces `buildExecutionGraph(specsDir, task.spec,
  config)` with `approvedRunPlan(root, task.manifest)`, cached per run id
  within one call. It finds the node by `task.task_id`, skips it when the
  plan is `null`, the node is missing, or the node has `owner_problems`
  (R3.4), and adds `node.allowed_paths` when `node.owner === actor`
  (R3.1, R3.3).
- The Lead's spec-directory and handoffs entries and the controller's
  handoffs entry are untouched (R3.5).
- `buildExecutionGraph` stays imported only if another use remains.

## 2. Migrations and rollout

No stored data changes. Runs approved after spec 0014 already hold
`approved-plan.json`. A run approved earlier and still `running` reads its
`plan.json` when that file hashes to its approval (R2.2); if a later
`run plan` rewrote it, its running task gets no territory and cannot be
accepted until the run is cancelled and re-created (`--carry`), which
needs a new approval. That is the safe failure. `fail` refuses too in that case (R2.3);
`aria run cancel` does not use `planTask` and stays the way out.

## 3. Risks and alternatives considered

- **Re-hash `tasks.md` in the guard and deny every write when it differs
  from the approval.** Rejected: the Lead may legitimately edit
  `tasks.md` mid-run (owner decisions, checked boxes), and a denial of
  every write would stall the run for a note; the approval is still
  voided at `close`.
- **Copy `allowed_paths` into the task state at `start`.** Rejected: task
  state is a second copy of the plan with no digest binding; the approved
  plan already exists and is digest-checked.
- **Check provenance in the guard too.** Rejected for cost on every tool
  call; `start` and `close` check it, and run state is not writable
  through guarded tools (non-goal).
- **Residual:** a process outside the guard's view (a terminal the owner
  runs, an obfuscated command the textual heuristic misses) could rewrite
  `approved-plan.json` and the manifest's digest together. Same residual
  as spec 0014 (SEC-0014-R2); unchanged here.

## 4. Requirement coverage

| R | Where | Proved by |
|---|---|---|
| R1.1, R1.2 | `planTask`, `compareHandoffToDelta` | `test/run-cli.test.mjs` (T1) |
| R1.3, R1.4 | `planTask`, `verifyTask` | `test/run-cli.test.mjs` (T1) |
| R1.5 | `withoutConcurrentWork` | `test/run-cli.test.mjs` (T1) |
| R1.6 | `planTask` in `accept`, `fail` | `test/run-cli.test.mjs` (T1) |
| R2.1 to R2.5 | `approvedRunPlan`, `planTask` | `test/run-state.test.mjs`, `test/run-cli.test.mjs` (T1) |
| R3.1 to R3.5 | `actorTerritory`, `activeTasks` | `test/tool-guard.test.mjs` (T1) |
| R4.1 | `CHANGELOG.md` | T3 |
| R4.2 | existing 0014 and 0016 tests | `npm test` (T2, T3) |

## 5. Test fixtures

Tests build their workspace with `test/helpers/workspace.mjs` and the run
with `test/helpers/run-cli.mjs`, as the spec 0014 and 0016 tests do. The
"edited after the approval" cases record the approval, start the task, then
rewrite `tasks.md` in the fixture directly (the test is not under the
guard).
