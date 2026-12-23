# Design: agentic verification

**Spec ID:** 0022
**Status:** Implemented (controller, skills, agent and template, run 20261223T123819Z-c14393); the owner's end-to-end checks of R1 and R2 under Manual/external verification are not done yet

## 1. Approach

As in spec 0020, each rule an agent follows is a section of a skill that a
test pins by heading and phrase. As in spec 0021, the controller enforces
only what it can observe: exit codes, outputs, durations and handoff
fields. Code changes extend what exists: the task-meta parser
(`lib/spec-parsing.mjs`), the plan node (`lib/run-state.mjs`),
`runVerification` (`lib/run-evidence.mjs`), `acceptCommand` and the carry
checks (`lib/run-controller.mjs`), the config loader (`lib/config.mjs`) and
`graphFindings` / the handoff findings (`lib/validate.mjs`). Nothing changes
in the hooks.

### Differential check (R1)

In `acceptCommand`, after the verification loop and the red checks of
spec 0021, and only when both passed:

```text
base  = state(baseline).end_tree        # baseline completed, valid tree id (R1.19)
cand  = verification.tree
if base == cand                                     → "differential did not run: baseline tree equals candidate"
script = the single operand of `node <file>` (R1.3; segments checked, SEC-0022-P22)
# git diff-tree runs with --literal-pathspecs and `--`; both trees match TREE_ID first
if commandChainDigest(base snapshot) != commandChainDigest(cand snapshot)
                                                    → "differential harness changed: command chain"
for path in diff-tree(base, cand) under dirname(script)
                                                    → "differential harness changed: <path>" (R1.17)
b = runVerification(root, { tree: base, command, keepStdout: true })
c = runVerification(root, { tree: cand, command, keepStdout: true })
if b or c did not pass, or parseCases fails        → "differential did not run: <reason>"
diff = cases whose result differs, or present in one side only
for case in diff not in approved                    → "differential: <case> differs from <baseline>"
for case in approved not in diff                    → "approved difference not observed: <case>"
write <task>-a<attempt>-diff-baseline.json and -diff-candidate.json
```

`runVerification` gains an option `keepStdout`. With it, the result also
holds `stdout_digest` (SHA-256 of the standard output) and returns the raw
`stdout` to the caller, which parses it and never writes it to disk. Without
the option the record is unchanged except for `duration_ms` (R3.1).

`parseCases(stdout)` splits on `\n`, drops empty lines, splits each at the
first tab, checks the case against `^[A-Za-z0-9._:/-]{1,200}$`, and fails
on a missing tab or a repeated case. The result is compared as text,
exactly.

The differing cases go into the candidate record as
`differences: [{ case, baseline, candidate }]`, at most 50, with
`differences_omitted: n`. Each result is cut to 200 characters for the
record, because a result is project output.

The ids go in a new task-state field `differential_evidence`, not in
`evidence`, for the same reason spec 0021 keeps `red_evidence` apart:
`completionIsValid` requires every item of `evidence` to pass on
`end_tree`. The baseline record ran on another tree. `completionIsValid`
additionally requires, for a node with `differential`, that the candidate
record ran on `end_tree` and has no unapproved difference.

`FINDING_CATEGORIES` gets `^differential:|^approved difference not observed`
→ `differential`, and `^differential did not run` → `verification_failed`.

**Carry (R1.13).** A task with `differential` is carried only if its source
state holds `differential_evidence` whose candidate record ran on the
source `end_tree` with no unapproved difference, as spec 0021 does for
`red_evidence`.

**Graph (R1.2–R1.4, R1.18).** `graphFindings` walks the dependencies of
the task for `baseline`, calls `parseVerificationCommand` on `command`,
checks the keys and cases, and reports a harness script covered by the
task's own `allowed_paths`. `check:<layer>` (spec 0021 R3.2) is not
accepted as a differential command, because a layer can hold several
commands. The same checks go into `graphProblems` (`lib/run-state.mjs`),
so `aria run create` refuses such a plan, as spec 0021 did for `repeat`
and check layers (SEC-0022-P5).

**Parser (R1.16).** `lib/spec-parsing.mjs` reads task-meta line by line
and today trims indentation. It gains one nested form, only for
`differential`: the block opens at `differential:` with nothing after
the colon. Its lines are indented deeper than `differential:`, and it
closes at the first line indented at or above that level. Inside it,
`command:` and `baseline:` are scalars, and `approved:` is a list of
`- case:` / `reason:` pairs. Any other indentation or key inside the
block is a parse problem that becomes a graph problem. The parser never
guesses. A task without `differential` parses through exactly the code
path it uses today.

