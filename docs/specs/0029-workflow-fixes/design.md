# Design: workflow fixes

**Spec ID:** 0029
**Status:** Implemented (run 20261228T031415Z-ece29d, commits cc5abd3, 6c32bf4, 47fa215, 8c97271; release 0.2.25); every R#.# verified by npm test (1846/1846) on a simulated runtime. Not verified yet: the behaviour of the real model in a workflow, which needs a run on the installed release. Known issues (final security review, nothing Critical or High), all taken to spec 0030: SEC-0029-F5, `accept` does not check the task's state again before it writes; F7, the stop after a lost `start` does not say how to free the task; F8, the `orchestrate` skill sends every `diagnosis` to the manual protocol; F9, `aria-plan` returns `ok: true` when the recorded review blocks and the new one does not.

## 1. Files

| Path | Owner | Role |
|---|---|---|
| `test/workflow-fixes.test.mjs` (new) | `test` | R1, R2, R3 and R4, except R1.7 and R3.8 |
| `test/workflow-throws.test.mjs` (new) | `test` | R3.15 to R3.17, R4.7 and R4.8 |
| `test/workflow-fixes-docs.test.mjs` (new) | `test` | R1.7, R3.8 and the skill text |
| `test/helpers/simulated-team.mjs` and the four test files that stub a control step | `test` | Stubs return `stdout`; a worker's handoff keeps only the schema's fields |
| `workflows/aria-execute.js`, `workflows/aria-plan.js`, `workflows/aria-review.js` | `engine` | R1, R3, R4 |
| `lib/run-state.mjs` | `engine` | R2 |
| `agents/controller.md`, `skills/orchestrate/SKILL.md`, `CHANGELOG.md` | `content` | R3.8, R1.7, the retry rule, the release note |

## 2. The worker's handoff (R1)

`HANDOFF_SCHEMA` gains both fields, and both are required. `required` is
what makes the model return them: in the run of issue #131 the worker said
it had added the field and it still did not arrive. A task without
`expect_red` returns `plausible_wrong: []`, and a read-only task may return
`understood: {}`. `handoffShapeFindings` and `handoffCoverageProblems`
already accept both, and an older plan ignores them.

`accept` does not read the handoff's `status`: it judges every handoff as a
completed one. Until now a blocked worker of a write task was refused for
its missing `understood`; a blocked read-only task was accepted. Once the prompt asks for that field, a worker that stopped
without editing could be accepted when the task's checks already pass. So
the script decides on `status` before the accept step (R1.6). A second
identical stop has an unchanged tree and category `other`, so it blocks the
run and reaches the owner, with the worker's `blocked_by` in the outcome.

## 3. No progress (R2)

`noProgress` takes the defect entry instead of its attempts and returns
false for `handoff_incomplete`. `recordDefect` and `taskIsBlockedByDefects`
both use it, so the block and the later refusal of `run start` agree. A
refusal that mixes `handoff_incomplete` with another category is `other`,
and the old rule applies.

## 4. Raw steps (R3)

```js
const STDOUT_SCHEMA = { type: "object", properties: { stdout: { type: "string" } }, required: ["stdout"] };
// → { ok: true, value } or { ok: false, problem }
function parseStdout(result, step) { … }
```

Workflows cannot import, so the function is repeated in the three files, as
`tokenReport` is today. A test compares the three copies.

The prompt of a raw step gives one command and asks for everything it
printed on stdout, unchanged. A refusal of `aria … --json` prints
`{"ok":false,"error":…}` on stdout and parses. A usage error prints to
stderr, so stdout is empty and R3.4 applies.

`aria-plan` labels its steps `graph:`, `create:` and `plan:`. The result's
`plan` object is built from the parsed outputs with today's names:
`graph_ok`, `graph_output`, `run_id`, `state`, `plan_digest`,
`approval_prefix`, `approval_question`, `tasks`, `error`. Two more small
agent calls per plan is the cost.

**Why not `start` and `accept` (R3.6).** `accept` prints up to 15 lines of
output for each check, and `start` prints the earlier findings, which issue
#47 stopped passing through a model. Copying either whole is slower and
easier to garble than their few typed fields. R4 covers what remains.

## 5. Reading the state back (R4)

```text
accept step ─► decision (ok, or findings) ─► outcome
          └─► no decision ─► aria status
                 completed ─► accepted
                 running   ─► aria run fail … accept-command-error
                 other     ─► refused; this step records nothing
                 unreadable, or accept timed out ► stop with a diagnosis, record nothing
```

The run's files decide, not the model's answer. Today the third line runs
in every case, and `aria run fail` marks an accepted task as failed.

`accept` can take longer than the Bash tool's limit. A `running` state may
then mean that `accept` is still working, and a failure recorded at that
moment makes it refuse a good change. So the controller reports a timeout
through a new optional boolean of the accept schema, `timed_out`, and the
script stops instead of recording (R4.6). The stop is a flag read after the
round, not a throw, which `pipeline()` would turn into a null slot.

## 6. After the final review of run 20261228T022320Z-91a35c

That review (nothing Critical or High) found that a step whose agent throws
skipped R3.4 and R4, because only returned answers were handled. The run was
cancelled and the plan changed:

- Every control step turns a throw into `null` at the call, so one path
  handles both (R4.7). A `gate:` or `scope:` step that throws counts as a
  gate that did not pass or a scope that is missing, as `null` does today.
- One helper quotes every outside string (R3.15). `parseStdout` uses it, so
  the escapes live in one place per file. The three copies stay identical.
- The new tests are in a file of their own: a task that edits a file of an
  accepted task voids its acceptance (SEC-0022-P28).
- SEC-0029-F5 stays open: `accept` does not check the task's state and
  attempt again before it writes. It is older than this spec and goes to
  spec 0030. Until then, a thrown `accept` that had moved to the background
  can be recorded as failed while it still runs (R4.7 with R4.3);
  `run close` still checks the delta again (SEC-0029-P13).

## 7. Risks and alternatives considered

- **Fall back to `JSON.parse(field).spec` only** (the issue's minimum):
  fixes one symptom in one step. Rejected.
- **A `--field` option in the CLI**: smaller outputs, but a new public
  option, and a model still copies the value. Rejected for now.
- **`understood` optional in the schema**: leaves the model free to omit
  it, which is the defect. Rejected.
- **Counting `handoff_incomplete` as no progress**: completing a handoff
  never changes the tree, so the rule always fired on the second attempt.
- **Rollout:** no stored data changes. The fix reaches a run only when the
  installed plugin is updated.
