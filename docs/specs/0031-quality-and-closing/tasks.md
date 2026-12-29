# Tasks: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6

  - `test/shortcuts.test.mjs` (R1.1 to R1.6): each rule on an added, an old,
    a moved and a removed line; `allows_shortcuts` in the plan and its
    digest; `"off"`.
  - `test/close-build.test.mjs` (R2.1 to R2.5): a build that writes `dist/`
    and a check that reads it; a failed build; a check that edits a tracked
    file; the config without `closeBuild`.
  - `test/triage.test.mjs` (R3.1, R3.2).
  - `test/quality-docs.test.mjs` (R1.7, R2.6, R3.3 to R3.6): the text of the
    two skills.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/shortcuts.test.mjs
    - test/close-build.test.mjs
    - test/triage.test.mjs
    - test/quality-docs.test.mjs
  expect_red:
    - node --test test/shortcuts.test.mjs
    - node --test test/close-build.test.mjs
    - node --test test/triage.test.mjs
    - node --test test/quality-docs.test.mjs
  verification:
    - node --check test/shortcuts.test.mjs
    - node --check test/close-build.test.mjs
    - node --check test/triage.test.mjs
    - node --check test/quality-docs.test.mjs
  ```

- [ ] **T2** Refuse added shortcuts, close on one build and check the buckets (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2

  As in design.md sections 2, 3 and 4. One task, because the three parts
  change `lib/run-controller.mjs` and `lib/config.mjs`: a later task that
  edits a file of an accepted task voids its acceptance.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/shortcuts.mjs
    - lib/run-controller.mjs
    - lib/run-evidence.mjs
    - lib/run-state.mjs
    - lib/execution-graph.mjs
    - lib/validate.mjs
    - lib/config.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/shortcuts.test.mjs
    - node --test test/close-build.test.mjs
    - node --test test/triage.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/run-evidence.test.mjs
    - node --test test/spec-graph.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/config.test.mjs
    - node --test test/config-schema.test.mjs
  ```

- [ ] **T3** Document the rules and the routing (`content`) → R1.4, R1.7, R2.6, R3.3, R3.4, R3.5, R3.6

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - skills/setup/SKILL.md
    - templates/spec/tasks.md
    - CHANGELOG.md
  verification:
    - node --test test/quality-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node --test test/setup-skill.test.mjs
    - node --test test/templates.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R2.4, R3.1

  Writes nothing.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- None. Every criterion has a test in T1.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