**Evidence ids (R1.10, SEC-0022-P4).** `EVIDENCE_ID_FORMS` gains exactly
`^(?:T\d+|TN)-a\d+-diff-(?:baseline|candidate)$`, and nothing looser.

**Results out of the controller (R1.20, R1.21).** The controller escapes
each stored `differences` result with `lib/terminal-text.mjs` before it
writes or returns it, because the printers (`bin/aria.mjs`, the status
view) are outside this spec. The accept result never carries the
differential runs' `output_tail`. `runVerification` returns `stdout`
beside the record, not inside it, so the usual
`{ output_tail, ...persisted }` write cannot store it.

### Registry: feature map and driving the app (R2)

Text only, in `skills/journeys/SKILL.md`, with the registry format of its
§4 extended:

```markdown
## Feature map

| Feature | How a user reaches it | How a test finds it | Expected outcome | Gotchas | Journeys |
|---|---|---|---|---|---|
| Cart | Header, "Cart" link | link "Cart" | Lists items with totals | Empty cart shows a promo first | J1 |

## Driving the app

- Start: `npm run dev:seed`
- Open: http://localhost:5173
- Observe: `npx playwright test --trace on`, server log in `logs/dev.log`
- Stop: Ctrl-C in the start terminal
```

The refusal rules of spec 0020 R4.4 stay as they are, because the file is
the same.

### Duration and budget (R3)

`runVerification` sets `duration_ms` from a monotonic clock
(`performance.now()`) around `spawnSync`. A snapshot that cannot be made
records `duration_ms: 0`. After accept's verification loop,
`slow = verifications.filter(e => e.duration_ms > budget * 1000)`, stored
in the task state and returned. No finding is added (R3.4).

### Handoff fields (R4, R5)

`HANDOFF_FIELDS` stays as it is. Two optional fields are checked by
`handoffShapeFindings`: `understood` (an object of `R#.#` to non-empty
string) and `plausible_wrong` (a list of `{ requirement, implementation,
caught_by }`). `handoffOwnershipFindings`, which already has the task's
node, checks coverage against the node's `requirements`. It requires
`understood` for every write task and `plausible_wrong` for a task with
`expect_red`.

**Old runs (R5.3).** `planContract` adds `handoff_contract: 2` to the plan
contract that the plan digest covers, and `aria run create` copies it to
the run manifest for display. Accept requires the two fields only when
the approved plan says 2. A plan without the key keeps its digest and is
checked as before. Removing the key from a new plan changes the digest
and voids the approval (SEC-0022-P24). `aria validate handoff`
outside a run reports the coverage findings always, as information, so a
worker can check its own handoff.

The new category `handoff_incomplete` goes in `FINDING_CATEGORIES` and
`DEFECT_CATEGORIES`. The orchestrate skill routes it back to the same
worker, which only has to complete the handoff. It is not a code defect.

## 2. Interfaces and data

`task-meta`:

```yaml task-meta
id: T3
depends_on: [T2]
allowed_paths:
  - lib/pricing.mjs
verification:
  - node --test test/pricing.test.mjs
differential:
  command: node test/diff/pricing-cases.mjs
  baseline: T2
  approved:
    - case: "rounding/0.005"
      reason: "R2.3: half-up rounding replaces banker's rounding"
```

`aria.config.json`:

```json
"run": { "verificationBudgetSeconds": 60 }
```

Handoff (fields added to the existing shape):

```json
{
  "understood": {
    "R2.3": "A price ending in exactly half a cent rounds up, never to even."
  },
  "plausible_wrong": [
    {
      "requirement": "R2.3",
      "implementation": "Math.round on the float price, which rounds 1.005 down",
      "caught_by": "test/pricing.test.mjs: 'rounds half a cent up' expects 1.01"
    }
  ]
}
```

Accept result adds `slow: [{ "command": "npm test", "duration_ms": 94210 }]`
when the budget is set. Task state adds `differential_evidence` and
`slow`. The plan contract (and, for display, the run manifest) adds
`handoff_contract: 2`.

## 3. Migrations and rollout

