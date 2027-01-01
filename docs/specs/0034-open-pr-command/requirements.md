# Requirements: the command that opens pull requests

**Spec ID:** 0034
**Status:** Draft

## 1. Summary

A project whose only developer is also its code owner needs its pull requests
opened by another identity, because nobody can approve their own. Today ARIA
leaves this to prose in `AGENTS.md`, and nothing stops an agent from running
`gh pr create` with a personal account. This spec adds an option to
`aria.config.json` that names the project's command for opening pull requests,
makes the `orchestrate` skill and the `pr` agent use it, and makes the push
gate refuse the usual ways around it.

## 2. Goals

- A project names its command once, and every agent uses it.
- With the option set, `gh pr create` is refused with a message that names the
  command to use.
- A project without the option sees no change.

## 3. Non-goals

- Creating a bot, a GitHub App or a token. The command is the project's own,
  such as `farofino-pr` of `farofinolabs/pr-bot`.
- Running the command from ARIA's code. The Lead or the `pr` agent runs it.
- Marking a pull request ready, editing or merging it: the author does not
  change, so the project's own rules still apply.
- Stopping someone who means to get around it. The gate catches the habit of
  running `gh pr create`; branch protection is what enforces the approval.

## 4. User stories and acceptance criteria

### R1. As the owner, I want to name the command that opens pull requests in the config, so that every agent finds it in one place

- **R1.1** `aria.config.json` SHALL accept an optional `pullRequest` object
  with one required key, `command`: a non-empty array of non-empty strings,
  the program followed by its fixed arguments. Example:
  `"pullRequest": { "command": ["farofino-pr"] }`.
- **R1.2** IF `pullRequest` is not an object, has an unknown key or no
  `command`, or `command` is not such an array, THEN `aria validate config`
  SHALL report it with its location.
- **R1.3** IF an item of `command` holds whitespace, a control character or a
  character other than letters, digits and `@%+=:,./_-`, or the program starts
  with `-`, THEN `aria validate config` SHALL report that item. `farofino-pr`
  and `./scripts/open-pr.mjs` are accepted; `farofino-pr --ready` as one item
  and `$(x)` are not.
- **R1.4** IF `command` runs `gh pr create` itself (its first three items are
  `gh`, `pr` and `create` or `new`), THEN `aria validate config` SHALL report
  it, because the gate of R3 would refuse it.
- **R1.5** The JSON schema SHALL describe the option with the same limits.

### R2. As the Lead, I want to know how to call the command, so that the draft pull request is opened the same way in every project

- **R2.1** WHERE `pullRequest.command` is set, the `orchestrate` skill SHALL
  tell the Lead, in step 5, to push the branch first and then open the draft
  with that command, followed by `--title <text> --body-file <path>`, and by
  `--base <branch>` when the target is not the repository's default branch.
- **R2.2** The skill SHALL say that the command opens a draft, exits with 0
  and prints the pull request's URL, and that on any other result the Lead
  stops and tells the owner, and never opens the pull request with `gh` or
  another account.
- **R2.3** WHERE the option is not set, the skill SHALL keep today's text: the
  project's own conventions say who opens the pull request.
- **R2.4** The `pr` agent SHALL follow the same rule when it opens a pull
  request.
- **R2.5** The README SHALL document the option, the arguments of R2.1 and the
  result of R2.2, with one example.

### R3. As the owner, I want the gate to refuse the other ways of opening a pull request, so that a habit does not open one I cannot approve

- **R3.1** WHERE `pullRequest.command` is set, IF a Bash call runs
  `gh pr create` or its alias `gh pr new`, with any option, THEN the push gate
  SHALL refuse the call and name the configured command.
- **R3.2** WHERE it is set, IF a call sends a POST to `repos/<owner>/<repo>/pulls`
  with `gh api`, THEN the push gate SHALL refuse it with the same message. A
  POST to `repos/<owner>/<repo>/pulls/<n>/comments` and a PATCH of
  `repos/<owner>/<repo>/pulls/<n>` keep today's answer.
- **R3.3** R3.1 and R3.2 SHALL hold for a wrapped command wherever the gate
  already reads one, as in `bash -c 'gh pr create'` and
  `poetry run bash -c 'gh pr create'`.
- **R3.4** `gh pr create --help`, `gh pr view`, `gh pr list`, `gh pr ready`,
  `gh pr edit` and text that only mentions `gh pr create`, such as a commit
  message, SHALL keep today's answer.
- **R3.5** WHERE the option is not set, or the project has no
  `aria.config.json`, the gate SHALL give the answer it gives today to every
  command of R3.1 to R3.4.
- **R3.6** IF `aria.config.json` exists and cannot be read as a valid config,
  THEN the gate SHALL refuse the commands of R3.1 and R3.2, and say that the
  config is invalid.

## 5. Constraints and assumptions

- The option changes the push gate and the config, so the spec needs a
  `security` pre-review and a final review.
- `aria.config.json` is already a governance file. A task that changes it is
  high impact, so removing the option is seen in review.
- The config is read from the repository the call runs in, as the gate does
  for its other rules.

## 6. Open questions

Decided by the owner on 2026-12-29: this repository sets the option to
`farofino-pr` in the same release, as a close-out step of the Lead, because no
agent owns `aria.config.json`. Spec 0035 is implemented before this one.

For the owner, before the plan:

1. Should R3 also stop the owner's own `gh pr create` typed with `!` in the
   prompt? Proposed: no. The gate only sees the calls of agents.
