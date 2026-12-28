# Design: run isolation and guards

**Spec ID:** 0030
**Status:** Draft

## 1. Overview

```text
lib/run-evidence.mjs    ── R1  what counts as a change of the shared git files
lib/run-controller.mjs  ── R1.7, R1.8, R2  accept and its last write
lib/push-gate.mjs       ── R3  a shell under an unknown launcher
hooks/tool-guard.mjs    ── R4  short globs, operands inside .git/
workflows/, skills/     ── R5  what the Lead reads after a stop
```

## 2. Shared git files (R1)

`sensitiveSnapshot` stores one digest per file, and `sensitiveChanges`
compares them for equality. Two entries change shape:

- **`config`:** read with `git config --file <path> --no-includes --list
  -z` through `hardenedGit`. The entry keeps the digest of every key and
  value, in order, without the ignorable ones of R1.1, and a separate list
  of the ignorable ones. Remotes are read from the same file at the start.
  A file git cannot parse keeps the digest of its bytes, so any change to it
  is reported (R1.3). `config.worktree`, `hooks` and `info` do not change.
- **Approval registry:** the entry keeps the length in bytes and the digest
  of the file at the start. At `accept`, the first bytes must have the same
  digest, and each line after them must be a complete event with a valid run
  id that is not this run's (R1.4, R1.5). The record of consumed approvals
  follows the same idea: the old entries are unchanged, and each new one
  belongs to an event of another run (R1.6).

`sensitiveChanges` keeps returning the labels it returns today, so the
category `sensitive_change` and the routing stay the same. An entry in the
old shape never equals one in the new shape, which refuses (section 5 of
requirements.md).

`worktreeState` calls the same function around each verification command.
It receives the run id, so both comparisons follow one rule (R1.7).

## 3. The last write of `accept` (R2)

`acceptCommand` reads the task state once, at the start, and can run
verifications for many minutes. Before `releaseTaskLocks` it reads the state
again and compares `state` and `attempt`. If they differ, it throws, and the
evidence files it wrote stay as they are, cited by no state. Between that
read and the write nothing waits for a process. The window left is a few
file operations; `run close` still checks the delta again.

The `status` check of R2.2 comes right after the handoff is read. It records
nothing, because the failure of an unfinished handoff is the Lead's to
record, with a reproduction.

## 4. Push gate (R3)

The branch for an unknown program in `lib/push-gate.mjs` looks for the first
argument whose base name is one of the six shells, and hands the words from
there to the reader that already handles `bash -c`. Nothing else about
unknown programs changes. The nesting limit is one counter passed down the
recursive reader; 8 levels is more than any command in the test files uses.

## 5. Tool guard (R4)

- **R4.1:** in `namesApprovalChannel`, a component with an expansion and
  fewer than three fixed characters is expanded with `readdirSync` on its
  literal directory prefix, relative to the call's directory. Only the names
  are read.
- **R4.2:** each operand of a subagent's Bash call is resolved with the
  function the write check already uses, and refused when the real path is
  inside a `.git/` directory or `<common-dir>/aria`.

## 6. Risks and alternatives considered

- **List the dangerous config keys, as #127 proposes:** rejected. A key that
  git adds later would be ignored by default. The draft lists the harmless
  keys instead.
- **Take a new snapshot at each retry:** rejected. A real change would be
  reported once and then become the new base.
- **Known risks kept:** SEC-0002-P57, P58, P60 and P61, and launchers that
  take a string of their own.

## 7. Migrations and rollout

No stored file is rewritten. Close or cancel open runs before the update, or
their running tasks are refused. Rollback: revert the commit.
