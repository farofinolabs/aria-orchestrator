# Design: a new spec goes in a new worktree

**Spec ID:** 0028
**Status:** Implemented (run 20261227T142346Z-9b025c, commits a4a349a, 9813822; release 0.2.23); every R#.# verified by npm test (1689/1689 after merging 0.2.22). Known issues (final security review, all Low): S1, an apostrophe in a comment hides `aria spec worktree` from the subagent rule, a flaw the older `ariaSubcommands` rules share; S2, `env bash -c 'aria spec worktree …'` passes for a subagent while no task runs; S3 to S5, reader limits listed in design.md section 7; S6, an interrupted `aria spec worktree` can leave its branch behind, so its number counts as used (not reproduced). Deviation: R4.3's rule is in `AGENTS.md`, which `CLAUDE.md` imports, because 0.2.22 moved the repository's rules there; T1 wrote it in `CLAUDE.md` and the merge moved it.

## 1. Overview

```text
tool guard (lead)     unfinished run here → no HEAD change, no other spec dir    R1
aria spec worktree    git worktree add --no-track ../<repo>-NNNN -b spec-NNNN-slug origin/main  R2
aria spec next        max(used in every worktree and spec-* branch) + 1          R3
skills, CLAUDE.md     the rule, before the guard has to apply it                 R4
```

Precedent: spec 0019 R2.5 decided what "an unfinished run" is and that an
unreadable manifest counts as one (`activeRuns`); spec 0017 decided the
case fold; spec 0018 made the approved plan the source of a task's
territory, which this spec leaves alone; the worktree lock of
`lib/run-controller.mjs` already keeps a second run out of a worktree. This
spec adds the missing piece: the Lead's own writes between tasks.

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `CLAUDE.md`, moved to `AGENTS.md` at close-out | lead | R4.3 |
| `test/spec-worktree-{guard,cli,docs}.test.mjs` | test | R1; R2, R3; R4 |
| `lib/spec-worktree.mjs` | engine | `usedSpecNumbers`, `nextSpecNumber`, `createSpecWorktree` |
| `lib/run-state.mjs` | engine | export `worktreeRoots`; `unfinishedRunsHere(root)` |
| `bin/aria.mjs` | engine | `spec next`, `spec worktree` in the command table |
| `hooks/tool-guard.mjs` | engine | R1 |
| `skills/spec/SKILL.md`, `skills/orchestrate/SKILL.md`, `README.md`, `CHANGELOG.md` | content | R4.1, R4.2, R4.4 |

## 3. Unfinished runs of this worktree

`unfinishedRunsHere(root)` reads only `runsDir(root)`, with the rules of
`activeRuns`: a manifest that is missing or does not parse gives
`{ run_id, spec: null, state: null }`; a state in `FINISHED_STATES` is
skipped; a manifest that parses but whose `spec` is not a string also gives
`spec: null`. `activeRuns` itself is not reused because it walks every
worktree, and R1.7 wants this one only.

## 4. The guard rule

In `hooks/tool-guard.mjs`, for the actor `lead` only, after the rules that
hold "always" and before the running-task territory:

```text
runs = unfinishedRunsHere(root); if none → continue as before (R1.5)
1. Bash, before the config is loaded (R1.10):
       git subcommand `switch` → deny
       `checkout` without at least one word after a `--` → deny      (R1.1)
       `git worktree add …` → no new decision                        (R1.4)
2. writes: targets p = the path of Write/Edit/MultiEdit; for Bash, only
   redirect targets and `mkdir` operands, outer quotes stripped
       no target → continue as before
       config missing or invalid → p is aria.config.json: as before;
                                   p outside the checkout: as before;
                                   any other p: deny                 (R1.10)
       p is under <specs.dir>/ (prefix compared with foldCase)       (R1.8)
       rel = the rest of p; dir = its first segment
       rel has one segment and p is not a `mkdir` operand → as before
       foldCase(dir) ∉ {foldCase(run.spec)} → deny                   (R1.2, R1.8)
       a run with spec null → every dir is foreign                   (R1.6)
reason: "run <id> (<spec>) is open in this worktree; write a new spec in a
        new worktree, from a session opened there: aria spec worktree
        <NNNN-slug>"
        spec null → also "repair or remove .aria/runs/<id> from a terminal
        outside the session"                                         (R1.6)
```

The rule never returns "allow": it denies or falls through to the existing
rules, so it cannot loosen one. That is also what keeps `git worktree add`
denied on an unreadable manifest (R1.4). It runs before the existing
"run state unreadable" denial, so that R1.6's reason is the one shown.

