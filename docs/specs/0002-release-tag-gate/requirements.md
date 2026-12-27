# Requirements: release tag gate

**Spec ID:** 0002
**Status:** Implemented (runs 20261226T190757Z-3ef06a, 20261226T222734Z-221a33 and 20261227T021234Z-6a6ae1; release 0.2.22); every R#.# verified by `npm test` (1615/1615) and the final security review (no Critical or High finding). Known issues, accepted by the owner: SEC-0002-P37, P46, P47 and P56 to P61 (design.md §4); follow-up for P56 to P61 is #133.

## 1. Summary

A release becomes public when its tag reaches the remote. Today nothing in
ARIA guards that: `git push --tags` passes `push-gate` unchecked,
`gh release create` without `--verify-tag` creates the tag on GitHub
directly, and the `pr` agent's `gh api repos/…` allowance can send a POST.
When v0.1.0 was tagged, only Claude Code's auto mode stopped an unapproved
push. This spec makes the owner's click the only way a release tag leaves
the machine, as the plan approval is for a run. Second of three specs for
ARIA's release; it builds on `aria release` from spec 0001.

## 2. Goals

- A release tag reaches the remote only after the owner clicked an
  approval for that version at that commit, recorded by the question hook.
- Every path ARIA can see that publishes a tag or a release goes through
  that check.

## 3. Non-goals

- Guarding commands the owner types in their own terminal or with `!`:
  hooks do not see them, and the owner may publish by hand.
- Branch protection or GitHub rulesets; CI stays the guarantee for branches.
- Deleting or moving a published tag.

## 4. User stories and acceptance criteria

### R1. As the owner, I want to approve a release by clicking, so that a model cannot approve it for me

- **R1.1** WHEN `aria release plan <version>` runs, the command SHALL read the commit of the remote's default branch from the remote itself (`git ls-remote`), and print the release approval question for `<version>` at that commit, with the commit's first 12 hex digits in the question. IF that commit is not in the local repository, THEN it SHALL refuse and name `git fetch origin`.
- **R1.2** IF at that commit a file of `release.versionFiles` does not hold `<version>`, or the CHANGELOG has no `<version>` section or an empty one, or the tag `<prefix><version>` is on the remote, or it exists locally at another commit, or any of these lookups fails, THEN `plan` SHALL refuse and name each failed condition. An empty `## Unreleased` section is not a failure (`aria release prepare` leaves it so), nor is a local tag already at that commit (a push that failed is approved again without deleting the tag).
- **R1.6** `aria release plan` and `push-gate` SHALL read `release.versionFiles`, `release.changelog` and `release.tagPrefix` from `aria.config.json` at the commit being released, not from the working tree, with the defaults of spec 0001 for a missing key, and SHALL read every object without replace refs (`git replace`). IF that file is missing or invalid at the commit, THEN they SHALL refuse (SEC-0002-P17, P18). These reads SHALL NOT fetch: IF an object is missing locally, as in a partial clone, THEN they SHALL refuse and name `git fetch` (SEC-0002-P29).
- **R1.3** WHEN the owner clicks the yes option of exactly that question in the main interactive session, the question hook SHALL record a release approval with the version and the full commit. IF the 12 digits do not resolve to exactly one commit object whose full id starts with them (a branch or tag of that name never counts), THEN it SHALL record nothing (SEC-0002-P3). IF that commit is not reachable from the local `refs/remotes/origin` default branch, or its version files or CHANGELOG fail R1.2, THEN it SHALL record nothing either, so that a question asked without `aria release plan` is held to the same local checks (SEC-0002-P28).
- **R1.4** IF the question was answered with pre-filled `answers`, from a subagent, or differs from the template in any key or text, THEN the hook SHALL record no release approval, with the same rejection reasons as the plan approval.
- **R1.5** The release question's texts SHALL live in `locales/<locale>.json`, in every supported locale.

### R2. As the owner, I want a tag push refused without my approval, so that a release cannot be published by mistake

The gate is a closed list: it allows the forms written here and refuses
every other command it recognises as a push. Each refusal prints the
accepted form as R2.14 says.

