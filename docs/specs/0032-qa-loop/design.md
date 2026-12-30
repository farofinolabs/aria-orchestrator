# Design: QA loop

**Spec ID:** 0032
**Status:** Implemented (run 20261230T170809Z-73391a, which carried T1 and T2 from 20261230T115354Z-ee0e4e, commits cf9681c, 8c66edf, a06bbc8, 53c801c and e9fa55b; release 0.2.31); every R#.# verified by npm test (2401/2401) on fixtures. Not verified: one loop on a real project with a web app. Known issues (final security review, nothing Critical or High): SEC-0032-F2 (Medium) and F1 (Low), accepted by the owner, and F3, F4, F6 and F7 (Low), in design.md section 8

## 1. Overview

```text
plan ── qa-meta: steps, browser tools, scenarios, QA tasks (approved)
  │
  ├─ run qa start ── copy of HEAD, built ── qa agent ── run qa drive
  │                                            │
  │                          report ── run qa record ── qa/round-N.json
  ├─ run qa route ── BUG inside the plan → test, fix, verify again, commit
  │               └ SPEC, a limit or a third repeat → stop, owner decides
  └─ run close ── last 2 rounds clean on HEAD, or refuse
```

## 2. The approved driver (R1)

`tasks.md` gets at most one `yaml qa-meta` block:

```yaml
steps:
  - start: npm run dev:seed
  - observe: node scripts/logs.mjs
browser_tools:
  - mcp__playwright__browser_navigate
scenarios:
  - S1: R1.1 | the order page shows the total
  - S2: J1 | the confirmation page shows the order number
hosts: []
not_observable:
  - R2.4: a database constraint, not visible from outside
test_task: T8
fix_tasks: [T9, T10]
```

- The parser is strict, like the one of `differential`: a line the format
  does not define is a problem, never a guess. The block joins the contract,
  and so the plan digest, only when it is present; other plans keep their
  digest.
- **Commands.** The journeys registry is free text. A command of
  `## Driving the app` is the text of a code span in one of its items; an
  item with none (`Ctrl-C`, a plain address) counts as `none yet`. Each step's
  command must equal one of them. `start` is required for a driver with a
  browser tool. A `stop` step is optional, because the controller stops what
  it started (R1.8).
- **`drive`** splits the command with `shell-tokens` and starts it without a
  shell, in the round's copy, in its own process group. `start` is detached
  and its output goes to a file that `drive` returns the end of. The group's
  id and the process's start time are stored, so an id used again by another
  process is never signalled. The agent never writes a command line of the
  app, so there is nothing to compare character by character.
- **Browser tools.** The names must match `mcp__<server>__<tool>` with no
  `*`. Refused, with case folded: a tool part that contains `evaluate`,
  `run_code`, `javascript`, `script`, `upload`, `file`, `install`, `drop`,
  `exec`, `eval`, `sql`, `shell`, `command`, `terminal`, `delete` or `write`.
  This list is a floor: the owner still reads each name in the plan.
- **Arguments of a browser tool (SEC-0032-P9).** Tools that only observe can
  write a file (`filename`, `filePath`) or run code (`initScript`). So the
  guard accepts only these names, at any depth and compared exactly: `url`,
  `element`, `ref`, `target`, `uid`, `selector`, `text`, `textGone`, `time`,
  `key`, `value`, `values`, `fields`, `name`, `type`, `button`, `modifiers`,
  `doubleClick`, `dblClick`, `slowly`, `submit`, `fullPage`, `level`, `all`,
  `static`, `width`, `height`, `index`, `action`, `startElement`, `startRef`,
  `endElement` and `endRef`. A tool that needs another one cannot be used.
- **Addresses (SEC-0032-P12).** Each `url` is parsed with `URL`. Only `http:`
  and `https:` pass, with no user name or password, and with a host that is
  `localhost`, `[::1]`, in 127.0.0.0/8, or exactly equal to one of `hosts`. A
  value that does not parse, or has no scheme, is refused.
- **The agent.** `agents/qa.md` has no `tools` field, because the project's
  server names are not known to the plugin. It has `disallowedTools` with
  Write, Edit, MultiEdit, NotebookEdit, Agent, Skill, WebFetch and WebSearch.
- **The guard.** The rule is for `agent_type` `aria-orchestrator:qa`, compared
  exactly, and the loop dispatches only that type, never a project's own `qa`
  agent (SEC-0032-P11). It runs before the "no task is
  running" exit, since no task runs during a round. It reads the approved
  plan of the one run of this worktree with an open round; with none, or more
  than one, every MCP tool and `drive` are refused.
  - Bash is one plain command, with no pipe, chain, redirection or
    substitution: `aria run qa drive <run> <step>`, or `cat`, `head`, `ls`,
    `grep` or `rg` with the flags the auditors may use. `sort` and the rest of
    the auditors' list are not in it (SEC-0032-P1). An operand with a glob, a
    brace, a `~` or a variable is refused, because the guard could not tell
    which file it names (SEC-0032-P18). The auditors' own `sort`
    stays with spec 0035.
  - `SubagentHandback`, compared exactly, is allowed before any state is read
    (R1.14). It only sends text to the session that started the agent, and
    that text is data there (R1.6).
  - An internal error of the guard is a denial for `qa`, whatever the other
    tool and the state (SEC-0032-P2).
  - A new `PreToolUse` entry with the matcher `*`, after the existing ones,
    runs the guard for every tool, so that the rule is an allow list and not
    the eight names of the agent file (SEC-0032-P3). For any other actor on a
    tool outside the existing matcher it exits before it reads any state.
    The
  existing matchers do not change, because tests pin them and `aria cleanup`
  compares project hooks with them. `lib/cleanup.mjs` leaves out a
    plugin matcher that matches every tool (`*`, empty or absent on
    `PreToolUse`), so a project's own guard is never offered for removal
    (SEC-0032-P17). The README's Hooks table gains the row.

