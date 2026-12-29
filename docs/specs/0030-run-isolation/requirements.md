# Requirements: run isolation and guards

**Spec ID:** 0030
**Status:** Implemented (run 20261229T140836Z-70d78b, which carried T4 and T5 from 20261229T004621Z-f5dca2, commits 80f3be3 and c47ae6e; release 0.2.27); every R#.# verified by npm test (2161/2161). Not verified yet: one push from a second worktree while a task runs in the first, by hand, after the release. Known issues (final security reviews, nothing Critical or High): SEC-0030-F3 and F4 (Medium, already on main), F5, F6, F7, F11 and F12 (Low), in design.md section 8; the first five go to a new spec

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
- A release approved or published while a task runs still refuses that task:
  its registry lines carry no run id (SEC-0030-P3).
- Authenticating the registry lines. A forged approval of a run in a sibling
  worktree is disclosed by R1.10, not refused (SEC-0030-P1).
- A run that is approved again after one of its tasks failed: its own new
  approval refuses every retry of that task, as today. The way out is to
  cancel the run and create another with `--carry` (SEC-0030-P27).
- A launcher that takes a command string itself (`npx -c`,
  `nix-shell --run`): it stays a disclosed limit of the push gate.

## 4. User stories and acceptance criteria

### R1. As the owner, I want runs in sibling worktrees not to refuse each other's tasks, so that a correct task is accepted once

- **R1.1** WHEN the only change to a git `config` file since the task
  started is to `branch.<name>.remote`, `branch.<name>.merge`,
  `branch.<name>.rebase`, `branch.<name>.vscode-merge-base` or
  `branch.<name>.github-pr-owner-number`, for a branch that is not an own
  branch (R1.11), `aria run accept` SHALL NOT report that file as changed.
- **R1.2** IF such a `remote` value is neither `.` nor a remote configured
  when the task started, or such a `merge` value does not start with
  `refs/heads/`, THEN the change SHALL be reported.
- **R1.3** IF any other key is added, changed or removed, the file cannot be
  parsed, is not a regular file, or appeared, disappeared or changed its
  type, THEN `accept` SHALL report the file. This includes `core.*`,
  `include.*`, `includeIf.*`, `alias.*`, `filter.*`, `url.*`,
  `credential.*`, `remote.*` and every key of an own branch.
- **R1.4** WHEN the approval registry only gained complete, well-formed
  lines, each one a rejection or the approval of a run that has no directory
  in this worktree's `.aria/runs/`, `accept` SHALL NOT report it.
- **R1.5** IF a line that was in the registry when the task started was
  edited, removed or reordered, the registry is not a regular file, or a new
  line is anything R1.4 does not list (an approval of this run or of another
  run of this worktree, a release line, a line of any other shape), THEN
  `accept` SHALL report the registry.
- **R1.6** In the record of consumed approvals, `accept` SHALL ignore only a
  new regular file whose name is that of a valid event id, whose content is
  a JSON object with the single key `run_id`, and whose event is in the
  registry as an approval of that same run, which has no directory in this worktree's `.aria/runs/`. Any other
  change SHALL be reported.
- **R1.7** The comparison made before and after each verification command
  SHALL follow R1.1 to R1.6. WHEN the caller has no run id, as in
  `run create --carry`, the comparison of the registry and of the consumed
  approvals SHALL ignore nothing.
- **R1.8** WHEN a task is retried, the comparison SHALL still start from the
  first attempt's record, so that a real change is reported in every attempt.
- **R1.9** IF the task is `running`, THEN `aria run start` SHALL refuse,
  change nothing and name `aria run fail`, so that a second `start` never
  replaces the record of the first (SEC-0030-P2).
- **R1.10** `accept` SHALL return, and store in the task's state, the event
  id and run id of every approval and consumed entry it ignored, up to the
  end of its last verification, as `registry_ignored`, and
  `aria status <run> --json` SHALL list it for each task. A change that R1
  does not ignore, found after the last verification, refuses the task. The
  `orchestrate` skill SHALL tell the Lead to read the list there and show it
  to the owner before `aria-review` or `aria run close`.
- **R1.11** The own branches SHALL be the branch in the run's manifest, the
  branch checked out in this worktree and the repository's default branch,
  when `origin` says which one it is.
  IF that set at `accept` differs from the set when the task started, THEN
  the `config` file SHALL be reported.
- **R1.12** WHEN the last registry line has no newline or a new consumed
  entry is empty, `accept` SHALL read it once more before it reports it.
- **R1.13** The runs of this worktree SHALL be the ones with an entry in its
  `.aria/runs/` when any task of this run started, or when `accept`
  compares. IF an entry whose name is a run id was there when the task
  started and is gone, THEN `accept` SHALL report `.aria/runs` and name the
  missing run ids. Other names do not count, and a new entry is not a change
  (SEC-0030-F1, P28, P29).
- **R1.14** WHEN `run create --carry` carries a task whose state has
  `registry_ignored`, the new run's state of that task SHALL keep the list,
  so that `aria status <run> --json` still shows it (SEC-0030-F8).
- **R1.15** IF two ignored lines have the same event id and different run
  ids, THEN `registry_ignored` SHALL list both (SEC-0030-F9).
- **R1.16** As an exception to R1.3, IF git cannot parse the common `config` file, `accept` MAY stop
  with an error that names the file instead of a finding; it SHALL accept
  nothing.

### R2. As the Lead, I want `accept` to decide only for the attempt it checked, so that a late answer changes nothing

