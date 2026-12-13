# Design: `lead` as a task owner

**Spec ID:** 0016
**Status:** Implemented (R1.1 to R5.3, v0.2.10); the R1.1 end-to-end check in a scratch repo is pending until the 0.2.10 plugin is installed

## 1. Approach

**One rule, two callers (R1, R2).** Add to `lib/execution-graph.mjs`:

```js
export const LEAD = "lead";
export function leadTaskProblems(task, config) // → string[]
```

`task` is a graph node plus a flag that says whether its task-meta
declared `allowed_paths` and `verification` (the node alone cannot tell
an omitted key from a declared one, because `verification` falls back
to `FALLBACK_VERIFICATION`). The function returns one message per
breach of R2.1 to R2.5, each one naming the task id.

`buildExecutionGraph`, for owner `lead`:

- sets `allowed_paths` to the task-meta list, or `[]` when the key is
  missing; agent exclusions never apply (R1.3);
- sets `verification` to the task-meta list, or `[]` when the key is
  missing, never `FALLBACK_VERIFICATION` (R1.3, R2.2);
- sets `unknownOwner: false`;
- sets `ownerProblems: leadTaskProblems(...)`. Every other owner gets
  `ownerProblems: []`.

`graphFindings` (`lib/validate.mjs`) reports `task.ownerProblems`, and
for a `lead` task it skips the territory loop, which has no territory
to check against. `planContract` (`lib/run-state.mjs`) copies
`ownerProblems` to the node as `owner_problems` **only when the list is
not empty**, and `graphProblems` reports them, so `createRun` refuses
the run (R2.6). An agents-only plan gains no key and keeps its digest
(R1.4). A plan with owner problems never creates a run, so the key
never reaches a stored contract.

**Case folding (R2.3, R2.4; SEC-0016-P2).** Every comparison below runs
on `p.toLowerCase()` against lower-cased patterns. A case-insensitive file
system writes `.ARIA/runs` into `.aria/runs`, and the tool guard does not
fold case, so the graph check must.

**Agent overlap (R2.3, R2.7; SEC-0016-P3).** For each positive path `p`
of the `lead` task, and each agent `a` with positive pattern `q` such
that `globsOverlap(p, q)`: the path is allowed only if it lies inside one
of `a`'s exclusions `x`, that is, `p === x`, or `x` ends in `/**` and
`globBase(p)` starts with `globBase(x)` (a base that ends in `/`, so
`docs/CODEOWNERS.bak` is not inside `!docs/CODEOWNERS`). Otherwise the
message is
`T3: lead path ".github/**" overlaps the territory of "engine" (lib/**)`.
The `lead` task's own exclusions (`!…`) are ignored here. They only
narrow the task.

**Sensitive set (R2.4; SEC-0016-P1, P6).** A constant `LEAD_SENSITIVE`
in `lib/execution-graph.mjs`: `.aria/**`, `.git/**`, `.claude/**` and
`node_modules/**`, and the file `aria.config.json` (`CONFIG_FILE`).
The directories are compared with `globsOverlap`. The config is refused
when the path equals it or, as a glob, fits it
(`pathFitsTerritory(CONFIG_FILE, [path])`), so `aria**` is refused
(SEC-0016-F1, T6). A segment holding `**` is refused when the text
before `**` could still grow into `.env`, `.dev.vars` or a `.pem` name
(`.e**`, `key.pe**`; SEC-0016-F2, T6). `.claude/**` covers every
`CONTROL_FILES` path, and a test asserts that each value of
`CONTROL_FILES` is refused, so a new control file outside `.claude/`
fails that test until it is added. Then a check on **every** segment,
glob segments included: a segment matching `/^\.env/`,
`/^\.dev\.vars/` or `/\.pem$/` (so `certs/*.pem` is refused). A bare
`**` overlaps everything and is refused. A broad glob such as
`certs/**` can still hold a `.pem`. The guard's `SENSITIVE_WRITE`
blocks the concrete write, and this is recorded as a residual. The
guard keeps its own list, because `hooks/` imports `lib/` and not the
other way round.

**Unnormalised paths (R2.5; SEC-0016-P6, D5).** Refuse a path that
starts with `/` or `./`, holds a backslash, or has an empty, `.` or `..`
segment, a segment that ends in `.` or a space, or a segment that holds
`:`. Windows rewrites the first two (`.aria./` is `.aria/`), and `:`
names an NTFS alternate stream.

**Printable ASCII only (R2.10, R2.11; SEC-0016-R1).** The final review
of run `20261211T223748Z-8ab45f` found that `toLowerCase()` folds less
than APFS does: `\u017F` (U+017F) opens `s`, so `aria.config.j\u017Fon` reached
`aria.config.json` and `te\u017Ft/**` reached `test`'s territory while
passing every check above. Refuse a `lead` path that holds any
character outside U+0020 to U+007E, before the overlap and sensitive
checks, with the message
`<task>: lead path "<path>" holds a character outside printable ASCII`.
This matches `aria-plan`'s `SAFE_PATH`, which already treats such a
path as high impact.

