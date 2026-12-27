# Tasks: release skill

**Spec ID:** 0003
**Status:** Draft

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task.
     Not to be planned before spec 0002 is merged (requirements.md §5). -->

- [ ] **T1** Write the failing tests for R1 to R3 (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R3.1, R3.2, R3.4

  `test/release-verify.test.mjs` (R1): one test per criterion, against
  temporary repositories with a bare `origin` and a stub `gh` on the `PATH`.
  R1.1 is the end-to-end case of design.md §5, with the hooks run as
  processes. R1.2 covers no approval, an approval not consumed, a missing
  tag, a tag at another commit, an annotated tag at the approved commit, and
  two consumed approvals of one version at different commits, where only the
  newest counts.
  R1.5 breaks two conditions at once and expects both findings. R1.6
  changes the config, a version file and the CHANGELOG in the working tree
  after the release and still expects exit 0. R1.7 covers an unreachable
  `origin`, a `gh` that fails to authenticate, one that does not answer
  within the limit and no `gh` at all; the stub writes a marker to stderr and
  `origin` has a credential-like URL, and neither reaches stdout, stderr or
  `--json`. R1.9 covers, with a second remote, `origin` marked, the other
  marked, both and none; and with `origin` alone, unmarked, `base` and
  another repository; and a second remote with its mark defined only in a
  temporary global git config. No test
  reaches the network or reads the user's own git or `gh` config.

  `test/release-skill.test.mjs` (R2, R3): the steps of R2.2 by their
  commands, in order; the statements of R2.3, R2.4, R2.7 and R2.8; the
  frontmatter of R2.10; the `orchestrate` reminder, with the old sentence
  gone; the notices row; the install section with the
  placeholder, the link and no literal version (R3.4).

  `test/help-skill.test.mjs`: add `release` to the `Start` group (R2.9);
  change nothing else.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/release-verify.test.mjs
    - test/release-skill.test.mjs
    - test/help-skill.test.mjs
  expect_red:
    - node --test test/release-verify.test.mjs
    - node --test test/release-skill.test.mjs
    - node --test test/help-skill.test.mjs
  verification:
    - node --check test/release-verify.test.mjs
    - node --check test/release-skill.test.mjs
    - node --check test/help-skill.test.mjs
  ```

- [ ] **T2** Add `aria release verify` and the skill's effort in the model policy (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.1

  As in design.md §1. The full suite runs in T3: until the skill exists,
  T1's tests of its text stay red. `test/release-gate.test.mjs` runs here
  because the gate calls functions of `lib/release.mjs` (SEC-0003-P1).

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/release.mjs
    - bin/aria.mjs
    - lib/model-policy.mjs
  verification:
    - node --test test/release-verify.test.mjs
    - node --test test/release.test.mjs
    - node --test test/release-gate.test.mjs
    - node --test test/cli.test.mjs
  ```

- [ ] **T3** Write the `release` skill, the `orchestrate` reminder, the `help` line, the notice, the install section, the `verify` row and the CHANGELOG entry under `## Unreleased` (`content`) → R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R3.1, R3.2, R3.4

  Depends on T2 because its check is the whole suite.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/release/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/help/SKILL.md
    - THIRD_PARTY_NOTICES.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/release-skill.test.mjs
    - node --test test/help-skill.test.mjs
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- R2.2 against the real GitHub: the owner runs the skill in the first
  project that publishes from the session. It does not hold this spec's
  close; until then the `Status:` line says it was proved with a stub `gh`
  only.

## Done criteria

- [ ] Every R#.# verified by `npm test` or `validate contracts`, with every earlier test still green.
- [ ] The security review before dispatch and before close, as `plugin-guard-code` requires.
- [ ] `Status:` updated in the three files.