No stored data is migrated. Every new key is optional, and R5.3 keeps runs
created before this version on the old handoff contract. Evidence records
gain `duration_ms`. Readers that do not know the key ignore it. The release
bumps the patch version (`CLAUDE.md`).

## 4. Risks and alternatives considered

- **Baseline = the run's base commit.** Rejected: the harness usually does
  not exist there, so every differential would fail R1.7. Naming a
  dependency task makes "harness first, then change" the plan's order.
- **The controller normalizing outputs.** Rejected (non-goal): it needs
  per-format rules. The project's command knows what is irrelevant.
- **Approved differences in a file the task writes.** Rejected: the worker
  could approve its own change. In `tasks.md` they are part of the plan
  digest (R1.11).
- **Refusing slow tasks.** Rejected: a slow but correct task is still
  correct. The article's harm is the agent's habits, which the Lead fixes
  by moving the suite to a close layer.
- **Requiring `understood` in a separate pre-edit handoff.** Rejected:
  that adds a dispatch round trip per task. The dispatch prompt asks for
  it first. The final handoff carries it, and the Lead reads it before
  accepting.
- **Accepted residual (SEC-0022-P17):** the code under test can detect
  the harness and fake the baseline's results. The differential catches
  mistakes, not a worker gaming it; `pr-review` is the control.
- **Risk:** differential output is project text that enters the evidence.
  Mitigated by the 50-case and 200-character caps. Stdout is never stored.
- **Risk:** `understood` becomes boilerplate. Mitigated by R5.5: the Lead
  compares it with the criterion, and a copy of the criterion's text says
  nothing about the worker's reading. The orchestrate skill says so.

## 5. Verification

| Requirement | Proof |
|---|---|
| R1.1–R1.4, R1.16, R1.18 | `test/spec-graph.test.mjs`: baseline not a dependency (also refused by `run create`), unparsable command, `check:` command, bad keys, empty reason, bad and duplicate cases, a harness inside the task's own paths; parser scoping: a top-level `allowed_paths`/`verification` after the block stays top-level, a key indented under `differential` never leaks out, the same task with and without `differential` has identical `allowed_paths`, `verification` and `depends_on`, the design's example parses exactly, unknown nested indentation is a problem |
| R1.5–R1.10 | `test/run-cli.test.mjs`: a git fixture whose harness prints cases from a file the implementation task changes; same results (accepted), one unapproved difference (refused `differential`), an approved difference that happens (accepted), one that does not (refused), a malformed line and a non-zero exit (refused, did not run); evidence holds digests, counts and capped differences, never stdout; the candidate edits the harness (refused, R1.17); a baseline equal to the candidate tree or not completed (refused, R1.19); a `differential_evidence` id outside the two forms is never read (R1.10); `npm run`, `npx`, `node --test <dir>` and `node --import` commands are refused (R1.3); a changed command chain is refused (R1.17); the diff records hold no `stdout`, no `output_tail` and no result equal on both sides (R1.21) |
| R1.11, R1.12 | `test/run-state.test.mjs` (digest with and without `differential`), `test/run-cli.test.mjs` (`plan --json` lists command, baseline and approved differences) |
| R1.20 | `test/run-cli.test.mjs`: results holding ESC, U+009B and U+202E come back escaped in both text and `--json` accept output, no finding contains a result, and the accept result has no differential `output_tail` |
| R1.13 | `test/run-cli.test.mjs`: carry with and without `differential_evidence` |
| R2.1–R2.6, R1.14, R1.15, R3.6, R3.7, R4.4, R4.5, R5.4–R5.7 | `test/journeys-skill.test.mjs`, `test/test-skill.test.mjs`, `test/spec-skill.test.mjs`, `test/orchestrate-skill.test.mjs`, plus a new `test/pr-review-skill.test.mjs` and `test/agents.test.mjs` pinning headings and phrases, and the whole `agents/test.md` frontmatter unchanged (R5.6) |
| R3.1 | `test/run-evidence.test.mjs` |
| R3.2 | `test/config.test.mjs`, `test/config-schema.test.mjs` |
| R3.3–R3.5 | `test/run-cli.test.mjs`: a budget of 1 s and a command that sleeps 1.5 s (listed, accepted), no budget (no field) |
| R4.1–R4.3, R5.1–R5.3 | `test/validate.test.mjs` (shape and coverage), `test/run-cli.test.mjs` (refusal under `handoff_contract: 2`, none without it) |
