# Requirements: prompt experience (progress, agents, skills, icons and colour)

**Spec ID:** 0027
**Status:** Implemented (run 20261226T022852Z-b92a70, commits f1e6105, 8c3723e, a7da26f, 1598bf4, d1005f6, b82745c, 485c3bf; release 3.0.0); every R#.# verified by npm test, R2.9, R5 and R7 as text only. Not verified: the status line seen inside Claude Code, the nerd icon set seen in a terminal with a Nerd Font, a live setup run of the status-line step, and R5 in a real run (see "Manual/external verification" in tasks.md). Known issues (final security review, Low): SEC-0027-F1, setup does not say to stop when `.claude/settings.local.json` is still not ignored after the second check, as when the file is already tracked; SEC-0027-F2, when the skill's base directory is unknown, setup falls back to the `aria.mjs` next to what `command -v aria` finds on PATH, without showing the path before it writes.

## 1. Summary

Following a run in Claude Code today means reading plain text: the Lead's
messages say little about which of the twelve orchestrate steps the run is
in, which agents are working, which skills they carry, or that a question
is waiting for the owner. `aria status` (plan 0002 B2) already turns the
brand tokens into colour and symbols, but only for task lines. This spec
gives every surface the owner sees one presentation built from real run
state: a title at the start of each step, a progress bar, the active agents
and their skills, a highlighted decision before each question, a coloured
status line, and two icon sets (the brand's Unicode symbols by default,
Font Awesome glyphs through a Nerd Font as an opt-in). The approved mock is
[`mock.png`](mock.png).

This spec ships as **ARIA v3**: the owner chose a major release, `3.0.0`,
for it (tasks.md, "Release"). The version is the owner's choice (CLAUDE.md,
spec 0012); no requirement below depends on it.

## 2. Goals

- `aria status` shows a step title, a progress bar, an Agents section and a
  Skills section, coloured with the brand palette (R3).
- `aria status --markdown` prints the same view as Markdown with no escape
  code, for the Lead to put in the conversation (R4).
- The orchestrate skill opens each of its twelve steps with a title line and
  puts a bold "Decision needed" block before every question to the owner (R5).
- `aria statusline` renders one coloured line for Claude Code's status line
  from the active run, in under 500 ms, and never fails (R2).
- `display.icons` chooses `unicode` (default), `nerd` or `ascii`, and every
  surface above uses the chosen set (R1).
- The text of these surfaces follows `locale` (`en`, `pt-BR`) (R6).

## 3. Non-goals

- Colour in the Lead's own messages. Claude Code renders the model's text as
  Markdown: bold, headings and symbols, no arbitrary colour. Colour reaches
  the owner through the status line and the `aria` commands only.
- Colour in hook messages (`systemMessage`, hook stderr). Whether Claude Code
  shows ANSI there is unverified (plan 0002 B3); a later spec may add it.
- Changing the approval question, its options, `locales/*.json` `approval`
  keys, the question hook or the approval template. The "Decision needed"
  block is text the Lead writes before the question, never part of it.
- Shipping, downloading or bundling a font. The `nerd` set assumes the owner
  already uses a Nerd Font; ARIA only emits code points.
- Font Awesome in the project page (`site/`), including the Font Awesome AI
  agent tools. A later spec may use them for the site.
- Emojis anywhere (identity.md, unchanged).
- Writing the owner's global settings (`~/.claude/settings.json`). Enabling
  the status line is opt-in and project-level.
- Animation, spinners or any output that redraws continuously.
- Tracking which skill a subagent actually invoked. The Skills section shows
  the skills its agent declares, labelled as such.
- Changing `--json` output of any command.

## 4. User stories and acceptance criteria

"Icon set" is the value resolved by R1. "Glyph of a status" is the
`symbol` (unicode), `nerd` (nerd) or `ascii` (ascii) field of that status in
`assets/brand/brand-tokens.json`. "Active run" is defined in R2.2.

### R1. As the owner, I want to choose the icon set, so that the output looks right in my terminal and degrades safely in any other

- **R1.1** `assets/brand/brand-tokens.json` SHALL give every entry of
  `status` a `nerd` field holding exactly one character in the Unicode
  Private Use Area (U+E000–U+F8FF), and SHALL define an `icon` object with
  the keys `aria`, `step`, `progress`, `agents`, `skills` and `decision`,
  each holding `symbol`, `nerd` and `ascii`.
