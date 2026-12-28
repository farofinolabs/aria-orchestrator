# Requirements: run isolation and guards

**Spec ID:** 0030
**Status:** Draft

## 1. Summary

Runs in sibling worktrees share one git config and one approval registry,
so ordinary work in one of them makes `aria run accept` refuse a correct
task in another, and no retry recovers it (#127). This spec makes the
comparison ignore exactly that ordinary work and nothing else. It also
closes the gaps left in the push gate (#133), in the tool guard (#70, items
1 and 2) and by spec 0029's final review (SEC-0029-F5, F7, F8 and F9).

## 2. Goals

- A push, a new branch or an approval in another worktree does not refuse a
  task here (R1).
- An `accept` that ends late never overwrites a newer state (R2).
- A push inside a shell string is seen under any launcher (R3).
- A short glob or an operand rename does not reach the approval channel (R4).
- The Lead reads what to do after a workflow stops (R5).

## 3. Non-goals

- Items 3 and 4 of #70: `run create` is already refused to subagents, and
  `pathsChangedSince` already validates tree ids.
- Isolating worktrees with `extensions.worktreeConfig`, or moving the
  registry out of the git common dir.
- SEC-0002-P57, P58, P60 and P61: they stay known risks (section 6).
- A launcher that takes a command string itself (`npx -c`,
  `nix-shell --run`): it stays a disclosed limit of the push gate.

## 4. User stories and acceptance criteria

### R1. As the owner, I want runs in sibling worktrees not to refuse each other's tasks, so that a correct task is accepted once

- **R1.1** WHEN the only change to a git `config` file since the task
  started is to `branch.<name>.remote`, `branch.<name>.merge` or
  `branch.<name>.rebase`, for a branch that is not the run's own,
  `aria run accept` SHALL NOT report that file as changed.
- **R1.2** IF such a `remote` value is neither `.` nor a remote configured
  when the task started, or such a `merge` value does not start with
  `refs/heads/`, THEN the change SHALL be reported.
- **R1.3** IF any other key is added, changed or removed, or the file cannot
  be parsed, THEN `accept` SHALL report the file, as today. This includes
  `core.*`, `include.*`, `includeIf.*`, `alias.*`, `filter.*`, `url.*`,
  `credential.*`, `remote.*` and every key of the run's own branch.
- **R1.4** WHEN the approval registry only gained complete events of other
  runs, `accept` SHALL NOT report it.
- **R1.5** IF an event that was in the registry when the task started was
  edited, removed or reordered, or a new line is an event of this run, has
  no run id or is not valid JSON, THEN `accept` SHALL report the registry.
- **R1.6** The rules of R1.4 and R1.5 SHALL apply to the record of consumed
  approvals: only new entries that belong to events of other runs are
  ignored.
- **R1.7** The comparison made before and after each verification command
  SHALL follow R1.1 to R1.6.
- **R1.8** WHEN a task is retried, the comparison SHALL still start from the
  first attempt's record, so that a real change is reported in every attempt.

### R2. As the Lead, I want `accept` to decide only for the attempt it checked, so that a late answer changes nothing

- **R2.1** IF the task is no longer `running`, or its attempt number
  changed, when `accept` is about to record its result, THEN `accept` SHALL
  record nothing, release no lock and exit with an error that names the
  state it found (SEC-0029-F5).
- **R2.2** IF a handoff's `status` is not `completed`, THEN `accept` SHALL
  refuse it before any check, record nothing, and name `aria run fail`.

### R3. As the owner, I want a push in a shell string refused under any launcher, so that an unknown program does not hide it

- **R3.1** WHEN the program of a command is unknown to the push gate and one
  of its arguments is a shell (`sh`, `bash`, `zsh`, `dash`, `ksh` or `fish`,
  with or without a path), the gate SHALL read the words from that argument
  on as a wrapped command (SEC-0002-P56). Examples to refuse:
  `poetry run bash -c 'git push --tags'` and
  `gtimeout 60 bash -c 'gh release create v0.3.0'`.
- **R3.2** WHEN the wrapped command holds no gated operation, the gate SHALL
  give the answer it gives today. Example to allow:
  `poetry run bash -c 'npm test'`.
- **R3.3** IF reading nested commands goes past a fixed limit, THEN the gate
  SHALL refuse the call and say that the command is too deeply nested
  (SEC-0002-P59).

### R4. As the owner, I want no Bash operand to reach the approval channel under another name, so that only the hook records an approval

- **R4.1** IF a Bash word holds a glob whose literal directory exists, and
  the glob matches a file of the approval channel there, THEN the tool guard
  SHALL deny the call, however short the fixed text is. Example:
  `node hooks/q*`.
- **R4.2** WHILE a task runs, IF a subagent's Bash operand resolves into a
  `.git/` directory or into the `aria` directory of the git common dir, THEN
  the tool guard SHALL deny the call, for every program. Symbolic links are
  resolved first.
- **R4.3** IF the directory of R4.1 cannot be read, THEN the guard SHALL
  deny the call.
- **R4.4** WHEN a glob matches only files outside the channel, such as
  `test/q*.test.mjs`, the guard SHALL NOT deny the call because of R4.1.

### R5. As the Lead, I want every stop of a workflow to say what to do, so that I do not repeat a step that is still running

- **R5.1** WHEN `aria-execute` stops because a `start` step gave no result,
  the diagnosis SHALL say that a task that is `running` has no worker and
  that `aria run fail` has to be recorded before the next run of the
  workflow (SEC-0029-F7).
- **R5.2** The `orchestrate` skill SHALL send the Lead to the manual
  protocol only when the Workflow tool is not offered or the `diagnosis`
  names a missing capability of the runtime. For any other `diagnosis` it
  SHALL tell the Lead to do what the text says (SEC-0029-F8).
- **R5.3** IF the recorded pre-review blocks and this one does not, THEN
  `aria-plan` SHALL return `ok: false` (SEC-0029-F9).

## 5. Constraints and assumptions

- Every comparison fails closed: R1 lists what is ignored, never what is
  dangerous.
- A task that is `running` while the plugin is updated holds the old digests.
  Its `accept` refuses, and the task has to be started in a new run.
- The spec changes guard and controller code, so it needs a `security`
  pre-review and a final review.

## 6. Open questions

1. P57 (`git` with no visible subcommand after an unknown program), P58 (an
   alias that runs a push), P60 (zsh's `=(…)`) and P61 (two false refusals)
   stay known risks in this draft. The owner decides whether any of them
   enters.
2. R4.2 also stops a worker from reading `.git/` with `cat` or `ls`. This
   draft accepts that, because git commands that only read still work.
