# Design: quality guard rails, production build and triage

**Spec ID:** 0031
**Status:** Implemented (run 20261229T205136Z-ea6d33, which carried T1 and T3 from 20261229T175418Z-695828, commits ea8a503 and 5f41f8e; release 0.2.30); every R#.# verified by npm test (2238/2238), except the 30-minute timeout of R2.2, which a build killed by a signal stands in for. The README text of R1.5 and R2.1 was checked by reading. Known issues (final security review, nothing Critical, High or Medium open): SEC-0031-F4, F6, F7, F8 and F9 (Low), in design.md section 7

## 1. Overview

```text
aria run accept        ── R1  added lines of the task's delta → shortcut_added
aria run close         ── R1.8 the same rule over the whole run, listed
                       ── R2  closeBuild, then closeChecks, on that build
aria validate handoff  ── R3  bucket and citation → routing in the skill
```

## 2. Added shortcuts (R1)

- A new module, `lib/shortcuts.mjs`, takes two trees, the entries of
  `treeDelta` and the exempt paths, and returns `{ path, line, rule }`.
- **It parses no diff** (SEC-0031-P1). A `-diff` attribute, a NUL byte, an
  added line that looks like a header or the repository's own git config can
  hide a line from `git diff`. For each entry it reads the old blob
  (`from ?? path`) and the new blob by object id with `git cat-file`, through
  `hardenedGit`, which sets `GIT_NO_REPLACE_OBJECTS=1` for every call so that
  a replace ref cannot swap a blob (SEC-0031-P20). It splits on `\n`, drops
  one trailing `\r` and matches the rules on each line. A file is never
  skipped because it looks binary. Only blob entries are read: a submodule is
  a commit and is left out.
- A matching line is reported when the new blob holds more copies of it than
  the old one. Counts, not a set: removing one `it.skip(` does not exempt two
  new ones. This covers moved lines, renames and a change of line endings
  (R1.3). For each rule, the old blob counts only when that rule also applied
  to the old path, so renaming `notes.md` to a source file reports its lines
  (SEC-0031-P22).
- **Files:** R1.1 applies to a path in the territory of a `test` category
  agent, one that matches `tests.protected`, or one with a usual test name
  (`*.test.*`, `*.spec.*`, `*.cy.*`, `*_test.*`, `test_*.py` or a
  `__tests__/` directory), compared without case. R1.2 applies to every file
  except `*.md`.
- **Patterns:** one short pattern for each rule, with no `.*` and no nested
  quantifier, so that a line of 1 MB takes linear time (SEC-0031-P13). A
  function name or key matches only when the character before it is not a
  letter, a digit, `_`, `$` or `.`. The forms that start with a dot, such as
  `.only(`, are matched from the dot (R1.10, SEC-0031-P19). Any
  `skip:`, `only:` or `todo:` key in a test file counts, because the rule does
  not know which call it belongs to.
- **Findings:** `shortcut added: <path>:<line> <rule>`, with the path through
  `escapeControl`, the rule from a fixed list and never the text of the line
  (SEC-0031-P10). At most 50 are listed, then a count. `^shortcut added: `
  comes first in `FINDING_CATEGORIES`, and the reproduction leaves the line
  number out, so that a shifted line is the same defect (SEC-0031-P11).
- `acceptCommand` calls it beside `compareHandoffToDelta`, before any
  verification, so a refused task costs no test run. `guardRails.shortcuts`
  comes from the config bytes whose digest `accept` already checks
  (SEC-0031-P16).
- **`allows_shortcuts`** holds exact paths inside `allowed_paths`, compared
  with a `Set` and read from the approved plan. It joins the node, the node
  digest and the plan digest only when declared, and the output of `run plan`
  (SEC-0031-P15). Unlike `modifies_protected`, it does not make the task run
  alone.
- **At close (R1.8):** the same function runs from the merge base of `HEAD`
  and the default branch (`defaultBase`) to `HEAD`, without the paths that
  the approved plan exempts, and the result is returned as `shortcuts`. The
  run's `base_commit` is only the fallback: a carried change is normally
  committed before it (SEC-0031-P7). The list covers a line that was already
  in the tree when its task started, and leaves out what a merge of `main`
  brought. It refuses nothing, because it can hold lines of earlier work on
  the branch.
- **After the final review:** a key matches as `["']only["']` or as a bare
  name with no letter, digit, `_`, `$`, `.`, `-` or quote before it, followed
  by `\s*:` (R1.11). The `state_changed` event of the close holds
  `shortcuts` (the first 50) and `shortcuts_total`, or `shortcuts_error`
  (R1.12, R1.13). An error of the list is caught around `closeShortcuts`
  only: every other check of the close still refuses.

## 3. One build for the closing checks (R2)

Today `runVerification` creates a snapshot for each command and removes it,
so a build's output is gone when the next command starts. With
`run.closeBuild`:

1. `runCloseChecks` creates one snapshot of `HEAD^{tree}` and records the
   type, mode and digest of each tracked path as extracted. That record, and
   not the tree, is the baseline: `export-ignore`, `eol` and generated inputs
   make a correct snapshot differ from the tree (SEC-0031-P3). Each component
   of a path is read with `lstat`, so a directory swapped for a link counts.