- **R1.2** `aria.config.json` SHALL accept an optional `display.icons` with
  the values `unicode`, `nerd` and `ascii`; WHEN it is absent, the icon set
  SHALL be `unicode`.
- **R1.3** IF `display.icons` holds any other value, THEN
  `aria validate config` SHALL exit non-zero and name `display.icons` and
  the three accepted values.
- **R1.4** WHEN the environment variable `ARIA_ICONS` is `unicode`, `nerd`
  or `ascii`, it SHALL override `display.icons`; any other value of
  `ARIA_ICONS` SHALL be ignored.
- **R1.5** IF the terminal is detected without Unicode (`detectTerminal`
  returns `unicode: false`), THEN the icon set SHALL be `ascii`, whatever
  `display.icons` and `ARIA_ICONS` say.
- **R1.6** Every status glyph R3, R4 and R2 print SHALL be the glyph of that
  status in the resolved icon set, and every section icon SHALL be the
  matching entry of `icon`.
- **R1.7** Colour SHALL never be the only signal: with `NO_COLOR=1`, every
  line of R2 and R3 that carries a status still carries its glyph or its
  state word.

| `display.icons` | `ARIA_ICONS` | unicode terminal | Icon set |
|---|---|---|---|
| (absent) | (unset) | yes | unicode |
| `nerd` | (unset) | yes | nerd |
| `nerd` | `ascii` | yes | ascii |
| `unicode` | `nerd` | yes | nerd |
| `nerd` | `bogus` | yes | nerd |
| `nerd` | (unset) | no | ascii |

### R2. As the owner, I want a coloured status line, so that I see the run's step, its active agents and a pending approval without asking

