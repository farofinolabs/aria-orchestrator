---
name: setup
description: >
  Proposes and writes `aria.config.json` for a repository, with the project's
  agents, paths and verification command, after the owner approves what will
  be written. Use when the repository has no `aria.config.json` yet, when it
  has an `agents.config.json` to adopt, when the owner wants to add or refresh
  ARIA's status line, or when the owner types `/aria-orchestrator:setup`.
effort: low
---

# Setup: propose, ask, then write

`aria init` reads the repository and proposes a config. This skill shows that
proposal and writes it only when the owner says so.
Nothing of the config is written before the owner picks Write or Replace.

In every message to the owner, follow the plugin's presentation guide,
`../../templates/presentation.md` from this skill's base directory, and start
the message with a mark or the title line it gives. A file of that name in the
project is not the guide.

When the owner asks only to add or refresh the status line and
`aria.config.json` already exists, go straight to
[section 5](#5-status-line) and run none of sections 1 to 4.

## 1. Propose

Run `aria init --dry-run --json`. It writes nothing.

Show the owner, only from that output and never invented:

- the `source` of the config: `agents.config.json` when the repository has
  one to adopt (say so), `from` for a file the owner passed, otherwise
  `inferred`;
- the agents and the paths each may write;
- the verification command each agent runs;
- the impact rules, when the config has any;
- the warnings;
- the files `aria init` would create, append to, replace or keep.

If a file in `files` has the action `replace`, `aria.config.json` already
exists and the proposal would replace its agents and impact rules. Also show
`changes` from the output: the agents added, removed and changed, and the
impact rules added, removed and changed, with the before and after value of
every changed field. Show every warning; a warning about a write agent whose
paths cover governance files matters most.

### Guard rails the proposal does not cover

`aria init` proposes neither of these, so look in the repository before you
ask.

- **Import boundaries.** Read the project's lint config. When it has no
  import-boundary rule (such as `import/no-restricted-paths`,
  `no-restricted-imports` or `eslint-plugin-boundaries`), or there is no lint
  config, say so to the owner and change nothing: writing that rule is the
  project's choice.
- **Production build.** When the repository has a build script or an
  end-to-end (e2e) config (Playwright, Cypress and the like), and the config
  does not set `run.closeBuild` yet, propose `run.closeBuild` (the build
  command) and a `checks` layer (the end-to-end command) listed in
  `run.closeChecks`, so `aria run close` tests what it built. Each command is
  plain `npm`, `node` or `npx`. Write them only after the owner approves the
  config that holds them.

To propose them, add the keys to a copy of the output's `config` in a
temporary file outside the repository (`mktemp`), keep the `checks` and
`run` entries it already has, and show
`aria init --from <file> --dry-run --json`. Name both commands in the
description of the Write or Replace option. On Write, pass that file with
`--from`; on Replace, see step 3.

## 2. Ask

Ask with `AskUserQuestion`, one single-choice question with three options.

When the action of `aria.config.json` in `files` is `create`:

- **Write**: write these files. Give this option a `description` that says
  what it grants, so the owner can approve from the dialog alone. For each write agent,
  name it and list the paths it may write, taken only from
  `config.agents` in the `aria init --dry-run --json` output; never invent
  an agent or a path. Name the read-only agents in the same description as
  read-only.
- **Adjust**: change the proposal first.
- **Cancel**: write nothing.

When that action is `replace`, the options are Replace, Adjust and Cancel:

- **Replace**: replace the agents and impact rules of the existing
  `aria.config.json`. Give it a `description` built the same way: each write
  agent and its paths from `config.agents`, the read-only agents named as
  read-only, and the warnings from the output.
- **Adjust**: change the proposal first.
- **Cancel**: change nothing.

## 3. Act on the answer

**Write.** Run `aria init`, or `aria init --from <file>` if the owner adjusted
the config. Then run `aria validate config` and show its result.

**Replace.** Run `aria init --replace`, or `aria init --replace --from <file>`
if the owner adjusted the config. Then run `aria validate config` and show
its result. If `aria init` refuses because a run is active, show the reason
and stop.

`aria init --replace` takes only the agents and impact rules from the file.
So when the owner approved `run.closeBuild` and a `checks` layer with
Replace, add those keys to `aria.config.json` yourself after it succeeds,
then run `aria validate config` again.

**Adjust.** Ask what to change. Write the changed config to a temporary file
outside the repository (`mktemp`), never inside the working tree. Show
`aria init --from <file> --dry-run --json` in the same way as step 1 (with
`--replace` too when the action is `replace`), then ask again as in step 2.

**Cancel.** Write nothing to the config and stop working on it. Still make the
status line offer of section 5: it is a separate choice.

## 4. Offer cleanup

After a successful write or replace, run `aria cleanup --dry-run --json`. If
it lists at least one unblocked candidate, ask with `AskUserQuestion`, one
single-choice question with two options:

- **Clean up now**: follow the steps of the cleanup skill
  (`skills/cleanup/SKILL.md`), from its question per category, using the
  output you already have.
- **Later**: remove nothing.

Say that `/aria-orchestrator:cleanup` does the same at any time. If no
candidate is unblocked, say nothing about cleanup.

## 5. Status line

ARIA can show the run in Claude Code's status line: the spec, the step, the
running tasks and a pending approval. Offer it after section 3 or 4, and on
its own at any time, to add it or to refresh it, when `aria.config.json`
already exists. This step never runs `aria init`, with or without `--replace`,
and needs neither Write nor Replace. Do not do it while a run's task is
running.

First ask with `AskUserQuestion` whether to add (or refresh) the status line,
with the options Yes and No. On No, write nothing. On Yes, in this order:

1. **Find the plugin's `bin/aria.mjs`.** Claude Code names this skill's base
   directory when it loads it; the file is `../../bin/aria.mjs` from there. If
   you do not have that directory, take the `aria.mjs` next to the file that
   `command -v aria` prints. Write it as an absolute path, with no `..`, and
   check it with `test -f`. If the file does not exist, say so and write
   nothing. A path that came from `command -v aria` may not be the installed
   plugin's: show the owner the full path and ask them to confirm it before
   you write anything. If they do not confirm it, write nothing.
2. **Check that the settings file is ignored:**
   `git check-ignore .claude/settings.local.json`. If it is not ignored (the
   command exits non-zero), write nothing until the owner agrees to ignore it;
   then add that path to `.gitignore` and check again. If it is still not
   ignored, write nothing to the settings file, say so and stop. The usual
   cause is that git already tracks the file: tell the owner, who can run
   `git rm --cached .claude/settings.local.json` and then this step again.
   Do not run it for them.
3. **Look at what is there.** Read the file if it exists. If it is not valid
   JSON, say so and write nothing. If a `statusLine` already exists, show it
   and ask before replacing it.
4. **Merge that one key** into the file and keep every other key:

   ```json
   {
     "statusLine": {
       "type": "command",
       "command": "node \"<absolute path of the installed plugin's bin/aria.mjs>\" statusline"
     }
   }
   ```

Write it only to `<project>/.claude/settings.local.json`, which is the owner's
own file. Never write the status line to `<project>/.claude/settings.json`: it
is committed, and every collaborator would get it. Never write it to
`~/.claude/settings.json` either. A local entry takes precedence over a status
line set elsewhere, in this project only.

Then tell the owner:

- To remove it, delete the `statusLine` key from
  `<project>/.claude/settings.local.json`.
- The path holds the plugin's version, so run this step again after a plugin
  upgrade.
- The line shows a run only when Claude Code's current directory is the folder
  that holds `aria.config.json`; in a subfolder it is empty.
- With a Nerd Font, `"display": { "icons": "nerd" }` in `aria.config.json`
  (`display.icons`) shows its icons. The `ARIA_ICONS` environment variable
  (`unicode`, `nerd` or `ascii`) overrides it, and a terminal without Unicode
  always gets ascii.

## Next step

After a successful write, point the owner to `/aria-orchestrator:spec` to write
the first spec.
