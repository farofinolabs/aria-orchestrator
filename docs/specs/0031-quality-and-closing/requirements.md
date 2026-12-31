# Requirements: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Implemented (run 20261229T205136Z-ea6d33, which carried T1 and T3 from 20261229T175418Z-695828, commits ea8a503 and 5f41f8e; release 0.2.30); every R#.# verified by npm test (2238/2238), except the 30-minute timeout of R2.2, which a build killed by a signal stands in for. The README text of R1.5 and R2.1 was checked by reading. Known issues (final security review, nothing Critical, High or Medium open): SEC-0031-F4, F6, F7, F8 and F9 (Low), in design.md section 7

## 1. Summary

A green task can still hide a problem: a skipped test, a silenced lint rule,
a suite that ran against something other than the production build, or a
finding nobody classified. This spec adds three checks: `accept` refuses
added shortcuts (#79), `run close` runs its checks on one production build
of the committed tree (#78), and every finding has one of four meanings
(#75).

## 2. Goals

- A change that turns a check off is refused unless the owner approved it in
  the plan (R1).
- The closing checks prove the artifact that was built from `HEAD` (R2).
- A finding says whether it is a bug, a gap in the spec, an intended
  difference or an external cause, and is routed by that (R3).

## 3. Non-goals

- Writing a project's lint config or import rules. `setup` only says that
  none was found.
- Exploring the running app, and rounds of QA: spec 0032.
- Posting an issue for an external cause. The Lead drafts it and the owner
  decides.

## 4. User stories and acceptance criteria

### R1. As the owner, I want added shortcuts refused, so that green means the check ran

- **R1.1** IF a line added by the task focuses or skips a test (`.only(`,
  `.skip(`, `.skipIf(`, `.fixme(`, `.todo(`, `xit(`, `xtest(`,
  `xdescribe(`, `fit(`, `fdescribe(` or `pytest.mark.skip`, or any `skip:`,
  `only:` or `todo:` key, with or without quotes) in a test file, THEN
  `aria run accept` SHALL refuse the task and name the file, the line number
  and the rule.
- **R1.2** IF an added line silences a check (`eslint-disable`,
  `oxlint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`,
  `@ts-nocheck`, `# noqa`, `#noqa`, `# type: ignore` or `--no-verify`) in any
  file except `*.md`, THEN
  `accept` SHALL refuse the task in the same way.
- **R1.3** WHEN such a line existed before the task, was moved without a
  change inside the same file, or was removed, `accept` SHALL NOT report it.
  The same holds for a renamed file and for a change of line endings. IF more
  copies of the line were added than removed, THEN it SHALL be reported.
- **R1.4** WHERE a task's `task-meta` lists a path in `allows_shortcuts`,
  `accept` SHALL NOT refuse that path for R1.1 or R1.2. The plan SHALL show
  those paths under their own heading before the approval question.
- **R1.5** WHERE the config sets `guardRails.shortcuts` to `"off"`, neither
  rule applies. The default is `"refuse"`.
- **R1.6** The finding SHALL have its own category, `shortcut_added`, and
  route to the task's owner.
- **R1.7** WHEN a project has no import-boundary rule in its lint config,
  `setup` SHALL say so and change nothing.
- **R1.8** `aria run close` SHALL apply R1.1 and R1.2 to the change from the
  merge base of `HEAD` and the default branch to `HEAD`, without the paths
  the approved plan exempts, and SHALL list what it finds without refusing.
  WHERE there is no default branch, or that merge base is `HEAD` itself, it
  SHALL start from the run's base commit. The `orchestrate` skill
  SHALL tell the Lead to show the list to the owner and to name it in the
  pull request (SEC-0031-P7).
- **R1.9** No attribute, byte or name of a file, no setting of the
  repository's git config and no replace ref SHALL hide an added line from R1.1, R1.2 or R1.8.
  A finding SHALL hold the file name with control characters escaped, and
  never the text of the line (SEC-0031-P1, P10, P20).
- **R1.10** A name of R1.1 that is only the end of a longer name or a method
  of another object, as in `process.exit(`, `benefit(`, `model.fit(` and
  `noskip:`, SHALL NOT be reported (SEC-0031-P19).
- **R1.11** A key of R1.1 SHALL count only when it is the whole key, bare
  (`only:`) or between quotes (`"only":`). A longer label that ends in the
  same word, as in `"a flag only":`, `"k-skip":` and `read-only:`, SHALL NOT
  be reported (SEC-0031-F1).
- **R1.12** WHEN a run closes, `run close` SHALL store the list of R1.8 in the
  run's events, at most 50 entries and the total, so that it can be read
  after the command ends (SEC-0031-F2).
- **R1.13** IF the list of R1.8 cannot be made, THEN `run close` SHALL still
  close the run, return `shortcuts` as `null` with the reason in
  `shortcuts_error`, and say in its text output that the list is not
  available. It SHALL never show that case as an empty list (SEC-0031-F3).
- **R1.14** The text output of `aria run accept` SHALL escape the control
  characters of the changed file names it prints (SEC-0031-F5).

### R2. As the owner, I want the closing checks to run on the production build, so that they prove what ships

- **R2.1** WHERE the config sets `run.closeBuild`, `aria run close` SHALL
  run that command once in a snapshot of the committed `HEAD` tree, and run
  every command of `run.closeChecks` after it, in that same snapshot,
  restored to its state after the build before each check (SEC-0031-P2). The
  build SHALL run also when `run.closeChecks` is empty.
- **R2.2** IF the build fails or times out, THEN `run close` SHALL refuse,
  run no closing check and name the build.
- **R2.3** The record of each closing check SHALL hold the tree that was
  built and the id of the build's record. IF they do not match `HEAD` when
  the run closes, or the run was cancelled meanwhile, THEN `run close` SHALL
  refuse. A refused close SHALL keep the records of its attempt.
- **R2.4** WHERE `run.closeBuild` is not set, `run close` SHALL behave as
  today: one snapshot for each command.
- **R2.5** IF the build or a closing check changes a file that git tracks,
  compared with the snapshot as it was created, THEN `run close` SHALL refuse
  and name the file.
- **R2.6** WHEN `setup` finds a build script or an end-to-end config, it
  SHALL propose `run.closeBuild` and a `checks` layer. It writes them only
  after the owner approves the config.
- **R2.7** IF `run.closeBuild` is not a command that a verification may run,
  THEN `aria validate config` SHALL report it.
- **R2.8** WHERE the config sets `guardRails.shortcuts` to `"off"` or sets
  `run.closeBuild`, `aria run plan` SHALL show it, so that the owner sees it
  before the approval (SEC-0031-P14).

### R3. As the Lead, I want every finding in one of four buckets, so that I know whether to fix it, ask or record it

- **R3.1** A finding in a handoff MAY have a `bucket`: `BUG`, `SPEC`,
  `INTENDED` or `UPSTREAM`. IF it has another value, THEN
  `aria validate handoff` SHALL report it.
- **R3.2** IF an `INTENDED` finding has no `citation`, or its citation does
  not resolve to a criterion of a spec or to a regular file in the commit of
  `--base`, or `HEAD` without it, THEN `aria validate handoff` SHALL treat it
  as `BUG` and say so, whatever the handoff's status.
- **R3.3** WHEN a `BUG` is inside a criterion of the approved plan, the
  `orchestrate` skill SHALL route it to the owner of the failing path in
  `aria.config.json`, never to the one the finding names, as a
  failure of the task that covers the criterion, with no new approval.
- **R3.4** WHEN a finding is `SPEC`, the skill SHALL stop and take it to the
  owner. It changes no spec and no plan by itself.
- **R3.5** WHEN a finding is `UPSTREAM`, the skill SHALL draft the text of
  an issue and post nothing.
- **R3.6** A finding with no `bucket` SHALL be handled as today.
- **R3.7** WHEN a finding is `INTENDED` with a valid citation, the skill SHALL
  show it to the owner with its citation before the close-out. No bucket
  turns a failure into a pass, skips a check or approves anything.
- **R3.8** `aria-execute` SHALL ask a worker for the `bucket` and `citation`
  of each finding, and the skill SHALL tell the Lead to run
  `aria validate handoff` on every handoff that has findings.

## 5. Constraints and assumptions

- R1 reads only added lines. It is a text rule and does not parse the
  language, so a name in a string counts. `allows_shortcuts` is the way out.
- `run.closeChecks`, `checks` and the snapshot of `HEAD` exist (spec 0021).
  What is missing is one snapshot shared by the build and the checks.
- A `bucket` and a `citation` are text from a worker: data, never an
  approval.
- The spec changes `lib/`, `schema/` and skills, so it needs a `security`
  pre-review.

## 6. Open questions

None. The owner decided on 2026-12-29:

1. `"refuse"` is the default of R1 also in projects that already use the
   plugin, because only added lines count.
2. `.todo(` counts as a shortcut (R1.1).
3. The README documents `guardRails.shortcuts` and `run.closeBuild` (T3).

On the same day, after the final review of run `20261229T175418Z-695828`, the
owner decided to fix SEC-0031-F1 before the release, with F2, F3 and F5
(R1.11 to R1.14), in a second run.
