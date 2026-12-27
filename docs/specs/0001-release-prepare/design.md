# Design: release prepare

**Spec ID:** 0001
**Status:** Implemented (run 20261226T021251Z-3ddf68, commits 502c4ff, c1f7017, fb9c8e6; release 0.2.21); every R#.# verified by npm test (1497/1497) and the final security review (no blocking finding). Known issues: SEC-0001-F1 (release paths may name .git/.aria/.claude files), F2 (read errors surface as an uncaught exception), F3 (validate config prints problems unescaped, pre-existing), F4 (local tag check also resolves a branch named refs/tags/…, fails closed), F5 (ls-remote over ssh may still prompt; HTTPS remotes lose credential helpers), F6 (tagPrefix pattern allows names git refuses; spec 0002 should run check-ref-format); follow-up SEC-0001-P1 is #128. Deviation: `release.versionFiles` is not in this repository's `aria.config.json` yet. The installed plugin (0.2.19) rejects the unknown `release` key in its push gate and tool guard, so the key lands in a commit after 0.2.21 is installed; `aria release check` and `prepare 0.2.21` were run with it on this branch (commit adf7aa5, reverted in the next commit).

## 1. Approach

A new module, `lib/release.mjs`, with pure functions over text and a thin
layer that reads git and files:

- `parseChangelog(text)`: the sections, in order, each with its heading,
  version (or `Unreleased`), `###` headings and entries.
- `proposeBump(unreleased, current)`: R2.1 to R2.3.
- `releaseFindings(root, config)`: R1.2 to R1.6, all collected (R1.7). Git
  runs through `hardenedGit` from `lib/run-evidence.mjs`, as `push-gate`
  does; the remote tag check is `git ls-remote --tags origin`.
- `setVersion(text, version)`: replaces the value of the top-level
  `"version"` key only, found by parsing the JSON and locating that key
  at depth 1, so formatting and key order stay (R3.1).
- `prepareRelease(root, config, version, fs = node:fs)`: computes every
  new file content in memory first, writes each to a temporary file beside
  it and renames them all; on any error it restores the files already
  renamed from their originals kept in memory (R3.5). The optional `fs`
  argument (`writeFileSync`, `renameSync`, `unlinkSync`) is the test's
  failure seam: on POSIX a read-only target does not stop a rename over
  it, so the test makes the second rename throw instead. Each temporary
  file is `<target>.<random hex>.tmp`, created with `flag: "wx"` (O_EXCL)
  so an existing name, a symlink included, fails creation (R6.1).
- `releasePaths(root, config)`: resolves every release path with
  `realpathSync` and refuses one outside `realpathSync(root)` (R6.2), as
  `canonicalPath` in `hooks/tool-guard.mjs` does. `lib/config.mjs` runs the
  same check for `aria validate config`.
- Tags (R6.4): local `git rev-parse --verify --quiet refs/tags/<name>`;
  remote, each line of `git ls-remote --tags origin` compared for equality
  with `refs/tags/<name>` (and its `^{}` peel). `tagPrefix` is validated
  in `lib/config.mjs` and the schema before it reaches git (R6.3).
- Output (R6.5): JSON through `jsonText` from `lib/terminal-text.mjs`.
  `escapeControl` there escapes newline and tab too, so `lib/release.mjs`
  has its own text escaping that keeps them and escapes every other
  control character as `escapeControl` does.
- Failed lookups (R1.8): a non-zero `ls-remote` or a null `defaultBase` is
  a finding with a fixed message; git's stderr is not relayed.
- Hidden edits (R1.9): the same `git ls-files -v` reading `push-gate`
  uses before it reads the status.
- No new value-taking CLI option (requirements §5, SEC-0001-P4).

`bin/aria.mjs` gains `release check`, `release prepare <version>` and
`release notes <version>`, with `--json` (R5.3) and the usual exit codes.

`schema/aria.config.schema.json` and `lib/config.mjs` gain the `release`
object (R5.1, R5.2), with the same containment checks as `specs.dir`.

## 2. Interfaces and data

- `lib/release.mjs`, `bin/aria.mjs`, `lib/config.mjs`,
  `schema/aria.config.schema.json`: `engine`. `lib/push-gate.mjs` exports
  its existing `defaultBase`, unchanged, so `check` reads the default
  branch the same way (R1.3).
- `test/release.test.mjs` (R1 to R5.3, R6), every fixture and symlink
  built at test time in a temporary directory (none committed,
  SEC-0001-D5), and `test/release-docs.test.mjs` (R5.4):
  `test`. Two files, so the engine task's check does not hold the
  documentation's tests.
- The CLI section of `README.md` and the CHANGELOG entry: `content`.

## 3. Migrations and rollout

None. A config without `release` gets the defaults. In the close-out
commit, after `aria run close`, the Lead adds
`release.versionFiles: ["package.json", ".claude-plugin/plugin.json"]` to
this repository's `aria.config.json` and runs `aria release check` for the
pull request. Until the plugin that knows `release` is installed,
an older plugin's push gate and tool guard reject the key, so the
config line lands after the release that ships it.

## 4. Risks and alternatives considered

- The security pre-review's findings (SEC-0001-P1 to P7): P2, P5 and P6
  are R6; P4 is a constraint; P1 is a follow-up (requirements §7). P3: the
  before-done review checks that the `lib/push-gate.mjs` diff is only the
  `export`, the `lib/config.mjs` and schema diffs only add `release`, and
  the `bin/aria.mjs` diff only adds the `release` dispatch and its help.
  D1 to D5 of the second pre-review are R1.8, R1.9, R6.5 and the tests
  and verification of T1 and T2. P7: the owner reviews the close-out's `aria.config.json` diff, which is
  exactly the `release.versionFiles` line.

- Version in `package.json` read from the tag at build time, as Addy's
  skill suggests: rejected, a Claude Code plugin's `plugin.json` must hold
  its version literally.
- A bump from Conventional Commits: rejected, the CHANGELOG is already
  curated and the commits of this project do not follow that format.
- Pre-1.0 breaking changes bump minor (R2.1), per semver's rule that 0.y.z
  may change at any time; the owner can still choose any greater version.

## 5. Verification

`test/release.test.mjs` against temporary git repositories with a bare
`origin`, as the run controller's tests do; `test/release-docs.test.mjs`
over `README.md` and `CHANGELOG.md`; then `npm test` on the integrated
change.
