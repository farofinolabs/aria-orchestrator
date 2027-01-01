# Changelog

## Unreleased

## 3.0.0 — 2026-12-31

ARIA v3, a new prompt experience. Ships spec 0027. [The visual interface](https://aria-orchestrator.dev/interface/) shows every icon and colour, and [How ARIA runs](https://aria-orchestrator.dev/how-aria-runs/) has the flowchart of a run.

### Added

- Icons in the conversation. In a terminal, in a project with `aria.config.json`, messages, list items, background commands, agents, tool calls and questions open with an icon in the colour of their state. The rows only change the drawing: they cannot approve, deny or change anything. `ARIA_ROWS=off` turns them off and leaves the guards on.
- `aria status` shows the run's step of the twelve, a progress bar, the agents of the tasks not yet accepted, the skills the running agents declare and an Activity section with the last six attempts.
- `aria status --markdown` prints that view as Markdown without colour, for the conversation.
- `aria statusline` prints one coloured line for Claude Code's status line. `/aria-orchestrator:setup` can add it to `.claude/settings.local.json`.
- Icons and colour in the other `aria` commands, in a terminal only. In a terminal, `aria run ready` says which tasks can start and what the others wait for.
- `display.icons` in `aria.config.json` (`unicode`, the default, `nerd` or `ascii`) chooses the icons, and the `ARIA_ICONS` environment variable overrides it. `nerd` needs a Nerd Font you already have.
- `templates/presentation.md`, the guide the skills follow to mark and lay out what they tell you.
- The new surfaces follow `locale` (`en` or `pt-BR`), and `aria validate contracts` reports a locale key that is missing.
- Two pages on the project site: How ARIA runs, with the flowchart from the intent to the release, and The visual interface.

### Changed

- The text output of `aria status`: the title, progress and agent lines replace the run state, task and accepted-count lines. The `--json` output does not change.
- The `orchestrate` skill opens each step with a title line, shows the run view, puts a "Decision needed" block before every question and reports each dispatch and handoff in one line. The approval question does not change.
- `orchestrate`, `setup`, `release`, `retro`, `cleanup` and `follow-run` start each message to you with a mark or a title line.
- The brand identity records the icon rules, and every icon has a colour.

### Fixed

- The release gate tests no longer copy the fixture that once failed to copy (#143). The cause of that failure is not proven, so the issue stays open.

### Upgrading

- A script that reads the text of `aria status` has to read `aria status --json` instead.
- An ARIA older than 3.0.0 rejects the `display` key as unknown. Add it to `aria.config.json` only once everyone who works on the project has 3.0.0.
- The rows need a Claude Code that supports hooks modules (seen on 2.1.358). An older one draws its own rows, and the guards run as before.

### Known limits

- The status line is empty when Claude Code's current directory is a subfolder of the one that holds `aria.config.json`.
- An attempt that was interrupted keeps showing "in progress" in the Activity section.
- The rows are drawn only in the terminal, not in the desktop, VS Code or mobile apps.
- A tool row shows only the first line of one input. It does not show that a command ran outside the sandbox, and a command that starts with empty lines shows only its line count. Expand the row to see the whole call.
- In a terminal, `aria run observe` opens with the success mark even when it says to stop. Read its words, not the mark.
- Standard error follows standard output when an `aria` command decides on icons and colour. If you redirect only standard error, the file can hold colour codes.
- A message of tens of thousands of unusual lines can take about 2 seconds to draw.

## 0.2.31 — 2026-12-30

Ships spec 0032.

### Added

- A QA loop (spec 0032). A `yaml qa-meta` block in `tasks.md` gives a plan a QA driver: the app's steps, the browser tools, the hosts and the scenarios, all shown before you approve.
- The `qa` agent explores the running app against the approved criteria and only reports.
- `aria run qa start`, `drive`, `record` and `route` run the rounds. Findings inside the approved criteria open a batch of one test task and the owners' fix tasks, with no new click. A `SPEC` finding, a path no fix task covers, `qa.maxRounds`, `qa.tokenLimit` or a third repeat stops the loop.
- `qa.cleanRounds`, `qa.maxRounds` and `qa.tokenLimit` in `aria.config.json`.

### Changed

- With a QA driver, `aria run close` refuses until the last `qa.cleanRounds` rounds are clean on the committed `HEAD`. Without one it behaves as before and says that no QA round ran. A round is the agent's judgement, not a check.
- A new `PreToolUse` hook on `*` runs the tool guard on every tool call. It limits only the plugin's `qa` agent, with `SubagentHandback` as the one exception.
- The `follow-run` and `orchestrate` skills run the QA loop, and `journeys` writes each driving command as a code span.
- `aria cleanup` does not list a project hook as a duplicate because of a plugin hook for every tool.

### Upgrading

- The new hook starts one short process for each tool call of every session. A guard that cannot load blocks every tool, reads included, in every session.

### Known limits

- While a QA batch is open, an edit made outside its tasks, to a file that another fix of the same batch wrote, is not caught, and the run can close with it (SEC-0032-F2). Edit nothing outside the batch's tasks, and run one QA fix at a time. A follow-up spec fixes it.
- With a QA driver, commit or set aside local edits of tracked files before `aria run qa route`: otherwise the QA test task is refused and the run is blocked (SEC-0032-F3).

## 0.2.30 — 2026-12-29

Ships spec 0031.

### Added

- `aria run accept` refuses a task that adds a line which focuses or skips a test, or silences a check, and names the file, line and rule as a `shortcut_added` defect (spec 0031, #79). `allows_shortcuts` in a `task-meta` exempts exact files, and `aria run plan` shows them before the approval. `aria run close` lists such lines in the whole change without refusing, and stores the first 50 and the total in the run's events.
- `run.closeBuild`: `aria run close` builds the committed `HEAD` tree once and runs every `run.closeChecks` command on that build (spec 0031, #78). `aria run plan` shows the setting.
- A handoff finding may have a `bucket` (`BUG`, `SPEC`, `INTENDED` or `UPSTREAM`) and a `citation` (spec 0031, #75). `aria validate handoff` reports an invalid bucket, and treats an `INTENDED` finding whose citation does not resolve as `BUG`.

### Changed

- The `orchestrate` skill routes findings by bucket, runs `aria validate handoff` on every handoff with findings, and shows you the shortcuts that `aria run close` lists. `aria-execute` asks workers for `bucket` and `citation`.
- The `setup` skill says when the lint config has no import-boundary rule, and proposes `run.closeBuild` and a `checks` layer for a project with a build script or an end-to-end config.

### Fixed

- The text output of `aria run accept` escapes control characters in the names of changed files and in its findings.
- A run cancelled while `aria run close` runs its checks stays cancelled.

### Upgrading

- `aria run accept` now refuses added shortcuts by default, also in a project that already uses ARIA. To exempt a file, list it in `allows_shortcuts` of the task before you approve the plan. To turn the rule off, set `"guardRails": { "shortcuts": "off" }` in `aria.config.json`.

## 0.2.29 — 2026-12-29

Ships spec 0033.

### Changed

- The project page shows how many specs were delivered with ARIA, here and in other repositories, instead of the six sandbox specs (spec 0033). `site/scripts/count-delivered.mjs` counts the other repositories from local clones and stores only their names and totals.

## 0.2.28 — 2026-12-29

### Changed

- This repository's `AGENTS.md` says to open every pull request with `farofino-pr`, never with `gh pr create`. Nothing changes in the plugin.

## 0.2.27 — 2026-12-29

Ships spec 0030.

### Added

- `aria run accept` returns, and stores in the task's state, the event id and run id of each approval of a sibling worktree's run that it ignored, as `registry_ignored`. `aria status <run> --json` lists them for each task, also after `aria run create --carry`, and the `orchestrate` skill tells the Lead to show the list to you before `aria-review` or `aria run close`.

### Changed

- `aria run accept` refuses a handoff whose `status` is not `completed` before any check, records nothing and names `aria run fail`.
- `aria run accept` refuses a task when the directory of another run of this worktree disappeared from `.aria/runs/` since the task started, and names the run. Do not delete old runs while a task runs; putting the directory back clears the refusal.
- `aria run start` refuses a task that is `running`, changes nothing and names `aria run fail`.
- The push gate reads the command of a shell (`sh`, `bash`, `zsh`, `dash`, `ksh` or `fish`) that is an argument of a program it does not know, so a push or a release inside it is refused.
- The push gate refuses a call that nests commands too deeply or holds too many of them, whatever its words, and says so.
- The tool guard denies a shell glob that matches a file of the approval channel, however short its fixed text is, such as `node hooks/q*`, also after a `cd` or `pushd`. A name made of `*` and an optional extension stays allowed.
- While a task runs, the tool guard denies a subagent's Bash operand or option value that leads into `.git` or the repository's git directory, unless the command only reads, and any redirection that writes there.
- The `orchestrate` skill falls back to the manual protocol only when the Workflow tool is not offered or the `diagnosis` names a missing capability of the runtime. For any other `diagnosis`, the Lead does what it says.
- `aria-plan` returns `ok: false` when the recorded pre-review blocks, even if the one it just ran does not.

### Fixed

- Ordinary work in a sibling worktree, such as a new branch, a push with `-u`, a rejected approval or the approval of one of its runs, no longer makes `aria run accept` refuse a task here (#127). Any other change to the shared git config or the approval registry is still reported.
- An `aria run accept` that ends after another attempt took over the task, or after the task stopped running, writes nothing more and fails with `attempt superseded:`. `aria-execute` records no failure for it.
- When a `start` step gives no result, the `aria-execute` diagnosis says that one of those tasks shown as `running` has no worker, and to record `aria run fail` before running the workflow again.
- The tool guard's check for read-only commands counts a lone `-`, and every word after the first operand or after `--`, as an operand of `uniq`, so `uniq - <file>` is refused as a write.

### Upgrading

- Close or cancel open runs before you update. A task that is `running` during the update is refused by `accept` and has to be started in a new run.

## 0.2.26 — 2026-12-28

Ships spec 0024.

### Added

- `aria validate spec` and `aria validate graph` report a `verification` or `expect_red` command with an argument that names a git ref (it starts with `origin/` or `refs/`, or is `HEAD`, `HEAD~…` or `HEAD^…`), because checks run in a snapshot with no git repository.
- `aria validate graph` reports a task that can write under `.github/workflows/` when none of its `verification` commands is exactly `npm test`.
- `aria validate graph` reports a task not owned by `lead` whose `allowed_paths` cover the `tasks.md` of its own spec.
- The push gate applies these three rules to the specs whose files the branch changes compared with the default branch. All three are findings for a `Draft` or `Approved` spec and only `info` for any other status; a `Superseded` spec is not checked.
- Authoring rules: the `spec` skill and the tasks template say what the Lead writes at close-out; the `spec` skill says that checks run with no git repository and where a comparison with a branch belongs; the design template has a CI pipeline checklist; the `test` skill says not to replace `process.stdout.write` or `process.stderr.write` under `node:test`.

### Changed

- `aria validate spec` reports a spec whose execution graph cannot be built, for example one with `verification: npm test` on one line, and still checks the other specs. It is a finding for a `Draft` or `Approved` spec and `info` for a closed one. The push gate refuses such a spec with a message instead of an exception.
- The text output of the `aria validate` commands escapes control characters. The `--json` output does not change.

### Fixed

- `node --test test/traffic.test.mjs` reports all 17 of its tests instead of one.

### Upgrading

- A `Draft` or `Approved` spec that breaks one of the three rules gets findings at its next `validate`. An `Approved` spec in mid-run is refused at every push of a branch that changes the spec's files compared with the default branch, and correcting its `tasks.md` changes the approved plan, which then needs approval again.

## 0.2.25 — 2026-12-28

Ships spec 0029.

### Changed

- A `handoff_incomplete` failure repeated with an unchanged tree no longer blocks the task or run as "no progress" (#131). It still counts toward the limits of three failures of one defect and five of one task.
- `aria-execute` no longer gives `aria run accept` a handoff whose `status` is not `completed`: it records a failure instead. The `orchestrate` skill says to do the same by hand (#131).
- `aria-plan` runs the graph check, `run create` and `run plan` as three separate control steps, which adds two small agent calls per plan, and the script itself now stops before creating a run when the graph check fails (#126).

### Fixed

- `aria-execute` asks a worker for `understood` and `plausible_wrong`, which `aria run accept` requires, so a write task can be accepted on its first attempt (#131).
- The workflows now parse a command's JSON output themselves in their control steps, except those for `run start` and `run accept`, so the `controller` agent picking a wrong field no longer stops a run (#126). Output that cannot be parsed fails the step with a short quote of it; a failed `classify` counts as high impact.
- When the `accept` step gives no decision, `aria-execute` reads `aria status` before recording a failure, so an accepted task is not marked as failed. If `accept` times out or the status cannot be read, it records nothing and stops (#126).
- `aria-plan` keeps the security findings in its result and says so when the review could not be recorded (#126).

## 0.2.24 — 2026-12-27

Ships spec 0003.

### Added

- `/aria-orchestrator:release` skill (spec 0003): the steps from the readiness check to a verified release, with you choosing the version and approving the publication. Only you can start it, and it pre-approves no command. It stops in a project whose CI publishes or that forbids releasing by hand.
- `aria release verify <version>` (spec 0003): checks that the tag, the version files, the CHANGELOG and the GitHub release agree with the commit approved on this machine.

### Changed

- The `orchestrate` close-out reminds that a change consumers can observe needs a CHANGELOG entry under `## Unreleased`.
- The README's install command is pinned to a release, and the install section says how to update and why ARIA is not in the Anthropic Directory.

## 0.2.23 — 2026-12-27

Ships spec 0028.

### Added

- Spec commands (spec 0028): `aria spec next` prints the next spec number that no worktree and no local or remote-tracking branch uses, and `aria spec worktree <NNNN-slug> [--base <ref>]` creates a worktree and the branch `spec-<NNNN-slug>` for a new spec, from `origin/main` by default, without changing the shared `.git/config`. Both take `--json`. The `spec` and `orchestrate` skills say when to use them.
- Guard rule (spec 0028): while a run is unfinished in a worktree, the tool guard denies the main session a `git switch` or `git checkout` that changes `HEAD`, and a write under another spec's directory; the denial names `aria spec worktree`. A run whose manifest cannot be read counts as unfinished, and with `aria.config.json` missing or invalid every other write inside the checkout is denied until it is repaired. A subagent cannot run `aria spec worktree`.

## 0.2.22 — 2026-12-27

Ships spec 0002.

### Added

- Release tag gate (spec 0002): `aria release plan <version>` checks the commit of the remote's default branch and prints a release approval question. Only the owner's click on it lets that tag be pushed, as `git push origin <full commit>:refs/tags/<tag>`, and a GitHub release be created for it.

### Changed

- The push gate now accepts only known forms of `git push`. A plain `git push --tags` or `git push origin v1.2.3` is refused, as are `--follow-tags`, `--all`, `--mirror`, git config that would send tags along, git aliases that push, and `git send-pack`.
- A branch push chained after other commands, such as `npm test && git push`, is refused: push in a separate call. Only `cd` and a few `git` commands (`add`, `commit` and the like) may come before it in the same call.
- `gh release` is limited: `create` needs `--verify-tag`, an approved tag and no files; `edit` changes only title, notes, latest and prerelease; `upload`, `delete` and publishing a draft are for the owner by hand. `gh api` requests other than GET are limited to issue and pull request endpoints (never a merge) and a few GraphQL mutations.
- Subagents can no longer run `git push`, `aria release plan` or `gh release` (other than `view` and `list`), nor `aria release prepare` while a task runs (#128).
- The push gate and the tool guard check Monitor commands as they check Bash commands. `aria cleanup` still recognises a project hook that duplicates a plugin hook, with or without `Monitor` in its matcher.
- The read rules of read-only agents and of the `pr` agent are tighter: a newline or `&` that starts another command is refused.
- The README's "Hooks" table lists every entry of `hooks/hooks.json` with what it can deny and what it writes, and states the only network request a hook makes and what the gate does not cover.

## 0.2.21 — 2026-12-26

Ships spec 0001.

### Added

- Release commands (spec 0001): `aria release check` says whether the project can be released and which version the CHANGELOG implies, `aria release prepare <version>` writes that version into every version file and the CHANGELOG or writes nothing, and `aria release notes <version>` prints a released section. All take `--json`, and `aria.config.json` accepts an optional `release` object (`versionFiles`, `changelog`, `tagPrefix`).

## 0.2.20 — 2026-12-24

Ships spec 0026.

- Upgrade note (spec 0026): a run awaiting approval whose plan has a `lead` task needs a recorded pre-review (`record-review`, below) before its approval is accepted.
- Impact rules (spec 0026, #108): in this repository's `aria.config.json`, a change to `.nvmrc` now requires a `security` review, and one to `assets/brand/**` recommends it.
- Sigma fold (spec 0026, #109): `Σ`, `σ` and `ς` fold to one letter, so an impact rule with Greek text next to `*` no longer drops a required review.
- Run state and control files (spec 0026, #110): only the exact spelling `.aria/handoffs/` is outside the run state the tool guard protects. A case variant of `.claude/settings.json` in an agent's `allowedPaths` or a task's `allowed_paths` is reported by `aria validate config` and `aria validate graph`, and the approval check compares planned control-file edits folded.
- Recorded pre-review (spec 0026, #111): `aria run record-review <run-id> --file <path>` records the `security` pre-review of a plan, and a plan with a `lead` task is not approved until a pre-review of that exact plan is recorded and does not block dispatch. The plan workflow records it through the controller.

## 0.2.19 — 2026-12-24

Ships spec 0025.

- Stalled tasks (spec 0025): when a running task's territory has not changed for `run.stallMinutes` (an integer from 5 to 1440, default 30), `aria run observe` stops the loop and names it, without failing or unlocking anything. `aria run fail` accepts the `stalled` category, `aria status` shows each running task's last progress, and the `follow-run` skill sends one push notification on a stop and leaves the decision to the owner.

## 0.2.18 — 2026-12-23

Ships spec 0023.

- Traffic history (spec 0023): a daily workflow, `.github/workflows/traffic.yml`, keeps the repository's clone and view counts past GitHub's 14-day window in `traffic.json` on the orphan `traffic` branch, through `.github/scripts/traffic.mjs`. It pushes only when the file changed, runs only in `farofinolabs/aria-orchestrator`, and takes its App token from the `traffic` Environment.
- The Node 24 check (spec 0012) accepts `actions/create-github-app-token`, which runs on node24 since v3.

## 0.2.17 — 2026-12-23

Ships spec 0022.

- Upgrade note: a run created by 0.2.16 or earlier needs a new plan approval after this update, because the plan digest now carries `handoff_contract: 2`.
- Agentic verification (spec 0022): a `differential` task field makes `aria run accept` compare a rewrite with the baseline task's code, case by case, with owner-approved differences; `run.verificationBudgetSeconds` lists `slow` commands; handoffs carry `understood` and `plausible_wrong`. The `test`, `journeys`, `spec`, `orchestrate` and `pr-review` skills and the `test` agent gain the matching rules, and the journeys registry gets a feature map and driving steps. Ideas adapted from Addy Osmani's "Agentic Verification" (2026-10-14); the running-app idea is credited there to Lauren (`@poteto`).

## 0.2.16 — 2026-12-22

Ships spec 0021.

- Proven checks (spec 0021): `expect_red` makes the controller prove a red check before the implementation, `repeat` and `run.verificationRepeats` refuse flaky checks, `checks` and `check:<layer>` expand check layers, `run.closeChecks` run on `HEAD` at `aria run close`, and the spec skill and design template add a concurrency model section.

## 0.2.15 — 2026-12-22

Ships spec 0020.

- Test layers (spec 0020): the `test` skill and agent cover agent-usable checks, integration, end-to-end journeys and property tests; the new `/aria-orchestrator:journeys` skill keeps an owner-approved journey registry; `tests.protected` makes `aria run accept` refuse changes to existing protected tests the plan did not list.
- The run controller judges protected tests before crediting a change to another task, runs a `modifies_protected` task alone (by state, read-only tasks included), reads `aria.config.json` once at accept, blocks the run at the first `protected_test` refusal, and refuses `run create` and a task's first `run start` while a protected test differs from the run's base without an accepted exemption (spec 0020, R6.16 to R6.20).

## 0.2.14 — 2026-12-15

### Fixed

- The repository moved to `farofinolabs/aria-orchestrator`: the project site, README install command, config `$schema` URL and release workflow guard point to it, so releases publish again on merge.

## 0.2.13 — 2026-12-15

Ships spec 0019.

### Added

- `/aria-orchestrator:setup` adopts an `agents.config.json` and replaces an existing config after approval, and the new `/aria-orchestrator:cleanup` skill removes duplicated hooks, skills and agents (spec 0019).

## 0.2.12 — 2026-12-14

Ships spec 0018.

### Fixed

- While a task runs, the tool guard and `aria run accept`, `verify` and
  `fail` read the task's `allowed_paths`, owner and `verification` from the
  approved plan (`approved-plan.json`, checked against the approval digest)
  instead of `tasks.md`, so editing `tasks.md` mid-run cannot widen a task or
  swap its check (#102).

## 0.2.11 — 2026-12-14

Ships spec 0017.

### Fixed

- The tool guard refuses case variants of sensitive paths and `.git` paths, so
  a broad `lead` glob cannot overwrite a protected file on a case-insensitive
  disk (#100).
- `site/**` now matches an impact rule (#101).
- Governance and impact rules match paths regardless of case, so
  `.GitHub/workflows/x.yml` gets the same review as `.github/workflows/x.yml`
  (#103).
- The plan the owner approves shows each task's verification commands (#104).

## 0.2.10 — 2026-12-13

Ships spec 0016.

### Fixed

- A task owned by `lead` is accepted in the execution graph, and the spec and
  orchestrate skills say how it runs (#82). A `lead` task must declare its own
  `allowed_paths` and `verification`, outside every agent's territory and the
  sensitive set, normalised and in printable ASCII. `lead` is a reserved
  agent name, and a subagent typed `lead` never acts as the main session.

## 0.2.9 — 2026-12-12

- Fix: the approval question hook accepts the `model` and `context_window`
  payload keys that Claude Code 2.1.346 added to every hook call. Its key
  allow-list refused them as `unknown_payload_shape`, so no owner click
  could approve a plan. This was the real cause of the refusals 0.2.8 set
  out to fix; 0.2.8's key-order change stays, but did not unblock approval.

## 0.2.8 — 2026-12-11

- Fix: the approval question hook compares the questions Claude Code echoes
  back with the ones asked by structure, not by serialized text. The harness
  returns `multiSelect` after `options`, so every real click was refused as
  `unknown_payload_shape` and `aria run record-approval` found no approval.

## 0.2.7 — 2026-12-09

Ships spec 0015.

- Security: `aria usage` no longer follows a linked `<session>/workflows`
  directory (#85), prints names as code spans so GitHub does not render
  them as mentions or links (#86), and writes the Skipped lines and
  Warnings lists to stderr, leaving only the table on stdout (#87).

## 0.2.6 — 2026-12-09

Ships spec 0014.

- Fixed: `run create --carry` no longer loses accepted tasks when `run plan`
  runs again after an approval. The approved plan is kept apart from the
  presented one, and `--carry` lists each task it did not carry with a
  reason (#88).
- Security: a carried entry must match a completion the source run recorded
  (#80). `run create` and `run plan` are refused to subagents other than the
  plugin's `controller` agent (every workflow control step), and `aria
  usage` to every subagent, also behind options, redirections, quoting,
  shell prefixes and wrappers, subshells or `sh -c` (#89, #70 item 3).

## 0.2.5 — 2026-12-08

Ships spec 0013.

- Spec 0013: `aria usage <run-id>` reports the tokens a run used. The
  orchestrate close-out adds the table to the pull request description
  under `Token usage`.

## 0.2.4 — 2026-12-07

Ships spec 0012.

- Spec 0012: every merge on `main` ships a release. A script reads the
  version and a workflow tags and publishes it; a pull request check
  refuses a version that was not bumped.
- The orchestrate skill's close-out bumps the version and writes the
  CHANGELOG section where the project's `CLAUDE.md` or `AGENTS.md` requires
  a release on every merge.
- The README status line no longer names a version.
- A change under `.github/` now requires the `security` review (impact
  rule `ci-cd`), and the release job keeps no token in `.git/config`.

## 0.2.3 — 2026-12-07

Ships specs 0009 and 0011. A plan that would deadlock on its own red tests
is refused before the approval click; a re-created run can carry over the
tasks a cancelled run already accepted; and the carried list, and every
tree id read from run state, is validated before it is trusted, printed or
handed to git.

### Known issues

- Tool-guard residuals accepted in spec 0009 stay open in issue #70: a
  short glob that expands to an approval-channel file, programs that rename
  their own operands, and `aria run create` not being lead-only.
- The carried-task re-check does not tie an entry to a completion recorded
  in the source run (SEC-0011-F1, Low, issue #80). The carried list is
  still part of the plan the owner approves.

### Security

- The carried list a run read from its state is re-validated after
  `aria run create --carry`: `run plan` and `run record-approval` refuse a
  malformed or unbacked entry, and readiness and `run close` count such a
  task as pending (#72, SEC-0009-F2, SEC-0009-F3).
- Tree ids read from run state are checked before they reach git, so they
  never pass as options (#70, item 4).

### Added

- `aria validate graph` and `aria run create` refuse a plan whose
  full-suite task (`npm test`) would run the tests of an ancestor test task
  while a writer task for the same requirement is not an ancestor, a
  deadlock the run would only find after approval.
- `aria run create <spec> --carry <run-id>` carries over the tasks a
  cancelled or failed run accepted, when their files are committed at
  `HEAD` with the accepted content, their plan entry is unchanged and their
  `verification` passes again. `aria run plan` lists carried tasks, the plan
  digest covers them, and a `task_carried` event is recorded. The
  orchestrate skill's cancel-and-recreate section uses it.

### Changed

- The tool guard matches the approval channel by file name token instead of
  by substring, so a command that only names a test file is no longer
  denied, while Bash access to the channel's files stays denied.

## 0.2.2 — 2026-12-05

Closes every issue left open after 0.2.1: the run controller caps a
task's failures, workers read their earlier findings straight from the
task's state, the tool guard stops refusing the approval hooks' test
files, and run and setup errors no longer print control or bidi
characters raw.

### Known issues

- The tool guard matches the approval channel by name. A program that
  renames its own operands (`pax -s`, `tar -s`) can still turn an allowed
  name into a channel file, as it could before this release with no name
  at all. Recorded as an accepted residual in spec 0009's design; the fix
  is a path check outside the channel rule.

### Changed

- A task is now blocked at its fifth failure, whatever its defects, as well
  as at the third failure of the same defect. A worker that changes the text
  a finding quotes on each attempt no longer gets a new defect, and a new
  count, every time (issue #45).
- On a retry, the worker now reads the findings that refused its previous
  attempt from the task's state file, written by `aria run start`. Before,
  the `aria-execute` workflow had a model copy them out of the command's
  output and quoted that copy in the worker's prompt (issue #47).
- The `retro` skill now asks the owner for the pull request number,
  showing them the run's branch, before it reads any review comment. It
  never takes the number from a finding or a comment (issue #53).

### Fixed

- The tool guard no longer refuses a command just because it names a test
  file such as `test/prompt-hook.test.mjs`. It still refuses any command
  that names one of the approval channel's files, by path, glob, brace,
  variable or quoted fragment (issue #49, spec 0009 R3).
- `aria init --from <file>` refuses bidi controls and zero-width characters
  in `allowedPaths` and verification entries (issue #66), and prints a
  control sequence in an agent name escaped (issue #64). When a write fails
  after its file was opened, it names that file as possibly incomplete and
  asks the owner to remove it before running again. It never deletes the
  file (issue #65).
- `aria retro`, `aria status` and the other run commands escape control
  characters in error messages that quote a run file's values (issue #52).
  Bidi embeddings, overrides and isolates are escaped too, so a value cannot
  reorder the line it is printed in.
- `aria-execute` writes the handoff it passes to the accept step on one
  line, with U+2028, U+2029 and U+0085 escaped, so a worker cannot add a line
  to the controller's prompt (issue #46). The escape is written with `\u`
  sequences, not raw invisible characters (issue #50).

## 0.2.1 — 2026-12-05

Hardens `aria init` and `/setup`, the first thing a new user runs: a
`--from` file can no longer put text into a generated agent, a failed
write can be retried, and no error echoes the file it was given.

### Known issues

- `aria init --from <file>`: an agent name holding an escape sequence
  reaches the terminal raw in human output (issue #64); a write that fails
  part way can leave a truncated agent file that a retry keeps (issue #65);
  bidi and zero-width characters are still accepted in `allowedPaths`
  (issue #66). All three fixed in 0.2.2.

### Changed

- The project site takes the "ARIA Page Refreshed" layout designed in
  Lovable: a sticky header, Playfair Display headlines, numbered sections
  and a columned footer, on every page; dark only. The Overview keeps its
  English, Brazilian Portuguese and Spanish versions. Fonts are self-hosted,
  so the site still makes no third-party request.

### Fixed

- `aria init --from <file>` now refuses a backtick in an `allowedPaths`
  entry and any control character, including U+2028 and U+2029, in an
  `allowedPaths` or verification entry, so a supplied file cannot put
  unwanted text into a generated agent file (issues #38, #39).
- `aria init` writes `aria.config.json` last, so a failed write leaves no
  config that looks like a finished setup, and it reports the file that
  failed and the files already written, without a stack trace (issue #41).
- A `--from` file that is not valid JSON, or that has invalid values,
  unknown keys or an invalid forbidden pattern, is reported without
  echoing the file's content (issue #42).
- The `/setup` Write option now describes what it grants: each write agent
  and its paths, and the read-only agents as read-only (issue #40).
- The `plugin-guard-code` impact rule in this repository's
  `aria.config.json` now also matches `bin/**` and `skills/**`, so a change
  to the CLI or to a skill requires the `security` review, as spec 0008
  already stated (issue #54). `aria.config.json` itself was already
  covered by the governance list in `lib/impact.mjs`.

## 0.2.0 — 2026-12-04

ARIA now sets up a repository (`/setup`), lists its own commands (`/help`)
and learns from a closed run (`/retro`). Since spec 0004 it has been built
by running on itself.

### Known issues

- `aria init --from <file>`: a file the owner supplies can, through backticks
  or control characters in an `allowedPaths` entry, put unwanted text into
  the generated agent file; a failed write can leave a partial setup
  (issues #38, #39, #41, #42; fixed in 0.2.1).
- The impact rule that requires `security` for guard code does not yet
  cover `bin/**`, `skills/**` or `aria.config.json` (issue #54; fixed in
  0.2.1).

### Fixed

- A task that failed with an unaccepted change now keeps its owner and its
  territory busy. `aria run start` refuses a second task of the same owner or
  with overlapping `allowed_paths` until the first is accepted, and
  `aria run ready` lists the conflict instead of offering that task. Before,
  the second task's files leaked into the first task's retry (spec 0006,
  issue #36).
- A worker is told that `evidence` takes one key per requirement marked `ok`,
  each the exact R#.# (no ranges, groups or wildcards), with an example. A
  retry now receives the previous refusal verbatim, in `previous_findings`
  from `aria run start --json`, so it fixes the refusal instead of repeating
  it. When `ok` has no matching evidence key, the finding names the unknown
  keys (spec 0006, issue #37). The finding now names every stray key, and
  changing the keys between attempts no longer resets the limit of three
  (spec 0007). Earlier findings reach the retry quoted JSON-encoded, one per
  line (spec 0007).

### Removed

- `network` in `plugin.json`: Claude Code does not read it, and the
  Anthropic Directory refuses it as an unknown field.

### Added

- `aria retro <run-id> [--json]` and `/aria-orchestrator:retro`. The command
  lists, read-only, the defects, retried tasks and unfinished tasks of a
  closed run. The skill turns them, with the owner's notes, the session log
  and the pull request's review comments, into proposed checks, hooks or
  controller changes, each naming the prompt text it makes redundant, and
  writes at most one draft spec after the owner chooses. Method adapted from
  Matt Pocock's `retro` skill (MIT) (spec 0008).
- `/aria-orchestrator:setup` and `aria init [--dry-run] [--from <file>]`
  propose `aria.config.json` from the repository and write it, the `.aria/`
  ignore line and the agent files only after the owner approves. It never
  overwrites an existing config. `/aria-orchestrator:orchestrate` offers it
  when the config is missing, and `help` lists it as the first step
  (spec 0005).
- `/aria-orchestrator:help` lists every slash command, grouped, runs
  `aria --help` for the `aria` commands and ends with the three first steps.
  A test fails when a skill is missing from it (spec 0004).
- ARIA runs on its own repository: `aria.config.json` with two project
  agents in `.claude/agents/` (`engine` for `lib/`, `bin/`, `hooks/`,
  `workflows/` and `schema/`; `content` for skills, agent definitions,
  templates, locales and docs), the plugin's `test` and `security`, and
  specs in `docs/specs/`. An impact rule requires `security` for any change
  to the plugin's guard code (`hooks/`, `workflows/`, `lib/`, `schema/`,
  `.claude-plugin/`, `agents/`).
- The project site at https://aria-orchestrator.dev has four pages under a
  sidebar: Overview (English, Brazilian Portuguese, Spanish), Agentic SDLC,
  Setup and Skills (English). The Skills page is generated at build time
  from `skills/`, `agents/`, `hooks/hooks.json` and `workflows/`, and the
  build fails when an entry has no description.

## 0.1.0 — 2026-11-30

First release: the plugin ran six real specs in a sandbox (plan 0001,
phase P7; see `docs/validation/0001.md`), the last from approval to
`ready_for_review` with no step taken by hand.

### Added

- Repository scaffold: plugin and marketplace manifests, MIT license,
  `node:test` setup and CI (plan 0001, phase P0).
- Node.js policy: always the active LTS, currently 24, pinned in `.nvmrc`
  and used by CI and `engines`. A test enforces it: `.nvmrc`, `engines`,
  the test runtime, `node-version-file` in the workflows, and every GitHub
  Action pinned to a release that runs on Node 24.
- Engine (plan 0001, phase P1): `lib/` modules for config, spec parsing,
  execution graph, shared approval registry, run state (manifest, approval,
  concurrency, defects, locks) and evidence (tree delta, sensitive set,
  snapshot verification), extracted from bernardo-pet. Project values come
  from `aria.config.json`; runtime state lives in `.aria/`. Covered by
  `node:test` suites against temporary git repositories.
- Config (plan 0001, phase P2): JSON Schema in
  `schema/aria.config.schema.json`; the loader reports every problem at
  once, each with its location (`agents.api.mode`), and rejects unknown keys
  with a "did you mean" hint; starter config in `templates/aria.config.json`;
  `aria validate config` (`--root`, `--json`; exit 0/1/2). Tests keep the
  schema and the loader in step on the same corpus of valid and invalid
  configs.
- CLI, first part (plan 0001, phase P3.1): `aria validate spec`, `validate
  graph`, `validate handoff` (with `--base`, against the real change),
  `validate run`, `scope` and `classify`. The checks live in
  `lib/validate.mjs` and `lib/impact.mjs`. Changes to governance files
  always require `security`, from a list fixed in code. A required reviewer
  missing from `aria.config.json` is reported and fails `classify`. The
  root defaults to the git top level.
- CLI, run commands (plan 0001, phase P3.2a): `aria run create`, `plan`,
  `status`, `record-approval`, `start`, `verify`, `accept`, `ready`,
  `fail`, `resume`, `recover-lock` and `cancel`, ported from bernardo-pet
  `agent-run.mjs` into `lib/run-controller.mjs`. Plain or `--json` output;
  exit 1 on a refusal. Run ids, task ids, lock keys and defect categories
  are checked before use. An approval counts only when the plugin's own
  question hook wrote the event.
- Terminal layer and `aria status` (plan 0001 P3.2b, plan 0002 B2):
  `lib/experience/` turns the brand tokens into ANSI (true colour when the
  terminal says so, else the nearest basic colour), detects colour
  (`NO_COLOR`, `FORCE_COLOR`, TTY, CI, `TERM=dumb`) and Unicode (ASCII on
  the Linux console and the legacy Windows console), and has three
  verbosity levels. `aria status [<run-id>]` summarises a run with its next
  step. `--json` never carries an escape code. Phase P3 is done.
- Hooks (plan 0001, phase P4), wired in `hooks/hooks.json` and ported from
  bernardo-pet: the question hook (the only source of an approval; the
  template's text in `locales/en.json` and `locales/pt-BR.json`), the
  prompt hook, the tool guard (territory, sensitive set, read-only
  auditors, the `pr` agent, `Stop`), and the push gate with `aria gate`.
  The gate runs aria's own checks in-process instead of project scripts.
  `aria run plan` returns the exact `approval_question`, and
  `record-approval` now works end to end. Phase P4 is done.
- Skills, agents and workflows (plan 0001, phase P5), generalised from
  bernardo-pet:
  - skills `orchestrate`, `spec`, `interview`, `reality-check`,
    `doubt-review`, `source-grounding`, `pr-review`, `debugging`,
    `deprecation`, `presenter`, and stack-neutral `test` and `security`;
  - `follow-run`, the `/loop` tick that replaces bernardo's `.claude/loop.md`;
  - agents `controller`, `security`, `test`, `pr` and `presenter`;
  - workflows `aria-plan`, `aria-execute` and `aria-review`, which keep the
    manual protocol as a fallback;
  - spec templates in `templates/spec/`;
  - `aria validate contracts` (skill anatomy, agents, plugin-ignored
    fields, dead paths, and the project's `contracts.forbidden` rules, a new
    config key), `aria validate workflows`, and `aria run select` and
    `run observe` for `/loop`;
  - the tool guard recognises the plugin's agents under their plugin-scoped
    name, and `run select` belongs to the main session.

  Phase P5 is done. `THIRD_PARTY_NOTICES.md` credits the adapted material.
- End-to-end test (plan 0001, phase P6), `test/e2e.test.mjs`: a fixture
  repository with an `origin` runs the three workflows under a simulated
  workflow runtime. The owner clicks through the real question hook, and
  every agent's write and command first passes the real tool guard. It
  covers a full run (plan, click, execute, the Lead's commit, review, the
  loop stopping for review), a run that is never approved (a prefilled
  answer, a typed approval), an approval voided by a plan change, and a
  worker that writes out of territory: the guard denies the write, and a
  write around the guard is refused by `accept` until the third identical
  defect blocks the run. `aria-plan` no longer repeats an impact problem
  once per task. Phase P6 is done.
- First real validation (plan 0001, phase P7), in
  `docs/validation/0001.md`. Fixes from it:
  - `bin/aria`, so `aria` runs as a bare command from the plugin's `bin/`;
  - the tool guard no longer reads a heredoc's body as shell, unless an
    interpreter runs it, and treats `node < file` and `node <<EOF` as opaque
    `node`;
  - English is the stated default everywhere; `locale: pt-BR` only on
    request.
- Fixes from the second P7 run, with the workflows live:
  - `aria status` gives each task its `agent_type` (the project's agent,
    then the plugin's `aria-orchestrator:<owner>`), and `aria-execute`
    dispatches by it;
  - an owner agent that cannot start is recorded as a failure instead of
    leaving the task running;
  - `aria-review` reads gate exit codes the Bash tool does not show, and
    stops before the security review while the accepted change is
    uncommitted;
  - the tool guard allows `mkdir` of the directory a territory lives in.
- Fixes from the third P7 run:
  - `aria run close` moves a run whose tasks are all accepted and whose
    change is committed to `ready_for_review`; `aria-review` runs it once
    the gates pass and nothing blocks closing;
  - `aria-execute` has the controller write each handoff with the Write
    tool, records a failure when `aria run accept` errors before deciding,
    and fixes the shape of the worker's `verification` entries;
  - every workflow returns `tokens` (its own spend) and `turn_tokens`, and
    `tokenLimit` counts the workflow's own spend;
  - the stop hook and the `orchestrate` skill tell the Lead to end the turn
    while a workflow holds a running task, instead of polling it;
  - the skill forbids editing a worker's handoff, and the `security` agent
    stays inside the repository under review.
- Fixes from the fourth P7 run:
  - `aria run close` checks only the files of the accepted change and
    releases the run's locks;
  - a retry keeps the base tree of the task's first attempt, so a failed
    attempt's change is still checked against the territory and listed by
    `cancel`;
  - `aria run accept` reads an absolute path inside the repository as its
    relative path;
  - `aria-execute` writes each attempt's handoff to its own file, and takes
    `maxRounds`; a token limit that stops it before any round says so.
- Fixes from the fifth P7 run:
  - the start step of `aria-execute` requires the attempt number, which
    names the handoff file;
  - the tool guard denies a subagent a heredoc fed to an interpreter as
    opaque code, instead of reading its body as shell.
- Sixth P7 run: one spec from approval to `ready_for_review` with no step
  taken by hand; it confirmed the fifth run's fixes and closed P7.
- `network.hosts` in `plugin.json`: `github.com` and `api.github.com`, which
  `gh` reaches from the `pr-review` and `follow-run` skills.
- Model and token control: `lib/model-policy.mjs` fixes the model and
  effort of every agent and skill the plugin ships (`presenter` moves to
  Haiku, `orchestrate` to medium effort, `reality-check` to low).
  - `aria validate contracts` enforces the table on the plugin, and reports
    a project agent without `model` or `effort`, which would run on the
    session's.
  - `aria validate workflows` reports an `agent()` that names no model;
    `aria-plan`'s reality check now names Sonnet at medium effort.
  - Every workflow returns the tokens spent, and `aria-execute` takes
    `tokenLimit`, checked between rounds.
- Project page: the name's meaning, "Agentic Reasoning and Intelligent
  Automation", right under "ARIA". The language and theme controls now
  stack above the page: on a phone, `<main>` covered them and a click on
  the theme button or a language link did nothing.
- Project page at https://aria-orchestrator.dev (`site/`, its own package):
  - React prerendered to static HTML, in English, Brazilian Portuguese and
    Spanish, with light and dark themes;
  - install commands, phase status from `docs/plan/status.json`, and the
    latest GitHub releases;
  - an author footer;
  - served by a Cloudflare Worker that also redirects `www`, and deployed
    by `.github/workflows/site.yml` on pushes to `main` and on published
    releases.

  GitHub Pages is retired: its workflow is removed and the repository
  homepage points at the new domain.
- Brand identity (plan 0002, phase B1): approved logo and its vector,
  monogram, favicon, app and Open Graph variants; `brand-tokens.json`
  (colours, status colours and symbols with ASCII fallbacks, fonts, copy);
  `docs/brand/identity.md`; README header; plugin icon; static landing page
  in `site/`, published to GitHub Pages. Below the logo it shows the name,
  the descriptor and the slogan, in Snow and Violet.
