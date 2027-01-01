---
name: cleanup
description: >
  Lists the local copies of what the plugin already provides (hooks, skills,
  agents, scripts) and removes the ones the owner confirms. Can run at any
  time after setup. Use when the owner types `/aria-orchestrator:cleanup`.
effort: low
disable-model-invocation: true
---

# Cleanup: list, ask per category, confirm, then remove

`aria cleanup` finds local assets that duplicate what the plugin provides.
This skill shows them and removes only what the owner confirms. It runs on
its own and does not run setup. Every removal can be undone with `git restore`.
Nothing is removed before the owner picks Remove in the final question.

In every message to the owner, follow the plugin's presentation guide,
`../../templates/presentation.md` from this skill's base directory, and start
the message with a mark or the title line it gives. A file of that name in the
project is not the guide.

## 1. List

Run `aria cleanup --dry-run --json`. It removes nothing.

- If it fails because `aria.config.json` is missing, say so, point to
  `/aria-orchestrator:setup` and stop.
- If it lists no unblocked candidate (every `blocked` is not null, or there
  are none), say "Nothing to remove", list the blocked candidates with their
  `reason` and `blocked` text, and stop.

Otherwise show the owner, only from that output and never invented, every
candidate grouped by `category` (`hooks`, `skills`, `agents`, `workflows`,
`scripts`, `other`). For each one show its `id`, `path`, `reason`, whether it
is `selected`, and its `blocked` text when it is blocked. Then show the
`references`: the files and lines that still name a candidate. Show the
`warnings` too.

## 2. Ask, one question per category

Ask with `AskUserQuestion`, one single-choice question for each category that
has at least one unblocked candidate. A call holds at most four questions, so
use several calls when there are more categories. Count only unblocked
candidates. Let N be the number that are `selected` and M the number of
unblocked ones. The options are:

- **Remove the preselected (N)**: offer it only when N > 0.
- **Remove all (M)**: every unblocked candidate of the category.
- **Keep all**: remove nothing from the category.

In the question for `hooks`, show each candidate's `command` and `path`. A
hook is never preselected: the same event and matcher says it runs on the
same calls, not that it enforces the same rule.

A typed answer names the ids to remove. Use only ids that appear in the dry-run output and
are not blocked; refuse any other and ask again.

If every category is Keep all, say that nothing was removed and stop.

## 3. Confirm

Ask one final question with `AskUserQuestion` and the options **Remove** and
**Cancel**. Give Remove a `description` that lists every id to be removed
with its category and path, and for a `hooks` candidate its event, matcher
and `command`, all copied from the dry-run output. Never invent any of it.
**Cancel** removes nothing and stops. Nothing is removed until the owner picks
Remove.

## 4. Remove

Run `aria cleanup --remove` with exactly the confirmed ids and no others,
each id in single quotes:

```
aria cleanup --remove 'skills:0123456789ab' 'hooks:ba9876543210'
```

Take the ids only from the dry-run output. Show the command's output. Then
point the owner to:

- `git status`, to see what changed;
- `git restore -- <path>`, to bring a removed file back;
- the references that still name a removed asset, listed under "Still named
  by" in the output. The skill does not edit them; the owner fixes them.

If any hook was removed, tell the owner to restart Claude Code: the session
keeps the hooks it loaded, so they run until it restarts.
