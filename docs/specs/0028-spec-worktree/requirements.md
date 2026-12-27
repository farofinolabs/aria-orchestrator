# Requirements: a new spec goes in a new worktree

**Spec ID:** 0028
**Status:** Implemented (run 20261227T142346Z-9b025c, commits a4a349a, 9813822; release 0.2.23); every R#.# verified by npm test (1689/1689 after merging 0.2.22). Known issues (final security review, all Low): S1, an apostrophe in a comment hides `aria spec worktree` from the subagent rule, a flaw the older `ariaSubcommands` rules share; S2, `env bash -c 'aria spec worktree …'` passes for a subagent while no task runs; S3 to S5, reader limits listed in design.md section 7; S6, an interrupted `aria spec worktree` can leave its branch behind, so its number counts as used (not reproduced). Deviation: R4.3's rule is in `AGENTS.md`, which `CLAUDE.md` imports, because 0.2.22 moved the repository's rules there; T1 wrote it in `CLAUDE.md` and the merge moved it.

## 1. Summary

On 2026-12-25 the Lead was asked to write spec 0027 while another session
was orchestrating spec 0001 in the same checkout. It switched that checkout
to a new branch and left an untracked spec directory there, and the 0001
run's `T1` accept was about to be refused because of it. The rule "a new
spec while a run is open goes in a new git worktree" lived only in one
session's memory. This spec makes it part of ARIA: written in the skills
and `CLAUDE.md`, given a command that creates the worktree, and enforced by
the tool guard.

## 2. Goals

- While a run is unfinished in a worktree, the main session cannot switch
  that worktree's branch nor write another spec's directory there; the
  denial names the command that creates a worktree instead.
- One command, `aria spec worktree <NNNN-slug>`, creates a worktree and a
  branch for a new spec from the remote main.
- `aria spec next` gives a spec number that no worktree and no branch,
  local or remote, already uses.

## 3. Non-goals

- Running two runs in one worktree. The worktree lock of
  `lib/run-controller.mjs` already refuses it and stays as it is.
- Moving, cleaning or removing worktrees (`git worktree remove`, `prune`).
  The owner does it.
- Installing dependencies in the new worktree or copying untracked files
  (`.env`, `node_modules`) into it.
- Guarding a subagent's git: during a task, `OPAQUE_OR_GIT_WRITE` already
  denies it every branch change. The new command would be a way around
  that, so R1.9 closes it.
- Changing what `aria run close`, `cancel` or the finished states mean
  (`FINISHED_STATES` of `lib/run-state.mjs`).

## 4. User stories and acceptance criteria

"An unfinished run of this worktree" means a directory under this
worktree's `.aria/runs/` whose `manifest.json` is missing, does not parse,
or holds a state outside `FINISHED_STATES` (the same reading as
`activeRuns`, spec 0019 R2.5), counting only runs whose worktree is the one
the hook runs in. "The run's spec" is the manifest's `spec`.

### R1. As the owner, I want the guard to keep a second spec out of a worktree in use, so that the open run's accept is never refused by files it did not write

- **R1.1** WHILE this worktree has an unfinished run, IF the main session
  runs `git switch` or `git checkout` in any form that changes `HEAD`
  (every form but `git checkout [<tree-ish>] -- <path>…` with at least one
  path after `--`), THEN the guard SHALL deny it with a reason that names
  the run id and `aria spec worktree`. This holds with any `git` global
  option, a path-qualified `git`, an assignment or wrapper before it
  (`env git …`), and on any line of the command; a quoted text that only
  mentions the command (a commit message) SHALL NOT be denied.
- **R1.2** WHILE this worktree has an unfinished run, IF the main session
  writes (Write, Edit, MultiEdit, a Bash redirect or `mkdir`) a path under
  `<specs.dir>/<dir>/` whose `<dir>` is not the spec of one of this
  worktree's unfinished runs, THEN the guard SHALL deny it with a reason
  that names the run id and `aria spec worktree`. A quoted target counts
  as the path it quotes. A file directly under `<specs.dir>/`, and removing
  or moving away a directory (`rm`, `rmdir`, a `mv` source), are decided as
  before this spec.
- **R1.3** WHILE this worktree has an unfinished run and `aria.config.json`
  is valid (else R1.10), the guard SHALL allow
  the main session to write under `<specs.dir>/<the run's spec>/`, as before.
- **R1.4** WHILE this worktree has an unfinished run and every manifest of
  this worktree is readable, the guard SHALL allow `git worktree add` to the
  main session. With an unreadable manifest it stays denied, as before.
- **R1.5** WHEN every run of this worktree is in a finished state, or none
  exists, the guard SHALL decide R1.1 and R1.2's commands as it did before
  this spec.
