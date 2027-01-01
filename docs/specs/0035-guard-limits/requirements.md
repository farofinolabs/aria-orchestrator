# Requirements: guard limits

**Spec ID:** 0035
**Status:** Draft

## 1. Summary

The final reviews of spec 0030 left findings open (SEC-0030-F3 to F7, design.md
section 8 of that spec): read-only agents can write a file with `sort`, some
inputs make the tool guard outlast its own time limit, and a few operands
reach `.git` or the approval channel unseen. Closing spec 0030 also met checks
that fail or hang for reasons unrelated to the change under test. This spec
closes both groups.

## 2. Goals

- A read-only agent cannot write a file or start a program with `sort` (R1).
- The tool guard always decides before its time limit (R2).
- The usual spellings of a path into `.git` or the approval channel are seen
  (R3, R4).
- A busy machine does not refuse a correct task, and a stuck `git` ends with
  an error (R5).

## 3. Non-goals

- Reading what a script or a program does by itself. The guard reads the
  command line; `accept` still compares the tree and the sensitive set.
- SEC-0002-P57, P58, P60 and P61, which stay known risks.
- SEC-0030-F11 and F12, documented limits of spec 0030.
- #107 (Windows path aliases).

## 4. User stories and acceptance criteria

### R1. As the owner, I want read-only agents to stay read-only, so that an audit changes nothing

- **R1.1** WHILE a task runs, IF a read-only agent runs `sort` with an option
  that writes a file, sets the temporary directory or names a program, in any
  spelling (`-o x`, `-ox`, `-ro x`, `--output=x`, `--out=x`, `-T d`,
  `--temporary-directory=d`, `--compress-program=p`, `--co=p`), THEN the tool
  guard SHALL deny the call (SEC-0030-F3).
- **R1.2** `sort`, `sort -rn a`, `sort -k2,2 a`, `sort -t : a` and
  `sort -- -o` SHALL stay allowed to a read-only agent.
- **R1.3** The exemption of spec 0030 R4.2 for commands that only read SHALL
  use the same check, so that the two never differ.

### R2. As the owner, I want the guard to answer in time, so that no input makes it give no decision

- **R2.1** The tool guard SHALL decide in under 2 seconds on any Bash command
  of up to 100 KB, on a machine that is not overloaded. Examples: `ls` with a
  word of 24 `*`, 150 words `/usr/bin/q*{,,,}`, 200 option clusters with
  braces and 5,000 plain operands (SEC-0030-F4, F5).
- **R2.2** IF a command needs more work than a fixed limit, or is longer than
  100 KB, THEN the guard SHALL deny it and say that it is too long or too
  complex to check.
- **R2.3** For every command within the limit, the guard SHALL deny what it
  denies today.

### R3. As the owner, I want a path into `.git` seen however it is written, so that a task does not change the repository's own files

- **R3.1** WHILE a task runs, IF an operand of a subagent's Bash call that is
  not exempt holds a shell glob that can match `.git` or a path in it
  (`.gi?/x`, `.g*/hooks/`, `.gi[t]/x`), THEN the tool guard SHALL deny the
  call. A glob that matches no name starting with a dot, such as `*` or
  `src/*`, is not a reason to deny it.
- **R3.2** The value of a `key=value` operand SHALL be judged as an operand:
  `make OUT=.git/x`, `/bin/dd of=.git/x` and `command dd of=.git/x` are denied.
- **R3.3** The command string of a shell called with `-c` in any cluster of
  options (`bash -lc 'cp a .git/x'`) SHALL be judged as a command.
- **R3.4** IF such an operand holds a variable assigned a literal value in the
  same call (`F=.git/x; tool $F`), or a substitution whose text names `.git`,
  THEN the guard SHALL deny the call.

### R4. As the owner, I want the approval channel out of reach under any directory, so that only the hook records an approval

- **R4.1** IF a word holds a zsh glob operator (a group `(q)*`, or `^` or `~`
  as a pattern) that can match a file of the approval channel in its
  directory, THEN the tool guard SHALL deny the call: `node hooks/(q)*` and
  `node hooks/^t*`.
- **R4.2** Spec 0030 R4.1 SHALL also use the directory set by `env -C <dir>`,
  `env --chdir=<dir>` and by a `cd` found through `CDPATH`.
- **R4.3** IF `find` runs a program (`-exec`, `-execdir`, `-ok`, `-okdir`) on
  names that can match a file of the approval channel under its start
  directories, THEN the guard SHALL deny the call. `find test -name '*.mjs'`
  with no program stays allowed.

### R5. As the Lead, I want a check to fail only because of the change, so that I do not repeat a run of many minutes

- **R5.1** Reading the `meta` of a workflow SHALL NOT fail because the machine
  is slow: the limit of 50 ms in `lib/workflow-check.mjs` becomes 5 seconds. A
  `meta` that never ends SHALL still be refused.
- **R5.2** IF a `git` command run by the controller does not end within 2
  minutes, THEN the controller SHALL stop it and fail with an error that names
  the command. `aria run accept` then accepts nothing and writes no evidence
  for that check. (Seen once: `git add --pathspec-from-file=-` waited on its
  input for 80 minutes.)
- **R5.3** The two fixture copies in `project()` of
  `test/release-gate.test.mjs` SHALL NOT fail when git removes a file of
  `.git/objects` while it is copied. (The copy that failed in #143, in
  `buildTemplate`, was removed by commit db233f9 in 3.0.0.)

## 5. Constraints and assumptions

- When a `PreToolUse` hook outlasts its time limit, Claude Code is assumed to
  let the call proceed. This was not verified; R2 is worth doing either way.
- The spec changes guard and controller code, so it needs a `security`
  pre-review and a final review.
- The guard fails closed: a new false refusal with an easy way around is
  accepted, and the CHANGELOG lists it.

## 6. Decisions

Taken by the owner on 2027-01-01, after the reality check against 3.0.0:

1. R3.4 stays, for `.git` only, although it also refuses some honest commands
   that use a variable.
2. The limit of R5.2 is 2 minutes.
3. R5.3 covers only the two copies left in `project()`.
