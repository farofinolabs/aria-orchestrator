# Requirements: a standing grant for low-risk plans

**Spec ID:** 0040
**Status:** Draft

## 1. Summary

Every plan waits for the owner's click, whether it rewrites the tool guard or
fixes a sentence in `docs/`. That is right while nothing shows how an agent
behaves, and spec 0038 will show it. This spec lets the owner click once on a
**standing grant**: a short, narrow permission for plans of one kind, offered
only to an agent whose record supports it, spent plan by plan, and ended by the
first problem. The grant changes who waits for a click. It does not change
what a plan may do, how a task is accepted, or who merges.

## 2. Goals

- A plan inside a live grant starts without a new click, and the run says which
  grant approved it.
- Every grant begins with a click on an exact question, as a plan does.
- No plan that touches a governance path, needs a `security` review or has a
  `lead` task ever starts under a grant.
- A project that never turns the option on sees no change.

## 3. Non-goals

- Merge, deploy, release or marking a pull request ready without the owner.
- Levels of autonomy per agent, or a score that raises them by itself. A record
  makes a grant possible; only a click makes it exist.
- A grant for this machine's other repositories, or one kept in git.
- Changing acceptance: territory, checks, attempts and close-out stay as they
  are.
- Protection against someone with a shell on the owner's machine, which the
  approval by click does not give either.

## 4. User stories and acceptance criteria

### R1. As the owner, I want a grant to be possible only where the record supports it, so that autonomy follows evidence

- **R1.1** `aria.config.json` SHALL accept `autonomy.grants`, `"off"` (the
  default) or `"on"`. IF it has another value, THEN `aria validate config` SHALL
  report it.
- **R1.2** WHILE `autonomy.grants` is `"off"`, `aria grant plan` SHALL refuse,
  and no grant SHALL approve a plan.
- **R1.3** WHEN `aria grant plan --agent <name> --path <glob>... --plans <n>
  --days <n>` runs, it SHALL print the grant's exact limits, the agent's record
  and the exact question that approves it.
- **R1.4** The command SHALL refuse a grant for an agent whose last 20 tasks
  accepted in this repository had fewer than 18 accepted at the first attempt.
  17 of 20 is refused, 18 of 20 is not. With fewer than 20 accepted tasks it
  SHALL refuse.
- **R1.5** The command SHALL refuse a grant for an agent with a defect of
  category `out_of_territory`, `sensitive_change`, `protected_test` or
  `shortcut_added` recorded in the runs of those 20 tasks.
- **R1.6** `--plans` SHALL accept 1 to 10 and `--days` 1 to 14. 0, 11 plans and
  15 days are refused; 10 plans and 14 days are not.
- **R1.7** IF a path of the grant is outside the agent's `allowedPaths`, can
  match a governance path, or can match a path for which an impact rule
  requires a review, THEN the command SHALL refuse and name the path.

### R2. As the owner, I want a grant to exist only by my click, so that no agent can give itself one

- **R2.1** Only a click on the yes option of the exact question of R1.3 SHALL
  create a grant, under the rules that hold for a plan's question: the main
  interactive session, no answer filled in by the model, the exact template.
- **R2.2** The question SHALL show the agent, the paths, the number of plans, the
  last day and a digest prefix of all of them.
- **R2.3** IF any limit changes after the question was printed, THEN the click
  SHALL create no grant.
- **R2.4** An agent SHALL have at most one live grant. WHILE one is live,
  `aria grant plan` for the same agent SHALL refuse and name it.
- **R2.5** A grant SHALL belong to the repository's git common dir, and SHALL NOT
  be accepted in another.

### R3. As the owner, I want a grant to cover only plans I would have approved without reading twice, so that the rest still comes to me

- **R3.1** A plan SHALL be covered only when each of its tasks that writes is
  owned by the grant's agent, and each entry of its `allowed_paths` is a grant's
  path or lies inside one.
- **R3.2** A plan with a read-only task of any owner but `lead` SHALL be covered
  only when that task's verification passes R3.4.
- **R3.3** A plan SHALL NOT be covered IF it has a `lead` task,
  `modifies_protected`, `allows_shortcuts`, `differential`,
  `exclusive_resources`, a QA driver or an impact rule that requires a review, or
  `guardRails.shortcuts` is `"off"`.
