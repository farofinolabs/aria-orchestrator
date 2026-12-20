# Design: checks the controller proves

**Spec ID:** 0021
**Status:** Draft

## 1. Approach

All four parts extend code that exists: the task-meta parser
(`lib/spec-parsing.mjs`), the config loader (`lib/config.mjs`),
`graphFindings` and the spec findings (`lib/validate.mjs`), and
`acceptCommand` / `closeCommand` (`lib/run-controller.mjs`). Nothing
changes in the hooks.

### Expanding `check:<layer>` (R3.2)

One function, `expandChecks(commands, config)`, in `lib/execution-graph.mjs`,
is applied where the graph node is built, so `aria run plan`, `start`,
`accept`, the carry checks and `graphFindings` all see the same expanded
lists. An unknown layer is left as `check:<layer>` in the node and reported
by `graphFindings` (R3.3). A run whose plan holds one cannot be approved,
because the graph has findings.

Expansion happens at read time, from the current config. A change to
`checks` during a task changes the sensitive set and refuses the task, so
the commands a task ran are the ones in force at its accept.

### Red checks (R1)

In `acceptCommand`, after the verification loop and only when it passed:

```text
for each command of task.expect_red:
  for r in 1..repeat:
    evidence = runVerification(root, { tree: verification.tree, command })
    write evidence as <task>-a<attempt>-red<i>-r<r>.json, with expected: "red"
  classify: all exit codes not in {0, 126, 127} and no signal/error → proven
            any exit 0 (and all exit 0)                               → vacuous_test
            any 126/127/signal/error                                  → did not run
            mixed pass and fail                                       → flaky (R2.4)
```

The red evidence ids go in a new task-state field `red_evidence`, not in
`evidence`. `completionIsValid` requires every item of `evidence` to have
passed, so a red record there would make the task invalid as soon as it
was accepted. `completionIsValid` additionally requires, for a node with
`expect_red`, that `red_evidence` is present and every item failed on
`end_tree`.

**Carried tasks (specs 0009, 0014, 0018).** A task with `expect_red` is
carried only if its source state holds `red_evidence` proven on the source
`end_tree`. A red check cannot be re-run at HEAD, because the
implementation is there now. Otherwise the reason is "red check not proven
in the source run", and the task runs again.

`graphFindings` adds R1.6: for each `expect_red` command, walk the
reverse dependencies of the task and look for the exact string in their
expanded `verification`. It also adds R1.7.

### Repeats and flakes (R2)

`verifyTask` takes `repeat` (task-meta `repeat`, else
`run.verificationRepeats`, else 1). Each command runs `repeat` times on
the same tree, and each run writes its own evidence
(`<task>-a<attempt>-c<i>-r<r>`). The result per command is `passed` when
all runs passed, `failed` when all failed, `flaky` otherwise. A flaky
command adds `flaky: <command> (passed k of N)`. `FINDING_CATEGORIES`
gets `flaky`, `vacuous_test` and the "did not run" pattern, the last one
mapped to `verification_failed`.

With `repeat: 1` the evidence id keeps its current form
(`<task>-a<attempt>-c<i>`), so existing runs and tests read the same (R2.5).

### Close checks (R3.5–R3.7)

In `closeCommand`, after the "not committed" check and before
`releaseRunLocks`:

```text
tree = snapshotTree(root)
for each layer of config.run.closeChecks, for each command:
  evidence = runVerification(root, { tree, command })
  write .aria/runs/<id>/evidence/close-<layer>-c<i>.json
if any failed: return { ok: false, reason: "close check failed", failed: [...] }
```

The `aria-review` workflow already treats `ok: false` from close as a stop.
The `orchestrate` skill tells the Lead to route the failure to the owner of
the failing path, as with any accept refusal.

### Concurrency model (R4)

Text in the `spec` and `test` skills and the design template, plus one
spec finding: `specFindings` reads `design.md`, finds a
`## Concurrency model` heading (also the pt-BR form
`## Modelo de concorrência`) and reports it when the section cites no
`R#.#`.

## 2. Interfaces and data

`aria.config.json`:

```json
"checks": {
  "static": ["npm run lint", "npx tsc --noEmit"],
  "unit": ["npm test"],
  "e2e": ["npx playwright test"]
},
"run": {
  "verificationRepeats": 1,
  "closeChecks": ["static", "unit", "e2e"]
}
```

`task-meta`:

```yaml task-meta
id: T1
depends_on: []
allowed_paths:
  - test/pricing.test.mjs
expect_red:
  - node --test test/pricing.test.mjs
repeat: 3
verification:
  - check:static
```

Task state (`.aria/runs/<id>/tasks/<task>.json`) gains `red_evidence`
(an array of check ids). Evidence records gain `expected: "red"` for red
runs and `repeat: r` when the repeat count is above 1.

`aria run close` on failure:

```json
{ "ok": false, "run_id": "…", "state": "running", "reason": "close check failed",
  "failed": [{ "layer": "e2e", "command": "npx playwright test", "exit_code": 1 }] }
```

## 3. Migrations and rollout

No stored data is migrated. A run created before this version has no
`red_evidence` and no `expect_red` tasks, so `completionIsValid` behaves
as before for it. All new keys are optional. The release bumps the patch
version (`CLAUDE.md`).

## 4. Risks and alternatives considered

- **Re-running the red check at the implementation's accept, against the
  test task's end tree.** Rejected: that tree is already in the
  verification evidence of the test task, and running there is the same
  as R1.2, only later. Doing it at the test task's own accept refuses a
  vacuous test before any code is written on top of it.
- **Matching the failure message**, to prove the test fails "for the right
  reason". Rejected for now (non-goal): it needs a per-runner format. The
  exit-code rule refuses the commonest wrong red (the command does not
  exist, 127). A typo that makes the test fail is still possible, and the
  agent's handoff records the first failure line for the reviewer.
- **Running close checks in `aria gate`.** Rejected: the gate runs no
  project code by design, since the push hook runs on every push.
- **Risk:** repeats make slow suites slower. Mitigated by the default of 1,
  the cap of 5, and `repeat` per task, so a Lead can repeat only the tasks
  that add tests.
- **Risk:** a project's `checks` can name any command. The same is true of
  `defaultVerification` today, and `aria.config.json` is a governance path
  that `security` reviews.

## 5. Verification

| Requirement | Proof |
|---|---|
| R1.1–R1.5, R1.9 | `test/run-cli.test.mjs`: a git fixture with a test task whose `expect_red` command exits 1 (accepted, `red_evidence` written), 0 (refused `vacuous_test`), 127 (refused, did not run); a carried task with and without `red_evidence` |
| R1.6, R1.7 | `test/spec-graph.test.mjs` |
| R1.8, R3.9, R4.1–R4.4 | `test/test-skill.test.mjs`, `test/spec-skill.test.mjs`, `test/orchestrate-skill.test.mjs` (from spec 0020) |
| R2.1–R2.5 | `test/config.test.mjs`, `test/spec-graph.test.mjs`, `test/run-cli.test.mjs`: a command that alternates exit 0 and 1 through a counter file outside the snapshot (refused `flaky`), and `repeat: 1` keeping the old evidence id |
| R3.1–R3.4, R3.8 | `test/config.test.mjs`, `test/config-schema.test.mjs`, `test/spec-graph.test.mjs` |
| R3.5–R3.7 | `test/run-cli.test.mjs`: close with a red close check (state and locks unchanged), a green one, and none |
| R4.5 | `test/templates.test.mjs` |
| R4.6 | `test/validate.test.mjs` |
