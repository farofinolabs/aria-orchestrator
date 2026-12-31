# Design: prompt experience (progress, agents, skills, icons and colour)

**Spec ID:** 0027
**Status:** Draft (reopened 2026-12-30 at the owner's request, before the 3.0.0 release: R8 to R12 are new and R1, R2, R3, R5 and R6 change where they say "amended"). The first part, R1 to R7 as first written, is implemented (run 20261226T022852Z-b92a70, commits f1e6105, 8c3723e, a7da26f, 1598bf4, d1005f6, b82745c, 485c3bf, and the fixes 1ed3364 and 25f53d6).

## 1. Approach

Presentation only, on top of plan 0002 B2 (`lib/experience/`): no run state
changes, no new state file, no AI call. Every value `aria status` shows comes from the
same summary `aria status` already reads (`summaryCommand` in
`lib/run-controller.mjs`), plus three read-only lookups: the run's plan
contract (`runContract`, for each task's `depends_on`, R3.5), the agent
definition files (model and declared skills, R3.5, R3.6) and
`.aria/loop-target.json` (R2.2). `summaryCommand` itself does not change, so
`--json` keeps its bytes (R3.9).

Four surfaces, one renderer:

```text
                       ┌──────────────────────────────┐
 summary (see below) ─▶│ lib/experience/run-view.mjs   │  data only: step, progress,
 agent .md frontmatter▶│ buildRunView(summary, ctx)    │  agents, skills, approval
                       └──────────────┬───────────────┘
              ┌───────────────────────┼────────────────────────┐
              ▼                       ▼                        ▼
   renderRunStatus (ANSI)   renderRunMarkdown (no ESC)   renderStatusLine (ANSI, 1 line)
   aria status  (R3)        aria status --markdown (R4)  aria statusline  (R2)
                                      │
                                      ▼
                     the Lead pastes it in the conversation (R5)
```

- **Icon set (R1).** `createTheme` gains an `icons` argument resolved by a
  new `resolveIconSet({ config, env, terminal })`: `ARIA_ICONS` when valid,
  else `display.icons`, else `unicode`; then `ascii` whenever
  `terminal.unicode` is false (R1.5). `theme.symbol(name)` reads `symbol`,
  `nerd` or `ascii` from the token; a new `theme.icon(key)` reads the
  `icon` object (R1.1, R1.6). The existing `unicode` flag keeps its meaning,
  so callers that do not pass `icons` behave as today.
- **Run view (R2.4, R3).** `buildRunView` returns
  `{ step, stepName, spec, runId, progress: { accepted, total, filled },
  agents: [...], skills: [...], approvalPending }`. The step table of R2.4
  is one constant, `RUN_STATE_STEP`, shared by all three renderers.
  `filled = Math.round(accepted / total * 24)` (R3.3).
- **Agent lookup (R3.5–R3.7).** `agentTypeFor` already resolves a project
  `.claude/agents/<owner>.md` or a plugin `agents/<owner>.md`. A new
  `readAgentFrontmatter(path)` parses only the YAML front matter keys
  `model` and `skills` (a scalar and a list; the agent files use no other
  YAML shape), returns `{}` on any error, and never throws (R3.7).
- **Status line (R2).** `aria statusline` is a new command in
  `bin/aria.mjs`. It reads stdin with a 200 ms cap, parses it in a
  `try`, resolves the root, loads the config with the same loader as every
  command, picks the active run (R2.2: loop target, else newest unfinished by
  run id, which starts with the UTC instant), builds the view and prints one
  line. The whole body sits in one `try`; the `catch` prints the R2.5 line
  (or `""` when even the config is unreadable) and exits 0 (R2.7). Colour
  is decided by `NO_COLOR` alone, not by `detectTerminal`'s TTY test,
  because stdout is a pipe there (R2.6). The Unicode decision still comes
  from `detectTerminal` (R1.5).
- **Status line reads (R2.8, SEC-0027-P4).** It never calls
  `summaryCommand` or `readyCommand`: with an accepted task they snapshot
  the tree, which writes git objects. `status-line.mjs` builds the small
  summary `buildRunView` needs from `readManifest`, `runContract` (owner
  and task ids), `approvalStatus` and a plain read of
  `.aria/runs/<id>/tasks/<task>.json` for each `state`; the controller's
  own task-state reader creates the `tasks` directory, so it is not used. A
  missing or unreadable task file counts as `pending`.
- **Untrusted text (R3.10, R3.11).** The view builder is the one place that
  reads file-derived strings, so it escapes them there with `escapeControl`
  and drops skill and model names outside the R3.11 pattern; the three
  renderers only add glyphs and ANSI of their own around already-safe text.
  The pattern also keeps arbitrary prose from a repository's agent files out
  of the Markdown the Lead pastes into the conversation. Approval reasons,
  block reasons and `next` are view fields too, so the R3.8 lines print the
  escaped copy. `renderRunMarkdown` puts an owner, task id or reason outside
  the pattern in a code span (R4.5, SEC-0027-P7).
- **Markdown (R4).** `renderRunMarkdown` builds strings from the view with
  the theme created with `color: false`, so no path can emit ESC (R4.2).
- **Locale (R6).** `lib/experience/strings.mjs` loads
  `locales/<locale>.json` `experience`, falls back key by key to `en`
  (R6.3). `aria validate contracts` gains one check comparing every key path
  of `en.experience` with each other locale.
- **Skills and identity (R5, R7).** Text only: the orchestrate skill gains a
  short "Presentation" section; the setup skill gains the status-line offer
  (R2.9); `docs/brand/identity.md` gains the icon table and the opt-in rule.

### Amendment: rows, activity and commands (R8 to R12)

- **Rows (R8).** `hooks/conversation-rows.mjs` is a Claude Code hooks module,
  named by a `modules` key next to `hooks` in `hooks/hooks.json`. It is plain
  JavaScript that builds its tree with the global `h`, so it needs no compiler
  and no dependency, and `node --test` loads it with a stub of `h`, `on` and
  `$`. It draws `AssistantMessage`, `UserMessage` (task notices only),
  `AskUserQuestion`, `ToolUse` and `ToolGroup`.
- **Pure part.** `hooks/conversation-blocks.mjs` splits a message into Markdown
  and list items, reads marks and notices, and formats durations. It touches no
  `$`, so R8.4 to R8.7 are tested without Claude Code.
- **One source for icons.** The module reads `assets/brand/brand-tokens.json`,
  `locales/<locale>.json` and the project's `aria.config.json` with `$.fs.read`,
  once per session directory. The first two are read under `$.plugin.root`,
  because `$.fs.read` takes a relative path from the project (SEC-0027-P21).
  It holds no copy of an icon, a colour or a word.
- **Off switch (R8.16).** `ARIA_ROWS=off`, read with `$.env.get`. A key of
  `aria.config.json` was rejected: an older installed plugin refuses a config
  key it does not know.
- **Isolation (R8.12, R8.13).** Each hook ends in `.catch` with `next(e)`. The
  guards stay command hooks, in processes of their own: a broken module cannot
  reach them. A test reads both files for any other event, any other `$` call,
  an alias of `$` or an import other than `./conversation-blocks.mjs`.
- **Activity (R10).** `lib/experience/activity.mjs` reads `events.jsonl` of the
  run and pairs starts with ends by task and attempt. `buildRunView` adds it to
  the view; the status line asks for a view without it (R2.8).
- **Commands (R11).** `lib/experience/command-output.mjs` decorates finished
  lines at the one point where `bin/aria.mjs` prints them, only when standard
  output is a terminal and never for `--json`. The renderers keep producing the
  plain lines, so what a pipe gets cannot change, and R11.3 holds by
  construction. A renderer wraps the lines it only quotes, and the approval
  lines, so that they pass undecorated (R11.2, R11.5): the text of a line never
  decides whether ARIA vouches for it. `run ready` alone gets a terminal
  renderer of its own.

## 2. Interfaces and data

Amendment:

| File | Change | Owner |
|---|---|---|
| `assets/brand/brand-tokens.json` | `icon.*.color`, seven icons, `icon.aria.nerd` (R1.1) | `lead` |
| `locales/*.json` | the new words (R6.1) | `content` |
| `lib/experience/activity.mjs` | new (R10) | `engine` |
| `lib/experience/run-view.mjs`, `run-status.mjs`, `run-markdown.mjs`, `status-line.mjs`, `terminal.mjs` | Activity, icon colours (R10, R12) | `engine` |
| `lib/experience/command-output.mjs`, `bin/aria.mjs` | terminal output of the commands (R11) | `engine` |
| `hooks/conversation-rows.mjs`, `hooks/conversation-blocks.mjs`, `hooks/hooks.json` | the rows (R8) | `engine` |
| `templates/presentation.md`, six skills, `docs/brand/identity.md`, `README.md` | guide, marks, icon table (R9) | `content` |

| Icon | Unicode | Nerd | ASCII | Colour |
|---|---|---|---|---|
| `aria` | ◆ | ◆ | (none) | violet |
| `step` | ◆ | U+F0AE | `>>` | cyan |
| `progress` | ≡ | U+F080 | `%` | lavender |
| `agents` | ◉ | U+F0C0 | `@` | cyan |
| `skills` | ◈ | U+F0AD | `+` | cyan |
| `decision` | ◆ | U+F059 | `[?]` | warning |
| `activity` | ◌ | U+F017 | `~` | cyan |
| `message` | • | U+F075 | `-` | muted |
| `terminal` | ❯ | U+F120 | `$` | cyan |
| `file` | ◇ | U+F15B | `=` | cyan |
| `search` | ◎ | U+F002 | `/` | cyan |
| `agent` | ◉ | U+F0C0 | `@` | cyan |
| `web` | ◈ | U+F0AC | `^` | cyan |

Every Unicode symbol here is in Menlo, Meslo and JetBrains Mono.

First part:

| File | Change | Owner |
|---|---|---|
| `assets/brand/brand-tokens.json` | `status.*.nerd`; new `icon` object (R1.1) | `lead` |
| `schema/aria.config.schema.json` | optional `display.icons` enum (R1.2) | `engine` |
| `lib/config.mjs` | `display` in the root keys; validation message (R1.3) | `engine` |
| `lib/experience/terminal.mjs` | `resolveIconSet`, `theme.icon`, `icons` arg (R1) | `engine` |
| `lib/experience/run-view.mjs` | new: `buildRunView`, `RUN_STATE_STEP`, `readAgentFrontmatter` | `engine` |
| `lib/experience/run-status.mjs` | sections and title (R3) | `engine` |
| `lib/experience/run-markdown.mjs` | new (R4) | `engine` |
| `lib/experience/status-line.mjs` | new (R2) | `engine` |
| `lib/experience/strings.mjs` | new (R6) | `engine` |
| `lib/contracts.mjs` | locale key check (R6.3) | `engine` |
| `bin/aria.mjs` | `statusline` command; `status --markdown` (R2, R4.4) | `engine` |
| `locales/en.json`, `locales/pt-BR.json` | `experience` object (R6.1) | `content` |
| `skills/orchestrate/SKILL.md` | Presentation section (R5) | `content` |
| `skills/setup/SKILL.md` | status-line offer (R2.9) | `content` |
| `docs/brand/identity.md`, `README.md`, `CHANGELOG.md` | icon table, commands, Unreleased entry (R7) | `content` |

### Tokens added (R1.1)

Nerd glyphs are the Font Awesome code points of Nerd Fonts v3, the ones in
the approved mock:

| Key | Unicode | Nerd (FA name, code point) | ASCII |
|---|---|---|---|
| status.success | ✓ | check, U+F00C | `[ok]` |
| status.warning | ! | warning, U+F071 | `[!]` |
| status.error | ✗ | times, U+F00D | `[x]` |
| status.info | i | info-circle, U+F05A | `[i]` |
| status.pending | ○ | circle-o, U+F10C | `[ ]` |
| status.running | → | play, U+F04B | `[>]` |
| status.awaiting_approval | ◆ | lock, U+F023 | `[?]` |
| status.skipped | – | minus, U+F068 | `[-]` |
| status.blocked | ■ | ban, U+F05E | `[#]` |
| icon.aria | ◆ | bolt, U+F0E7 | `ARIA` prefix only |
| icon.step | ◆ | tasks, U+F0AE | `>>` |
| icon.progress | (none) | bar-chart, U+F080 | (none) |
| icon.agents | (none) | users, U+F0C0 | (none) |
| icon.skills | (none) | wrench, U+F0AD | (none) |
| icon.decision | ◆ | question-circle, U+F059 | `[?]` |

"(none)" is the empty string: the Unicode set keeps headings bare, as in the
mock's option A. Existing `symbol` and `ascii` values do not change.

### Configuration (R1.2)

```json
{ "display": { "icons": "nerd" } }
```

### Status-line setting written by setup (R2.9)

```json
{ "statusLine": { "type": "command", "command": "node \"/abs/path/to/plugin/bin/aria.mjs\" statusline" } }
```

Written to `.claude/settings.local.json` (personal, not committed), so the
absolute path is the owner's own and no collaborator runs a PATH-resolved
`aria` (SEC-0027-P2).

The setup skill does not edit Claude Code settings today; T7 adds that
step for `.claude/settings.local.json` only: outside a running task, after
the owner's yes, merging the one key and keeping every other. The committed
`.claude/settings.json` (a control file) is never touched.

### Example outputs (unicode set, colour stripped)

```text
◆ ARIA · Step 4 of 12 — Plan and approval
  spec 0027-prompt-experience · run 20261225T1402Z-a1b2c3
  Progress  ██████░░░░░░░░░░░░░░░░░░  1/4
  Agents
  → test        T2  haiku · 1 min
  ○ engine      T4  waits for T2, T3
  Skills (declared)
  test
◆ approval needed · prefix 3f9a1c2b7d4e
Next: …
```

```text
◆ ARIA │ 0027 │ ◆ 4/12 │ → test T2 │ ◆ approval pending
```

## 3. Migrations and rollout

No stored data changes. The new config key is optional, so every existing
`aria.config.json` stays valid. The status line is opt-in per project;
removing the `statusLine` key undoes it. `--json` outputs are unchanged
(R3.9), so scripts reading them are unaffected.

## 4. Risks and alternatives considered

- **Font Awesome as the default (rejected).** Without a Nerd Font every icon
  is an empty box, and the brand already has symbols with an ASCII fallback.
  Opt-in keeps the default safe (R1.2).
- **Font Awesome AI agent tools (rejected for the terminal).** They target
  web projects (Kits, SVG, CSS); the terminal can only show code points
  through a Nerd Font. Left to a site spec.
- **Moving the fixture (R13).** `renameSync` takes one step where the copy took
  one for each file, and both directories are under the system's temporary
  directory. Leaving `.git` out of the copy was rejected: the review test uses
  that repository.
- **The flowchart as inline SVG and a list (R14).** The drawing shows the lanes
  and the ways back; the list reads well on a phone and in a screen reader.
  Neither adds a dependency. A Mermaid diagram would
  add one, or a script in the browser; an image could not be read or searched.
- **Windows path aliases in the tool guard (#107, left out).** It changes the
  guard's path rules, needs a decision on names with `:`, and has no Windows host
  to be tested on. It gets its own spec (owner, 2026-12-31).
- **Colour in the Lead's messages.** First judged impossible, because Markdown
  has none. A hooks module can redraw the row (R8), so the Lead writes a mark
  and never colour.
- **A separate plugin for the rows (rejected).** It would isolate them from the
  guards, but the owner would install and update two plugins. The guards are
  command hooks in their own processes, and R8.12 to R8.14 keep them apart.
- **Guessing a message's icon from its words (rejected).** It would put a `✓` on
  something that did not pass. No mark gives a neutral icon (R8.3).
- **Colouring the options of a question (rejected).** Claude Code draws them; a
  module can only change their text, which an approval must not allow.
- **A redrawn tool row hides something (risk).** The row shows one line; R8.9
  says how many more there are, and ctrl+o shows Claude Code's own row. The
  permission prompt is another component, which the module does not touch.
- **Claude Code changes its module API (risk).** Each hook falls back to the
  plain row (R8.12); the guards do not depend on it.
- **The step tracked in run state (rejected).** A new field would mean a
  schema change and a writer for each step. The R2.4 table derives a coarse
  step from the state that exists; the Lead's title line (R5.1) carries the
  exact step in the conversation.
- **Skills actually invoked (rejected).** There is no record of a
  subagent's skill calls; the section shows the declared skills and says so
  ("Skills (declared)").
- **A status line that writes the owner's global settings (rejected).**
  Plan 0002 B3 requires project-level, opt-in, reversible.
- **Statusline cost.** Claude Code reruns the command often. It reads at
  most the loop target, the run directory listing and one run's files, and
  writes nothing (R2.8).
- **Token shape test.** `test/brand.test.mjs` checks every status has
  `symbol` and `ascii`; the new `nerd` field and `icon` object must not
  break it. T2 extends it rather than T1 changing it.
- **Locales read by the approval template.** `lib/approval-template.mjs`
  reads only the `approval` key; adding `experience` leaves the question
  bytes unchanged. T2 pins the whole `approval` object of both locales in
  `test/question-hook.test.mjs`, which T3 runs (SEC-0027-P6).

## 5. Verification

Amendment:

| Requirement | Proof |
|---|---|
| R1.1, R6.1, R12 | `test/brand.test.mjs`, `test/display-settings.test.mjs`, `test/run-view.test.mjs`, `test/status-line.test.mjs` |
| R8.1 to R8.16 | `test/conversation-rows.test.mjs`, with a stub of the module API; R8.14 compares the `hooks` object with a literal |
| R8 in Claude Code | `claude plugin validate .`, and the owner's check in a real session |
| R9, R5.4 | `test/prompt-experience-text.test.mjs` |
| R10 | `test/run-activity.test.mjs`; R10.4 by T11's `differential` |
| R13 | both release gate test files pass; R13.3 in the pull request |
| R14.1 to R14.5 | `npm --prefix site test`: the steps in order and their actors, the icon table against the tokens, the links, the cards in three languages |
| R14.6 | the Lead's comparison with the finished code, at close-out |
| R11 | `test/command-output.test.mjs`; R11.1 by T12's `differential` against T16 |

First part:

| Requirement | Proof |
|---|---|
| R1.1 | `test/brand.test.mjs`: every status has a one-character PUA `nerd`; `icon` has the six keys with three fields |
| R1.2–R1.5 | `test/display-settings.test.mjs`: `resolveIconSet` over the R1 table rows; `aria validate config` with `display.icons: "big"` |
| R1.6, R1.7 | `test/run-view.test.mjs` and `test/status-line.test.mjs`: rendered `aria status` and `aria statusline` per set; `NO_COLOR=1` output has glyphs and no ESC |
| R2.1–R2.7 | `test/status-line.test.mjs`: `aria statusline` spawned with fixture runs and stdin variants; exit code 0 and empty stderr on bad input |
| R2.8 | 50 fixture runs; an accepted task with a pending dependent; elapsed under 500 ms; digest of the tree, `.git` included, unchanged |
| R2.9 | text check of `skills/setup/SKILL.md` (`.claude/settings.local.json`, absolute `node … bin/aria.mjs statusline`, never `.claude/settings.json` or the global file, removal instructions) |
| R3.1–R3.8 | `test/run-view.test.mjs` and the existing `test/status*.test.mjs` |
| R3.3 | the five rows of the R3.3 table |
| R3.9 | T5's `differential` against T2: `node test/helpers/status-json-sample.mjs` prints the same `<case><TAB><result>` lines |
| R3.10, R3.11 | `test/run-view.test.mjs` and `test/status-line.test.mjs`: a plan with the R3.10 owner, and an agent file with the R3.11 examples; no 0x1B or 0x07 from them in any of the three outputs |
| R4.5 | `test/run-view.test.mjs`: a link-shaped owner and one with a backtick print in a code span |
| R4.1–R4.4 | `aria status --markdown` with `FORCE_COLOR=1`: no 0x1B; `--markdown --json` exits non-zero |
| R5.1–R5.5 | text checks of `skills/orchestrate/SKILL.md`; `aria validate contracts` |
| R6.1–R6.3 | key parity test; a `pt-BR` config renders `Etapa 4 de 12 — Plano e aprovação`; a missing key falls back and is reported |
| R7.1, R7.2 | text check: every code point in identity.md equals the token |
