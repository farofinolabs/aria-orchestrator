# Design: release tag gate

**Spec ID:** 0002
**Status:** Implemented (runs 20261226T190757Z-3ef06a, 20261226T222734Z-221a33 and 20261227T021234Z-6a6ae1; release 0.2.22); every R#.# verified by `npm test` (1615/1615) and the final security review (no Critical or High finding). Known issues, accepted by the owner: SEC-0002-P37, P46, P47 and P56 to P61 (design.md §4); follow-up for P56 to P61 is #133.

## 1. Approach

- **Template.** `locales/en.json` and `locales/pt-BR.json` gain a `release`
  block beside `approval`: "Publish release {version} at commit {prefix}?",
  "Yes, publish {version}", "No". `lib/approval-template.mjs` gains
  `releaseQuestion` and `matchReleaseTemplate`, built like the plan's,
  with a semver group for `{version}` (R1.5).
- **Recording.** `hooks/question-hook.mjs` tries the release template after
  the plan template, with the same pre-check mark and payload checks
  (R1.3, R1.4). `lib/approval-registry.mjs` gains a `release_approval` line
  type (`event_id`, `version`, `commit`, `hook_digest`, instant) and a
  `release_consumed` line type, with the same exact-key-set and exclusive
  creation rules.
- **Plan.** `aria release plan <version>` (in `bin/aria.mjs`, over
  `lib/release.mjs` from spec 0001) takes the name of the default
  branch from `defaultBase` and its commit from `git ls-remote`, reads the version files and the CHANGELOG at that
  commit with `git show`, looks the tag up locally and on the remote, and
  prints the question (R1.1, R1.2). It does not call `checkRelease`, which
  reads the working tree and expects entries under `## Unreleased`. The
  tag name is checked with `git check-ref-format` (SEC-0001-F6).
- **Push gate.** `pushIntent` gains `"tag"`, read from the source and the
  destination of each refspec; `readCommand` stops skipping tag pushes. A
  new `checkTagPush` accepts only the form of R2.1, reads the registry,
  checks that the commit is reachable from `defaultBase`, reads the version
  files and the CHANGELOG at the commit through the same function as
  `release plan`, and claims the approval with an exclusive file creation,
  as `claimEvent` does, before it allows the push (R2.1 to R2.5, R2.7,
  R2.8). `claimEvent` lets the same run claim twice; this claim refuses any
  existing file. An approval is spent when a `release_consumed` line of its
  version comes after it in the registry (R2.4). None of this uses the
  network. `pushIntent` no longer returns early for a deletion: the closed
  list is read first (R2.3).
- **Push config.** Every push, a branch push included, reads the effective
  config with plain `git config`, not `hardenedGit`, which drops the global
  file (R2.6). Reading a config runs nothing from the repository.
- **Closed list.** After joining backslash-newlines (R2.9) and before the
  hint test, a segment headed by `git` or `gh` is parsed; its subcommand
  decides. A built-in subcommand other than `push`, `send-pack`, `release`
  and `api` passes unread, so `git commit -m "fix git push"` still passes.
  An unknown global option on a segment that holds the word `push` is
  refused. What R2.3 and R3 do not list is refused with the accepted form.
  The rule on what precedes a branch push (R2.7) lives in `gate`, not in
  `readCommand`, whose tests read `true & git push origin HEAD`.
- **Where it runs.** `checkTagPush` and the `gh release` checks go through
  the worktree confinement that `prepare` already does for a branch push,
  and take the registry from `CLAUDE_PROJECT_DIR`, where the question hook
  records (R2.11). The URLs come from `git remote get-url --all origin`,
  with and without `--push`.
- **Monitor.** Each hook reads a Monitor `command` as a Bash command at its
  entry point, once, so that no later rule has to name the tool. The
  matchers in `hooks/hooks.json` gain `Monitor` (R2.12).
- **No hidden network.** Each hook sets `GIT_NO_LAZY_FETCH=1` in its own
  `process.env` before anything else; `hardenedGit` passes it on (R5.3).