Git commands are read as `ariaSubcommands` reads `aria` ones:
`commandPieces(withoutHeredocBodies(command))`, then the same skipping of
assignments, `SHELL_LEAD_WORDS`, `WRAPPER_PROGRAMS` and `SHELLS -c`, and
`baseName(program) === "git"`. Unlike `aria`, a wrapper's argument is read
as the program only where a `git` word follows the wrapper. All `git` global
options are skipped, with the value of those that take one (`-C`, `-c`,
`--git-dir`, `--work-tree`, `--namespace`, `--exec-path`, `--config-env`,
`--super-prefix`, `--attr-source`). `bashWriteTargets` is not used as is: it
does not split on newlines, keeps quotes and adds `rm` and `mv`. Its own
results do not change, because the territory rules depend on them.

A `git -C <other worktree> switch` is still denied: the guard does not
resolve `-C`, and the owner can run it outside the session.

**Subagents (R1.9).** In `subagentRunStateProblem`, next to the `usage`
rule: `ariaSubcommands` words `spec worktree` → deny, whatever the actor
type, `controller` included.

The rule runs while a task is running too; then the running-task rules
still apply on top, so it only narrows what the Lead could do.

## 5. `aria spec worktree` and `aria spec next`

- `usedSpecNumbers(root, config)`: the union of `^\d{4}(?=-)` prefixes of the
  directory names under `<specs.dir>` of every `worktreeRoots(root)` entry,
  and of `git for-each-ref --format=%(refname:short) refs/heads/spec-*
  refs/remotes/*/spec-*` (the `NNNN` of `spec-NNNN-`). Each number keeps its
  sources, for R2.5's message. Git runs through `hardenedGit`.
- `nextSpecNumber` pads `max + 1` to four digits.
- `createSpecWorktree(root, name, { base })` validates the name (R2.4),
  checks R2.5 and R2.6, refuses a base that starts with `-`, resolves it
  with `git rev-parse --verify --quiet <base>^{commit}`, judged by its exit
  code (R2.2, R2.3), and passes the commit id, never the user's text, to git.
  The target directory comes from the first entry of `git worktree list
  --porcelain`, the main worktree (R2.1). It runs `git worktree add --no-track` through
  `hardenedGit` with argument arrays, never a shell string. `--no-track`
  keeps the shared `.git/config` unchanged (R2.9). It writes nothing else
  (R2.8).
- When `worktree add` fails, the branch is deleted with `git update-ref -d
  refs/heads/<branch> <commit>` (R2.10): it only removes a branch still at
  the base commit, and does not touch `.git/config`. The branch did not
  exist before the call; that is checked right before `worktree add`.
- `bin/aria.mjs` calls `requireOwnCheckout` for `spec worktree` (R2.11).
- `--json`'s `base` is the ref's name (`origin/main`, `main` or the
  `--base` value), not the commit id.
- No `git fetch`: the command uses what the remote-tracking refs hold. The
  skill tells the Lead to fetch first.

## 6. Migrations and rollout

No stored data changes. A session on an older plugin keeps working; it
just lacks the guard. Existing worktrees are untouched.

## 7. Risks and alternatives considered

- **Block `aria run create` instead.** Rejected: the damage happens before
  any run command, when the Lead writes or switches.
- **Deny every Lead write outside the run's spec while a run is open.**
  Rejected: the Lead edits files between tasks on purpose (governance
  commits before `run plan`, spec 0026 R2); only another spec's directory
  and a branch change break the open run.
- **Base on the current branch.** Rejected as default (see requirements
  §6); available with `--base`.
- **Let the new branch track `origin/main`** (git's default for a remote
  base). Rejected: it writes the shared `.git/config`, which makes the open
  run's accept refuse its task (issue #127).
- **Risk:** a run left unfinished by mistake blocks the branch switch
  forever. The denial names the run id; `aria run cancel` ends it. A run
  whose manifest is unreadable or invalid cannot be cancelled: the owner
  repairs or removes `.aria/runs/<id>` from a terminal outside the session.
- **Accepted limits.** Git aliases, `gh pr checkout`, `git bisect` and `git
  rebase` also move `HEAD` and are not covered by R1.1. `cd docs/specs &&
  mkdir 0002-y` passes, because a target resolves from the hook's `cwd`;
  `cd <other worktree> && git switch` is denied, like `-C`. `hardenedGit`
  ignores the global git config, so a filter configured only there (Git LFS)
  does not run in the new worktree. `tee`, `cp` and `mv` destinations, `git
  stash branch` and `git symbolic-ref HEAD` are not covered either. A
  command substitution in double quotes (`echo "$(git switch main)"`), a
  command after `$'…\'…'` and `mkdir docs/specs/{0002-y,0003-z}` pass; `git
  checkout main -- $(…)`, unquoted, is denied. `aria run accept` stays the
  real check.
