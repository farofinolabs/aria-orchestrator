# Tasks: a standing grant for low-risk plans

**Spec ID:** 0040
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

<!-- Question 1 of requirements.md section 6 is answered before a run is
     created. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R6.1, R6.2, R6.3, R6.4

  - `test/standing-grant.test.mjs` (R1, R3, R5): the option, both sides of each
    limit, each reason for which a plan is not covered.
  - `test/standing-grant-click.test.mjs` (R2, R6.3): the crafted payloads of
    design.md section 5.
  - `test/standing-grant-use.test.mjs` (R4, R5): use, origin, end, and the
    interleavings of the concurrency model.
  - `test/standing-grant-docs.test.mjs` (R4.6, R6): the skill and the README.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/standing-grant.test.mjs
    - test/standing-grant-click.test.mjs
    - test/standing-grant-use.test.mjs
    - test/standing-grant-docs.test.mjs
  expect_red:
    - node --test test/standing-grant.test.mjs
    - node --test test/standing-grant-click.test.mjs
    - node --test test/standing-grant-use.test.mjs
    - node --test test/standing-grant-docs.test.mjs
  verification:
    - node --check test/standing-grant.test.mjs
    - node --check test/standing-grant-click.test.mjs
    - node --check test/standing-grant-use.test.mjs
    - node --check test/standing-grant-docs.test.mjs
  ```

- [ ] **T2** Write the grant's texts in both languages (`content`) → R2.2

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - locales/en.json
    - locales/pt-BR.json
  verification:
    - node --test test/approval-flow.test.mjs
  ```

- [ ] **T3** Add the option, the grant, the click and the use (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R6.3

  One task, because a grant that can be clicked and not checked, or the
  opposite, must never be a state of the branch.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - lib/**
    - bin/aria.mjs
    - hooks/question-hook.mjs
    - hooks/tool-guard.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/standing-grant.test.mjs
    - node --test test/standing-grant-click.test.mjs
    - node --test test/standing-grant-use.test.mjs
    - node --test test/approval-flow.test.mjs
    - node --test test/question-hook.test.mjs
    - node --test test/run-state.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/config-schema.test.mjs
  ```

- [ ] **T4** Tell the Lead when a grant applies, and state the rule (`content`) → R4.6, R6.1, R6.2, R6.4

  ```yaml task-meta
  id: T4
  depends_on: [T3]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/standing-grant-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Run the full suite on the integrated change (`test`) → R1.2, R2.1, R4.3, R4.4

  Writes nothing.

  ```yaml task-meta
  id: T5
  depends_on: [T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- After the release, the owner makes the four checks of design.md section 5 in a
  scratch repository, with real clicks.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
