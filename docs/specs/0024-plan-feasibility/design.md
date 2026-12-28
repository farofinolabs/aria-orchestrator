# Design: plan feasibility

**Spec ID:** 0024
**Status:** Implemented (run 20261228T152354Z-9b8239, which carried T4 from 20261228T143201Z-fb31a3; earlier work accepted in 20261228T134325Z-641cd5; release 0.2.26); every R#.# verified by npm test (1953/1953), and that T3 kept every assertion (R5.2) by reading its diff. Known issues (final security review, nothing Critical or High): SEC-0024-F7 (Low), `aria gate` prints spec text without escaping control characters; the gate's refusal of a closed spec whose graph cannot be built was run by hand and has no automated test. Accepted risks SEC-0024-P7 and F3 (design.md §6)

## 1. Overview

Three new rules in the validators and four text changes. No change to
`aria run accept`, the snapshot, the approval or the run state.

```text
aria validate spec   ── R1  a verification argument names a git ref
aria validate graph  ── R2  a task writes .github/workflows/** without npm test
                     └─ R3  a non-lead task can write its own spec's tasks.md
skills/spec, skills/test, templates/spec/{tasks,design}.md  ── R4
test/traffic.test.mjs  ── R5  (spec 0023's known issue)
```

Every rule reports a finding for a `Draft` or `Approved` spec and an
`info` entry otherwise, so the closed specs on main keep validating
clean (section 4 of requirements.md).

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `test/plan-feasibility.test.mjs` | `test` | Proves R1 to R3 on fixture specs under `os.tmpdir()`. |
| `test/authoring-rules.test.mjs` | `test` | Proves R4.1 to R4.4 on the skill and template text. |
| `test/traffic-report.test.mjs` | `test` | Proves R5.1: runs `node --test test/traffic.test.mjs` as a child and compares the reported count with the `test(` calls. |
| `test/traffic.test.mjs` | `test` | R5: `run()` captures every function of `console` and nothing else. |
| `lib/validate.mjs` | `engine` | The three rules, as functions over the execution graph (§3). |
| `bin/aria.mjs` | `engine` | `validate spec` reports R1; `validate graph` reports R1, R2 and R3, with their `info`. |
| `lib/push-gate.mjs` | `engine` | The gate applies the same rules as the two commands. |
| `skills/spec/SKILL.md`, `skills/test/SKILL.md`, `templates/spec/tasks.md`, `templates/spec/design.md` | `content` | R4. |

## 3. Rules

All three rules are functions in `lib/validate.mjs` that read the built
execution graph and return `{ findings, info }`. `specFindings` and
`graphFindings` keep their signatures and results: the first has no config
to expand `check:<layer>`, and the second returns findings only.

- **R1:** `snapshotFindings(graph, category)`. For each command of a node's
  `verification` and `expect_red` (already expanded by
  `buildExecutionGraph`), split on whitespace and test each token after the
  first against
  `/^(origin\/|refs\/)|^HEAD([~^].*)?$/`. The first match reports
  `T#: "<command>" names the git ref <arg>; checks run in a snapshot with
  no git repository`. The rule does not depend on
  `parseVerificationCommand`, which refuses `~` and `^` and would hide
  `HEAD~1` from `validate spec` (SEC-0024-P1).
- **R2:** `planRuleFindings(graph, category, tasksPath)`. For each task, if
  some `allowed_paths` entry can write under `.github/workflows/`
  (`globsOverlap(entry, ".github/workflows/**")`, so `.github/**` counts,
  both sides through `foldCase`, unless a `!` exclusion of the task covers
  all of `.github/workflows/**`)
  and no `verification` entry equals `npm test` after trimming, report
  `T#: writes <entry> but its verification does not run npm test`.
- **R3:** same function. `tasksPath` is `<specs.dir>/<spec>/tasks.md`,
  normalised (a `specs.dir` of `./docs/specs` gives `docs/specs/...`). For
  each task whose owner is not `lead`, if `pathFitsTerritory` holds for
  `tasksPath` against one of its entries together with the task's `!`
  exclusions, both sides through `foldCase`, report `T#: <entry> lets
  <owner> edit this spec's tasks.md`.
- **Status:** `category` is `specCategory(specsDir, name)`, read from
  `requirements.md`. For a category other than `Draft` or `Approved`, the
  same text goes to `info`.
