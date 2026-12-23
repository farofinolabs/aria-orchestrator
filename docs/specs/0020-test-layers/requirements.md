# Requirements: test layers for coding agents

**Spec ID:** 0020
**Status:** Implemented (R1.1 to R7.3, v0.2.15; run 20261222T115212Z-9c4d95, 990/990 tests). Manual end-to-end check of R4.2 to R4.7 not run; R6.20 for a task removed from an amended plan not tested on its own (same check as the create --carry case); known issues SEC-0020-FR1 (Medium) to FR5 open and accepted risk PD9 (tasks.md)

## 1. Summary

Addy Osmani's "Testing for coding agents" (2026-12-20) describes the
layers of tests that let a team give agents more work: unit, integration,
end-to-end journeys, property-based and formal models. It also lists what
makes a check usable by an agent. ARIA's `test` agent covers unit tests
(Prove-It) and touches property tests. It says nothing about integration
tests, user journeys, flaky tests or the shape of a usable check. Nothing
stops a `test` task from weakening an existing assertion inside its own
territory.

This spec teaches the `test` skill and agent the missing layers. It adds
boundary examples to the spec method, adds a `journeys` skill that builds
an owner-approved registry of critical user journeys, and adds protected
test paths that `aria run accept` refuses to see changed unless the
approved plan said so. The engine-side checks (the controller proving a
red run, catching flaky tests, layered checks, concurrency models) are
spec 0021.

## 2. Goals

- Every test an ARIA agent writes meets the agent-usable check contract:
  one command, a clear pass or fail, a failure message with expected and
  observed values, and a deterministic result.
- A criterion with a numeric or ordinal threshold carries examples on both
  sides of it, so the code and its test cannot share the same misreading.
- A project can keep an owner-approved list of critical user journeys,
  each with its failure paths, and build its end-to-end suite from it one
  journey at a time.
- A run cannot change or delete an existing test under a protected path,
  by any tool, unless the owner approved that change in the plan.

## 3. Non-goals

- Adding a test runner, browser driver or property-testing library to any
  project. Choosing one stays a spec decision of that project.
- Running the end-to-end suite inside the plugin's hooks after each turn.
  Verification stays where it is: `aria run accept`, the close-out and CI.
- Protecting tests from commits made outside a run (by hand, or by another
  tool). CI and code review cover that; the `journeys` skill only suggests
  a `CODEOWNERS` entry.
- The controller proving a red run, re-running tests to catch flakes,
  layered checks and formal models: spec 0021.
- Generating journeys from production analytics or logs.

## 4. User stories and acceptance criteria

### R1. As a Lead, I want every test an agent writes to be a check another agent can use, so that a failure leads to a fix and not a guess

- **R1.1** The `test` skill SHALL contain a section headed `## A check an agent can use` that requires each new test to run with the project's existing test command, with no manual login, service start or prompt.
- **R1.2** That section SHALL require each assertion's failure message to show the expected and the observed value, and SHALL give one example of a message that does and one that does not.
- **R1.3** That section SHALL require determinism: no fixed sleeps, no real clock, random source or network unless injected or seeded, and no order dependence between tests.
- **R1.4** That section SHALL state that a flaky test is a defect owned by `test`, that the agent SHALL NOT re-run a test until it passes, and that a flake is reported with the command and the number of passes and failures observed.
- **R1.5** The `test` agent definition (`agents/test.md`) SHALL name the check contract of R1.1 to R1.4 as a rule of its work.

### R2. As an owner, I want boundary examples written into the criteria, so that the code and its test cannot agree on the wrong reading of a rule

- **R2.1** The `spec` skill SHALL require that every criterion stating a numeric, date or ordinal threshold give at least one input/output example on each side of the threshold and one at the threshold, in the criterion or in a table under its story.
- **R2.2** The requirements template (`templates/spec/requirements.md`) SHALL show one criterion written that way.
- **R2.3** The `test` skill SHALL require that a test for a criterion with examples assert every example the criterion gives, and SHALL NOT invent a different expected value for one.
- **R2.4** The `spec` skill's "Common mistakes" table SHALL list "a threshold with no example at the edge".

