# Tasks: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Implemented (run 20261229T205136Z-ea6d33, which carried T1 and T3 from 20261229T175418Z-695828, commits ea8a503 and 5f41f8e; release 0.2.30); every R#.# verified by npm test (2238/2238), except the 30-minute timeout of R2.2, which a build killed by a signal stands in for. The README text of R1.5 and R2.1 was checked by reading. Known issues (final security review, nothing Critical, High or Medium open): SEC-0031-F4, F6, F7, F8 and F9 (Low), in design.md section 7

<!-- The version bump, the released CHANGELOG section and the Status: lines
     are the Lead's close-out after `aria run close`, not a task. -->

## Tasks

- [x] **T1** Write the failing tests (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8 (done: run 20261229T175418Z-695828, commit ea8a503)

  - `test/shortcuts.test.mjs` (R1.1 to R1.6, R1.8 to R1.10, R2.8): each rule on
    an added, an old, a moved and a removed line; one line removed and two
    equal ones added; a rename; LF to CRLF; `allows_shortcuts` in the plan,
    the plan digest and the node digest; `"off"`, also in the plan's output.
    What must not hide a line: a `-diff` attribute, a NUL byte, an added line
    `++ b/docs/x.md`, `color.ui=always` and `diff.noprefix=true` in the git
    config, a replace ref, and a tab in the file name. Not reported:
    `process.exit(`, `benefit(`, `model.fit(` and `noskip:`. A rename from
    `notes.md` to a source file, and a submodule. A line of 1 MB; the limit of 50
    findings; a control character in a file name; the same defect when the
    line moves; a shortcut already in the tree at `start`, and one of a
    carried task that is already committed, both listed at close.
  - `test/close-build.test.mjs` (R2.1 to R2.5, R2.7, R2.8): a build that
    writes `dist/` and a check that reads it; a first check that rewrites
    `dist/` and `node_modules`, also through a relative link, and a second
    one that sees the originals; a
    failed build, twice in a row, with both records kept; a layer named
    `build`; a build with no `closeChecks`; a build and a check that each edit
    a tracked file; an `export-ignore` and an `eol=crlf` file that refuse
    nothing; `HEAD` moved and the run cancelled during a check; an invalid
    `closeBuild`; the config without it.
  - `test/triage.test.mjs` (R3.1, R3.2, R3.8): each status; a criterion, a
    file, a link, a path with `..` and an uncommitted file as the citation;
    the schema and the prompt of `aria-execute`.
  - `test/quality-docs.test.mjs` (R1.7, R1.8, R2.6, R2.8, R3.3 to R3.8): the text of
    the skills.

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

- [x] **T5** Write the failing tests of the final review's findings (`test`) → R1.11, R1.12, R1.13, R1.14 (done: run 20261229T205136Z-ea6d33, commit 5f41f8e)

  Added after the final review of run `20261229T175418Z-695828`. A new file,
  because an edit of a file of T1 would void its acceptance.

  - R1.11: `"a flag only":`, `'k-skip':`, `read-only:` and `"left todo":` are
    not reported; the bare and the quoted form of each of the three keys are.
  - R1.12: the event of the close holds the entries and the total, also with
    more than 50.
  - R1.13: a run whose list cannot be made closes, with `null`, the reason and
    a text that is not the one of an empty list.
  - R1.14: a changed file with a control character in its name.

  ```yaml task-meta
  id: T5
  depends_on: []
  allowed_paths:
    - test/shortcut-followups.test.mjs
  expect_red:
    - node --test test/shortcut-followups.test.mjs
  verification:
    - node --check test/shortcut-followups.test.mjs
  ```

- [x] **T2** Refuse added shortcuts, close on one build and check the buckets (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.8, R1.9, R1.10, R1.11, R1.12, R1.13, R1.14, R2.1, R2.2, R2.3, R2.4, R2.5, R2.7, R2.8, R3.1, R3.2, R3.8 (done: run 20261229T205136Z-ea6d33, commits ea8a503 and 5f41f8e)

  As in design.md sections 2, 3 and 4. One task, because the three parts
  change `lib/run-controller.mjs` and `lib/config.mjs`: a later task that
  edits a file of an accepted task voids its acceptance.

  The first run accepted this task without R1.11 to R1.14 (run
  `20261229T175418Z-695828`). What is left is those four criteria.

  ```yaml task-meta
  id: T2
  depends_on: [T1, T5]
  allowed_paths:
    - lib/shortcuts.mjs
    - lib/run-controller.mjs
    - lib/run-evidence.mjs
    - lib/run-state.mjs
    - lib/execution-graph.mjs
    - lib/validate.mjs
    - lib/config.mjs
    - schema/aria.config.schema.json
    - bin/aria.mjs
    - workflows/aria-execute.js
  verification:
    - node --test test/shortcut-followups.test.mjs
    - node --test test/shortcuts.test.mjs
    - node --test test/close-build.test.mjs
    - node --test test/triage.test.mjs
    - node --test test/run-cli.test.mjs
    - node --test test/run-evidence.test.mjs
    - node --test test/spec-graph.test.mjs
    - node --test test/validate.test.mjs
    - node --test test/config.test.mjs
    - node --test test/config-schema.test.mjs
    - node --test test/run-state.test.mjs
    - node --test test/cli.test.mjs
    - node --test test/workflow-fixes.test.mjs
    - node --test test/workflow-fixes-docs.test.mjs
    - node --test test/workflow-steps.test.mjs
    - node --test test/workflow-stops.test.mjs
    - node --test test/workflow-throws.test.mjs
    - node --test test/workflows.test.mjs
  ```

- [x] **T3** Document the rules and the routing (`content`) → R1.4, R1.5, R1.7, R1.8, R2.1, R2.6, R2.8, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8 (done: run 20261229T175418Z-695828, commit ea8a503)

  The README documents `guardRails.shortcuts` and `run.closeBuild` next to
  the other settings that control how checks run. The `spec` skill lists
  `allows_shortcuts` with the other `task-meta` fields.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - skills/orchestrate/SKILL.md
    - skills/setup/SKILL.md
    - skills/spec/SKILL.md
    - templates/spec/tasks.md
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/quality-docs.test.mjs
    - node --test test/orchestrate-skill.test.mjs
    - node --test test/setup-skill.test.mjs
    - node --test test/templates.test.mjs
    - node --test test/spec-skill.test.mjs
    - node --test test/authoring-rules.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Run the full suite on the integrated change (`test`) → R1.1, R2.1, R2.4, R3.1 (done: run 20261229T205136Z-ea6d33, npm test 2238/2238)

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

- [x] Every R#.# verified, or listed as unverified with the reason.
- [x] No open Critical or High finding in the final `security` review.
- [x] `Status:` updated in the three files at close-out, by the Lead.
