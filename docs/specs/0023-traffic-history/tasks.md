# Tasks: traffic history

**Spec ID:** 0023
**Status:** Implemented in 0.2.18; the first workflow run is for the owner to check

## Tasks

- [ ] **T1** Write the failing tests for the merge, the failures and the workflow's shape (`test`) → R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5, R3.2, R3.3, R3.4, R3.5, R3.6

  Create `test/traffic.test.mjs` against `.github/scripts/traffic.mjs`
  (design.md §2), with a fake `fetch`. Cases: a first run on an empty
  history stores every day and one window (R1.2, R1.5); a day already
  stored is replaced (R1.3); a day absent from the response is kept (R1.4);
  a day in only one endpoint gets zeros for the other; the same input twice
  gives byte-identical output, and `mergeHistory` reports "unchanged" for
  it (R1.6, R1.7); a 403 or 500 from either endpoint rejects with the
  endpoint and status and leaves the file's bytes unchanged (R2.1); a body
  missing `uniques` rejects (R2.2); a history that is not JSON, or has no
  `days`, rejects and is not rewritten (R2.3); the CLI with no
  `TRAFFIC_TOKEN` exits non-zero and the fake `fetch` is never called
  (R2.4); no error message or output contains the token string (R2.5).
  The CLI is called in-process through the module's exported
  `main({ argv, env, fetch })`, never as a child process (SEC-0023-P6); a
  `--repo` that does not match `^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$` rejects
  before any request, and every request goes to `https://api.github.com`
  whatever the environment holds.
  Every file case uses a directory under `os.tmpdir()`.

  Also create `test/traffic-workflow.test.mjs`, which reads
  `.github/workflows/traffic.yml` as text (no YAML parser: line-anchored
  regexes over the layout design.md §1 fixes) and fails unless
  (SEC-0023-P1 to P5, P7):
  - `on:` holds exactly `schedule` and `workflow_dispatch`, and the file
    has no `push:`, `pull_request`, `pull_request_target` or
    `workflow_run` (R3.3);
  - the job's `if:` requires both
    `github.repository == 'farofinolabs/aria-orchestrator'` and
    `github.ref == 'refs/heads/main'` (R3.4);
  - concurrency group `traffic` with `cancel-in-progress: false` (R3.5);
  - there is exactly one `permissions:` block, it holds only
    `contents: write`, and the file has no `write-all` (R3.6);
  - the job declares `environment: traffic`, and `TRAFFIC_APP_ID` and
    `TRAFFIC_APP_PRIVATE_KEY` appear only in the token step (SEC-0023-P3);
  - every `uses:` is pinned to a 40-hex commit SHA followed by a
    `# v<version>` comment, and `persist-credentials: false` appears at
    least as many times as `actions/checkout` does;
  - the token step has `repositories: aria-orchestrator`, and its only
    `permission-` input is `permission-administration: read`;
  - `TRAFFIC_TOKEN` is set only in the script step's `env:`, from
    `steps.<id>.outputs.token`, and the file never mentions `GITHUB_ENV`;
  - `github.token` or `secrets.GITHUB_TOKEN` appears exactly once, as
    `GH_TOKEN` in the push step's `env:`, and that step runs
    `gh auth setup-git` before the push; the file has no workflow- or
    job-level `env:` and no `set-url`, `x-access-token`, `extraheader` or
    `credential.helper` (SEC-0023-P10);
  - no line inside a `run:` block contains `${{`;
  - the no-change test is `git add traffic.json && git diff --cached
    --quiet`, the orphan branch is created inside `./traffic-data`
    (R3.2), and the push is exactly
    `git push origin HEAD:refs/heads/traffic` with no `--force` or `-f`
    (R3.6).

  Record the red run of both files in the handoff (the workflow test is
  red because `traffic.yml` does not exist yet).

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/traffic.test.mjs
    - test/traffic-workflow.test.mjs
  verification:
    - node --check test/traffic.test.mjs
    - node --check test/traffic-workflow.test.mjs
  ```

- [ ] **T2** Write the traffic script (`lead`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5

  `.github/scripts/traffic.mjs` as in design.md §2 to §4, with the CLI as
  an exported `main({ argv, env, fetch })` (run when the file is the entry
  point), the base URL fixed to `https://api.github.com` with no
  environment override, and `--repo` validated before the URL is built
  (SEC-0023-P6). The tests of `test/traffic.test.mjs` pass.

  ```yaml task-meta
  id: T2
  depends_on: [T1]
  allowed_paths:
    - .github/scripts/traffic.mjs
  verification:
    - node --test test/traffic.test.mjs
  ```