### R3. As a Lead, I want integration tests that use real dependencies, so that they catch what mocks hide

- **R3.1** The `test` skill SHALL contain a section headed `## Integration: real dependencies` that requires a dependency the project runs itself (a database, a queue, a cache) to be real in an integration test, started by the test command, for example in a container.
- **R3.2** That section SHALL allow a mock or the provider's test mode only for a service the project does not control (a payment provider, an external API), and SHALL require the mock's responses to include the provider's documented error cases.
- **R3.3** That section SHALL require that a dependency an integration test needs and that is shared outside the repository be declared in `run.externalResources` and in the task's `exclusive_resources`, as the config schema and the `orchestrate` skill describe them.

### R4. As an owner, I want a registry of critical user journeys I approved, so that the end-to-end suite tests what the business depends on

- **R4.1** The plugin SHALL ship a skill `journeys` (`skills/journeys/SKILL.md`) invoked as `/aria-orchestrator:journeys`, with `disable-model-invocation: true`.
- **R4.2** The skill SHALL first read the codebase (routes, pages, commands, API handlers) and propose a list of journeys, each with a name, the steps a user takes, at least two observation points that prove it succeeded (for example the confirmation page and the order history), and at least one failure path.
- **R4.3** The skill SHALL present the proposal to the owner through `AskUserQuestion`, with `multiSelect: true`, and SHALL write nothing before the owner's selection.
- **R4.4** WHEN the owner selects journeys, the skill SHALL write them to the file named by `tests.journeys` in `aria.config.json` (default `e2e/JOURNEYS.md`), as `J1..Jn` in the format of `design.md` §2, and SHALL keep the numbers of journeys already in the file. IF that path is absolute, leaves the repository, does not end in `.md`, or is a control file (R6.10), THEN the skill SHALL write nothing and tell the owner so. Before writing, the skill SHALL also resolve the real path of the target and of each parent directory, and SHALL write nothing IF any of them is a symbolic link, the real path leaves the repository or is a control file, or the target exists and does not begin with the heading `# Critical user journeys`.
- **R4.5** IF the project has no end-to-end framework, THEN the skill SHALL NOT install one, and SHALL tell the owner that choosing one is a spec decision, suggesting Playwright as a default for web projects.
- **R4.6** WHEN the registry is written, the skill SHALL offer to draft a spec, through the `spec` skill, whose tasks build the suite in this order: the framework (if the owner chose one), one complex journey made green with seeded data and a one-line command, then one task per remaining journey.
- **R4.7** The skill SHALL tell the owner to add the end-to-end directory to `tests.protected` (R6) and, where the project uses GitHub, to `CODEOWNERS`, and SHALL name what else can disable a protected test without changing it, to protect as well: the runner's config, setup files the runner loads on its own (such as `conftest.py` or a global setup) and the helpers the suite imports.
- **R4.8** The `help` skill and the README SHALL list `/aria-orchestrator:journeys`.
- **R4.9** `lib/model-policy.mjs` SHALL give the `journeys` skill an entry in `SKILL_POLICY`, so that `aria validate contracts` passes.

### R5. As a Lead, I want end-to-end tests an agent cannot fool and that do not flake, so that a large change can be handed off against them

- **R5.1** The `test` skill SHALL contain a section headed `## End-to-end journeys` that requires each end-to-end test to cite the `J#` it proves, as unit tests cite an `R#.#`.
- **R5.2** That section SHALL require each test to create its own user and data, and SHALL forbid a test that depends on data another test created.
- **R5.3** That section SHALL require finding elements by their role, label or visible text, and SHALL forbid CSS or XPath selectors except where the element has no accessible name.
- **R5.4** That section SHALL require waiting for a condition (a message, a URL, a response) and SHALL forbid fixed delays.
- **R5.5** That section SHALL require asserting every observation point the journey lists, so that an implementation that special-cases the test user fails.
- **R5.6** That section SHALL state that when a new journey test fails, the agent reports whether the test or the application is wrong, with the evidence, before changing either.