2. It runs the build and records it with `kind: "build"` and the id
   `closebuild-a<n>`. The id is a new entry of `EVIDENCE_ID_FORMS` and counts
   for the attempt number. No layer can produce it, not even one named
   `build` (SEC-0031-P5).
3. It compares the tracked paths with the baseline (R2.5), then keeps a copy
   of the snapshot, `node_modules` included.
4. Before each closing check it removes the directory and restores that copy
   to the same path, because build output can hold absolute paths. Both copies
   use `verbatimSymlinks` and `preserveTimestamps`, so that no relative link
   ends up pointing into the kept copy (SEC-0031-P21). So a check never sees
   what another one wrote (SEC-0031-P2). Each record gets `build_check_id`.
5. After each check it compares the tracked paths again (R2.5).
6. Before the transition, `closeCommand` reads the manifest and `HEAD^{tree}`
   again, and the records of the build and of the checks from disk. All must
   have passed, on that tree, with that `build_check_id` (R2.3, SEC-0031-P4).
7. It removes the snapshot and the copy in its own `finally`.

`runVerification` gets an optional snapshot to use instead of creating one,
and does not remove a snapshot that it was given. Its comparison of the
worktree state stays. Without the option, nothing changes (R2.4). The config
loader checks `closeBuild` with `parseVerificationCommand`, so the list of
allowed programs stays the same. That function moves to
`lib/execution-graph.mjs` and `lib/run-evidence.mjs` exports it again, because
`run-evidence.mjs` already imports `config.mjs` (SEC-0031-P23). The build runs whenever it is set, also
with no `closeChecks` (SEC-0031-P6).

## 4. Buckets (R3)

`lib/validate.mjs` checks `bucket` and resolves a citation. The entry point is
`aria validate handoff`, for a handoff of any status, because `accept` takes
only completed ones (SEC-0031-P8). It reads one commit: `--base` when given,
or else `HEAD`.

- `R#.#` or `NNNN R#.#`: a criterion in the `requirements.md` of the handoff's
  spec, or of the spec with that number, in that commit.
- A path: a regular file in that commit's tree, looked up with `git ls-tree`
  and a literal pathspec. So a link, a path outside the repository and a file
  the worker has just written do not resolve.

An existing file does not prove that a difference is intended. That is why
R3.7 shows each one to the owner. The skill holds the routing, because the
decision to stop is the Lead's. A bucket changes no state in the controller.
`aria-execute` adds `bucket` and `citation` to its handoff schema and to the
worker's prompt.

## 5. Risks and alternatives considered

- **A hook that denies the edit, instead of `accept`:** rejected. The hook
  sees one edit and not the final change, and a shell write gets past it.
- **An AST for each language:** rejected. The plugin has no dependencies.
- **Sharing one snapshot without restoring it:** rejected. A test script that
  rebuilds `dist/` would make the next layer test another build.
- **Risk:** this spec's own tests hold the text the rule looks for. They
  build it from parts.
- **Risk:** restoring costs one copy of the snapshot for each check, about
  what the copy of `node_modules` costs today, plus the build output.
- **Known limits of R1:** a rule turned off in a lint config, a shortcut form
  that R1.1 and R1.2 do not list, and an unchanged `eslint-disable-next-line`
  moved onto other code of the same file (SEC-0031-P12, P18). Also
  `.skip.each(` and `.only.each(` (F6), a UTF-16 file, and content that git
  stores in another form than the file on disk, through a `filter` already in
  the git config or a `working-tree-encoding` in `.gitattributes` (F4, not
  verified). A changed blob over about 512 MB makes `accept` fail.
- **Known limit of R1.8:** it starts from the local ref of the default branch,
  which the sensitive set does not cover.
- **Known limits of R2:** the commands run with the user's rights. A detached
  process, or one that writes to a sibling directory, can still interfere.
  R2.5 does not look inside submodules, and a build that fails does not list
  the tracked files it changed.

## 6. Migrations and rollout

Three optional config or task keys, all documented in the schema. A project
that sets none gets only R1's default. Rollback: revert the commit.

## 7. Known issues after the final review

All Low. None weakens a check that existed before this spec.

- **SEC-0031-F4 (not verified):** a `filter` already in the git config, or a
  `working-tree-encoding`, named in `.gitattributes`, can make git store
  another content than the file on disk, and the rule reads what git stores.
- **SEC-0031-F6:** `.skip.each(` and `.only.each(` are not matched.
- **SEC-0031-F7:** the `orchestrate` skill does not say what to do when
  `shortcuts` is `null`. The Lead should tell the owner that the list could
  not be made, with `shortcuts_error`.
- **SEC-0031-F8:** in a test file, a quoted word before a colon that is not a
  key, as in `case "skip":`, is refused. `allows_shortcuts` is the way out.
- **SEC-0031-F9 (older than this spec):** the output of a failed check, and
  the uncommitted file names of `run close`, are printed without escaping
  control characters.
