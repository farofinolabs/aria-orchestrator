# Requirements: release skill

**Spec ID:** 0003
**Status:** Implemented (runs 20261227T191047Z-c493b4 and 20261227T225237Z-1db38c; release 0.2.24); every R#.# verified by `npm test` (1736/1736 after merging 0.2.23), with `gh` proved only against a stub: the first project that releases with the skill is the first real run. Final security review: nothing blocking. Known limits, accepted by the owner: SEC-0003-P16 and P17 (design.md §4).

## 1. Summary

Specs 0001 and 0002 give the commands and the gate; nothing yet tells the
Lead in what order to use them, or checks afterwards that the release came
out whole. This spec adds the `release` skill, the Lead's protocol from
"is this ready?" to "the release is verified", adapted from Addy Osmani's
`git-workflow-and-versioning` and `shipping-and-launch`, and
`aria release verify`. Last of three specs for ARIA's release.

The skill serves projects that publish from the session. Revised on
2026-12-26, after its reality check: this repository now publishes from CI
on every merge (spec 0012), and spec 0002 accepts one exact form of tag push.

## 2. Goals

- One protocol that takes a project from a ready default branch to a
  verified release, with the owner deciding the version and clicking the
  approval.
- A check after publishing that the tag, the version files, the CHANGELOG
  and the GitHub release agree.
- One documented install path, pinned to a release, that does not go stale
  when a new version ships.

## 3. Non-goals

- Deploying, rollout, monitoring and rollback of a running service:
  everything of `shipping-and-launch` past its pre-release checklist.
- An `aria-release` workflow. Every step is the Lead's (a commit, a click,
  a push) or a single command; see design.md, section 4.
- Releasing from any branch but the remote's default branch.
- Releasing this repository, or any project whose CI publishes: the skill
  stops there (R2.8), and spec 0012's workflow does not change.
- Verifying a release that was not approved on this machine: the approval
  registry is local (R1.2).

## 4. User stories and acceptance criteria

`<tag>` below is `<prefix><version>`, with `release.tagPrefix` as the prefix.

### R1. As the owner, I want to know a release came out whole, so that a half-published release is caught at once

- **R1.1** WHEN `aria release verify <version>` runs and no other criterion of R1 yields a finding or a refusal, the command SHALL exit 0.
- **R1.2** IF this machine's registry has no consumed release approval for `<version>`, or `refs/tags/<tag>` is not on the remote, or it does not hold exactly the commit of the newest consumed approval of that version (when two were consumed, only the newest counts), THEN `verify` SHALL report a finding that names which of the three failed. An annotated tag is a finding: the push of spec 0002 (R2.1) creates a lightweight one.
- **R1.3** IF a version file at the approved commit does not hold `<version>`, THEN `verify` SHALL report a finding naming the file.
- **R1.4** IF the GitHub release for `<tag>` does not exist, is a draft, or has a body that differs from the CHANGELOG section of `<version>` at the approved commit beyond surrounding whitespace, THEN `verify` SHALL report a finding.
- **R1.5** IF `verify` reports any finding, THEN it SHALL exit 1 and list every finding.
- **R1.6** `verify` SHALL read `aria.config.json`, the version files and the CHANGELOG at the approved commit, not from the working tree, by the rules of spec 0002 (R1.6). IF one of them cannot be read there, THEN `verify` SHALL report a finding that names it.
- **R1.7** IF the lookup of the tag or of the GitHub release fails for any reason but its absence (network, authentication, `gh` not installed), THEN `verify` SHALL report a finding that names the lookup, and SHALL NOT report the tag or the release as missing. The lookup of the release SHALL have a time limit, and reaching it is a failure. No output of `verify` SHALL hold text that `git` or `gh` wrote to stderr, or the remote's URL: either can hold a credential (SEC-0003-P3).
- **R1.8** IF `<version>` is not `MAJOR.MINOR.PATCH`, THEN `verify` SHALL refuse it with exit 1 before any lookup.
- **R1.9** IF the git config does not leave `origin` as `gh`'s default repository, THEN `verify` SHALL report a finding that names `gh repo set-default`, and SHALL NOT read the release. With `origin` as the only remote, `remote.origin.gh-resolved` SHALL be unset or `base`; with other remotes, it SHALL be `base` and no other remote SHALL be marked (spec 0002, R3.5). Example reported: a fork's clone whose only remote is `origin` and whose gh default is the parent (SEC-0003-P4). `verify` SHALL read the remotes and `gh-resolved` from the user's effective git config, the global file included, as the push gate does; IF that read fails, THEN it SHALL report a finding that names the read, and SHALL NOT read the release (SEC-0003-P9).

### R2. As the Lead, I want one protocol for a release, so that I never skip a step or take one the owner did not approve

- **R2.1** The plugin SHALL ship a `release` skill that passes `aria validate contracts`.
- **R2.2** The skill SHALL give the steps of this table, in this order.

  | Step | What the skill says |
  |---|---|
  | 1 | `aria release check` |
  | 2 | The owner picks the version, with the proposed one as the recommended option |
  | 3 | `aria release prepare <version>` on a branch `release/<version>` |
  | 4 | The Lead commits the files `prepare` names and pushes the branch; the `pr` agent opens the pull request |
  | 5 | The owner merges it; the Lead never does |
  | 6 | `git fetch origin`, then `aria release plan <version>` |
  | 7 | The Lead asks the approval question exactly as printed, after telling the owner to compare its 12 digits with the default branch on GitHub |
  | 8 | `git push origin <full commit>:refs/tags/<tag>`, alone in its Bash call |
  | 9 | With the approved commit checked out, `aria release notes <version>` written to a file outside the repository |
  | 10 | `gh release create <tag> --verify-tag --title <tag> --notes-file <file>`, alone in its Bash call |
  | 11 | `aria release verify <version>` |

