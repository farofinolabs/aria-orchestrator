# Design: case-fold follow-ups and the recorded lead pre-review

**Spec ID:** 0026
**Status:** Implemented (run 20261224T170420Z-e0b6b7, commits 45ff5f6, 20de076, 89d15a0, d90be19; release 0.2.20); every R#.# verified by npm test (1462/1462). Known issues (final security review, Low): S0026-F1, a non-controller subagent can still run `record-review` through `eval`, `$(command -v aria)` or a variable (the same residual as `run create`/`plan`, design 0014 §4); S0026-F2, the review file carries no digest of the plan actually reviewed, so a pre-review recorded after tasks.md changed is bound to the new plan; S0026-F3, the plan workflow does not compare the stored record with the security result it relayed. The owner's approval click still gates each. Known risk S0026-C1 (site tokens unescaped) stays open.

## 1. Overview

```text
foldCase(text)            upper → lower → "ς" → "σ"                    R1
aria.config.json          site-build += ".nvmrc"; site += "assets/brand/**"   R2 (Lead, before plan)
tool guard                isRunState(path): folded ".aria/" and not exactly ".aria/handoffs/"   R3
approvalStatus            plannedControlEdits compared folded              R4.1, R4.2
validate config / graph   a case variant of a control file is reported     R4.3, R4.4
aria run plan             security_pre_review_required                     R5.1
aria run record-review    writes runs/<id>/pre-review.json                 R5.2–R5.4
aria run record-approval  lead plan → pre-review of this digest, not blocking   R5.5–R5.9
aria-plan workflow        controller records the security result           R5.11
```

Precedent: spec 0017 decided the fold (`toUpperCase().toLowerCase()`,
`design.md` §2), that exclusions stay case-sensitive, and that
`aria.config.json` rules are a Lead edit outside the run. Spec 0016 made
`lead` an owner and gave lead plans the pre-review; spec 0018 made the
approved plan the source of a running task's territory. This spec keeps
all of them.

## 2. Files

| Path | Owner | Role |
|---|---|---|
| `test/case-fold-followups.test.mjs` | `test` | R1 to R4 |
| `test/pre-review.test.mjs` | `test` | R5.1 to R5.11, R5.13 |
| `test/pre-review-skill.test.mjs` | `test` | R5.12, README and CHANGELOG text |
| `test/helpers/run-cli.mjs` (and direct lead-plan approvals in `test/run-cli.test.mjs`, `test/tool-guard.test.mjs`) | `test` | `recordPreReviewIfRequired`, so existing lead-plan tests record a pre-review once R5.5 lands |
| `lib/execution-graph.mjs` | `engine` | `foldCase` (R1); the R4.4 report in graph validation |
| `lib/config.mjs` | `engine` | R4.3 |
| `lib/run-state.mjs` | `engine` | `approvalStatus` folded (R4.1); a `CONTROL_FILES` fold helper |
| `lib/run-controller.mjs` | `engine` | `requireValidApproval` (R4.2); `planCommand` (R5.1); `recordReviewCommand` and the check in `recordApprovalCommand` (R5.2–R5.9) |
| `hooks/tool-guard.mjs` | `engine` | `isRunState` (R3); `record-review` beside `create` and `plan` (R5.10) |
| `bin/aria.mjs` | `engine` | `run record-review` in the command table and help |
| `workflows/aria-plan.js` | `engine` | R5.11 |
| `skills/orchestrate/SKILL.md`, `README.md`, `CHANGELOG.md` | `content` | R5.12, the command table, the entry |
| `aria.config.json` | Lead, outside the run | R2 |

## 3. The fold (R1)

```js
export function foldCase(text) {
	return String(text).toUpperCase().toLowerCase().replaceAll("ς", "σ");
}
```

Every caller already folds both sides with this one function, so the
change is consistent everywhere. Lower-casing after upper-casing is what
produces `ς` at the end of a word; mapping it back after the fold makes
the result independent of the next character. No ASCII string contains
`ς`, so R1.3 holds.

## 4. Run state (R3)

`RUN_STATE` is a regular expression tested on the folded path, with a
`(?!handoffs(/|$))` look-ahead that is folded too. It is a member of
`SENSITIVE_WRITE`, read at three sites (`writeVerdict`, the NotebookEdit
check and the directory-write check), and is also tested alone by the
subagent Write check and the subagent Bash write targets. It becomes a
function, and every one of those five sites goes through it: the three
`SENSITIVE_WRITE` sites through one `isSensitiveWrite(path)` helper
(`isRunState(path) || SENSITIVE_WRITE.some(...)`), so none of them stops
treating run state as sensitive:

```js
function isRunState(path) {
	const folded = foldCase(path);
	if (!folded.startsWith(`${STATE_DIR}/`) && folded !== STATE_DIR) return false;
	return !(path === `${STATE_DIR}/handoffs` || path.startsWith(`${STATE_DIR}/handoffs/`));
}
```

`SENSITIVE_WRITE` keeps its other patterns. Exact `.aria/handoffs/`
paths decide as before (R3.4). The whole `.aria/handoffs` prefix must be
exact, so `.ARIA/handoffs/x` is run state too: on a case-insensitive disk
it is the real directory, but nothing legitimate spells it that way.

## 5. Control files (R4)

`lib/run-state.mjs` exports a helper:

```js
export function controlFileFor(path) // the CONTROL_FILES path whose fold equals foldCase(path), or null
```

- `approvalStatus` skips a control file when
  `plannedControlEdits.some((entry) => controlFileFor(entry) === path)`.
- `requireValidApproval` passes the task's `allowed_paths` entries that
  have a `controlFileFor`.
- `lib/config.mjs` reports an `allowedPaths` entry `e` with
  `controlFileFor(e) !== null && controlFileFor(e) !== e`:
  `agents.<name>.allowedPaths: "<e>" is a case variant of the control file
  ".claude/settings.json"; spell it exactly`.
- Graph validation reports the same for a task's `allowed_paths`.

If importing `lib/run-state.mjs` from `lib/config.mjs` creates a cycle,
`CONTROL_FILES` and the helper move to a module both import; the export
from `lib/run-state.mjs` stays.

## 6. The recorded pre-review (R5)

```text
.aria/runs/<run-id>/pre-review.json
{ "agent": "security", "blocks_dispatch": false, "findings": [...],
  "plan_digest": "<sha256 of the contract when recorded>",
  "recorded_at": "<ISO instant>" }
```

- `aria run record-review <run-id> --file <path>` reads `<path>`,
  validates the three fields, refuses unless the run is
  `awaiting_approval`, and writes the file atomically with
  `writeJsonAtomic`. A second call replaces the record (a re-review of a
  changed plan), except that a non-blocking record never replaces a
  blocking one of the same digest (R5.16). A non-blocking record with a
  `Critical` or `High` finding is refused (R5.15). Each write appends a
  `pre_review_recorded` event (R5.14). Refusals name the field, not the
  content (R5.17). `--file` is added to the guard's
  `ARIA_VALUE_OPTIONS` (parity with the CLI's options, spec 0014).
- `recordApprovalCommand` checks, before it looks for the approval event:
  if any node of `runContract(root, manifest)` has owner `lead`, read
  `pre-review.json`; missing or unreadable → R5.5; digest other than
  `planDigest(contract)` → R5.6; `blocks_dispatch` → R5.7. A plan with no
  `lead` node never reads the file (R5.8).
- `planCommand` adds `security_pre_review_required` from the same node
  test (R5.1). The digest is computed from the contract only, so R5.13
  holds.
- The guard refuses `run record-review` to every subagent but the
  controller agent, in the same branch that refuses `create` and `plan`
  (R5.10).
- `workflows/aria-plan.js`: when `security` returned a result, one more
  controller step: write `{ agent: "security", blocks_dispatch, findings }`
  to `.aria/handoffs/<run-id>-pre-review.json` and run
  `aria run record-review <run-id> --file <that path> --json` (R5.11). Its
  failure goes into the result's `next`, so the Lead sees it; the
  approval still cannot be recorded without it.

The record is as trustworthy as whoever wrote it: the main session or the
controller agent. What it removes is the silent case, where a relay that
dropped the `lead` task skipped the review and nothing in code noticed.

## 7. Migrations and rollout

No stored data changes shape. `pre-review.json` is a new file in a run's
directory. A lead plan awaiting approval when the new plugin is installed
needs a `record-review` (see requirements §5). Rollback: the old
controller ignores the file.

## 8. Risks and alternatives considered

- **Derive the `lead` term in the workflow from the raw plan output**
  (#111's first option). Rejected: a workflow only sees what an agent
  returns, so any "raw" output still passes through a relay. The
  controller is the only place that reads the contract itself.
- **Have `record-approval` run the review.** Rejected: the controller
  never dispatches agents.
- **Fold only the `handoffs` component** (`.ARIA/handoffs/` allowed).
  Rejected: a stricter exact prefix costs nothing, since nothing writes
  that spelling.
- **Unicode full case folding** (`String.prototype.normalize` does not do
  it; a table would). Rejected for now: the sigma is the only
  position-dependent mapping in `toLowerCase`, and a table is a new
  dependency to maintain.
- **Accepted risk (S0026-P3, reduced):** a Lead or controller can record
  a review that did not happen, or misreport a non-blocking one. R5.14
  leaves a trace of every record, R5.15 refuses a non-blocking record
  with a Critical or High finding, and R5.16 stops a blocking record
  from being overwritten for the same plan. The approval click remains
  the owner's.

## 9. Verification map

| R#.# | Proved by |
|---|---|
| R1.1 to R1.4 | `test/case-fold-followups.test.mjs`, on `foldCase` and `fileMatchesRule` |
| R2.1 to R2.3 | `test/case-fold-followups.test.mjs`, `aria classify` with the repository's `aria.config.json` |
| R3.1 to R3.5 | `test/case-fold-followups.test.mjs`, through the guard as `test/tool-guard.test.mjs` does |
| R4.1, R4.2 | `test/case-fold-followups.test.mjs`, `approvalStatus` and a run whose task lists `.claude/settings.json` |
| R4.3, R4.4 | `test/case-fold-followups.test.mjs`, `aria validate config` and `aria validate graph` |
| R5.1 to R5.9, R5.13 to R5.17 | `test/pre-review.test.mjs`, through the CLI |
| R5.10 | `test/pre-review.test.mjs`, through the guard |
| R5.11 | `test/pre-review.test.mjs`, on the workflow source |
| R5.12 | `test/pre-review-skill.test.mjs` |