- **R2.1** IF the task's state is missing, is no longer `running`, or has
  another attempt number when `accept` is about to write an evidence file or
  to record its result, THEN `accept` SHALL write nothing more, release no
  lock and exit with an error that starts with `attempt superseded:` and
  names the state it found (SEC-0029-F5).
- **R2.2** IF a handoff's `status` is not `completed`, THEN `accept` SHALL
  refuse it before any check, record nothing, and name `aria run fail`.
- **R2.3** WHEN `accept` answers with the error of R2.1, `aria-execute`
  SHALL treat the task as unresolved and SHALL NOT record a failure. The
  diagnosis SHALL say that another attempt owns the task, to check
  `aria status` and to record nothing for it.

### R3. As the owner, I want a push in a shell string refused under any launcher, so that an unknown program does not hide it

- **R3.1** WHEN the program of a command is unknown to the push gate and one
  of its arguments is a shell (`sh`, `bash`, `zsh`, `dash`, `ksh` or `fish`,
  with or without a path), the gate SHALL read the words from that argument
  on, with the command's redirections, as a wrapped command, also when a
  `git` or `gh` word comes first (SEC-0002-P56). Examples to refuse:
  `poetry run bash -c 'git push --tags'`,
  `gtimeout 60 bash -c 'gh release create v0.3.0'`,
  `gtimeout 60 bash <<< 'git push --tags'` and
  `poetry run --with git bash -c 'gh release create v1'`.
- **R3.2** WHEN the wrapped command holds no gated operation, the gate SHALL
  give the answer it gives today. Example to allow:
  `poetry run bash -c 'npm test'`.
- **R3.3** IF reading nested commands of any kind goes past a fixed depth,
  or the call holds more than a fixed number of commands, THEN the gate
  SHALL stop reading at once and refuse the call, whatever words it holds,
  and say that the command is too deeply nested or too long. A command with
  40 nested `find -exec` SHALL be refused in under 2 seconds
  (SEC-0002-P59).

### R4. As the owner, I want no Bash operand to reach the approval channel under another name, so that only the hook records an approval

- **R4.1** IF a Bash word holds a shell glob (`*`, `?`, `[...]` or
  `{...}`), its directory is literal and exists, and the glob matches a file
  of the approval channel there, THEN the tool guard SHALL deny the call,
  however short the fixed text is. Examples: `node hooks/q*`,
  `node hooks/[q]*` and `node hooks/{q,x}*`. Only a name made of `*` and an
  optional extension, such as `hooks/*` or `hooks/*.mjs`, stays allowed, as
  in spec 0009 R3.3. A word whose only expansion is a variable follows
  today's rule.
- **R4.2** WHILE a task runs, IF an operand of a subagent's Bash call, or a
  value attached to an option (`--log-file=.git/x`, `-o.git/x`), resolves to
  a `.git` directory, into one, or into this repository's git dir or git
  common dir, THEN the tool guard SHALL deny the call. Each command of a
  chain is judged by itself, and one that the guard's check for read-only
  agents finds no problem in is exempt; `sort -o .git/x` and
  `git diff --output=.git/x` are not. Symbolic links are resolved first. A
  path inside this worktree and outside its `.git` does not count as inside
  the common dir. A redirection that writes there is denied for every
  program.
- **R4.3** IF the directory of R4.1 exists and cannot be read, THEN the
  guard SHALL deny the call. A directory that does not exist SHALL NOT be a
  reason to deny it.
- **R4.4** WHEN a glob matches only files outside the channel, such as
  `test/q*.test.mjs`, the guard SHALL NOT deny the call because of R4.1.
- **R4.5** WHEN the command has a `cd` or a `pushd` with a literal target,
  R4.1 SHALL use the directory it leads to: `cd hooks && node q*` is denied
  and `cd site && ls p*` is not. IF such a target, or the directory part of
  the glob, holds an expansion or `~`, and the glob matches the name of a
  channel file, THEN the guard SHALL deny the call without reading any
  directory. Examples: `node h*/q*` and
  `node $CLAUDE_PLUGIN_ROOT/hooks/q*`.
- **R4.6** The guard's check for read-only agents SHALL count as an operand
  of `uniq` a lone `-`, every word that does not start with `-`, and every
  word after the first operand or after `--`. It SHALL NOT skip the value of
  an option: `uniq -f 1 a` stays refused, as today. So `uniq - .git/x` and
  `uniq -- - .git/x` are refused as writes, by R4.2 and for a read-only
  agent (SEC-0030-F2, P31).

### R5. As the Lead, I want every stop of a workflow to say what to do, so that I do not repeat a step that is still running

- **R5.1** WHEN `aria-execute` stops because a `start` step gave no result,
  the diagnosis SHALL say, only for the tasks whose `start` gave no result,
  that one shown as `running` has no worker and that `aria run fail` has to
  be recorded before the next run of the workflow (SEC-0029-F7).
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

None. The owner decided on 2026-12-28:

1. A new approval of a sibling worktree's run is ignored and disclosed
   (R1.4, R1.10), not refused (SEC-0030-P1).
2. The double `start` is fixed here (R1.9, SEC-0030-P2).
3. R4.2 exempts commands that only read (SEC-0030-P10).
4. P57 (`git` with no visible subcommand after an unknown program), P58 (an
   alias that runs a push), P60 (zsh's `=(…)`) and P61 (two false refusals)
   stay known risks.

On 2026-12-29, after the final review of run `20261229T004621Z-f5dca2`, the
owner decided to fix SEC-0030-F1, F2, F8 and F9 before the merge (R1.13 to
R1.15, R4.6). F3 to F7 go to a new spec (design.md section 8).
