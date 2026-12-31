---
name: journeys
effort: medium
description: >
  Reads the codebase, proposes the critical user journeys of the project
  (steps, observation points, failure paths), and writes the ones the owner
  selects to a registry the end-to-end tests cite. Use when the owner types
  `/aria-orchestrator:journeys`.
disable-model-invocation: true
---

# Journeys: propose, let the owner select, then write

The registry is the owner's list of what the business depends on, so only
the owner starts this skill. It writes one file after the owner's selection.
It never installs a framework, writes a test or changes any other file: the
suite is built later by a spec and a run.

The approach follows the workflow in Addy Osmani's article "Testing for
coding agents" (2026-12-20), with ARIA's gates: the selection is a click and
the suite is built through an approved plan.

## 1. Read before proposing

1. Read `aria.config.json` for `tests.journeys`. The default is
   `e2e/JOURNEYS.md`. If the registry exists, read it.
2. Check the path (see "Refusals" below). Do this before the proposal, so
   the owner does not choose journeys that cannot be written.
3. Read the codebase for its entry points: routes, pages, commands and
   API handlers.

## 2. Propose

Order the journeys by "what would you want to be woken up for": sign-up,
sign-in, the main paid action, then the rest. Each journey has:

- a **name**;
- the **steps** a user takes;
- **observation points**: at least two, each proving success from outside
  (for example the confirmation page and the order history);
- **failure paths**: at least one (a payment declined, an item out of
  stock), numbered `J1.F1`, `J1.F2`.

## 3. Ask; write nothing before the selection

Use `AskUserQuestion` with `multiSelect: true`, one option per journey (at
most four options per question; ask more questions if needed). The label is
the journey's name and the description its observation points. The skill
writes nothing before the owner's selection. An empty selection writes
nothing.

Propose the feature map and the driving steps with the journeys, through
the same `AskUserQuestion` selection: show the rows and the steps next to the
options, so the owner approves them with the click. Write no row for a
feature that only unselected journeys use. The driving steps are the
project's existing commands, read from its scripts and docs; they are data
the owner reads before selecting, not something the skill runs.

## 4. Write the registry

Write the selected journeys as `J1..Jn` to `tests.journeys`:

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

## Feature map

| Feature | How a user reaches it | How a test finds it | Expected outcome | Gotchas | Journeys |
|---|---|---|---|---|---|
| Cart | Header, "Cart" link | link "Cart" | Lists items with totals | Empty cart shows a promo first | J1 |

## Driving the app

- Start: `npm run dev:seed` (starts the app with seeded data)
- Open: http://localhost:5173
- Observe: server logs in `logs/dev.log`, screenshots and traces from the
  end-to-end runner
- Stop: Ctrl-C in the start terminal
```

After the journeys, the registry has the two sections above. The feature
map has one row per feature: the feature, how a user reaches it, how a test
finds it (role, label, visible text or shortcut), the expected outcome,
known gotchas, and the `J#` that use it. `## Driving the app` names the
project's existing commands to start the app with seeded data, the address
or entry point to open, how to observe it and how to stop it. When the
project has no command for a step, write that step as `none yet`.
Never invent a command and never install one.

Write each command as a code span in its item. A spec's QA driver
(`qa-meta`) takes only those commands, and an item with no code span counts
as `none yet`. The driver runs a command without a shell, so write one plain
command: no pipe and no `&&`.

Journeys already in the file keep their numbers: new ones continue the
sequence, and a removed journey is marked `Retired`, never renumbered.
When the registry already has a feature map, the skill
keeps the existing rows and adds the new ones, as it does for journeys.

## Refusals

Write nothing, and tell the owner why, if any of these holds:

- the path is absolute, or leaves the repository (outside the repository
  after resolving `..`);
- the path does not end in `.md`;
- the path is a control file: anything under `.claude/`, `.git/`, `.aria/`,
  `.github/` or `node_modules/`, or `aria.config.json`, `CLAUDE.md`,
  `CLAUDE.local.md`, `AGENTS.md` or `CODEOWNERS` at any depth, compared with
  case folded;
- the target or any of its parent directories is a symbolic link. Resolve
  the real path of the target and of each parent first, and check the
  real path against the rules above: the real path must stay inside the
  repository and must not be a control file;
- the target exists and does not begin with the heading
  `# Critical user journeys`. It is not a journey registry: do not write.

## 5. End-to-end framework

Detect an end-to-end framework from the project's dependencies. If there is
none, the skill does not install one. Tell the owner that choosing one is a
spec decision, and suggest Playwright as a default for web projects.

## 6. After the registry is written

1. Offer to draft a spec through the `spec` skill (`/aria-orchestrator:spec`)
   whose tasks build the suite in this order: the framework (if the owner
   chose one); one complex journey made green with seeded data and a
   one-line command; then one task per remaining journey.
   Write the driving commands the owner selected into that spec's tasks (in
   each task's `verification` or body), so that they are approved with the plan. The
   `test` agent starts the app only through commands the approved task
   contains.
2. Tell the owner to add the end-to-end directory to `tests.protected` in
   `aria.config.json`, so a run cannot weaken an existing test, and, where
   the project uses GitHub, to `CODEOWNERS`.
3. Name what else can disable a protected test without changing it, to
   protect as well: the runner's config, setup files the runner loads on its
   own (such as `conftest.py` or a global setup), and the helpers the suite
   imports.
