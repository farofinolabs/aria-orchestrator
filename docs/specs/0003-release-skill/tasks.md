# Tasks: release skill

**Spec ID:** 0003
**Status:** Implemented (runs 20261227T191047Z-c493b4 and 20261227T225237Z-1db38c; release 0.2.24); every R#.# verified by `npm test` (1736/1736 after merging 0.2.23), with `gh` proved only against a stub: the first project that releases with the skill is the first real run. Final security review: nothing blocking. Known limits, accepted by the owner: SEC-0003-P16 and P17 (design.md §4).

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close`, not a task.
     Not to be planned before spec 0002 is merged (requirements.md §5). -->

- [x] **T1** Make the `release verify` tests reliable, and write the failing test for R2.11 (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.11

  The tests for R1 to R3 were written, proven red and accepted as T1 of run
  20261227T191047Z-c493b4, before T2 and T3 (commit `fa6a4a4`). This task
  changes two of those files; no assertion is removed or weakened.

  `test/release-verify.test.mjs`: the setup copies the `.git` directory of a
  repository it has just created, and that copy fails at random with `ENOENT`
  on `.git/objects` (3 of 9 runs under load). No fixture copies a `.git`
  directory any more, or the copy is shown to be safe; the proof is repeated
  runs of the file under load without a failure. Two new cases for R1.9
  (SEC-0003-P18): `GIT_CONFIG_GLOBAL` names a file other than
  `$HOME/.gitconfig` and only that file marks a second remote; and the mark
  comes only from `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_n` and
  `GIT_CONFIG_VALUE_n`. Both expect the finding that names
  `gh repo set-default` and no `gh release view`.

  `test/release-skill.test.mjs`: one test for R2.11, red until T3: the
  command, what each output means, and its place before the tag push.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/release-verify.test.mjs
    - test/release-skill.test.mjs
  expect_red:
    - node --test test/release-skill.test.mjs
  verification:
    - node --test test/release-verify.test.mjs
    - node --check test/release-skill.test.mjs
  ```

- [x] **T2** Add `aria release verify` and the skill's effort in the model policy (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.1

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

- [x] **T3** Add the check of gh's default repository to the `release` skill (`content`) → R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R3.1, R3.2, R3.4

  The skill, the `orchestrate` reminder, the `help` line, the notice, the
  install section and the CHANGELOG entry were accepted as T3 of run
  20261227T191047Z-c493b4 (commit `f933a63`). This task adds only R2.11, in
  step 7 or at the start of step 8, and makes step 10's sentence on gh's
  default repository agree with it. It proves the other criteria again,
  because its check is the whole suite.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/release/SKILL.md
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

- [x] Every R#.# verified by `npm test` or `validate contracts`, with every earlier test still green.
- [x] The security review before dispatch and before close, as `plugin-guard-code` requires.
- [x] `Status:` updated in the three files.
