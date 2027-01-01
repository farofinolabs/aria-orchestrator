# Requirements: the trace of a run

**Spec ID:** 0037
**Status:** Draft

## 1. Summary

A run records which task was accepted, refused or retried, and nothing about
how the agent got there. The `retro` skill says so itself: a tool guard that
refuses a harmless command never becomes a defect, and has to be searched for
by hand in the session log. On 2026-12-31 the 25 agent logs kept for this
repository held 98 refusals by ARIA's own guards that no run record mentions.
This spec adds `aria trace <run-id>`, which reads those logs for the run's
branch, assigns each tool call to its task and attempt, and keeps the counts
and the unusual moments with the run.

## 2. Goals

- After a run, one command says, for each task attempt, how many calls of each
  tool the agent made, how many failed and how many each guard refused.
- Every unusual moment is a pointer to a log file and line, so the retro can
  cite it without anyone searching the log.
- The counts stay with the run after Claude Code deletes the logs.
- No text of a conversation, a command or a file leaves the logs.

## 3. Non-goals

- Refusing or accepting a task because of its trace. Acceptance stays on the
  observed change and the checks; a signal is a reason to look, not a verdict.
- Recording calls as they happen, with a new hook. The logs already hold them
  (design.md, section 4).
- A viewer, a chart or an export to an observability product.
- The model's reasoning, or why the agent chose a tool.
- Numbers over several runs: spec 0038.
- Sessions started in another directory, as in spec 0013. `--sessions-dir`
  points at one.

## 4. User stories and acceptance criteria

"The sessions directory", "a main-session file" and "a subagent file" are
those of spec 0013 (R1.1 and its preamble). "A call" is a `tool_use` item of an
assistant line whose `gitBranch` is the run's branch; its result is the
`tool_result` item with the same id in the same file.

### R1. As the Lead, I want each tool call counted under the task that made it, so that I can see how an attempt went

- **R1.1** WHEN `aria trace <run-id>` runs, it SHALL read the main-session and
  subagent files of the sessions directory and count each call id once across
  all files.
- **R1.2** The command SHALL assign a call to a task attempt when the call's
  time is at or after that attempt's `task_started`, before the attempt's end,
  and the caller is the task's owner in the approved plan: the subagent type
  `<owner>` or `aria-orchestrator:<owner>`, or the main session for `lead`.
- **R1.3** An attempt's end SHALL be the first `task_completed` or
  `task_failed` of that task and attempt; without one, the next `task_started`
  of the same task; without that, the run's last event.
- **R1.4** WHEN a call falls in no attempt, the command SHALL count it under
  the caller's name with no task, so a reviewer's calls and the Lead's own are
  in the totals.
- **R1.5** For each attempt and each caller with no task, the command SHALL
  give the number of calls per tool, the calls whose result is an error, and
  the calls refused by each guard.
- **R1.6** A call SHALL count as refused by a guard, and not as failed, when
  its result is an error, the log marks it as denied by a permission rule or
  its text starts with `PreToolUse:`, and the text names `[aria tool-guard]` or
  `[aria push-gate]`. A test that fails and prints that name is a failure.
- **R1.7** IF a call has no result, THEN the command SHALL count it as
  `unanswered`.

### R2. As the owner, I want the unusual moments pointed out, so that I look at three lines and not at a whole log

- **R2.1** The command SHALL list a `loop` signal WHEN one caller makes the
  same call (same tool, same input) at least 4 times with no other call
  between them. 3 in a row give no signal, 4 give one, 9 give one.
- **R2.2** The command SHALL list a `repeated_refusal` signal WHEN one guard
  refuses the same caller at least 3 times inside one attempt. 2 give no
  signal, 3 give one.
- **R2.3** The command SHALL list a `wrote_before_reading` signal WHEN the first
  `Write`, `Edit`, `MultiEdit` or `NotebookEdit` of an attempt comes before
  any call whose input names the spec's directory.
- **R2.4** Each signal SHALL carry its kind, the task and attempt or the
  caller, the number of calls, the log file's name and the line of the first
  call.
- **R2.5** A signal SHALL NOT change the exit code of `aria trace`, the state
  of a task or the answer of any other command.

### R3. As the owner, I want nothing of the conversation to leave the logs, so that a trace can be kept and shown

- **R3.1** Nothing the command prints or writes SHALL contain text taken from
  a log other than tool names, caller names, session ids, file names, line
  numbers and times.
- **R3.2** IF a line is not valid JSON, THEN the command SHALL skip it and
  report how many lines it skipped per file.
- **R3.3** IF a counted line has a call with no id, no name or no valid time,
  THEN the command SHALL exit 1, name the file and line, and write nothing.
- **R3.4** The command SHALL NOT follow a symbolic link while it lists or
  reads the logs.
- **R3.5** Before a name is printed, its control characters SHALL be escaped.
- **R3.6** A tool name longer than 100 characters, or with a character other
  than letters, digits, `_`, `-`, `.` and `:`, SHALL be counted as `other`.

### R4. As the owner, I want the trace kept with the run, so that it outlives the logs

- **R4.1** WHEN the command succeeds, it SHALL write the result to
  `.aria/runs/<run-id>/trace.json`, replacing an earlier one.
- **R4.2** IF the logs hold no call of the run's branch, THEN the command SHALL
  exit 1, name the directory and the branch, and leave an earlier `trace.json`
  as it is.
- **R4.3** IF the logs give fewer calls than the earlier `trace.json` of the
  run, THEN the command SHALL exit 1 and keep the earlier file, because the
  logs were deleted in between; `--replace` writes anyway.
- **R4.4** WHERE `--json` is given, the command SHALL print what it writes, as
  JSON; otherwise a readable report with the signals first.
- **R4.5** IF `<run-id>` names no run, or the run has no approved plan, THEN
  the command SHALL exit 1 and write nothing.
- **R4.6** The tool guard SHALL refuse `aria trace` to every subagent, as it
  refuses `aria usage`.

### R5. As the Lead, I want the trace in the close-out and in the retro, so that somebody reads it

- **R5.1** The `orchestrate` skill's close-out SHALL tell the Lead to run
  `aria trace <run-id>` after `aria usage`, and to show the owner the signals.
- **R5.2** The skill SHALL say that a failure of `aria trace` is reported and
  does not stop the close-out.
- **R5.3** The `retro` skill SHALL read `trace.json` when it exists, and cite a
  signal by its file and line, before it searches the session log.
- **R5.4** `aria --help` and the README SHALL list the command and its options.

## 5. Constraints and assumptions

- The session log is not a documented API. What this spec relies on
  (`tool_use`, `tool_result`, `is_error`, `toolDenialKind`, `timestamp`,
  `gitBranch`, the `.meta.json` with `agentType`) was read from this
  repository's logs on 2026-12-31, written by Claude Code 2.1.358. R3.3 makes a
  change visible.
- One owner has at most one running task in a run (spec 0006), so owner and
  time identify the attempt.
- Two sessions on the same branch at the same time are counted together.
- `lib/**`, `bin/**`, `hooks/**` and `skills/**` match `plugin-guard-code`, so
  `security` reviews before dispatch and before done.

## 6. Open questions

For the owner, before the plan:

1. The limits of R2.1 (4) and R2.2 (3) are a first guess. Proposed: keep them
   fixed in code, and look at them again after ten runs.
2. Should the signals also go in the pull request description, next to the
   token table? Proposed: no, only to the owner in the conversation.
