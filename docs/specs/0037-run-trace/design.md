# Design: the trace of a run

**Spec ID:** 0037
**Status:** Draft

## 1. Approach

```text
session logs ──> lib/run-trace.mjs ──> .aria/runs/<id>/trace.json
events.jsonl ──>   (assign, count, signal)    │
approved plan ─>                              ├─> orchestrate close-out (R5.1)
                                              └─> retro (R5.3)
```

`aria usage` (spec 0013) already finds and reads these files safely. The trace
uses the same file list and the same rules, and reads other fields of the same
lines.

## 2. Interfaces and data

- **`lib/run-trace.mjs` (new):** `collectTrace(files, { branch, spec, attempts })`
  is pure over the file contents. `lib/token-usage.mjs` exports its safe line
  reader, today private, and both modules use it: one reader, one place where a
  symbolic link is refused (R3.4).
- **Attempts (R1.2, R1.3):** built from `events.jsonl` and the owners of
  `approved-plan.json`. An attempt is closed at the start and open at the end.
- **Same input (R2.1):** a SHA-256 of the input in canonical JSON, kept in
  memory and never written (R3.1).
- **Names the spec's directory (R2.3):** the input's strings contain
  `<specs.dir>/<spec>`. Other ways to have read the spec, such as a prompt that
  quotes it, are not seen, so this is a signal and never a refusal (R2.5).
- **`trace.json`:** `{ version: 1, run_id, branch, generated_at, sessions,
  attempts: [{ task, attempt, owner, started, ended, calls, failed, refused,
  unanswered }], callers: [...], signals: [...], skipped }`, where `calls` maps
  a tool to a number and `refused` a guard to a number.
- **Tool guard (R4.6):** `trace` joins the commands reserved to the main
  session, next to `usage`.

## 3. Migrations and rollout

No stored data changes. A run closed before this release can be traced while
its logs exist. `trace.json` is new and optional, so nothing refuses a run
without it.

## 4. Risks and alternatives considered

- **A `PostToolUse` hook that writes each call:** rejected. It would add a
  process to every tool call of every session, and a file that parallel agents
  write, to record what the logs already hold.
- **Keeping the text of a refusal:** rejected. The guard's message can quote a
  command or a path. The pointer to file and line gives the retro the same
  moment, on the machine that has the log.
- **Refusing a task that loops:** rejected. `run.stallMinutes`, the attempt
  limit and the token limits already stop a task, and a signal can be wrong.
- **Known limit:** when Claude Code changes the log format, the command stops
  (R3.3) or, if a refusal's text changes, counts it as failed.

## 5. Verification

Every criterion is tested on session logs, run records and plans built under
`os.tmpdir()`. The leak test (R3.1) puts a unique marker in every text field of
the fixture logs and asserts that stdout, stderr and `trace.json` hold none.
After the release, one real run is traced by hand and three refusals are
compared with the log.
