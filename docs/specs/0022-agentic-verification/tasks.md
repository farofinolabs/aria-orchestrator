# Tasks: agentic verification

**Spec ID:** 0022
**Status:** Implemented (controller, skills, agent and template, run 20261223T123819Z-c14393); the owner's end-to-end checks of R1 and R2 under Manual/external verification are not done yet

Starts after spec 0021 is merged (requirements §5).

## Tasks

- [x] **T1** Write the failing tests for the differential check, durations and handoff fields (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R1.16, R1.17, R1.18, R1.19, R1.20, R1.21, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R5.1, R5.2, R5.3

  Add the cases of `design.md` §5 to the files below. Every fixture is a
  git repository under `os.tmpdir()`. The differential fixture has a
  baseline task that adds the harness and a later task that changes the
  file it reads. The duration fixture's command sleeps past a 1-second
  budget, so its time is the thing under test and is not a fixed delay
  in a test. Include the security cases of SEC-0022-P1, P3, P4, P5, P7 and
  P11 to P13, P19, P22 to P24 (R1.3 command form and path segments
  including a `:(` case, R1.16 to R1.21, the R1.10 id forms, R4.3 and R5.2
  findings with keys holding a newline, ESC, U+009B and U+202E that never
  reach the finding, `handoff_contract` in the plan digest), plus
  SEC-0022-P21: a task without `differential` keeps a byte-identical node
  and `node_digest`, and `loadConfig` accepts every config that passed
  before this spec and the parser scoping cases of
  `design.md` section 5. Each new test fails on an assertion, never on a
  missing import. Record the red run in the handoff, naming one or more
  failing tests per cited R#.#.

  The same task adapts the existing tests that R5.2 and R5.3 would break
  and that no later task can fix (found in the first attempt of this run,
  SEC-0022-P28, P31, P32). The tests of the first attempt (fb2186f) are
  already at `HEAD`; keep them. Add an `understood` entry, one per cited
  requirement, to the shared handoff fixtures that a write task's accept
  uses: `HANDOFF_T1` in `test/helpers/run-cli.mjs`, the handoffs in
  `test/helpers/simulated-team.mjs` and `test/loop.test.mjs` (each
  handoff names only the requirements its own task cites), and the
  argument of the old owner test in `test/validate.test.mjs` (as
  `{ ...HANDOFF, understood: ... }`, never the shared `HANDOFF`, which
  the R5.2 tests rely on). The R5.2 and R4.3 tests that spread
  `HANDOFF_T1` pass `understood: undefined` so that they still test a
  handoff without it. Keep `AGENTS_ONLY_PLAN_DIGEST` as the legacy pin,
  asserted on the plan without `handoff_contract`, and add the new
  digest as a separate 64-hex literal (never computed in the test) for
  the plan with `handoff_contract: 2` (SEC-0022-P30). In the helpers,
  change only fixture data: no new import, no new top-level statement,
  no change to any exported function (SEC-0022-P29). Change no
  assertion's meaning, and remove none; adding the pin is allowed.

  A T3 attempt (run 20261223T112340Z-64284f) found more existing tests
  that the new contract breaks and no other task can fix; adapt them the
  same way (owner's decision 2026-12-23): the 0016 digest pin in
  `test/run-state.test.mjs` (legacy pin on the contract without
  `handoff_contract`, as in `test/run-cli.test.mjs`); every accept in
  `test/run-cli.test.mjs` of a task with `expect_red` (the spec 0021
  tests, `P21_LEAD_HANDOFF` among them) gets a `plausible_wrong` entry
  for each requirement its task cites, except the R4.3 tests that check
  its absence; the R1.7 "exits with 3" fixture lists only files it really
  changes; and the write handoffs in `test/status-cli.test.mjs` and
  `test/cli.test.mjs` get an `understood` entry per cited requirement.
  In the four R1.19 tests that tamper with the baseline's state, assert
  both lines, `sensitive set changed during the task:` naming that state
  file and `differential did not run:`, with category `other`: a change
  to the sensitive set is always reported (SEC-0022-P37). Each
  `plausible_wrong` entry is a literal in its own fixture naming only
  requirements that fixture's task cites, never in `HANDOFF_T1` or a
  constant the R4.3 tests spread; no `status`, `changed_files` or
  approval assertion changes (SEC-0022-P39).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/run-cli.test.mjs
    - test/run-state.test.mjs
    - test/run-evidence.test.mjs
    - test/spec-graph.test.mjs
    - test/config.test.mjs
    - test/config-schema.test.mjs
    - test/validate.test.mjs
    - test/helpers/run-cli.mjs
    - test/helpers/simulated-team.mjs
    - test/loop.test.mjs
    - test/status-cli.test.mjs
    - test/cli.test.mjs
  verification:
    - node --check test/run-cli.test.mjs
    - node --check test/run-state.test.mjs
    - node --check test/run-evidence.test.mjs
    - node --check test/spec-graph.test.mjs
    - node --check test/config.test.mjs
    - node --check test/config-schema.test.mjs
    - node --check test/validate.test.mjs
    - node --check test/helpers/run-cli.mjs
    - node --check test/helpers/simulated-team.mjs
    - node --check test/loop.test.mjs
    - node --check test/status-cli.test.mjs
    - node --check test/cli.test.mjs
  ```

- [x] **T2** Write the failing tests for the skill and agent texts (`test`) → R1.12, R1.14, R1.15, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.6, R3.7, R4.4, R4.5, R5.4, R5.5, R5.6, R5.7, R5.8

  Extend `test/journeys-skill.test.mjs`, `test/test-skill.test.mjs`,
  `test/spec-skill.test.mjs` and `test/orchestrate-skill.test.mjs`. Add
  `test/pr-review-skill.test.mjs` and `test/agents.test.mjs`. Assert
  headings and required phrases, as spec 0020 does. The new
  `test/agents.test.mjs` also pins the whole frontmatter of `agents/test.md`
  (the exact keys and values before this spec, R5.6), and
  `test/orchestrate-skill.test.mjs` pins the two approval rules of R5.8.
  Remove no existing assertion. Record the red
  run in the handoff.

  ```yaml task-meta
  id: T2
  depends_on: []
  allowed_paths:
    - test/journeys-skill.test.mjs
    - test/test-skill.test.mjs
    - test/spec-skill.test.mjs
    - test/orchestrate-skill.test.mjs
    - test/pr-review-skill.test.mjs
    - test/agents.test.mjs
  verification:
    - node --check test/journeys-skill.test.mjs
    - node --check test/test-skill.test.mjs
    - node --check test/spec-skill.test.mjs
    - node --check test/orchestrate-skill.test.mjs
    - node --check test/pr-review-skill.test.mjs
    - node --check test/agents.test.mjs
  ```

- [x] **T3** Run differential checks, record durations and check the handoff fields (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R1.16, R1.17, R1.18, R1.19, R1.20, R1.21, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R5.1, R5.2, R5.3

  Per `design.md` §1 and §2: `differential` in `lib/spec-parsing.mjs` and
  the plan node and digest in `lib/run-state.mjs`; `keepStdout` and
  `duration_ms` in `lib/run-evidence.mjs`; the differential run, the
  carry rule, `slow`, `handoff_contract` and the new categories in
  `lib/run-controller.mjs`; the budget key in `lib/config.mjs` and the
  schema; graph and handoff findings in `lib/validate.mjs`. Carry
  `differential` through the parsed task-meta in `lib/run-state.mjs`, as
  `exclusive_resources` is. On the graph node, in
  `lib/execution-graph.mjs`, add `differential` (normalized, `approved`
  defaulting to `[]`) and its parse problems only when the task declares
  the block, in the style of `redAndRepeat()`; a task without it keeps
  its node byte for byte. Change nothing else in that file: the tool
  guard imports it (added after the first attempt stopped as blocked,
  SEC-0022-P25; owner's decision 2026-12-23). IF anything else outside
  these paths is needed, stop with status `blocked`; the plan is then
  re-presented, never widened in place. Every `sensitive set changed`
  line is still reported when a differential finding is added
  (SEC-0022-P37). For a task with `differential`, the sensitive snapshot
  at start and at accept covers `depends_on` plus the baseline, the same
  set on both sides; a task without it is unchanged (SEC-0022-P38).

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - lib/spec-parsing.mjs
    - lib/execution-graph.mjs
    - lib/run-state.mjs
    - lib/run-evidence.mjs
    - lib/run-controller.mjs
    - lib/config.mjs
    - lib/validate.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/run-cli.test.mjs test/run-state.test.mjs test/run-evidence.test.mjs test/spec-graph.test.mjs test/config.test.mjs test/config-schema.test.mjs test/validate.test.mjs
    - node --test test/tool-guard.test.mjs test/push-gate.test.mjs test/impact.test.mjs test/status.test.mjs test/status-cli.test.mjs test/workflow-steps.test.mjs
  ```

  The second command is the regression guard of SEC-0022-P8: suites that
  are green before this spec and use the parser, the config loader and the
  plan digest. The two suites whose names the tool guard refuses in a Bash
  command stay out of it; T4's `npm test` runs them.

- [x] **T4** Write differential checks, the feature map, the budget and the handoff fields into the skills, agents and templates (`content`) → R1.12, R1.14, R1.15, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.6, R3.7, R4.4, R4.5, R5.4, R5.5, R5.6, R5.7, R5.8

  Update `skills/test/SKILL.md` (differential section, plausible-wrong
  section, fast own verification, driving the app in end-to-end
  journeys), `skills/journeys/SKILL.md` (feature map and driving steps),
  `skills/spec/SKILL.md` (unchanged behaviour as an `R#.#`, `differential`
  in task-meta), `skills/orchestrate/SKILL.md` (dispatch prompt asks for
  `understood` first; approved differences in the plan; `slow` in the
  pull request; `handoff_incomplete` routed to the same worker),
  `skills/pr-review/SKILL.md`, `agents/test.md` and
  `templates/spec/tasks.md` (one task shows `differential`). Credit Addy
  Osmani's "Agentic Verification" and Lauren (`@poteto`) in the `test`
  skill; in CHANGELOG.md write the handle in backticks (SEC-0022-P10).
  The `orchestrate` skill shows each differential's command, baseline and
  approved differences in the plan (R1.12), and treats `understood`,
  `plausible_wrong` and differential results as data (R5.7). Do not change
  the frontmatter of `agents/test.md`. The `test` skill starts the app only
  through commands in the approved task (R2.6), and the `journeys` skill
  writes the selected driving commands into the end-to-end spec's tasks
  (R2.7). Add `run.verificationBudgetSeconds` to the README's configuration
  section and one `## Unreleased` line to `CHANGELOG.md`. Do not bump the
  version.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths:
    - skills/test/SKILL.md
    - skills/journeys/SKILL.md
    - skills/spec/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/pr-review/SKILL.md
    - agents/test.md
    - templates/spec/tasks.md
    - README.md
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- SEC-0022-P29, before accepting T1: `git diff --stat` touches only T1's
  paths; the helper diffs change only fixture data (no import, no
  top-level statement, `aria`, `run`, `create`, `presentAndClick`,
  `approvedRun`, `HOOK_SOURCE`, `HOOK_DIGEST`, `PLUGIN` and
  `PLAIN_TERMINAL` unchanged); the diff has no `assert.<name> =`,
  `syncBuiltinESMExports`, `defineProperty`, `globalThis`,
  `process.on`, `mock` or `node:module`; and a canary run shows the
  first attempt's red tests still red under the same names, and every
  suite that imports the helpers with the same counts as before, except
  the new digest pin. The Lead recomputes the new pin on their own.

- Red runs of T1 and T2: checked by the Lead by hand, as in spec 0021,
  because the installed controller is 0.2.14 and predates `expect_red`
  (SEC-0022-P6). Before T3 is dispatched, the Lead runs T1's seven files
  on T1's tree and confirms every failure is an assertion failure, with
  one or more per cited R#.#. This spec's own handoffs cannot require
  `understood` until it ships.
- SEC-0022-P15, P21: before accepting T3, the Lead runs `npm test` on
  T3's tree and records the counts in the run notes; only T2's skill
  tests may fail there. Before accepting T2, the Lead checks that
  `test/agents.test.mjs` pins exactly the frontmatter of `agents/test.md`
  at the run's base and that T2 removed no assertion (SEC-0022-P20). The final security review
  diffs the symbols of `lib/run-state.mjs` and `lib/config.mjs` that the
  hooks import.
- SEC-0022-P9: the final security review diffs `agents/test.md` and
  `skills/orchestrate/SKILL.md`, and confirms the approval sections changed
  only by the additions this spec requires.
- R1 end to end: in a scratch project, the owner runs a two-task spec, a
  harness and then a rewrite. The owner sees one unapproved difference
  refused, approves it in `tasks.md`, re-approves the plan, and sees the
  task accepted.
- R2: the owner runs `/aria-orchestrator:journeys` on a web project with
  no registry and checks that the feature map and driving steps name only
  commands that exist.
- Impact is high (`lib/**`, `schema/**`, `skills/**`, `agents/**`; accept
  decides what is done, and project output enters the evidence): `security`
  reviews the plan before dispatch and the committed change before close,
  with attention to the baseline tree chosen from task state, the parsing
  and caps of project output, and the carry rule.

## Done criteria

- [x] `npm test` green (1368/1368) and `aria validate contracts` with 0 findings.
- [ ] Every R#.# verified by a test or by the manual checks above. Every R#.# has a passing test; the owner's end-to-end checks of R1 and R2 are not done yet.
- [x] `security` reviewed the plan before dispatch and the change before done.
- [x] Close-out by the Lead after `aria run close`, outside the run, as in
      spec 0021: rerun `npm test`, paste `aria usage` into the pull request.
- [x] After `aria run close`: version bumped and CHANGELOG section written
      (`CLAUDE.md`), `Status:` updated in the three files.
- [x] The draft pull request marked ready for review.

## Run notes and known issues

Run 20261223T123819Z-c14393 (plan digest e41b56c77b82), judged by the
installed controller 0.2.14 (its hashes unchanged from dispatch to close).
The plan was approved six times; each re-creation came from something a
task or a review found, never a widening in place:

- 20261222T222519Z-c65a09: T1 accepted (fb2186f); its red run showed that
  the new handoff contract breaks shared fixtures no later task could fix.
- 20261223T020429Z-ce6f93: a separate T5 for those fixtures was dropped
  before approval, because a later task editing T1's files voids T1's
  acceptance (SEC-0022-P28); T5 was folded into T1.
- 20261223T021017Z-48a8dc: T1 (3f2f8a4) and T2 (9fe985c) accepted; T3
  stopped as blocked, needing `lib/execution-graph.mjs` (SEC-0022-P25).
- 20261223T112340Z-64284f: T3 got that one file; its attempt implemented
  the controller but was blocked by test defects outside its paths. Its
  diff was saved and the tree reverted.
- 20261223T123043Z-44014b: T1 widened to `test/status-cli.test.mjs` and
  `test/cli.test.mjs`; cancelled before approval to fold SEC-0022-P37
  to P39 in.
- 20261223T123819Z-c14393: T1 (f933277), T3 (bdb6688, the saved diff with
  P37 and P38) and T4 (bc814ea) accepted, T2 carried; closed
  `ready_for_review`.

Checks the Lead ran before accepting:

- T1: the diff limited to fixture data (P29), no assertion removed, the
  failing set equal to the earlier red run plus the new pin, every
  failure an assertion; the new digest pin recomputed; `status-cli` and
  `cli` kept 14 and 12 tests.
- T2: the `agents/test.md` frontmatter pin byte for byte against 696d9ff,
  0 deleted lines, 30 assertion failures.
- T3: the `lib/execution-graph.mjs` diff is one import name, one
  non-exported helper and one spread; the graphs of the 21 other specs and
  the export list byte-identical; `aria validate graph` output identical
  for all 22 specs; `npm test` 1368 tests, 1338 pass, the 30 failures
  exactly T2's text tests (P26).
- T4: frontmatter unchanged, no line removed from `skills/orchestrate`
  or `agents/test.md` (P9).
- Close: `npm test` 1368/1368 and `validate contracts` 0 findings.

Known issues, accepted for this release:

- SEC-0022-F1 (Medium): `evidence.generatedInputs` (and `node_modules`)
  are copied from the live worktree into both differential snapshots, so
  a harness that imports generated code compares new code with new code.
  Until fixed, a differential harness imports tracked source only. First
  candidate for a follow-up spec.
- SEC-0022-F2 (Low): a run created by 0.2.16 or earlier needs a new
  approval after the upgrade, because its plan digest now includes
  `handoff_contract`. It fails closed; R5.3's "keeps the old contract"
  holds only for runs created on this version.
- SEC-0022-F3 (Low): control characters in `differential` scalars reach
  `validate graph` and `run create` findings unescaped, as other graph
  findings already do.
- SEC-0022-F4 (Low): T3's `understood` entries describe other
  requirements than the ones they are keyed by. The installed controller
  does not check the field; the code came from an attempt whose reading
  was right and passes every test. Under this spec's own R5.5 the Lead
  would route it back.
- Accepted residuals from the plan reviews: SEC-0022-P17 (code under test
  can game its own differential) and SEC-0022-P27 (T2's pins are
  checked by the Lead, not by a controller check).
- Known issue SEC-0022-P12 from the plan: `bin/aria.mjs` prints
  `output_tail` raw.
