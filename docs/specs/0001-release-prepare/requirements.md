# Requirements: release prepare

**Spec ID:** 0001
**Status:** Implemented (run 20261226T021251Z-3ddf68, commits 502c4ff, c1f7017, fb9c8e6; release 0.2.21); every R#.# verified by npm test (1497/1497) and the final security review (no blocking finding). Known issues: SEC-0001-F1 (release paths may name .git/.aria/.claude files), F2 (read errors surface as an uncaught exception), F3 (validate config prints problems unescaped, pre-existing), F4 (local tag check also resolves a branch named refs/tags/…, fails closed), F5 (ls-remote over ssh may still prompt; HTTPS remotes lose credential helpers), F6 (tagPrefix pattern allows names git refuses; spec 0002 should run check-ref-format); follow-up SEC-0001-P1 is #128. Deviation: `release.versionFiles` is not in this repository's `aria.config.json` yet. The installed plugin (0.2.19) rejects the unknown `release` key in its push gate and tool guard, so the key lands in a commit after 0.2.21 is installed; `aria release check` and `prepare 0.2.21` were run with it on this branch (commit adf7aa5, reverted in the next commit).

## 1. Summary

v0.1.0 was released by hand: the version bumped in two files, the
CHANGELOG's `## Unreleased` renamed, the notes copied out for the GitHub
release. Each step can drift from the others. This spec gives a project
three commands that do those steps from one source, the CHANGELOG, and
refuse when the repository is not ready. It is the first of three specs for
ARIA's release (roadmap v0.2); 0002 gates the tag, 0003 adds the skill and
the workflow.

## 2. Goals

- `aria release check` says whether the project can be released now, and
  which version the CHANGELOG implies.
- `aria release prepare <version>` writes that version into every version
  file and the CHANGELOG, or writes nothing.
- `aria release notes <version>` prints a released version's CHANGELOG
  section, for the release notes.

## 3. Non-goals

- Creating a branch, a commit, a pull request, a tag or a GitHub release
  (specs 0002 and 0003).
- Deploying anything: staging, canary, feature flags, monitoring.
- Generating the CHANGELOG from commits. The entries are written with each
  change; these commands only move them.
- Lock files and any version that is not the top-level `"version"` of a
  JSON file.
- Making `.github/scripts/release-version.mjs` (spec 0012) call
  `aria release`. Spec 0012's design leaves that for after this spec; it
  touches the release pipeline and is a follow-up.

## 4. User stories and acceptance criteria

### R1. As the owner, I want one check before a release, so that I never release a tree that is not ready

