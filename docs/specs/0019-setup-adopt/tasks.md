# Tasks: setup adopts an existing orchestration

**Spec ID:** 0019
**Status:** Implemented (R1.1 to R6.10, v0.2.13; run 20261215T121820Z-000174, 867/867 tests). Manual end-to-end check of R5/R6 not run; known issues S0019-FINAL-1, -2 and -4 open (tasks.md)

## Tasks

- [x] **T1** Write the failing tests for adoption and replacement (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9 — landed 7d8a901 (run 20261215T111451Z-eb5120; earlier 34f5b34, 66f8387)

  Add cases to `test/init-cli.test.mjs` with the fixtures of `design.md`
  §5: an `agents.config.json` holding a `lead` agent, an impact rule for
  `lead` and one unknown top-level key; one that is not JSON; one whose
  agent path has a backtick. For R2: an existing `aria.config.json` with a
  `locale: "pt-BR"` and `specs.dir`, one that does not parse, one that is a
  symbolic link and one that is a hard link (the replace is refused and
  the linked file is unchanged), an `agents.config.json` with U+202E in a
  `defaultVerification` (refused, R1.8), and an impact rule whose
  `requirement` changes (listed under `changes.impactRules.changed`).
  Every `--replace` case passes an explicit `cwd` under `os.tmpdir()`, and
  the suite asserts that the SHA-256 of this repository's
  `aria.config.json` and `git status --porcelain --ignored` are the same
  before and after. For
  R2.5, a running run in a second worktree (`git worktree add`) refuses;
  `--replace` with `--root` at a second repository under `os.tmpdir()`
  exits 1 (R2.8); a changed agent reports `allowedPaths` and
  `defaultVerification` before and after, and a write agent given
  `.claude/**` or `aria.config.json` adds a warning (R2.9). One fake
  `.aria/runs/<id>/manifest.json` per state: `planned`,
  `awaiting_approval`, `approved`, `running` and `blocked` refuse;
  `cancelled`, `failed` and `ready_for_review` let the replace through; a
  run directory with no manifest and one with a manifest that does not
  parse refuse. `--dry-run --replace` exits 1 (R2.7). Record the red run
  in the handoff.

  Fixture rule (from run 20261215T101502Z-a401ed, where T3 was blocked by
  it): every run fixture with a known state writes a JSON manifest
  `{ "run_id": <id>, "state": <state> }`; only the unparseable-manifest
  case writes raw text (`{ nope`), and the unknown-state case writes JSON
  with an unknown `state`. A refusal case must fail if `activeRuns`
  ignored the state. Spec 0019 R1.1 and R1.2 add `source` to the
  `--dry-run --json` output, so the existing spec 0005 R1.2 key-set test
  expects `source` too. The check that this repository is unchanged must
  also hold inside the verification snapshot of `aria run accept`, which is
  not a git work tree (`GIT_CEILING_DIRECTORIES` is set): there it compares
  only the SHA-256 of `aria.config.json` and never calls git at module
  load (run 20261215T104816Z-5dedcb blocked on this).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/init-cli.test.mjs
  verification:
    - node --check test/init-cli.test.mjs
  ```

- [x] **T2** Write the failing tests for cleanup (`test`) → R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R3.12, R3.13, R3.14, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9, R4.10, R4.11 — landed c76801a

  Create `test/cleanup-cli.test.mjs` with the cleanup fixture of
  `design.md` §5; point the plugin root at this repository, and always pass
  its working directory to a repository under `os.tmpdir()` (not `--root`),
  asserting this repository is unchanged after the suite: `git status
  --porcelain --ignored`, a SHA-256 of `.claude/settings.json`, and a
  listing of `.claude/` including ignored entries and of the run ids (not
  the contents) under `.aria/runs/`, all
  taken before and after. Every git and file operation on fixture names
  uses `execFileSync` or `fs`, never a shell string, and fixture commits
  use `git()` from `test/helpers/workspace.mjs`, and no file named
  `pwned` exists anywhere after the suite. It runs
  after T3 so that its red tests never sit in the tree while T3's `npm
  test` runs. Also cover: one hook removed from a two-command group keeps
  the other; a configured agent file and a protected skill's file that
  name the script are never listed; `--remove` with `--root` at a second
  repository under `os.tmpdir()` (never this checkout) exit 1 (R4.11); a
  hook passing `$CLAUDE_PROJECT_DIR/aria.config.json` and
  `$CLAUDE_PROJECT_DIR/../x` as arguments makes those paths blocked, never
  removable; an id taken before a committed change to the file or a
  reorder of the hook group is refused by `--remove`; a modified
  skip-worktree file and a modified assume-unchanged file are blocked and
  survive, and a skip-worktree `settings.json` blocks every hooks
  candidate; a kept hook that names the script as
  `"$CLAUDE_PROJECT_DIR"/scripts/shared-guard.mjs` and one that uses
  `cd "$CLAUDE_PROJECT_DIR" && node scripts/shared-guard.mjs` both block
  that script and appear in `references`; a candidate name
  with `*` does not hide references; every hooks candidate is blocked when `settings.json` is modified, and
  when it is staged (R3.14); a hook argument naming `.github/CODEOWNERS` or
  `.claude/agents/backend.md` (a configured agent) is blocked as
  "protected file" (R3.13); a hard-linked `settings.json` is
  refused on rewrite; the index digest is taken before any
  `git --no-optional-locks status`. Cover: ids match the R3.12 format and carry no
  path or matcher; `--remove` with a malformed id or one holding `$(` or `|`
  exits 1 and removes nothing; the `$(...)` workflow file is blocked as
  unsafe; hooks and scripts are listed with `selected: false` and hooks
  with their `command`; the script shared with a kept hook is blocked and
  the kept entry is in `references`; the skill directory with a git-ignored
  file is blocked and the file survives; a symbolic-link `settings.json`
  is refused on rewrite (R4.9); a file name with a control character is
  escaped in the text output (R3.11); the finished and active run states
  for R4.5. R4.7 is proved
  by comparing `git status --porcelain` and the index file's digest before
  and after: only deletions and the settings rewrite appear. Record the
  red run.

  Consistency rule (from run 20261215T111451Z-eb5120, where T4 could not
  pass): every `hooks` candidate has path `.claude/settings.json` (R3.2,
  R3.14), so an assertion that a path is "never a candidate of its own"
  (R3.6, R3.13) applies to the non-hooks categories only. A file the
  earlier attempt wrote is kept at
  `/private/tmp/claude-501/s/369204898094/scratchpad/t2-cleanup-cli.test.mjs`;
  its one known defect is that assertion at its line 447.

  ```yaml task-meta
  id: T2
  depends_on: [T3]
  allowed_paths:
    - test/cleanup-cli.test.mjs
  verification:
    - node --check test/cleanup-cli.test.mjs
  ```

- [x] **T3** Adopt `agents.config.json` and replace an existing config (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9 — landed 652f687 (run 20261215T111451Z-eb5120; re-verified)

  Implement `design.md` §1, Adoption and Replacement: `adoptConfig`,
  `configChanges` and the `replace` and `skipAgentFiles` options in
  `lib/init.mjs`; `activeRuns` in `lib/run-state.mjs`; source selection,
  `--replace` and the help line in `bin/aria.mjs`. Make T1's tests pass
  without editing them; keep every existing test green.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - lib/init.mjs
    - lib/run-state.mjs
    - bin/aria.mjs
  verification:
    - npm test
  ```

- [x] **T4** List and remove duplicated assets (`engine`) → R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R3.12, R3.13, R3.14, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9, R4.10, R4.11 — landed 9053f32 (run 20261215T114548Z-1e36bc; re-verified)

  Implement `design.md` §1, Cleanup: `lib/cleanup.mjs` and the `cleanup`
  command in `bin/aria.mjs`, reusing `activeRuns` from T3. Make T2's
  cleanup tests pass without editing them.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths:
    - lib/cleanup.mjs
    - bin/aria.mjs
  verification:
    - npm test
  ```

- [x] **T5** Write the failing tests for the setup and cleanup skill texts (`test`) → R5.1, R5.2, R5.3, R5.4, R5.5, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10 — landed 9af5e02

  Add cases to `test/setup-skill.test.mjs` for `skills/setup/SKILL.md`:
  the `source` line, the Replace/Adjust/Cancel options, the "Clean up
  now"/"Later" offer naming `/aria-orchestrator:cleanup`, and no
  `allowed-tools` key at all, and the impact rules added, removed and
  changed shown with `changes`. Create
  `test/cleanup-skill.test.mjs` for `skills/cleanup/SKILL.md`: the setup
  pointer and the "nothing to remove" stop, the per-category options with
  their counts and "Remove the preselected" only when N > 0, each hook's
  `command` shown, the final Remove/Cancel question listing each id with its category and
  path (and a hook's event, matcher and command), `aria cleanup
  --remove` with the confirmed ids each single-quoted and only ids from the
  output, no `allowed-tools` key at all, `disable-model-invocation: true`
  (R6.10), and the restart note. Assert that setup's frontmatter `description` names only a repository
  with no `aria.config.json` yet, an `agents.config.json` to adopt, and the
  owner typing `/aria-orchestrator:setup`, and does not mention cleanup or
  duplicated hooks. Add the R6.9 case to `test/help-skill.test.mjs`, and
  assert that the help skill keeps `disable-model-invocation: true` and
  has no `allowed-tools`. This task runs after T4 so that T3's and T4's suites stay
  green. Record the red run.

  ```yaml task-meta
  id: T5
  depends_on: [T4]
  allowed_paths:
    - test/setup-skill.test.mjs
    - test/cleanup-skill.test.mjs
    - test/help-skill.test.mjs
  verification:
    - node --check test/setup-skill.test.mjs
    - node --check test/cleanup-skill.test.mjs
    - node --check test/help-skill.test.mjs
  ```

- [x] **T7** Give the cleanup skill its model policy entry (`engine`) → R6.1 — landed c3a654f

  `node bin/aria.mjs validate contracts` requires every skill the plugin
  ships to have an entry in `SKILL_POLICY` (`lib/model-policy.mjs`). Add
  `cleanup: { effort: "low" }` next to `setup`, with a short comment like
  its neighbours. Nothing else changes. Found in run
  20261215T114548Z-1e36bc, where T6's verification failed on it.

  ```yaml task-meta
  id: T7
  depends_on: [T5]
  allowed_paths:
    - lib/model-policy.mjs
  verification:
    - node bin/aria.mjs validate contracts
    - node --test test/contracts.test.mjs
  ```

- [x] **T6** Write the cleanup skill and rewrite setup, help, README and CHANGELOG (`content`) → R5.1, R5.2, R5.3, R5.4, R5.5, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10 — landed a4dd910

  Create `skills/cleanup/SKILL.md` and update `skills/setup/SKILL.md` per
  `design.md` §1, Skills (single-quoted ids, ids only from the output,
  hook commands shown, `disable-model-invocation: true` on cleanup);
  setup's description names adoption, cleanup's
  says it can run at any time after setup. Add `aria cleanup` and
  `/aria-orchestrator:cleanup` to the README's Configuration section and
  `/aria-orchestrator:cleanup` to the `help` skill's Start group.
  Add one `## Unreleased` line to `CHANGELOG.md`. A version of this task's texts from run
  20261215T114548Z-1e36bc (all 24 T5 tests green) is kept at
  `/private/tmp/claude-501/s/369204898094/scratchpad/t6-a1.patch` and
  `.../t6-skills-cleanup/`; it may be reused. Do not bump the
  version: the Lead does that after `aria run close` (`CLAUDE.md`).

  ```yaml task-meta
  id: T6
  depends_on: [T5, T7]
  allowed_paths:
    - skills/setup/SKILL.md
    - skills/cleanup/SKILL.md
    - skills/help/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- R5 and R6 end to end: the owner runs `/aria-orchestrator:setup`, picks
  "Later", then runs `/aria-orchestrator:cleanup` in a scratch copy of the
  bernardo-pet shape (the cleanup fixture), and confirms the questions,
  the permission prompts and the restart note.
- Red runs: after each of T1, T2 and T5 is accepted, and before the task
  it proves (T3, T4, T6) is dispatched, the Lead runs `node --test <file>`
  on that tree and
  confirms the cases for R2.5, R2.8, R3.13, R3.14, R4.2, R4.6, R4.7 and
  R4.9 fail; the output goes in the pull request (S0019-PLAN-38).
- Impact is high (`lib/**`, `bin/**`, `skills/**`, and a command that
  deletes files): `security` reviews the plan before dispatch and the
  committed change before close.

## Run notes

- Six pre-dispatch `security` rounds (S0019-PLAN-1 to -42) were folded
  into the spec before the first approval.
- Runs 20261215T101502Z-a401ed, 20261215T104816Z-5dedcb,
  20261215T111451Z-eb5120 and 20261215T114548Z-1e36bc were cancelled and
  re-created with `--carry`. The causes were T1 test defects (raw-text run
  manifests; a `git status` at module load that broke in the accept
  snapshot), a T2 test that contradicted R3.2/R3.14, two Lead sequencing
  errors (T4 dispatched while T3's change was uncommitted, which voided
  T3's evidence; T3 run beside T5's red tests), and a scope gap: the
  cleanup skill needs a `SKILL_POLICY` entry, so T7 was added.
- T3 and T4 in the final run changed no files: their code is in
  652f687 and 9053f32 from earlier runs. Their R1-R4 evidence rests on the
  test suite and the final `security` review, which read that code
  (S0019-FINAL-3).
- Controller behaviours seen: `aria-execute` cannot target one task; a
  carried task loses acceptance when a later task edits a shared file
  (`bin/aria.mjs`); `previous_findings` came back empty after a Lead
  `run fail`.

## Known issues (final review, not blocking)

- S0019-FINAL-1 (Low): a script that a hook in `.claude/settings.local.json`
  still runs is not blocked and not listed in `references`; cleanup reads
  kept hooks only from `.claude/settings.json`.
- S0019-FINAL-2 (Low): agent names are compared with exact case, so on a
  case-insensitive filesystem `.claude/agents/Backend.md` for configured
  agent `backend` is listed as removable (not preselected).
- S0019-FINAL-4 (Info): the setup skill's Adjust path for a replace tells
  the model to run `--dry-run` with `--replace`, which R2.7 refuses; it
  fails closed.
- Not verified: the manual end-to-end run of R5/R6 above.

## Done criteria

- [x] `npm test` green (867/867) and `aria validate contracts` with 0 findings.
- [ ] Every R#.# verified by a test or by the manual check above. Open:
  the manual R5/R6 check was not run.
- [x] `security` reviewed the plan before dispatch and the change before done.
- [x] After `aria run close`: version bumped and CHANGELOG section written
  (`CLAUDE.md`), `Status:` updated in the three files.
- [x] The draft pull request marked ready for review.
