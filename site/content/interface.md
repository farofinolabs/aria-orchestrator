ARIA 3.0 gives each line an icon that says what it is, in a colour that says
how it went. The conversation, `aria status`, the status line and the other
`aria` commands all use the same set.

## At a glance

<pre class="demo"><code><i class="i-violet">◆</i> <b>ARIA · Step 6 of 12 — Handoffs</b>
  spec 0042-invoice-export · run 20270112T140210Z-3fa9c1
  <i class="i-lavender">≡</i> Progress  <i class="i-lavender">██████████████</i>░░░░░░░░░░  3/5
  <i class="i-cyan">◉</i> Agents
  <i class="i-running">→</i> backend   T4  sonnet · 2 min
  <i class="i-pending">○</i> frontend  T5  waits for T4
  <i class="i-cyan">◌</i> Activity
  14:05 <i class="i-success">✓</i> T2  test     accepted · 48 s
  14:09 <i class="i-error">✗</i> T3  backend  refused · 3 min
  14:14 <i class="i-success">✓</i> T3  backend  accepted · 4 min
  14:15 <i class="i-running">→</i> T4  backend  in progress · 2 min</code></pre>

This is `aria status`, with an invented run. The Activity section lists the
last six attempts, the oldest first.

## Colours

- **Green** passed, **red** failed, **yellow** needs you.
- **Lavender** is running now, or shows progress.
- **Cyan** names a kind of thing: a section, a file, a search, an agent.
- **Violet** is ARIA itself.
- **Grey** has not started, was skipped, or is a message with no mark.

A state also has its own shape, so it does not depend on colour alone.

## Every icon

<!-- icons -->

## In the conversation

In a project with an `aria.config.json`, rows of Claude Code in your terminal
open with an icon too:

- **Messages and lists.** The ARIA skills start a line with a mark, such as
  `✓` or `→`, and the row shows its icon in colour.
- **Commands and agents in the background.** When one ends, its row shows the
  result, the name, the exit code when it is not 0, and how long it took when
  Claude Code says so.
- **Tools.** Terminal, files, search, agents and web each have their icon, in
  the colour of the call's state.
- **Questions.** A line above the menu says that a decision is yours.

The rows only change how a line is drawn. They cannot approve, deny or change
anything, and if one cannot be drawn, Claude Code draws its own.

They need a Claude Code that supports hooks modules (seen on 2.1.358). An older
one shows its own rows, and ARIA's guards work the same.

## In the terminal

With 3.0, the other `aria` commands use the same icons. When their
standard output goes to a file or a pipe, or with `--json`, they print the same
text as before, so a script that reads them does not change.

`aria status` is the exception: its text is new in 3.0. A script should read
`aria status --json`.

`aria statusline` prints one line for Claude Code's status line.
[`/aria-orchestrator:setup`](/skills/#setup) can add it for you.

## Choose your icons

`display.icons` in `aria.config.json` picks a set for the project, and the
`ARIA_ICONS` environment variable overrides it for you:

```json
{ "display": { "icons": "nerd" } }
```

| Set | Use it when |
|---|---|
| `unicode` | The default. Works in most modern terminal fonts. |
| `nerd` | Your terminal already uses a Nerd Font. |
| `ascii` | Your terminal or log shows only plain characters. |

An ARIA older than 3.0 rejects the `display` key. Add it once everyone on the
project has 3.0.

## Turn it off

- `ARIA_ROWS=off` gives you back Claude Code's own rows. The guards stay on.
- `NO_COLOR=1` keeps the icons and removes the colour from the `aria` commands.

Do not use `disableAllHooks`, and do not disable the plugin, to change how rows
look: both also turn off ARIA's guards.
