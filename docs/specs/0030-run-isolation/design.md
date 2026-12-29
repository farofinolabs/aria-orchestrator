# Design: run isolation and guards

**Spec ID:** 0030
**Status:** Implemented (run 20261229T140836Z-70d78b, which carried T4 and T5 from 20261229T004621Z-f5dca2, commits 80f3be3 and c47ae6e; release 0.2.27); every R#.# verified by npm test (2161/2161). Not verified yet: one push from a second worktree while a task runs in the first, by hand, after the release. Known issues (final security reviews, nothing Critical or High): SEC-0030-F3 and F4 (Medium, already on main), F5, F6, F7, F11 and F12 (Low), in design.md section 8; the first five go to a new spec

## 1. Overview

```text
lib/run-evidence.mjs    ── R1  what counts as a change of the shared git files
lib/run-controller.mjs  ── R1.7, R1.8, R2  accept and its last write
lib/push-gate.mjs       ── R3  a shell under an unknown launcher
hooks/tool-guard.mjs    ── R4  short globs, operands inside .git/
workflows/, skills/     ── R5  what the Lead reads after a stop
```

## 2. Shared git files (R1)

`sensitiveSnapshot` stores one string per file, and `sensitiveChanges`
compares with `!==`. Every entry stays a string, because the record of the
start is read back from JSON. No key value is stored, only digests: a
branch's remote can be a URL with a token.

- **`config`** (both labels, `git-dir/config` and `git-common-dir/config`;
  in the main checkout they are one file): `lstat` first. A missing file is
  `null`; one that is not a regular file is always reported. Otherwise it is
  read with `git config --file <path> --no-includes --list -z` through
  `hardenedGit`, and the entry is a prefixed digest of the own branches
  (R1.11) and of the ordered pairs without the ignorable ones. A pair is
  ignorable when it meets R1.1 and R1.2, with the remotes of the same file.
  Every `remote.*` key is in the digest, so a new remote is reported by
  itself. A file git cannot parse keeps the digest of its bytes.
  `config.worktree`, `hooks` and `info` do not change.
- **Approval registry:** the entry is a string with the length in bytes and
  the digest at the start. At `accept`, the first bytes must have the same
  digest, and each line after them must pass `isRejectionLine`, or
  `isApprovalLine` with a run id that has no directory in `.aria/runs/`.
- **Default branch:** found with `defaultBase` of `lib/push-gate.mjs`; `null`
  leaves the other two own branches.
- **Consumed approvals:** the entry is a string that lists each name with
  its digest. The old ones are unchanged, and each new one meets R1.6.

The registry and the consumed entries need more than equality, so
`sensitiveChanges` takes an optional third argument, the context (root, run
id and a collector for the ignored events). It still returns the plain array
of labels that `test/run-evidence.test.mjs` compares, and without a context
it ignores no registry change. `summaryCommand` lists `registry_ignored`. The
category `sensitive_change` and the routing stay the same. An entry in the
old shape never equals one in the new shape, which refuses (section 5 of
requirements.md).

`runVerification` has five callers. `verifyTask`, `redRuns`,
`differentialCheck` and `runCloseChecks` pass their run id to
`worktreeState`; `carriedTasks` has none and stays strict (R1.7).

`startCommand` refuses a `running` task before it takes a lock (R1.9).

## 3. The last write of `accept` (R2)

`acceptCommand` reads the task state once, at the start, and can run
verifications for many minutes. Before each evidence write and before
`releaseTaskLocks` it reads the state again and compares `state` and
`attempt`. If they differ, it throws. Evidence ids hold only the attempt
number, so without the check before each write a slower `accept` of the same
attempt would overwrite evidence that a completed state cites
(SEC-0030-P12). Between the last read and the write nothing waits for a
process. The window left is a few file operations; `run close` still checks
the delta again.

The `status` check of R2.2 comes right after the handoff is read. It records
nothing, because the failure of an unfinished handoff is the Lead's to
record, with a reproduction. `aria-execute` recognises R2.1 by the fixed
start of the error (R2.3).

## 4. Push gate (R3)

The branch for an unknown program in `lib/push-gate.mjs` looks for the first
argument whose base name is one of the six shells, before it looks for `git`
or `gh`, and hands the words from there, with the redirections, to the
reader that already handles `bash -c`. What it does today for a `git` or
`gh` word still runs.

Today `code()` stops at 4 levels and only marks the text as unparsed;
`visit()`, `appendedRuns()` and `gitRuns()` count nothing, so nested
`find -exec` costs about four times more for every two levels. One counter
covers all four, with a limit of 8, and a second one stops at 10,000
commands read, because width costs quadratic time (SEC-0030-P26). The first
overflow of either ends the whole reading with a `too deep` result of its
own. `readClosedList` and
`subagentReleaseProblem` refuse it without looking for `git` or `gh` in the
text. Levels 5 to 8 of a shell string are now read instead of refused.

