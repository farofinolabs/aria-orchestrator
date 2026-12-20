# Design: test layers for coding agents

**Spec ID:** 0020
**Status:** Draft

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

`A` and `C` are never returned (R6.5). Matching uses `pathFitsTerritory`
(`lib/execution-graph.mjs`), the same matcher as `allowed_paths`, so case
folding (spec 0017) applies the same way. Each returned path adds the
finding `protected test changed: <path>`, which runs before the
verification, as the territory findings do. `FINDING_CATEGORIES` gets
`[/^protected test changed/, "protected_test"]`.

The delta is the one after `withoutConcurrentWork`, so another task's
change to a protected file is judged at that task's accept, not this one's.

`modifies_protected` is parsed by the existing task-meta parser (lists are
generic). `graphFindings` (`lib/validate.mjs`) gets the two checks of R6.3.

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
| R6.1, R6.9 | `test/config.test.mjs`, `test/config-schema.test.mjs`, `test/templates.test.mjs` |
| R6.2, R6.3 | `test/spec-graph.test.mjs` |
| R6.4–R6.8 | `test/run-cli.test.mjs`: a git fixture with `tests.protected: ["e2e/**"]` and an `e2e/a.spec.ts`; one case each for modify, delete, rename out, rename within, mode change (`M`), file replaced by a link (`T`), a change made with `sed` through Bash (the tree is what is compared), an added file (accepted), a path listed in `modifies_protected` (accepted), no `tests` key (accepted) |
| R6.6 (skill part), R6.7 (skill part) | `test/workflow-steps.test.mjs` or a new `test/orchestrate-skill.test.mjs` |