- **R2.1** WHEN a `git push` would send a tag, `push-gate` SHALL allow it only in the form `git push origin <full commit>:refs/tags/<prefix><version>`, with the 40 or 64 hex digits of the commit, no option and no other refspec, and only if all of these hold: an unconsumed release approval, recorded by the installed question hook (same hook digest), exists for that version at that commit; the commit is reachable from the local `refs/remotes/origin` default branch; and the version files and the CHANGELOG at that commit pass R1.2. Examples refused: `git push origin v0.3.0`, `git push origin HEAD:refs/tags/v0.3.0`, `git push origin tag v0.3.0` (SEC-0002-P1, P3).
- **R2.2** IF any condition of R2.1 fails, THEN `push-gate` SHALL refuse the push and name the failed condition and the command that fixes it.
- **R2.3** WHEN any other `git push` runs, `push-gate` SHALL allow it only if every part of it is on these lists, and SHALL refuse it otherwise: before `push`, only `-C <dir>` once and `-c color.*` or `-c core.pager`; after it, only `-u`, `--set-upstream`, `-f`, `--force`, `--force-with-lease`, `--force-if-includes`, `--no-follow-tags`, `-q`, `--quiet`, `-v`, `--verbose`, `--progress`, `--porcelain`, `--no-verify`, `-n`, `--dry-run`, `--atomic`, `-d` and `--delete`, spelled in full; no environment assignment; and refspecs whose source is `HEAD`, `@` or the current branch and whose destination is absent or starts with `refs/heads/`. IF the current branch is named `<prefix>MAJOR.MINOR.PATCH`, THEN its short name is refused as a source too (SEC-0002-P24). A deletion (`--delete <name>`, `:<name>`) needs no such refspec, but SHALL be held to every other rule of this criterion, of R2.6 and of R2.7 (SEC-0002-P23). Examples refused: `git push --tags origin :old-branch`, `git push --mirror origin :old-branch`, `git push --force origin HEAD:v0.2.21`, `--tags`, `--tag`, `--follow-tags`, `--all`, `--branches`, `--mirror`, `git push origin +HEAD:v0.2.21`, `git push origin HEAD:tags/v0.2.21`, `git --attr-source HEAD push`, `HOME=/tmp/h git push` (SEC-0002-P1, P14, P15).
- **R2.4** WHEN a tag push is allowed, `push-gate` SHALL first consume that approval through an exclusive file creation that refuses any existing file, so a second push of the same version needs a new click and two concurrent pushes cannot share one. Only the newest approval of a version counts, and consuming it SHALL spend every earlier approval of that version: two clicks before one push allow one push (SEC-0002-P27).
- **R2.5** IF one `git push` names more than one tag, THEN `push-gate` SHALL refuse it.
- **R2.6** IF any `git push` runs while the effective git config (system, global and local) sets `push.followTags` to true, `remote.<name>.mirror` to true, or a `remote.<name>.push` that covers tags, or a `branch.<current branch>.merge` that does not start with `refs/heads/`, or that config cannot be read, THEN `push-gate` SHALL refuse it and name the setting (SEC-0002-P1, P32).
- **R2.7** IF a tag push is not the only command of its Bash call, THEN `push-gate` SHALL refuse it without consuming the approval. IF a branch push has before it, in the same Bash call, anything but `cd <literal path>` or `git` with `add`, `commit`, `fetch`, `status`, `log`, `diff`, `show`, `rev-parse`, `switch` or `checkout`, THEN `push-gate` SHALL refuse it and say to push in a separate call; what comes after a branch push is not restricted. Examples refused: `git tag -f v0.3.0 HEAD && git push …`, `git config push.followTags true && git push origin HEAD`, `npm test && git push` (SEC-0002-P2, P12).
- **R2.8** IF a tag push comes from a subagent (the payload has an `agent_id`), THEN `push-gate` SHALL refuse it without reading or consuming an approval (SEC-0002-P6).
- **R2.9** WHEN `push-gate` or the tool guard reads a command, it SHALL join each backslash-newline first, as the shell does. Example refused: `git push \` with `--tags` on the next line (SEC-0002-P11).
- **R2.10** IF a command runs `git send-pack`, `git-push` or `git-send-pack`, or a git subcommand written with a quote, a backslash or `$` inside the word, or one that the effective config defines as an alias (`alias.<name>` or `alias.<name>.command`) which, followed through other aliases to its end, runs `push` or `send-pack` or starts with `!`, or one that is neither a git command installed here nor an alias, THEN `push-gate` SHALL refuse it (SEC-0002-P16, P25).

- **R2.11** WHEN a tag push, `gh release create` or `gh release edit` runs, `push-gate` SHALL allow it only if the working directory is the root of a registered worktree of `CLAUDE_PROJECT_DIR`, as for a branch push, and every push URL of `origin` (`pushurl` and `pushInsteadOf` applied) is its fetch URL; and it SHALL read and consume approvals only in the registry of `CLAUDE_PROJECT_DIR`. Example refused: the same command in a second clone with its own `origin`, whether or not that clone has a registry (SEC-0002-P31).
- **R2.12** WHEN Claude Code's Monitor tool runs with a `command`, `push-gate` and the tool guard SHALL give the same decision as for a Bash call with that command, in every rule of theirs, and `hooks/hooks.json` SHALL match `Monitor` for both. A Monitor call without a `command` is not affected (SEC-0002-P34).
- **R2.13** IF a push, or a `gh release` or `gh api` command that R3.8 refuses when wrapped, is in the command that `git submodule foreach`, `git rebase --exec` (`-x`) or `git bisect run` would run, quoted or not, THEN `push-gate` SHALL refuse it as a wrapped one, and the tool guard SHALL deny a subagent what R4.1 denies it. IF `git` or `gh` runs under a command that appends arguments to it (`xargs`, `parallel`, `find`) and the text holds no subcommand for it, THEN `push-gate` SHALL refuse it and the tool guard SHALL deny it to a subagent. There, `git` or `gh` counts as run only where the runner starts a program: the command of `xargs` or `parallel`, or what follows `-exec`, `-execdir`, `-ok` or `-okdir` of `find`; a word that only mentions them, such as a file name or a search pattern, does not. The same runners with other commands stay allowed. Examples refused: `git submodule foreach 'git push --tags'`, `git submodule foreach git push --tags`, `git submodule --quiet foreach --recursive 'git push --tags'`, `git rebase -x 'git push --tags' main`, `git rebase --exec='git push --tags' main`, `git bisect run git push --tags`, `git bisect run sh -c 'git push --tags'`, `echo push --tags | xargs git`, `echo release create v0.3.0 | xargs gh`. Examples allowed: `git submodule foreach 'git fetch'`, `git submodule update --init vendor/git docs`, `git rebase --exec 'npm test' main`, `git rebase -i main`, `git ls-files | xargs git add`, `git ls-files | xargs grep -l git`, `find . -name git -type f`, `find . -exec git add {} +` (SEC-0002-P43, P44, P51, P54).
- **R2.14** WHEN `push-gate` refuses a `git push` because of its form, directory, wrapping, preceding commands or git config, the refusal SHALL print the accepted form: the tag form of R2.1 if an argument of the push names `--tags`, `--tag`, `--follow-tags`, `refs/tags/` or a source `<prefix>MAJOR.MINOR.PATCH`, and the branch form otherwise. Here `<prefix>` comes from the working tree's config, or is `v` if that cannot be read. Example with the branch form: `git commit -m "document --tags" && npm test && git push`. A refusal by a check of `aria gate` prints that check's own finding instead (SEC-0002-P45, P53).

### R3. As the owner, I want a GitHub release created only for an approved tag, so that `gh` is not a way around the gate

The same closed list, for `gh release` and `gh api`, for the Lead and for
every subagent.

- **R3.1** The hook SHALL allow `gh release` only with the subcommands `view`, `list`, `download`, `verify` and `verify-asset`, with `create` in the form of R3.2 and with `edit` in the form of R3.6, and SHALL refuse every other one. Examples refused: `gh release new`, `gh release upload`, `gh release delete` (SEC-0002-P10).
- **R3.2** WHEN `gh release create <tag>` runs, the hook SHALL allow it only with a bare `--verify-tag` or `--verify-tag=true`, no option other than `--title`, `-t`, `--notes`, `-n`, `--notes-file`, `-F`, `--latest` and `--prerelease`, exactly one positional argument, the tag, and `<tag>` on the remote at the commit of a release approval consumed by R2.4. `gh` uploads every further argument as a file. Example refused: `gh release create v0.3.0 --verify-tag file.zip` (SEC-0002-P30). IF the remote lookup fails, THEN the hook SHALL refuse it and name the lookup.
- **R3.3** WHEN a `gh api` command is not a GET, the hook SHALL allow it only for an endpoint under `repos/<owner>/<repo>/issues` or `repos/<owner>/<repo>/pulls`, with no `..` segment and no `%`, and never `pulls/<number>/merge`, and SHALL refuse it otherwise (SEC-0002-P22). The request is a GET only if every method given (`-X GET`, `-XGET`, `--method GET`, `--method=GET`) is GET, or if none is given and there is no field or input option in any spelling (`-f`, `-F`, `--field`, `--raw-field`, `--input`, attached values included). A leading slash, a full `https://api.github.com/…` URL and `{owner}/{repo}` placeholders are read as the same endpoint. Examples refused: `gh api -X PUT repos/o/r/pulls/130/merge`, and a POST to `releases`, `git/refs`, `git/tags` or `actions/workflows/…/dispatches` (SEC-0002-P5).
- **R3.4** The `pr` agent's `gh api` allowance SHALL accept only GET requests by the rule of R3.3, and SHALL refuse a `gh api` option it does not know.
- **R3.5** IF `gh release create` or `gh release edit` carries `-R` or `--repo`, or `GH_REPO` or `GH_HOST` is set in the command or the environment, or is not the only command of its Bash call, THEN the hook SHALL refuse it (SEC-0002-P2, P4). IF `origin` is not the only remote, THEN the hook SHALL refuse it unless the git config marks `origin`, and no other remote, as gh's default repository (`remote.origin.gh-resolved` is `base`), and SHALL name `gh repo set-default` (SEC-0002-P21).
- **R3.6** WHEN `gh release edit <tag>` runs, the hook SHALL allow it only with exactly one positional argument, the tag, and the options `--title`, `-t`, `--notes`, `-n`, `--notes-file`, `-F`, `--latest` and `--prerelease`. Examples refused: `--draft=false`, `--tag`, `--target` (SEC-0002-P4).
- **R3.7** WHEN `gh api graphql` runs, the hook SHALL allow it only if its query is literal in the command and holds no mutation other than `addComment`, `addPullRequestReviewThreadReply`, `resolveReviewThread`, `unresolveReviewThread`, `minimizeComment`, `markPullRequestReadyForReview` and `convertPullRequestToDraft`. A query from a file, standard input or a shell variable is refused, and so is a command with a mutation that also has a fragment, more than one operation or more than one `query` field. Examples refused: `createRef` alone, as a second field, under a GraphQL alias, inside a fragment, or in a second `-f query=` (SEC-0002-P4, P26).
- **R3.8** IF a `gh release` or a `gh api` command that R3.1 to R3.7 would not allow, or would need to check, runs inside a wrapper, `eval`, `xargs`, a command substitution or an environment prefix, THEN the hook SHALL refuse it, as it refuses a wrapped push. Examples refused: `timeout 300 gh release create v0.3.0`, `echo $(gh release create v0.3.0)` (SEC-0002-P13).
- **R3.9** IF a command runs a `gh` subcommand that `gh alias list` shows as an alias whose text contains `release` or `api` or starts with `!`, THEN the hook SHALL refuse it (SEC-0002-P16). The hook SHALL run that `gh` with `GH_TELEMETRY=false`, `DO_NOT_TRACK=1`, `GH_NO_UPDATE_NOTIFIER=1` and `GH_NO_EXTENSION_UPDATE_NOTIFIER=1`, so that it makes no network request (SEC-0002-P33).
- **R3.10** IF a Bash call runs `gh alias set` or `gh alias import` and any other `gh` command, in either order, or runs `gh` and sets `GH_CONFIG_DIR`, `XDG_CONFIG_HOME` or `HOME`, by prefix, `env` or `export`, THEN the hook SHALL refuse it, because R3.9 reads the aliases before the call runs. `gh alias set` alone in its call stays allowed. Example refused: `gh alias set pub 'release create' && gh pub v0.3.0` (SEC-0002-P35).

