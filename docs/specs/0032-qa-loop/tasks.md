# Tasks: QA loop

**Spec ID:** 0032
**Status:** Implemented (run 20261230T170809Z-73391a, which carried T1 and T2 from 20261230T115354Z-ee0e4e, commits cf9681c, 8c66edf, a06bbc8, 53c801c and e9fa55b; release 0.2.31); every R#.# verified by npm test (2401/2401) on fixtures. Not verified: one loop on a real project with a web app. Known issues (final security review, nothing Critical or High): SEC-0032-F2 (Medium) and F1 (Low), accepted by the owner, and F3, F4, F6 and F7 (Low), in design.md section 8

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

<!-- T2 and T3 share no file: a later edit of an accepted task's file voids
     its acceptance (SEC-0022-P28). -->

## Tasks

- [x] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R4.1, R4.2, R4.3, R4.4, R4.5

  - `test/qa-plan.test.mjs` (R1.2, R1.3, R1.7, R1.10, R3.6, and the config of
    R3.3 and R4.1): the block, each malformed line, the registry's commands, the
    refused tools, and the digest with and without the block; `cleanRounds`
    0, a fraction and a `maxRounds` below it, in the loader and the schema;
    three failures of a defect in batch 1 that do not block batch 2, with
    every entry still in `defects.json`. It uses only what T2 writes.
  - `test/qa-guard.test.mjs` (R1.1, R1.7, R1.9, R1.11, R2.5): each kind of call, with and
    without a running task, with no open round and with two. Refused with no
    running task: `sort` in each spelling of SEC-0032-P1, also after a pipe;
    Workflow and an unknown tool; and any call with a malformed `open.json`,
    manifest or `aria.config.json`. Another actor's Read is not affected,
    nor is a project agent whose type is plain `qa`.
    Arguments: `filename`, `filePath`, `initScript`, `FileName`, one nested in
    an array and an unknown one are refused. Addresses refused:
    `http://localhost.evil.example/`, `http://127.0.0.1@evil.example/`,
    `file:`, `data:`, `javascript:`, `view-source:`, no scheme and a nested
    `url`. Reads refused: Read `.env` and `.ENV`, Grep with the path `.env` and
    with the glob `.env*`, `cat .e*`, `cat $F`, a link to `.env` and a path
    outside the worktree. ToolSearch is allowed. Addresses accepted: `localhost`, `[::1]`, `127.0.0.2` and a host of the plan.
  - `test/qa-rounds.test.mjs` (R1.2, R1.4 to R1.8, R1.10, R2.1 to R2.5):
    the plan's output, start, drive, record, each refusal, the ids, the
    comparison of two rounds, a `start` step not driven or ended, long and
    control-character text, the processes left behind, and an `open.json` with
    group id 1, a wrong start time or a copy outside `.aria/snapshots`; start,
    drive and route on a cancelled run and on a void approval.
  - `test/qa-batches.test.mjs` (R3.1 to R3.9): route, each stop, a verified
    task that stays accepted, one that fails, one with `differential` and a
    full-suite task with no files; a QA test task that edits, renames or
    deletes an existing test, with no `tests.protected`.
  - `test/qa-close.test.mjs` (R1.12, R4): also a close with a round open.
  - `test/qa-cleanup.test.mjs` (R1.13): a project `PreToolUse` hook on `*`, on
    an empty matcher and on none is not listed. It adds a `*` entry to a copy
    of the plugin's `hooks.json`, so that it is red before T3.
  - `test/qa-docs.test.mjs` (R1.1, R1.6, R1.11, R3.1, R3.2, R3.5): the agent and the
    skills.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/qa-plan.test.mjs
    - test/qa-guard.test.mjs
    - test/qa-rounds.test.mjs
    - test/qa-batches.test.mjs
    - test/qa-close.test.mjs
    - test/qa-docs.test.mjs
    - test/qa-cleanup.test.mjs
  expect_red:
    - node --test test/qa-plan.test.mjs
    - node --test test/qa-guard.test.mjs
    - node --test test/qa-rounds.test.mjs
    - node --test test/qa-batches.test.mjs
    - node --test test/qa-close.test.mjs
    - node --test test/qa-docs.test.mjs
    - node --test test/qa-cleanup.test.mjs
  verification:
    - node --check test/qa-plan.test.mjs
    - node --check test/qa-guard.test.mjs
    - node --check test/qa-rounds.test.mjs
    - node --check test/qa-batches.test.mjs
    - node --check test/qa-close.test.mjs
    - node --check test/qa-docs.test.mjs
    - node --check test/qa-cleanup.test.mjs
  ```

- [x] **T2** Add the driver to the plan and the config (`engine`) → R1.2, R1.3, R1.7, R1.10, R3.3, R3.6, R4.1

  The parser, the validation, the contract and the config keys of design.md
  section 2, the model policy of the new agent, and, in `lib/run-state.mjs`,
  the failure limits by batch and the event types of section 4.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/qa-plan.mjs
    - lib/spec-parsing.mjs
    - lib/execution-graph.mjs
    - lib/validate.mjs
    - lib/run-state.mjs
    - lib/config.mjs
    - lib/model-policy.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/qa-plan.test.mjs
    - node --test test/spec-graph.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/run-state.test.mjs
    - node --test test/config.test.mjs
    - node --test test/config-schema.test.mjs
  ```

