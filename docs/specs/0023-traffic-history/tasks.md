# Tasks: traffic history

**Spec ID:** 0023
**Status:** Draft

## Tasks

- [ ] **T1** Write the failing tests for the merge and the failures (`test`) → R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5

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
  Every file case uses a directory under `os.tmpdir()`. Record the red run
  in the handoff.

  ```yaml task-meta
  id: T1
  depends_on: []
  allowed_paths:
    - test/traffic.test.mjs
  verification:
    - node --check test/traffic.test.mjs
  ```

- [ ] **T2** Write the traffic script (`lead`) → R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2, R2.3, R2.4, R2.5

  `.github/scripts/traffic.mjs` as in design.md §2 to §4. The tests of T1
  pass.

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
  github.repository == 'farofinolabs/aria-orchestrator'`; concurrency
  group `traffic`, `cancel-in-progress: false`; `permissions: contents:
  write` and nothing else; the App token from
  `actions/create-github-app-token` (secrets `TRAFFIC_APP_ID` and
  `TRAFFIC_APP_PRIVATE_KEY`, `repositories: aria-orchestrator`,
  `permission-administration: read`, design.md §6) passed to the script
  as `TRAFFIC_TOKEN` only; the orphan branch created when missing; commit
  and push only when `git diff --quiet` fails. A governance path:
  `security` reviews the plan before dispatch.

  ```yaml task-meta
  id: T3
  depends_on: [T2]
  allowed_paths:
    - .github/workflows/traffic.yml
  verification:
    - node -e "const s=require('fs').readFileSync('.github/workflows/traffic.yml','utf8'); for (const k of ['schedule:','workflow_dispatch:','farofinolabs/aria-orchestrator','contents: write','cancel-in-progress: false','TRAFFIC_TOKEN','TRAFFIC_APP_PRIVATE_KEY','permission-administration: read']) if (!s.includes(k)) { console.error('missing '+k); process.exit(1) }"
  ```

- [ ] **T4** README, CHANGELOG and spec status (`content`) → R3.1

  A short "Traffic history" note in the README (what is kept, where, and
  that clones are not installs). Rerun `npm test` and record the result.
  Move the entry into a new `## <version> — <date>` CHANGELOG section with
  the next patch version (CLAUDE.md), and update `Status:` in the three
  spec files to what landed.

  ```yaml task-meta
  id: T4
  depends_on: [T3]
  allowed_paths:
    - README.md
    - CHANGELOG.md
    - docs/specs/0023-traffic-history/**
  verification:
    - npm test
    - node bin/aria.mjs validate contracts
  ```

- [ ] **T5** Bump the version and mark the pull request ready (`lead`) → R3.1

  Set the patch version of T4's CHANGELOG section in
  `.claude-plugin/plugin.json` and `package.json`, then mark the pull
  request ready.

  ```yaml task-meta
  id: T5
  depends_on: [T4]
  allowed_paths:
    - .claude-plugin/plugin.json
    - package.json
  verification:
    - node .github/scripts/release-version.mjs check --base origin/main
  ```

## Manual/external verification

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