### R4. As the owner, I want subagents kept out of releases entirely, so that only the Lead and I publish

- **R4.1** IF a subagent runs `aria release plan`, `gh release` (any subcommand but `view` and `list`), or any `git push` (`git -C <dir> push` included), THEN the tool guard SHALL deny it.
- **R4.2** WHILE a task is running, IF a subagent runs `aria release prepare`, THEN the tool guard SHALL deny it; `aria release check` and `aria release notes` stay allowed (SEC-0001-P1, issue #128).
- **R4.3** The tool guard's allowance for the `pr` agent's `gh pr` and `gh issue view` commands SHALL accept only one parsed command: IF a newline outside quotes starts a second command, or the text has a process substitution, THEN the allowance SHALL NOT apply. A quoted body of several lines stays allowed. Example refused: `gh pr view 1`, a newline, `git commit -am x`. The read rules that apply to read-only agents and to the `pr` agent SHALL also refuse a command in which a newline or `&` outside quotes starts another command; a pipe between read commands stays allowed. Example refused: `cat README.md`, a newline, `git commit -am x` (SEC-0002-P49, P52).

### R5. As someone installing the plugin, I want every hook disclosed, so that nothing it runs or writes is a surprise

The Anthropic Directory's security scan rejects behaviour a plugin does not
disclose; this is also what an owner needs before trusting the guards.

- **R5.1** The README's "Hooks" table SHALL have one row per entry of `hooks/hooks.json`, naming its event, its matcher and its script.
- **R5.2** Each row SHALL state what the hook can deny and every path it writes, or that it writes nothing.
- **R5.3** The "Hooks" section SHALL state that the only network request a hook makes is the push gate's `git ls-remote` to `origin`, made only for a `gh release create` command, and that a failed lookup refuses the command. To keep that true in a partial clone, every hook SHALL run git with `GIT_NO_LAZY_FETCH=1` (SEC-0002-P33).
- **R5.4** IF an entry of `hooks/hooks.json` has no row in the table, or a row names an event, matcher or script that `hooks/hooks.json` does not, THEN `npm test` SHALL fail naming it.
- **R5.5** The "Hooks" section SHALL also state: the git version from which `GIT_NO_LAZY_FETCH` works (2.45), and that an older git may fetch a missing object in a partial clone; that the gate refuses a git subcommand it cannot identify, a command naming `git` or `gh` that it cannot parse, and a `gh` command other than `release` and `api` when it cannot list the aliases; that a release click which fails the local checks records nothing; and, under what the gate does not cover, a request to GitHub's API by another client (`curl`), text piped to a shell, a git or `gh` config file written directly, an existing git alias redefined and used in the same call, a PowerShell tool, `gh release edit` in a fork's clone whose gh default is the parent, and the deletion of a remote tag, which is allowed (SEC-0002-P37, P46 to P48, P50, P55).

## 5. Constraints and assumptions

- The release approval reuses the approval registry
  (`lib/approval-registry.mjs`): same directory, same file checks, same
  hook digest, a new event type.
- A wrapped push (`sh -c`, `eval`, an alias) is already refused by
  `push-gate`; the same reading covers tag pushes. An alias stored in the
  git config is not seen today; R2.10 adds it.
- This repository publishes from CI on every merge (spec 0012); hooks do
  not see that workflow, and this spec does not change it. The gate serves
  projects that release from the session, and this one if a session tries.

## 6. Open questions

- None. Owner decisions of 2026-12-26, after the reality check: R1.2 checks
  the release commit instead of reusing `aria release check`, whose
  `## Unreleased` condition fails on every prepared release; R5.3 discloses
  the lookup R3.2 needs; R4.2 takes in issue #128.
  After the security review of the first plan (SEC-0002-P1 to P9): one exact
  form of tag push, and P3 to P6 fixed in this spec. After the review of the
  second plan (SEC-0002-P10 to P20): the gate allows known forms only,
  instead of refusing known bad ones. After the review of the third plan,
  which blocked nothing: SEC-0002-P21 to P29 fixed here before approval. The run of the
  fourth plan was blocked by a plugin bug before any task was accepted;
  SEC-0002-P30 to P34 are fixed here before the next one. After the final
  review of the first complete implementation, which blocked nothing: the
  owner chose to fix SEC-0002-P35, P43 to P45 and P48 to P50 before closing
  (R2.13, R2.14, R3.10, R4.3, R5.5), and to record P37, P46 and P47 as known
  risks in design.md §4. The review of that plan blocked nothing;
  SEC-0002-P51 to P55 are fixed here before approval.