- **R1.6** IF a manifest of this worktree is missing or does not parse,
  THEN the guard SHALL count it as an unfinished run with no spec, so R1.1
  and R1.2 deny (fail closed). The reason SHALL then name the run id and
  say to repair or remove `.aria/runs/<run-id>` from a terminal outside the
  session, because `aria run cancel` cannot read that run.
- **R1.7** WHEN a run is unfinished only in another worktree, the guard
  SHALL NOT apply R1.1 nor R1.2 in this one.
- **R1.8** The comparison of `<dir>` with the run's spec SHALL use
  `foldCase` (spec 0017), and so SHALL the match of `<specs.dir>/` itself:
  `Docs/Specs/0001-x/` counts as the run's spec `0001-x`, while
  `docs/specs/0002-y/` and `Docs/Specs/0002-y/` do not.
- **R1.9** IF a subagent runs `aria spec worktree`, in any form the guard
  reads as an `aria` command and in any run state, THEN the guard SHALL deny
  it: the command belongs to the main session. `aria spec next` only reads
  and stays allowed as any other `aria` command is.
- **R1.10** WHILE this worktree has an unfinished run, IF `aria.config.json`
  is missing or invalid, THEN the guard SHALL still apply R1.1, SHALL decide
  a main-session write to `aria.config.json` as before this spec (so it can
  be repaired), and SHALL deny every other write made with the tools and
  commands R1.2 lists to a path inside this checkout, with a reason that
  names `aria.config.json`. A target outside it (`/dev/null`) is decided as
  before.

| This worktree's runs | Main session's command | Decision |
|---|---|---|
| none | `git switch -c spec-0002-y` | as before (allowed) |
| `0001-x`, `running` | `git switch -c spec-0002-y` | denied (R1.1) |
| `0001-x`, `awaiting_approval` | `git checkout main` | denied (R1.1) |
| `0001-x`, `running` | `git checkout -- lib/a.mjs` | as before |
| `0001-x`, `ready_for_review` | `git switch main` | as before (R1.5) |
| `0001-x`, `running` | Write `docs/specs/0001-x/tasks.md` | as before (R1.3) |
| `0001-x`, `running` | Write `docs/specs/0002-y/requirements.md` | denied (R1.2) |
| `0001-x`, `running` | `mkdir -p docs/specs/0002-y` | denied (R1.2) |
| `0001-x`, `running` | `git worktree add ../repo-0002 -b spec-0002-y origin/main` | allowed (R1.4) |
| `0001-x`, `running` | `git checkout main --` | denied (R1.1) |
| `0001-x`, `running` | `git --no-pager checkout main` | denied (R1.1) |
| `0001-x`, `running` | `env git switch main` | denied (R1.1) |
| `0001-x`, `running` | `git status`, then `git switch main` on a second line | denied (R1.1) |
| `0001-x`, `running` | `git commit -m "docs; git switch main"` | as before |
| `0001-x`, `running` | `cat > "docs/specs/0002-y/requirements.md"` | denied (R1.2) |
| `0001-x`, `running` | Write `Docs/Specs/0002-y/a.md` | denied (R1.8) |
| `0001-x`, `awaiting_approval` | `rm -rf docs/specs/0002-y` | as before (allowed) |
| `0001-x`, `awaiting_approval` | Write `docs/specs/README.md` | as before (allowed) |
| manifest unreadable | `git switch main` | denied (R1.6) |
| manifest unreadable | `git worktree add ../repo-0002 -b spec-0002-y` | denied, as before (R1.4) |
| `0001-x`, `awaiting_approval`, config invalid | `git switch main` | denied (R1.10) |
| `0001-x`, `awaiting_approval`, config invalid | Edit `aria.config.json` | as before (allowed) |
| `0001-x`, `awaiting_approval`, config invalid | Write `README.md` | denied (R1.10) |
| any | a subagent's `aria spec worktree 0002-y` | denied (R1.9) |

### R2. As the Lead, I want one command that creates the worktree for a new spec, so that the rule costs nothing to follow

