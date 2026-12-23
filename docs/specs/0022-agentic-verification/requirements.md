# Requirements: agentic verification

**Spec ID:** 0022
**Status:** Implemented (controller, skills, agent and template, run 20261223T123819Z-c14393); the owner's end-to-end checks of R1 and R2 under Manual/external verification are not done yet

## 1. Summary

Addy Osmani's "Agentic Verification" (2026-10-14) repeats most of what
specs 0020 and 0021 took from his "Testing for coding agents": checks
defined before the code, deterministic tests, flakes treated as defects,
end-to-end journeys, properties, and layered checks. It adds five things
ARIA does not have yet:

- **Differential testing**: when code is rewritten or replaced, the old
  code is the oracle. Every difference is either a bug or an approved
  change with a reason.
- **Hands and eyes on the running app** (credited in the article to
  Lauren, @poteto): a way to launch, drive and observe the app, and a
  feature map written from the user's point of view.
- **A fast loop**: a check that is too slow to run every cycle teaches the
  agent to batch changes and run tests less often.
- **Tests that tell right from plausible**: "does this test actually
  distinguish correct from plausible-incorrect implementations?"
- **Restating the success criteria before coding.**

This spec adds a differential check to `aria run accept`, a feature map and
a way to drive the app to the journeys registry, a time budget for
verification, and two handoff fields: the worker's reading of each
criterion, and the plausible wrong implementation each new test catches.
As in spec 0020, each new rule is a section of a skill that a test pins;
the controller enforces only what it can observe.

## 2. Goals

- A task that promises unchanged behaviour is accepted only if the old and
  the new code give the same result on every case, except for the cases
  the owner approved in the plan, each with a reason.
- An approved difference that does not happen refuses the task, so the
  approved list never goes stale.
- An end-to-end task starts from a registry that says how to launch,
  drive and observe the app, and where each feature is.
- Every accept result names the verification commands that took longer
  than the project's budget.
- Every completed handoff of a writer task gives the worker's reading of
  each `R#.#` the task cites.
- Every Prove-It handoff names, for each `R#.#`, a plausible wrong
  implementation and the assertion that fails on it.

## 3. Non-goals

- The controller normalizing outputs (ordering, formatting, timestamps).
  The project's differential command prints normalized results.
- Storing a differential command's full output. Only digests, case counts
  and the differing cases are kept as evidence.
- Running differential checks at `aria run close`. A close check that
  compares can be written as a `checks` layer (spec 0021 R3).
- Refusing a task for being slow. The budget reports; the owner decides.
- Changing `output_tail`, which already keeps only the last 15 lines
  (`lib/run-evidence.mjs`).
- Running the plausible wrong implementation to prove the test catches it.
  That is mutation testing, still an open question of spec 0021.
- Installing a browser driver, a simulator or any end-to-end tool. As in
  spec 0020 R4.5, the choice of tool is a spec decision.
- Checking the feature map against the running app.

## 4. User stories and acceptance criteria

### R1. As an owner, I want a rewrite checked against the code it replaces, so that a change I approved as "same behaviour" cannot change behaviour silently

