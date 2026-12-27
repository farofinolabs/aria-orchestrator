# Tasks: release prepare

**Spec ID:** 0001
**Status:** Implemented (run 20261226T021251Z-3ddf68, commits 502c4ff, c1f7017, fb9c8e6; release 0.2.21); every R#.# verified by npm test (1497/1497) and the final security review (no blocking finding). Known issues: SEC-0001-F1 (release paths may name .git/.aria/.claude files), F2 (read errors surface as an uncaught exception), F3 (validate config prints problems unescaped, pre-existing), F4 (local tag check also resolves a branch named refs/tags/…, fails closed), F5 (ls-remote over ssh may still prompt; HTTPS remotes lose credential helpers), F6 (tagPrefix pattern allows names git refuses; spec 0002 should run check-ref-format); follow-up SEC-0001-P1 is #128. Deviation: `release.versionFiles` is not in this repository's `aria.config.json` yet. The installed plugin (0.2.19) rejects the unknown `release` key in its push gate and tool guard, so the key lands in a commit after 0.2.21 is installed; `aria release check` and `prepare 0.2.21` were run with it on this branch (commit adf7aa5, reverted in the next commit).

<!-- The version bump, the CHANGELOG version section, the `release` object in
     this repository's aria.config.json and the Status: lines are the Lead's
     close-out after `aria run close` (CLAUDE.md, spec 0012), not a task. -->

## Tasks

- [x] **T1** Write the failing tests for R1 to R6 (`test`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R5.1, R5.2, R5.3, R5.4, R6.1, R6.2, R6.3, R6.4, R6.5

  Create `test/release.test.mjs`, one test per criterion of R1 to R5.3 and
  R6, against temporary git repositories with a bare `origin`, built on
  `test/helpers/workspace.mjs` and `test/helpers/run-cli.mjs` as the run
  controller's tests are. R3.5 calls `prepareRelease` with an `fs` whose
  second `renameSync` throws, and asserts every version file and the
  CHANGELOG are byte for byte as before and no temporary file is left
  (design §1). R3.1 asserts that a version file with unusual key order and
  indentation changes only its top-level `"version"` value, and that a
  nested `"version"` key stays. R6.1: a symlink already at a temporary
  name (stub the random suffix through the JS API) makes `prepare` refuse
  and leaves the symlink's target untouched. R6.2: a version file and a
  CHANGELOG that are symlinks pointing outside the repository are
  reported by `validate config` and refused by `check`, `prepare` and
  `notes`, which leave the target unread and unchanged; no output contains
  the target's content. R6.3 and R6.4: the examples of the criteria.
  R6.5: a version value and a CHANGELOG section holding ESC and U+202E are
  printed escaped by `check` and `notes` in text output, with the
  section's line breaks kept, and through `jsonText` with `--json`.
  R1.8: an `origin` that cannot be reached is a finding whose text holds
  no part of the remote's URL. R1.9: an edited file marked
  `assume-unchanged` is a finding. Build every fixture and symlink at
  test time in a temporary directory; commit none (SEC-0001-D5).

  Create `test/release-docs.test.mjs` (R5.4): `README.md` names the three
  commands, `release.versionFiles`, `release.changelog` and
  `release.tagPrefix` with their defaults; `CHANGELOG.md` has an entry
  naming `aria release` (without requiring the `## Unreleased` heading,
  which close-out renames).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/release.test.mjs
    - test/release-docs.test.mjs
  expect_red:
    - node --test test/release.test.mjs
    - node --test test/release-docs.test.mjs
  verification:
    - node --check test/release.test.mjs
    - node --check test/release-docs.test.mjs
  ```

- [x] **T2** Add `lib/release.mjs`, the `release` commands and the config's `release` object (`engine`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R5.1, R5.2, R5.3, R6.1, R6.2, R6.3, R6.4, R6.5

  As in design.md §1 and §2. Export `defaultBase` from `lib/push-gate.mjs`
  without changing what it does; `check` uses it for R1.3. Add no
  value-taking option to `OPTIONS` in `bin/aria.mjs` (SEC-0001-P4): the
  date and the temporary suffix are injected only through the JS API. In
  `lib/config.mjs`, add the `release` section and nothing else.
  `test/tool-guard.test.mjs` pins that the guard's value options still
  match the CLI's (SEC-0001-D4).

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - lib/release.mjs
    - lib/config.mjs
    - lib/push-gate.mjs
    - bin/aria.mjs
    - schema/aria.config.schema.json
  verification:
    - node --test test/release.test.mjs
    - node --test test/push-gate.test.mjs
    - node --test test/config.test.mjs
    - node --test test/tool-guard.test.mjs
  ```

- [x] **T3** Document the commands and the config in `README.md`, and add the CHANGELOG entry (`content`) → R5.4

  In the CLI section of `README.md`, document `aria release check`,
  `prepare <version>` and `notes <version>`, `--json`, and the `release`
  object with its defaults. Add the `CHANGELOG.md` entry under
  `## Unreleased`. Add to the existing text; do not rewrite it.

  ```yaml task-meta
  id: T3
  depends_on: [T1, T2]
  allowed_paths:
    - README.md
    - CHANGELOG.md
  verification:
    - node --test test/release-docs.test.mjs
    - node bin/aria.mjs validate contracts
  ```

- [x] **T4** Run the full suite on the integrated change (`test`) → R1.1, R3.1, R5.1, R5.4, R6.2

  Reruns every test together once T2 and T3 are accepted; writes
  nothing.

  ```yaml task-meta
  id: T4
  depends_on: [T2, T3]
  allowed_paths: []
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

## Done criteria

- [x] Every R#.# verified by `npm test`, with every earlier test still green.
- [ ] After `aria run close`, `release.versionFiles` lists `package.json`
      and `.claude-plugin/plugin.json` in `aria.config.json` — deferred
      until 0.2.21 is installed (the 0.2.19 push gate refuses the key).
- [x] `aria release check` run on this repository's branch, its output in
      the pull request (R1.3 is expected to report on a branch).
- [x] `Status:` updated in the three files.