## 3. Reports (R2)

- `qa start` needs every other task accepted and its change committed. It
  writes `.aria/runs/<run>/qa/open.json` with the round's number, `HEAD` tree
  and copy. A second `start` while a round is open ends that one, stored as
  `abandoned`. An abandoned round counts for `qa.maxRounds` and breaks a
  streak of clean rounds.
- `.aria/runs/<run>/qa/round-<N>.json` holds the round, the tree, the result
  of each scenario and the findings. The file is written once and never
  edited; the manifest holds its digest.
- What the controller reads from `open.json` is checked before it acts on it
  (SEC-0032-P14): the group id is an integer above 1 whose process has the
  stored start time, and the copy is a real directory directly under
  `.aria/snapshots`. If not, it signals and removes nothing, and reports it.
- `drive` adds the result of each step to `open.json`, which is how `record`
  knows that the app of this round ran (R2.2). It does not prove which app
  the agent looked at; a port taken by another process normally ends the
  `start` step, and that refuses the report.
- The id of a finding is the SHA-256 of the scenario's id, criterion and
  expected text, all from the plan, cut to 12 characters. Two different
  defects in one scenario therefore share an id. That is the safe side: it
  can only stop the loop earlier (R3.4).

## 4. The loop (R3)

- `run observe` returns, for a run with a driver, the next step: `round`,
  `route`, `dispatch` or `close`. One tick of `follow-run` does that step.
- `qa route` applies R3.2 to R3.4 itself, writes `qa/batch-<N>.json` with the
  findings and their tasks, and puts those tasks back to pending. The attempt
  numbers go on, so no evidence is overwritten. The limits of three and five
  failures count from the start of the batch: each attempt in `defects.json`
  gets its batch number, and no entry is ever deleted. The counting and the
  new event types are in `lib/run-state.mjs`, so they are T2's
  (SEC-0032-P10).
- **Verifying again (R3.7).** Accepting the last fix of a batch takes every
  accepted task whose recorded files differ from the new tree, and every one
  with an empty list of files, and runs its `verification` there. The state of each gains
  `reverified: { batch, tree, evidence }`, and `completionIsValid` compares
  the files with that tree. `end_tree`, the red records and the first
  evidence are not touched. All or nothing: one failure writes none.
- During a batch, the dependencies of a QA task are only the batch's own
  tasks: the others can be void until the last fix.
- The QA test task adds a new file for each batch. `accept` judges it with
  `protectedChanges` over every path, so it cannot weaken a test that R3.7
  runs again (R3.9).
- A task with `reverified` is not carried by `--carry`: it is dispatched
  again.

## 5. Closing (R4)

`closeCommand` reads the last rounds, checks their digests and their tree
against `HEAD`, and applies R4.2 itself. It never trusts a "clean" field from
a report. The citations of `INTENDED` go through `citationFindings`.

## 6. Risks and alternatives considered

- **Rounds as normal tasks with a verification command:** rejected. A round
  is a judgement by a model and must not count as a passed check.
- **Let `qa` write the failing test:** rejected. The agent that finds the
  defect does not write its proof.
- **A new run with `--carry` for each batch:** rejected by the owner, who
  would have to click for each one. It also carries no task whose file the
  batch changed.
- **Risk:** a page can hold text that tries to direct the agent. It has no
  write tool, its commands are fixed by the plan, and a finding only leads to
  work inside the approved paths. R1.9 limits the addresses it opens, but
  not where a link or a script of the page leads.
  An agent that disobeys R1.11 could still type repository text into a page.
- **Risk:** the new hook entry starts one short process for each tool call of
  every session, reads included.
- **Risk:** the app is the project's own code and runs with the user's
  rights, as `run.closeBuild` does.
- **Risk:** cost. Each round reports its tokens, and `qa.tokenLimit` stops
  the loop.

## 7. Migrations and rollout

A project with no `qa-meta` block sees one new line in the output of
`run close` (R4.4). Rollback: revert the commit.

## 8. Known issues after the final review

Nothing Critical or High. The owner accepted F1 and F2 for this release on
2026-12-30; all of them go to a follow-up spec.

- **SEC-0032-F2 (Medium, reproduced):** an edit made by no task, to a file
  that another fix of the same batch wrote, passes, and the run can close.
  The skills say that nobody edits a file outside the batch's tasks, but
  nothing enforces it.
- **SEC-0032-F1 (Low, not reproduced):** a narrow window, while a snapshot is
  copied, in which the last fix could verify again on a tree without the
  other fix. An overlapping accept is refused, and its retry verifies the
  final tree. The skills say to run one fix at a time.
- **SEC-0032-F3 (Low, reproduced; fails safe):** a tracked file edited locally
  before `qa route` gets the QA test task refused as `protected test
  changed`, and the run is blocked. The skills ask for a clean tree first.
- **SEC-0032-F4 (Low, not run):** two accepts can both take over the lock of a
  dead process, and a lock whose process id was used again is never taken
  over. The next round is refused, so nothing wrong passes.
- **SEC-0032-F6 (Low):** the skills forbid `aria-execute` for the fixes of a
  batch but not for its test task, after which the workflow would go on to
  the fixes and could run them together.
- **SEC-0032-F7 (Low):** the README does not mention F2.
