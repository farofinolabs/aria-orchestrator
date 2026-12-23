# Design: traffic history

**Spec ID:** 0023
**Status:** Implemented in 0.2.18; the first workflow run is for the owner to check

## 1. Overview

A scheduled workflow, `.github/workflows/traffic.yml`, mints an App token,
reads the two traffic endpoints, merges the result into `traffic.json` on
the orphan branch `traffic`, and pushes only when the file changed. The
merge logic lives in a pure module so that tests can prove R1 and R2
without the network.

```text
schedule / dispatch
  └─ traffic.yml (farofinolabs/aria-orchestrator, ref main, environment traffic)
       ├─ actions/create-github-app-token  → TRAFFIC_TOKEN (Administration: read)
       ├─ checkout main (scripts) + checkout traffic into ./traffic-data
       │    (or start an empty orphan branch there when it does not exist, R3.2)
       ├─ node .github/scripts/traffic.mjs --repo "$GITHUB_REPOSITORY"
       │        --file traffic-data/traffic.json
       └─ git add traffic.json && git diff --cached --quiet
            || commit + git push origin HEAD:refs/heads/traffic  (GITHUB_TOKEN, R1.7, R3.6)
```

Every `uses:` is pinned to a commit SHA with a version comment and every
checkout sets `persist-credentials: false`, as `release.yml` does.
`GITHUB_TOKEN` reaches only the push step, as `GH_TOKEN` read by
`gh auth setup-git` at push time, and `TRAFFIC_TOKEN` only
to the script step's `env:`. No `run:` interpolates `${{ }}`.
`test/traffic-workflow.test.mjs` checks this layout line by line, without
a YAML parser.

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `.github/scripts/traffic.mjs` | `lead` | Exports `fetchTraffic`, `mergeHistory`, `serializeHistory`; its CLI reads `TRAFFIC_TOKEN`, fetches, merges and writes. |
| `.github/workflows/traffic.yml` | `lead` | The schedule, the token and the push. |
| `test/traffic.test.mjs` | `test` | Proves R1 and R2 against the module, with a fake `fetch`. |

`.github/scripts/` already holds `release-version.mjs`, which is tested the
same way from `test/` (spec 0012).

## 3. Data

```json
{
  "version": 1,
  "repo": "farofinolabs/aria-orchestrator",
  "days": {
    "2026-12-14": { "clones": { "count": 70, "uniques": 21 }, "views": { "count": 15, "uniques": 4 } }
  },
  "windows": {
    "2026-12-15": { "clones": { "count": 986, "uniques": 277 }, "views": { "count": 203, "uniques": 28 } }
  }
}
```

- `days` (R1.2 to R1.4): keyed by the UTC date of the API's `timestamp`. A
  day that appears in only one endpoint gets `{ "count": 0, "uniques": 0 }`
  for the other, because the API omits days with no traffic.
- `windows` (R1.5): the 14-day totals, keyed by the run's UTC date; a
  second run on the same day replaces that day's window.
- Serialization (R1.6): keys of `days` and `windows` sorted, inner keys in
  the order shown, two-space indent, trailing newline.

## 4. Failure handling

- Every read checks the status first and the shape second (R2.1, R2.2); the
  file is read and validated before any request (R2.3, R2.4), so a broken
  history fails fast and nothing is written.
- The write goes to a temporary file in the same directory and is renamed,
  so an interrupted run never leaves a half-written file.
- Errors name the endpoint and the status, never request headers (R2.5).

## 5. Migrations and rollout

Not destructive: nothing on `main` holds data. Rollout: merge (release
0.2.x), set the secrets, run the workflow once by `workflow_dispatch`, and
check that the `traffic` branch holds a `traffic.json` with 14 days.
Rollback: disable the workflow; the branch stays as a record.

## 6. Risks and alternatives considered

- **Commit to `main`**: rejected. Every change on `main` must ship a release
  (spec 0012), and the site workflow does not need the data.
- **Actions artifacts or caches**: rejected. They expire (90 days at most)
  and are not readable without the API.
- **Cloudflare KV or D1, next to the site**: rejected for now. A second
  credential and a second place to look; a later spec that shows the
  history on the site can move it.
- **Third-party traffic collectors**: rejected. They need a token with the
  same permission held by someone else.
- **Telemetry from the plugin** (option 2 in the discussion of 2026-12-15):
  rejected. It collects data from users' machines and needs consent, a
  privacy notice and an endpoint, for a project with few users.
- **Risk:** the App holds Administration (read) on every repository it is
  installed on, and that token can also read repository settings. The
  workflow mints it with `actions/create-github-app-token` from the secrets
  `TRAFFIC_APP_ID` and `TRAFFIC_APP_PRIVATE_KEY`, narrowed to this
  repository (`repositories: aria-orchestrator`) and to
  `permission-administration: read` only, so the run's token holds no
  write permission. It expires in an hour and is passed only to the script
  as `TRAFFIC_TOKEN`; `security` reviews the workflow before dispatch.
- **Risk:** the private key is the shared farofino-bot key. It is kept in
  the Environment `traffic`, limited to `main`, so no branch or pull
  request workflow can read it. A dedicated App was considered and not
  chosen (requirements.md §5, SEC-0023-P3).
- **Risk, accepted 2026-12-23 (SEC-0023-P12):** one job holds both the
  `contents: write` `GITHUB_TOKEN` and the App token while it runs
  third-party actions. SHA pinning and step-scoped tokens (`GH_TOKEN` in
  the push step only, `TRAFFIC_TOKEN` in the script step only) limit it.
  Splitting into a read job and a push job was considered and not chosen.
