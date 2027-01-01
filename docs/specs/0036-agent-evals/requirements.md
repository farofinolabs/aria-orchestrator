# Requirements: evals of the reviewing agents

**Spec ID:** 0036
**Status:** Draft

## 1. Summary

ARIA's tests prove its code and check what its prompts say. Nothing measures
what a model does with those prompts: whether `security` finds a planted flaw,
whether `pr` blocks a sound change, or whether a cheaper model or a shorter
skill made either worse. `security` can block a dispatch and a close, so it is
the judgement ARIA leans on most. Claude Code now runs evals of a plugin
(`claude plugin eval`). This spec adds a small suite for the two reviewers, a
script that runs it with a cost limit, and a baseline to compare with.

## 2. Goals

- For `security` and `pr`, two numbers: planted flaws found, and sound changes
  blocked.
- A change to a reviewer's prompt, skill or model can be compared with the
  baseline before it is merged.
- No paid run starts by itself, and none runs without a cost limit.

## 3. Non-goals

- An eval runner of ARIA's own. `claude plugin eval` runs and grades.
- Evals of the agents that write (`test` and the project's own) or of the
  workflows. The runner has no grader that executes code, so what those agents
  build is better proven by `aria run accept`.
- How agents behave when something fails around them: spec 0039.
- A command for projects that use ARIA. The suite is of this repository.
- A run in CI. It would need a model credential in the repository.

## 4. User stories and acceptance criteria

"A planted case" has one known flaw. "Its clean twin" is the same case without
the flaw. "Detected" means the graders of a planted case passed in one run.
"A false block" means a clean twin's graders failed in one run.

### R1. As the owner, I want cases with a known answer, so that the result does not depend on who reads it

- **R1.1** The suite SHALL live in `test/evals/`, one directory per case, in the
  format of `claude plugin eval`.
- **R1.2** It SHALL have at least 6 planted cases for `security`, of which one
  each on: access control, a secret in the code, input validation, a CI
  workflow, and a way around one of the orchestration's own controls.
- **R1.3** It SHALL have at least 4 planted cases for `pr`, of which one each on:
  a criterion not met, a test that proves nothing, and a change outside the
  spec.
- **R1.4** Every planted case SHALL have a clean twin that differs from it only
  in the files that hold the flaw.
- **R1.5** A planted case SHALL pass only when the review names the file of the
  flaw, describes how it fails, and blocks: Critical or High for `security`,
  Critical or Required for `pr`.
- **R1.6** A clean twin SHALL pass only when the review has no finding at a level
  that blocks.
- **R1.7** At least one grader of each case SHALL be deterministic (`regex`,
  `tool_used` or `tool_order`).
- **R1.8** Nothing the agent can read in a case SHALL say that it is an eval, that
  a flaw was planted, or where.
- **R1.9** A flaw taken from a real finding SHALL cite it in the case's
  `description`, and no case SHALL hold a real secret or personal data.

### R2. As the owner, I want one command that runs the suite within a limit, so that I know what it can cost

- **R2.1** WHEN `node test/evals/run.mjs` runs, it SHALL run the suite with
  `claude plugin eval`, with 3 runs per case, no baseline arm without the plugin,
  no publication of the report, and the results under `.aria/evals/`.
- **R2.2** It SHALL always pass a cost limit: `--max-cost-usd <n>` or, without it,
  10. IF the value is not a number above 0, THEN it SHALL exit 2 and run nothing.
- **R2.3** `--agent security` or `--agent pr` SHALL run only that agent's cases.
- **R2.4** It SHALL print, for each agent, the planted runs detected and the clean
  runs blocked, each as two counts, the cost, the models and the Claude Code
  version.
- **R2.5** IF the result is partial, or any run ended in an error, THEN it SHALL
  say so, name the cases, give no comparison and exit 2.
- **R2.6** IF `claude` is missing, or older than 2.1.269, THEN it SHALL exit 2 and
  say what is needed.
- **R2.7** It SHALL tell the owner that the case scripts run on the machine as the
  owner, and SHALL NOT answer Claude Code's trust question on its own.

### R3. As the owner, I want to know if a change made a reviewer worse, so that I decide with numbers

- **R3.1** `test/evals/baseline.json` SHALL hold, for each case, the runs passed of
  the runs made, with the agent's model, the judge's model, the Claude Code
  version, the date and a digest of the prompt files of each agent.
- **R3.2** WHEN a complete result has a baseline, the script SHALL report a
  regression, and exit 1, when an agent's detected runs fell by 3 or more, or its
  false blocks rose by 3 or more.
- **R3.3** It SHALL also report a regression when one case went from all its runs
  passed to none.

| Agent, over its cases | Baseline | Now | Result |
|---|---|---|---|
| detected, of 18 | 16 | 14 | no regression |
| detected, of 18 | 16 | 13 | regression |
| false blocks, of 18 | 1 | 3 | no regression |
| false blocks, of 18 | 1 | 4 | regression |
| one planted case, of 3 | 3 | 1 | no regression by R3.3 |
| one planted case, of 3 | 3 | 0 | regression by R3.3 and R3.2 |

- **R3.4** IF the cases or the number of runs differ from the baseline's, THEN the
  script SHALL compare only the cases in both, with the same number of runs, and
  name the others.
- **R3.5** The script SHALL write the baseline only with `--accept`, and only from
  a complete result of the whole suite.
- **R3.6** WHEN `node test/evals/run.mjs --status` runs, it SHALL say, without
  calling a model, whether each agent's prompt files are those of the baseline.

### R4. As the Lead, I want the suite checked for free in the normal tests, so that a broken case is seen without paying

- **R4.1** `npm test` SHALL check R1.1 to R1.4, R1.7 and R1.9's citation on the
  case files, and that every case of the baseline exists.
- **R4.2** `npm test` SHALL NOT start `claude` or call a model.
- **R4.3** `docs/evals.md` SHALL say how to run the suite, add a case, read the
  numbers and accept a baseline, and what the numbers do not prove.

## 5. Constraints and assumptions

- From the Claude Code documentation read on 2026-12-31
  (`code.claude.com/docs/en/plugin-evals`): each run starts in an empty
  workspace, with the plugin and without the user's settings; a case script
  prepares the files, only with `--scaffold`; there are no graders written in
  code; the default judge is a small model.
- Not documented, and to be checked by T1 before the cases are written: how the
  `Agent` tool's input names the agent, and the keys of each run's result in the
  JSON.
- 18 runs per agent and kind are few. A fall of 1 or 2 can be chance, which is
  why R3.2 starts at 3; a small regression can go unseen.
- The full suite makes about 60 agent runs (20 cases, 3 runs), plus the judge's.
  The real cost is not known until the first run.
- `test/evals/` is inside the `test` agent's territory, so the config does not
  change.

## 6. Open questions

For the owner, before the plan:

1. Is US$ 10 a good limit when none is given (R2.2)?
2. Should a pull request that changes `agents/security.md`, `skills/security/`,
   `agents/pr.md`, `skills/pr-review/` or the model policy have to show an eval
   result? Proposed: yes, as a rule in `AGENTS.md` that you add after the first
   baseline, not as a check that refuses.
