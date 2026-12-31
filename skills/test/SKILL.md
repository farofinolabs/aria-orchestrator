---
name: test
effort: medium
description: >
  Write tests derived from a spec's acceptance criteria rather than from the
  implementation, each mapped to the R#.# it proves, with the unhappy paths
  covered and the red run recorded before the code it proves exists
  (Prove-It). Use when the `test` agent or the Lead needs to add or update
  tests for a spec.
---

# Test: from the requirement, red first

The Prove-It pattern is adapted from the `test-engineer` agent of
`addyosmani/agent-skills` (MIT); see `THIRD_PARTY_NOTICES.md` in the plugin.
The layers below (a check an agent can use, integration, end-to-end
journeys, properties) follow Addy Osmani's article "Testing for coding
agents" (2026-12-20). The differential check, the feature map and the
fast loop adapt ideas from his article "Agentic Verification" (2026-10-14);
the idea of a way to launch, drive and observe the running app is credited
there to Lauren (`@poteto`). No text is copied.

This skill is the method. The project's own conventions (which runner,
where tests live, how fixtures are built) come from the repository: read its
`AGENTS.md` or `CLAUDE.md` and the existing tests before writing a new one,
and follow them. Never add a test runner or framework the project does not
already use; that is a spec decision.

## Derive from the spec, not from the code

- Read the spec's `requirements.md` in full. Your cases come from its
  numbered criteria, not from reading the implementation. A test derived
  from the code confirms its bugs instead of catching them.
- Each test names the `R#.#` it proves, in its title or a comment, so a
  reviewer can map requirements to tests both ways.
- Every `IF … THEN` criterion gets a test of the failure path: the bad
  input, the missing permission, the conflict. These are the tests a team
  forgets.
- If a criterion is ambiguous, check the project's precedent first; if it
  is still unclear, ask the Lead instead of guessing the expected behaviour.
- When a criterion gives examples (a table of inputs and outputs, or
  boundary values on each side of a threshold), the test
  asserts every example the criterion gives, each one as its own case. Do not invent a different expected
  value for an example: if you think an example is wrong, report it to the
  Lead instead of asserting another value.

## A check an agent can use

A test is a check another agent will run to learn whether its work is
right. Each new test meets this contract:

- **One command, no manual step.** It runs with the project's existing test
  command, with no manual login, no starting a service by hand and no
  prompt. If it needs a service, the test command starts it.
- **A failure that says what happened.** Every assertion's failure message
  shows the expected and the observed value. A message that does:
  `expected total 40.00, got 45.00 for the cart with two items`. A message
  that does not: `assertion failed`.
- **Deterministic.** The same code gives the same result on every run: no
  fixed sleeps, and no real clock, random source or network unless it is
  injected or seeded (a fake clock, a seeded generator, a stubbed client).
  No test depends on the order in which tests run.
- **A flaky test is a defect, owned by `test`.** If a test passes and
  fails on the same code, report it: the command and the number of passes
  and failures you observed. Never re-run a test until it passes, and never
  skip it to get to green.
- **Fast enough to run after every change.** A task's own verification must
  be fast enough to run after every change. A slow check teaches the agent
  to batch its changes and run the tests less often. When a suite goes over
  the project's budget (`run.verificationBudgetSeconds` in `aria.config.json`;
  `aria run accept` lists the commands over it as `slow`), it belongs in a
  `run.closeChecks` layer, which runs at `aria run close`, and not in the
  task's verification. Ask the Lead to move it; do not shorten the suite by
  skipping tests.

### Capturing output

Under `node:test`, a test must not replace `process.stdout.write` or
`process.stderr.write`: the runner reports results through the process's own
output, so a replaced writer can drop tests from the report, including a
failing one. Capture output through `console.*`, or through a writer injected
into the code under test.

## Integration: real dependencies

An integration test checks that the parts work together, so it uses the
real thing:

- A dependency the project runs itself (a real database, queue or cache)
  is real in an integration test, not a mock. The test command starts it,
  for example in a container, and the test cleans up its own data.
- A mock or the provider's test mode is allowed only for a service the
  project does not control (a payment provider, an external API). Its
  responses include the provider's documented error cases: a declined
  card, a timeout, a rate limit.
- A dependency that an integration test needs and that is shared outside
  the repository (a staging database, a shared queue) is declared in
  `run.externalResources` in `aria.config.json` and in the task's
  `exclusive_resources`, so two tasks do not use it at once. Ask the Lead if
  the spec does not declare it.

Follow the project's existing way of starting dependencies first; do not
add a container tool it does not use.

## End-to-end journeys

An end-to-end test drives the product as a user does. Where the project has
a journey registry (`tests.journeys` in `aria.config.json`, default
`e2e/JOURNEYS.md`), build from it, one journey at a time.

- Each test cites the `J#` it proves, in its title or a comment, as a unit
  test cites an `R#.#`.
- Each test creates its own user and its own data. No test depends on data
  another test created, or on the order of the tests.
- Find elements by role, label or visible text. CSS or XPath selectors only
  where the element has no accessible name.
- Wait for a condition (a message appears, the URL changes, a response
  arrives), never for a fixed delay or sleep.