- [ ] **T3** Write the scheduled workflow (`lead`) → R1.1, R1.7, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6

  `.github/workflows/traffic.yml` as in design.md §1: `schedule`
  (`17 6 * * *`) and `workflow_dispatch` only; job `if:
  github.repository == 'farofinolabs/aria-orchestrator' && github.ref ==
  'refs/heads/main'` (SEC-0023-P4); `environment: traffic`, which holds
  the secrets and allows only `main` (SEC-0023-P3); concurrency group
  `traffic`, `cancel-in-progress: false`; `permissions: contents: write`
  and nothing else; every `uses:` pinned to a commit SHA with a version
  comment and both checkouts with `persist-credentials: false`, as in
  `release.yml` (SEC-0023-P1); the App token from
  `actions/create-github-app-token` (secrets `TRAFFIC_APP_ID` and
  `TRAFFIC_APP_PRIVATE_KEY`, `repositories: aria-orchestrator`,
  `permission-administration: read`, design.md §6) passed to the script
  step's `env:` only as `TRAFFIC_TOKEN`, from the step output, never
  through `GITHUB_ENV` (SEC-0023-P5); the orphan branch created inside
  `./traffic-data` so its first commit holds only `traffic.json`
  (SEC-0023-P7); `git add traffic.json && git diff --cached --quiet`
  decides whether to commit; a static commit message, no `${{ }}` inside
  `run:`; the push step alone gets `env: GH_TOKEN: ${{ github.token }}`
  and runs `gh auth setup-git && git push origin
  HEAD:refs/heads/traffic`, without `--force`, so no credential is written
  to a repository config (SEC-0023-P10). A governance
  path: `security` reviewed the plan before dispatch (SEC-0023-P1 to P12)
  and reviews the file before done. `test/traffic-workflow.test.mjs` (T1)
  passes.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - .github/workflows/traffic.yml
  verification:
    - node --test test/traffic-workflow.test.mjs
  ```

- [ ] **T4** README, CHANGELOG and spec status (`content`) → R3.1

  A short "Traffic history" note in the README (what is kept, where, that
  the `traffic` branch is public (SEC-0023-P11), and that clones are not
  installs). Rerun `npm test` and record the result.
  Move the entry into a new `## <version> — <date>` CHANGELOG section with
  the next patch version (CLAUDE.md), and update `Status:` in the three
  spec files to what landed. Add a "Known issues" section to tasks.md
  with the owner's decision of 2026-12-23: `run()` in
  `test/traffic.test.mjs` replaces `process.stdout.write` while `main()`
  runs, so under `node --test` process isolation the per-test reports are
  swallowed ("tests 1" instead of 17; a failure still exits non-zero but
  names only the file). To be fixed by a later spec (capture `console.*`
  only). Change nothing else in the spec's decision records
  (SEC-0023-P15).

  ```yaml task-meta
  id: T4
  depends_on: [T3, T6]
  allowed_paths:
    - README.md
    - CHANGELOG.md
    - docs/specs/0023-traffic-history/**
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T6** Accept the token action in the Node 24 check (`test`) → R3.3

  Added on 2026-12-23 after run 20261223T181436Z-95de6d blocked at T4:
  `npm test` fails because `test/node-version.test.mjs` (spec 0012)
  lists only `actions/checkout` and `actions/setup-node` in
  `NODE24_ACTIONS`, and T3's workflow uses
  `actions/create-github-app-token`. Its v3.5.0 (commit
  `acaece7d8da19e4b5d04e168913c70a76932682e`) declares
  `runs.using: "node24"`. Add `"actions/create-github-app-token": 3` to
  `NODE24_ACTIONS`, and nothing else. Red run first: the test fails on
  `traffic.yml` before the entry and passes after it.

  ```yaml task-meta
  id: T6
  depends_on: [T3]
  allowed_paths:
    - test/node-version.test.mjs
  verification:
    - node --test test/node-version.test.mjs
  ```

- [ ] **T5** Bump the version and mark the pull request ready (`lead`) → R3.1

  Set the patch version of T4's CHANGELOG section in
  `.claude-plugin/plugin.json` and `package.json`, then mark the pull
  request ready. Only the `version` value changes in either file; the
  pull request's CODEOWNERS review checks it (SEC-0023-P8, accepted by the
  owner on 2026-12-23 instead of a scripted check).

  Changed on 2026-12-23 after run 20261223T202147Z-38512c refused T5:
  `aria run accept` runs each check in a `git archive` snapshot that is
  not a git repository, so `check --base origin/main` (which reads the
  base with `git show`) cannot pass there. The verification is now
  `publish-info /dev/null`, which needs no git: both files hold the same
  version and CHANGELOG.md has its section. `check --base origin/main`
  stays a closing check in the real tree (aria-review) and in CI's
  `version` job (owner decision).

  ```yaml task-meta
  id: T5
  depends_on: [T4]
  allowed_paths:
    - .claude-plugin/plugin.json
    - package.json
  verification:
    - node .github/scripts/release-version.mjs publish-info /dev/null
  ```

## Known issues

Owner's decision of 2026-12-23: `run()` in `test/traffic.test.mjs` replaces
`process.stdout.write` while `main()` runs, so under `node --test` process
isolation the per-test reports are swallowed ("tests 1" instead of 17; a
failure still exits non-zero but names only the file). To be fixed by a
later spec that captures `console.*` only.

## Manual/external verification

- Before dispatch (SEC-0023-P3 and P9, decided 2026-12-23), the owner
  creates the GitHub Environment `traffic` with deployment branches
  limited to `main`, puts `TRAFFIC_APP_ID` and `TRAFFIC_APP_PRIVATE_KEY`
  there, and deletes the repository-level copies. Checked read-only:
  - `gh secret list` shows no `TRAFFIC_*` name;
  - `gh api repos/farofinolabs/aria-orchestrator/environments/traffic`
    shows `deployment_branch_policy.custom_branch_policies: true`;
  - `.../environments/traffic/deployment-branch-policies` lists only
    `main`;
  - `.../environments/traffic/secrets` lists both names.
  Before the move, the Actions history from 2026-12-16 showed only
  `ci.yml` runs off `main`, and no workflow change on any branch since
  2026-12-15 references `secrets.`, so the key was not rotated.
  Done by the owner and checked on 2026-12-23: no `TRAFFIC_*` repository
  secret; `traffic` has `custom_branch_policies: true`,
  `protected_branches: false`, one policy (`main`, branch); its secrets
  are `TRAFFIC_APP_ID` (18:13:38Z) and `TRAFFIC_APP_PRIVATE_KEY`
  (18:13:42Z).
- R1.1, R3.2, R3.4, R3.6: the owner runs the workflow once by
  `workflow_dispatch` after the secrets are set, and checks that the
  `traffic` branch holds only `traffic.json` with up to 14 days and one
  window. A second dispatch the same day makes no commit (R1.7).
- R3.3, R3.5: read from the workflow file in review.
- Token (open question 1): done by the owner on 2026-12-16 and checked
  with a minted token (200 on both endpoints).

## Done criteria

- [ ] Every R#.# verified, or listed as unverified with the reason.
- [ ] `Status:` updated in requirements.md, design.md and tasks.md to what
      the code actually does.
- [ ] The draft pull request marked ready for review.
