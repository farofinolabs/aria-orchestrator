# Design: <title>

**Spec ID:** NNNN
**Status:** Draft

<!-- How, always on top of an R#.# from requirements.md. A new requirement
     never appears here: send it back to requirements.md with its own number. -->

## 1. Approach

The design in a few paragraphs, citing the requirements it satisfies
(R1.1, R1.2).

## 2. Interfaces and data

Types, routes, schemas or files that change, and who owns each one.

## 3. Migrations and rollout

Whether the change touches stored data. A destructive change ships as
expand, migrate, contract, across separate deploys.

## 4. Risks and alternatives considered

What you rejected and why. It stops the next spec from "fixing" a
deliberate decision.

## 5. Verification

How each requirement is proven: the test, command or observation, and what
green means.

## CI pipeline checklist

<!-- Required when the spec adds or changes a file under .github/workflows/;
     otherwise delete this section. Write the design's decision on each line,
     including why an item does not apply. -->

For each workflow under `.github/workflows/` that this spec adds or changes:

- Triggers: which events, branches and schedules start it, and whether a fork
  or a pull request can.
  Decision:
- Job condition: the `if:` that limits each job to the intended repository,
  event and ref.
  Decision:
- `permissions`: the least each job needs, with a read-only default.
  Decision:
- Secrets: kept in an Environment that only the intended branches may use.
  Decision:
- Actions: every `uses:` pinned to a commit SHA, with a version comment.
  Decision:
- Checkout: `persist-credentials: false`, so no token stays in `.git/config`.
  Decision:
- Tokens: step-scoped, each in the `env:` of the one step that needs it, with
  the narrowest access.
  Decision:
- Scripts: no `${{ }}` inside `run:`; pass the value through `env:`.
  Decision:

## Concurrency model

<!-- Optional. Required when the spec changes locking, a queue, retries,
     payment or billing, or synchronization between devices or services;
     otherwise delete this section. List the actors, the events whose order
     can vary, and the invariants, each cited as an R#.# (R1.1). Say how it was
     checked: a model (TLA+ with its checker, including one run where an
     invariant is broken on purpose) or a property test over interleavings. -->