- **R2.1** WHEN `aria spec worktree <NNNN-slug>` runs with a valid,
  unused name, the system SHALL run `git worktree add --no-track
  <parent>/<repo>-<NNNN> -b spec-<NNNN-slug> <base>`, where `<parent>` is
  the parent of the repository's main worktree (the first entry of `git
  worktree list`), `<repo>` its directory name and `<base>` the commit
  `origin/main` resolves to, and print the new worktree's path. Run from a
  linked worktree `repo-0028`, it still creates `repo-0029`.
- **R2.2** WHEN `--base <ref>` is given, the system SHALL use the commit
  `<ref>` resolves to as `<base>`; IF `<ref>` starts with `-` or does not
  resolve to a commit, THEN it SHALL exit 1 and create nothing.
- **R2.3** IF `--base` is not given and `origin/main` does not resolve,
  THEN the system SHALL use `main`; IF neither resolves, THEN it SHALL exit
  1 naming both and create nothing.
- **R2.4** IF the name does not match `^\d{4}-[a-z0-9]+(-[a-z0-9]+)*$`,
  THEN the system SHALL exit 1 and create nothing.
- **R2.5** IF the number `NNNN` is already used (R3.2), THEN the system
  SHALL exit 1 naming where it is used, and create nothing.
- **R2.6** IF the target directory already exists, THEN the system SHALL
  exit 1 and create nothing.
- **R2.7** WHEN `--json` is given, the system SHALL print
  `{ "path", "branch", "base", "spec_dir" }`, `spec_dir` being
  `<path>/<specs.dir>/<NNNN-slug>`.
- **R2.8** The command SHALL NOT create the spec directory nor any file in
  the new worktree; writing the spec is the `spec` skill's job.
- **R2.9** The command SHALL leave the repository's shared `.git/config`
  unchanged. A tracking branch would add a `[branch "…"]` block to it, and
  `aria run accept` refuses an open run's task when that file changed
  (issue #127).
- **R2.10** IF `git worktree add` fails, THEN the system SHALL exit 1 with
  git's message and delete the branch this call created, so the same name
  can be used again.
- **R2.11** IF `--root` points at a checkout other than the current
  directory's, THEN the system SHALL exit 1 and create nothing.

### R3. As the Lead, I want the next spec number to account for every worktree and branch, so that two specs started in parallel never share a number

- **R3.1** WHEN `aria spec next` runs, the system SHALL print the four-digit
  number one above the highest used number (R3.2), `0001` when none is used.
- **R3.2** A number SHALL count as used when, as four digits followed by
  `-`, it starts a directory name (`20260101-notes` uses none) under `<specs.dir>/` of any worktree of the repository (the
  `worktreeRoots` of `lib/run-state.mjs`), or a local branch, or a
  remote-tracking branch named `spec-NNNN-…`.
- **R3.3** The system SHALL NOT reuse a gap: with 0025 and 0027 used and
  0026 never used, `aria spec next` SHALL print `0028`.

| Used (any worktree or branch) | `aria spec next` |
|---|---|
| none | 0001 |
| 0001…0026 in `main`, 0027 only in a worktree | 0028 |
| 0001…0026 in `main`, `origin/spec-0029-z` only | 0030 |
| 0024 never used, 0025 used | 0026 |

### R4. As any session, I want the rule written where I read it, so that I follow it before the guard has to stop me

- **R4.1** `skills/spec/SKILL.md` SHALL tell the Lead, before writing a new
  spec, to check this worktree for an unfinished run (`aria status`), and
  to create the spec with `aria spec next` and `aria spec worktree` when
  one exists.
- **R4.2** `skills/orchestrate/SKILL.md` SHALL say that a request for a
  new spec during a run is served in a new worktree, never by switching the
  run's branch. Both skills and `AGENTS.md` SHALL say to write the spec from
  a session opened in the new worktree, because the guard denies this
  session a write outside its checkout while a task runs.
- **R4.3** `AGENTS.md`, which `CLAUDE.md` imports (release 0.2.22 moved the
  repository's rules there), SHALL hold the rule in a section that cites spec
  0028.
- **R4.4** `README.md`'s command table SHALL list `aria spec next` and
  `aria spec worktree`, and `CHANGELOG.md` `## Unreleased` SHALL record the
  two commands and the guard rule.

## 5. Constraints and assumptions

- The tool guard runs in the main session's worktree: the hook's `cwd`
  resolves to that worktree's root, as it does for `activeTasks`.
- Claude Code's own "enter worktree" moves the session but not the hook's
  repository; both create ordinary git worktrees, so R1.4 covers them.
- The guard is an operational control (header of `hooks/tool-guard.mjs`):
  a command it cannot read (a variable, `eval`) passes for the main
  session, and `aria run accept` stays the real check.
- `git` is at least 2.17 (`worktree list --porcelain`), as `worktreeRoots`
  already assumes.
- R2.9 covers the creation only. A later `git push -u` from the new
  worktree still writes the shared `.git/config`. Until issue #127 is
  fixed, push the new branch without `-u`, or while no task is running.

## 6. Open questions

- None open. The default base is `origin/main`, not the current branch,
  because a new spec does not build on the open run's unmerged work; a
  spec that does passes `--base`.