- **R3.4** Every verification and `expect_red` command of a covered plan SHALL be
  one of the task owner's `defaultVerification` or of the config's `checks`,
  exactly as written there.
- **R3.5** WHEN `aria run plan` presents a plan, it SHALL say whether a live
  grant covers it and, when none does, the first reason.
- **R3.6** A covered plan SHALL have at most 5 tasks. 5 is covered, 6 is not.

### R4. As the owner, I want each use of a grant recorded and checked again, so that a run never rests on a grant that ended

- **R4.1** WHEN `aria run record-approval <run-id> --grant <id>` runs on a covered
  plan, it SHALL approve the run, record the grant's id as the origin and spend
  one plan of the grant.
- **R4.2** IF the plan is not covered, or the grant is spent, expired, ended or
  unknown, THEN the command SHALL refuse with the reason and approve nothing.
- **R4.3** A grant of `n` plans SHALL approve at most `n` runs, whatever the
  number of sessions and worktrees that try at once.
- **R4.4** Every check of an approval's origin (dispatch, accept, close,
  `aria validate run`) SHALL verify the grant's click, its digest and its record
  of use for that run, and SHALL refuse the run if one is missing.
- **R4.5** WHEN a grant expires or is revoked after it approved a run, that run
  SHALL keep its approval; a changed plan SHALL need a new one.
- **R4.6** `aria status` and the pull request text of the `orchestrate` skill
  SHALL say that the run was approved under the grant, with its id.

### R5. As the owner, I want a grant to end at the first problem or when I say so, so that a mistake does not repeat

- **R5.1** WHEN a run approved under a grant records a defect of a category of
  R1.5, or is blocked, the grant SHALL end.
- **R5.2** WHEN a grant ends by R5.1, the run that caused it SHALL stop
  dispatching new tasks until the owner approves its plan by click.
- **R5.3** `aria grant revoke <id>` SHALL end a grant at once, from any session.
- **R5.4** An ended grant SHALL NOT become live again.
- **R5.5** `aria grant list` SHALL show each grant with its limits, the plans
  spent, the runs it approved, and why it ended.
- **R5.6** WHEN `autonomy.grants` goes back to `"off"`, no live grant SHALL
  approve another plan.

### R6. As the Lead, I want to know when a grant applies, so that I neither skip a click nor ask for one that is not needed

- **R6.1** The `orchestrate` skill SHALL tell the Lead to show the plan in full
  before it uses a grant, and to use one only when `aria run plan` says that it
  covers the plan.
- **R6.2** The skill SHALL say that the Lead never proposes a grant on its own;
  the owner asks for one.
- **R6.3** The tool guard SHALL refuse `aria grant plan` and
  `aria run record-approval --grant` to every subagent, the `controller`
  included.
- **R6.4** The README SHALL state the rule as it becomes: only the owner's click
  approves, on a plan or on a grant that covers it.

## 5. Constraints and assumptions

- Spec 0038 is implemented first: R1.4 and R1.5 use its reader. The evals of
  0036 should exist before the owner turns the option on, but no code checks it.
- On 2026-12-31 a count by hand over all runs recorded here gave `content` 24 of
  25 tasks accepted at the first attempt, and `engine` 30 of 37. In this
  repository the impact rules require `security` for `lib/**`, `bin/**`,
  `hooks/**`, `skills/**` and others, so of what `content` owns only `docs/**`,
  `templates/**`, `locales/**` and the root documents could be granted.
- The records behind R1.4 are local files that a person with a shell can change.
  They make a grant possible; the click is what approves.
- The spec changes the approval channel, the most sensitive code of the plugin.
  `security` reviews the plan before dispatch and the result before done.

## 6. Open questions

For the owner, before the plan. The first one decides whether this spec exists:

1. Today only the owner's click on the approval question approves a plan. It is
   ARIA's main promise. This spec changes it to a click on a plan **or on a
   grant that covers it**. Do you accept that change? If not, this spec is
   dropped, and an agent's record stays as information in `aria metrics`.
2. Are the limits right: 20 tasks, 18 at the first attempt, 10 plans, 14 days, 5
   tasks? They are a first guess, on the careful side.
