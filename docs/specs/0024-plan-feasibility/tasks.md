# Tasks: plan feasibility

**Spec ID:** 0024
**Status:** Implemented (run 20261228T152354Z-9b8239, which carried T4 from 20261228T143201Z-fb31a3; earlier work accepted in 20261228T134325Z-641cd5; release 0.2.26); every R#.# verified by npm test (1953/1953), and that T3 kept every assertion (R5.2) by reading its diff. Known issues (final security review, nothing Critical or High): SEC-0024-F7 (Low), `aria gate` prints spec text without escaping control characters; the gate's refusal of a closed spec whose graph cannot be built was run by hand and has no automated test. Accepted risks SEC-0024-P7 and F3 (design.md §6)

<!-- The version bump, the CHANGELOG section and the Status: lines are the
     Lead's close-out after `aria run close` (R4.1, as in spec 0022), not a
     task. No task here owns this spec's directory (R3). -->

## Tasks

- [x] **T1** Write the failing tests for the final review's findings (`test`) → R1.1, R2.1, R5.1, R5.2

  The tests of this spec were written and accepted, each proven red, in
  runs `20261228T134325Z-641cd5` and `20261228T143201Z-fb31a3`. This task
  adds the cases for SEC-0024-F1, F2, F4 and F6 (design.md §7). Every
  existing case keeps its assertions.

  In `test/plan-feasibility.test.mjs`:
  - **F2:** `.github/**` with `!.github/workflows/` (no `**`) is reported;
    with `!.github/workflows/**` it still is not.
  - **F4:** a spec whose graph cannot be built (`verification: npm test` on
    one line) is `info` in `validate spec` when `Implemented`, and still a
    finding when `Draft` or `Approved`.
  - **F6:** a control character in a verification command is escaped in the
    text output of `validate spec` and `validate graph`, in findings and in
    `info`.

  In `test/traffic-report.test.mjs`:
  - **F1:** a copy of the traffic test and its script outside the
    repository, with a line added that prints the token through
    `console.info`, then `console.debug`, fails the traffic test; the
    unchanged copy passes it.
  - **F1:** the source check of `.github/scripts/traffic.mjs` refuses any
    `stdout` or `stderr` word, `writeSync`, and any `console` method other
    than `log`, `error` and `warn`.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/plan-feasibility.test.mjs
    - test/traffic-report.test.mjs
  expect_red:
    - node --test test/plan-feasibility.test.mjs
    - node --test test/traffic-report.test.mjs
  verification:
    - node --check test/plan-feasibility.test.mjs
    - node --check test/traffic-report.test.mjs
  ```

- [x] **T2** Add the three validator rules (`engine`) → R1.1, R1.2, R2.1, R2.2, R3.1, R3.2

  The rules and their callers were accepted in run
  `20261228T134325Z-641cd5`. This task fixes SEC-0024-F2, F4 and F6 in
  `lib/validate.mjs` and `bin/aria.mjs`, as in design.md §7. `aria validate
  spec` and `aria validate graph` still report no finding on the specs on
  main, and spec 0023's first plan (commit `5a51193`, `Status: Draft`) is
  still reported as before. The full suite runs in T5.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/validate.mjs
    - bin/aria.mjs
    - lib/push-gate.mjs
  verification:
    - node --test test/plan-feasibility.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/push-gate.test.mjs
  ```

- [x] **T3** Report every test in spec 0023's traffic test (`test`) → R5.1, R5.2

  Accepted in run `20261228T134325Z-641cd5`: `run()` in
  `test/traffic.test.mjs` no longer replaces `process.stdout.write` or
  `process.stderr.write`. This task fixes SEC-0024-F1: `run()` captures
  every function of `console`, not only `log`, `error` and `warn`, and
  restores them all. Every existing case keeps its assertions.

  ```yaml task-meta
  id: T3
  depends_on: [T1]
  allowed_paths:
    - test/traffic.test.mjs
  verification:
    - node --test test/traffic-report.test.mjs
    - node --test test/traffic.test.mjs
  ```

- [x] **T4** Write the authoring rules in the skills and templates (`content`) → R4.1, R4.2, R4.3, R4.4

  As in design.md §4. Keep the existing text of each file; add, do not
  rewrite. Add the new rules to `## Unreleased` in `CHANGELOG.md`,
  with the upgrade note of design.md §5.

  ```yaml task-meta
  id: T4
  depends_on: [T1]
  allowed_paths:
    - skills/spec/SKILL.md
    - skills/test/SKILL.md
    - templates/spec/tasks.md
    - templates/spec/design.md
    - CHANGELOG.md
  verification:
    - node --test test/authoring-rules.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T5** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R3.1, R4.1, R5.1

  Reruns every test together once T2 to T4 are accepted; writes nothing.
  After `aria run close`, the Lead writes the close-out commit (version,
  CHANGELOG, `Status:`, R4.1) and marks the pull request ready.

  ```yaml task-meta
  id: T5
  depends_on: [T2, T3, T4]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Manual/external verification

- None. Every criterion has a test in T1.

## Done criteria

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] `Status:` updated in requirements.md, design.md and tasks.md at
      close-out, by the Lead.
- [x] The pull request marked ready for review.
