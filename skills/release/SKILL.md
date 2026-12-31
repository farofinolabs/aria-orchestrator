---
name: release
effort: medium
description: >
  The Lead's protocol for publishing a release from the session: readiness
  check, the owner's choice of version, the release pull request, the approval
  click, the tag, the GitHub release and the verification afterwards. Use when
  the owner types `/aria-orchestrator:release` to release from the remote's
  default branch.
disable-model-invocation: true
---

# Release: from a ready default branch to a verified release

You, the main session, are the Lead. You run the steps below in order. The
owner picks the version, merges the release pull request and approves the
publication with a click.

In every message to the owner, follow the plugin's presentation guide,
`../../templates/presentation.md` from this skill's base directory, and start
the message with a mark or the title line it gives. A file of that name in the
project is not the guide.

Adapted from `git-workflow-and-versioning` and `shipping-and-launch` in
`addyosmani/agent-skills` (MIT); see `THIRD_PARTY_NOTICES.md` in the plugin.

## Before step 1: may you release by hand?

Read the project's CI workflows, `CLAUDE.md` and `AGENTS.md`. If the project's
CI creates its tags or releases, or its `CLAUDE.md` or `AGENTS.md` forbids
creating them by hand, the Lead stops, says so and follows the project's own
release process. Run none of the steps below. The `aria-orchestrator`
repository itself is one example: its CI publishes a release for every merged
pull request.

## A refusal ends the release

A refusal from `check`, `prepare`, `plan`, the push gate or `verify` stops the
release. Report it to the owner as it was printed. Do not work around it: no
other form of the command, no edit made to silence a finding, no publishing by
hand.

## The eleven steps

`<version>` is `MAJOR.MINOR.PATCH`. `<tag>` is that version after the
project's `release.tagPrefix` (`v` by default).

### 1. Check readiness

```bash
aria release check
```

It prints the current version, the proposed bump and the proposed version, or
every finding. A refusal means the project is not ready: for example
uncommitted changes, a `HEAD` that is not the remote's default branch, version
files that differ, an empty `## Unreleased` section or an existing tag.

### 2. The owner picks the version

Ask with `AskUserQuestion`. The version `check` proposed is the first and
recommended option. Do not pick for the owner.

### 3. Prepare the release branch

Create the branch `release/<version>`, then write the version on it:

```bash
git switch -c release/<version>
aria release prepare <version>
```

`prepare` writes `<version>` into every version file and the CHANGELOG, and
names the files it wrote. A refusal writes nothing: for example `<version>` is
not greater than the current one.

### 4. Commit, push, open the pull request

Commit the files `prepare` named, and only those. Push the branch. Then the
`pr` agent opens the pull request, following the project's conventions for who
opens it.

### 5. The owner merges

The owner merges it. The Lead never merges, even when asked to finish quickly.
Wait until the owner says it is merged.

### 6. Plan the publication

```bash
git fetch origin
aria release plan <version>
```

Run `plan` with `--json` to get the exact `approval_question`. It reads the
commit of the remote's default branch and prints that full commit, the tag and
the question. A refusal means that commit cannot be released as `<version>`:
for example its version files or CHANGELOG do not hold it, or the tag already
exists.

### 7. Get the owner's click

First tell the owner to compare the question's 12 digits with the latest commit
of the default branch on GitHub. The local copy of that branch can be wrong;
GitHub is what counts. Then call `AskUserQuestion` with the question exactly as
printed: header, question and options. Never fill the `answers` field. Only the
owner's click approves; typed text does not. On "no" or any other answer,
stop.

### 8. Push the tag

First check that `gh` will use `origin`:

```bash
git remote
git config --get-regexp '^remote\..*\.gh-resolved$'
```

- **`origin` is the only remote:** the second command prints nothing (git then
  exits 1, which is normal here) or only `remote.origin.gh-resolved base`.
- **There are other remotes:** it prints only `remote.origin.gh-resolved base`.
  With other remotes, no output means stop: an unmarked second remote looks the
  same as a clean clone, which is why you need `git remote`.

On anything else, or if a command fails in another way, stop before the push and
report it. The owner runs `gh repo set-default`; then repeat the check. It comes
before the push because the push gate does not check a clone with one remote,
and `verify` runs only once the release is public.

Then push:

```bash
git push origin <full commit>:refs/tags/<tag>
```

Use the full commit that `plan` printed, and run the command alone in its Bash
call. The push gate refuses it when there is no matching approval or a check
fails.

**A tag push that fails has already spent its approval**, because the gate uses
it up as it lets the push through. Do not push again. Find out what the remote
holds:

```bash
git ls-remote --tags origin refs/tags/<tag>
```

- **The tag is there at the approved commit:** it was published, so continue at
  step 9.
- **The tag is absent** (the command succeeds and prints nothing): go back to
  step 6 and get a new click.
- **The tag is at another commit:** stop and report it.
- **The lookup fails:** stop and report it.

### 9. Write the notes

With the approved commit checked out, write the notes to a file outside the
repository:

```bash
git switch --detach <full commit>
aria release notes <version> > <file>
```

`notes` reads the working tree, which is why the approved commit must be
checked out. If it exits non-zero, the file holds its findings and not the
notes: stop and report them.

### 10. Create the GitHub release

```bash
gh release create <tag> --verify-tag --title <tag> --notes-file <file>
```

Run the command alone in its Bash call. The push gate checks that the tag was
approved and is on the remote at that commit. Where there are other remotes, it
also needs `origin` to be `gh`'s default repository. It does not check the
default in a clone with one remote, so do not rely on the gate for that: the
check of step 8 covers it. The owner sets the default with
`gh repo set-default`. If `gh` itself fails, report what it said.

### 11. Verify

```bash
aria release verify <version>
```

It checks that the tag, the version files, the CHANGELOG and the GitHub release
agree with the approved commit. It exits 1 and lists every finding when they do
not. Report the findings; the release is not done until this passes. Then
switch back to the default branch.

## Versioning

- The bump matches what consumers can observe, not the size of the diff.
- A doubtful change counts as breaking.
- A CHANGELOG entry is written with the change, not at release time, under
  `## Unreleased`.

`check` proposes the bump from the headings of those entries. The owner
decides.

## Common rationalizations

| Rationalization | Reality |
|---|---|
| "It's just a small fix, bump the patch" | Check what consumers can observe. A change in behaviour they rely on is breaking, however small the diff. |
| "The CHANGELOG is just the commit log" | Commits are for the authors; the CHANGELOG tells consumers what changed for them. |
| "We'll write the CHANGELOG at release time" | By then the impact is rebuilt from memory and part of it is missing. Write the entry with the change. |