- **Aliases.** A git or `gh` subcommand that is not built in is looked up
  in the config or with `gh alias list`, both local (R2.10, R3.9). The git
  commands installed here come from `git --list-cmds=main,others`.
- **Reads at the commit.** `aria.config.json` at the commit goes through
  `normalizeConfig`. Those reads, the ancestry check and the prefix
  resolution pass `--no-replace-objects` as the first argument to
  `hardenedGit`, and `GIT_NO_LAZY_FETCH=1` through its `env` option, so
  `lib/run-evidence.mjs` does not change (R1.6). The question hook runs the
  same local checks through the same function before it records (R1.3).
- **Resolving the prefix.** The question hook lists the objects with
  `git rev-parse --disambiguate=<prefix>`, keeps the commits, and needs
  exactly one (R1.3). `git rev-parse <prefix>` would prefer a ref of that
  name.
- **`gh`.** `hooks/push-gate.mjs` also reads `gh release create`,
  `gh release edit` and `gh api` (R3.1 to R3.3, R3.5 to R3.9); the remote
  tag is read with `git ls-remote --tags origin`. One function decides
  whether a `gh api` command is a GET, from its parsed arguments, for the
  hook and for the `pr` allowance in `hooks/tool-guard.mjs` (R3.4). The
  tool guard denies subagents the commands of R4.1 and, while a task runs,
  `aria release prepare` (R4.2).
- **Commands that run commands.** The reader of `lib/push-gate.mjs` that
  finds every `git` and `gh` treats `submodule foreach`, `rebase --exec`
  and `bisect run` as runners, like `xargs`, and reads what they run as
  wrapped. Both hooks use that reader, so one change covers both; an
  appending runner with no subcommand is refused in each (R2.13).
- **Refusals of a push** get the accepted form in one place, in `gate`
  (R2.14).
- **The `pr` allowance** parses the command and needs exactly one, as
  `prApiAllowed` does; the read rules of `auditorCommandProblem`, shared by
  every read-only agent, treat a newline and a lone `&` as chaining (R4.3).
- **Remote lookups.** `plan` and R3.2 use the lookup of `lib/release.mjs`,
  which ignores the global config, credential helpers included
  (SEC-0001-F5). A private HTTPS remote can fail it; the refusal and the
  README name that cause.

- **Disclosure.** The README's "Hooks" table becomes one row per
  `hooks.json` entry (seven today, with `SubagentStop`), with columns for
  event, matcher, script, what it can deny and what it writes:
  `.git/aria/approval-events.jsonl`, the pre-check marks and the
  `consumed/` files beside it,
  `.aria/` run state, or nothing. `test/hooks-disclosure.test.mjs` keeps
  the table and `hooks.json` in step (R5.1 to R5.4). This prepares the
  submission to the Anthropic Directory after v0.2.

## 2. Interfaces and data

- `locales/*.json`: `content`.
- `lib/approval-template.mjs`, `lib/approval-registry.mjs`,
  `lib/push-gate.mjs`, `lib/release.mjs`, `hooks/question-hook.mjs`,
  `hooks/push-gate.mjs`, `hooks/prompt-hook.mjs`, `hooks/tool-guard.mjs`,
  `hooks/hooks.json`, `bin/aria.mjs`: `engine`.
- `test/release-gate.test.mjs`, `test/hooks-disclosure.test.mjs`,
  `test/push-gate.test.mjs` (its allowed list holds `git push --tags`,
  which R2.3 refuses) and `test/hooks-wiring.test.mjs` (it pins the
  matchers that R2.12 changes): `test`.
- `test/release-gate-review.test.mjs`, `test/hooks-limits.test.mjs` and
  `test/cleanup-monitor.test.mjs`, for the findings of the final review:
  `test`.

## 3. Migrations and rollout

The registry file gains two line types; old lines stay valid. An installed
plugin keeps the old gate until it is updated: the gate guards the version
of the plugin that is installed, not the one in the working tree.

## 4. Risks and alternatives considered

- Commands the owner types are not seen (non-goal). A GitHub ruleset on
  `v*` tags would cover them; left to the owner.