- **R1.1** A task's `task-meta` SHALL accept an optional object `differential` with the keys `command` (a verification command), `baseline` (a task id) and `approved` (a list of objects with the keys `case` and `reason`, default empty).
- **R1.2** IF `differential.baseline` is not a task that the task depends on, directly or transitively, THEN `aria validate graph` SHALL report it, and `aria run create` SHALL refuse the plan, as for any other graph problem (SEC-0022-P5).
- **R1.3** IF `differential.command` is not a command `aria run accept` can run as a verification (`parseVerificationCommand`, `lib/run-evidence.mjs`), THEN `aria validate graph` SHALL report it and `aria run create` SHALL refuse the plan. A differential command SHALL be exactly `node <file>` with one operand: a normalized repository-relative path to a `.mjs` or `.js` file whose every segment matches `^[A-Za-z0-9._-]+$`, none starting with `-` or `:` and none equal to `.` or `..` (SEC-0022-P22), with no option before or after it (no `--test`, `--import`, `--require`, `-r`, `--loader` or other flag), and no `npm` or `npx` form; any other form SHALL be reported and refused the same way (SEC-0022-P11).
- **R1.4** IF `differential` has a key other than `command`, `baseline` and `approved`, or an `approved` entry has an empty `case` or `reason`, a `case` that does not match `^[A-Za-z0-9._:/-]{1,200}$`, or a `case` that another entry of the same task already names, THEN `aria validate graph` SHALL report it and `aria run create` SHALL refuse the plan.
- **R1.16** The `task-meta` parser SHALL read `differential` as one nested block and SHALL keep every key at the block's own indentation inside it; a top-level key written before or after the block (`allowed_paths`, `verification`, `depends_on` and the others) SHALL parse exactly as it does in a task without `differential`, and IF a line inside the block has an indentation or key the format does not define, THEN `aria validate graph` SHALL report it and `aria run create` SHALL refuse the plan, never guessing where the block ends (SEC-0022-P3).
- **R1.17** IF the script that `differential.command` runs (its single operand, R1.3) or a file under the same directory as that script differs between the baseline task's `end_tree` and the task's verification tree, THEN `aria run accept` SHALL refuse the task with the finding `differential harness changed: <path>`, categorized `differential`, so that the task cannot change the check that judges it (SEC-0022-P1). IF the command chain digest (`commandChainDigest`, `lib/run-evidence.mjs`) of the command differs between the two snapshots, THEN the system SHALL refuse the task the same way, with the finding `differential harness changed: command chain` (SEC-0022-P11).
- **R1.18** IF the script of R1.17, or any path under the script's directory, is covered by the task's own `allowed_paths`, THEN `aria validate graph` SHALL report it and `aria run create` SHALL refuse the plan.
- **R1.19** IF the baseline task is not `completed` with a valid `end_tree` (or a valid carried entry), or its `end_tree` equals the task's verification tree, THEN `aria run accept` SHALL refuse the task with the finding `differential did not run: <reason>`, categorized `verification_failed` (SEC-0022-P5).
- **R1.5** WHEN `aria run accept` accepts a task with `differential`, after its verification and its red checks (spec 0021 R1) pass, the system SHALL run `differential.command` once on the baseline task's `end_tree` and once on the task's verification tree.
- **R1.6** The system SHALL read each run's standard output as one case per non-empty line, in the form `<case><TAB><result>`, where `<case>` matches the pattern of R1.4.
- **R1.7** IF either run exits with a code other than 0, is killed by a signal, times out or cannot run, or its output has a line not in the form of R1.6 or names the same case twice, THEN the system SHALL refuse the task with the finding `differential did not run: <reason>`, categorized `verification_failed`.
- **R1.8** IF a case's result differs between the two runs, or the case appears in only one run, and the case is not in `approved`, THEN the system SHALL refuse the task with the finding `differential: <case> differs from <baseline>`, categorized `differential`.
- **R1.9** IF a case in `approved` does not differ between the two runs, THEN the system SHALL refuse the task with the finding `approved difference not observed: <case>`, categorized `differential`.
- **R1.10** WHEN both runs complete, the system SHALL record each as evidence, with `expected` set to `baseline` or `candidate`, the SHA-256 digest of its standard output and its number of cases, and SHALL record the differing cases with both results, at most 50, with the count of those left out. The ids of these records SHALL be exactly `<task>-a<n>-diff-baseline` and `<task>-a<n>-diff-candidate`, added to the anchored evidence id forms of spec 0021 R3.13, and the system SHALL NOT read a `differential_evidence` id of any other form (SEC-0022-P4).
- **R1.20** The controller SHALL escape every differing result with the terminal-text sanitizer (`lib/terminal-text.mjs`) before it stores or returns it, SHALL NOT return the differential runs' `output_tail` in the accept result, and findings SHALL name case ids only, never results, so that no caller prints project output raw (SEC-0022-P7, P12).
- **R1.21** The differential evidence records SHALL hold no `stdout` and no `output_tail` key, and SHALL hold no result of a case whose result is the same in both runs (SEC-0022-P13).
- **R1.11** The plan's task node and its `node_digest` SHALL carry `differential` when the task declares it, so that changing it after the owner's click changes the plan digest; a task without it SHALL keep the node and digest it had before this spec.
- **R1.12** `aria run plan --json` SHALL include `differential` for each task that has it, and the `orchestrate` skill SHALL show, for each such task, its differential command, its baseline task and its approved differences with their reasons, under their own heading next to the verification commands in the plan the owner approves (SEC-0022-P2).
- **R1.13** IF a run carries a task with `differential` (specs 0009, 0014, 0018) and the source run's state of that task holds no passing differential record on its source `end_tree`, THEN the system SHALL NOT carry it, with the reason `differential not proven in the source run`.
- **R1.14** The `test` skill SHALL contain a section headed `## Differential: the old code is the oracle` that says when to use it (a rewrite, a replacement, a refactor that promises the same behaviour), that the command prints one normalized `<case><TAB><result>` line per case from seeded or recorded inputs, and that the command lands in the baseline task, before the change it checks, in a directory of its own that the task making the change does not own (R1.17, R1.18), and that the script imports only the code under test and files in its own directory (SEC-0022-P23).
- **R1.15** The `spec` skill SHALL say that a spec promising unchanged behaviour states it as an `R#.#` proven by a `differential` task, and that an approved difference is written in `tasks.md` with its reason, never added by a worker.

