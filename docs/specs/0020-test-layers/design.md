# Design: test layers for coding agents

**Spec ID:** 0020
**Status:** Implemented (R1.1 to R7.3, v0.2.15; run 20261222T115212Z-9c4d95, 990/990 tests). Manual end-to-end check of R4.2 to R4.7 not run; R6.20 for a task removed from an amended plan not tested on its own (same check as the create --carry case); known issues SEC-0020-FR1 (Medium) to FR5 open and accepted risk PD9 (tasks.md)

## 1. Approach

Most of this spec is method, so most of it is text: the `test` skill, the
`test` agent, the `spec` skill, the requirements template, a new
`journeys` skill and the `orchestrate` skill. One part is engine: the
`tests` config key, the `modifies_protected` task field and one more check
in `aria run accept`.

### `test` skill (R1, R2.3, R3, R5, R7)

New sections, in this order, after "Derive from the spec, not from the
code":

1. `## A check an agent can use`: the article's contract, written as
   rules: one command (R1.1), a failure that says expected and observed
   (R1.2, with "expected total 40.00, got 45.00" against "assertion
   failed"), deterministic (R1.3), and flakes reported, never re-run to
   green (R1.4).
2. A paragraph in "Derive from the spec": assert every boundary example
   the criterion gives (R2.3).
3. `## Integration: real dependencies` (R3).
4. `## End-to-end journeys` (R5): cite `J#`, own data per test, locate
   elements by role or label, wait for a condition, assert every
   observation point, and decide "test or app?" before changing either.
5. The existing "Properties for pure logic" gains the four patterns, the
   two-property rule and the constant-satisfies-it example (R7.1, R7.2).

The skill keeps its rule against adding a runner or library. Each new
section names the existing project convention as the first source.

### `spec` skill and template (R2, R7.3)

- In "`requirements.md`": a paragraph on thresholds with an example table:

  | Order total | Charged |
  |---|---|
  | 100.00 | 100.00 |
  | 100.01 | 90.01 |
  | 101.00 | 90.90 |

- A sentence that a property is an `R#.#` invariant the owner approves.
- A new row in "Common mistakes".
- `templates/spec/requirements.md` gets one example criterion with its
  boundary table, inside the existing comment so it is not parsed as a
  requirement.

### `journeys` skill (R4)

The skill does what the article's seven-step workflow does, but through
ARIA's own gates: the owner's selection is a click, and the suite is built
by a spec and a run, never by the skill.

1. Read `aria.config.json` for `tests.journeys` (default
   `e2e/JOURNEYS.md`) and read the registry if it exists.
2. Read the codebase for entry points: routes and pages, CLI commands,
   public API handlers. Propose journeys in the order "what would you want
   to be woken up for": signup, sign-in, the main paid action, then the
   rest. Each one has steps, two or more observation points and failure
   paths.
3. Ask with `AskUserQuestion`, `multiSelect: true`, one option per
   journey (at most four per question, more questions if needed). The
   label is the journey's name and the description its observation points.
4. Write the selected journeys (format below). Existing `J#` keep their
   numbers; new ones continue the sequence; a removed journey is marked
   `Retired`, never renumbered.
5. Detect an end-to-end framework from the project's dependencies. With
   none, say that choosing one is a spec decision (R4.5).
6. Offer to draft the suite's spec (R4.6) and suggest `tests.protected`
   and `CODEOWNERS` (R4.7).

The skill has `disable-model-invocation: true`: the registry is the
owner's list, so only the owner starts it.

### Protected tests (R6)

`acceptCommand` already has the task's delta entries
(`{ status, path, from? }`) before it runs the verification. A new
function `protectedChanges(entries, config.tests?.protected, task.modifies_protected)`
in `lib/run-controller.mjs` returns the paths where:

- `status` is `M` (content or mode), `D` or `T` (type change, such as a file replaced by a link), and `path` matches a protected glob; or
- `status` is `R`, and `from` matches a protected glob (the old file is
  gone even if the new path is also protected).

`A` and `C` are never refused (R6.5). They are returned apart, as
`protected_added` in the accept result (R6.11), together with every `R`
whose `from` is not protected and whose new `path` is (a file moved into
a protected path, such as a helper renamed to `e2e/global-setup.ts`: SEC-0020-PD1), and the Lead names them in
the pull request. Matching uses `pathFitsTerritory`
(`lib/execution-graph.mjs`), the same matcher as `allowed_paths`, which
compares case-sensitively; `protectedChanges` therefore folds both the
path and each `tests.protected` entry (`foldCase`, spec 0017) before
matching, and compares `modifies_protected` exactly, so a case mismatch
refuses (R6.15, SEC-0020-PD16). `protected_added` is also written to the
task's state, next to its evidence (R6.14, SEC-0020-PD19). Each returned path adds the
finding `protected test changed: <path>`, which runs before the
verification, as the territory findings do. `FINDING_CATEGORIES` gets
`[/^protected test changed/, "protected_test"]`.

The delta is the one after `withoutConcurrentWork`, which credits a path
outside a task's territory to a concurrent running task that owns it. A
change that one task makes to a protected file inside another running
task's territory would therefore be judged at the other task's accept, and
pass under that task's exemption (SEC-0020-PD15). So a task whose node
declares `modifies_protected` runs alone: `concurrencyConflicts`
(`lib/run-controller.mjs`) treats it as conflicting with every other write
task (R6.12).

**Final security review (SEC-0020-F1, F2, F3; 2026-12-21).** The rules
above still let a change be laundered: a task without an exemption edits a
protected file outside its territory and is refused, but the edit stays in
the tree; the exempted task starts from that tree (R6.12 looked only at
`running` tasks), makes its approved edit and is accepted; the refused task
is retried, and `withoutConcurrentWork` credits the protected path to the
exempted task. So: R6.16 extends the start rule to any write task holding
an unaccepted change (`failed`, `unknown`, `running`), the same holding
states `concurrencyConflicts` already uses for shared territory; R6.17
runs `protectedChanges` on the delta before `withoutConcurrentWork`, for
paths outside the task's `allowed_paths` as well; R6.18 hashes and parses
the same buffer of `aria.config.json`; and R6.19 blocks the run at the
first `protected_test` refusal, so the escalation of R6.6 is enforced by
the controller and not only by the skill text.

**Pre-dispatch review of T7 and T8 (SEC-0020-PD-F1 to PD-F8; 2026-12-21).**
Those rules judge a protected change only inside one task's delta, so a
change already in a task's start tree is never judged. Two paths stayed
open, and R6.19 makes both the usual exit from a blocked run: cancelling
and recreating with `--carry` (the new run starts with every task pending),
and removing or renaming the refused task in an amended plan
(`allTaskStates` reads only the plan's nodes). R6.20 closes both: `create`,
and a task's first `start`, compare the protected paths of the run's base
commit with the current tree and refuse any difference not credited to an
accepted exempted task of this run. R6.16 now counts every state file in
the run's directory, as `cancelCommand` does, and covers read-only tasks
(PD-F2): the exempted task runs alone. It also goes by state (PD-F3): a
`failed` task holds until it is accepted, even after a revert. R6.19 is
recorded in `recordDefect`, decision `blocked` for `protected_test` from
`accept` or `fail`, on the run only (PD-F5). `startCommand` checks the
approval before the run's state, so a run that is both blocked and
unapproved reports the approval (PD-F4; both refuse). R6.18 reads the file
once without an encoding, hashes the Buffer and parses it with
`normalizeConfig` (PD-F6).

`protectedChanges` reads `tests.protected` only when the digest of
`aria.config.json` equals the one in the approved plan's `governance`;
otherwise accept refuses the task (R6.13, SEC-0020-PD18), so emptying the
list through the shell mid-task does not switch the check off.

`modifies_protected` is parsed by the existing task-meta parser (lists are
generic). `accept` reads the task from the stored plan, not from the live
`tasks.md`, so the exemption must be part of what the owner clicked
(SEC-0020-PD6): `planContract` (`lib/run-state.mjs`) copies
`modifies_protected` into the task's node, and `nodeDigest` hashes it, both
only when the task declares it, so every existing plan digest stays the
same (R6.8). `protectedChanges` reads it from the plan node. An exemption
added to `tasks.md` later is not in the stored node, so `accept` refuses the
change with `protected test changed: <path>`; it also changes
`plan_digest_current`, so `aria run start` refuses the next task on the
digest mismatch (SEC-0020-PD17). A `!` entry, which `pathFitsTerritory`
reads as an exclusion, is reported in both `tests.protected` and
`modifies_protected` (R6.10, R6.3, SEC-0020-PD20). `graphFindings` (`lib/validate.mjs`) gets the checks of R6.3.

**Patterns that show what they match (R6.10, R6.3).** `pathFitsTerritory`
knows exact strings and the text before the first `**`; a single `*`, and
anything after `**`, are ignored. So `e2e/**/checkout.spec.ts` in
`modifies_protected` would exempt every file under `e2e/`, and
`e2e/*.spec.ts` in `tests.protected` would protect nothing. To keep each
entry meaning what the owner reads, a `tests.protected` entry is an exact
path or ends in one `/**` with no other `*`, and a `modifies_protected`
entry is an exact path. Both, and `tests.journeys`, must be normalised
repository-relative paths: `lib/execution-graph.mjs` exports its existing
`unnormalisedPath` for `lib/config.mjs` and `lib/validate.mjs` to reuse.

An exact `tests.protected` entry `X` is matched as `X` or as a prefix
`X/`, so a bare directory name protects the directory instead of nothing
(SEC-0020-PD2); `protectedChanges` adds that prefix match on top of
`pathFitsTerritory`, which stays unchanged for `allowed_paths`. A
`modifies_protected` entry stays an exact file.

`tests.journeys` must end in `.md` and must not be a control file (R6.10:
`.claude/`, `.git/`, `.aria/`, `.github/`, `node_modules/`, and
`aria.config.json`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `CODEOWNERS` at any depth),
compared with case folded, because the `journeys` skill overwrites that
file (SEC-0020-PD4). `lib/config.mjs` reports it, and the skill refuses
it again before writing (R4.4).

## 2. Interfaces and data

`aria.config.json`:

```json
"tests": {
  "journeys": "e2e/JOURNEYS.md",
  "protected": ["e2e/**", "test/contract/**"]
}
```

`task-meta`:

```yaml task-meta
id: T4
depends_on: [T2]
allowed_paths:
  - e2e/**
modifies_protected:
  - e2e/checkout.spec.ts
verification:
  - npx playwright test e2e/checkout.spec.ts
```

`aria run plan --json`: each task gains `modifies_protected` only when the
task declares it.

Journey registry (`e2e/JOURNEYS.md`):

```markdown
# Critical user journeys

Approved by the owner. Each end-to-end test cites the J# it proves.

## J1. Checkout

**Status:** Approved
**Steps:** find a product; add it to the cart; pay with the test card.
**Observation points:**
- the confirmation page shows the order number and the total;
- the order is listed in the user's order history with the same total.
**Failure paths:**
- J1.F1 payment declined: the cart is kept and an error is shown;
- J1.F2 product out of stock: checkout is blocked before payment.
```

## 3. Migrations and rollout

No stored data changes. `tests` is optional. Existing configs and plans
behave as before (R6.8). A project opts in by adding `tests.protected`.
The release bumps the patch version (`CLAUDE.md`).

## 4. Risks and alternatives considered

- **A PreToolUse hook that blocks edits to test files**, as the article
  suggests. Rejected as the only control: the article itself notes that it
  misses shell commands. ARIA's tool guard would have to parse every Bash
  command. Accept compares trees, so it sees every change whatever tool
  made it.
- **Protecting all tests, not only configured paths.** Rejected: unit tests
  change legitimately with refactors. The owner protects the suites that
  act as contracts (journeys, contract tests).
- **Owner approval per change at accept time**, rather than in the plan.
  Rejected: it adds a second approval channel. The plan already is the
  approval, and `modifies_protected` puts the change in front of the owner
  there.
- **Generating the journey list without the owner.** Rejected: the article
  calls the human review of the list the most important step.
- **Risk: an added file that disables protected tests without changing
  them**, such as a `conftest.py` that skips every test, or a change to the
  runner config or a shared helper outside the protected path. R6.4 cannot
  see it, because nothing protected changed. Mitigated, not closed:
  `protected_added` puts every added file under a protected path in the
  pull request (R6.11), and the `journeys` skill tells the owner to
  protect the runner config, auto-loaded setup files and imported helpers
  too (R4.7). Recorded on 2026-12-20 on the owner's decision about
  security pre-review finding SEC-0020-P3.
- **Plan pre-review amendments (2026-12-20, owner's decision):**
  SEC-0020-PD1 (renames into a protected path listed in
  `protected_added`), PD2 (an exact `protected` entry covers its
  directory), PD3 (T3's verification runs every test of the modules it
  may change) and PD4 (`tests.journeys` refuses control files and
  non-`.md` paths) are folded into R4.4, R6.10, R6.11 and `tasks.md`.
  PD5 (the final review diffs the orchestrate, test and journeys skills
  and `agents/test.md` in full) is in `tasks.md`'s manual checks.
- **Second plan pre-review (2026-12-20):** SEC-0020-PD6 (`modifies_protected`
  in the plan node and its digest; T3 may write `lib/run-state.mjs`), PD7
  (T3 also runs the push-gate, run-evidence, question-hook and
  hooks-wiring tests), PD8 (the final review checks that T1 only added to
  existing suites) and PD10 (`CLAUDE.local.md` is a control file) are
  folded in. **Accepted risk, PD9 (Low):** T3's and T4's `node bin/aria.mjs
  validate contracts` runs the worktree's `lib/validate.mjs` and
  `lib/model-policy.mjs`, which T3 may change. Mitigated by
  `test/contracts.test.mjs` (outside T3's territory) in T3's verification
  and by the run's controller being the installed plugin.
- **Third plan pre-review (2026-12-20):** SEC-0020-PD11 (T3 also runs the
  prompt-hook, approval-flow, status-cli, loop and workflows tests), PD12
  (the final review reads `lib/run-state.mjs`, `lib/model-policy.mjs` and
  the schema in full), PD13 (T2's edit to `test/help-skill.test.mjs` is
  checked as additive) and PD14 (the `journeys` skill resolves real paths
  and refuses a symbolic link, a control file reached through one, and an
  existing file that is not a journey registry: R4.4) are folded in.
- **Fourth plan pre-review (2026-12-21):** SEC-0020-PD15 (R6.12: an
  exempted task runs alone), PD16 (R6.15: case folded for `tests.protected`),
  PD17 (the design's refusal mechanism corrected), PD18 (R6.13: the config
  must match the approved governance digest), PD19 (R6.14: `protected_added`
  kept in task state) and PD20 (`!` entries reported) are folded in. The
  owner set a stopping rule: after this amendment, the plan goes to approval
  unless the next pre-review finds a High or Critical; lower findings go to
  the final security review or a follow-up spec.
- **Risk:** a `test` task that only adds new files can still add a weak
  test. Covered by `pr-review` ("would it fail without the code?") and, in
  spec 0021, by the controller proving the red run.

## 5. Verification

| Requirement | Proof |
|---|---|
| R1.1–R1.5 | `test/test-skill.test.mjs` (new): headings and required phrases in `skills/test/SKILL.md` and `agents/test.md` |
| R2.1, R2.4, R7.3 | `test/spec-skill.test.mjs` (new) |
| R2.2 | `test/templates.test.mjs` |
| R2.3, R3.1–R3.3, R5.1–R5.6, R7.1, R7.2 | `test/test-skill.test.mjs` |
| R4.1–R4.7 | `test/journeys-skill.test.mjs` (new), and a manual run (tasks.md) |
| R4.8 | `test/help-skill.test.mjs` |
| R4.9 | `node bin/aria.mjs validate contracts` |
| R6.1, R6.9, R6.10 | `test/config.test.mjs`, `test/config-schema.test.mjs`, `test/templates.test.mjs`; R6.10: `e2e/*.spec.ts`, `e2e/**/x.ts`, `/abs/**`, `../e2e/**` and a `journeys` of `../J.md`, `e2e/JOURNEYS.txt`, `.claude/settings.json`, `.github/workflows/ci.md` and `docs/CLAUDE.md` (and `docs/claude.md`) are reported, `e2e/**`, `e2e`, `e2e/a.spec.ts` and a `journeys` of `e2e/JOURNEYS.md` are not |
| R6.2, R6.3 | `test/spec-graph.test.mjs`, including a `modifies_protected` entry with `*` and one with `..` |
| R6.4–R6.8, R6.12–R6.15 | `test/run-cli.test.mjs` (R6.12–R6.15: the cases listed in T1 of `tasks.md`): a git fixture with `tests.protected: ["e2e/**"]` and an `e2e/a.spec.ts`; one case each for modify, delete, rename out, rename within, mode change (`M`), file replaced by a link (`T`), a change made with `sed` through Bash (the tree is what is compared), an added file (accepted, and listed in `protected_added`: R6.11), a path listed in `modifies_protected` (accepted) while a sibling protected file changed in the same task is refused, no `tests` key (accepted), an unprotected file renamed into `e2e/` (accepted, and its new path listed in `protected_added`: SEC-0020-PD1), `tests.protected: ["e2e"]` with `e2e/a.spec.ts` deleted (refused: SEC-0020-PD2), and `modifies_protected` added to `tasks.md` after the click (`plan_digest_current` changes and accept refuses: SEC-0020-PD6) while a plan with no `modifies_protected` keeps its digest (R6.8) |
| R6.6, R6.7, R6.11 (skill parts) | `test/workflow-steps.test.mjs` or a new `test/orchestrate-skill.test.mjs` |