- **Callers:** `validateSpec` in `bin/aria.mjs` adds R1 for each spec that
  has a `tasks.md` and is not Superseded; a graph that cannot be built is a
  finding of that spec, not an exception (SEC-0024-P5). `validateGraph` adds
  R1, R2 and R3 and passes their `info` to `report`: `aria-plan` runs only
  `validate graph` before it creates a run (SEC-0024-P2). The push gate (`lib/push-gate.mjs`) adds
  the same findings to its two checks, so `aria gate` and `aria validate`
  never disagree.

## 4. Text (R4)

- `skills/spec/SKILL.md`, `tasks.md` section: the close-out rule (R4.1),
  the snapshot rule (R4.2; `runCloseChecks` uses the same `runVerification`
  snapshot as a task, so `run.closeChecks` is no place for a branch
  comparison), and a pointer to the design template's CI
  checklist. The close-out rule is conditional, as in the `orchestrate`
  skill: where the project releases on every merge, the bump and the
  released CHANGELOG section are the Lead's. A task may still add an entry
  under `## Unreleased` (SEC-0024-P8).
- `templates/spec/tasks.md`: a comment saying the bump, the CHANGELOG
  and `Status:` belong to the Lead's close-out (R4.1), with the same
  condition.
- `templates/spec/design.md`: a "CI pipeline checklist" section (R4.3)
  with one line per item and a `Decision:` placeholder, drawn from
  SEC-0023-P1 to P14 and from `release.yml`.
- `skills/test/SKILL.md`: the output-capture rule (R4.4).

## 5. Migrations and rollout

Nothing stored changes. A spec that is `Draft` or `Approved` when this
ships and breaks R1 to R3 gets findings at its next `validate`. Today
that is 0024 itself and specs 0030 to 0032, and their tasks follow the
rules.
In a project that uses the plugin, an `Approved` spec in mid-run that breaks
a rule is refused, after the upgrade, at every push of a branch that changes
its files compared with the default branch, and correcting its `tasks.md`
changes the approved plan. The CHANGELOG entry says so.
Rollback: revert the commit; the rules have no state.

## 6. Risks and alternatives considered

- **Run the check in a git worktree instead of an archive:** rejected
  (non-goal). It weakens the isolation spec 0021 depends on, and it
  would let a check read the history.
- **Flag every `git` call inside a script (open question 2):** deferred.
  It needs a parser for the script, and the argument rule already
  catches spec 0023's case.
- **Require `npm test` for every `.github/**` task (open question 1):**
  `.github/scripts/` files have their own tests, and no other test reads
  them all, so the cost is not paid back. Workflows are read by tests
  that do not belong to the task that writes them
  (`test/node-version.test.mjs`, `test/site-workflow.test.mjs`).
- **Forbid `docs/specs/**` to `content` in `aria.config.json`:** rejected.
  `content` writes other specs' docs on purpose, for example a README
  link. R3 forbids only the spec's own `tasks.md`.
- **Accepted risk (SEC-0024-P7):** tasks added to a spec that still says
  `Implemented` get R1 to R3 only as `info`, so such a plan can be approved.
  The same holds for a missing or misspelt status (SEC-0024-F3): `validate
  spec` and the gate report the bad header, but `aria-plan` runs only
  `validate graph`.
  The owner still sees its paths and commands before the click.
- **Risk:** R2 makes a workflow task slower (the full suite takes about
  four minutes). That is the price of the T3 to T4 failure in spec 0023,
  which cost a cancelled run and a re-plan.

## 7. Fixes from the final security review

- **SEC-0024-F1:** capturing only `log`, `error` and `warn` let a token
  printed through another `console` function pass spec 0023's token test.
  `run()` captures every function of `console`; the source check covers what
  a capture cannot see.
- **SEC-0024-F2:** in R2, only an exclusion that contains `**` can exclude
  the workflows directory, as `pathFitsTerritory` reads it for a file.
- **SEC-0024-F4:** the finding for a graph that cannot be built follows the
  status, as the rules do, so a closed spec keeps validating clean.
- **SEC-0024-F5:** the Lead corrects the CHANGELOG at close-out: the gate
  compares the whole branch, so it refuses every push of a branch that
  changes the spec's files.
- **SEC-0024-F6:** `report()` in `bin/aria.mjs` passes each line of its text
  output through `escapeControl`. The `--json` output does not change.