### R6. As an owner, I want existing tests under protected paths to change only when I approved it, so that an agent cannot make a check pass by weakening it

- **R6.1** `aria.config.json` SHALL accept an optional object `tests` with the keys `journeys` (a repository-relative path) and `protected` (an array of patterns, matched as `allowedPaths` globs are); `aria validate config` SHALL report any other key, a non-string `journeys`, and a `protected` that is not an array of non-empty strings.
- **R6.2** A task's `task-meta` SHALL accept an optional list `modifies_protected` of exact repository-relative file paths.
- **R6.3** IF an entry of `modifies_protected` is not covered by the task's `allowed_paths`, matches no pattern of `tests.protected`, contains `*`, starts with `!`, or is not a normalised repository-relative path (as in R6.10), THEN `aria validate graph` SHALL report it.
- **R6.4** WHEN `aria run accept` compares a task's delta, IF an entry of the delta modifies, deletes or renames away a file that matches `tests.protected` and existed at the task's start tree, and the path is not covered by the task's `modifies_protected`, THEN the system SHALL refuse the task with the finding `protected test changed: <path>`.
- **R6.5** A file added under a protected path SHALL NOT be refused by R6.4.
- **R6.6** The finding of R6.4 SHALL be categorized `protected_test` (`FINDING_CATEGORIES`, `lib/run-controller.mjs`), and the `orchestrate` skill SHALL list that category among the reasons to escalate to the owner at once, without an automatic retry.
- **R6.7** `aria run plan --json` SHALL include `modifies_protected` for each task that has it, and the `orchestrate` skill SHALL show those paths in the plan the owner approves, under their own heading. The plan's task node and its `node_digest` SHALL carry `modifies_protected` when the task declares it, so that adding, removing or changing it after the owner's click changes the plan digest; a task without it SHALL keep the node and digest it had before this spec.
- **R6.8** WHERE `tests.protected` is absent or empty, `aria run accept` SHALL behave as before this spec.
- **R6.9** `schema/aria.config.schema.json` SHALL describe `tests` with the same rules as R6.1 and R6.10, and the templates' `aria.config.json` SHALL include `"tests": { "journeys": "e2e/JOURNEYS.md", "protected": ["e2e/**"] }`.
- **R6.10** `aria validate config` SHALL also report a `journeys` or `protected` entry that is not a normalised repository-relative path (a leading `/` or `./`, a backslash, or an empty, `.` or `..` segment), and a `protected` entry that starts with `!` or contains `*` anywhere other than one trailing `/**`. A `protected` entry is therefore an exact path or a whole directory, and matches what it shows: an exact entry `X` covers the file `X` and, if `X` is a directory, every path under `X/`, so `"e2e"` protects the same files as `"e2e/**"`. `aria validate config` SHALL also report a `journeys` path that does not end in `.md`, or that is a control file: any path under `.claude/`, `.git/`, `.aria/`, `.github/` or `node_modules/`, or the files `aria.config.json`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` or `CODEOWNERS` at any depth, compared with case folded (spec 0017).
- **R6.11** WHEN `aria run accept` accepts a task whose delta adds (`A` or `C`) a file under a protected path, or renames (`R`) a file whose old path is not protected to a new path that is, its result SHALL list those new paths in `protected_added`, and the `orchestrate` skill SHALL require the Lead to name them in the pull request description, so that a new file that disables existing tests (an auto-loaded setup file, for example) is in front of a reviewer.
- **R6.12** WHILE a task whose plan node declares `modifies_protected` is running, `aria run start` SHALL refuse every other write task of the run, and SHALL refuse that task while any other write task is running, so that another task's change to a protected file is never credited to the exempted task.
- **R6.13** WHEN `aria run accept` checks protected tests, IF the digest of `aria.config.json` differs from the one recorded in the approved plan's governance, THEN the system SHALL refuse the task with the finding `protected test changed: aria.config.json differs from the approved plan`, instead of reading `tests.protected` from the changed file.
- **R6.14** The system SHALL store `protected_added` in the task's state as well as in the accept result, so that `aria status` and a resumed session can still list it.
- **R6.15** Matching a path against `tests.protected`, for R6.4 and R6.11, SHALL fold case on both sides as spec 0017 does for territory; `modifies_protected` SHALL stay an exact, case-sensitive match, so that a case mismatch refuses instead of exempting.
- **R6.16** `aria run start` SHALL refuse a task whose plan node declares `modifies_protected` WHILE any other task of the run, read-only tasks included, is in state `running`, `failed` or `unknown`, and SHALL refuse any other task WHILE a task that declares `modifies_protected` is in one of those states, so that the exempted task never starts from a tree that already contains another task's unaccepted change. The rule goes by state, not by the tree's content: a `failed` task holds even after its change is reverted, until it is accepted. It SHALL count every task state file in the run's directory, tasks no longer in the plan included, so that removing or renaming a task does not release what it holds.
- **R6.17** `aria run accept` SHALL judge protected paths (R6.4) on the task's delta before paths are credited to concurrent or completed tasks, so that a change to a protected file outside the task's own `allowed_paths` is refused for this task and is never credited to another task's exemption.
- **R6.18** `aria run accept` SHALL read `aria.config.json` once for R6.13: it SHALL compare the digest of those bytes with the approved governance and take `tests.protected` from the same bytes.
- **R6.19** WHEN a task is refused with a `protected_test` finding, the system SHALL block the run at that first occurrence, as it does at the third failure of a defect, so that no automatic re-dispatch happens before the owner decides (R6.6). This SHALL hold whether the refusal comes from `aria run accept` or from `aria run fail --category protected_test`. It SHALL block the run only and SHALL NOT leave a lasting block on the task, so that the task can be dispatched again once the owner approves an amended plan.
- **R6.20** `aria run create`, and `aria run start` at a task's first attempt, SHALL refuse WHILE a path matching `tests.protected` differs between the run's base commit (at `create`, `HEAD`) and the current tree, uncommitted and untracked files included, unless that path is in the accepted change of a completed task of this run whose plan node lists it in `modifies_protected`; the refusal SHALL name the path. So a protected change left in the tree by a cancelled run, or by a task removed from the plan, is never the base of a new task.

### R7. As a Lead, I want property tests that are hard to satisfy trivially, so that pricing, permissions, parsing and dates are checked on inputs nobody listed

- **R7.1** The `test` skill's property section SHALL name four patterns with one example each: round trip, boundary, idempotence (processing the same event twice equals once) and agreement with a slow reference implementation.
- **R7.2** That section SHALL require at least two properties for each rule tested this way, and SHALL explain with an example that one property alone can be satisfied by a constant (a total that always returns 0 is never negative).
- **R7.3** The `spec` skill SHALL say that an invariant a property test will check is written as an `R#.#` in `requirements.md`, so that the owner approves the property with the plan, and that an agent may propose a property but does not choose it.

## 5. Constraints and assumptions

- Skill and agent texts are checked by text tests (as `test/setup-skill.test.mjs`
  does): a requirement on a skill is proven by the heading and the phrases
  it must contain.
- `aria run accept` already computes the delta from the task's start tree
  with `git diff --name-status -M` (`treeDelta`, `lib/run-evidence.mjs`).
  R6.4 reads the same entries, so a change made through the shell is caught
  as well as one made through the editing tools.
- `modifies_protected` lives in `tasks.md`, whose blob the plan approval
  already covers. Changing it after approval invalidates the approval.
- Adding `tests` to the root keys of `KNOWN_KEYS` (`lib/config.mjs`) makes an
  older plugin version report the key as unknown. That is accepted: the
  config's `version` stays 1.

## 6. Open questions

- Should `aria init` propose `tests.protected` when it finds an `e2e/`
  directory? Left out until a project asks for it.
- Should `pr-review` flag a change to a protected test in a pull request
  made outside a run? Possibly a later spec.
