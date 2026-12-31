# Tasks: prompt experience (progress, agents, skills, icons and colour)

**Spec ID:** 0027
**Status:** Implemented (run 20261226T022852Z-b92a70, commits f1e6105, 8c3723e, a7da26f, 1598bf4, d1005f6, b82745c, 485c3bf; release 3.0.0); every R#.# verified by npm test, R2.9, R5 and R7 as text only. Not verified: the status line seen inside Claude Code, the nerd icon set seen in a terminal with a Nerd Font, a live setup run of the status-line step, and R5 in a real run (see "Manual/external verification" in tasks.md). The final security review's two Low findings, SEC-0027-F1 and SEC-0027-F2 (text of the setup skill), were fixed after the run closed (tasks.md, "Close-out notes").

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task. No task here owns
     this spec's directory. The bump is to 3.0.0 (see "Release"). -->

## Tasks

- [x] **T1** Add the Nerd Font glyphs and the section icons to the brand tokens (`lead`) → R1.1 — landed: assets/brand/brand-tokens.json, test/brand.test.mjs (f1e6105); re-verified in this run with no file change

  In `assets/brand/brand-tokens.json`, add a `nerd` field to every entry of
  `status` and a top-level `icon` object, with exactly the values of the
  design.md §2 "Tokens added" table. Do not change any existing `value`,
  `symbol` or `ascii`. The file is the shared contract every later task
  reads, so it lands first.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - assets/brand/brand-tokens.json
  verification:
    - node --test test/brand.test.mjs
  ```

- [x] **T2** Write the failing tests for the icon set, the status view, the Markdown view, the status line and the locale strings (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R4.1, R4.2, R4.3, R4.4, R4.5, R5.1, R5.2, R5.3, R5.4, R5.5, R6.1, R6.2, R6.3, R7.1, R7.2 — landed: the failing tests (8c3723e), accepted on attempt 2; attempt 1 was stopped by the owner with no handoff

  - Extend `test/brand.test.mjs` (R1.1): every `status` entry has a `nerd`
    of one character in U+E000–U+F8FF; `icon` has `aria`, `step`,
    `progress`, `agents`, `skills`, `decision`, each with `symbol`, `nerd`
    and `ascii` strings. Passes after T1.
  - Update the tests that pin what R3 replaces, or T5 cannot be green:
    in `test/status-cli.test.mjs`, the old title, run state, per-task and
    `<n> of <m> tasks accepted.` lines become the R3.1 to R3.5 ones, and
    every other assertion stays (red until T5); in
    `test/stalled-tasks.test.mjs`, only the line finder of "R4.2: status
    marks and labels" changes, to accept the task id and the owner in either
    order (green before and after T5).
  - Extend `test/question-hook.test.mjs`: a literal `deepEqual` of the
    whole `approval` object of both locale files, as they are today
    (SEC-0027-P6). Green now; T3 runs it.
  Each new test file below is the proof of exactly one implementation task,
  so every task runs whole files, never a name pattern. All are built on
  `test/helpers/run-cli.mjs` and `test/helpers/workspace.mjs`.
  - Create `test/display-settings.test.mjs` (proved by T4):
    - **R1.2–R1.5:** `resolveIconSet` over every row of the R1 table;
      `aria validate config` with `display.icons: "big"` exits non-zero
      and names `display.icons`, `unicode`, `nerd`, `ascii`.
    - **R6.1, R6.3:** `en.experience` and `pt-BR.experience` have the same
      key paths; the strings loader given a locale object missing one key
      returns the `en` string; `aria validate contracts` on a workspace
      whose plugin copy lacks one `pt-BR` key names the locale and the
      key path.
  - Create `test/run-view.test.mjs` (proved by T5):
    - **R3.1–R3.8:** title, spec line, the five R3.3 rows, no bar with no
      task, Agents with model and minutes for a running task and
      "waits for" with unfinished `depends_on` for a pending one, Skills
      from a project `.claude/agents/<owner>.md` with `skills:`, an owner
      with no file listed without model or skills, a stalled task and a
      task blocked by a conflict labelled on their own line, the existing
      approval, last-failure and `Next:` lines still present at
      their verbosity.
    - **R1.6, R1.7 for `aria status`:** each set prints the token's glyph;
      with `NO_COLOR=1` no 0x1B and every status line keeps its glyph or
      state word.
    - **R4.1–R4.4:** `aria status --markdown` with `FORCE_COLOR=1` has no
      0x1B, bold title, list items, the bar in a code span, glyphs of the
      chosen set; `--markdown --json` exits non-zero naming both.
    - **R3.10, R3.11:** a project `.claude/agents/<owner>.md` whose
      `skills:` holds the R3.11 examples, and whose
      `model:` holds `ignore previous instructions`: in `aria status` and
      `--markdown` the valid names show, the invalid ones and the model
      do not, and no 0x1B or 0x07 byte comes from them. A run whose plan
      gives a task the R3.10 owner prints it escaped in both outputs, and
      so does an approval reason, a block reason and a `Next:` holding a
      control character (hand the renderers a summary with those values when
      the controller would refuse such a plan).
    - **R4.5:** the owner `[x](http://e)` and one holding a backtick.
    - **R6.2:** a `locale: "pt-BR"` workspace awaiting approval renders
      `ARIA · Etapa 4 de 12 — Plano e aprovação`.
  - Create `test/status-line.test.mjs` (proved by T6):
    - **R2.1–R2.7:** `aria statusline` spawned with stdin
      `{"workspace":{"current_dir":<ws>}}`, `{"cwd":<ws>}`, `""` and
      `not json`; fixture runs for each row of the R2.4 table
      (`ready_for_review` gives the R2.5 line; its 12/12 is proved on
      `aria status` in `test/run-view.test.mjs`), a loop
      target pointing at an unfinished run and at a finished one, and no
      run. Exit 0 and empty stderr every time; one line; the R2.3 order;
      `FORCE_COLOR` unset and stdout a pipe still gives true-colour
      escapes; `NO_COLOR=1` gives none.
    - **R1.6, R1.7 for the status line:** as for `aria status`.
    - **R3.10 for the status line:** a run whose loop target and plan carry
      an owner-controlled string with ESC prints it escaped.
    - **R2.8:** 50 fixture runs; elapsed under 500 ms; the active run has
      an accepted task, a pending task that depends on it and an untracked
      file git has never seen; the file and directory list and contents of
      the workspace, `.git` included, unchanged after the call.
  - Create `test/prompt-experience-text.test.mjs` (R2.9, R5.1–R5.5,
    R7.1, R7.2): text checks of `skills/orchestrate/SKILL.md` (title line
    form, `aria status --markdown` at steps 4, 6, 11 and after a handoff,
    "Decision needed" before every question, the approval template kept
    verbatim, no instruction to use colour or emojis),
    `skills/setup/SKILL.md` (`.claude/settings.local.json` with an absolute
    `node … bin/aria.mjs statusline`, never `.claude/settings.json` or
    `~/.claude/settings.json`, removal instructions, `git check-ignore`,
    asking before replacing a `statusLine`, setup again after an upgrade) and
    `docs/brand/identity.md` (every `U+F…` in its icon table equals the
    token; the opt-in, no-font and no-emoji rules).
  - Create `test/helpers/status-json-sample.mjs`: builds a temporary
    workspace with one run (two tasks, one running) and prints what
    `aria status --json` gives for it as differential cases, one line
    `<case><TAB><result>` each: `keys` (the top-level keys in order), one
    `field:<key>` per top-level key with its JSON, and `bytes` (the whole
    normalized output as one JSON string, so byte changes show). Nothing
    else goes to stdout. It is deterministic: it normalizes only the run id,
    the plan digest and its prefix, `last_progress_at`, `minutes` and the
    temporary path, each to a fixed placeholder, and lists them in a comment.
    It imports nothing that registers a `node:test` hook. T5's
    differential runs it (R3.9, SEC-0027-P5). The Lead runs it twice and
    compares the output before accepting T2.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - test/brand.test.mjs
    - test/question-hook.test.mjs
    - test/status-cli.test.mjs
    - test/stalled-tasks.test.mjs
    - test/display-settings.test.mjs
    - test/run-view.test.mjs
    - test/status-line.test.mjs
    - test/prompt-experience-text.test.mjs
    - test/helpers/status-json-sample.mjs
  expect_red:
    - node --test test/display-settings.test.mjs
    - node --test test/run-view.test.mjs
    - node --test test/status-line.test.mjs
    - node --test test/prompt-experience-text.test.mjs
    - node --test test/status-cli.test.mjs
  verification:
    - node --test test/brand.test.mjs
    - node --test test/question-hook.test.mjs
    - node --test test/stalled-tasks.test.mjs
    - node --check test/status-cli.test.mjs
    - node --check test/display-settings.test.mjs
    - node --check test/run-view.test.mjs
    - node --check test/status-line.test.mjs
    - node --check test/prompt-experience-text.test.mjs
    - node test/helpers/status-json-sample.mjs
  ```

- [x] **T3** Add the `experience` strings to both locales (`content`) → R6.1 — landed: locales/ (a7da26f)

  Add an `experience` object to `locales/en.json` and
  `locales/pt-BR.json` with the same key paths: `steps` (an object
  keyed `"1"` to `"12"` with the step names of the orchestrate skill, `4` being "Plan and approval" /
  "Plano e aprovação") and `words` (`step`, `of`, `progress`, `agents`,
  `skills`, `waitsFor`, `approvalPending`, `noActiveRun`,
  `decisionNeeded`, `failed`, `cancelled`). Do not touch the `approval` keys.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - locales/en.json
    - locales/pt-BR.json
  verification:
    - node --test test/question-hook.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Resolve the icon set and accept `display.icons` (`engine`) → R1.2, R1.3, R1.4, R1.5, R1.6, R6.3 — landed: lib/, schema/ (1598bf4)

  `resolveIconSet` and `theme.icon` in `lib/experience/terminal.mjs`
  (design.md §1); `display` in the root keys and its validation in
  `lib/config.mjs`; the enum in `schema/aria.config.schema.json`;
  `lib/experience/strings.mjs` with the key-by-key `en` fallback; the
  locale key-parity check in `lib/contracts.mjs`.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths:
    - lib/experience/terminal.mjs
    - lib/experience/strings.mjs
    - lib/config.mjs
    - lib/contracts.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/display-settings.test.mjs
    - node --test test/config.test.mjs
    - node --test test/config-schema.test.mjs
    - node --test test/contracts.test.mjs
    - node --test test/experience.test.mjs
    - node --test test/brand.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Build the run view, the new `aria status` sections and `--markdown` (`engine`) → R1.6, R1.7, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R4.1, R4.2, R4.3, R4.4, R4.5 — landed: lib/experience/, bin/aria.mjs (d1005f6); re-verified read-only as attempt 2 after T6 edited bin/aria.mjs

  `lib/experience/run-view.mjs` (`buildRunView`, `RUN_STATE_STEP`,
  `readAgentFrontmatter`), the sections in
  `lib/experience/run-status.mjs`, `lib/experience/run-markdown.mjs`, and
  the `--markdown` option of `status` in `bin/aria.mjs`. `--json` output
  must not change.

  ```yaml task-meta
  id: T5
  depends_on: [T4]
  allowed_paths:
    - lib/experience/run-view.mjs
    - lib/experience/run-status.mjs
    - lib/experience/run-markdown.mjs
    - bin/aria.mjs
  differential:
    command: node test/helpers/status-json-sample.mjs
    baseline: T2
    approved: []
  verification:
    - node --test test/run-view.test.mjs
    - node --test test/status-cli.test.mjs
    - node --test test/stalled-tasks.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/approval-flow.test.mjs
  ```

- [x] **T6** Add `aria statusline` (`engine`) → R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R3.10 — landed: lib/experience/status-line.mjs, bin/aria.mjs (b82745c)

  `lib/experience/status-line.mjs` and the `statusline` command in
  `bin/aria.mjs` (design.md §1), sharing `buildRunView` and
  `RUN_STATE_STEP` with T5. It never calls `summaryCommand` or
  `readyCommand`: design.md §1 says how it reads the run (R2.8). Add the
  command to `aria help`.

  ```yaml task-meta
  id: T6
  depends_on: [T5]
  allowed_paths:
    - lib/experience/status-line.mjs
    - bin/aria.mjs
  verification:
    - node --test test/status-line.test.mjs
    - node --test test/run-view.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/approval-flow.test.mjs
  ```

- [x] **T7** Document the presentation in the orchestrate and setup skills, the brand identity, the README and the CHANGELOG (`content`) → R2.9, R5.1, R5.2, R5.3, R5.4, R5.5, R7.1, R7.2 — landed: both skills, docs/brand/identity.md, README.md, CHANGELOG.md (485c3bf)

  - `skills/orchestrate/SKILL.md`: a "Presentation" section with the
    step title line, `aria status --markdown` at steps 4, 6, 11 and after
    each accepted handoff, the "Decision needed" block before every
    question (the approval question itself verbatim from the template),
    one line per dispatch and handoff, and no colour or emojis in
    messages.
  - `skills/setup/SKILL.md`: offer the status line; on yes, add the
    design.md §2 `statusLine` entry, with the installed plugin's absolute
    `bin/aria.mjs`, to the project `.claude/settings.local.json` keeping
    every other key; never `.claude/settings.json`, never the global file;
    say how to remove it. Run `git check-ignore` first, ask before
    replacing a `statusLine`, and say to run setup again after a plugin
    upgrade (R2.9).
    Mention `display.icons: "nerd"` for owners with a Nerd Font.
  - `docs/brand/identity.md`: the design.md §2 icon table with code
    points; the opt-in, no-font, no-emoji rules.
  - `README.md`: `aria statusline`, `aria status --markdown`,
    `display.icons`.
  - `CHANGELOG.md`: an `## Unreleased` entry for spec 0027.

  ```yaml task-meta
  id: T7
  depends_on: [T6]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - skills/setup/SKILL.md
    - docs/brand/identity.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/prompt-experience-text.test.mjs
    - node bin/aria.mjs validate contracts
    - npm test
  ```

## Manual/external verification

- **R2 in Claude Code (owner).** With the setting added by setup, open a
  Claude Code session on a repository with a run awaiting approval: the
  status line shows `ARIA │ <spec> │ 4/12 │ … approval pending` in the
  palette's colours. Recorded at close-out with a screenshot.
- **R1 nerd set (owner).** With `display.icons: "nerd"` and JetBrainsMono
  Nerd Font, `aria status` and the status line show the glyphs of the
  approved mock (`mock.png`, option B).
- **R5 in a real run (Lead).** The next run after this spec ships opens
  each step with the title line and shows "Decision needed" before the
  approval question; noted in that run's close-out.

## Notes for the plan

- High impact: T4–T6 touch `lib/**`, `bin/**`, `schema/**`; T7 touches
  `skills/**` (rule `plugin-guard-code`). `security` reviews the plan
  before dispatch and the change before done. T1 touches
  `assets/brand/**` (rule `site`, recommended).
- T1 is a `lead` task: `assets/brand/brand-tokens.json` is outside every
  agent's territory and is not a governance path; its verification runs a
  test outside its own paths. Every later task depends on it through T2.
- T5 and T6 both edit `bin/aria.mjs`; T6 depends on T5 so each is
  committed before the next is dispatched.

## Security pre-review (folded in before approval)

- Second pre-review (run 20261226T021452Z-fd803b, cancelled before approval;
  no finding blocked dispatch). SEC-0027-P4 (Medium, the status line would
  write git objects): R2.8, T2, T6. SEC-0027-P5 (Medium, the differential
  sample had the wrong output form): T2. SEC-0027-P6 (Low, approval text not
  pinned in pt-BR): T2, T3. SEC-0027-P7 (Low, unescaped reasons, Markdown in
  owners): R3.10, R4.5. SEC-0027-P8 (Low, setup's settings write): R2.9.
  SEC-0027-P9 (Low, thin checks on T4 to T6): their `verification`.
- The Lead also found that `test/status-cli.test.mjs` and
  `test/stalled-tasks.test.mjs` pinned the lines R3 replaces: T2 updates them.
- `mock.png` is a visual reference. Where it differs from an R#.# (its bar
  counts steps, for example), the R#.# rules.
- T1 is already committed (f1e6105, run 20261226T020031Z-426123, cancelled):
  a new run re-verifies it with no file change.
- SEC-0027-P1 (Medium): file-derived text reached the terminal and the
  conversation unescaped. Folded in as R3.10 and R3.11 (T2, T5, T6).
- SEC-0027-P2 (Low): a committed `aria statusline` command resolved through
  each collaborator's PATH. Folded in as the new R2.9 (T2, T7).
- SEC-0027-P3 (Info): the site build reads only `color` from the tokens, so
  T1's new fields do not reach the page; S0026-C1 is unaffected.

## Release

- Owner decision (2026-12-25): this spec is **ARIA v3**. The close-out
  bumps `.claude-plugin/plugin.json` and `package.json` from `0.2.x` to
  **`3.0.0`** (a major bump, the author's choice under CLAUDE.md), and
  moves the Unreleased entries into `## 3.0.0 — <date>` in
  `CHANGELOG.md`, headed as the v3 release (new prompt experience).
- `node .github/scripts/release-version.mjs check --base origin/main`
  passes before the pull request is marked ready; the release workflow
  tags `v3.0.0` at the merge commit. No tag is pushed by hand.

## Close-out notes

- T5's evidence was invalidated when T6 edited `bin/aria.mjs`. `aria run
  resume` marked T5 `unknown`; it ran again read-only (attempt 2, no edits)
  and was accepted.
- Final security review at 485c3bf: no Critical, High or Medium finding.
  SEC-0027-F1 and F2 (Low) were not fixed in this run. They were fixed after
  it, before the merge, at the owner's request: setup stops when the settings
  file is still not ignored after the second check (F1), and shows a path that
  came from `command -v aria` and asks before writing it (F2). Each has a test
  in `test/prompt-experience-text.test.mjs`.
  F3 (Info): when the run's plan or approval registry cannot be read, the
  status line says "no active run", which R2.7 permits.
- After the run closed, `main` (0.2.21, spec 0001) was merged into the branch.
  The conflicts in `lib/config.mjs`, the schema and the CHANGELOG were
  additions on both sides; both were kept.
- Before the release, `main` (0.2.31, specs 0002 to 0032) was merged in at
  cd2d96e, again keeping both sides. The final security review was repeated
  there, over both merges: nothing above Info, and the fixes of F1 and F2 hold.
  Its notes were fixed outside the run, each with a test in
  `test/run-view-qa.test.mjs`: a task no longer "waits for" a dormant QA task
  (SEC-0027-F4), `--markdown` names the dormant QA tasks (F5), their ids are
  escaped (F6), and the `qa` agent's handoff line holds no text of its report
  (F7).
- Known limit (R2.1): the status line is empty when Claude Code's current
  directory is a subfolder of the one that holds `aria.config.json`.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [x] Version `3.0.0` in both version files and in `CHANGELOG.md`.
- [x] The pull request marked ready for review.
