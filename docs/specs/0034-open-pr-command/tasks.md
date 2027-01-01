# Tasks: the command that opens pull requests

**Spec ID:** 0034
**Status:** Draft

<!-- The version bump, the released CHANGELOG section, the option in this
     repository's own aria.config.json (requirements.md section 6) and the
     Status: lines are the Lead's close-out after `aria run close`, not a
     task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6

  - `test/pull-request-config.test.mjs` (R1): both sides of each limit, with
    every example of the text, for the validator and for the schema.
  - `test/pull-request-gate.test.mjs` (R3): each command with the option set,
    not set, with no config and with an invalid one. The refusal names the
    configured command.
  - `test/pull-request-docs.test.mjs` (R2): the skill, the `pr` agent and the
    README.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/pull-request-config.test.mjs
    - test/pull-request-gate.test.mjs
    - test/pull-request-docs.test.mjs
  expect_red:
    - node --test test/pull-request-config.test.mjs
    - node --test test/pull-request-gate.test.mjs
    - node --test test/pull-request-docs.test.mjs
  verification:
    - node --check test/pull-request-config.test.mjs
    - node --check test/pull-request-gate.test.mjs
    - node --check test/pull-request-docs.test.mjs
  ```

- [ ] **T2** Add the option to the config and the schema (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/config.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/pull-request-config.test.mjs
    - node --test test/config.test.mjs
    - node --test test/config-schema.test.mjs
  ```

- [ ] **T3** Refuse the other ways in the push gate (`engine`) → R3.1, R3.2, R3.3, R3.4, R3.5, R3.6

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - lib/push-gate.mjs
  verification:
    - node --test test/pull-request-gate.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/guard-followups.test.mjs
    - node --test test/release-gate.test.mjs
  ```

- [ ] **T4** Tell the Lead and the `pr` agent how to use it (`content`) → R2.1, R2.2, R2.3, R2.4, R2.5

  Also add the option to `## Unreleased` in `CHANGELOG.md`, with the upgrade
  note of design.md section 3.

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - agents/pr.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/pull-request-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R3.1, R3.5

  Writes nothing.

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- After the release, the Lead opens one draft pull request through the option.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
