# Design: guard limits

**Spec ID:** 0035
**Status:** Draft

## 1. Approach

```text
hooks/tool-guard.mjs           ── R1 to R4    one check for `sort`, bounded
                                              work, more spellings of the same
                                              paths
lib/shell-tokens.mjs           ── R2.1        the heredoc reader in linear time
lib/push-gate.mjs              ── R2.1, R5.2  the brace test in linear time;
                                              the limit in `defaultBase`
lib/run-controller.mjs         ── R5.2        a timeout is not an answer
lib/git-time.mjs (new)         ── R2.4, R5.2  the time limit of `git`
lib/run-evidence.mjs           ── R5.2        uses it
lib/approval-registry.mjs      ── R2.4, R5.2  uses it
lib/run-state.mjs              ── R5.4        a timeout is not "no worktree"
lib/spec-worktree.mjs          ── R5.2        `worktree add` has no limit
lib/workflow-check.mjs         ── R5.1        both time limits of `meta`
test/release-gate.test.mjs     ── R5.3        the two copies in `project()`
```

T3 (the time limits) comes before T2 (the guard), because the guard uses
`lib/git-time.mjs`.

## 2. Read-only `sort` (R1)

One check replaces `SORT_WRITES` in `onlyReads` and the `-o` test of
`PLAIN_READ` for `sort`. `auditorSegmentProblem` calls it, and `onlyReads`
becomes `auditorSegmentProblem` alone.

It is an allow list, so an option it does not know is denied:

- flags without a value, alone or in a cluster: `b d f g h i M n R r s u V c C
  m z`, and their full long names;
- `-k`, `-t` and `-S`, with the value attached or in the next word, and
  `--key=`, `--field-separator=` and `--buffer-size=` with the value attached.
  A separate value that starts with `-` is denied, so a `--` is never taken as
  a value and as the end of the options at once (R1.4);
- after a `--` that is not a value, every word is an operand, so `sort -- -o`
  reads a file named `-o`. Before it, an option after an operand still counts.

`shellTokens` drops the outer quotes and splits `"-"o` in two, so the text of
the segment is checked as well: a brace expansion, a `$`, a backslash or a
quote inside a word is denied (R1.5).

## 3. Bounded work (R2)

- `componentPattern` builds a regular expression with one `.*` per wildcard,
  which backtracks for ever on many `*`. `namesApprovalChannel` uses
  `globMatches` of spec 0030 instead, which keeps a set of positions and does
  not backtrack. Neighbouring `*` become one first.
- `globMatches` reads a bracket class literally, and `componentPattern` did
  not. To deny what is denied today (R2.3), every expansion is normalised
  before the match: a variable, a brace or a `*` becomes `*`, and a `?` or any
  bracket class becomes `?`.
- Two regular expressions outside the hook take quadratic time: `INTERPRETER`
  in `lib/shell-tokens.mjs` and the brace test of `lexShell` in
  `lib/push-gate.mjs`. T2 makes both linear with the same answers.
- Inside the hook, `EXPANSION`, the brace and `${...}` expressions and
  `LEAD_ONLY_RUN` rescan the rest of the text for each opening that is never
  closed, or for each `aria`. T2 goes through every regular expression that the
  guard runs on the whole command or on a word of any length, in the same three
  files, and makes each one linear or bounds its input (SEC-0035-D1).
- One counter for the whole call covers the words that braces expand to, the
  directories read and the paths resolved. Repeated words and directories are
  read once, and the git common dir is asked for once per root.
- Loops count as well as expressions (SEC-0035-E1). `lexShell` reads the whole
  line again for each heredoc on it, and its `bodies` reads the rest of the
  text again for each heredoc with no end. T2 reads a line once and counts this
  work in the counter above. The redirection expression with `\d*` in the hook
  is quadratic on digits.
- The length, 16 KB, is checked before anything else is read. It is the main
  defence: at that length the slowest input measured, 39.8 seconds at 100 KB,
  would take about 1 second by the square of the length, with no code fixed.
  The fixes above give the margin.
- Past the limit `decide` **returns** a denial (R2.2). It does not throw: the
  `catch` of `runHook` lets some calls through while no task runs.
- The hook sets the limit of `lib/git-time.mjs` to 5 seconds for all its `git`
  commands together, because Claude Code stops it at 15. A timeout always
  denies, also in the `catch` of `runHook`, which then asks `git` nothing more
  (R2.4).

## 4. More spellings (R3, R4)

- **R3.1:** each component of an operand that holds a glob is held against
  `.git` with `globMatches`, only when it starts with a literal dot or a class
  that has one, as a shell does by default. No directory is read.
- **R3.2:** `operandPaths` also returns the text after `=`.
- **R3.3:** new work. `simpleCommands`, which `gitDirProblem` reads, does not
  open the string of `bash -c`; only `invocationsOf` of `lib/push-gate.mjs`
  does, for `git` and `gh` calls. The hook opens the string itself, as
  `ariaSubcommands` does, past the wrappers it already knows and with a fixed
  depth. Deeper than that is denied.
