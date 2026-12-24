# Requirements: case-fold follow-ups and the recorded lead pre-review

**Spec ID:** 0026
**Status:** Implemented (run 20261224T170420Z-e0b6b7, commits 45ff5f6, 20de076, 89d15a0, d90be19; release 0.2.20); every R#.# verified by npm test (1462/1462). Known issues (final security review, Low): S0026-F1, a non-controller subagent can still run `record-review` through `eval`, `$(command -v aria)` or a variable (the same residual as `run create`/`plan`, design 0014 §4); S0026-F2, the review file carries no digest of the plan actually reviewed, so a pre-review recorded after tasks.md changed is bound to the new plan; S0026-F3, the plan workflow does not compare the stored record with the security result it relayed. The owner's approval click still gates each. Known risk S0026-C1 (site tokens unescaped) stays open.

## 1. Summary

Spec 0017 (`path-case-folding`, Implemented in 0.2.11) left four Low
findings open as issues: the fold of the Greek sigma depends on its
position (#109), two inputs of the site build match no impact rule (#108),
the `handoffs` exception of run state is folded and the control-file
tolerance is not (#110), and the rule that a plan with a `lead` task gets a
`security` pre-review rests on the controller agent's retelling of the plan
(#111). They touch the same code (the fold, the guard's run-state set, the
control files, the approval) and none needs a new owner decision, so they
ship together.

## 2. Goals

- `foldCase` folds `Σ`, `σ` and `ς` to one letter, so an impact rule next
  to `*` matches what it matched before 0017 (R1).
- `aria classify` gives `.nvmrc` a required and `assets/brand/**` a
  recommended `security` review (R2).
- Only the exact spelling `.aria/handoffs/` escapes the run-state set (R3).
- One spelling of a control file is the only one a config or a plan can
  hold, and the controller's tolerance compares folded (R4).
- `aria run record-approval` refuses a plan with a `lead` task unless a
  `security` pre-review of that exact plan was recorded and does not block
  dispatch (R5).

## 3. Non-goals

- NTFS/Win32 aliases (trailing dots, `::$DATA`, 8.3 names): #107, a later
  spec.
- The short-glob and operand-rename residuals of #70 (items 1 and 2).
- Escaping `site/src/styles.css` or the content Markdown at build time
  (#108 L1 stays an accepted risk, as spec 0017 decided).
- Full Unicode case folding: only the sigma is added to the 0017 fold.
- Computing in code the other high-impact terms of the plan workflow (the
  reality check and the classifier). Only the `lead` term moves to the
  controller.
- A pre-review record for plans without a `lead` task, or a record of the
  final security review.
- Changing the plan digest, the approval question or the question hook.

## 4. User stories and acceptance criteria

"Fold" is `foldCase` of `lib/execution-graph.mjs`. "Control file" is a path
of `CONTROL_FILES` (`lib/run-state.mjs`), today only
`.claude/settings.json`.

### R1. As the owner, I want the sigma folded to one letter, so that an impact rule with Greek text next to `*` never drops a required review (#109)

- **R1.1** The fold SHALL turn `Σ` (U+03A3), `σ` (U+03C3) and `ς`
  (U+03C2) into `σ`: `foldCase("Σ")`, `foldCase("σ")` and `foldCase("ς")`
  each equal `"σ"`, and `foldCase("ΑΣ")` and `foldCase("ας")` each equal
  `"ασ"`.
- **R1.2** WHEN `fileMatchesRule` (`lib/impact.mjs`) tests `docs/ΑΣb.md`
  against `["docs/ΑΣ*"]`, `docs/αςb.md` against `["docs/ας*"]`, and
  `docs/ΑΣb.md` against `["docs/ας*"]`, it SHALL return true for each.
- **R1.3** The fold SHALL keep the 0017 results: `foldCase("ſ")` is `"s"`,
  `foldCase("K")` (U+212A) is `"k"`, and a printable ASCII string folds
  to its `toLowerCase()`.
- **R1.4** A `!` exclusion of an impact rule SHALL still be compared
  without folding (spec 0017, unchanged): `docs/ΑΣb.md` against
  `["docs/**", "!docs/ας*"]` returns true.

### R2. As the owner, I want every input of the site build covered by an impact rule, so that a change to it gets the review its effect deserves (#108)

- **R2.1** WHEN `aria classify --json` runs over `.nvmrc` with the
  repository's `aria.config.json`, `required` SHALL contain `security`,
  with a reason naming the rule `site-build`.
- **R2.2** WHEN `aria classify --json` runs over
  `assets/brand/brand-tokens.json`, `recommended` SHALL contain
  `security`, with a reason naming the rule `site`.
- **R2.3** WHEN `aria classify --json` runs over `site/src/styles.css`,
  `required` SHALL NOT contain `security` (unchanged); over
  `site/scripts/build.mjs` it SHALL (unchanged).

### R3. As the owner, I want only the exact handoffs directory outside run state, so that a case variant is never a write a subagent may do (#110 item 1)

- **R3.1** WHILE no task is running, IF a subagent's Write or Edit names
  a path whose fold begins with `.aria/` and whose spelling does not
  begin with exactly `.aria/handoffs/`, THEN the tool guard SHALL deny it
  as run state. Denied: `.aria/HANDOFFS/x.json`, `.aria/Handoffs/x.json`,
  `.aria/handoffſ/x.json`, `.ARIA/handoffs/x.json`.
- **R3.2** WHILE no task is running, IF a subagent's Bash command writes
  (a redirection or a write target the guard resolves) to one of the
  R3.1 paths, THEN the tool guard SHALL deny it as run state.
- **R3.3** WHILE a task is running, IF a Write names one of the R3.1
  paths, THEN the tool guard SHALL deny it with the sensitive-set reason.
- **R3.4** WHEN a subagent writes `.aria/handoffs/x.json`, spelled
  exactly, the tool guard SHALL decide as before this spec.
- **R3.5** WHEN a path spelled `.aria/runs/x` in any case
  (`.ARIA/RUNS/x`, `.aria/Runs/x`) is written by a subagent, the tool
  guard SHALL deny it as run state (unchanged, folded).

### R4. As the owner, I want one spelling of a control file everywhere, so that a case variant can neither void an approval by accident nor widen a territory (#110 item 2)

- **R4.1** WHEN `approvalStatus` (`lib/run-state.mjs`) receives in
  `plannedControlEdits` a path whose fold equals a control file's fold
  (`.Claude/Settings.json`), it SHALL tolerate a change of that control
  file as it does for the exact spelling.
- **R4.2** WHEN the controller checks the approval before `start` or
  `accept`, it SHALL count a task's `allowed_paths` entry as a planned
  control edit when its fold equals the control file's fold.
- **R4.3** IF an agent's `allowedPaths` in `aria.config.json` holds an
  entry whose fold equals a control file's fold and whose spelling
  differs from it, THEN `aria validate config` SHALL report it, naming
  the agent, the entry and the exact spelling. The exact
  `.claude/settings.json` SHALL stay valid.
- **R4.4** IF a task's `allowed_paths` in `tasks.md` holds such an entry,
  THEN `aria validate graph <spec>` SHALL report it, naming the task, the
  entry and the exact spelling.

### R5. As the owner, I want the controller to refuse my approval of a plan with a `lead` task until its security pre-review is recorded, so that the review never depends on an agent's retelling of the plan (#111)

"Lead plan": a plan (the run's contract) with at least one node whose
owner is `lead`.

- **R5.1** WHEN `aria run plan <run-id> --json` prints a lead plan, its
  output SHALL carry `security_pre_review_required: true`; for any other
  plan, `false`.
- **R5.2** WHEN `aria run record-review <run-id> --file <path>` runs on a
  run in `awaiting_approval` and `<path>` holds a JSON object with
  `agent: "security"`, a boolean `blocks_dispatch` and an array
  `findings`, the controller SHALL write `pre-review.json` in the run's
  directory holding those three fields, the current `plan_digest` and a
  `recorded_at` instant, and print `ok: true` with the `plan_digest`.
- **R5.3** IF `<path>` is missing, is not JSON, or its `agent` is not
  `"security"`, its `blocks_dispatch` is not a boolean or its `findings`
  is not an array, THEN `record-review` SHALL exit 1 naming the problem
  and SHALL NOT write `pre-review.json`.
- **R5.4** IF the run is not in `awaiting_approval`, THEN `record-review`
  SHALL exit 1 and SHALL NOT write `pre-review.json`.
- **R5.5** IF `record-approval` runs on a lead plan and the run has no
  readable `pre-review.json`, THEN it SHALL exit 1 with an error naming
  `aria run record-review`, and the run SHALL stay `awaiting_approval`.
- **R5.6** IF the recorded `plan_digest` differs from the current plan's
  digest, THEN `record-approval` SHALL exit 1 saying the pre-review is of
  another plan, and the run SHALL stay `awaiting_approval`.
- **R5.7** IF the recorded `blocks_dispatch` is true, THEN
  `record-approval` SHALL exit 1 saying the review blocks dispatch, and
  the run SHALL stay `awaiting_approval`.
- **R5.8** WHEN `record-approval` runs on a plan with no `lead` node, it
  SHALL NOT read `pre-review.json` and SHALL decide as before this spec.
- **R5.9** WHEN `record-approval` runs on a lead plan with a recorded
  pre-review of the current digest that does not block dispatch, it
  SHALL approve as before this spec.
- **R5.10** IF a subagent other than the plugin's controller agent runs
  `aria run record-review`, THEN the tool guard SHALL deny it.
- **R5.11** WHEN `workflows/aria-plan.js` runs the `security` pre-review
  and it returns a result, the workflow SHALL ask the controller agent
  to write that result as a handoff file under `.aria/handoffs/` and to
  run `aria run record-review` with it.
- **R5.12** Step 4 of `skills/orchestrate/SKILL.md` SHALL say that
  `record-approval` refuses a lead plan without a recorded pre-review of
  that plan, and that the Lead records one with
  `aria run record-review <run-id> --file <path>` after a `security`
  review it ran itself.
- **R5.13** The plan digest of an existing run SHALL be the same before
  and after this spec (`pre-review.json` is not part of the contract).
- **R5.14** WHEN `record-review` writes `pre-review.json`, the controller
  SHALL append a `pre_review_recorded` event to the run's `events.jsonl`
  with the `plan_digest`, `blocks_dispatch` and the number of findings.
- **R5.15** IF the file has `blocks_dispatch: false` and any finding has
  `severity` `Critical` or `High` (in any case), THEN `record-review`
  SHALL exit 1 and SHALL NOT write `pre-review.json`.
- **R5.16** IF the run already holds a `pre-review.json` with
  `blocks_dispatch: true` for the current `plan_digest`, THEN a
  `record-review` with `blocks_dispatch: false` SHALL exit 1 and leave
  the record unchanged. A valid record SHALL replace a record of another
  digest.
- **R5.17** IF `record-review` refuses a file, THEN its error SHALL name
  the field at fault and SHALL NOT echo the file's content.

## 5. Constraints and assumptions

- The run that implements this spec is executed by the installed plugin
  (0.2.18 or later), never by this branch's `bin/aria`: it changes the
  controller, the config validation and the guard.
- No agent owns `aria.config.json`. The R2 rules are a Lead edit outside
  the run, reviewed by `security` and committed before `aria run plan`
  (as spec 0017 did for R6.1).
- A run already in `awaiting_approval` with a lead plan when this ships
  needs a `record-review` before its approval is recorded. No such run
  exists in this repository.
- The `security` agent is read-only, so it cannot write the record
  itself; the controller agent (handoffs only) or the Lead does.

## 6. Open questions

None.