- **R2.3** The skill SHALL state that a refusal from `check`, `prepare`, `plan`, the push gate or `verify` stops the release, and that the Lead reports it instead of working around it.
- **R2.4** The skill SHALL state the versioning rules: the bump matches what consumers can observe, a doubtful change counts as breaking, and a CHANGELOG entry is written with the change, not at release time.
- **R2.5** The `orchestrate` skill's close-out SHALL remind the Lead that a change consumers can observe needs a CHANGELOG entry under `## Unreleased`. Its sentence that leaves "versions and the CHANGELOG alone" without a release rule SHALL be narrowed to versions and released sections, so that the two do not contradict each other (SEC-0003-P6).
- **R2.6** `THIRD_PARTY_NOTICES.md` SHALL list the `release` skill with the two source files and what was adapted.
- **R2.7** The skill SHALL state that a tag push that fails has already spent its approval, and that the Lead then runs `git ls-remote --tags origin refs/tags/<tag>`: IF the tag is there at the approved commit, the Lead continues at step 9; IF it is absent, the Lead goes back to step 6 for a new click; IF it is at another commit or the lookup fails, the Lead stops and reports it (SEC-0003-P7).
- **R2.8** The skill SHALL state, before step 1, that WHERE the project's CI creates its tags or releases, or its `CLAUDE.md` or `AGENTS.md` forbids creating them by hand, the Lead stops, says so and follows the project's own release process. Example: this repository (spec 0012).
- **R2.9** The `help` skill SHALL list `/aria-orchestrator:release` in its `Start` group.
- **R2.10** The skill's frontmatter SHALL set `disable-model-invocation: true` and SHALL NOT set `allowed-tools`: only a person starts a release, and installing the plugin approves none of its commands in advance (SEC-0003-P5).
- **R2.11** The skill SHALL tell the Lead, before the tag push of step 8, to run `git config --get-regexp '^remote\..*\.gh-resolved$'` and to compare its output with R1.9: with `origin` as the only remote, no output or only `remote.origin.gh-resolved base`; with other remotes, only `remote.origin.gh-resolved base`. IF it shows anything else, THEN the Lead SHALL stop before the push, and the owner runs `gh repo set-default`. The push gate does not check a clone with one remote (SEC-0002-P47), and `verify` runs only after the release is public (SEC-0003-P15).

### R3. As someone adopting ARIA, I want one documented way to install it, so that I get a released version and know how to update

ARIA is distributed through its own marketplace, this repository. The
Anthropic Directory accepts command hooks, workflow scripts and `bin/` only
from Verified organizations, and ARIA's rules are enforced by exactly those
(submission attempt of 2026-11-30, recorded in `docs/validation/0002.md`).

- **R3.1** The README's install section SHALL give the marketplace command pinned to a release, `/plugin marketplace add farofinolabs/aria-orchestrator#v<version>`, with `<version>` as a placeholder and a link to the latest release, then the install command, and how to move to a newer release.
- **R3.2** The install section SHALL state that ARIA is not in the Anthropic Directory and why, in one or two sentences.
- **R3.4** The install section SHALL NOT hold a literal version number, so that a release never leaves it out of date.

R3.3 (update the tag in the install section in every release's pull request)
was removed on 2026-12-26: R3.4 leaves nothing to update. Its number is not
reused.

## 5. Constraints and assumptions

- **Spec 0002 is merged before this spec is planned.** `aria release plan`,
  the release approval, its consumption, the forms of `git push` and
  `gh release create` and the reads at a commit are all 0002's. This text
  follows 0002 as it stood on 2026-12-26 (commit `04c32b4`, pull request
  #130); the reality check compares the two again before the plan.
- `gh` is installed and authenticated where releases are published.
- `aria release notes` reads the working tree (spec 0001), which is why step
  9 needs the approved commit checked out.

## 6. Open questions

- None. Owner decisions of 2026-12-26, after the reality check: the tag push
  takes 0002's exact form; the skill stops where CI publishes; the proof is
  an end-to-end test in a temporary repository instead of the release of
  v0.2.0, long past; the README uses a placeholder instead of a version.
- Owner decisions of 2026-12-27, after the security pre-review of run
  20261227T145926Z-2c71dd (6 Low, 2 Info, nothing blocking): revise the spec
  for its findings before approval; a gh default other than `origin` is a
  finding even with one remote (R1.9); only the owner starts the skill
  (R2.10).
- Owner decision of 2026-12-27, after run 20261227T152015Z-47f534 was blocked
  at T1 by issue #131: cancel it, fix SEC-0003-P9 here, and run the tasks
  again by the manual protocol of the `orchestrate` skill.
- Owner decision of 2026-12-27, after the final security review of run
  20261227T191047Z-c493b4 (2 Low, 2 Info, nothing blocking) and a random
  failure of `test/release-verify.test.mjs`: a new run that carries T2, fixes
  the test's setup, tests SEC-0003-P18 and fixes SEC-0003-P15 (R2.11).
  SEC-0003-P16 and P17 are accepted as known limits (design.md §4).
