# Tasks: case-fold follow-ups and the recorded lead pre-review

**Spec ID:** 0026
**Status:** Implemented (run 20261224T170420Z-e0b6b7, commits 45ff5f6, 20de076, 89d15a0, d90be19; release 0.2.20); every R#.# verified by npm test (1462/1462). Known issues (final security review, Low): S0026-F1, a non-controller subagent can still run `record-review` through `eval`, `$(command -v aria)` or a variable (the same residual as `run create`/`plan`, design 0014 §4); S0026-F2, the review file carries no digest of the plan actually reviewed, so a pre-review recorded after tasks.md changed is bound to the new plan; S0026-F3, the plan workflow does not compare the stored record with the security result it relayed. The owner's approval click still gates each. Known risk S0026-C1 (site tokens unescaped) stays open.

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task. No task here owns
     this spec's directory. The R2 edit of aria.config.json is a Lead edit
     committed before `aria run plan` (see Manual/external verification). -->

## Tasks

- [x] **T1** Write the failing tests for the fold, the impact rules, run state, control files and the recorded pre-review (`test`) → R1.1, R1.2, R1.3, R1.4, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10, R5.11, R5.12, R5.13, R5.14, R5.15, R5.16, R5.17 — landed: three new test files, the approvedRun helper, two superseded 0017 cases removed (45ff5f6)

  Create `test/case-fold-followups.test.mjs`:
  - **R1.1 to R1.4:** the exact `foldCase` and `fileMatchesRule` cases of
    requirements.md, with the Greek letters written as `\u03A3`,
    `\u03C3`, `\u03C2` escapes so no editor normalises them.
  - **R2.1 to R2.3:** `aria classify --json` with the repository's own
    `aria.config.json`, as `test/impact.test.mjs` does for the 0017
    `site-build` rule.
    These pass once the Lead's R2 commit is in, which lands before T1;
    they guard the rules from then on.
  - **R3.1 to R3.5:** through `hooks/tool-guard.mjs`, built as
    `test/tool-guard.test.mjs` builds its subagent and running-task
    cases: Write and Bash (`echo x > <path>`) to each R3.1 path with no
    task running are denied as run state; a Write with a task running is
    denied with the sensitive-set reason; `.aria/handoffs/x.json` decides
    as before; `.ARIA/RUNS/x` and `.aria/Runs/x` are denied. Pin all
    five run-state sites of design.md §4: add a NotebookEdit and a
    directory write (`mkdir`) on `.aria/runs/x` and on `.aria/HANDOFFS/x`,
    each denied.
  - **R3 supersedes two 0017 cases (S0026-P1).** In
    `test/tool-guard.test.mjs`, the 0017 test "a subagent never writes run
    state in any case, with no task running" holds two cases
    that R3.1 reverses: "a handoff, upper case: the exception folds too"
    (`.ARIA/HANDOFFS/T1-backend.json`) and "a handoff by Bash, upper case"
    (`.ARIA/Handoffs/T1-backend.json`). Delete exactly those two lines;
    their R3.1 denials live in `test/case-fold-followups.test.mjs`. Do
    not invert them in place (that would turn T1's own verification red
    before T2). These are the only lines removed from any existing test
    file.
  - **R4.1:** `approvalStatus` with `plannedControlEdits:
    [".Claude/Settings.json"]` after `.claude/settings.json` changed:
    no `changed after the approval` reason.
  - **R4.2:** a run whose task lists exactly `.claude/settings.json`
    still starts after the file changes (the folded comparison itself is
    R4.1's).
  - **R4.3:** `aria validate config` reports `.Claude/settings.json` and
    `.CLAUDE/SETTINGS.JSON` in an agent's `allowedPaths` with the agent,
    the entry and `.claude/settings.json`; the exact spelling is valid.
  - **R4.4:** `aria validate graph` reports a task listing
    `.Claude/settings.json`, with the task id and the entry.

  Create `test/pre-review.test.mjs`, built on `test/helpers/run-cli.mjs`
  and `test/helpers/workspace.mjs`:
  - **R5.1:** `run plan --json` on a lead plan gives
    `security_pre_review_required: true`, on a plan without one `false`.
  - **R5.2:** `record-review` with a valid file writes `pre-review.json`
    with the three fields, `plan_digest` equal to `run plan`'s and a
    `recorded_at`.
  - **R5.3:** a missing file, `{`, `agent: "test"`,
    `blocks_dispatch: "no"` and `findings: {}`: each exits 1 and no
    `pre-review.json` exists.
  - **R5.4:** on an approved run, exit 1, no file written.
  - **R5.5 to R5.7:** a lead plan with a presented plan and a question
    hook event (as `test/approval-flow.test.mjs` builds one): no record,
    a record whose `plan_digest` was edited, and a record with
    `blocks_dispatch: true` each exit 1 with the stated error, and the
    run state stays `awaiting_approval`.
  - **R5.8:** a plan without `lead` approves with no `pre-review.json`.
  - **R5.9:** a lead plan with a valid record approves.
  - **R5.10:** the guard denies `aria run record-review` to a subagent
    whose `agent_type` is not the controller, in the plain form and in
    the SEC-0014-F1 forms (`aria run 'record-review' <id> --file x`,
    `aria --root . run record-review <id>`,
    `env aria run "record-review" <id>`,
    `node /plugin/bin/aria.mjs run record-review <id>`), and allows the
    plain form to the controller.
  - **R5.11:** the source of `workflows/aria-plan.js` names
    `record-review` and `.aria/handoffs/` in the step after the security
    review.
  - **R5.13:** the plan digest of a fixture run is the same before and
    after a `record-review`.
  - **R5.14:** after a `record-review`, `events.jsonl` ends with a
    `pre_review_recorded` event holding `plan_digest`, `blocks_dispatch`
    and the findings count.
  - **R5.15:** `blocks_dispatch: false` with a finding of severity
    `High`, and one with `critical`: each exits 1, no file written.
  - **R5.16:** a blocking record, then a non-blocking one for the same
    digest: exit 1 and the file still says `blocks_dispatch: true`. After
    the plan changes (and is presented again), a non-blocking record for
    the new digest replaces it.
  - **R5.17:** a refused file whose `agent` is a unique marker string:
    the error names `agent` and does not contain the marker.

  Existing tests approve lead plans with no pre-review, and R5.5 would
  refuse them once T3 lands: `approvedRun` in `test/helpers/run-cli.mjs`
  (used by `startedLeadTask`, `leadDocsTasks` and `p21LeadStarted` in
  `test/run-cli.test.mjs`, and `startedApprovedTask(t, "lead", …)` in
  `test/tool-guard.test.mjs`). Export from the helper
  `recordPreReviewIfRequired(root, runId)`: it runs `run plan --json`
  and, only when the output has `security_pre_review_required: true`,
  writes `{ agent: "security", blocks_dispatch: false, findings: [] }`
  to a file and runs `run record-review <run-id> --file <it>`, asserting
  exit 0. `approvedRun` calls it before `presentAndClick`. Before T3 the
  field is absent, so the helper does nothing and every existing test
  stays green. If a test in `test/run-cli.test.mjs` or
  `test/tool-guard.test.mjs` runs `record-approval` directly on a lead
  plan, call the helper there too. Change no existing assertion.

  Create `test/pre-review-skill.test.mjs` (R5.12): step 4 of
  `skills/orchestrate/SKILL.md` names `aria run record-review`, says
  `record-approval` refuses a lead plan without it, and says the record
  is of that plan. `README.md` lists `run record-review` in the command
  table, and `CHANGELOG.md` names `record-review` (without requiring the
  `## Unreleased` heading).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/case-fold-followups.test.mjs
    - test/pre-review.test.mjs
    - test/pre-review-skill.test.mjs
    - test/helpers/run-cli.mjs
    - test/run-cli.test.mjs
    - test/tool-guard.test.mjs
  expect_red:
    - node --test test/case-fold-followups.test.mjs
    - node --test test/pre-review.test.mjs
    - node --test test/pre-review-skill.test.mjs
  verification:
    - node --check test/case-fold-followups.test.mjs
    - node --check test/pre-review.test.mjs
    - node --check test/pre-review-skill.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/tool-guard.test.mjs
  ```

- [x] **T2** Fold the sigma, make only the exact handoffs prefix leave run state, and give control files one spelling (`engine`) → R1.1, R1.2, R1.3, R1.4, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4 — landed: lib/, hooks/ (20de076); re-verified read-only as attempt 2 after T3 edited its files

  As in design.md §3 to §5. No change to `SENSITIVE_WRITE`'s other
  patterns, nor to how exclusions are compared.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/execution-graph.mjs
    - lib/config.mjs
    - lib/run-state.mjs
    - lib/run-controller.mjs
    - hooks/tool-guard.mjs
  verification:
    - node --test test/case-fold-followups.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/impact.test.mjs
    - node --test test/config.test.mjs
    - node --test test/spec-graph.test.mjs
    - node --test test/run-state.test.mjs
  ```

- [x] **T3** Record the security pre-review and refuse a lead plan's approval without it (`engine`) → R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10, R5.11, R5.13, R5.14, R5.15, R5.16, R5.17 — landed: lib/, hooks/, bin/, workflows/ (89d15a0)

  As in design.md §6. `record-review` joins the command table and the
  help text of `bin/aria.mjs`. `--file` becomes a value-taking option, so
  add `file` to `ARIA_VALUE_OPTIONS` in `hooks/tool-guard.mjs` too (the
  0014 option-parity test checks it, S0026-P5). Refusals name the field,
  never the file's content (R5.17).

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - lib/run-controller.mjs
    - lib/run-state.mjs
    - hooks/tool-guard.mjs
    - bin/aria.mjs
    - workflows/aria-plan.js
  verification:
    - node --test test/pre-review.test.mjs
    - node --test test/approval-flow.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/workflows.test.mjs
  ```

- [x] **T4** Document the recorded pre-review (`content`) → R5.12 — landed: skills/orchestrate/SKILL.md, README.md, CHANGELOG.md (d90be19)

  In step 4 of `skills/orchestrate/SKILL.md`, next to the existing text
  on lead plans: `record-approval` refuses a lead plan until a `security`
  pre-review of that exact plan is recorded and does not block dispatch;
  the plan workflow records it through the controller, and otherwise the
  Lead runs `aria run record-review <run-id> --file <path>` after a
  review it ran itself. Add `run record-review <run-id> --file <path>`
  to the command table of `README.md`. Add the `CHANGELOG.md` entries
  under `## Unreleased` for #108, #109, #110 and #111. Add to the
  existing text; do not rewrite it.

  ```yaml task-meta
  id: T4
  depends_on: [T1, T3]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/pre-review-skill.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Run the full suite on the integrated change (`test`) → R1.1, R3.1, R4.3, R5.5, R5.13 — landed: npm test 1462/1462, validate contracts 0 findings (accepted, no files)

  Reruns every test together once T2 to T4 are accepted; writes nothing.
  After `aria run close`, the Lead writes the close-out commit (version,
  CHANGELOG section, `Status:`) and marks the pull request ready.

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- R2.1 to R2.3: the Lead, outside the run, adds `.nvmrc` to the `match`
  of `site-build` and `assets/brand/**` to the `match` of `site` in
  `aria.config.json`, has `security` review that diff, and commits it on
  this branch **before** `aria run plan`. The config is the run's
  governance: a change after the plan voids the approval. T1's R2 tests
  guard it from then on. Reviewed by `security`: OK to commit; across
  every tracked file only `.nvmrc` (none → required) and `assets/brand/*`
  (none → recommended) changed classification.
- Known risk S0026-C1 (Medium, pre-existing, not fixed here):
  `site/src/data.mjs` `loadTokens` does not validate token values and
  `site/src/render.jsx` writes them unescaped into the `<style>` element,
  as it does `styles.css` (#108 L1). `assets/brand/**` stays recommended
  for consistency with `styles.css`; the fix (validate colour tokens or
  escape `<` at build time) is a later site change.
- `security` (plan and final diff): the `plugin-guard-code` impact rule
  covers every path of T2 and T3 and `skills/orchestrate/SKILL.md`. The
  final review checks that `isRunState` denies at least what `RUN_STATE`
  denied, that `record-approval`'s new check runs before the approval
  event is claimed, and that `record-review` is refused to every
  subagent but the controller.
- T1 accept condition, checked by the Lead before `aria run accept`
  (S0026-P2): in `git diff -U0 <T1 start> -- test/tool-guard.test.mjs
  test/run-cli.test.mjs test/helpers/run-cli.mjs`, the only removed
  lines (`^-[^-]`) are the two 0017 handoff cases named in T1. Any other
  removal or changed assertion refuses T1 (`aria run fail`, category
  `verification_failed`, routed to `test`).
- T3 depends on T2 because both edit `lib/run-controller.mjs`,
  `lib/run-state.mjs` and `hooks/tool-guard.mjs`; each is committed
  before the next is dispatched.
- This plan has no `lead` task, so the run is not itself subject to R5
  (and it runs on the installed plugin, which predates R5).

## Owner decisions during the run

- T2's evidence was invalidated when T3 edited the same three files.
  `aria run resume` marked T2 `unknown`; it was re-dispatched read-only
  (attempt 2, no edits) and accepted on the integrated tree.
- Final security review (S0026-F1 to F3, Low; F4, F5 Info): recorded as
  known issues in `Status:` for a later spec, not fixed in this run.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [ ] The pull request marked ready for review.
