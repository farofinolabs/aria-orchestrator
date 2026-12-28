# Design: plan feasibility

**Spec ID:** 0024
**Status:** Draft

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
| `test/traffic.test.mjs` | `test` | R5: `run()` captures `console.*` only. |
| `lib/validate.mjs` | `engine` | R1 in the per-task loop that already calls `parseVerificationCommand`. |
| `lib/execution-graph.mjs` | `engine` | R2 and R3 beside the territory check. |
| `skills/spec/SKILL.md`, `skills/test/SKILL.md`, `templates/spec/tasks.md`, `templates/spec/design.md` | `content` | R4. |

## 3. Rules

- **R1:** after `parseVerificationCommand(command)` succeeds, test each
  argument after the first against
  `/^(origin\/|refs\/)|^HEAD([~^].*)?$/`. The first match reports
  `T#: "<command>" names the git ref <arg>; checks run in a snapshot with
  no git repository`.
- **R2:** for each task, if some `allowed_paths` entry starts with
  `.github/workflows/` (exact paths and globs alike) and no
  `verification` entry equals `npm test` after trimming, report
  `T#: writes <entry> but its verification does not run npm test`.
- **R3:** the spec's own `tasks.md` path is
  `<specs.dir>/<spec>/tasks.md`. For each task whose owner does not fold
  to `lead`, if `pathFitsTerritory(tasksPath, [entry])` holds for one of
  its entries, report `T#: <entry> lets <owner> edit this spec's
  tasks.md`.
- The status comes from `requirements.md` through `spec-parsing.mjs`. A
  status other than `Draft` or `Approved` sends the same text to `info`.

## 4. Text (R4)

- `skills/spec/SKILL.md`, `tasks.md` section: the close-out rule (R4.1),
  the snapshot rule (R4.2), and a pointer to the design template's CI
  checklist.
- `templates/spec/tasks.md`: a comment saying the bump, the CHANGELOG
  and `Status:` belong to the Lead's close-out (R4.1).
- `templates/spec/design.md`: a "CI pipeline checklist" section (R4.3)
  with one line per item and a `Decision:` placeholder, drawn from
  SEC-0023-P1 to P14 and from `release.yml`.
- `skills/test/SKILL.md`: the output-capture rule (R4.4).

## 5. Migrations and rollout

Nothing stored changes. A spec that is `Draft` or `Approved` when this
ships and breaks R1 to R3 gets findings at its next `validate`. Today
that is 0024 itself and specs 0030 to 0032, and their tasks follow the
rules.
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
- **Risk:** R2 makes a workflow task slower (the full suite takes about
  four minutes). That is the price of the T3 to T4 failure in spec 0023,
  which cost a cancelled run and a re-plan.