- [x] **T6** Write the failing tests of the hand-back tool and of the second pre-review's findings (`test`) → R1.11, R1.14, R3.6, R3.7, R3.9

  `test/qa-handback.test.mjs`, through the hook itself: `SubagentHandback` is
  allowed to `aria-orchestrator:qa` with no run, with an open round, with a
  task running, and with a malformed `open.json`, manifest or
  `aria.config.json`. In each state the same test requires that
  `subagenthandback`, `SubagentHandback2`, `mcp__x__SubagentHandback` and
  Workflow are refused, so it is red while the guard has no rule for `qa`.

  `test/qa-integrity.test.mjs`: two fixes of one batch accepted at the same
  time never leave the batch without its verification of the other tasks
  (SEC-0032-R2-1); a change that no task of the batch made, before the test
  task or between two tasks, is refused by its path, the deletion of an
  existing test included (R2-2); a file accepted in an earlier batch and
  edited later by no task keeps the run from closing (R2-3); and the globs
  `[{],.env,x.js`, `{x,.env,y.js` and `?env.json` are refused to `qa` (R2-4).

  ```yaml task-meta
  id: T6
  depends_on: [T2]
  allowed_paths:
    - test/qa-handback.test.mjs
    - test/qa-integrity.test.mjs
  expect_red:
    - node --test test/qa-handback.test.mjs
    - node --test test/qa-integrity.test.mjs
  verification:
    - node --check test/qa-handback.test.mjs
    - node --check test/qa-integrity.test.mjs
  ```

- [x] **T3** Add the rounds, the batches, the guard and the closing rule (`engine`) → R1.1, R1.2, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R1.14, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R4.1, R4.2, R4.3, R4.4, R4.5

  As in design.md sections 2 to 5. The new `hooks.json` entry goes after the
  existing ones, whose matchers stay as they are.

  ```yaml task-meta
  id: T3
  depends_on: [T2, T6]
  allowed_paths:
    - lib/qa-rounds.mjs
    - lib/run-controller.mjs
    - lib/run-evidence.mjs
    - lib/cleanup.mjs
    - bin/aria.mjs
    - hooks/tool-guard.mjs
    - hooks/hooks.json
  verification:
    - node --test test/qa-guard.test.mjs
    - node --test test/qa-handback.test.mjs
    - node --test test/qa-integrity.test.mjs
    - node --test test/qa-rounds.test.mjs
    - node --test test/qa-batches.test.mjs
    - node --test test/qa-close.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/guard-followups.test.mjs
    - node --test test/spec-worktree-guard.test.mjs
    - node --test test/case-fold-followups.test.mjs
    - node --test test/run-evidence.test.mjs
    - node --test test/hooks-wiring.test.mjs
    - node --test test/cleanup-monitor.test.mjs
    - node --test test/qa-cleanup.test.mjs
    - node --test test/cleanup-cli.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/close-build.test.mjs
    - node --test test/loop.test.mjs
    - node --test test/run-isolation.test.mjs
  ```

- [x] **T4** Write the agent, the loop and the documentation (`content`) → R1.1, R1.6, R1.11, R3.1, R3.2, R3.5

  The README's Hooks table gets the row of T3's new `hooks.json` entry, and
  the count of entries above it. The template and the orchestrate skill say to
  keep QA tests in a directory that `tests.protected` does not cover.

  ```yaml task-meta
  id: T4
  depends_on: [T3]
  allowed_paths:
    - agents/qa.md
    - skills/follow-run/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/journeys/SKILL.md
    - templates/spec/tasks.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/qa-docs.test.mjs
    - node --test test/agents.test.mjs
    - node --test test/follow-run-skill.test.mjs
    - node --test test/journeys-skill.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node --test test/templates.test.mjs
    - node --test test/hooks-disclosure.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R3.1, R4.1

  Writes nothing.

  ```yaml task-meta
  id: T5
  depends_on: [T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- One loop on a real project with a web app: a planted defect is found, fixed
  and followed by two clean rounds.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] No open Critical or High finding in the final `security` review.
- [x] `Status:` updated in the three files at close-out, by the Lead.
