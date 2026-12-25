# Requirements: traffic history

**Spec ID:** 0023
**Status:** Implemented in 0.2.18; the first workflow run is for the owner to check

## 1. Summary

The owner wants to know how many people use the plugin. Claude Code records
no installs for a marketplace hosted on GitHub, and GitHub's traffic API
(clones and views) keeps only the last 14 days. On 2026-12-15 it reported
986 clones from 277 unique cloners and 203 views from 28 unique visitors,
and none of that is kept. This spec adds a daily scheduled workflow that
reads the traffic API and appends what it returns to a history file. The
history then shows a trend that outlives the 14-day window. Nothing is
collected from the people who use the plugin.

## 2. Goals

- One run a day appends that day's clone and view figures to a history kept
  in the repository, without losing a day while the workflow runs at least
  once every 14 days.
- Rerunning a run, or running twice on the same day, leaves the history
  exactly as one run would.
- The history never changes `main`, so it never triggers a release
  (spec 0012) or a deploy of the site.

## 3. Non-goals

- Counting installs. The history measures clones and views, which include
  CI checkouts, plugin auto-updates and the owner's own machines; telling
  those apart is not possible from the traffic API.
- Any telemetry from the plugin, the `aria` CLI or the hooks. No code that
  runs on a user's machine changes.
- Showing the history on the site or in a chart. A later spec may read the
  file.
- Referrers and popular paths (`traffic/popular/*`).
- Backfilling days older than the 14 days the API returns on the first run.

## 4. User stories and acceptance criteria

### R1. As the owner, I want the daily traffic figures kept past 14 days, so that I can see a trend

- **R1.1** WHEN the scheduled workflow runs, the system SHALL read
  `GET /repos/{repo}/traffic/clones?per=day` and
  `GET /repos/{repo}/traffic/views?per=day` for the repository the workflow
  runs in.
- **R1.2** WHEN both reads succeed, the system SHALL store, for every day
  the API returns, a record keyed by its UTC date (`YYYY-MM-DD`) holding
  `clones.count`, `clones.uniques`, `views.count` and `views.uniques`.
- **R1.3** WHEN a day the API returns is already in the history, the system
  SHALL replace its record with the API's values, because a day still in
  progress is reported again, complete, by a later run.
- **R1.4** WHEN a day is in the history and not in the API response, the
  system SHALL keep its record unchanged.
- **R1.5** WHEN both reads succeed, the system SHALL store, under the run's
  UTC date, the 14-day totals the API returns (`count` and `uniques` for
  clones and for views), because unique visitors across 14 days cannot be
  rebuilt from the daily records.
- **R1.6** The system SHALL write the history with its days and its 14-day
  snapshots sorted by date and a fixed key order, so that two runs with the
  same input write byte-identical files.
- **R1.7** WHEN the merged history is byte-identical to the stored one, the
  system SHALL NOT commit.

### R2. As the owner, I want a failed read never to damage the history

- **R2.1** IF a traffic read answers with a status other than 200, THEN the
  system SHALL exit non-zero, name the endpoint and the status, and leave
  the history unchanged.
- **R2.2** IF a traffic response does not have the expected shape (`count`,
  `uniques` and a list of entries with `timestamp`, `count` and `uniques`),
  THEN the system SHALL exit non-zero and leave the history unchanged.
- **R2.3** IF the stored history does not parse or does not have the
  expected shape, THEN the system SHALL exit non-zero and SHALL NOT
  overwrite it.
- **R2.4** IF no token is available to the script, THEN the system SHALL
  exit non-zero before calling the API.
- **R2.5** The system SHALL NOT print the token in its output or its error
  messages.

### R3. As the owner, I want the history kept away from main

- **R3.1** The system SHALL keep the history in `traffic.json` on a branch
  named `traffic` that holds no other file and shares no history with
  `main`.
- **R3.2** WHEN the `traffic` branch does not exist, the system SHALL create
  it holding only `traffic.json`.
- **R3.3** The workflow SHALL run on a daily schedule and on
  `workflow_dispatch`, and on no other event.
- **R3.4** The workflow SHALL run only in `farofinolabs/aria-orchestrator`,
  never in a fork.
- **R3.5** The workflow SHALL run one at a time (a concurrency group that
  never cancels a run in progress).
- **R3.6** The workflow SHALL grant `GITHUB_TOKEN` only `contents: write`,
  and use it only to push the `traffic` branch.

## 5. Constraints and assumptions

- The traffic endpoints need a token with push access or, for a GitHub App,
  the "Administration" repository permission (read); `GITHUB_TOKEN` cannot
  be given it. The farofino-bot App (owned by farofinolabs) was granted
  Administration (read) on 2026-12-16, its installation accepted it, and a
  token it minted read `traffic/clones` and `traffic/views` with 200. Its
  id and private key are the Actions secrets `TRAFFIC_APP_ID` and
  `TRAFFIC_APP_PRIVATE_KEY`. The key is the same one bernardo-pet uses to
  open pull requests: revoking it stops this workflow too.
- Decided 2026-12-23 (SEC-0023-P3): the secrets live in the GitHub
  Environment `traffic`, whose deployment branches are limited to `main`,
  not in the repository's secrets, so a workflow on another branch or a
  pull request cannot read them. Accepted residual risk: the key still
  reaches bernardo-pet, so whoever can merge a workflow change to `main`
  here can read a key that writes there. A dedicated App with only
  Administration (read) was the alternative and was not chosen.
- Accepted 2026-12-23 (SEC-0023-P11): the repository is public, so the
  `traffic` branch publishes the daily clone and view counts and their
  uniques, kept permanently. They are aggregates with no personal data.
- Branch protection or rulesets do not block `GITHUB_TOKEN` from pushing a
  branch named `traffic`. If they do, the ruleset gets an exception for that
  branch.
- A scheduled workflow in a repository with no activity for 60 days is
  disabled by GitHub. The repository merges a release on most days, so this
  is accepted; the history notes the gap if it happens.
- `actions/checkout` in CI counts as a clone. Clone figures are therefore an
  upper bound, never an install count (non-goal 1).

## 6. Open questions

1. Resolved 2026-12-16: the farofino-bot App token (see Constraints).
2. Time of day for the schedule. The design uses 06:17 UTC (off the hour, to
   avoid GitHub's scheduling peaks).
