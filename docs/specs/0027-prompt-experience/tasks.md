# Tasks: prompt experience (progress, agents, skills, icons and colour)

**Spec ID:** 0027
**Status:** Implemented (R1 to R14; the first part in run 20261226T022852Z-b92a70, the amendment in run 20261231T164845Z-9f8c9a). Not verified: R5 in a real run with 3.0.0, and the owner's visual checks of the status line, of the `nerd` set and of the rows inside Claude Code (tasks.md, Manual/external verification).

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task. No task here owns
     this spec's directory. The bump is to 3.0.0 (see "Release"). -->

## First part, delivered

T1 to T7 were accepted in run `20261226T022852Z-b92a70`. Their full text is in
this file at commit 25f53d6; the numbers are not reused.

| Task | Owner | Landed |
|---|---|---|
| T1, brand tokens | `lead` | f1e6105 |
| T2, failing tests | `test` | 8c3723e |
| T3, locale strings | `content` | a7da26f |
| T4, icon set and `display.icons` | `engine` | 1598bf4 |
| T5, run view and `aria status` | `engine` | d1005f6 |
| T6, `aria statusline` | `engine` | b82745c |
| T7, skills, identity and README | `content` | 485c3bf |

## Tasks

- [x] **T9** Write the failing tests of the amendment (`test`) → R1.1, R2.5, R5.4, R6.1, R7.1, R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10, R8.11, R8.12, R8.13, R8.14, R8.15, R8.16, R9.1, R9.2, R9.3, R9.4, R9.5, R10.1, R10.2, R10.3, R10.4, R10.5, R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R11.7, R12.1, R12.2

  One new file proves one implementation task. Assertions of the first part
  change only where a requirement says "amended"; list each in the handoff.

  - `test/brand.test.mjs` (R1.1): the icon keys, `color` naming a token, no
    empty field but `aria.ascii`, `aria.nerd` is `◆` (the other `nerd` fields
    stay in the Private Use Area). Red until T8.
  - `test/status-cli.test.mjs` (R1.1): its Progress line finder accepts the
    new unicode icon in front, and nothing else changes in it.
  - `test/display-settings.test.mjs` (R6.1): both locales hold the new words.
    Red until T10. It also pins the whole `release` object of both locales as
    a literal, as `approval` already is (SEC-0027-P20).
  - `test/run-activity.test.mjs` (R10): 0, 1, 6 and 7 attempts; a refused
    attempt followed by an accepted one; a running task; a broken line and an
    event with no date; text and `--markdown`; a fixed `TZ`; the R3.10 owner,
    the owner `[x](http://e)` and a hostile task id in an event (R10.5).
  - `test/run-view.test.mjs`, `test/run-view-qa.test.mjs` and
    `test/status-line.test.mjs` (R12, R2.5): each section and step icon in its
    token's colour; `◆ ARIA` in Violet with no active run.
    The R3.3 and R3.5 line finders accept the new unicode icons (R1.1).
  - `test/command-output.test.mjs` (R11): each command family in a terminal and
    in a pipe, `FORCE_COLOR=1` and `ARIA_ICONS=nerd` in a pipe, `NO_COLOR=1` in a
    terminal, the R11.3 word check, `run ready` in both locales and with the
    R3.10 owner in a conflict reason, the approval lines of `run plan` and
    `release plan`, a driven app and a failed check that print
    `  pass  login works`, and `--help`.
  - `test/conversation-rows.test.mjs` (R8): a stub of `h`, `on`, `$` and `next`
    that records what is drawn. Every row of the marks table; a message, a list
    item and a code fence that hold each mark; tables and headings; nested and
    wrapped items; the durations of R8.6 on both sides of each limit; an
    unknown status; `isExpanded`; the props the dialog's `next` gets are the
    same object; each tool of R8.9 and one that is not there; a command of 1
    and of 3 lines; groups that qualify and that do not; no `aria.config.json`,
    a broken one, and unreadable tokens; a drawing that throws; a control
    character in a command and in an agent's name; a name that holds
    `" completed (exit code 0)` on a failed command; the locales `fr` and
    `../../x`; other tokens and locales at the same paths in the project;
    `ARIA_ROWS` as `off`, `on` and unset. For R8.13 read both files of the module (design.md §1,
    "Isolation"); for R8.14 compare the parsed `hooks` object with a literal.
  - `test/prompt-experience-text.test.mjs` (R9, R5.4, R7.1): the guide, the six
    skills and how they name it; the R5.4 test asks for the mark instead of the
    glyph; the R7.1 test takes the `aria` row's `U+25C6` and the colours; the
    README's Hooks section discloses the module (SEC-0027-P16), `ARIA_ROWS=off`
    and the R8.16 warning.
  - `test/helpers/plain-output-sample.mjs`: differential cases, one line
    `<case><TAB><result>` each, of what the commands of R11 print to a pipe on
    a temporary workspace, with ids, digests, times and paths normalized.
    Deterministic; the Lead runs it twice before accepting.

  ```yaml task-meta
  id: T9
  depends_on: []
  allowed_paths:
    - test/brand.test.mjs
    - test/status-cli.test.mjs
    - test/display-settings.test.mjs
    - test/run-activity.test.mjs
    - test/run-view.test.mjs
    - test/run-view-qa.test.mjs
    - test/status-line.test.mjs
    - test/command-output.test.mjs
    - test/conversation-rows.test.mjs
    - test/prompt-experience-text.test.mjs
    - test/helpers/plain-output-sample.mjs
  expect_red:
    - node --test test/brand.test.mjs
    - node --test test/display-settings.test.mjs
    - node --test test/run-activity.test.mjs
    - node --test test/run-view.test.mjs
    - node --test test/status-line.test.mjs
    - node --test test/command-output.test.mjs
    - node --test test/conversation-rows.test.mjs
    - node --test test/prompt-experience-text.test.mjs
  verification:
    - node --check test/brand.test.mjs
    - node --check test/status-cli.test.mjs
    - node --check test/display-settings.test.mjs
    - node --check test/run-activity.test.mjs
    - node --check test/run-view.test.mjs
    - node --check test/run-view-qa.test.mjs
    - node --check test/status-line.test.mjs
    - node --check test/command-output.test.mjs
    - node --check test/conversation-rows.test.mjs
    - node --check test/prompt-experience-text.test.mjs
    - node test/helpers/plain-output-sample.mjs
    - node test/helpers/status-json-sample.mjs
  ```

