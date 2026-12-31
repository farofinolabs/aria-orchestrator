<p align="center">
  <img src="assets/brand/aria-icon.png" width="160" alt="ARIA">
</p>

# ARIA

**ARIA** (*Á-ri-a*) — **A**gentic **R**easoning and **I**ntelligent **A**utomation.
Agentic SDLC Orchestrator.

**Complexity orchestrated. Simplicity delivered.**
· [aria-orchestrator.dev](https://aria-orchestrator.dev/)

> "Hey Aria, implement this feature."

An aria is a piece of music; ARIA orchestrates the agents that build your
software. It is a Claude Code plugin that drives a project through the SDLC as
a spec-driven orchestration:

intent → spec → plan → **owner approval** → dispatch to role agents →
**evidence-based acceptance** → review → pull request.

Merge and deploy always stay outside its authority.

## Why another skills pack

Skill packs such as [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills)
and [mattpocock/skills](https://github.com/mattpocock/skills) teach an agent how
to work well. ARIA also **enforces** the process with code:

- a run state machine that decides which task is ready;
- an approval bound to the plan digest and given by a human click, never by
  typed text;
- territory guards that block writes outside the paths a role owns;
- acceptance of a task only against the observed change, not the agent's
  claim;
- a pre-push gate that runs the checks CI would run.

## Status

Extracted from the orchestrator that runs
[bernardo-pet](https://github.com/leandroaps/bernardo-pet) (see
[`docs/plan/0001-extraction.md`](docs/plan/0001-extraction.md)), validated
on six real specs in a sandbox
([`docs/validation/0001.md`](docs/validation/0001.md)), and since spec 0004
built by running on itself. Early: expect changes between minor versions
until 1.0. See [`CHANGELOG.md`](CHANGELOG.md).

## Install

Add the marketplace pinned to a release, then install the plugin. Replace
`<version>` with the number of the
[latest release](https://github.com/farofinolabs/aria-orchestrator/releases/latest):

```text
/plugin marketplace add farofinolabs/aria-orchestrator#v<version>
/plugin install aria-orchestrator@aria
```

To move to a newer release, run `/plugin marketplace remove aria`, then both
commands above with the new `<version>`.

ARIA is not in the Anthropic Directory: the directory accepts command hooks,
workflow scripts and `bin/` only from Verified organizations, and ARIA's rules
are enforced by exactly those.

Enforcement relies on Claude Code hooks. Other agents that read `AGENTS.md`
get the skills as guidance only.

## Configuration

A repository orchestrated by ARIA keeps its project rules in
`aria.config.json`: the agents and the paths each one may write, the reviews
that changes to sensitive paths require, where specs live, and which
external resources a local lock cannot protect, and claims its agents and
skills must not make (`contracts.forbidden`). Runtime state goes in
`.aria/`, which should be git-ignored.

Run `/aria-orchestrator:setup` to have the config proposed from your
repository and written once you approve it. It runs `aria init`, which you
can also call yourself: `aria init --dry-run` shows what it would write,
`aria init --from <file>` starts from your own config, and an
`agents.config.json` in the repository is adopted into the proposal. An
existing `aria.config.json` is replaced only with `aria init --replace`,
after you see the changes.

To remove the local copies of hooks, skills and agents that the plugin
already provides, run `/aria-orchestrator:cleanup` at any time. It runs
`aria cleanup --dry-run` to list them and `aria cleanup --remove <id>...` to
delete the ones you confirm; `git restore` brings them back.

To edit by hand, use [`templates/aria.config.json`](templates/aria.config.json)
as the reference. Its
`$schema` line gives editors completion and inline errors from
[`schema/aria.config.schema.json`](schema/aria.config.schema.json). Check it
with:

```bash
node bin/aria.mjs validate config          # every problem, with its location
node bin/aria.mjs validate config --json   # for scripts and CI
```

Exit codes: 0 valid, 1 invalid, 2 usage error.

Three settings control how checks run (spec 0021). `checks` names the
project's checks by layer, so a task can list `check:<layer>` in its
`verification`. `run.closeChecks` lists the closing commands (build, full
test suite) that `aria run close` runs on the committed `HEAD` tree.
`run.verificationRepeats` sets how many times a task's check runs, so a
flaky check is refused. A task can also declare `expect_red`, the red check
the controller runs before the implementation.

`run.verificationBudgetSeconds` (an integer from 1 to 3600, spec 0022) is the
time a task's verification command may take. `aria run accept` lists the
commands over it as `slow` and still accepts the task; move such a suite to
`run.closeChecks`. A task can also declare `differential`, which compares
its result with the code of an earlier task.

`run.stallMinutes` (an integer from 5 to 1440, default 30, spec 0025) is how
long a running task may go without a change in its territory. Past it, the
task is stalled and `aria run observe` stops the loop, naming the task and the
minutes. A task with no `allowed_paths` is measured from the start of its
attempt. Nothing is failed or unlocked on its own: the owner decides whether to
record the failure (`aria run fail` with `--category stalled`), keep waiting
or, after an interrupted session, resume the run. `aria status` shows how long
each running task has gone without progress.

`display.icons` (`unicode`, the default, `nerd` or `ascii`, spec 0027) chooses
the icons of `aria status` and `aria statusline`:

```json
{ "display": { "icons": "nerd" } }
```

`nerd` needs a [Nerd Font](https://www.nerdfonts.com/) in your terminal; ARIA
ships none. The `ARIA_ICONS` environment variable overrides the setting, and a
terminal without Unicode always gets `ascii`.

`guardRails.shortcuts` (`"refuse"`, the default, or `"off"`, spec 0031) says
what happens to a line a task adds that focuses or skips a test (`.only(`,
`.skip(`, a `skip:` key and the like, in test files) or silences a check
(`eslint-disable`, `@ts-ignore`, `# noqa`, `--no-verify` and the like, in any
file but `*.md`). With `"refuse"`, `aria run accept` refuses the task and names
the file, the line and the rule, and `aria run close` lists such lines in the
whole change without refusing. A task exempts exact files inside its
`allowed_paths` with `allows_shortcuts` in its `task-meta`. It is a text rule:
a shortcut inside a string counts, and a rule turned off in a lint config is
not noticed.

`run.closeBuild` (spec 0031) is one command, held to the same rules as a
verification (`npm`, `node` or `npx`, no shell). `aria run close` then builds
the committed `HEAD` tree once and runs every `run.closeChecks` command on
that build, restored before each check. A failed build, or a build or check
that changes a file git tracks, refuses the close. `aria run plan` shows this
command, and `guardRails.shortcuts` when it is `"off"`, before you approve.

Three settings limit a QA loop (spec 0032). `qa.cleanRounds` (an integer of 1
or more, default 2) is how many clean rounds in a row `aria run close` needs.
`qa.maxRounds` (default 5, never below `qa.cleanRounds`) and `qa.tokenLimit`
(an integer of 1 or more, not set by default) stop the loop. The loop also
stops when a set token limit cannot be counted.

## Command line

`node bin/aria.mjs --help` lists every command. All of them take `--root`
(default: the git top level of the current directory) and `--json`, and
exit 0 when clean, 1 on findings or a refusal, 2 on a usage error. The
checks below are read-only.

| Command | Checks |
|---|---|
| `init [--dry-run] [--from <file>]` | Proposes and writes `aria.config.json`, the `.aria/` ignore line and agent files; `--dry-run` writes nothing |
| `validate config` | `aria.config.json` |
| `validate spec [<spec>]` | Spec IDs and status agree; every task cites requirements that exist; every requirement is covered |
| `validate graph <spec>` | Owners, dependencies, cycles, territories, `allows_shortcuts` entries, and parallel tasks that write the same paths |
| `validate handoff <spec> <file> [--base <ref>]` | A worker's handoff: shape, owner, territory, each finding's `bucket` and an `INTENDED` finding's `citation`, and with `--base`, the real change |
| `validate run [<run-id>]` | A run's manifest, events and approval provenance |
| `validate contracts` | Agents, skills, `CLAUDE.md` and `AGENTS.md`: skill anatomy, the model policy, read-only agents' tools, preloaded skills, paths that do not exist, and the project's `contracts.forbidden` rules |
| `validate workflows` | The plugin's workflows and the repository's `.claude/workflows/`, against the rules of the workflow runtime; every `agent()` names its model |
| `scope --base <ref> --head <ref>` | Files and specs a change touches, and whether governance files changed |
| `classify (--base/--head \| --files <json>) [--manual <json>]` | Reviews the change requires or recommends, with the reason for each |

Changes to the files that govern the orchestration (`aria.config.json`,
`.claude/` settings, agents, skills and workflows, `CLAUDE.md`, `AGENTS.md`,
CI workflows, `CODEOWNERS`, `package.json`) always require the `security`
reviewer. That list lives in code, so a change cannot remove it by editing
the config.

### Specs

While a run is unfinished in a worktree, a new spec goes in a new one: the
tool guard denies the main session a branch switch there, and a write under
another spec's directory.

| Command | Does |
|---|---|
| `spec next` | Prints the next spec number that no worktree and no branch, local or remote-tracking, uses |
| `spec worktree <NNNN-slug> [--base <ref>]` | Creates a worktree and the branch `spec-<NNNN-slug>` from `<ref>` (default `origin/main`, then `main`) and prints its path; it writes no spec |

Neither command fetches, so run `git fetch` first. Write the spec from a
session opened in the new worktree. Push its branch with `git push origin
HEAD`, without `-u` unless no task is running: `git push -u` writes the shared
`.git/config`, which can make the open run refuse its task (issue #127).

### Runs

`aria status [<run-id>]` shows a run at a glance: its step of the twelve, a
progress bar, the tasks not yet accepted with their agents, the skills the
running agents declare, the approval, the last failure and the next command to
run. Without a run id it shows the most recent run. `--verbose` lists every
task and `--debug` adds the plan digest and paths. `--markdown` prints the
title, progress, agents, skills, Activity and dormant QA tasks as Markdown with no escape code, for the
conversation; it leaves out the approval, the last failure and the next
command, and cannot be combined with `--json`. A pending or voided
approval and failures show at every level. Colour and symbols come from the
brand tokens; colour follows `NO_COLOR`, `FORCE_COLOR` and whether the
output is a terminal, symbols fall back to ASCII where Unicode is not safe,
and `--json` output never carries an escape code.

Once a run has started a task, `aria status` also has an Activity section:
the last six attempts, oldest first, each with its time, state, task, owner
and duration. It comes from the run's recorded events. `--json` does not have
it.

In a terminal, the other commands open their status lines with the same icons,
in colour; `NO_COLOR` keeps the icons and removes the colour. The lines that
carry an approval question are not decorated. When standard output is not a
terminal, or with `--json`, every command but `status` and `statusline` prints
the same standard output as before 3.0, so a script that reads it does not
change. This follows standard output only: while it is a terminal, a
redirected standard error can still be decorated. A script should read
`aria status --json`, since the text of `status` is new in 3.0.

`aria statusline` prints one line for Claude Code's status line, from the JSON
Claude Code sends it: the spec, the step, the running tasks and a pending
approval. `/aria-orchestrator:setup` offers to add it to your
`.claude/settings.local.json`; delete the `statusLine` key to remove it, and
run that step again after a plugin upgrade. It shows a run only when Claude
Code's current directory is the folder that holds `aria.config.json`. It only
reads, and follows `NO_COLOR`.

`aria retro <run-id> [--json]` lists what a closed run got wrong: every
defect with its attempts and findings, tasks accepted after a retry and
tasks left unfinished. It is read-only; `/aria-orchestrator:retro` reasons
over it.

`aria usage <run-id>` prints the tokens a run used, by agent and task, read
from the session logs on this machine. The orchestrate skill adds its table
to the pull request description after `aria run close`.

`aria run <command>` drives one orchestration run of a spec. Its state lives
in `.aria/runs/<run-id>/`; locks and approval events live in the git common
dir, so every worktree sees them.

| Command | Does |
|---|---|
| `run create <spec>` | Creates a run from the spec's plan; an invalid graph refuses it |
| `run plan <run-id>` | Presents the plan, with the paths that allow shortcuts and the guard-rail settings, and gives the prefix the owner approves |
| `run status <run-id>` | State, plan digests and whether the approval still holds |
| `run record-review <run-id> --file <path>` | Records the plan's `security` pre-review, which a plan with a `lead` task needs before approval |
| `run record-approval <run-id> [--event <id>]` | Records the owner's click on the plan |
| `run start <run-id> <task>` | Dispatches a task whose dependencies are accepted |
| `run verify <run-id> <task>` | Runs the task's checks on a snapshot of the current tree |
| `run accept <run-id> <task> <handoff.json>` | Compares the handoff with the real change, refuses added shortcuts, runs the checks, accepts or routes a defect |
| `run ready <run-id>` | Each task's state and which can be dispatched now |
| `run fail <run-id> <task> --category <c> --repro <case>` | Records a failure; the third of the same defect, or a task's fifth failure, blocks the run |
| `run resume <run-id>` | Revalidates every task after an interruption |
| `run recover-lock <key>` | Frees a lock only when its holder provably stopped using it |
| `run cancel <run-id> --reason <text>` | Ends a superseded run and releases its locks |
| `run close <run-id>` | Every task accepted, its change committed and the close checks green (on one build with `run.closeBuild`): `ready_for_review`, locks released, added shortcuts listed |
| `run select <run-id> [--pr <n>]` | Names the run `/loop` follows |
| `run observe [--checks <text>] [--head <sha>]` | One loop tick: `work`, `idle` or `stop`, with the reason |
| `run qa start <run-id>` | Opens a QA round on a copy of the committed `HEAD`, built first with `run.closeBuild` |
| `run qa drive <run-id> <step>` | Runs the approved `start`, `observe` or `stop` command in the round's copy |
| `run qa record <run-id> --file <path>` | Stores the report of the open round and compares it with the one before |
| `run qa route <run-id>` | Opens a batch of test and fix tasks for the round's BUGs, or says why the loop stops |

A plan with a `yaml qa-meta` block in `tasks.md` has a QA driver (spec 0032).
The `qa` agent explores the running app scenario by scenario and only reports.
Findings inside the approved criteria are fixed and verified without a new
click; a `SPEC` finding, a limit or a third repeat goes to you. `run close`
then needs clean rounds in a row. A round is the agent's judgement, not a
check. The plan shows the commands, browser tools, hosts and scenarios before
you approve, and each browser tool acts with your own access. The agent may
not read environment files or private keys by name, but a recursive search
can still show a line of one. Keep QA tests in a directory that
`tests.protected` does not cover. Without a driver, `run close` behaves as
before and says that no QA round ran.

Only the owner's click on the approval question approves a plan. The
plugin's question hook records it, and `record-approval` accepts only events
written by that hook. `record-approval` and `cancel` refuse a `--root` other
than the repository of the current directory.

### Release

Five commands release a project from its CHANGELOG. None of them commits,
tags or publishes. Each takes `--json`. `/aria-orchestrator:release` runs them
in order, with your approval, in a project that publishes from the session.

| Command | Does |
|---|---|
| `aria release check` | Says whether the project can be released now: the current version, the proposed bump and version, or every finding |
| `aria release prepare <version>` | Writes `<version>` into every version file and the CHANGELOG |
| `aria release notes <version>` | Prints that version's CHANGELOG section, without its heading |
| `aria release plan <version>` | Checks the commit of the remote's default branch and prints the question that approves releasing `<version>` there |
| `aria release verify <version>` | Says whether the tag, the version files, the CHANGELOG and the GitHub release agree with the commit you approved |

`check` reports, among other things, uncommitted or hidden changes, a `HEAD`
that is not the remote's default branch, version files that differ, an empty
`## Unreleased` section and an existing tag. `prepare` allows only the `HEAD`
finding, since it runs on a release branch, and writes all of the files or
none.

`plan` reads the commit from the remote with `git ls-remote` and refuses if it
is not in your clone (run `git fetch origin`). It reads `aria.config.json`, the
version files and the CHANGELOG at that commit, not from your working tree, and
refuses if they do not hold `<version>` or the tag already exists (a local tag
at that same commit is fine). Only your click on the printed question approves
the release; then the tag is pushed with
`git push origin <full commit>:refs/tags/<tag>` (see [Hooks](#hooks)).

`verify` compares with the release approval used on this machine, so it cannot
verify a release approved elsewhere or published by CI. It needs `gh`, with
`origin` as its default repository, and exits 1 with every finding.

The optional `release` object of `aria.config.json` has three keys; its
paths must stay inside the repository:

| Key | Default | Meaning |
|---|---|---|
| `release.versionFiles` | `["package.json"]` | JSON files whose top-level `"version"` is the project's version |
| `release.changelog` | `"CHANGELOG.md"` | The CHANGELOG |
| `release.tagPrefix` | `"v"` | What precedes the version in a tag name |

## Skills, agents and workflows

The plugin ships the process; the project keeps its stack. Skills hold the
method, agents hold a role, and workflows sequence agents around the run
controller.

| Kind | Name | Does |
|---|---|---|
| Skill | `orchestrate` | The Lead's protocol for a spec: reality check, impact, graph, the owner's approval, dispatch, handoffs, routing, close-out |
| Skill | `spec` | Writing and closing a spec: EARS criteria, `tasks.md` with owners and `task-meta` |
| Skill | `journeys` | `/aria-orchestrator:journeys` proposes your critical user journeys and writes the ones you select to a registry the end-to-end tests cite |
| Skill | `interview` | Confirmed intent before a spec exists, one question at a time |
| Skill | `reality-check` | What the spec claims against what the repository holds |
| Skill | `doubt-review` | A fresh-context reviewer told to disprove one decision |
| Skill | `source-grounding` | Framework decisions grounded in the installed version's docs |
| Skill | `pr-review` | Five axes, a severity scale and a verdict |
| Skill | `debugging`, `deprecation` | Root-cause debugging; removing code without breaking its users |
| Skill | `test`, `security`, `presenter` | The method of each reviewing or testing role |
| Skill | `follow-run` | One `/loop` tick over the selected run, a step of the QA loop included |
| Skill | `release` | `/aria-orchestrator:release` takes a ready default branch to a verified release; only you can start it |
| Skill | `retro` | Turns a closed run's mistakes into proposed checks and, if the owner keeps any, one draft spec |
| Skill | `help` | `/aria-orchestrator:help` lists every slash command and every `aria` command |
| Agent | `controller` | Runs the one `aria` command a workflow step gives it |
| Agent | `qa` | Explores the running app against the approved criteria and only reports |
| Agent | `security`, `test`, `pr`, `presenter` | The core roles; the project's own agents (`backend`, `frontend`…) live in its `.claude/agents/` |
| Workflow | `aria-plan`, `aria-execute`, `aria-review` | Plan and impact, dispatch and accept, closing gates and the final security review |

### Models and tokens

Each step runs on the cheapest model that does it well. The table lives in
[`lib/model-policy.mjs`](lib/model-policy.mjs), and `aria validate
contracts` holds the plugin's agents and skills to it:

| Agent | Model / effort | Why |
|---|---|---|
| `controller` | Haiku / low | runs one given command and returns its JSON |
| `presenter` | Haiku / low | mechanical coherence checks |
| `test`, `pr` | Sonnet / medium | writes tests; reviews a diff |
| `qa` | Sonnet / medium | explores the running app and reports |
| `security` | Opus / high | the judgement that blocks or allows |

Skills run on the session's model with a fixed effort: `low` for
`follow-run`, `presenter` and `reality-check`; `high` for `spec`,
`doubt-review` and `security`; `medium` for the rest, `orchestrate`
included.

In the project's own repository, `aria validate contracts` reports an agent
without `model` or `effort`: it would run on the session's, possibly the
most expensive. `aria validate workflows` reports an `agent()` call that
names no model, directly or through a plugin agent. Every workflow returns
the output tokens it spent itself (`tokens`) and the turn's total
(`turn_tokens`), and `aria-execute` takes a `tokenLimit` on its own spend,
after which it dispatches no new round, and a `maxRounds`, after which it
stops so the Lead can look at the first tasks.

Spec templates live in [`templates/spec/`](templates/spec/). In a
repository with the plugin installed, workflows run as
`/aria-orchestrator:aria-plan` and the loop as
`/loop /aria-orchestrator:follow-run`.

## Rows of the conversation

In a project with an `aria.config.json`, a hooks module of the plugin draws
rows of Claude Code in the terminal with an icon that says what each one is:

- **Messages and list items** that start with a mark (`◎ ✓ ✗ → ○ ! ?`, see
  [`templates/presentation.md`](templates/presentation.md)) open with its icon.
  A reply that starts with no mark opens with a message icon.
- **A background command or agent** that ends shows its result, its name, the
  exit code when it is not 0 and, when Claude Code gives it, the duration.
- **A call of** `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Agent`,
  `WebFetch` or `WebSearch` shows the icon of its kind in the colour of its
  state, and the first line of what it acts on, with the number of lines left
  out.
- **A finished group** of those calls, all ended well, counts them by kind.
- **A question** gets a "Decision needed" line above its dialog.

Claude Code still draws a session in a subfolder of the project, any surface
but the terminal, a row drawn in full, and a group with another tool or with a
running, failed or interrupted call.

The icons follow `display.icons` and `ARIA_ICONS`. The config, the brand
tokens and the words are read once per session directory, so a change to
`aria.config.json` reaches the rows in a new session. The rows need a Claude
Code that supports hooks modules (seen on 2.1.358); an older one shows its own
rows. `ARIA_ROWS=off` turns them off.

## Hooks

`hooks/hooks.json` also names one hooks module, `conversation-rows.mjs`, which
draws the [rows of the conversation](#rows-of-the-conversation). It hooks one
event, `ui.render`, and of `$` it calls only `ui.resolve`, `fs.read`,
`env.get` and `session.cwd`. It denies nothing and writes nothing. Set
`ARIA_ROWS=off` to get Claude Code's own rows; only that exact value counts,
and ARIA's other hooks run as before. `disableAllHooks` and disabling the
plugin also turn off ARIA's guards, so use neither to change the rows.

`hooks/hooks.json` wires four scripts in eight entries. They are operational
controls, not a sandbox: `aria run accept` still compares the real change.
Paths under `.git/aria/` are in the git common dir, shared by every worktree.

| Event | Matcher | Script | Can deny | Writes |
|---|---|---|---|---|
| `UserPromptSubmit` | — | `prompt-hook.mjs` | Nothing: a typed "approve <prefix>" approves nothing | A rejection line in `.git/aria/approval-events.jsonl` for a typed approval, so `record-approval` can say why |
| `PreToolUse` | `Write\|Edit\|MultiEdit\|NotebookEdit\|Bash\|mcp__.*\|Monitor` | `tool-guard.mjs` | Writes to `.git` and the approval registry; for subagents, run state, lead-only commands, `aria spec worktree`, pushes and releases; for the main session while a run is unfinished, a branch switch and another spec's directory; during a task, work outside the agent's role (below) | Nothing |
| `PreToolUse` | `Bash\|Monitor` | `push-gate.mjs` | A `git push`, `gh release` or `gh api` command that fails the checks or is not in an accepted form, and other `git` and `gh` commands it cannot judge (below) | A consumption line in `.git/aria/approval-events.jsonl` and a file in `.git/aria/consumed/` when a tag push uses up a release approval; otherwise nothing |
| `PreToolUse` | `AskUserQuestion` | `question-hook.mjs` | A question that arrives with answers already filled in, or with any other extra field | A pre-check mark in `.git/aria/pre-checked/` for an approval question; a rejection line in `.git/aria/approval-events.jsonl` for a refused one |
| `PreToolUse` | `*` | `tool-guard.mjs` | Limits only the plugin's `qa` agent (`aria-orchestrator:qa`): every tool outside its allow list, with `SubagentHandback` as the one exception. It runs on every tool call of every session | Nothing |
| `PostToolUse` | `AskUserQuestion` | `question-hook.mjs` | Nothing: the question is already answered | The owner's click on a plan or release approval, or why it was rejected, in `.git/aria/approval-events.jsonl`; removes the pre-check mark |
| `Stop` | — | `tool-guard.mjs` | The first stop while a task is still running, to have it accepted or failed | Nothing |
| `SubagentStop` | — | `tool-guard.mjs` | Nothing: a subagent's stop is let through | Nothing |

The only network request a hook makes is the push gate's `git ls-remote` to
`origin`, made only for a `gh release create` command, to check that the tag
is on the remote at the approved commit. A failed lookup refuses the command.
So that a partial clone does not fetch behind your back, every hook runs git
with `GIT_NO_LAZY_FETCH=1`. It works from git 2.45: an older git may still
fetch a missing object in a partial clone.

A Monitor command is checked like a Bash command.

The `*` entry decides nothing for any other actor. But a guard that cannot
load blocks every tool, reads included, in every session.

### What the tool guard denies

- Always: writes to the approval registry, `.git`, worktree pointers and
  hardlinked files, and commands that name the approval hooks or their files.
- To the `qa` agent, with or without a task: everything but Read, Grep, Glob,
  ToolSearch, a few plain Bash reads, `aria run qa drive`, the browser tools
  the approved plan names and `SubagentHandback`. Also a read outside the
  worktree or of an environment file or key by name, and a browser address
  that is not loopback or a host of the plan. A call the guard cannot decide
  is refused.
- To the main session, while a run of the worktree is unfinished: a `git
  switch` or `git checkout` that changes `HEAD`, and writes under another
  spec's directory. With `aria.config.json` missing or invalid, every other
  write inside the checkout too, until it is repaired.
- To subagents, always: writes to run state, the lead-only `run` commands,
  `aria usage`, `aria spec worktree`, inline `node` code, `aria release plan`, `gh release` other
  than `view` and `list`, every `git push`, and `git` or `gh` run by `xargs`,
  `parallel` or `find` with no subcommand written.
- While a task runs: writes outside the role's paths or to sensitive files
  (`.env*`, `*.pem`, `node_modules` and the like), MCP tools and
  `NotebookEdit`. Read-only agents only read. The `pr` agent only reads, and
  publishes with `gh` (its `gh api` is GET only). Neither may chain commands
  (a newline or `&` chains too; a pipe between reads is allowed). Other
  subagents run no git that changes the index or a branch, no `eval`, nested
  shell or code fed to an interpreter, and no subagent runs
  `aria release prepare` (`check` and `notes` stay allowed). If the run state
  cannot be read, writes and Bash commands are denied.

### What the push gate accepts

The gate is a closed list: it refuses every push it does not recognise. A
refused push prints the accepted branch or tag form; a failed `aria gate`
check prints its own finding instead.

- **Branch push.** The pushed directory is a registered worktree root with a
  clean tracked tree (no file marked skip-worktree or assume-unchanged), and
  the `aria gate` checks pass: config, changed specs and their graphs,
  required reviewers. After `push`, only the common options, spelled in full,
  are allowed (`-u`, `--force-with-lease`, `--dry-run`, `--delete` and the
  like; not `--tags`, `--follow-tags`, `--all` or `--mirror`); before it, only
  `-C <dir>` once and `-c color.*` or `-c core.pager`. No environment
  assignment and no output redirected to a file. The source is `HEAD`, `@` or
  the current branch (not one named like a release tag), and the destination,
  if written, is under `refs/heads/`. Before the push, the same call may hold
  only `cd <path>` and `git add`, `commit`, `fetch`, `status`, `log`, `diff`,
  `show`, `rev-parse`, `switch` or `checkout`: after `npm test &&`, push in a
  separate call. A deletion is held to these rules on form, but not to the
  worktree and `aria gate` checks.
- **Any push.** A git config that would send tags along (`push.followTags`, a
  mirror remote and the like), or that cannot be read, is refused and named. So
  are `git send-pack`, git aliases that push or run a shell, and wrapped
  pushes: `sh -c`, `eval`, `xargs`, `git submodule foreach`,
  `git rebase --exec` and `git bisect run` among them.
- **Tag push.** Only
  `git push origin <full commit>:refs/tags/<tag>`, alone in its call, one tag,
  from the main session, at the root of a registered worktree whose `origin`
  pushes where it fetches, for a commit on the default branch whose version
  files and CHANGELOG hold that version, and that you approved for it (see
  [Release](#release)). A click on a release question records nothing if the
  commit fails the local checks (default branch, version files and CHANGELOG).
  The approval is used up when the gate allows the push, so a push that then
  fails needs a new click.
- **`gh release`.** `view`, `list`, `download`, `verify` and `verify-asset`;
  `create <tag> --verify-tag` for a tag you approved, already pushed and on the
  remote at that commit, with only title, notes, `--latest` and `--prerelease`
  options and no files; and `edit <tag>` with those same options. `create` and
  `edit` run alone in their call, at the root of a registered worktree whose
  `origin` pushes where it fetches, without `--repo`, `GH_REPO` or `GH_HOST`;
  unless `origin` is the only remote, run `gh repo set-default` for it.
  `gh release upload`, `delete` and publishing a draft are yours to do by hand.
- **`gh api`.** GET requests; other methods only on a repository's `issues`
  and `pulls` endpoints, never a merge; GraphQL mutations, written in the
  command, only for comments, review threads and a pull request's draft state.

Beyond those forms:

- It refuses a `git` command it cannot identify: a subcommand that is neither
  installed nor an alias it can read.
- It refuses a command naming `git` or `gh` that it cannot parse.
- It refuses `git` or `gh` run by `xargs`, `parallel` or `find` with no
  subcommand written.
- It refuses a wrapped `gh release` or `gh api` command that would need
  checking.
- It refuses a `gh` alias for `release`, `api` or a shell, and any `gh` command
  other than `release` and `api` when it cannot list the aliases.
- It refuses `gh alias set` or `import` in one call with another `gh` command,
  and a call that runs `gh` and moves its config (`GH_CONFIG_DIR`,
  `XDG_CONFIG_HOME`, `HOME`).

`aria gate` runs the repository checks of a branch push by hand.

### What the gate does not cover

- The hooks read the text of one command. They do not see a push made by a
  script file, a git hook, a `package.json` script, another language, an MCP
  tool, `gh workflow run`, `gh pr merge` or a `gh` extension. The gate stops a
  mistake or a shortcut, not an agent set on hiding a push. A GitHub ruleset
  on your tag pattern (`v*`) is the control for that.
- Nor do they see a request to GitHub's API by another client (`curl` with
  `gh auth token`), or text piped to a shell (`echo … | sh`).
- Nor a push or a `gh release` in a shell string run by a launcher the gate
  does not know (`poetry run bash -c '…'`, `gtimeout 60 bash -c '…'`), `git`
  or `gh` with no subcommand written after such a program, or a git alias for
  `submodule foreach`, `rebase --exec` or `bisect run` that pushes.
- A PowerShell tool is not matched by any hook entry.
- A git or `gh` config file written directly is not noticed, nor is an existing
  git alias redefined and used in the same call: aliases are read before the
  call runs. `git fetch --upload-pack=<command>` before a push runs that
  command unchecked.
- In a fork's clone whose only remote is `origin` but whose `gh` default is the
  parent, `gh release edit` acts on the parent.
- Deleting a remote tag is allowed (`git push origin --delete <tag>`).
- Whether a commit is on the default branch is checked against the local
  `refs/remotes/origin`, which a session can rewrite. Before you click a
  release approval, compare its 12 digits with the default branch on GitHub.
- The remote lookups ignore your global git config, so a private HTTPS remote
  that relies on a global credential helper can fail them.
- Commands you type in your own terminal, or with `!`, are not checked.

Everything the plugin shows is in English: commands, skills, agents and the
approval question. Another language is used only when the project asks for
it: `"locale": "pt-BR"` in `aria.config.json` switches the approval question,
the titles and words of `aria status` and `aria statusline`, and the words of
the rows, to Brazilian Portuguese. `aria run plan` gives the question as `approval_question`.

## Development

```bash
npm test                # node:test, no dependencies, including the
                        # end-to-end run in test/e2e.test.mjs
npm run validate:plugin # claude plugin validate --strict
```

The project page at <https://aria-orchestrator.dev> lives in `site/`, a
separate package with its own dependencies (React, Vite, Wrangler):

```bash
cd site && npm install && npm test   # builds dist/ and tests it
```

The page's install command is pinned to the latest GitHub release, read at
build time; publishing a release rebuilds the site.

### Traffic history

GitHub keeps only the last 14 days of the repository's clone and view
counts. A daily workflow (`.github/workflows/traffic.yml`) merges them into
`traffic.json` on the orphan `traffic` branch, which holds no other file:
one entry per day and the latest 14-day window, committed only when
something changed. The `traffic` branch is public, like the rest of the
repository, so anyone can read these counts. Clones are not installs: they
include CI, bots and mirrors.

### Pull requests

- Pull requests are opened by the `farofino-bot` GitHub App, never by a
  personal account.
- `main` is protected: merge only through a pull request with the `test`
  check green and an approving review from the code owner (`.github/CODEOWNERS`).
  Force pushes and deletion are blocked, for admins too.

## License

[MIT](LICENSE)
