# Tasks: from a production problem back to a spec

**Spec ID:** 0041
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R4.1, R4.2, R4.3, R4.4, R5.1, R5.2

  - `test/escaped-from.test.mjs` (R3.2, R4): each form of the line, an unknown
    spec, an unknown criterion, the spec itself, two lines, no line, the list of
    `aria metrics`.
  - `test/incident-skill.test.mjs` (R1, R2, R3, R5): the skill, the pointer in
    `debugging` and the README.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/escaped-from.test.mjs
    - test/incident-skill.test.mjs
  expect_red:
    - node --test test/escaped-from.test.mjs
    - node --test test/incident-skill.test.mjs
  verification:
    - node --check test/escaped-from.test.mjs
    - node --check test/incident-skill.test.mjs
  ```

- [ ] **T2** Read, check and count the origin line (`engine`) → R3.2, R4.1, R4.2, R4.3, R4.4, R5.2

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/spec-parsing.mjs
    - lib/validate.mjs
    - lib/run-metrics.mjs
    - lib/model-policy.mjs
    - bin/aria.mjs
  verification:
    - node --test test/escaped-from.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/cli.test.mjs
  ```

- [ ] **T3** Write the skill and point to it (`content`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.3, R3.4, R5.1, R5.2

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/incident/SKILL.md
    - skills/debugging/SKILL.md
    - skills/help/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/incident-skill.test.mjs
    - node --test test/help-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Run the full suite on the integrated change (`test`) → R4.1, R4.3, R5.2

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

- After the release, the owner runs the skill on one report that holds a planted
  instruction, and checks that it was not followed (R1.3).

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
