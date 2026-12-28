# Requirements: plan feasibility

**Spec ID:** 0024
**Status:** Implemented (run 20261228T152354Z-9b8239, which carried T4 from 20261228T143201Z-fb31a3; earlier work accepted in 20261228T134325Z-641cd5; release 0.2.26); every R#.# verified by npm test (1953/1953), and that T3 kept every assertion (R5.2) by reading its diff. Known issues (final security review, nothing Critical or High): SEC-0024-F7 (Low), `aria gate` prints spec text without escaping control characters; the gate's refusal of a closed spec whose graph cannot be built was run by hand and has no automated test. Accepted risks SEC-0024-P7 and F3 (design.md §6)

## 1. Summary

Spec 0023 (traffic history) needed three security pre-reviews, two
re-plans and a blocked run before it closed. Every one of those was
caught by a check that runs during execution, while it could have been
caught when the plan was validated. This spec moves the checks that
blocked 0023 forward to `aria validate spec` and `aria validate graph`.
It also writes the authoring rules that 0020 to 0022 followed and 0023
did not into the `spec` and `test` skills and the spec templates.

## 2. Goals

- A task whose verification reads a git ref is reported by
  `aria validate spec` before a plan exists. Spec 0023's T5
  (`check --base origin/main`) could never pass in the accept snapshot
  (R1).
- A task that writes a CI workflow is verified by the full suite, not
  only by its own test. Spec 0023's T3 was accepted, and then T4 failed
  on `test/node-version.test.mjs` (R2).
- No agent task can rewrite the plan of the spec it belongs to. Spec
  0023's T4 owned `docs/specs/0023-traffic-history/**`: it could edit
  the `tasks.md` that holds every task's verification, and any later
  edit of that file voided the task's `--carry` (R3).
- The `spec` skill and the templates tell an author what the closing
  rules, the CI pipeline checklist and the snapshot require, so the
  first plan is the one that gets approved (R4).
- `node --test test/traffic.test.mjs` reports every test it runs. This
  is spec 0023's known issue (R5).

## 3. Non-goals

- Making the accept snapshot a git repository, or adding `git` to the
  verification executables. The snapshot stays a `git archive` under
  `GIT_CEILING_DIRECTORIES` (`materializeSnapshot` in
  `lib/run-evidence.mjs`; spec 0021 runs every check on it).
- Running `npm test` only once per task (today the worker and `accept`
  both run it). That is a trade-off between time and evidence; it is not
  decided here.
- The lag of the installed plugin behind the repository. It explains why
  `node -e` passed the local `validate spec` and failed the plan, but the
  repository's validator already refuses it.
