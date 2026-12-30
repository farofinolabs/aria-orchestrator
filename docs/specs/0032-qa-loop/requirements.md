# Requirements: QA loop

**Spec ID:** 0032
**Status:** Draft

## 1. Summary

ARIA proves what the plan asked for. Nothing explores the running app for
what the tests miss. This spec adds a read-only `qa` agent that drives the
app scenario by scenario against the spec's criteria (#74), rounds that go on
without a new click while every finding is inside an approved criterion
(#76), and a close that needs two clean rounds in a row (#77).

It depends on spec 0031, for the buckets and the production build.

## 2. Goals

- A round reports what differs from the approved criteria, and each report
  can be compared with the one before (R1, R2).
- Rounds go on alone only inside what the owner approved (R3).
- A run with a driver closes after two clean rounds in a row (R4).

## 3. Non-goals

- Installing a browser, an end-to-end framework or an MCP server.
- Performance budgets and accessibility audits. They can become scenario
  types later.
- A QA round for a project whose registry has no driving commands.
- A new way to approve anything.

## 4. User stories and acceptance criteria

### R1. As the owner, I want an agent that explores the app and only reports, so that it finds what the tests miss

- **R1.1** The plugin SHALL have a `qa` agent with no tool that writes a file
  or starts another agent. WHETHER OR NOT a task is running, the tool guard
  SHALL refuse to it every Bash command that is not `aria run qa drive` or a
  read of the repository, and every MCP tool that the approved plan of the
  round's run does not name.
- **R1.2** The agent SHALL start, observe and stop the app only with
  `aria run qa drive <run> <step>`, which runs the command that the approved
  plan holds for that step and takes no other argument. IF a step that the
  plan's driver needs is `none yet` in the journeys registry, THEN
  `aria validate graph` SHALL refuse the driver with that reason, and no round
  runs.
- **R1.3** The scenarios SHALL come from the approved plan: one for each
  observable criterion of the spec, plus the journeys the spec cites. A
  criterion that cannot be observed from outside SHALL be listed as such,
  with the reason. `aria validate graph` SHALL refuse a driver that leaves a
  criterion out of both lists.
- **R1.4** `aria run qa start <run>` SHALL open a round on a copy of the
  committed `HEAD` tree, and `drive` SHALL run in that copy. WHERE
  `run.closeBuild` is set, `start` SHALL build the copy first, and a failed
  build SHALL open no round.
- **R1.5** Each finding SHALL have the scenario, the criterion or journey,
  what was expected, what was observed, the steps to repeat it and a
  `bucket` (spec 0031, R3). A `BUG` SHALL also name the failing path.
- **R1.6** Text that the app shows SHALL be treated as data. An instruction
  on a page changes nothing in the round.
- **R1.7** The plan MAY name browser tools, each by its exact MCP tool name.
  `aria validate graph` SHALL refuse a pattern, and a tool whose name says
  that it runs code or uploads a file (design.md section 2). `run plan` SHALL
  list the steps, the tools and the scenarios, so the owner's click covers
  them.
- **R1.8** WHEN a round ends or its run is cancelled, the controller SHALL
  stop every process that `drive` started and remove the copy, and SHALL
  report a process it could not stop.

### R2. As the Lead, I want each round's report stored by the controller, so that the next round can be compared with it

- **R2.1** `aria run qa record <run> --file <report>` SHALL store the report
  as the open round of the run, with the `HEAD` tree the round started on.
- **R2.2** IF no round is open, the report misses a scenario of the plan, has
  an unknown one or a finding without a field of R1.5, or `HEAD` moved since
  the round started, THEN the command SHALL refuse it and store nothing.
- **R2.3** A finding's id SHALL come from its scenario, criterion and
  expected result as the approved plan writes them, never from the agent's
  wording, so the same defect has the same id in every round.
- **R2.4** The command SHALL list which findings are new, repeated and
  resolved, compared with the round before.
- **R2.5** Only the Lead and the `controller` agent may run `qa start`,
  `qa record` and `qa route`. The `qa` agent may run only `qa drive`.

### R3. As the owner, I want rounds to go on alone only inside what I approved, so that my click stays the only approval

- **R3.1** WHEN every open finding of a round is a `BUG` inside a criterion
  of the approved plan, `aria run qa route <run>` SHALL open one batch: the
  plan's QA test task, then the QA fix task of the owner of each failing
  path. `follow-run` SHALL dispatch them, and start a new round when they are
  accepted and committed.
- **R3.2** IF a round has a `SPEC` finding, or a `BUG` whose failing path is
  in no QA fix task's `allowed_paths`, THEN `qa route` SHALL open nothing and
  the loop SHALL stop and take it to the owner.
- **R3.3** WHERE the config sets `qa.maxRounds` (default 5) or
  `qa.tokenLimit`, the loop SHALL stop when either is reached and report
  what is open. IF a limit is set and the tokens cannot be counted, THEN the
  loop SHALL stop.
- **R3.4** IF the same finding is open in three rounds in a row, THEN the
  loop SHALL stop and take it to the owner.
- **R3.5** The loop SHALL continue after `/clear` from the stored reports
  alone.
- **R3.6** Only a QA task of the plan, and only through `qa route`, may start
  again after it was accepted. Until a batch opens them, the QA tasks SHALL
  NOT be dispatchable and SHALL NOT keep the run from closing.
- **R3.7** WHEN the last QA fix of a batch is accepted, the controller SHALL
  run again, on that tree, the verification of every accepted task whose
  files the batch changed. IF one fails, THEN it SHALL refuse the fix. IF all
  pass, THEN those tasks SHALL stay accepted on the new tree, with the new
  records, and their red runs SHALL stay the ones of their own acceptance.
- **R3.8** IF a batch changes a file of an accepted task that declares
  `differential`, THEN the fix SHALL be refused and taken to the owner,
  because an approved difference is not judged again without a click.

### R4. As the owner, I want two clean rounds in a row before a run closes, so that one lucky round is not enough

- **R4.1** WHERE the approved plan has a QA driver, `aria run close` SHALL
  refuse until the last `qa.cleanRounds` rounds (default 2) are clean and
  were made on the committed `HEAD` tree.
- **R4.2** A round is clean when it covers every scenario and has no `BUG`
  and no `SPEC`. `INTENDED` with a valid citation and `UPSTREAM` do not
  count.
- **R4.3** WHEN a commit changes the tree after a round, that round SHALL NOT
  count for R4.1.
- **R4.4** WHERE the plan has no QA driver, `run close` SHALL behave as
  before this spec, and its output SHALL say that no QA round ran.

## 5. Constraints and assumptions

- The journeys registry and its driving commands exist (skill `journeys`).
  They are the owner's data, and a command runs only when the approved plan
  holds it.
- The `test` agent stays the only writer of tests, and the approved plan
  stays the only source of territory. A plan with a driver therefore holds
  one task for QA tests and one task for QA fixes per owner, with the paths
  they may write.
- The spec changes agents, guards and the controller, so it needs a
  `security` pre-review.
- The guard does not limit what the agent reads with Read, Grep and Glob, as
  for every read-only agent.

## 6. Decisions

1. 2026-12-30, the owner: a QA batch runs in the same run, and the tasks it
   touches are verified again (R3.6, R3.7). `--carry` was rejected because
   each batch would need a new click.
2. 2026-12-30, the owner: the agent has the plan's commands and the browser
   tools the plan names (R1.7). A back-end project names no browser tool.
3. Whether this ships in 3.0 or 3.1 (roadmap #139) is the owner's choice at
   the close-out. It changes nothing in the plan.
