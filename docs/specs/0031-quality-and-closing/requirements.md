# Requirements: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Draft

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
  `.skip(`, `.todo(`, `xit(`, `xdescribe(`, `fit(` or `fdescribe(`, or a
  `skip:`, `only:` or `todo:` option of a test call) in a test file, THEN
  `aria run accept` SHALL refuse the task and name the file, the line number
  and the rule.
- **R1.2** IF an added line silences a check (`eslint-disable`,
  `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `# noqa`,
  `# type: ignore` or `--no-verify`) in a source, test or script file, THEN
  `accept` SHALL refuse the task in the same way.
- **R1.3** WHEN such a line existed before the task, was moved without a
  change inside the same file, or was removed, `accept` SHALL NOT report it.
- **R1.4** WHERE a task's `task-meta` lists a path in `allows_shortcuts`,
  `accept` SHALL NOT refuse that path for R1.1 or R1.2. The plan SHALL show
  those paths under their own heading before the approval question.
- **R1.5** WHERE the config sets `guardRails.shortcuts` to `"off"`, neither
  rule applies. The default is `"refuse"`.
- **R1.6** The finding SHALL have its own category, `shortcut_added`, and
  route to the task's owner.
- **R1.7** WHEN a project has no import-boundary rule in its lint config,
  `setup` SHALL say so and change nothing.

### R2. As the owner, I want the closing checks to run on the production build, so that they prove what ships

- **R2.1** WHERE the config sets `run.closeBuild`, `aria run close` SHALL
  run that command once in a snapshot of the committed `HEAD` tree, and run
  every command of `run.closeChecks` in that same snapshot, after it.
- **R2.2** IF the build fails or times out, THEN `run close` SHALL refuse,
  run no closing check and name the build.
- **R2.3** The record of each closing check SHALL hold the tree that was
  built and the id of the build's record. IF they do not match `HEAD` when
  the run closes, THEN `run close` SHALL refuse.
- **R2.4** WHERE `run.closeBuild` is not set, `run close` SHALL behave as
  today: one snapshot for each command.
- **R2.5** IF a closing check changes a file that git tracks in the
  snapshot, THEN `run close` SHALL refuse and name the file.
- **R2.6** WHEN `setup` finds a build script or an end-to-end config, it
  SHALL propose `run.closeBuild` and a `checks` layer. It writes them only
  after the owner approves the config.

### R3. As the Lead, I want every finding in one of four buckets, so that I know whether to fix it, ask or record it

- **R3.1** A finding in a handoff MAY have a `bucket`: `BUG`, `SPEC`,
  `INTENDED` or `UPSTREAM`. IF it has another value, THEN
  `aria validate handoff` SHALL report it.
- **R3.2** IF an `INTENDED` finding has no `citation`, or its citation does
  not resolve to a criterion of a spec or to a file that exists, THEN the
  controller SHALL treat it as `BUG` and say so.
- **R3.3** WHEN a `BUG` is inside a criterion of the approved plan, the
  `orchestrate` skill SHALL route it to the owner of the failing path, as a
  failure of the task that covers the criterion, with no new approval.
- **R3.4** WHEN a finding is `SPEC`, the skill SHALL stop and take it to the
  owner. It changes no spec and no plan by itself.
- **R3.5** WHEN a finding is `UPSTREAM`, the skill SHALL draft the text of
  an issue and post nothing.
- **R3.6** A finding with no `bucket` SHALL be handled as today.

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

1. Is `"refuse"` the right default for R1 in projects that already use the
   plugin? This draft says yes, because only added lines count.
2. Should `.todo(` count? It marks a missing test instead of hiding one.
   This draft includes it.