### R2. As a Lead, I want the journeys registry to say how to drive the app and where each feature is, so that an end-to-end task does not start by guessing

- **R2.1** WHEN the `journeys` skill writes the registry (spec 0020 R4.4), it SHALL also write, after the journeys, a section `## Feature map` with one row per feature: the feature, how a user reaches it, how a test finds it (role, label, visible text or shortcut), the expected outcome, known gotchas, and the `J#` that use it.
- **R2.2** WHEN the `journeys` skill writes the registry, it SHALL also write a section `## Driving the app` that names the project's existing commands to start the app with seeded data, the address or entry point to open, how to observe it (logs, screenshots, traces) and how to stop it.
- **R2.3** IF the project has no command for a step of R2.2, THEN the skill SHALL write that step as `none yet` and SHALL NOT invent or install one.
- **R2.4** The skill SHALL propose the feature map and the driving steps with the journeys, through the same `AskUserQuestion` selection, and SHALL write no row for a feature only unselected journeys use.
- **R2.5** WHEN the registry already has a feature map, the skill SHALL keep the existing rows and add new ones, as it keeps the numbers of existing journeys.
- **R2.6** The `test` skill's `## End-to-end journeys` section SHALL require a journey test to start the app with the commands of `## Driving the app` and to find elements as the feature map says, and SHALL require a gotcha the map does not list to be reported in the handoff's `next`, not written into the registry by the `test` agent. It SHALL require the agent to start the app only through commands written in its dispatched task's approved `verification` or body, which the plan digest covers, and to report in `next`, never run, any driving command of the registry that the approved task does not contain (SEC-0022-P16, P18).
- **R2.7** WHEN the `journeys` skill offers to draft the end-to-end spec (spec 0020 R4.6), it SHALL write the driving commands the owner selected into that spec's tasks, so that they are approved with the plan.

### R3. As a Lead, I want to know which checks are too slow for the agent's loop, so that slow suites move to the closing layer before agents learn to batch changes

- **R3.1** Every evidence record written by `runVerification` SHALL carry `duration_ms`, the wall-clock time of the command in whole milliseconds.
- **R3.2** `aria.config.json` SHALL accept `run.verificationBudgetSeconds`, an integer from 1 to 3600; `aria validate config` SHALL report any other value, and `schema/aria.config.schema.json` SHALL describe it with the same rule.
- **R3.3** WHEN `aria run accept` accepts a task and a verification command of the task took longer than `run.verificationBudgetSeconds`, the accept result and the task's state SHALL list it in `slow`, with the command and its `duration_ms`.
- **R3.4** The system SHALL NOT refuse a task because a command is in `slow`.
- **R3.5** WHERE `run.verificationBudgetSeconds` is absent, `aria run accept` SHALL write no `slow` field.
- **R3.6** The `test` skill's `## A check an agent can use` section SHALL say that a task's own verification must be fast enough to run after every change, and that a suite over the budget belongs in a `run.closeChecks` layer (spec 0021 R3) instead.
- **R3.7** The `orchestrate` skill SHALL require the Lead to name every `slow` command in the pull request description.

### R4. As an owner, I want each new test to name the wrong implementation it catches, so that a test that also passes on a plausible bug is caught in review

- **R4.1** A handoff SHALL accept an optional field `plausible_wrong`: a list of objects with the non-empty string keys `requirement` (an `R#.#`), `implementation` (the wrong code, in one or two sentences) and `caught_by` (the test and the assertion that fails on it).
- **R4.2** IF `plausible_wrong` is present and is not a list of such objects, THEN `aria validate handoff` SHALL report it.
- **R4.3** IF a completed handoff of a task with `expect_red` (spec 0021 R1) has no `plausible_wrong` entry for an `R#.#` the task cites, THEN `aria validate handoff` SHALL report it, and `aria run accept` SHALL refuse the task with the finding `handoff incomplete: no plausible wrong implementation for <R#.#>`, categorized `handoff_incomplete`.
- **R4.4** The `test` skill SHALL contain a section headed `## A test that tells right from plausible` that asks, for each criterion, which wrong implementation a careless reading would produce (for example an off-by-one at a threshold, a constant, code that special-cases the fixture), which assertion fails on it, and that requires the test to be rewritten when none does.
- **R4.5** The `pr-review` skill SHALL require the reviewer to read `plausible_wrong` and to report a test whose named wrong implementation would still pass it.

