# Tasks: QA loop

**Spec ID:** 0032
**Status:** Draft

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

<!-- Start only after spec 0031 is merged. Settle the first risk of
     design.md section 6 before this plan is presented. -->

## Tasks

- [ ] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4

  - `test/qa-plan.test.mjs` (R1.1 to R1.4): the block, its place in the
    digest, and the guard's answer to each kind of command.
  - `test/qa-rounds.test.mjs` (R1.5, R2, R3.3, R3.4): reports, ids, the
    comparison of two rounds, each refusal and the limits.
  - `test/qa-close.test.mjs` (R4).
  - `test/qa-docs.test.mjs` (R1.6, R3.1, R3.2, R3.5): the agent and the
    skills.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/qa-plan.test.mjs
    - test/qa-rounds.test.mjs
    - test/qa-close.test.mjs
    - test/qa-docs.test.mjs
  expect_red:
    - node --test test/qa-plan.test.mjs
    - node --test test/qa-rounds.test.mjs
    - node --test test/qa-close.test.mjs
    - node --test test/qa-docs.test.mjs
  verification:
    - node --check test/qa-plan.test.mjs
    - node --check test/qa-rounds.test.mjs
    - node --check test/qa-close.test.mjs
    - node --check test/qa-docs.test.mjs
  ```

- [ ] **T2** Add the driver to the plan, the reports and the closing rule (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R2.5, R3.3, R3.4, R4.1, R4.2, R4.3, R4.4

  As in design.md sections 2, 3 and 5.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/qa.mjs
    - lib/spec-parsing.mjs
    - lib/execution-graph.mjs
    - lib/run-controller.mjs
    - lib/config.mjs
    - lib/model-policy.mjs
    - bin/aria.mjs
    - hooks/tool-guard.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/qa-plan.test.mjs
    - node --test test/qa-rounds.test.mjs
    - node --test test/qa-close.test.mjs
    - node --test test/tool-guard.test.mjs
    - node --test test/spec-graph.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/config-schema.test.mjs
  ```

- [ ] **T3** Write the agent, the loop and the documentation (`content`) → R1.1, R1.6, R3.1, R3.2, R3.5

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - agents/qa.md
    - skills/follow-run/SKILL.md
    - skills/orchestrate/SKILL.md
    - skills/journeys/SKILL.md
    - templates/spec/tasks.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/qa-docs.test.mjs
    - node --test test/agents.test.mjs
    - node --test test/follow-run-skill.test.mjs
    - node --test test/journeys-skill.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T4** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R3.1, R4.1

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

- One loop on a real project with a web app: a planted defect is found, fixed
  and followed by two clean rounds.

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] No open Critical or High finding in the final `security` review.
- [ ] `Status:` updated in the three files at close-out, by the Lead.