## 5. Tool guard (R4)

- **R4.1, R4.3:** in `namesApprovalChannel`, a component with a shell glob
  that is not `*` with an optional extension is expanded with `readdirSync`
  on its literal directory prefix, relative to the call's directory. The
  directory keeps its original case; only the names are folded. Only names
  are read. `ENOENT` and `ENOTDIR` are not a refusal; any other error is.
- **R4.5:** literal `cd` and `pushd` targets are resolved in order. With an
  expansion in a target or in the glob's directory, the glob is compared
  with the channel names and nothing is read.
- **R4.2:** each operand and attached option value of a subagent's Bash call
  is resolved with the function the write check already uses, and refused
  when the real path is a `.git` directory, inside one, or inside the
  repository's git dir or common dir (which may have no `.git` component).
  A command is exempt when `auditorSegmentProblem` finds no problem in it:
  that check reads the flags that make `uniq` and `git diff` write, and
  `onlyReads` adds the `sort` flags it misses (F3, section 8).

## 6. Risks and alternatives considered

- **List the dangerous config keys, as #127 proposes:** rejected. A key that
  git adds later would be ignored by default. The draft lists the harmless
  keys instead.
- **Take a new snapshot at each retry:** rejected. A real change would be
  reported once and then become the new base.
- **Known risks kept:** SEC-0002-P57, P58, P60 and P61, and launchers that
  take a string of their own.
- **Accepted by the owner (SEC-0030-P1):** the registry lines carry no
  authentication. Code that a worker runs can append an approval for a run
  of a sibling worktree; `accept` used to refuse that and now discloses it
  (R1.10). For a run of this worktree it still refuses.
- **Known false refusal:** `grep -rn bash 'git push' docs` (R3.1, like
  P61).
- **Known gap:** `node hooks/*.mjs` stays allowed (R4.1), as in spec 0009.

## 7. Migrations and rollout

No stored file is rewritten. Close or cancel open runs before the update, or
their running tasks are refused. Rollback: revert the commit.

## 8. Fixes after the final review

- **F1 (R1.13):** `sensitiveSnapshot` gets one more string entry,
  `.aria/runs`, with the sorted run ids in that directory. Recording the names
  alone is not enough: code run in one task could move a run's directory away
  and code run in the next could append the approval. So
  `sensitiveChanges`, when it has a context, reports the entry when a name of
  the start is missing now, and ignores new names. Without a context it
  compares for equality. `isSiblingRun` refuses a run id that is
  present now or in the `.aria/runs` entry of `sensitive_before` in any task
  state of this run (P28). A record with no such entry is a change, like any
  old shape (section 2). Putting the directory back clears the finding on the
  next attempt; otherwise cancel the run and create another with `--carry`
  (P29). Known limit: a directory moved by a background process between two
  tasks, or before the first start of the run, is not seen. A line appended
  between two tasks was not seen before this spec either. Known limit (F11,
  Low): the record lives in the task states of the run, and only the states
  of a task's dependencies are in its sensitive set. Code that edits, deletes
  or corrupts a task state can remove a run from the record, or make the next
  start take a new one. A line it then appends for that run is ignored and
  listed. Before this spec the same edit, made to the running task's own
  record, already hid such a line without listing it.
- **F8 (R1.14):** `createCommand` copies into the new task state, and never
  into the `carried` entries of the contract, the items of the source
  state's `registry_ignored` that have exactly `event_id` and `run_id`, each
  in its valid form (P32). Known limit: the list of a source task that is not
  carried stays only in the source run, and the Lead reads it there before
  cancelling. The same holds for a carried task that has to run again because
  its files changed: its new state starts with no list (F12, Low).
- **F9 (R1.15):** the collector compares the event id and the run id.
- **F2 (R4.6):** the `uniq` check of `auditorSegmentProblem` counts operands
  as R4.6 says; it may count too many, never too few.
- **Tests added for behaviour the review found untested:** the second
  comparison of R1.10, R1.16, and R2.1 during a differential check.

Left for a new spec, none of them weaker than before this spec, except F5:

- **F3 (Medium):** `auditorSegmentProblem` allows `sort -ro x`,
  `sort --out=x` and `sort --compress-program` to read-only agents.
- **F4 (Medium):** a word with many `*` makes the tool guard outlast its
  time limit. That a call proceeds when a hook times out was not verified.
- **F5 (Low):** the new glob and operand checks have slow inputs of the same
  class as F4.
- **F6 (Low):** a glob (`.gi?/x`), a `key=value` operand (`make OUT=.git/x`),
  `bash -lc`, a variable or a substitution reaches `.git` past R4.2.
- **F7 (Low):** zsh glob groups, `env -C`, `CDPATH` and `find -exec` reach a
  channel file past R4.1.
