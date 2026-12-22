# Requirements: checks the controller proves

**Spec ID:** 0021
**Status:** Implemented (R1.1 to R4.6, v0.2.16; run 20261222T162323Z-4f085a, 1103/1103 tests). Manual end-to-end check of R3.5 and R3.6 in a scratch project not run; the R3.11 and R3.12 refusals are defensive and not reachable from the CLI (the approval check refuses first); known issues SEC-0021-P13 (Medium) and SEC-0021-F1 to F4 (Low) open, accepted risk P7 (tasks.md)

## 1. Summary

Spec 0020 teaches ARIA's agents the layers of tests from Addy Osmani's
"Testing for coding agents" (2026-12-20). Three of the article's points
still rest on the agent's word. The red run of a Prove-It test is a field
in the handoff that nobody re-runs (spec 0019 had the Lead check it by
hand, S0019-PLAN-38). A flaky test is accepted if it happens to pass once.
And the closing checks ("the project's build and full test suite") are a
sentence in the `orchestrate` skill, not a gate.

This spec makes `aria run accept` prove the red run and catch flaky
results, adds named layers of checks that tasks cite and that
`aria run close` runs, and asks for a concurrency model when a design
touches locking, queues, retries, payments or sync.

## 2. Goals

- A task that declares a red check is accepted only if the controller saw
  that check fail on the task's own tree, and a later task saw it pass.
- A check that gives different results on the same tree is refused as
  flaky, never accepted on a lucky run.
- `aria run close` refuses to close a run whose closing checks are red,
  on the committed tree.
- A design that changes concurrent behaviour names its invariants as
  requirements, each proven by a property test.

## 3. Non-goals

- Running project code in `aria gate` or the push hook. They stay limited
  to aria's own checks (`lib/push-gate.mjs`: nothing from the pushed repository is executed); closing checks run in `aria run close`
  and CI.
- Mutation testing, or the controller breaking the code on purpose to see
  a test of existing behaviour fail. See open questions.
- Checking a failure's reason beyond its exit code (for example matching
  an assertion message).
- Running a TLA+ model checker from the plugin. The model and its checker
  are the project's choice.
- Retrying a flaky check automatically. A flake is a defect (spec 0020
  R1.4).

## 4. User stories and acceptance criteria

### R1. As an owner, I want the controller to see a test fail before the code it proves exists, so that a test that proves nothing is refused

- **R1.1** A task's `task-meta` SHALL accept an optional list `expect_red` of commands.
- **R1.2** WHEN `aria run accept` accepts a task with `expect_red`, the system SHALL run each `expect_red` command on the same snapshot as the verification, after the verification passes, and SHALL record each run as evidence with `"expected": "red"`.
- **R1.3** IF an `expect_red` command exits 0, THEN the system SHALL refuse the task with the finding `expected red but passed: <command>`, categorized `vacuous_test`.
- **R1.4** IF an `expect_red` command exits 126 or 127, is killed by a signal, times out, or cannot run on the snapshot, THEN the system SHALL refuse the task with the finding `expected red but did not run: <command> (<reason>)`, categorized `verification_failed`.
- **R1.5** WHEN every `expect_red` command exits with a code other than 0, 126 and 127, the system SHALL count the red check as proven and SHALL NOT refuse the task for it.
- **R1.6** IF an `expect_red` command of a task does not appear, exactly, in the `verification` of at least one task that depends on it directly or transitively, THEN `aria validate graph` SHALL report it as never proven green.
- **R1.7** IF a task has an `expect_red` command that is also in its own `verification`, THEN `aria validate graph` SHALL report it.
- **R1.9** IF a run carries a task with `expect_red` (specs 0009, 0014, 0018) and the source run's state of that task holds no red check proven (R1.11) on its source end tree, THEN the system SHALL NOT carry it, with the reason `red check not proven in the source run`.
- **R1.10** The plan's task node and its `node_digest` SHALL carry `expect_red` and `repeat` when the task declares them, so that adding, removing or changing either after the owner's click voids the approval and stops a carry; a task without them SHALL keep the node and digest it had before this spec. `aria run accept` and the carry check SHALL read both from the approved plan, never from `tasks.md` (SEC-0021-P1).
- **R1.11** The system SHALL count a red check as proven, at accept, in the completion check and in the carry check, only WHEN its records are exactly one per approved, expanded `expect_red` command and per repeat, each with a numeric exit code other than 0, 126 and 127, no signal, no error, and a tree equal to the task's `end_tree`, and a `task_id` equal to the task's id under an id that starts with `<task>-a` (SEC-0021-P4, P11).
- **R1.12** `aria run plan` SHALL list, for each task that declares them, `expect_red` with every `check:<layer>` expanded, and `repeat`, in its JSON and in the plan the owner approves, as it lists `modifies_protected` (SEC-0021-P8).
- **R1.8** The `test` skill and the `orchestrate` skill SHALL say that a Prove-It task declares its red check in `expect_red`, and that the handoff's `failed_before_implementation` record is optional for such a task.

### R2. As a Lead, I want a check that passes only sometimes to be refused, so that an agent never mistakes a flake for a fix

- **R2.1** `aria.config.json` SHALL accept `run.verificationRepeats`, an integer from 1 to 5, default 1; `aria validate config` SHALL report any other value.
- **R2.2** A task's `task-meta` SHALL accept `repeat`, an integer from 1 to 5, which replaces `run.verificationRepeats` for that task; `aria validate graph` SHALL report any other value.
- **R2.3** WHEN the repeat count of a task is N, `aria run accept` SHALL run each `verification` and `expect_red` command N times on the same snapshot, and SHALL record each run as evidence.
- **R2.4** IF the N runs of one command do not all pass, or do not all fail, THEN the system SHALL refuse the task with the finding `flaky: <command> (passed <k> of <N>)`, categorized `flaky`.
- **R2.5** WHEN the repeat count is 1, the system SHALL run each command once, as before this spec.