- SEC-0023-F1 (record validation in `parseHistory`) and SEC-0023-P19
  (CI's `version` job as a required check): one is traffic data, the
  other a branch setting only the owner can change.
- A new spec file beside the three, or a change to how specs are parsed.

## 4. User stories and acceptance criteria

The findings below are reported for a spec whose `Status:` is `Draft` or
`Approved`. For any other status, the same text goes to `info`, so specs
that are already closed keep validating clean.

### R1. As the Lead, I want verification that cannot run in the snapshot caught before planning, so that an approved plan never holds a task that cannot be accepted

- **R1.1** IF a task's `verification` or `expect_red` command has an
  argument that names a git ref (it starts with `origin/` or `refs/`, or
  it is `HEAD` or starts with `HEAD~` or `HEAD^`), THEN
  `aria validate spec` SHALL report a finding. The finding names the
  task, the command and the argument, and says that checks run in a
  snapshot with no git repository.
- **R1.2** WHEN a command's arguments name no git ref, `aria validate
  spec` SHALL NOT report the R1.1 finding for it. Example:
  `node .github/scripts/release-version.mjs publish-info /dev/null`.

### R2. As the Lead, I want a task that writes a CI workflow verified by the whole suite, so that a test it does not own cannot fail after it is accepted

- **R2.1** IF a task's `allowed_paths` include a path under
  `.github/workflows/` and none of its `verification` commands is
  exactly `npm test`, THEN `aria validate graph` SHALL report a finding
  that names the task.
- **R2.2** WHEN such a task lists `npm test` among its `verification`
  commands, `aria validate graph` SHALL NOT report the R2.1 finding.

### R3. As the owner, I want no agent task able to edit its own spec's plan, so that the plan I approved stays the plan that runs

- **R3.1** IF a task whose owner is not `lead` has an `allowed_paths`
  entry that matches the `tasks.md` of the spec being validated (an
  exact path or a glob that covers it), THEN `aria validate graph` SHALL
  report a finding that names the task and the entry.
- **R3.2** WHEN a task's owner is `lead`, `aria validate graph` SHALL NOT
  report the R3.1 finding for it.

### R4. As a spec author, I want the authoring rules written where I read them, so that the first plan does not need a second pre-review

- **R4.1** The `spec` skill and `templates/spec/tasks.md` SHALL state
  that the version bump, the CHANGELOG section and the `Status:` lines
  are written by the Lead at close-out, after `aria run close`, and not
  by a task. This is what AGENTS.md (spec 0012) and the specs since 0020
  do.
- **R4.2** The `spec` skill SHALL state that every verification runs in
  a snapshot with no git repository, and that a check comparing against
  a branch is neither a task's verification nor a `run.closeChecks`
  command (spec 0021), which both run in that snapshot: it belongs in the
  `aria-review` checks or in a CI job.
- **R4.3** `templates/spec/design.md` SHALL hold a CI pipeline checklist
  for a spec that adds or changes a file under `.github/workflows/`. It
  lists the triggers, the job condition, `permissions`, an Environment
  for secrets, SHA pins with a version comment, `persist-credentials:
  false`, step-scoped tokens and no `${{ }}` inside `run:`, each with a
  line for the design's decision.
- **R4.4** The `test` skill SHALL state that a test SHALL NOT replace
  `process.stdout.write` or `process.stderr.write` under `node:test`,
  and that a test captures output through `console.*` or an injected
  writer.

### R5. As the owner, I want spec 0023's test to report every test it runs, so that its evidence names a failing test

- **R5.1** WHEN `node --test test/traffic.test.mjs` runs under the
  default process isolation, the system SHALL report as many tests as
  the file declares with `test(`.
- **R5.2** The 17 behaviours `test/traffic.test.mjs` proves for spec
  0023 (R1.1 to R2.5, SEC-0023-P6) SHALL still be asserted after the
  change.

## 5. Constraints and assumptions

- `lib/validate.mjs` already runs `parseVerificationCommand` (tokens and
  executables) for every task; R1 adds one rule there and none in
  `accept`.
- `lib/spec-parsing.mjs` reads `**Status:**` from the first lines of
  each file. The R1 to R3 findings use the status of `requirements.md`.
- A glob in `allowed_paths` is matched with the matcher the territory
  check uses (`pathFitsTerritory` in `lib/execution-graph.mjs`), so R3.1
  and the territory check never disagree about what an entry covers.
- The rules R1 to R3 would have stopped spec 0023's T5, T3 and T4 in
  that run's first plan. T2 checks this against 0023's tasks.md at the
  commit of its first plan (`5a51193`).

## 6. Open questions

1. Should R2 cover every `.github/**` path (the `ci-cd` impact rule) or
   only workflows? This draft says workflows: they are the files other
   tests read. The approval of the plan confirms it.
2. Should R1 also flag the scripts a command runs that call `git`
   (`release-version.mjs check`)? That needs reading the script. This
   draft flags only the arguments. The approval of the plan confirms it.
3. Should `aria validate graph` also report two tasks of one plan that may
   write the same file? A later task that edits a file of an accepted task
   voids its acceptance (SEC-0022-P28), which spec 0029 had to plan around.
   This draft leaves it out.
