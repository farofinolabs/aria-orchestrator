# Requirements: QA loop

**Spec ID:** 0032
**Status:** Implemented (run 20261230T170809Z-73391a, which carried T1 and T2 from 20261230T115354Z-ee0e4e, commits cf9681c, 8c66edf, a06bbc8, 53c801c and e9fa55b; release 0.2.31); every R#.# verified by npm test (2401/2401) on fixtures. Not verified: one loop on a real project with a web app. Known issues (final security review, nothing Critical or High): SEC-0032-F2 (Medium) and F1 (Low), accepted by the owner, and F3, F4, F6 and F7 (Low), in design.md section 8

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
  SHALL allow to it only Read, Grep, Glob, ToolSearch (which only loads the
  description of a tool), the Bash commands of design.md section 2 and the MCP tools that the approved plan of the round's run
  names. It SHALL refuse every other tool, one it does not know included, and
  every call when it cannot decide (SEC-0032-P1, P2, P3). The rule is for the
  type `aria-orchestrator:qa` only: a project's own agent named `qa` keeps its
  role (SEC-0032-P11).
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
  on a page changes nothing in the round. The text of a finding SHALL reach
  the QA tasks as quoted data: their instruction is the plan's scenario and
  expected text, and no command found in a finding is run. The controller
  SHALL limit the length of each text field and escape its control characters
  (SEC-0032-P7).
- **R1.7** The plan MAY name browser tools, each by its exact MCP tool name.
  `aria validate graph` SHALL refuse a pattern, and a tool whose name says
  that it runs code or uploads a file (design.md section 2). `run plan` SHALL
  list the steps, the tools, the hosts and the scenarios, so the owner's
  click covers them, and SHALL say that each tool acts with the user's own
  access.
- **R1.8** WHEN a round ends or its run is cancelled, the controller SHALL
  stop every process that `drive` started and remove the copy, and SHALL
  report a process it could not stop.
- **R1.9** IF a call of a browser tool has a `url` that is not on a loopback
  address or on a host that the approved plan names, or an argument whose name
  is not in the allow list of design.md section 2, such as `filename` or
  `initScript`, THEN the tool guard SHALL refuse it (SEC-0032-P9, P12).
- **R1.10** `aria validate graph` and `run create` SHALL refuse a driver whose
  QA test task does not belong to a `test` category agent, that has two QA fix
  tasks of one owner or one of `lead`, or whose QA task is a dependency of an
  ordinary task or the only task that cites a criterion. `run plan` SHALL mark
  the QA tasks as dormant until a batch opens them (SEC-0032-P4).
- **R1.11** The tool guard SHALL refuse to the agent a Read, Grep, Glob or
  Bash read whose path is outside the worktree, or whose path or glob names an
  environment file (`.env*`, `.dev.vars*`) or a private key (`*.pem`,
  `*.key`), with case folded and links resolved. The agent SHALL never type
  what it read in the repository into a page (SEC-0032-P15, P18).
- **R1.12** `qa start`, `qa drive` and `qa route` SHALL need a run that is
  `approved` or `running` with a valid approval. `run close` SHALL refuse
  while a round is open (SEC-0032-P20).
- **R1.13** `aria cleanup` SHALL NOT list a project hook because the plugin
  has a hook for every tool on the same event (SEC-0032-P17).
- **R1.14** As the one exception to R1.1, the tool guard SHALL allow to the
  agent the tool named exactly `SubagentHandback`, with which a subagent
  returns its report to the session that started it. The guard SHALL allow it
  in every state, because that decision reads no state. A name that only
  resembles it SHALL be refused.

### R2. As the Lead, I want each round's report stored by the controller, so that the next round can be compared with it

- **R2.1** `aria run qa record <run> --file <report>` SHALL store the report
  as the open round of the run, with the `HEAD` tree the round started on.
- **R2.2** IF no round is open, the report misses a scenario of the plan, has
  an unknown one or a finding without a field of R1.5, a `start` step of the
  plan was not driven in this round or its process has ended, or `HEAD` moved
  since the round started, THEN the command SHALL refuse it and store nothing
  (SEC-0032-P6).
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
  what is open. The config SHALL accept only integers: `qa.cleanRounds` of 1
  or more, `qa.maxRounds` not below it and `qa.tokenLimit` of 1 or more
  (SEC-0032-P13). IF a limit is set and the tokens cannot be counted, THEN the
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
  files the batch changed and of every accepted task that changed no file,
  such as a full-suite task (SEC-0032-P5). IF one fails, THEN it SHALL refuse the fix. IF all
  pass, THEN those tasks SHALL stay accepted on the new tree, with the new
  records, and their red runs SHALL stay the ones of their own acceptance.
- **R3.8** IF a batch changes a file of an accepted task that declares
  `differential`, THEN the fix SHALL be refused and taken to the owner,
  because an approved difference is not judged again without a click.
- **R3.9** IF the QA test task changes, renames or deletes a file that existed
  when its batch opened, and the approved plan does not name that file in
  `modifies_protected`, THEN the controller SHALL refuse it, whatever
  `tests.protected` says (SEC-0032-P19).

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
- **R4.5** WHERE the plan has a QA driver, the output of `run close` SHALL
  list the `INTENDED` and `UPSTREAM` findings of the rounds that counted, and
  say that a round is the agent's judgement and not a check.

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
- Beyond R1.11, the guard does not limit what the agent reads. A recursive
  search can still show a line of a file that R1.11 names.

## 6. Decisions

1. 2026-12-30, the owner: a QA batch runs in the same run, and the tasks it
   touches are verified again (R3.6, R3.7). `--carry` was rejected because
   each batch would need a new click.
2. 2026-12-30, the owner: the agent has the plan's commands and the browser
   tools the plan names (R1.7). A back-end project names no browser tool.
3. 2026-12-30, the owner: the agent may use the hand-back tool (R1.14),
   because the guard could otherwise stop it from returning its report. It is
   a criterion of its own, so that the text of R1.1, and the tasks accepted
   for it, stay as they are.
4. 2026-12-30, the owner: the drift rule for protected tests is not loosened
   for QA tests. The documentation says to keep them in a directory that
   `tests.protected` does not cover; otherwise a fix task that never started
   is refused.
5. 2026-12-30, the owner: the config loader alone refuses a `qa.maxRounds`
   below `qa.cleanRounds`, and a cited journey that the scenarios leave out
   is not refused.
6. 2026-12-30, the owner: SEC-0032-F1 and F2 are accepted for this release,
   with a rule in the skills, and fixed in a follow-up spec (design.md
   section 8).
7. Whether this ships in 3.0 or 3.1 (roadmap #139) is the owner's choice at
   the close-out. It changes nothing in the plan.
