# Tasks: release tag gate

**Spec ID:** 0002
**Status:** Implemented (runs 20261226T190757Z-3ef06a, 20261226T222734Z-221a33 and 20261227T021234Z-6a6ae1; release 0.2.22); every R#.# verified by `npm test` (1615/1615) and the final security review (no Critical or High finding). Known issues, accepted by the owner: SEC-0002-P37, P46, P47 and P56 to P61 (design.md §4); follow-up for P56 to P61 is #133.

- [x] **T1** Add the release question's texts in every locale (`content`) → R1.5

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - locales/en.json
    - locales/pt-BR.json
  verification:
    - npm test
  ```

- [x] **T2** Write the failing tests for R1 to R5 (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R2.12, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R4.1, R4.2, R5.1, R5.2, R5.3, R5.4

  One test per criterion in `test/release-gate.test.mjs`, running the hooks
  as processes against temporary repositories with a bare `origin`. R1.2
  covers each refusal, an empty `## Unreleased` that is accepted, and a
  local tag at the approved commit that is accepted. R1.4 covers pre-filled
  answers, a subagent payload and a changed option. R1.1 covers a stale
  `refs/remotes/origin`; R1.3, a branch and a tag named as the 12 digits, and a
  question for a commit outside the default branch.
  R1.6 changes the config in the working tree after the commit, and adds a
  replace ref. A missing object is refused without a fetch. R2.1 and R2.3 cover every example the criteria refuse, each
  allowed option once, a tag that exists only on the bare origin
  (`HEAD:v0.2.21`), a commit outside the default branch, and an approval
  with another hook digest. R2.4 pushes the same version twice, and twice
  at once, and once after two clicks. R2.6 sets each key in a global config made for the test, and
  checks that a plain branch push without them is still allowed. R2.7
  covers each separator, asserts the approval is still unconsumed (as does
  R2.8), and checks that `git add … && git commit … && git push` is
  allowed. R2.9 covers `git push`, `git` and `gh release create` split
  over lines. R2.10 and R3.9 define an alias in a test config directory,
  in both git syntaxes and as a chain. R3.5 adds a second remote, with and
  without `origin` as gh's default.
  R2.6 also sets a `branch.<name>.merge` that is a tag. R2.11 uses a
  second clone with its own `origin`, with and without a registry, and a
  `pushurl`. R2.12 repeats one refusal and one allowed command of each
  hook through Monitor, and a Monitor call without a `command`. The `gh`
  stub fails unless it gets the environment of R3.9.
  R3.1 to R3.8 cover every example and allowed option of the criteria,
  every method, field and endpoint spelling of R3.3, and an `origin` that
  cannot be reached. R4.1 covers `git -C <dir> push` and a split line.
  R4.2 covers `release check` and `release notes` staying allowed. No test
  may reach the network or read the user's own git or `gh` config; `gh`
  itself is a stub on `PATH`.

  R5.1 to R5.4 go in `test/hooks-disclosure.test.mjs`: it parses the
  README's "Hooks" table and `hooks/hooks.json` and compares event, matcher
  and script both ways, requires the denies and writes cells to be filled,
  requires the paths design.md §1 names in the rows of the question hook
  and the push gate, and requires the network statement of R5.3.

  In `test/push-gate.test.mjs`, move `git push --tags` out of the allowed
  commands and assert its refusal (R2.3), and set `GIT_CONFIG_GLOBAL` and
  `GIT_CONFIG_NOSYSTEM` at the top so that R2.6 does not read the
  developer's config (SEC-0002-P19); change no other test. In
  `test/hooks-wiring.test.mjs`, only change the two matchers that R2.12
  extends.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - test/release-gate.test.mjs
    - test/hooks-disclosure.test.mjs
    - test/push-gate.test.mjs
    - test/hooks-wiring.test.mjs
  expect_red:
    - node --test test/release-gate.test.mjs
    - node --test test/hooks-disclosure.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/hooks-wiring.test.mjs
  verification:
    - node --check test/release-gate.test.mjs
    - node --check test/hooks-disclosure.test.mjs
    - node --check test/push-gate.test.mjs
    - node --check test/hooks-wiring.test.mjs
  ```

- [x] **T3** Implement the release approval, the tag gate and the `gh` checks (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R2.12, R2.13, R2.14, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R4.1, R4.2, R4.3, R5.3

  As in design.md §1. Runs after T4 because its check is the whole suite,
  which holds T2's test of the README. `hooks/prompt-hook.mjs` changes only
  by the `GIT_NO_LAZY_FETCH` line.

  Implemented in run 20261226T222734Z-221a33 (0f2418d), except R2.13, R2.14
  and R4.3, which its final review found (SEC-0002-P43 to P45, P49): this
  attempt adds those three, in `lib/push-gate.mjs` and
  `hooks/tool-guard.mjs`, and changes nothing else.

  ```yaml task-meta
  id: T3
  depends_on: [T2, T4, T5, T6, T7]
  allowed_paths:
    - lib/approval-template.mjs
    - lib/approval-registry.mjs
    - lib/push-gate.mjs
    - lib/release.mjs
    - hooks/question-hook.mjs
    - hooks/push-gate.mjs
    - hooks/prompt-hook.mjs
    - hooks/tool-guard.mjs
    - bin/aria.mjs
  verification:
    - node --test test/release-gate.test.mjs
    - node --test test/release-gate-review.test.mjs
    - node --test test/push-gate.test.mjs
    - npm test
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Rewrite the README's "Hooks" section, one row per `hooks.json` entry with what it denies and writes, including the gate; state the accepted risks of design.md §4, the ruleset that covers hidden pushes and the comparison of the 12 digits; document `aria release plan` beside the other `release` commands; add the CHANGELOG entry under `## Unreleased` (`content`) → R5.1, R5.2, R5.3, R5.4, R5.5

  Written in run 20261226T190757Z-3ef06a (ec6f0cc), except R5.5, which the
  final review found (SEC-0002-P48, P50, P55): this attempt adds those
  statements, and checks the section against the code of T3.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T5, T7]
  allowed_paths:
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/hooks-disclosure.test.mjs
    - node --test test/hooks-limits.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Add `Monitor` to the matchers of the push gate and the tool guard in `hooks/hooks.json` (`engine`) → R2.12

  Only the two matchers change. Runs before T4, whose check compares the
  README's table with this file; T3 makes the hooks read a Monitor command.

  ```yaml task-meta
  id: T5
  depends_on: [T2]
  allowed_paths:
    - hooks/hooks.json
  verification:
    - node --test test/hooks-wiring.test.mjs
  ```