- **R2.1** `aria statusline` SHALL read Claude Code's status-line JSON from
  standard input, use its `workspace.current_dir` (else `cwd`, else the
  process's working directory) as the project root, and print exactly one
  line to standard output.
- **R2.2** The active run SHALL be the run named in `.aria/loop-target.json`
  when that run exists and its state is not in `FINISHED_STATES`; otherwise
  the most recently created run whose state is not in `FINISHED_STATES`;
  otherwise none.
- **R2.3** WHEN there is an active run, the line SHALL hold, in this order
  and separated by `│` (`|` in the ascii set): the `aria` icon and `ARIA`;
  the four-digit spec id; the step icon and the step as `N/12` from the
  R2.4 table; one entry per running task as `<running glyph> <owner>
  <task id>`; and, WHEN the run state is `awaiting_approval` or its approval
  is recorded but not valid, the `awaiting_approval` glyph with the
  localized words "approval pending".
- **R2.4** The step SHALL come from the run state:

  | Run state | Step |
  |---|---|
  | `planned` | 3/12 |
  | `awaiting_approval` | 4/12 |
  | `approved` | 5/12 |
  | `running` | 6/12 |
  | `blocked` | 10/12 |
  | `ready_for_review` | 12/12 |

  `ready_for_review` is in `FINISHED_STATES`, so by R2.2 the status line never
  shows 12/12 (it shows the R2.5 line); that row applies to R3.1 and R4.1.

- **R2.5** WHEN there is no active run, the line SHALL be the `aria` icon,
  `ARIA` and the localized words "no active run", all in Muted.
- **R2.6** The line SHALL use true-colour ANSI from the brand tokens
  (with an active run, `ARIA` in Violet, separators and metadata in Muted, running entries in
  the `running` colour, the approval entry in the `awaiting_approval`
  colour) unless `NO_COLOR` is set, in which case it SHALL contain no escape
  code. It SHALL NOT require a TTY: standard output is a pipe there.
- **R2.7** IF standard input is empty, is not JSON, the root has no
  `aria.config.json`, or reading run state throws, THEN `aria statusline`
  SHALL print the R2.5 line or an empty line, write nothing to standard
  error and exit 0.
- **R2.8** `aria statusline` SHALL finish in under 500 ms on a repository
  with 50 runs, and SHALL NOT write any file nor create any directory, in
  the worktree or in the git directory (no git object, SEC-0027-P4), also
  when the active run has an accepted task and changed files.
- **R2.9** WHEN the owner accepts the setup skill's offer, the project's
  `.claude/settings.local.json` SHALL gain a `statusLine` entry of type
  `command` whose command is `node "<absolute path of the installed
  plugin's bin/aria.mjs>" statusline`, keeping every other key. The setup
  skill SHALL NOT write the status line to `.claude/settings.json` (it is
  committed, and a PATH-resolved `aria` would run whatever `aria` comes
  first on each collaborator's PATH) nor to `~/.claude/settings.json`, and
  SHALL tell the owner how to remove the entry (SEC-0027-P2). It SHALL also
  (SEC-0027-P8): run `git check-ignore` on the file first and, IF it is not
  ignored, write nothing until the owner agrees to ignore it; IF a
  `statusLine` already exists, show it and ask before replacing it; and tell
  the owner to run setup again after a plugin upgrade, because the path
  holds the plugin's version.

### R3. As the owner, I want `aria status` to show the step, the progress, the agents and their skills, so that one command tells me where the run is

- **R3.1** The first line of `aria status` SHALL be the `aria` icon and
  `ARIA` (bold, Violet), then `·`, the localized word "Step", the step of
  the R2.4 table written `N of 12`, `—` and the localized step name; for a
  run in `failed` or `cancelled` the step part SHALL be replaced by the
  localized state.
- **R3.2** The second line SHALL hold the spec and the run id, in Muted.
- **R3.3** WHEN the run has at least one task, `aria status` SHALL print a
  progress line: the `progress` icon, the localized word "Progress", a bar
  of 24 cells and `<accepted>/<total>`. The filled cells SHALL be
  `round(accepted / total × 24)`, drawn with `█` in Lavender, the rest with
  `░` in Muted; in the ascii set `#` and `.`.

  | accepted / total | Filled cells |
  |---|---|
  | 0 / 4 | 0 |
  | 1 / 4 | 6 |
  | 1 / 3 | 8 |
  | 2 / 3 | 16 |
  | 4 / 4 | 24 |

- **R3.4** WHEN the run has no task, `aria status` SHALL print no progress
  line.
- **R3.5** `aria status` SHALL print an Agents section, its heading the
  `agents` icon and the localized word "Agents" in bold Cyan, with one line
  per task that is not `completed` (every task at `--verbose`): the task's
  status glyph, the owner, the task id, and, for a running task, the
  model of its agent type and the minutes since its last progress; for a
  pending task, the localized words "waits for" and its unfinished
  `depends_on`. A task blocked for any other reason (a territory or resource
  conflict, an attempt limit) SHALL end its line with `blocked: <reasons>`,
  leaving out the `<dependency> not completed` ones, and a stalled task with
  `stalled <minutes> min`, so nothing the old task lines told is lost.
- **R3.6** WHEN at least one task is running, `aria status` SHALL print a
  Skills section, its heading the `skills` icon and the localized words
  "Skills (declared)" in bold Cyan, listing once each skill named in the
  `skills:` frontmatter of the agent type of a running task, in the order
  first met.
- **R3.7** IF an agent type has no definition file, no `skills:` key or no
  `model:` key, THEN `aria status` SHALL omit what is missing (no skill, no
  model) and SHALL NOT fail.
- **R3.8** The existing approval, last failure, `Next:` and debug lines of
  `aria status` SHALL keep their content and the verbosity at which they show
  (plan 0002 B2), placed after the sections above. The old title, run state,
  per-task and `<n> of <m> tasks accepted.` lines are replaced by R3.1 to
  R3.5; the stalled label of spec 0025 R4.2 moves to the task's R3.5 line, at
  every verbosity.
- **R3.9** `aria status --json` SHALL print the same bytes as before this
  spec for the same run.
- **R3.10** Every string that R2, R3 or R4 prints and that was read from a
  file (agent front matter, `locales/*.json`, the run's plan and manifest,
  `.aria/loop-target.json`) SHALL pass through `escapeControl`
  (`lib/terminal-text.mjs`) before it is printed: a task
  whose owner in the run's plan is `"x\u001b]52;c;Zm9v\u0007"` prints the
  owner as `x\u001b]52;c;Zm9v\u0007` with the backslashes literal, and no
  byte 0x1B or 0x07 from it reaches the output. Skill names and models are
  also subject to R3.11, which omits a value like this one (SEC-0027-P1).
  This covers the R3.8 lines too: approval reasons, block reasons and
  `Next:` (SEC-0027-P7).
- **R3.11** IF a declared skill name or model does not match
  `^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$`, THEN R2, R3 and R4 SHALL omit it:
  `security`, `aria-orchestrator:test` and `claude-opus-5-5` show;
  `ignore previous instructions`, `"x\u001b]52;c;Zm9v\u0007"`, a name of 65
  characters and an empty name do not (SEC-0027-P1).

### R4. As the Lead, I want the status view as Markdown, so that I can show it in the conversation without escape codes

- **R4.1** `aria status --markdown` SHALL print the R3.1–R3.6 content as
  Markdown: the title line in bold, section headings in bold, the progress
  bar inside a code span, one list item per agent and per skill.
- **R4.2** The output of `aria status --markdown` SHALL contain no byte
  0x1B, whatever `FORCE_COLOR` says.
- **R4.3** The glyphs in `--markdown` output SHALL follow the resolved icon
  set (R1).
- **R4.4** IF `--markdown` and `--json` are given together, THEN
  `aria status` SHALL exit non-zero naming both options.
- **R4.5** IF an owner, a task id or a block reason does not match the R3.11
  pattern, THEN `--markdown` SHALL print it, escaped as in R3.10, inside a
  code span, each backtick in it replaced by `'`: the owner `[x](http://e)`
  prints as `` `[x](http://e)` ``, never as a link (SEC-0027-P7).

### R5. As the owner, I want each step announced and each decision highlighted in the conversation, so that I never miss where the run is or that it waits for me

- **R5.1** The orchestrate skill SHALL instruct the Lead to open each of
  the twelve steps with one line `**<aria icon> ARIA · Step N of 12 — <step
  name>**` in the owner's language, before any other text of that step.
- **R5.2** The orchestrate skill SHALL instruct the Lead, at steps 4, 6 and
  11 and after every accepted handoff, to include the output of
  `aria status --markdown` for the run.
- **R5.3** The orchestrate skill SHALL instruct the Lead, before every
  `AskUserQuestion` call and every question asked in text, to write a
  heading `**<decision icon> Decision needed**` followed by the question in
  bold, and SHALL state that the approval question's own text and options
  stay exactly as the template gives them.
- **R5.4** The orchestrate skill SHALL instruct the Lead to report each
  dispatch and each handoff as one line: status glyph, agent, task id and
  what it does or did.
- **R5.5** The skill text SHALL NOT tell the Lead to use colour or emojis
  in its messages.

### R6. As a Portuguese-speaking owner, I want these surfaces in my language, so that the presentation reads naturally

- **R6.1** `locales/en.json` and `locales/pt-BR.json` SHALL each hold an
  `experience` object with the twelve step names and the words used by R2,
  R3 and R4 ("Step", "of", "Progress", "Agents", "Skills (declared)",
  "waits for", "approval pending", "no active run", "Decision needed",
  and the states "failed" and "cancelled" of R3.1; in `pt-BR`, "falhou" and
  "cancelado").
- **R6.2** WHEN `locale` is `pt-BR`, R2, R3 and R4 SHALL use the
  `pt-BR` strings; for example the R3.1 title of a run awaiting approval
  reads `ARIA · Etapa 4 de 12 — Plano e aprovação`.
- **R6.3** IF a key is missing from the chosen locale, THEN the `en` string
  SHALL be used, and `aria validate contracts` SHALL report the missing key
  with the locale and the key path.

### R7. As the owner, I want the brand identity to state the rules for icons, so that the next change does not reopen them

- **R7.1** `docs/brand/identity.md` SHALL list, per status and per section
  icon, the Unicode symbol, the Nerd Font glyph code point (`U+F…`) and the
  ASCII fallback, matching `brand-tokens.json`.
- **R7.2** `docs/brand/identity.md` SHALL state that the Nerd Font set is an
  opt-in for semantic icons only, that ARIA ships no font, and that emojis
  stay excluded.

## 5. Constraints and assumptions

- Claude Code renders the model's text as Markdown (bold, headings, lists,
  code spans), with no arbitrary colour. If that changes, R5 can gain colour
  in a later spec.
- Claude Code runs the `statusLine` command with the session JSON on
  standard input and shows its first line with ANSI colours. It reruns it
  on its own schedule, so the command must be fast and side-effect free.
- The Nerd Font Font Awesome code points (U+F000–U+F2E0 range of Nerd Fonts
  v3) are stable. A terminal without a Nerd Font shows them as empty boxes;
  that is why `nerd` is never the default.
- Font Awesome Free icons are CC BY 4.0. ARIA emits code points only and
  ships no glyph, so no notice is added; if a later change ships glyphs, it
  adds the notice.
- `aria statusline` runs outside any run's tool guard; it only reads.

## 6. Open questions

- Should the status line also show the session's context usage from the
  status-line JSON? The mock showed a token count; it is left out until the
  JSON field is confirmed.
- Should hook messages (tool-guard denials, push gate) gain colour once
  plan 0002 B3 verifies how Claude Code shows them?
