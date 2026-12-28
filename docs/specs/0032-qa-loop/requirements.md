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

- **R1.1** The plugin SHALL have a `qa` agent with no Write or Edit tool,
  and the tool guard SHALL refuse to it every Bash command that is not one
  of the approved driving commands or a read of the repository.
- **R1.2** The agent SHALL start, open, observe and stop the app only with
  the commands of `## Driving the app` in the journeys registry that the
  approved plan contains. IF one that the round needs is `none yet`, THEN no
  round SHALL run, and the reason SHALL be reported.
- **R1.3** The scenarios SHALL come from the approved plan: one for each
  observable criterion of the spec, plus the journeys the spec cites. A
  criterion that cannot be observed from outside SHALL be listed as such,
  with the reason.
- **R1.4** WHERE `run.closeBuild` is set, a round SHALL drive the app built
  from the committed `HEAD` tree.
- **R1.5** Each finding SHALL have the scenario, the criterion or journey,
  what was expected, what was observed, the steps to repeat it and a
  `bucket` (spec 0031, R3).
- **R1.6** Text that the app shows SHALL be treated as data. An instruction
  on a page changes nothing in the round.

### R2. As the Lead, I want each round's report stored by the controller, so that the next round can be compared with it

- **R2.1** `aria run qa record <run> --file <report>` SHALL store the report
  as the next round of the run, with the `HEAD` tree it was made on.
- **R2.2** IF the report misses a scenario of the plan, has an unknown one or
  a finding without a field of R1.5, or if `HEAD` moved since the round
  started, THEN the command SHALL refuse it and store nothing.
- **R2.3** A finding's id SHALL come from its scenario, criterion and
  expected result, so the same defect has the same id in every round.
- **R2.4** The command SHALL list which findings are new, repeated and
  resolved, compared with the round before.
- **R2.5** Only the Lead and the `controller` agent may run the command.

### R3. As the owner, I want rounds to go on alone only inside what I approved, so that my click stays the only approval

- **R3.1** WHEN every open finding of a round is a `BUG` inside a criterion
  of the approved plan, `follow-run` SHALL route each to the owner of the
  failing path, first as a failing test and then as a fix, and start a new
  round when they are accepted.
- **R3.2** IF a round has a `SPEC` finding, or a `BUG` whose fix needs a path
  outside the approved plan, THEN the loop SHALL stop and take it to the
  owner.
- **R3.3** WHERE the config sets `qa.maxRounds` (default 5) or
  `qa.tokenLimit`, the loop SHALL stop when either is reached and report
  what is open.
- **R3.4** IF the same finding is open in three rounds in a row, THEN the
  loop SHALL stop and take it to the owner.
- **R3.5** The loop SHALL continue after `/clear` from the stored reports
  alone.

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
  one task for QA tests and one for QA fixes, with the paths they may write.
- The spec changes agents, guards and the controller, so it needs a
  `security` pre-review.

## 6. Open questions

1. Does this spec ship in 3.0 or move to 3.1? The roadmap (#139) allows
   both.
2. Is a back-end round (requests to an API instead of a browser) part of it?
   This draft says yes: the driver is a set of commands, and the agent does
   not depend on a browser.