### R3. As an owner, I want named layers of checks, so that tasks run the fast ones and the run cannot close with the slow ones red

- **R3.1** `aria.config.json` SHALL accept an optional object `checks` that maps a layer name (matching `^[a-z][a-z0-9-]*$`) to a non-empty array of commands; `aria validate config` SHALL report any other shape.
- **R3.2** WHEN a `verification` or `expect_red` entry is `check:<layer>`, the system SHALL replace it with that layer's commands, in their order, wherever it reads the task's commands (`aria run plan`, `aria run start`, `aria run accept`).
- **R3.3** IF a task cites `check:<layer>` for a layer that `checks` does not define, THEN `aria validate graph` SHALL report it.
- **R3.4** `aria.config.json` SHALL accept `run.closeChecks`, an array of layer names; `aria validate config` SHALL report a name that `checks` does not define.
- **R3.5** WHEN `aria run close` has found every task accepted and the accepted change committed, the system SHALL run each command of each `run.closeChecks` layer once on the committed tree (`HEAD^{tree}`), never on the working tree, and SHALL record each run as evidence of the run (not of a task), with that tree (SEC-0021-P2).
- **R3.6** IF a close check does not pass, THEN `aria run close` SHALL return `ok: false` with `reason: "close check failed"` and the failing commands, SHALL leave the run's state unchanged and SHALL NOT release its locks.
- **R3.7** WHERE `run.closeChecks` is absent or empty, `aria run close` SHALL behave as before this spec.
- **R3.8** `schema/aria.config.schema.json` SHALL describe `checks`, `run.closeChecks` and `run.verificationRepeats` with the same rules.
- **R3.10** IF `checks` or `run.closeChecks` breaks R3.1 or R3.4, THEN loading the config SHALL fail, as for any other invalid config, so that no command reads a `closeChecks` layer that `checks` does not define (SEC-0021-P3).
- **R3.11** IF a `run.closeChecks` layer resolves to no command at close, THEN `aria run close` SHALL refuse as R3.6 does, naming the layer.
- **R3.12** `aria run close` SHALL read `aria.config.json` once: it SHALL compare the digest of those bytes with the approved plan's governance, take `checks` and `run.closeChecks` from the same bytes, and IF the digests differ, THEN refuse with `reason: "close check failed"` and the finding `aria.config.json differs from the approved plan`.
- **R3.13** The system SHALL read or write an evidence record only under an id that matches one of the anchored forms `<task>-a<n>-c<n>`, `<task>-a<n>-c<n>-r<n>`, `<task>-a<n>-red<n>-r<n>` or `close-<layer>-a<n>-c<n>`, where `a<n>` counts the close attempts so that a refused close keeps its records (SEC-0021-P10), with `<layer>` checked against R3.1's pattern again where the path is built; IF an id matches none, THEN the system SHALL NOT read or write it (SEC-0021-P5).
- **R3.9** The `orchestrate` skill's spec-verify step SHALL say that the project's closing commands belong in `run.closeChecks`, and that `aria run close` runs them.

### R4. As an owner, I want a design that changes concurrent behaviour to state its invariants, so that orderings nobody tried are checked before the code

- **R4.1** The `spec` skill SHALL require a `## Concurrency model` section in `design.md` WHEN the spec changes locking, a queue, retries, payment or billing, or synchronization between devices or services.
- **R4.2** That section SHALL list the actors, the events whose order can vary (for example a claim expiring while a worker is still running), and the invariants, each one cited as an `R#.#` of `requirements.md`.
- **R4.3** That section SHALL name how the design was checked: a model (TLA+ with its checker, or another the project uses) or a property test that generates interleavings. A model SHALL include one run where an invariant is broken on purpose and the checker reports it.
- **R4.4** The `test` skill SHALL require each invariant of a concurrency model to be proven in the implementation by a property test or an assertion, because a model checks the design and not the code.
- **R4.5** The design template (`templates/spec/design.md`) SHALL include the section as optional, with a comment saying when it is required.
- **R4.6** IF `design.md` has a `## Concurrency model` section that cites no `R#.#`, THEN `aria validate spec` SHALL report it.

## 5. Constraints and assumptions

- Spec 0020 is implemented first: R1.8 and R4.4 edit sections of the `test`
  skill that spec 0020 writes.
- `runVerification` (`lib/run-evidence.mjs`) already runs one command on a
  snapshot and returns `exit_code`, `signal` and `error`. R1 and R2 call it
  more often; they do not change it.
- Repeats multiply the time of a task's verification. The cap of 5 and the
  default of 1 keep that the owner's choice.
- `expect_red`, `repeat` and `check:` entries live in `tasks.md`, which the
  plan approval covers once R1.10 puts them in the plan node and digest; `checks` and `run` live in `aria.config.json`, in
  the sensitive set (a change during a task refuses it).
- Close checks run project code, as task verification already does, under
  the same snapshot and timeout, with the session's full environment.
  Accepted risk (SEC-0021-P7): a reduced environment for close checks is
  left for a later spec.

## 6. Open questions

- Breaking the code on purpose for tests of existing behaviour: a task
  could name the files to revert to the run's base tree and the commands
  that must then fail. That needs a rule for which files may be reverted.
  Left for a later spec.
- Should `aria status` show the proven red runs and the close checks?