- [x] **T8** Give every icon a colour, add the seven icons and drop the bolt (`lead`) → R1.1

  In `assets/brand/brand-tokens.json`, set the `icon` object to exactly the
  icon table of design.md §2 (Amendment): `symbol`, `nerd`, `ascii` and
  `color`. Change nothing under `color` or `status`. T9 changes the tests that
  pin the old keys first; every later task reads these tokens.

  ```yaml task-meta
  id: T8
  depends_on: [T9]
  allowed_paths:
    - assets/brand/brand-tokens.json
  verification:
    - node --test test/brand.test.mjs
  ```

- [x] **T10** Add the new words to both locales (`content`) → R6.1

  Under `experience.words` of `locales/en.json` and `locales/pt-BR.json`, with
  the keys T9's tests name. Do not touch `approval` or `release`.

  ```yaml task-meta
  id: T10
  depends_on: [T8]
  allowed_paths:
    - locales/en.json
    - locales/pt-BR.json
  verification:
    - node --test test/display-settings.test.mjs
    - node --test test/question-hook.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T11** Add the Activity section and the icon colours to `aria status` and the status line (`engine`) → R2.5, R10.1, R10.2, R10.3, R10.4, R10.5, R12.1, R12.2

  design.md §1, "Activity". It does not touch `bin/aria.mjs`, which T12 edits.

  ```yaml task-meta
  id: T11
  depends_on: [T10]
  allowed_paths:
    - lib/experience/activity.mjs
    - lib/experience/run-view.mjs
    - lib/experience/run-status.mjs
    - lib/experience/run-markdown.mjs
    - lib/experience/status-line.mjs
    - lib/experience/terminal.mjs
  differential:
    command: node test/helpers/status-json-sample.mjs
    baseline: T9
    approved: []
  verification:
    - node --test test/run-activity.test.mjs
    - node --test test/run-view.test.mjs
    - node --test test/run-view-qa.test.mjs
    - node --test test/status-line.test.mjs
    - node --test test/status-cli.test.mjs
    - node --test test/stalled-tasks.test.mjs
    - node --test test/experience.test.mjs
  ```

- [x] **T16** Give the differential cases of the plain output valid names (`test`) → R11.1

  T9 named the cases of `test/helpers/plain-output-sample.mjs` with spaces, and
  a differential takes only `[A-Za-z0-9._:/-]` (spec 0022), so T12 could not be
  compared. T9 is accepted and carried, so its file stays as it is. The new
  `test/helpers/plain-output-cases.mjs` runs that sample and prints the same
  lines, each run of other characters in the case name replaced by one `-` and
  the result (all after the first tab) untouched. It finds the sample from its
  own URL, never from the current directory. It exits 1, printing nothing on
  standard output, when the sample cannot start, is killed, fails or prints no
  line, a line has no tab, or a converted name is empty, too long or repeated
  (SEC-0027-P29). T12's earlier work is restored only after T12 starts
  (SEC-0027-P30).

  ```yaml task-meta
  id: T16
  depends_on: [T11]
  allowed_paths:
    - test/helpers/plain-output-cases.mjs
  verification:
    - node --check test/helpers/plain-output-cases.mjs
    - node test/helpers/plain-output-cases.mjs
  ```

- [x] **T17** Build the release gate fixtures without the copy that failed (`test`) → R13.1, R13.2

  Issue #143. In both files `buildTemplate` moves the workspace instead of
  copying and removing it. The handoff gives the number of tests of each file
  before and after, and says what was learned about the cause, if anything.

  ```yaml task-meta
  id: T17
  depends_on: [T16]
  allowed_paths:
    - test/release-gate.test.mjs
    - test/release-gate-review.test.mjs
  verification:
    - node --test test/release-gate.test.mjs
    - node --test test/release-gate-review.test.mjs
  ```

- [x] **T12** Give the other commands icons and colour in a terminal (`engine`) → R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R11.7

  design.md §1, "Commands". The plain renderers stay as they are.

  ```yaml task-meta
  id: T12
  depends_on: [T16, T17]
  allowed_paths:
    - lib/experience/command-output.mjs
    - bin/aria.mjs
  differential:
    command: node test/helpers/plain-output-cases.mjs
    baseline: T16
    approved: []
  verification:
    - node --test test/command-output.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/approval-flow.test.mjs
    - node --test test/status-line.test.mjs
  ```

- [x] **T13** Draw the rows of the conversation (`engine`) → R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10, R8.11, R8.12, R8.13, R8.14, R8.15, R8.16

  design.md §1, "Rows", "Pure part", "One source for icons" and "Isolation".
  In `hooks/hooks.json` only the `modules` key is added.

  ```yaml task-meta
  id: T13
  depends_on: [T12]
  allowed_paths:
    - hooks/conversation-rows.mjs
    - hooks/conversation-blocks.mjs
    - hooks/hooks.json
  verification:
    - node --test test/conversation-rows.test.mjs
    - node --test test/hooks-wiring.test.mjs
    - node --test test/qa-guard.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/question-hook.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T18** Publish the two pages on the project site (`lead`) → R14.1, R14.2, R14.3, R14.4, R14.5

  The pages `how-aria-runs.md` and `interface.md`, the meanings in
  `icons.json`, the icon table built from the tokens, the link from
  `agentic-sdlc.md`, the cards in three languages, and their tests. No new
  dependency, no client script and no change to the worker or the deploy.

  ```yaml task-meta
  id: T18
  depends_on: [T13]
  allowed_paths:
    - site/content/how-aria-runs.md
    - site/content/interface.md
    - site/content/icons.json
    - site/content/agentic-sdlc.md
    - site/src/Page.jsx
    - site/src/render.jsx
    - site/src/data.mjs
    - site/src/styles.css
    - site/src/locales/en-US.json
    - site/src/locales/es-ES.json
    - site/src/locales/pt-BR.json
    - site/scripts/build.mjs
    - site/test/data.test.mjs
    - site/test/dist.test.mjs
    - site/test/locales.test.mjs
    - site/test/pages.test.mjs
  verification:
    - npm --prefix site test
    - node --test test/brand.test.mjs
  ```

