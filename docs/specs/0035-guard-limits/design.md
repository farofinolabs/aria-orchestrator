# Design: guard limits

**Spec ID:** 0035
**Status:** Draft

## 1. Approach

```text
hooks/tool-guard.mjs           ── R1 to R4  one check for `sort`, bounded work,
                                            more spellings of the same paths
lib/workflow-check.mjs         ── R5.1      the time limit of `meta`
lib/run-evidence.mjs           ── R5.2      the time limit of `git`
test/release-gate.test.mjs     ── R5.3      the two copies in `project()`
```

## 2. Read-only `sort` (R1)

`SORT_WRITES` moves from `onlyReads` into `auditorSegmentProblem`, and
`onlyReads` becomes that check alone. The words after `--` are operands, not
options, so `sort -- -o` reads a file named `-o`.

## 3. Bounded work (R2)

- `componentPattern` builds a regular expression with one `.*` per wildcard,
  which backtracks for ever on many `*`. `namesApprovalChannel` uses
  `globMatches` of spec 0030 instead, which keeps a set of positions and does
  not backtrack. Neighbouring `*` become one first.
- One counter for the whole call covers the words that braces expand to, the
  directories read and the paths resolved. Repeated words and directories are
  read once. Past the limit the guard denies the call (R2.2).
- The length is checked before anything else is read.

## 4. More spellings (R3, R4)

- **R3.1:** each component of an operand that holds a glob is held against
  `.git` with `globMatches`, only when it starts with a literal dot or a class
  that has one, as a shell does by default. No directory is read.
- **R3.2, R3.3:** `operandPaths` also returns the text after `=`. The shell
  reader of spec 0030 (R3) already hands over the string of `bash -c`;
  `gitDirProblem` reads those commands too.
- **R3.4:** literal assignments of the same call are kept in a map and put in
  place of the variable before the operand is resolved.
- **R4.1:** a group or a `^`/`~` operator makes the component unknown: it is
  compared with the channel names as `*` would be, without the exemption of a
  plain `*`.
- **R4.2, R4.3:** `env -C`, `CDPATH` and the start directories of `find` join
  the directories that `globNamesChannel` already receives.

## 5. Time limits (R5)

`hardenedGit` passes `timeout: 120_000` to `execFileSync`; its error is
rewritten to name the command. The two `git archive` calls of
`lib/run-evidence.mjs` do not go through `hardenedGit`, and get the same limit
and the same error. A caller of `hardenedGit` can ask for a shorter `timeout`:
the tool guard asks for 5 seconds, because its hook is stopped at 15, and a
failure there denies the call. T2 passes that value; T3 makes `hardenedGit`
honour it. The plain `git` calls of `lib/release.mjs`, `lib/push-gate.mjs` and
`bin/aria.mjs` take no part in the checks of `accept` and stay as they are.

A verification command has its own limit and does not go through it. The hang of R5.2 was not reproduced: the call is the
same as before spec 0030, and its cause is unknown. The limit turns a hang
into an error; it does not fix the cause.

## 6. Risks and alternatives considered

- **A longer time limit for the hook:** rejected. It moves the threshold and
  slows every honest call that meets it.
- **Refuse every glob of a subagent:** rejected. It would refuse ordinary
  work, such as `ls test/*.mjs`.
- **Known limits kept:** a program or a script that builds the path itself, a
  variable set outside the call, and a symbolic link to a channel file.
- **New false refusals:** `find hooks -name '*.mjs' -exec wc -l {} +` and an
  operand such as `.g*`.

## 7. Migrations and rollout

No stored data. Rollback: revert the commit.

## 8. Verification

The tests of T1 run the hook with crafted input. R2 measures the time of each
example and allows 2 seconds; R2.3 replays the denied commands of the existing
guard tests. R5.2 is proven with a stand-in `git` that never ends and a short
limit given by the test.
