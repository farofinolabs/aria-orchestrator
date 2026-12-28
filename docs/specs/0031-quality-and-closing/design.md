# Design: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Draft

## 1. Overview

```text
aria run accept  ── R1  added lines of the task's delta → shortcut_added
aria run close   ── R2  closeBuild, then closeChecks, in one snapshot of HEAD
handoff findings ── R3  bucket and citation → routing in the skill
```

## 2. Added shortcuts (R1)

- A new module, `lib/shortcuts.mjs`, takes the start tree, the end tree and
  the paths of the delta. It reads `git diff --unified=0` for those two
  trees through `hardenedGit` and returns `{ path, line, rule }`.
- A line that is both removed and added in one file, with the same text,
  counts as moved (R1.3).
- R1.1 applies to files that match the territory of a `test` category agent
  or a usual test name (`*.test.*`, `*.spec.*`, `test_*.py`). R1.2 applies to
  every text file except `*.md`.
- `acceptCommand` calls it beside `compareHandoffToDelta`, before any
  verification, so a refused task costs no test run.
- `allows_shortcuts` follows `modifies_protected`: exact paths inside
  `allowed_paths`, part of the plan digest, and listed in the plan.

## 3. One build for the closing checks (R2)

Today `runVerification` creates a snapshot for each command and removes it,
so a build's output is gone when the next command starts. With
`run.closeBuild`:

1. `closeChecksCommand` creates one snapshot of `HEAD^{tree}`.
2. It runs the build and records it like any check, with `kind: "build"`.
3. It runs each closing check in the same directory. Each record gets
   `build_check_id`.
4. After each check it compares the tracked files with the tree (R2.5). The
   build may write only files that the tree does not hold.
5. It removes the snapshot, whatever the result.

`runVerification` gets an optional snapshot to use instead of creating one.
Without it, nothing changes (R2.4). The build command goes through
`parseVerificationCommand`, so the list of allowed programs stays the same.

## 4. Buckets (R3)

`lib/validate.mjs` checks `bucket`. One function resolves a citation:
`NNNN R#.#` or `R#.#` of the run's spec through the spec parser, or a path in
the repository that exists and is not a symbolic link out of it. The skill
holds the routing, because the decision to stop is the Lead's. A bucket
changes no state in the controller except the change from `INTENDED` to
`BUG`.

## 5. Risks and alternatives considered

- **A hook that denies the edit, instead of `accept`:** rejected. The hook
  sees one edit and not the final change, and a shell write gets past it.
- **An AST for each language:** rejected. The plugin has no dependencies.
- **Risk:** this spec's own tests hold the text the rule looks for. They
  build it from parts, or list the file in `allows_shortcuts`.
- **Risk:** closing checks that share a snapshot can affect each other
  through build output. They run in the config's order, and R2.5 protects
  the source.

## 6. Migrations and rollout

Three optional config or task keys, all documented in the schema. A project
that sets none gets only R1's default. Rollback: revert the commit.
