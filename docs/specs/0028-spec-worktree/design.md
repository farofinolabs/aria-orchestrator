# Design: a new spec goes in a new worktree

**Spec ID:** 0028
**Status:** Draft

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
| `CLAUDE.md` | lead | R4.3 |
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
skipped. `activeRuns` itself is not reused because it walks every
worktree, and R1.7 wants this one only.

## 4. The guard rule

In `hooks/tool-guard.mjs`, for the actor `lead` only, after the rules that
hold "always" and before the running-task territory:

```text
runs = unfinishedRunsHere(root); if none → continue as before (R1.5)
Bash:  segment head `git` with subcommand `switch` → deny
       subcommand `checkout` without a `--` token → deny            (R1.1)
       `git worktree add …` → no new decision (R1.4)
writes: target path p (Write/Edit/MultiEdit, bashWriteTargets, mkdirTargets)
       rel = p relative to <specs.dir>/; dir = first segment of rel
       dir exists and foldCase(dir) ∉ {foldCase(run.spec)} → deny    (R1.2, R1.8)
       a run with spec null → every dir is foreign                   (R1.6)
reason: "run <id> (<spec>) is open in this worktree; write a new spec in a
        new worktree: aria spec worktree <NNNN-slug>"
```

The git segments are read with `shellTokens`, as the existing git rule
does, after skipping `git` global options (`-C <dir>`, `-c <k=v>`). A
`git -C <other worktree> switch` is still denied: the guard does not
resolve `-C`, and the owner can run it outside the session.

The rule runs while a task is running too; then the running-task rules
still apply on top, so it only narrows what the Lead could do.

## 5. `aria spec worktree` and `aria spec next`

- `usedSpecNumbers(root, config)`: the union of `^\d{4}` prefixes of the
  directory names under `<specs.dir>` of every `worktreeRoots(root)` entry,
  and of `git for-each-ref --format=%(refname:short) refs/heads/spec-*
  refs/remotes/*/spec-*` (the `NNNN` after `spec-`). Each number keeps its
  sources, for R2.5's message. Git runs through `hardenedGit`.
- `nextSpecNumber` pads `max + 1` to four digits.
- `createSpecWorktree(root, name, { base })` validates the name (R2.4),
  checks R2.5 and R2.6, resolves the base with `git rev-parse --verify
  --quiet` (R2.3), and runs `git worktree add --no-track` through
  `hardenedGit` with argument arrays, never a shell string. `--no-track`
  keeps the shared `.git/config` unchanged (R2.9). It writes nothing else
  (R2.8).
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
  forever. The denial names the run id; `aria run cancel` ends it.