- **Closed list, not a list of bad spellings** (owner decision,
  2026-12-26). Two security reviews each found new spellings that a list of
  refusals missed. The cost is that some harmless commands are refused:
  `npm test && git push` must become two calls, and text about `gh release`
  in a heredoc may be read as a command; use a file (`--body-file`).
- **Accepted risk: hidden commands.** The gate reads the text of one Bash
  call. It does not see a push made by a script file, a git hook, a
  `package.json` script, another language, an MCP tool, `gh workflow run`,
  `gh pr merge` or a `gh` extension. The gate stops a mistake or a
  shortcut, not an agent set on hiding a push; a GitHub ruleset on the tag
  pattern is the control for that, and the README says so.
  The same holds for a request to GitHub's API by another client (`curl`
  with `gh auth token`), text piped to a shell (`echo … | sh`), and
  `git fetch --upload-pack=<command>` before a push (SEC-0002-P50).
- **Known risk: a config changed and used in one call** (SEC-0002-P46). The
  gate reads git aliases before the call runs, so redefining an existing
  alias, or writing git's or gh's config file directly, and using it in the
  same call is judged on the old value. Only deliberate evasion does this.
  A new git alias is refused as an unknown subcommand, and R3.10 covers
  `gh alias set` and a moved gh config.
- **Known risk: gh's default repository with one remote** (SEC-0002-P47).
  R3.5 checks `gh-resolved` only when `origin` is not the only remote. In a
  fork's clone whose only remote is `origin` but whose gh default is the
  parent, `gh release edit` acts on the parent, if the user can write there.
- **Known risk: other shells** (SEC-0002-P37). The matchers cover `Bash` and
  `Monitor`. A PowerShell tool, where Claude Code offers one, is not
  matched; whether it exists was not verified.
- **Known risk: a shell string under an unknown launcher** (SEC-0002-P56,
  Medium, accepted by the owner on 2026-12-27, #133). In
  `poetry run bash -c 'git push --tags'` the launcher is not on the gate's
  list and no word is exactly `git`, so the push is not seen. The same
  launcher followed by a plain `git push` is refused.
- **Known risks, Low** (#133): `git` or `gh` with no visible subcommand
  after an unknown program or runner option (P57); a git alias that expands
  to `submodule foreach`, `rebase --exec` or `bisect run` with a push (P58);
  nested `find -exec`, read in exponential time, which could outlast the
  hook's timeout (P59); zsh's `=(…)` in the read rules (P60); and two false
  refusals, a heredoc after a title that names an interpreter and a search
  pattern that holds a push under `xargs` (P61).
- **A branch push names the current branch only as the hook sees it.**
  `git checkout other && git push origin HEAD` pushes `other`, while the
  checks read the branch before the call. R2.7 allows it, no tag leaves,
  and CI is the guarantee for branches.
- **Accepted risk: a rewritten local ref** (SEC-0002-P28). The hooks check
  that a commit is on the default branch against the local
  `refs/remotes/origin`, without the network, and a session can rewrite
  that ref. The click is still needed. The README tells the owner to
  compare the 12 digits with the default branch on GitHub before clicking.
- The approval is consumed before the push runs, since the hook sees only
  the command: a push that then fails needs a new click.
- One exact push form instead of reading every spelling (owner decision,
  2026-12-26). The push names the approved commit, so moving the local tag,
  even from a parallel tool call, publishes nothing else. The published tag
  is lightweight; spec 0003 R2.2, which asks for an annotated tag, must
  change before it is planned.
- `gh release edit` cannot publish a draft from the session (R3.6), nor can
  `gh release upload` or `delete` run there (R3.1): the
  owner does it by hand, or the release is created with R3.2.
- T3 writes `bin/aria.mjs`, which its own `validate contracts` check runs
  (SEC-0002-P7): accepted, since the tests are outside its paths; the final
  security review reads that diff.

## 5. Verification

`npm test`: `test/release-gate.test.mjs` runs the hooks as processes, as
`test/tool-guard.test.mjs` does, against temporary repositories with a
bare `origin`.