- [x] **T14** Write the presentation guide and use it in the skills, the identity and the README (`content`) → R8.16, R9.1, R9.2, R9.3, R9.4, R9.5, R5.4, R7.1

  `templates/presentation.md`; one short paragraph in each of the six skills
  that names it; the dispatch and handoff lines of `orchestrate` with marks;
  the icon table of `docs/brand/identity.md` equal to the tokens; in
  `README.md`, the rows, the Activity section, what a pipe gets, the Claude
  Code version R8 was seen on and, in the Hooks section, the module: its one
  event, its four `$` calls, that it denies and writes nothing, and how to turn
  it off, as R8.16 says. The CHANGELOG is the Lead's at close-out: its
  3.0.0 section already exists.

  ```yaml task-meta
  id: T14
  depends_on: [T13, T18, T19]
  allowed_paths:
    - templates/presentation.md
    - skills/orchestrate/SKILL.md
    - skills/setup/SKILL.md
    - skills/release/SKILL.md
    - skills/retro/SKILL.md
    - skills/cleanup/SKILL.md
    - skills/follow-run/SKILL.md
    - docs/brand/identity.md
    - README.md
  verification:
    - node --test test/prompt-experience-text.test.mjs
    - node bin/aria.mjs validate contracts
    - npm test
  ```