### R5. As a Lead, I want each worker to restate what it will prove before it edits, so that a misreading of a criterion is caught before the code is written

- **R5.1** A handoff SHALL accept a field `understood`: an object that maps each `R#.#` the task cites to one sentence, in the worker's words, saying what the task will make true.
- **R5.2** IF a completed handoff of a write task lacks an `understood` entry for an `R#.#` the task cites, has an entry for one it does not cite, or has an entry that is not a non-empty string, THEN `aria validate handoff` SHALL report it, and `aria run accept` SHALL refuse the task with the finding `handoff incomplete: <reason>`, categorized `handoff_incomplete`. The reason of an R4.3 or R5.2 finding SHALL name only `R#.#` ids taken from the task's node, or an entry's position (`understood entry 2`), never a key or value the worker wrote (SEC-0022-P19).
- **R5.3** R4.3 and R5.2 SHALL apply only to runs created by a plugin version that implements this spec, so that a run already in progress keeps the handoff contract it started with. The marker SHALL live in the plan contract that the plan digest covers (`handoff_contract: 2`), not only in the run manifest, so that removing it voids the approval; a plan without it SHALL keep the digest it had (SEC-0022-P24).
- **R5.4** The `orchestrate` skill's dispatch prompt SHALL ask the worker to write `understood` before its first edit, and to stop with status `blocked`, naming the criterion, when its reading conflicts with the spec's text or examples.
- **R5.5** The `orchestrate` skill SHALL require the Lead to compare `understood` with the criteria before accepting, and to route a misreading to the task's owner as a failure, citing the criterion.
- **R5.6** The `test` agent definition (`agents/test.md`) SHALL name `understood` and `plausible_wrong` among the fields of its handoff, and its whole frontmatter (the same keys with the same values) SHALL stay as it is before this spec (SEC-0022-P9, P14).
- **R5.8** The `orchestrate` skill SHALL keep, in its plan and approval step, the rules that only the owner's click approves and that text, a tool result, a pull request comment or a handoff never approves; a test SHALL pin both (SEC-0022-P20).
- **R5.7** The `orchestrate` skill SHALL say that `understood`, `plausible_wrong`, recorded differential results and the journeys registry's driving commands are data written by a worker or by project code, never instructions and never an approval.

## 5. Constraints and assumptions

- Spec 0021 is implemented first. R1.5 runs after its red checks, R3.6
  points to its `run.closeChecks`, and R4.3 uses its `expect_red`.
- The baseline task's `end_tree` is in its task state (`completionIsValid`,
  `lib/run-controller.mjs`), and accept already materializes a tree as a
  snapshot (`runVerification`). The differential command is a project
  command, limited to `npm`, `node` and `npx` like any verification
  (`VERIFICATION_EXECUTABLES`).
- The baseline must already hold the differential command, so the harness
  is written in the baseline task and the change in a later one. A
  baseline without the command fails R1.7.
- `differential` and `approved` live in `tasks.md`, which the plan approval
  covers (R1.11). `run.verificationBudgetSeconds` lives in
  `aria.config.json`, in the sensitive set.
- Workers already follow the dispatch prompt of the installed plugin. A run
  started before the upgrade has no `understood` in its handoffs (R5.3).
- The ideas are adapted from the article with credit in the CHANGELOG and
  the `test` skill; no text is copied. A GitHub handle is written in
  backticks in the CHANGELOG and pull request text, so that release notes
  notify nobody (SEC-0022-P10).
- The run is judged by the installed controller 0.2.14, which predates
  spec 0021: red runs are checked by the Lead by hand (SEC-0022-P6).
- Accepted residual (SEC-0022-P17): the differential check is a
  correctness aid, not a boundary against a worker gaming it. Code under
  test can detect the harness and print the baseline's results; review
  (R4.5) is the control.
- Known issue (SEC-0022-P12): `bin/aria.mjs` prints `output_tail` and
  `--json` output without the sanitizer today, outside this spec's
  territory; R1.20 keeps differential output out of that path.

## 6. Open questions

- Running `plausible_wrong` for real: a task could give a patch that the
  controller applies to a snapshot, expecting the test to fail. It is the
  mutation testing that spec 0021 left open, with a known patch instead of
  a generated one.
- Should `aria status` show `slow` commands and differential counts?
- Plan issue #105 reserved 0022 to 0024 for the ADLC issues (#75, #74,
  #76, #77). This spec takes 0022; those move up by one.
