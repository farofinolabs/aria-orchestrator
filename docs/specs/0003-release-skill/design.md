# Design: release skill

**Spec ID:** 0003
**Status:** Implemented (runs 20261227T191047Z-c493b4 and 20261227T225237Z-1db38c; release 0.2.24); every R#.# verified by `npm test` (1736/1736 after merging 0.2.23), with `gh` proved only against a stub: the first project that releases with the skill is the first real run. Final security review: nothing blocking. Known limits, accepted by the owner: SEC-0003-P16 and P17 (design.md §4).

## 1. Approach

- **`aria release verify <version>`** in `lib/release.mjs` and
  `bin/aria.mjs`. In this order:
  1. the version pattern of spec 0001 (R1.8);
  2. the newest consumed release approval of that version, from the registry
     of spec 0002; without one there is no commit to compare, so `verify`
     reports it and stops (R1.2);
  3. the config, the version files and the CHANGELOG at the approved commit,
     through the function spec 0002 adds for `release plan` and the push
     gate, not a second reader (R1.3, R1.6). What that function returns to
     those two callers does not change;
  4. `git ls-remote --tags origin` for `refs/tags/<tag>`, compared with the
     approved commit without peeling, so an annotated tag differs (R1.2);
  5. `gh release view <tag> --json isDraft,body` (R1.4), after the check of
     gh's default repository (R1.9), with `GH_REPO` and `GH_HOST` removed
     from the environment, the four variables of spec 0002 (R3.9) set, stdin
     ignored and a time limit of 30 seconds, as for `git ls-remote`.

  A finding in one step does not skip the next ones, unless they need what
  it could not read (the tag prefix, for example), so one call lists every
  finding (R1.5). `gh` and `git` run with an argument array, never a shell.
  Text that comes from the remote is printed through `safeText`.
- **Its own reader of approvals and remotes (SEC-0003-P2).** The push gate's
  functions for the consumed approval and for gh's default repository are
  not exported, and `lib/push-gate.mjs` stays out of T2: this spec does not
  touch the gate. `verify` reads approvals through the registry's exported
  read functions and checks `gh-resolved` itself, with a plain `git remote`
  and `git config --null --list`: `hardenedGit` ignores the user's global
  config, where a second remote or its mark can be (SEC-0003-P9). T1's cases for R1.2 and
  R1.9 guard against the two copies drifting apart.
- **Absent or unknown (R1.7).** An `ls-remote` that succeeds without the ref
  means an absent tag; any failure is a failed lookup. For `gh`, only its
  "release not found" answer means absent. A finding for a failed lookup
  names the lookup and nothing else: stderr is read to tell the cases apart
  and is never printed, because `safeText` does not redact.
- **`skills/release/SKILL.md`**: when to stop before starting (R2.8), the
  steps of R2.2, each with its command and what a refusal means (R2.3,
  R2.7), a short versioning section (R2.4), and a "Common rationalizations"
  table adapted from Addy's, limited to the rows that apply to a tag
  release. Effort `medium` in `lib/model-policy.mjs`: the steps are
  commands, the judgement is the bump, which the owner makes. Its
  frontmatter is that of R2.10.
- **`orchestrate`**: one line in its close-out, and the sentence on leaving
  the CHANGELOG alone narrowed to versions and released sections (R2.5).
- **`help`**: one line in the `Start` group (R2.9).
- **Notices**: a row in `THIRD_PARTY_NOTICES.md`, at the commit already
  cited there (R2.6).
- **Install**: the README's install section (R3.1, R3.2, R3.4). The site
  already pins its command to the latest release at build time
  (`site/src/Page.jsx`) and does not change.
- **`aria release` docs**: the README's "Release" table gains `verify`.

## 2. Interfaces and data

- `lib/release.mjs`, `bin/aria.mjs`, `lib/model-policy.mjs`: `engine`.
- `skills/release/SKILL.md`, `skills/orchestrate/SKILL.md`,
  `skills/help/SKILL.md`, `THIRD_PARTY_NOTICES.md`, `README.md`,
  `CHANGELOG.md`: `content`.
- `test/release-verify.test.mjs` (R1), `test/release-skill.test.mjs` (R2,
  R3) and `test/help-skill.test.mjs` (its list of the `Start` group): `test`.

## 3. Migrations and rollout

None. `verify` only reads. Rollback: revert the commit.

## 4. Risks and alternatives considered

- **An `aria-release` workflow**, as the roadmap first said: rejected for
  now. A workflow pays off when agents work in parallel or a cheap model
  runs many steps. Here the commit and the tag push belong to the Lead
  (subagents are denied both), the approval is a click in the main
  session, and the rest are single commands. A workflow would add a
  controller turn per command and no parallelism. Revisit if a release
  grows steps an agent can do alone (for example, drafting the CHANGELOG
  from merged specs).
- **An annotated tag**, as this spec first asked: rejected. Spec 0002 pushes
  the approved commit itself, so moving a local tag publishes nothing else.
- **Detecting in code that CI publishes** (R2.8): rejected. No reading of a
  workflow file is reliable; the skill tells the Lead what to look for.
- **Letting `verify` run without a local approval**, for releases published
  by CI or on another machine: rejected. There would be no approved commit
  to compare with, and a pass would say less than it seems to.
- Verifying the release body word for word: kept, normalised only for
  surrounding whitespace, so an edited release shows up.
- **Known limit: a global `insteadOf`** (SEC-0003-P16). `verify` looks the
  tag up with the hardened `git ls-remote`, which ignores the global git
  config, while `gh` follows it. A global rewrite of `origin`'s URL to a
  mirror that holds the release can make `verify` read the tag on one
  repository and the release on the other. The push gate has the same split;
  a fix belongs to both together.
- **Known limit: control characters in the CHANGELOG** (SEC-0003-P17).
  `aria release notes` prints them escaped, so the published body differs
  from the section and `verify` reports it. It is a false finding, never a
  false pass.
- **Accepted limit: `gh` is a stub in the tests.** They prove the sequence
  and the gate, not GitHub's own answers. The first project that releases
  with the skill is the first real run (tasks.md, manual verification).

## 5. Verification

- `test/release-verify.test.mjs`: temporary repositories with a bare
  `origin` and a stub `gh` on the `PATH`. One case runs the whole sequence:
  `check`, `prepare`, a merge, `plan`, the click through the question hook,
  the exact push through the push gate, the stub release, `verify` with
  exit 0.
- `test/release-skill.test.mjs`: the text of the skills, the notices and the
  README, as `test/spec-skill.test.mjs` does.
- `aria validate contracts` for the skill.