- [x] **T6** Keep `aria cleanup` finding a project hook that duplicates a plugin hook, now that the plugin's matchers hold `Monitor` (`engine`) → R2.12

  `lib/cleanup.mjs` compares the event and the exact matcher text, so T5
  made a project's `Bash` hook stop counting as a duplicate of the push
  gate (25 failures in `test/cleanup-cli.test.mjs`, found by T3 in run
  20261226T190757Z-3ef06a). A project matcher equal to a plugin matcher
  with or without its `Monitor` alternative is a duplicate; any other
  difference still is not. The existing tests stay as they are.

  ```yaml task-meta
  id: T6
  depends_on: [T5]
  allowed_paths:
    - lib/cleanup.mjs
  verification:
    - node --test test/cleanup-cli.test.mjs
  ```

- [x] **T7** Write the failing tests for the final review's findings (`test`) → R2.12, R2.13, R2.14, R3.10, R4.3, R5.5

  In new files only, since the existing ones belong to accepted tasks.
  `test/release-gate-review.test.mjs` covers R2.13, R2.14, R3.10 and R4.3,
  with every example of each criterion, refused and allowed, through the
  hooks as processes, for the main session and for a subagent, with the
  isolation of T2 (no network, no user config, a stub `gh`).
  `test/hooks-limits.test.mjs` requires each statement of R5.5 in the
  README's "Hooks" section. `test/cleanup-monitor.test.mjs` proves T6's rule
  (R2.12, SEC-0002-P39) and is green from the start: project hooks on `Bash`
  and `Bash|Monitor` are listed; `AskUserQuestion|Monitor`, `Monitor` and a
  `PreToolUse` hook with no matcher are not. R3.10 is already implemented,
  so its tests are green from the start too. The allowed examples run in a
  fixture with no running task, except those of R4.3.

  ```yaml task-meta
  id: T7
  depends_on: [T6]
  allowed_paths:
    - test/release-gate-review.test.mjs
    - test/hooks-limits.test.mjs
    - test/cleanup-monitor.test.mjs
  expect_red:
    - node --test test/release-gate-review.test.mjs
    - node --test test/hooks-limits.test.mjs
  verification:
    - node --check test/release-gate-review.test.mjs
    - node --check test/hooks-limits.test.mjs
    - node --test test/cleanup-monitor.test.mjs
  ```

## Done criteria

- [x] Every R#.# verified by `npm test`, with every earlier test still green.
- [x] The security review before dispatch and before close, as `plugin-guard-code` requires.
- [x] `Status:` updated in the three files.