- [x] **T19** Pin what no test noticed (`test`) → R2.9, R3.10

  T15, in run 20261231T141253Z-1e2713, took out each protection in a copy and
  every test still passed. The code is right; the tests are missing. One new
  file, so that the files T9 delivered stay as accepted:

  - R3.10: a control character in each string that `aria status`, with and
    without `--markdown`, and `aria statusline` read from a file (locale words
    and step names, the run's state, spec and id, the fields of the last
    failure, task ids, the ids a task waits for, the status line's no-run word)
    never reaches the output, and shows escaped.
  - R2.9: `skills/setup/SKILL.md` says to write nothing until the owner agrees
    to ignore the settings file, and to show an existing `statusLine` and ask
    before replacing it.

  The handoff shows, for each one, that the test fails in a copy without that
  protection.

  ```yaml task-meta
  id: T19
  depends_on: [T18]
  allowed_paths:
    - test/experience-gaps.test.mjs
  verification:
    - node --test test/experience-gaps.test.mjs
  ```

- [x] **T15** Prove again what the first part delivered (`test`) → R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.6, R2.7, R2.8, R2.9, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R4.1, R4.2, R4.3, R4.4, R4.5, R5.1, R5.2, R5.3, R5.5, R6.2, R6.3, R7.2

  Read only: no file changes. The tests of T2, as T9 left them, on the tree of
  every task, and the bytes of `aria status --json` again after T12
  (SEC-0027-P22). A failure goes to the owner of the file it points at.

  ```yaml task-meta
  id: T15
  depends_on: [T14, T19]
  allowed_paths: []
  differential:
    command: node test/helpers/status-json-sample.mjs
    baseline: T16
    approved: []
  verification:
    - node --test test/display-settings.test.mjs
    - node --test test/run-view.test.mjs
    - node --test test/status-line.test.mjs
    - node --test test/prompt-experience-text.test.mjs
    - node --test test/experience-gaps.test.mjs
    - npm test
  ```

## Manual/external verification

- **R13.3 (Lead).** Read in the pull request's description before it is marked
  ready.
- **R14.6 (Lead).** Compare each statement of the two pages with the finished
  code and with a real `aria status`, before the pull request is ready.

- **R2 in Claude Code (owner).** With the setting added by setup, open a
  Claude Code session on a repository with a run awaiting approval: the
  status line shows `ARIA │ <spec> │ 4/12 │ … approval pending` in the
  palette's colours. Recorded at close-out with a screenshot.
- **R1 nerd set (owner).** With `display.icons: "nerd"` and JetBrainsMono
  Nerd Font, `aria status` and the status line show the glyphs of the
  approved mock (`mock.png`, option B).
- **R8 in Claude Code (owner).** With `claude --plugin-dir` on this branch, in
  a project with `aria.config.json`: messages, lists, a background command that
  passes and one that fails, a tool row, a tool group and a question show their
  icons and colours; the guards still refuse what they refused.
- **R8.13, R8.14 in Claude Code (Lead).** Before the pull request is ready:
  `claude plugin validate .` lists `ui.render` as the module's only event and
  the four calls of R8.13; and ARIA's own hooks run on 2.1.100 and 2.1.358, also
  with the module broken on purpose in a copy (SEC-0027-P10).
- **R5 in a real run (Lead).** The next run after this spec ships opens
  each step with the title line and shows "Decision needed" before the
  approval question; noted in that run's close-out.

## Notes for the plan

Amendment (T8 to T19):

- Run 20261231T023401Z-e05532 accepted T9, T8, T10 and T11, then refused T12
  because its differential could not run (T16). It was cancelled; the next run
  carries the four tasks and dispatches the others. T15 compares with T16,
  because T16 adds a file next to the sample and a differential refuses that;
  T11 already proved the same bytes against T9.
- T18 is a `lead` task because no agent owns `site/**` (as in spec 0033). It
  touches `site/scripts/build.mjs` and `site/src/*` (rule `site-build`), so
  `security` reviews the plan first. A snapshot copies only the root
  `node_modules`, so before T18 starts the Lead installs the site's locked
  dependencies there (ignored by git) and removes them once T18 is accepted.
  CI installs them in `site/` and runs the same tests.
- T14 was accepted in run 20261231T141253Z-1e2713 (6446858). It waits for T19
  because it runs the whole suite, so it is not carried: the new run verifies it
  again with no file change.
- Known limits accepted by the owner with the plan of run
  20261231T141253Z-1e2713, for a later version: in a terminal `aria run observe`
  opens with the success mark even when it says to stop (SEC-0027-P35);
  standard error follows standard output when it decides on icons and colour
  (SEC-0027-P36); a message of tens of thousands of odd lines takes up to 2 s to
  draw (SEC-0027-P37).
- Known limit, for a later version: `aria status` fails when a line of
  `events.jsonl` has a `type` that cannot become text, which ARIA never writes
  (SEC-0027-P31, Info).
- Owner decision (2026-12-31): an attempt interrupted with no end event keeps
  showing "in progress" in the Activity section (R10.2 names three events only).
  It ships as a known limit, in the CHANGELOG, and is fixed in a later version.
- SEC-0027-P23 to P26 (Low, third pre-review): inside R11.2, R3.10, R8.15 and
  R8.13; passed to T9, T12 and T13 when dispatched.

- High impact: T11 to T14 touch `lib/**`, `bin/**`, `hooks/**` and `skills/**`
  (rule `plugin-guard-code`). `security` reviews the plan before dispatch and
  the change before done.
- T13 edits `hooks/hooks.json`, the file that registers the guards: R8.14 pins
  its `hooks` object, and T13 runs the guard tests.
- T11 leaves `bin/aria.mjs` to T12, so that T12 does not void its acceptance
  (SEC-0022-P28).
- `mock-rows.png` is the visual the owner approved on 2026-12-30. Where it
  differs from an R#.#, the R#.# rules.

First part:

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

- Amendment, first pre-review (run 20261231T022347Z-897d8c, cancelled before
  approval; no finding blocked dispatch). SEC-0027-P10 (Medium, the guards next
  to a module were never run): the probe in requirements.md §5, R8.14, T13 and
  the manual check. SEC-0027-P11 (Medium, unescaped text in the new outputs):
  R10.5, R11.4, T9. SEC-0027-P12 (Low): R8.13. P13 (Low): R8.11. P14 (Low):
  R11.2, R11.5. P15 (Low): R8.6, R8.7. P16 (Low): T9, T14. P17 (Low): R9.2.
- Amendment, second pre-review (run 20261231T022958Z-0fd620, cancelled before
  approval; no finding blocked dispatch). SEC-0027-P19 (Medium, no switch for
  the rows alone): R8.16. SEC-0027-P20 (Low): T9. P21 (Low): R8.11. P22 (Low):
  T15.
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

Amendment (T8 to T19), closed in run 20261231T164845Z-9f8c9a:

- T15 failed once on purpose (run 20261231T141253Z-1e2713): its agent took out
  protections in a copy and no test noticed. T19 pinned them. The Lead and
  `security` each repeated the thirteen removals, and every one was caught.
- R8.13, R8.14 (Lead, 2026-12-31): ARIA's own hooks were run on Claude Code
  2.1.358 and 2.1.100, with the shipped module, with a syntax error in it and
  with `register` throwing. In all six the push gate refused the push and the
  tool guard refused the write to `.git`; without the plugin the push went
  through on both versions. `claude plugin validate` passes, with warnings.
- R14.6 (Lead, 2026-12-31): both pages were compared with the code. One sentence
  was wrong and was corrected after the run closed: a background row shows the
  duration only when Claude Code gives it.
- Final security review at 2c87812: nothing blocks the close. SEC-0027-P41 (Low):
  a tool row shows the first line of one input only, so it does not show that a
  command ran outside the sandbox; a known limit in the CHANGELOG, to fix in a
  later version. P42 (Low): the CHANGELOG section, rewritten at close-out. P43
  (Info): the record of the guards' real run, above.
- The tool guard refused two harmless Bash commands of agents, because their
  text named the approval hook. No guard was changed.
- `security` could not read the diff of the approval hook's test file (23 added
  lines), for the same reason; the pull request points the reviewer to it.

First part (T1 to T7):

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
- [ ] The pull request marked ready for review.
