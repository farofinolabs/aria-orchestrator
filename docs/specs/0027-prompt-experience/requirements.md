# Requirements: prompt experience (progress, agents, skills, icons and colour)

**Spec ID:** 0027
**Status:** Draft (reopened 2026-12-30 at the owner's request, before the 3.0.0 release: R8 to R12 are new and R1, R2, R3, R5 and R6 change where they say "amended"). The first part, R1 to R7 as first written, is implemented (run 20261226T022852Z-b92a70, commits f1e6105, 8c3723e, a7da26f, 1598bf4, d1005f6, b82745c, 485c3bf, and the fixes 1ed3364 and 25f53d6).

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

**Amendment (2026-12-30).** Trying the release, the owner found the
conversation still plain: every message and every finished background command
opens with the same bullet, lists have no icon, and the other `aria` commands
print bare text. A prototype showed that a Claude Code hooks module can redraw
those rows in colour, which section 3 had ruled out as impossible. The owner
approved the visual ([`mock-rows.png`](mock-rows.png)), and asked for it in this spec and in 3.0.0.

## 2. Goals

- Every message, list item, tool row and background notice of a session in an
  ARIA project opens with an icon in the colour of its meaning (R8, R9).
- `aria status` lists what happened last in the run, with times (R10).
- Every `aria` command run by the owner in a terminal has icons and colour,
  and prints the same bytes as before to anything else (R11).
- Every icon has a colour; grey means only "not started" or "skipped" (R12).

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

- Colour written by the Lead. The Lead writes plain marks (R9); the hooks
  module draws them (R8). No escape code is ever put in a message.
- Redrawing the options of a question, or changing the text of any question or
  option. Claude Code draws them, and an approval must read word for word.
- Changing what the model reads or what is stored: R8 changes drawing only.
- Rows on the desktop, VS Code and mobile surfaces. R8 is for the terminal.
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
  each holding `symbol`, `nerd` and `ascii`. Amended: `icon` SHALL also
  define `activity`, `message`, `terminal`, `file`, `search`, `agent` and
  `web`; every entry of `icon` SHALL have a `color` that names an entry of
  `color` or `status`, and non-empty `symbol`, `nerd` and `ascii` (only
  `aria` keeps an empty `ascii`); and `icon.aria.nerd` SHALL be `◆`, the
  brand's own mark, instead of the bolt.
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
  Amended: the line starts with the R8 mark of the status (R9.5), and the
  skill no longer names the glyph of the owner's icon set there.
- **R5.5** The skill text SHALL NOT tell the Lead to use colour or emojis
  in its messages.

### R6. As a Portuguese-speaking owner, I want these surfaces in my language, so that the presentation reads naturally

- **R6.1** `locales/en.json` and `locales/pt-BR.json` SHALL each hold an
  `experience` object with the twelve step names and the words used by R2,
  R3 and R4 ("Step", "of", "Progress", "Agents", "Skills (declared)",
  "waits for", "approval pending", "no active run", "Decision needed",
  and the states "failed" and "cancelled" of R3.1; in `pt-BR`, "falhou" and
  "cancelado").
  Amended: `experience.words` SHALL also hold the words of R8, R10 and R11
  ("completed", "stopped", "exit code", "question", "questions", "Activity",
  "accepted", "refused", "in progress", "can start", "awaiting approval" and
  the names of the R8.10 groups).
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
  Amended: the `aria` row gives `◆` (`U+25C6`) as its Nerd Font glyph, and
  the table also gives each section icon's colour.
- **R7.2** `docs/brand/identity.md` SHALL state that the Nerd Font set is an
  opt-in for semantic icons only, that ARIA ships no font, and that emojis
  stay excluded.

### R8. As the owner, I want every row of the conversation to open with an icon that says what it is, so that I can follow a session at a glance

"Mark" is the first character of a message or of a list item, followed by one
space. "Rows" are drawn by a Claude Code hooks module of the plugin.

| Mark | Meaning | Icon | Colour |
|---|---|---|---|
| `◎` | looking, checking | `icon.search` | Cyan |
| `✓` | done, and seen to pass | `status.success` | success |
| `✗` | failed | `status.error` | error |
| `→` | started, dispatched | `status.running` | running |
| `○` | not started | `status.pending` | pending |
| `!` | needs attention | `status.warning` | warning |
| `?` | the owner decides | `icon.decision` | warning |

- **R8.1** The module SHALL change a row only WHEN the surface is `terminal`
  and the session's directory holds an `aria.config.json`; every other row
  SHALL be drawn by Claude Code as if the module were not there.
- **R8.2** WHEN a message starts with a mark, its row SHALL open with the
  mark's icon in the resolved icon set and in its colour, followed by the
  message without the mark. A message that starts with `**◆ ARIA` SHALL open
  with `◆` in Violet, and its title keeps every other character.
- **R8.3** WHEN the message that opens a reply has no mark, its row SHALL open
  with `icon.message` in its colour, and its text SHALL be complete.
- **R8.4** WHEN a list item starts with a mark, or with `[ ]` or `[x]`, it
  SHALL open with that icon (`[ ]` is `○`, `[x]` is `✓`). Any other bulleted
  item SHALL open with `•` in Lavender, and any other numbered item with its
  own number in bold Cyan. Nesting SHALL be kept.
- **R8.5** Text inside a code fence, a table or a heading SHALL reach Claude
  Code's Markdown unchanged, also when a line in it looks like a list item or
  starts with a mark; and no character of a message other than a mark, a
  checkbox or a list bullet SHALL be left out.
- **R8.6** WHEN a background command or an agent ends, its row SHALL open with
  the icon of `success` (`completed`), `error` (`failed`) or `skipped`
  (`killed`), then its name in bold and, in Muted, the localized state, the
  exit code when it is not 0, and the duration when Claude Code gives one:
  under 60 s in seconds (59 s is `59 s`), from 60 s in whole minutes, rounded
  (60 s is `1 min`, 89 s is `1 min`, 90 s is `2 min`). The name and the
  exit code SHALL be read from the end of the sentence, so a name that holds
  `" completed (exit code 0)` shows in full and changes nothing else
  (SEC-0027-P15).
- **R8.7** IF a notice has another form or another status, its sentence and its
  status disagree, or the view draws the row in full (`isExpanded`), THEN
  Claude Code SHALL draw it.
- **R8.8** WHEN a question dialog opens, a line with the decision icon, the
  localized "Decision needed" and the number of questions SHALL show above it.
  The module SHALL pass the dialog's props on unchanged and SHALL NOT read the
  question's text.
- **R8.9** The row of a call of `Bash`, `Read`, `Write`, `Edit`, `Glob`,
  `Grep`, `Agent`, `WebFetch` or `WebSearch` SHALL open with the icon of its
  kind (`terminal`, `file`, `search`, `agent` or `web`), in the colour of its
  state (running, success, error, or skipped when interrupted), then the tool's
  name in bold and its command, path, pattern, description or address: the
  first line, and `(+N lines)` when there are more, so a longer command never
  looks complete. Any other tool, and a row drawn in full, SHALL be drawn by
  Claude Code.
- **R8.10** WHEN a finished group holds only calls (`isCallsOnly`) and is not
  drawn in full, its row SHALL open with the icon of its first call's kind and
  count the calls by kind. Any other group SHALL be drawn by Claude Code.
- **R8.11** The icon set SHALL follow R1.2 and R1.4 and the words R6; IF the
  config, the tokens or the locale cannot be read, or `locale` is not one ARIA
  ships (`en`, `pt-BR`), THEN Claude Code SHALL draw every row: `../../x` is
  never made part of a path (SEC-0027-P13). The tokens and the locales SHALL be
  read only from the plugin's own directory (`plugin.root`), and only
  `aria.config.json` from the project: files at the same paths in the project
  change nothing (SEC-0027-P21).
- **R8.12** IF anything in the module throws, THEN Claude Code SHALL draw that
  row and no other row, tool call or prompt SHALL be affected.
- **R8.13** The module SHALL hook only `ui.render`, and SHALL call nothing of
  `$` but `ui.resolve`, `fs.read`, `env.get` and `session.cwd`, and read no
  value of it but `plugin.root`: it cannot
  allow, deny or change a tool call, a prompt or an approval. This holds for
  every file the module loads (SEC-0027-P12).
- **R8.14** The `hooks` object of `hooks/hooks.json` SHALL stay the same, byte
  for byte once parsed and printed, so a Claude Code that does not know
  `modules` runs every guard as before, and so does one where the module does
  not load (SEC-0027-P10).
- **R8.15** Text from a tool's input, a notice or an agent's name SHALL be drawn
  with its control characters escaped (R3.10).
- **R8.16** WHILE the environment has `ARIA_ROWS=off`, Claude Code SHALL draw
  every row, and every ARIA hook SHALL run as before. Any other value, or none,
  leaves the rows on. It is the only switch the README gives for the rows, next
  to a warning that `disableAllHooks` and disabling the plugin also turn off
  ARIA's guards (SEC-0027-P19).

### R9. As the owner, I want the skills to mark and lay out what they tell me, so that a result reads as a short list and not as prose

- **R9.1** The plugin SHALL have one presentation guide,
  `templates/presentation.md`, with the R8 table of marks and the form of a
  result: a title line `**◆ ARIA · <what> — <detail>**`, one marked item per
  thing done, changed or left alone, notes in a table, and one line with the
  next step.
- **R9.2** The skills `orchestrate`, `setup`, `release`, `retro`, `cleanup` and
  `follow-run` SHALL tell the reader to follow that guide in every message to
  the owner, starting each message with a mark or the title line. They SHALL
  name it as the plugin's own file, by its path from the skill's base
  directory, and say that a file of that name in the project is not the guide
  (SEC-0027-P17).
- **R9.3** The guide SHALL say that `✓` is only for something seen to pass, and
  that what was not checked is never marked `✓`.
- **R9.4** The guide SHALL say that the approval question, and the text a
  command prints for the owner to read word for word, are never marked,
  reformatted or translated.
- **R9.5** The line of each dispatch and handoff (R5.4) SHALL start with the
  mark, not with the glyph of the owner's icon set, which R8 draws.

### R10. As the owner, I want to see what happened last in a run, so that I know what the agents did while I was away

- **R10.1** WHEN the run has started a task, `aria status`, in text and with
  `--markdown`, SHALL print an Activity section with its last 6 attempts,
  oldest first: the local time `HH:MM` of its last event, the glyph of its
  state, the task id, the owner, the localized state (accepted, refused, in
  progress) and its duration by the R8.6 rule. With 6 attempts it shows 6;
  with 7 it leaves out the oldest.
- **R10.2** The section SHALL come from the run's recorded events only
  (`task_started`, `task_completed`, `task_failed`), one line per task and
  attempt. A line of the file that cannot be read, or an event with no valid
  date, SHALL be left out without failing.
- **R10.3** IF the run has started no task, or its events cannot be read, THEN
  `aria status` SHALL print no Activity section.
- **R10.4** `aria status --json` SHALL NOT change (R3.9).
- **R10.5** Every string of the section SHALL follow R3.10, and with
  `--markdown` R4.5 (SEC-0027-P11).

### R11. As the owner, I want every `aria` command to have icons and colour in my terminal, so that I find the result without reading every line

- **R11.1** WHEN standard output is not a terminal, or `--json` is given,
  every command but `status` and `statusline` SHALL print the same bytes as
  before this amendment, whatever `FORCE_COLOR` and `ARIA_ICONS` say.
- **R11.2** WHEN standard output is a terminal, those commands SHALL open a
  `pass`, `fail`, `failed`, `warn` or `info` line with that status's glyph in
  its colour, a task's line with the glyph of its state, and the last line of
  a result with the glyph of success or error. Text ARIA only quotes (the
  output of a check, of `aria run qa drive`, and release notes) SHALL get no
  glyph and no colour: an app that prints `  pass  login works` never gets
  ARIA's check mark (SEC-0027-P14).
- **R11.3** With the glyphs and escape codes taken out, the terminal output
  SHALL hold every word of the plain output, in the same order, except as R11.4
  says.
- **R11.4** WHEN standard output is a terminal, `aria run ready` SHALL print
  each pending task as "can start" when it can be dispatched once the plan is
  approved, or "waits for" and its unfinished dependencies, in the owner's
  language, and any other block reason in full, all of it by R3.10
  (SEC-0027-P11).
- **R11.5** The lines of `aria run plan` and of `aria release plan` with an
  approval question SHALL be the same bytes in a terminal as in a pipe.
- **R11.6** With `NO_COLOR` in a terminal, the glyphs SHALL show and no escape
  code SHALL.
- **R11.7** `aria --help` SHALL NOT change.

### R12. As the owner, I want every icon to have a colour, so that grey always means the same thing

- **R12.1** In `aria status` and `aria statusline`, every section icon and the
  step icon SHALL be drawn in its token's `color`: Lavender for `progress`,
  Cyan for `step`, `agents`, `skills` and `activity`.
- **R12.2** Muted SHALL be an icon's colour only for `pending`, `skipped` and a
  message with no mark. Amends R2.5: with no active run, `◆` and `ARIA` are
  in Violet and the words in Muted.

### R13. As the owner, I want the fixtures of the release gate tests built without the copy that failed, so that a release is not stopped by issue #143

Added at the owner's request on 2026-12-31. The failure was seen once and never
reproduced, and its cause is not known.

- **R13.1** `buildTemplate` in `test/release-gate.test.mjs` and in
  `test/release-gate-review.test.mjs` SHALL move the workspace that
  `createWorkspace()` made into its place, and SHALL NOT copy it.
- **R13.2** Both files SHALL keep every test and every assertion, with no skip
  and no retry.
- **R13.3** The pull request SHALL say that the step that failed is gone, that
  the cause is not proven, and that `project()` still copies repositories. It
  SHALL NOT close #143 by itself.

### R14. As a reader of aria-orchestrator.dev, I want to see how ARIA runs and what its icons mean, so that I understand a run before I start one

Added at the owner's request on 2026-12-31. English only, like the other pages
under Docs; the cards that lead to them are in the three languages of the site.

- **R14.1** The site SHALL have a page `/how-aria-runs/` with a flowchart from
  the intent to the release: the twelve steps in order, who acts at each one,
  the way back of a refused task, and the points where only the owner decides
  (the click on the plan, and the merge).
- **R14.2** The flowchart SHALL be a drawing with one lane for each actor, made
  of real text in the page (inline SVG, no image file and no script), followed by
  the same steps as a list. Both SHALL name who acts in words, not by colour
  alone.
- **R14.3** The site SHALL have a page `/interface/` that says what each icon and
  colour means, shows the run view, and says how to change the icons and how to
  turn the rows off without turning off the guards (R8.16).
- **R14.4** The icon table of `/interface/` SHALL be built from
  `assets/brand/brand-tokens.json`. IF an icon has no meaning in
  `site/content/icons.json`, or a meaning has no icon, THEN the build SHALL
  fail and name it.
- **R14.5** `/agentic-sdlc/` SHALL link to `/how-aria-runs/`, and the Docs
  navigation, the cards and the footer SHALL list both pages.
- **R14.6** The pages SHALL say only what the 3.0.0 code does. The Lead compares
  them with the finished code before the pull request is marked ready.

## 5. Constraints and assumptions

- R8 needs a Claude Code with hooks modules. The prototype ran on 2.1.358.
  On 2026-12-30 a probe plugin with command hooks was started on 2.1.358 and on
  2.1.100 with no module, a good one, one with a syntax error and one whose
  `register` throws: its command hooks ran in all eight cases, and 2.1.100
  ignored the module. The first version that draws the rows is not known.
- Claude Code gives a finished background task's name inside a sentence
  (`Background command "…" completed (exit code 0)`). If that sentence changes,
  R8.7 applies and the plain row shows.
- A session opened in a subfolder of the project draws plain rows, as R2.1
  already gives it an empty status line.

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
