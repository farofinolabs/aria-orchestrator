# Design: metrics over the runs

**Spec ID:** 0038
**Status:** Draft

## 1. Approach

```text
.aria/runs/* of each worktree
  manifest, events, tasks, defects ─┐
  approved-plan or plan (owners) ───┼─> lib/run-metrics.mjs ─> aria metrics
  usage.json, trace.json ───────────┘                            └─> retro (R3)
```

A read-only report, computed again at each call. Nothing is stored, so no number
can disagree with the runs it came from.

## 2. Interfaces and data

- **`lib/run-metrics.mjs` (new):** `collectMetrics(roots, { since, spec })`
  returns `{ window, runs, owners, specs, recurring, unreadable }`. The CLI only
  renders it.
- **Reading a run (R4.4, R4.6):** `readManifest`, `readDefects` and `readJsonl`
  of `lib/run-state.mjs`, and the task reader of `lib/retro.mjs`, which already
  avoids the one that creates directories (spec 0008, R1.5). It moves to an
  export, unchanged.
- **Worktrees (R1.1):** `worktreeRoots` of `lib/run-state.mjs`.
- **Carried tasks (R1.3):** the `task_carried` events of the run name them.
- **Cancelled before or after an approval (R2.1):** the run has, or not, an
  `approval_recorded` event.
- **Token rule (R2.2):** files are grouped by spec and branch, and the latest
  `generated_at` wins.

## 3. Migrations and rollout

No stored data changes, and the runs already recorded are readable. A run older
than a field is counted without it (R1.4, R2.3).

## 4. Risks and alternatives considered

- **Storing a metrics file at each close:** rejected. It would repeat the run's
  records and could drift from them.
- **Fingerprinting a defect's text to match causes across runs:** rejected for
  now. Findings are free text, and a wrong match would hide a cause. Owner and
  category are recorded facts.
- **Bringing back the predecessor's `agent-metrics` (810 lines, deferred in
  `docs/plan/0001-extraction.md`):** rejected. It measured another run format.
- **The number becomes a target:** an agent never sees the metrics in its
  prompt, and no command decides on them. Spec 0040 is the only reader that
  acts on one, and says how.

## 5. Verification

Every criterion is tested on runs built under `os.tmpdir()`, with two worktrees
of one repository. The read-only test (R4.6) compares the directory before and
after. After the release, the owner runs it here and compares one spec by hand.