**Reserved name (R3).** `checkAgent` in `lib/config.mjs` adds the
problem `agents.lead: the name "lead" is reserved for the main session`.
The schema adds `"propertyNames": { "not": { "const": "lead" } }` to
`agents`.

**Subagent named `lead` (R4.5; SEC-0016-P4).** `actorOf` in
`hooks/tool-guard.mjs`: when the payload carries `agent_id` and the
resolved name is `lead`, return `subagent:lead`. That name matches no
node owner, no territory and no relaxation (`actor !== "lead"` holds),
so the subagent gets the default subagent rules.

**Stale task-meta (R4.6; SEC-0016-D2).** `actorTerritory` skips a node
whose `ownerProblems` is not empty. If the Lead edits a running `lead`
task's task-meta into a refused path, the guard denies the write instead
of waiting for `accept`. Nothing else in `hooks/` changes. The longer
fix, reading `allowed_paths` from the run's approved plan, is out of
scope.

**Unchanged paths (R4.1 to R4.4).** `actorTerritory` already gives the
main session the `allowed_paths` of a running `lead` node, and
subagents only those of their own nodes. `acceptCommand` already
compares the handoff's agent with `task.owner` and the delta with
`allowed_paths`. T1 pins this behaviour with tests, and T3 does not
touch `acceptCommand`.

**Governance paths (R5.3; SEC-0016-P5).** This is a rule in the spec
skill, not in code. `aria classify` already marks a plan as needing
`security` when a task's `allowed_paths` holds a governance path, so
the pre-dispatch review runs. The skill adds the dependency rule for
verification scripts and instruction files, and the rule that a `lead`
task never verifies itself only with a script it can change
(SEC-0016-D1, D6). A spec that ignores the rule is caught by that
review, not by the graph.

## 2. Interfaces and data

- Graph node: new field `ownerProblems: string[]` (in memory only).
- Contract node: `owner_problems` only when not empty. It is never
  stored, because `createRun` refuses first.
- `aria validate graph` messages: one per breach, prefixed with the
  task id, as the existing findings are.

## 3. Migrations and rollout

No stored data changes. Existing runs keep their digests (R1.4). A
project with an agent named `lead` gets a config error after the
upgrade. No known config has one, and the error names the fix.

## 4. Risks and alternatives considered

- **Implicit territory (every path outside the agents' territories).**
  Rejected by the owner. It is unbounded, the guard cannot express it as
  globs, and it would include anything a project adds later.
- **Remove the `lead` wording.** Rejected. It keeps `.github/**` work
  outside the run, with no territory or evidence check at all.
- **Reusing the guard's `SENSITIVE_WRITE`.** It is a list of regexes
  over concrete paths, not globs, and lives in `hooks/`. A glob list in
  `lib/` fits the graph check, at the cost of two lists to keep aligned.
  T1 lists the sensitive set literally, as `requirements.md` §4 gives
  it, and never iterates `LEAD_SENSITIVE` alone (SEC-0016-D4).
- **Residuals.** The tool guard's own `SENSITIVE_WRITE` and `.git`
  checks are case-sensitive (pre-existing, SEC-0016-P2): follow-up
  issue. A broad `lead` glob can hold a file that the segment check
  cannot see (SEC-0016-P6), and the guard blocks the concrete write.
  The dependency rule of R5.3 is enforced by review, not by the graph
  (SEC-0016-P5). A `lead` path may still name a file that a project
  treats as sensitive but ARIA does not know about (for example
  `.npmrc`). `security` reviews each plan with `lead` paths that touch
  CI or credentials (the `ci-cd` impact rule covers `.github/**`).
  A `**` segment such as `key**` can still match `key.pem`
  (SEC-0016-R2). R2.8 refuses only text that already ends in `.p`,
  `.pe` or `.pem`, so this is the same residual as `certs/**`, and the
  guard blocks the concrete write.
- **Unicode case folding instead of refusing non-ASCII (SEC-0016-R1).**
  `toUpperCase().toLowerCase()`, as the tool guard does, covers `\u017F` but
  not every file system's folding (the Kelvin sign, NFD forms). Refusing
  non-ASCII is a closed rule, and no legitimate `lead` path in this
  repository needs it.
- **Code carried between runs as a patch (SEC-0016-R4).** T6 applied a
  patch kept in `.aria/handoffs/`, a directory any subagent may write. The
  content was checked against the commit and is identical. T9 does not
  start from a kept patch.

## 5. Verification

- `test/validate.test.mjs`, `test/run-cli.test.mjs`: R2.8 to R2.11
  (T5, T7, T8).
- `test/validate.test.mjs`: R1.1, R1.3, R2.1 to R2.5 and R2.7 through
  `graphFindings` and `buildExecutionGraph` on fixture specs.
- `test/run-state.test.mjs`: R1.2, R1.4 (the digest of an agents-only
  fixture plan equals a recorded constant), R2.6.
- `test/config.test.mjs`, `test/config-schema.test.mjs`: R3.1, R3.2.
- `test/tool-guard.test.mjs`: R4.1, R4.2, R4.5, R4.6.
- `test/run-cli.test.mjs`: R4.3, R4.4 (start, handoff with
  `agent: "lead"`, accept).
- `test/contracts.test.mjs`: R5.1, R5.2, R5.3, by text.
