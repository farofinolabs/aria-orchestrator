# Requirements: release prepare

**Spec ID:** 0001
**Status:** Draft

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

- **R1.1** WHEN `aria release check` runs and every condition of R1.2 to R1.6 holds, the command SHALL exit 0 and print the current version, the proposed bump and the proposed version.
- **R1.2** IF the tracked tree has uncommitted changes, THEN `check` SHALL report a finding.
- **R1.3** IF `HEAD` is not the commit of the remote's default branch, THEN `check` SHALL report a finding naming both commits.
- **R1.4** IF the version files listed in `release.versionFiles` do not all hold the same version, THEN `check` SHALL report a finding naming each file and its version.
- **R1.5** IF the CHANGELOG has no `## Unreleased` section, or the section has no entry, THEN `check` SHALL report a finding.
- **R1.6** IF a tag named `release.tagPrefix` plus the proposed version exists locally or on the remote, THEN `check` SHALL report a finding.
- **R1.7** IF `check` reports any finding, THEN it SHALL exit 1 and list every finding, not only the first.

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
- Spec 0012 moves `## Unreleased` into a version section in every pull
  request, so on `main` R1.5 always reports. `check` is meant for a branch
  whose `## Unreleased` holds the change's entries.
- R3.4 allows R1.3 because `prepare` runs on a release branch, not on the
  default branch.

## 6. Open questions

- None.
