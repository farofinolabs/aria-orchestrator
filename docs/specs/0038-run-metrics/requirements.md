# Requirements: metrics over the runs

**Spec ID:** 0038
**Status:** Draft

## 1. Summary

Every run keeps its attempts, defects and tokens, and nothing reads more than
one run at a time. A count made by hand on 2026-12-31 shows what stays unseen:
of the 111 runs recorded in this repository 84 were cancelled, and the most
widespread kind of defect, `other` from `engine`, came up in 12 specs. Spec
0008 left "several runs in one retro" to a later spec, and spec 0013 left its
`usage.json` files as input for a comparison. This spec adds `aria metrics`,
which reads the runs of the repository, and gives the `retro` skill the defects
that keep coming back.

## 2. Goals

- One command answers, for each agent: how many tasks were accepted, how many
  at the first attempt, and which defects came up.
- One command answers, for each spec: how many runs and plans it needed, and
  how many tokens it spent.
- A defect that comes back in several specs is named, with the runs that
  recorded it.
- No rate is shown without the counts behind it.

## 3. Non-goals

- Ranking agents, or a single score. The numbers describe a small sample.
- Judging the reviewers. A finding's truth is not recorded by a run; the evals
  of spec 0036 measure it, where the right answer is known.
- Cost in money, charts, a dashboard, or sending any number out of the machine.
- Refusing a plan or a task because of a number.
- Runs of a worktree that was removed, or of another repository.

## 4. User stories and acceptance criteria

"A run" is a directory with a valid manifest under `.aria/runs/` of any
worktree of the repository. "In the window" means created at or after `--since`.

### R1. As the owner, I want the numbers of each agent, so that I know where work is redone

- **R1.1** WHEN `aria metrics` runs, it SHALL read the runs of every worktree of
  the repository, and count a run id once.
- **R1.2** For each task owner it SHALL give the accepted tasks, the tasks
  accepted at the first attempt, the total of attempts, and the defects per
  category.
- **R1.3** A task carried from another run (`--carry`) SHALL be counted only in
  the run that accepted it first.
- **R1.4** The owner of a task SHALL come from the run's approved plan or,
  without one, from its last presented plan; IF neither can be read, THEN the
  task SHALL count under `unknown`.
- **R1.5** For each owner it SHALL give the median time from `task_started` to
  `task_completed` of the accepted attempts.
- **R1.6** The command SHALL print each rate as its two counts, and add a
  percentage only from 10 tasks up. 9 of 9 prints `9/9`; 9 of 10 prints
  `9/10 (90%)`; 10 of 11 prints `10/11 (91%)`.

### R2. As the owner, I want the numbers of each spec, so that I see what a spec really cost

- **R2.1** For each spec it SHALL give the runs created, the runs cancelled
  before and after an approval, the runs blocked at least once, and the state
  of the last one.
- **R2.2** For each spec with a `usage.json` it SHALL give the tokens by type.
  WHEN several runs of a spec have the same branch, it SHALL use only the most
  recent file, because each file counts the whole branch.
- **R2.3** IF no run of a spec has a `usage.json`, THEN its tokens SHALL be
  shown as not recorded, never as 0.
- **R2.4** WHERE a run has a `trace.json` (spec 0037), the command SHALL add the
  refused calls and the signals to its spec; without one it SHALL say so.

### R3. As the Lead, I want the defects that come back, so that the retro fixes the cause and not one case

- **R3.1** The command SHALL list as recurring each pair of owner and category
  recorded in at least 3 different specs in the window. 2 specs are not listed,
  3 are; 5 runs of one spec are not.
- **R3.2** Each recurring pair SHALL carry the specs, the run ids and the defect
  keys that recorded it, the most widespread pair first.
- **R3.3** The `retro` skill SHALL run `aria metrics --json` after it reads the
  run, and mark a proposal as `recurring` when its defect belongs to a listed
  pair, naming the specs.
- **R3.4** The `retro` skill SHALL still propose only from the evidence of the
  run it was asked about: a recurring pair with no defect in that run is shown
  to the owner and gets no proposal.
- **R3.5** WHEN the recurring category is `other`, the skill SHALL say that the
  category hides the cause, and propose from the findings, not from the pair.

### R4. As the owner, I want to ask for a period or a spec and trust the answer, so that I can compare before and after a change

- **R4.1** `--since <YYYY-MM-DD>` SHALL limit the runs to those created on that
  day or later, in UTC. With `2026-12-10`, a run created at
  `2026-12-09T23:59:59Z` is out and one at `2026-12-10T00:00:00Z` is in.
- **R4.2** `--spec <NNNN-slug>` SHALL limit the runs to that spec.
- **R4.3** IF an option's value is not valid, THEN the command SHALL exit 2 and
  print no numbers.
- **R4.4** IF a run's files cannot be read, THEN the command SHALL leave that run
  out, name it and its problem in the output, and exit 0.
- **R4.5** IF no run is in the window, THEN the command SHALL say so and exit 0.
- **R4.6** `aria metrics` SHALL NOT write, create or delete any file.
- **R4.7** WHERE `--json` is given, it SHALL print the same content as JSON.
- **R4.8** Every string read from a run's files SHALL have its control
  characters escaped before it is printed.
- **R4.9** `aria --help` and the README SHALL list the command, its options and
  what the numbers do not say (section 3).

## 5. Constraints and assumptions

- `.aria/` is git-ignored and local. The numbers are of one machine, and two
  people see different ones.
- `defects.json` keys include the task id, so R3.1 matches owner and category,
  which is coarser than one cause. The retro reads the findings to tell causes
  apart.
- A `usage.json` counts the whole branch (spec 0013), which is why R2.2 takes
  one file.
- Spec 0037 is not required: R2.4 works with and without its file.
- `lib/**`, `bin/**` and `skills/**` match `plugin-guard-code`, so `security`
  reviews before dispatch and before done.

## 6. Open questions

For the owner, before the plan:

1. Is 3 specs the right limit for R3.1? With the records of 2026-12-31 it would list 8
   pairs. Proposed: yes.
2. Should the numbers be kept in the repository after each release, so that
   other machines see them? Proposed: no, not in this spec.