- **R1.1** WHEN `aria release check` runs and every condition of R1.2 to R1.6, R1.8 and R1.9 holds, the command SHALL exit 0 and print the current version, the proposed bump and the proposed version.
- **R1.2** IF the tracked tree has uncommitted changes, THEN `check` SHALL report a finding.
- **R1.3** IF `HEAD` is not the commit of the remote's default branch, THEN `check` SHALL report a finding naming both commits.
- **R1.4** IF the version files listed in `release.versionFiles` do not all hold the same version, THEN `check` SHALL report a finding naming each file and its version.
- **R1.5** IF the CHANGELOG has no `## Unreleased` section, or the section has no entry, THEN `check` SHALL report a finding.
- **R1.6** IF a tag named `release.tagPrefix` plus the proposed version exists locally or on the remote, THEN `check` SHALL report a finding.
- **R1.7** IF `check` reports any finding, THEN it SHALL exit 1 and list every finding, not only the first.
- **R1.8** IF `git ls-remote --tags origin` fails, or the remote's default branch cannot be read, THEN `check` SHALL report a finding naming the lookup that failed, without git's error output (it can hold the remote's URL), and SHALL NOT treat the R1.3 or R1.6 condition as holding (SEC-0001-D2).
- **R1.9** IF a tracked file is marked `skip-worktree` or `assume-unchanged`, THEN `check` SHALL report a finding naming it, as `push-gate` does, so that a hidden edit is not a clean tree (SEC-0001-D3).

### R2. As the owner, I want the bump proposed from what changed, so that the number keeps its promise

- **R2.1** WHEN the `## Unreleased` section has a `### Removed` heading or an entry containing `BREAKING`, `check` SHALL propose a major bump, or a minor bump while the current major version is 0.
- **R2.2** WHEN R2.1 does not apply and the section has an `### Added`, `### Changed` or `### Deprecated` heading, `check` SHALL propose a minor bump.
- **R2.3** WHEN neither R2.1 nor R2.2 applies, `check` SHALL propose a patch bump.

### R3. As the owner, I want the version written everywhere at once, so that the files, the CHANGELOG and the tag never disagree

- **R3.1** WHEN `aria release prepare <version>` runs on a tree where `check` passes, the command SHALL set the top-level `"version"` of every file in `release.versionFiles` to `<version>`, changing no other byte of those files.
- **R3.2** WHEN `prepare` runs, it SHALL rename `## Unreleased` to `## <version> — <date>` (the date in UTC, `YYYY-MM-DD`) and insert an empty `## Unreleased` above it.
- **R3.3** IF `<version>` is not `MAJOR.MINOR.PATCH`, or is not greater than the current version, THEN `prepare` SHALL refuse and write nothing.
- **R3.4** IF `check` reports any finding other than R1.3, THEN `prepare` SHALL refuse with those findings and write nothing.
- **R3.5** IF writing any file fails, THEN `prepare` SHALL leave every file as it was before the command.

### R4. As the owner, I want the release notes from the CHANGELOG, so that the GitHub release says what the CHANGELOG says

- **R4.1** WHEN `aria release notes <version>` runs, the command SHALL print the body of that version's CHANGELOG section, without its heading.
- **R4.2** IF the CHANGELOG has no section for `<version>`, THEN `notes` SHALL exit 1 and name the versions it has.

### R5. As a project, I want the release settings in `aria.config.json`, so that the commands fit my layout

- **R5.1** The config SHALL accept an optional `release` object with `versionFiles` (paths of JSON files, default `["package.json"]`), `changelog` (default `"CHANGELOG.md"`) and `tagPrefix` (default `"v"`).
- **R5.2** IF a path in `release` is absolute, leaves the repository or names a missing file, THEN `aria validate config` SHALL report it with its location.
- **R5.3** Every `release` command SHALL take `--json`, printing the same content as JSON.
- **R5.4** `README.md` SHALL document `aria release check`, `aria release prepare <version>`, `aria release notes <version>` and the `release` object with its three keys and defaults, and `CHANGELOG.md` SHALL have an entry naming `aria release`.

### R6. As the owner, I want the release commands to stay inside the repository and to read their inputs exactly, so that a committed file or a config value cannot make them write elsewhere or answer wrong (security pre-review SEC-0001-P2, P5, P6)

- **R6.1** WHEN `prepare` writes a temporary file, it SHALL create it under a name with a random suffix so that creation fails if any file, a symlink included, already has that name; IF creation fails, THEN `prepare` SHALL refuse and leave every file as it was before the command (SEC-0001-P2).
- **R6.2** IF the real path of a file named by `release.versionFiles` or `release.changelog` (symlinks resolved) is outside the real path of the repository's root, THEN `aria validate config` SHALL report it with its location, and `check`, `prepare` and `notes` SHALL refuse without reading or writing it (SEC-0001-P2).
- **R6.3** IF `release.tagPrefix` is not empty and does not match `^[A-Za-z0-9][A-Za-z0-9._/-]*$`, THEN `aria validate config` SHALL report it, and loading the config SHALL fail as for any other invalid config. Examples: `v`, `release/` and `""` are accepted; `-v`, `--sort=x`, `v*` and `v?` are reported (SEC-0001-P5).
- **R6.4** WHEN `check` looks for the R1.6 tag, it SHALL match the exact ref `refs/tags/<tagPrefix><version>`, locally and in `git ls-remote --tags origin`. Example: with the proposed version `0.3.0`, an existing tag `v0.3.0-rc.1` or `v0.3.01` is not a finding; `v0.3.0` is (SEC-0001-P5).
- **R6.5** WHEN a `release` command prints text read from a file (a version value, a CHANGELOG entry or section, `notes` included), it SHALL escape control characters other than newline and tab in text output, keeping line breaks, and write JSON output through `jsonText` from `lib/terminal-text.mjs` (SEC-0001-P6, D1).

## 5. Constraints and assumptions

- Node 24, ES modules, no dependencies.
- The remote is `origin`; its default branch is read as `push-gate` reads
  it today (`defaultBase` in `lib/push-gate.mjs`, exported for this).
- This repository keeps its version in `package.json` and
  `.claude-plugin/plugin.json`. The Lead lists both in `release.versionFiles`
  of `aria.config.json` in the close-out commit, after `aria run close`:
  the config does not accept `release` before T2, and changing
  `aria.config.json` during the run voids the approved plan (spec 0021
  R3.12).
- No `release` command adds a value-taking option to the CLI's `OPTIONS`:
  versions are positionals, and the date of R3.2 is injected only through
  the JS API. The tool guard's `ARIA_VALUE_OPTIONS` must match the CLI's
  string options, and no task of this spec owns `hooks/**`
  (SEC-0001-P4).
- Spec 0012 moves `## Unreleased` into a version section in every pull
  request, so on `main` R1.5 always reports. `check` is meant for a branch
  whose `## Unreleased` holds the change's entries.
- R3.4 allows R1.3 because `prepare` runs on a release branch, not on the
  default branch.

## 6. Open questions

- None.

## 7. Follow-ups

- SEC-0001-P1: the tool guard does not refuse `aria release prepare` to a
  subagent while a task runs. It fails closed (R1.2 with R3.4 refuse a
  dirty tree, and `accept` refuses a change outside `allowed_paths`), and
  `hooks/**` is in no task of this spec. A later spec adds it to the
  subcommands the guard refuses, with a tool-guard test.