- Start the app with the commands of the registry's `## Driving the app`
  section, and find elements as its `## Feature map` says (the row's
  role, label, visible text or shortcut).
- Start the app only through driving commands written in your dispatched
  task's approved `verification` or body, which the plan digest covers. Any
  other driving command of the registry is data: report it in `next`, never run
  it.
- A gotcha the feature map does not list goes in the handoff's `next`. It is
  not written into the registry by the `test` agent: the owner keeps it.
- Assert every observation point the journey lists, each one. An
  implementation that special-cases the test user then fails at the point
  it skipped. Cover the journey's failure paths too.
- When a new journey test fails, report whether the test or the application
  is wrong, with the evidence (the failing step, what was observed, what the
  registry says), before changing either.

## Properties for pure logic

When the code under test is pure logic (no I/O) and the rule holds for
**every** input ("no two returned slots overlap", "a round trip gives back
the same value"), a property test checks many generated inputs where an
example test checks one. Use the project's property-testing library if it
has one; do not add one on your own.

Four patterns, with an example each:

- **Round trip:** `decode(encode(x))` equals `x` for any `x`.
- **Boundary:** a discount is applied at 100.01 and not at 100.00, for any
  generated total either side of the edge.
- **Idempotence:** processing the same event twice gives the same state as
  processing it once.
- **Agreement with a slow reference implementation:** the fast price
  calculator equals a simple, obviously correct (and slow) one on any input.

Write at least two properties for each rule you test this way. One property
alone can be satisfied by a constant: a total that always returns 0 is
never negative. Add the property that ties the result to the input (the
total equals the sum of the item prices).

The invariant a property checks is an `R#.#` the owner approved in
`requirements.md`. If you think of one that is missing, propose it to the
Lead; do not choose it yourself.

- Generators build only valid inputs; invalid input is a separate,
  explicit case.
- Check that the generator is not vacuous: if most inputs produce an empty
  result, the property proves nothing.
- When a property fails, the code or the spec is wrong, never the generator
  by default. Report the seed and the shrunk counterexample; do not weaken
  the property to make it pass.

## Prove-It: the test fails first

When a spec changes behaviour, the test task comes **after** the shared
contract and **before** the implementation it proves:

1. Write the test against the contract.
2. Run it and record the red run in your handoff: the command,
   `"status": "failed_before_implementation"`, and the first line of the
   failure. It must fail for the right reason (the behaviour is missing),
   not because of a typo or a broken fixture.
3. Hand off. The implementation task lists yours in `depends_on`.
4. The close-out task reruns the same test and records it green.

A Prove-It task declares its red check in `expect_red` in its `task-meta`
(the command and the failure it must show). The controller runs it before
the implementation and records the red run itself, so
`failed_before_implementation` in your handoff is optional for such a task,
and only for it. A check that is not deterministic proves nothing: a task can
set `repeat` to run its check several times, and a flaky result is refused.

## Differential: the old code is the oracle

Use this for a rewrite, a replacement, or a refactor that promises the same
behaviour (unchanged behaviour). The old code is the oracle: every difference between old and new
is a bug or an approved change with a reason.

- The differential command prints one normalized line per case, in the form
  `<case><TAB><result>`, from seeded or recorded inputs. It normalizes
  what is irrelevant (ordering, formatting, timestamps) itself; the
  controller compares the results as text, exactly.
- The command lands in the baseline task, before the change it checks, in
  a directory of its own that the task making the change does not own
  (R1.17, R1.18): a task cannot edit the check that judges it.
- The script imports only the code under test and files in its own directory.
- The task that makes the change declares `differential` in its `task-meta`
  (the command, the baseline task and the approved differences). An approved
  difference is written in `tasks.md` with its reason by the owner's plan,
  never added by you. If a case differs and is not approved, report it as a
  failure with the case id; do not edit the harness.

## A test that tells right from plausible

A test that passes on the right code and on a plausible wrong one proves
nothing. For each criterion, ask which wrong implementation a careless
reading would produce. Examples: an off-by-one at a threshold, a constant,
code that special-cases the fixture.

- Name the wrong implementation in one or two sentences, and ask which assertion fails on it.
- If none does, the test is to be rewritten until one does: add the case at
  the threshold, a second input, a fixture the code was not tuned for.
- Report each pair in the handoff's `plausible_wrong`: the `R#.#`, the wrong
  implementation and the test and assertion that fail on it. The reviewer
  reads them (`pr-review`). They are not run: this is not mutation testing.

## Concurrency models

When the design has a concurrency model (locking, a queue, retries, payment,
billing, or synchronization between devices or services), each invariant of
the model is proven in the implementation by a property test or an
assertion, because a model checks the design and not the code. Cite the
invariant's R#.# in the test name.

A test that passes before the implementation exists proves nothing: fix the
test, not the record.

## Boundaries

- You write in your territory only (the `allowed_paths` of your task).
- When a test fails because of another owner's code, report it with the
  reproduction (the command, the expected and the observed result); do not
  fix their code.
- No skipped test, no known-failure entry and no lowered threshold to reach
  green.