- **R3.4:** literal assignments of the same call are kept in a map and put in
  place of the variable before the operand is resolved.
- **R4.1:** a group or a `^`/`~` operator makes the component unknown: it is
  compared with the channel names as `*` would be, without the exemption of a
  plain `*`.
- **R4.2, R4.3:** `env -C`, `CDPATH` and the start directories of `find` join
  the directories that `globNamesChannel` already receives.

## 5. Time limits (R5)

`lib/git-time.mjs` holds the limit of the process, 120 seconds for each `git`
command by default. It has no dependency on another module of `lib/`, and
exports:

- `setGitTimeLimit({ perCommand, total })`, in milliseconds. `total` is one
  limit for all the commands from that call on. This function is the only way
  to change the limit: never the environment, a config file or the input of a
  hook (SEC-0035-D4). The tool guard and the tests call it. R2.4 is tested
  through the hook with its real 5 seconds;
- `execGit(args, options)`, which runs `git` under the limit.
  `options.timeout: null` runs that command without one;
- `isGitTimeout(error)`.

These callers use it:

- `hardenedGit` in `lib/run-evidence.mjs`;
- the two `git archive` calls of the same file, which do not go through
  `hardenedGit`;
- `resolveCommonDir` in `lib/approval-registry.mjs`. It returns `null` on a
  failure, and the guard skips its registry check on `null`, so a timeout
  throws instead. Every other failure still returns `null`;
- `defaultBase` in `lib/push-gate.mjs`, which `accept` calls to name its own
  branches.

A command past its limit is stopped with `SIGKILL`, since a `git` that hangs
may ignore `SIGTERM`. Only that error is rewritten to name the command, and it
keeps `code`, `status` and `stderr`: `lib/release.mjs`, `lib/cleanup.mjs`,
`lib/spec-worktree.mjs` and `lib/impact.mjs` read them on other failures.

`worktreeRoots` in `lib/run-state.mjs` answers a failure with the current
worktree only. It throws a timeout on, so that a cleanup does not miss a run of
another worktree (R5.4). `ownBranches`, `configDigest` and `defaultBase` read a
failure of `git` as an answer too (a detached HEAD, a config that does not
parse, no such branch), and throw a timeout on in the same way (SEC-0035-D2).
So do:

- `runVerification` in `lib/run-evidence.mjs`, which records any failure to
  make the snapshot as `snapshot_unavailable`. On a timeout it throws, so that
  no evidence is written (SEC-0035-E2);
- `differentialCheck`, `isTreeId` and `deltaHolds` in `lib/run-controller.mjs`
  (SEC-0035-E2);
- `pushConfigProblem` in `lib/push-gate.mjs`, which would take a timeout for a
  detached HEAD and skip the check of `branch.<name>.merge` (SEC-0035-E3).

`treeEntryAt` in `lib/validate.mjs` stays as it is: a timeout there ends in a
refusal, with a less exact reason.

`git worktree add` in `lib/spec-worktree.mjs` writes a whole checkout, and
stopping it would leave half of one. It runs without a limit (SEC-0035-D3).

The other plain `git` calls of `lib/release.mjs`, `lib/push-gate.mjs` and
`bin/aria.mjs` take no part in the checks of `accept` and stay as they are. A
verification command has its own limit.

The hang of R5.2 was not reproduced: the call is the same as before spec 0030,
and its cause is unknown. The limit turns a hang into an error; it does not fix
the cause.

## 6. Risks and alternatives considered

- **A longer time limit for the hook:** rejected. It moves the threshold and
  slows every honest call that meets it.
- **Refuse every glob of a subagent:** rejected. It would refuse ordinary
  work, such as `ls test/*.mjs`.
- **A fixed 5 seconds for `resolveCommonDir` everywhere:** rejected. A busy
  machine would refuse a correct task, against R5.1.
- **T1 edits a test that verifies it** (SEC-0035-P9): accepted. The final
  `security` review reads the change to `test/release-gate.test.mjs` and
  confirms that only the two copies of `project()` and their helper changed,
  with the same number of tests.
- **A limit of 100 KB:** rejected by the owner. It depends on finding every
  slow loop and expression.
- **Known limits kept:** a program or a script that builds the path itself, a
  variable set outside the call, and a symbolic link to a channel file.
- **New false refusals:** any Bash command over 16 KB, such as a large file
  written with a heredoc (use the Write tool), `find hooks -name '*.mjs' -exec wc -l {} +`, an
  operand such as `.g*`, and for a read-only agent a `sort` with a less common
  option (`--parallel=4`) or a `$` (`sort -t $'\t' a`).

## 7. Migrations and rollout

No stored data. Rollback: revert the commit.

## 8. Verification

The tests of T1 run the hook with crafted input. R2 measures the time of each
example and allows 2 seconds; R2.3 replays the denied commands of the existing
guard tests, with the bracket forms added. R2.4, R5.2 and R5.4 are proven with
a stand-in `git` that never ends and ignores `SIGTERM`, and a short limit given
by the test.
